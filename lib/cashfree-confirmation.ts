import { after } from 'next/server'
import { notifyAllDrivers } from '@/lib/push-notify'
import { sendOrderConfirmationOnce, summarizeItems } from '@/lib/aisensy'

type Order = {
  id: string
  user_id: string
  driver_id: string | null
  razorpay_order_id: string | null
  payment_status: string
  order_status: string
  total_amount: number
  items: unknown
  delivery_address: unknown
  customer_phone: string | null
  customer_name: string | null
  coupon_code: string | null
}

export class ConfirmationError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
  }
}

export async function orderDatabase<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new ConfirmationError(503, 'Order database unavailable')
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...init.headers },
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new ConfirmationError(503, `Order database returned HTTP ${response.status}`)
  return response.json() as Promise<T>
}

export async function confirmCashfreePayment(
  reference: { cashfreeId: string; userId?: string } | { orderId: string },
  paymentId?: string,
) {
  const field = 'cashfreeId' in reference ? 'razorpay_order_id' : 'id'
  const id = 'cashfreeId' in reference ? reference.cashfreeId : reference.orderId
  const owner = 'userId' in reference && reference.userId
    ? `&user_id=eq.${encodeURIComponent(reference.userId)}`
    : ''
  const query = `orders?${field}=eq.${encodeURIComponent(id)}${owner}`
  const orders = await orderDatabase<Order[]>(`${query}&limit=2`)
  if (!orders.length) throw new ConfirmationError(404, 'Matching order not found')
  if (orders.length !== 1) throw new ConfirmationError(409, 'Duplicate payment reference requires review')
  const order = orders[0]
  const cashfreeId = order.razorpay_order_id
  if (!cashfreeId || !/^cf_[a-zA-Z0-9_-]+$/.test(cashfreeId)) {
    throw new ConfirmationError(400, 'Missing Cashfree order reference')
  }
  if (order.payment_status === 'paid') return { order, changed: false }

  const appId = process.env.CASHFREE_APP_ID
  const secret = process.env.CASHFREE_SECRET_KEY
  if (!appId || !secret) throw new ConfirmationError(503, 'Payment verification unavailable')
  const result = await fetch(`https://api.cashfree.com/pg/orders/${encodeURIComponent(cashfreeId)}`, {
    headers: { 'x-api-version': '2023-08-01', 'x-client-id': appId, 'x-client-secret': secret },
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
  if (!result.ok) throw new ConfirmationError(503, `Cashfree verification returned HTTP ${result.status}`)
  const payment = await result.json()
  if (payment.order_status !== 'PAID') throw new ConfirmationError(409, 'Payment is not confirmed by Cashfree')
  if (payment.order_id !== cashfreeId || payment.order_currency !== 'INR'
      || !Number.isFinite(Number(payment.order_amount))
      || Math.round(Number(payment.order_amount) * 100) !== Math.round(Number(order.total_amount) * 100)) {
    throw new ConfirmationError(422, 'Payment amount or order reference requires review')
  }
  if (order.order_status === 'cancelled' || order.payment_status !== 'pending') {
    throw new ConfirmationError(422, 'Payment received for an inactive order. Review required.')
  }

  const [updated] = await orderDatabase<Order[]>(
    `orders?id=eq.${order.id}&payment_status=eq.pending&order_status=neq.cancelled&razorpay_order_id=eq.${encodeURIComponent(cashfreeId)}&total_amount=eq.${order.total_amount}`,
    { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
      payment_status: 'paid',
      updated_at: new Date().toISOString(),
      ...(paymentId ? { razorpay_payment_id: paymentId } : {}),
    }) },
  )
  if (!updated) {
    const [current] = await orderDatabase<Order[]>(`orders?id=eq.${order.id}&limit=1`)
    if (current?.payment_status === 'paid') return { order: current, changed: false }
    throw new ConfirmationError(409, 'Order changed while confirming payment')
  }

  after(async () => {
    const effects = []
    if (!['delivered', 'cancelled'].includes(updated.order_status)) effects.push(notifyAllDrivers(updated.id))
    if (updated.customer_phone) effects.push(sendOrderConfirmationOnce({
      phone: updated.customer_phone,
      name: updated.customer_name || 'Customer',
      orderId: updated.id,
      itemsText: summarizeItems(updated.items),
      total: updated.total_amount,
      paymentMode: 'PREPAID',
      address: updated.delivery_address,
    }))
    for (const outcome of await Promise.allSettled(effects)) {
      if (outcome.status === 'rejected') console.error('[payment confirmation side effect]', updated.id, outcome.reason)
    }
  })
  return { order: updated, changed: true }
}
