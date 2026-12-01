export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60
import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { drainMobilePush } from '@/lib/mobile-push'
import { confirmCashfreePayment, ConfirmationError, orderDatabase } from '@/lib/cashfree-confirmation'
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const provided = req.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret ?? ''}`
  if (
    !secret ||
    Buffer.byteLength(provided) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    if (process.env.ORDER_RECONCILIATION_ENABLED !== 'true') {
      return NextResponse.json(await drainMobilePush(10))
    }
    const rpc = (body: object): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })
    let confirmed = 0
    let verificationErrors = 0
    let repaired = 0
    try {
      const references = await orderDatabase<string[]>('rpc/claim_pending_cashfree_checks', rpc({ batch_size: 10 }))
      await Promise.all(references.map(async cashfreeId => {
        try {
          const result = await confirmCashfreePayment({ cashfreeId })
          if (result.changed) confirmed++
        } catch (error) {
          if (!(error instanceof ConfirmationError && error.status === 409 && error.message === 'Payment is not confirmed by Cashfree')) {
            verificationErrors++
            console.error('[cashfree reconciliation]', cashfreeId, error)
          }
        }
      }))
      repaired = await orderDatabase<number>('rpc/repair_missing_order_dispatch', rpc({}))
    } catch (error) {
      verificationErrors++
      console.error('[order reconciliation batch]', error)
    }
    const pushes = await drainMobilePush(10)
    const summary = { confirmed, verificationErrors, repaired, ...pushes }
    console.info('[order recovery]', summary)
    return NextResponse.json(summary, { status: verificationErrors || pushes.failed || !pushes.configured ? 503 : 200 })
  } catch {
    return NextResponse.json(
      { error: 'Notification retry is temporarily unavailable' },
      { status: 503 }
    )
  }
}
