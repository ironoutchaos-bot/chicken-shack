import { NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/app/api/admin/login/route'
import { confirmCashfreePayment, ConfirmationError } from '@/lib/cashfree-confirmation'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (typeof body?.order_id !== 'string' || !body.order_id) {
    return NextResponse.json({ error: 'Missing order_id' }, { status: 400 })
  }
  try {
    const { order } = await confirmCashfreePayment({ orderId: body.order_id })
    return NextResponse.json({ ok: true, order })
  } catch (error) {
    if (error instanceof ConfirmationError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error('[admin/confirm-payment]', error)
    return NextResponse.json({ error: 'Payment verification temporarily unavailable' }, { status: 503 })
  }
}
