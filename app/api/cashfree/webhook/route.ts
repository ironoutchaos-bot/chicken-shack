export const dynamic = 'force-dynamic'

/**
 * POST /api/cashfree/webhook
 *
 * Receives Cashfree payment webhooks and marks the corresponding order as paid.
 * This handles the case where the user closes the browser before being redirected
 * back to the app after payment.
 *
 * Register this URL in the Cashfree dashboard:
 *   https://blurufresh.com/api/cashfree/webhook
 *
 * Signature verification:
 *   HMAC-SHA256(x-webhook-timestamp + rawBody, CASHFREE_SECRET_KEY) → base64
 */
import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { confirmCashfreePayment, ConfirmationError } from '@/lib/cashfree-confirmation'

export async function POST(req: NextRequest) {
  // Read raw body first — needed for signature verification
  const rawBody = await req.text()

  const timestamp   = req.headers.get('x-webhook-timestamp') ?? ''
  const receivedSig = req.headers.get('x-webhook-signature') ?? ''

  const SECRET = process.env.CASHFREE_SECRET_KEY
  if (!SECRET) {
    console.error('[cashfree/webhook] CASHFREE_SECRET_KEY not set')
    return NextResponse.json({ error: 'Not configured' }, { status: 503 })
  }

  // Verify HMAC-SHA256 signature
  const computed = createHmac('sha256', SECRET)
    .update(timestamp + rawBody)
    .digest('base64')

  if (computed.length !== receivedSig.length || !timingSafeEqual(Buffer.from(computed), Buffer.from(receivedSig, 'ascii'))) {
    console.error('[cashfree/webhook] Signature mismatch — possible spoofed request')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let event: Record<string, unknown>
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const type = event?.type
  console.log('[cashfree/webhook] Received event:', type)

  // Only handle successful payments
  // Cashfree may use 'PAYMENT_SUCCESS_WEBHOOK' (2023-08-01) or 'PAYMENT_SUCCESS' (2022-09-01)
  if (type !== 'PAYMENT_SUCCESS_WEBHOOK' && type !== 'PAYMENT_SUCCESS') {
    // Acknowledge other event types without processing
    return NextResponse.json({ ok: true })
  }

  const data    = event.data as Record<string, unknown> | undefined
  const order   = data?.order   as Record<string, unknown> | undefined
  const payment = data?.payment as Record<string, unknown> | undefined

  const cfOrderId  = order?.order_id   as string | undefined
  const cfPaymentId = payment?.cf_payment_id as string | number | undefined

  if (typeof cfOrderId !== 'string' || !cfOrderId) {
    console.error('[cashfree/webhook] Missing order_id in payload')
    return NextResponse.json({ error: 'Missing order_id' }, { status: 400 })
  }

  try {
    await confirmCashfreePayment({ cashfreeId: cfOrderId }, cfPaymentId == null ? undefined : String(cfPaymentId))
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[cashfree/webhook] Confirmation incomplete', cfOrderId, error)
    const status = error instanceof ConfirmationError && error.status === 422 ? 422 : 503
    return NextResponse.json({ error: 'Payment confirmation incomplete' }, { status })
  }
}
