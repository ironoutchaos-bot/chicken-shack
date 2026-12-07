import { getSupabaseAdmin } from '@/lib/supabase'
import type { CommerceAccount, ReferralSettings } from './web-commerce-types'

export const commerceEnabled = () => process.env.WEB_COMMERCE_ENABLED === 'true'
export const referralCodePattern = /^BFREF-[A-F0-9]{12}$/
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function commerceErrorMessage(message: string) {
  if (message === 'Referral codes are available on your first order only') {
    return 'You’ve already placed an order. Referral discounts are only available on your first order.'
  }
  return message
}

export function commerceDb() {
  const db = getSupabaseAdmin()
  if (!db) throw new Error('Store benefits are temporarily unavailable')
  return db
}

export function checked<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

export async function readReferralSettings(): Promise<ReferralSettings> {
  return checked(await commerceDb().from('web_referral_settings')
    .select('enabled,discount_paise,reward_paise').eq('id', true).single())!
}

export async function cashfreeOrder(id: string) {
  const appId = process.env.CASHFREE_APP_ID
  const secret = process.env.CASHFREE_SECRET_KEY
  if (!appId || !secret || !/^cf_[a-zA-Z0-9_-]+$/.test(id)) return null
  const response = await fetch('https://api.cashfree.com/pg/orders/' + encodeURIComponent(id), {
    headers: { 'x-client-id': appId, 'x-client-secret': secret, 'x-api-version': '2023-08-01' },
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  })
  if (!response.ok) return null
  return await response.json() as {
    order_status: string
    order_amount: number
    order_currency: string
    customer_details?: { customer_id?: string }
  }
}

type Benefit = {
  order_id: string
  customer_id: string
  referrer_id: string | null
  reward_paise: number
  wallet_used_paise: number
  orders: {
    created_at: string
    payment_status: string
    order_status: string
    razorpay_order_id: string | null
  }
}

const benefitFields = 'order_id,customer_id,referrer_id,reward_paise,wallet_used_paise,orders!inner(created_at,payment_status,order_status,razorpay_order_id)'

export async function releaseExpiredPayments(customer: string) {
  const db = commerceDb()
  const pending = checked(await db.from('orders').select('id,razorpay_order_id')
    .eq('user_id', customer).eq('payment_status', 'pending').like('razorpay_order_id', 'cf_%')
    .order('created_at', { ascending: false }).limit(20))
  await Promise.all((pending ?? []).map(async order => {
    if (!order.razorpay_order_id?.startsWith('cf_')) return
    const gateway = await cashfreeOrder(order.razorpay_order_id).catch(() => null)
    if (gateway && gateway.customer_details?.customer_id === customer &&
        ['EXPIRED', 'TERMINATED'].includes(gateway.order_status)) {
      checked(await db.from('orders').update({ payment_status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', order.id).eq('payment_status', 'pending'))
    }
  }))
}

export async function readCommerceAccount(customer: string): Promise<CommerceAccount> {
  const db = commerceDb()
  const [settings, savedCode, balance, referrals, purchases, confirmedOrders] = await Promise.all([
    readReferralSettings(),
    db.from('web_referral_codes').select('code').eq('user_id', customer).maybeSingle(),
    db.rpc('web_wallet_balance', { customer }),
    db.from('web_order_benefits').select(benefitFields).eq('referrer_id', customer).returns<Benefit[]>(),
    db.from('web_order_benefits').select(benefitFields).eq('customer_id', customer).returns<Benefit[]>(),
    db.from('orders').select('id').eq('user_id', customer).in('payment_status', ['cod', 'paid']).limit(1),
  ])
  let code = checked(savedCode)?.code ?? null
  if (settings.enabled && !code) {
    checked(await db.from('web_referral_codes').upsert({ user_id: customer }, {
      onConflict: 'user_id', ignoreDuplicates: true,
    }))
    code = checked(await db.from('web_referral_codes').select('code').eq('user_id', customer).maybeSingle())?.code ?? null
  }
  const referralByCustomer = new Map<string, CommerceAccount['referrals'][number]>()
  for (const row of (checked(referrals) ?? []).sort((a, b) => b.orders.created_at.localeCompare(a.orders.created_at))) {
    const { order_id, customer_id, reward_paise, orders } = row
    const status = orders.order_status === 'cancelled' || orders.payment_status === 'failed'
      ? 'Cancelled' : orders.payment_status === 'pending' ? 'Pending' : 'Successful'
    const previous = referralByCustomer.get(customer_id)
    if (!previous || (previous.status === 'Cancelled' && status !== 'Cancelled')) {
      referralByCustomer.set(customer_id, { orderId: order_id, date: orders.created_at, status, rewardPaise: reward_paise })
    }
  }
  const list = [...referralByCustomer.values()]
  const ownOrders = checked(purchases) ?? []
  const pendingReferral = ownOrders.some(item => item.referrer_id && item.orders.payment_status === 'pending')
  const activity = [
    ...list.filter(item => item.status === 'Successful').map(item => ({
      orderId: item.orderId, date: item.date, label: 'Referral reward', amountPaise: item.rewardPaise,
    })),
    ...ownOrders.filter(({ orders, wallet_used_paise }) => wallet_used_paise > 0 && (
      ['pending', 'paid'].includes(orders.payment_status) ||
      (orders.payment_status === 'cod' && orders.order_status !== 'cancelled')
    )).map(({ order_id, wallet_used_paise, orders }) => ({
      orderId: order_id, date: orders.created_at,
      label: orders.payment_status === 'pending' ? 'Reserved for payment' : 'Used on order',
      amountPaise: -wallet_used_paise,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date))
  return { settings, code, balancePaise: Math.max(0, Number(checked(balance))), pendingReferral, referralEligible: settings.enabled && !checked(confirmedOrders)?.length, referrals: list, activity }
}
