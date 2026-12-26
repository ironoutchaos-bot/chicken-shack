import { confirmCashfreePayment, ConfirmationError } from '@/lib/cashfree-confirmation'
export const dynamic = 'force-dynamic'

/**
 * PATCH /api/orders/cod
 *
 * Updates an existing pending Cashfree order to paid after the user returns
 * from the payment page. Finds the order by cashfree_order_id (stored in the
 * razorpay_order_id column) and sets payment_status → 'paid'.
 *
 * POST /api/orders/cod
 *
 * Creates an order using the service-role key (bypasses RLS, faster on cold starts).
 * Used for both COD and Razorpay post-verification order saves.
 * The caller is responsible for having already verified the Razorpay payment
 * signature before calling this endpoint.
 *
 * No admin auth required — we validate the user_id exists in profiles
 * to prevent anonymous abuse.
 */
import { after, NextRequest, NextResponse } from 'next/server'
import { getIronSession } from 'iron-session'
import { cookies } from 'next/headers'
import { sessionOptions, type SessionData } from '@/lib/session'
import { calculateCouponDiscount, type CouponCartItem } from '@/lib/coupon-discount'
import { couponUnavailableMessage, loadCoupon, loadCouponDeliveryFee, loadCouponUsage } from '@/lib/coupon-settings'
import { cashfreeOrder, commerceDb, commerceEnabled, commerceErrorMessage, referralCodePattern, releaseExpiredPayments, uuidPattern } from '@/lib/web-commerce'
import { validateBogoPrices, verifyWebCartPrices } from '@/lib/coupon-catalog'
import { notifyDriverAssignment, notifyAllDrivers } from '@/lib/push-notify'
import { sendOrderConfirmationOnce, summarizeItems } from '@/lib/aisensy'
import { ALLOWED_DELIVERY_PINCODES, checkDeliveryZone, isAllowedDeliveryPincode, normalizePincode } from '@/lib/delivery-zone'

const SUPA_URL = () => process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') ?? ''
const SUPA_SRV = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

function srvHeaders(extra?: Record<string, string>) {
  return {
    'apikey':        SUPA_SRV(),
    'Authorization': `Bearer ${SUPA_SRV()}`,
    'Content-Type':  'application/json',
    ...extra,
  }
}

function validateDeliveryAddressForZone(value: unknown):
  | { ok: true; address: Record<string, unknown> }
  | { ok: false; response: NextResponse } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Exact delivery location is required' }, { status: 400 }),
    }
  }

  const address = value as Record<string, unknown>
  const pincode = normalizePincode(address.pincode)
  if (pincode.length !== 6 || !isAllowedDeliveryPincode(pincode)) {
    return {
      ok: false,
      response: NextResponse.json({
        error: `Delivery is available only for ${ALLOWED_DELIVERY_PINCODES.join(', ')}`,
        allowedPincodes: ALLOWED_DELIVERY_PINCODES,
      }, { status: 400 }),
    }
  }

  const zone = checkDeliveryZone(address.lat, address.lng, pincode)
  if (!zone) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Exact delivery pin is required' }, { status: 400 }),
    }
  }
  if (!zone.deliverable) {
    return {
      ok: false,
      response: NextResponse.json({
        error: 'Delivery not available in your area',
        distanceKm: zone.distanceKm,
        radiusKm: zone.radiusKm,
      }, { status: 400 }),
    }
  }

  return {
    ok: true,
    address: {
      ...address,
      pincode,
      deliveryDistanceKm: zone.distanceKm,
      deliveryRadiusKm:   zone.radiusKm,
      deliveryZoneCenter: zone.center,
    },
  }
}

// Reliable upsert: PATCH existing row; if 0 rows updated, INSERT new row.
// Avoids the silent-no-op bug where PATCH returns 204 even for 0 matched rows.
async function saveSettingKey(key: string, value: unknown) {
  try {
    const h = srvHeaders()
    const patch = await fetch(
      `${SUPA_URL()}/rest/v1/settings?key=eq.${encodeURIComponent(key)}`,
      {
        method:  'PATCH',
        headers: { ...h, 'Prefer': 'return=representation' },
        body:    JSON.stringify({ value }),
      }
    )
    const rows = await patch.json().catch(() => [])
    const updated = Array.isArray(rows) ? rows.length : (patch.ok ? 1 : 0)
    if (updated === 0) {
      await fetch(`${SUPA_URL()}/rest/v1/settings`, {
        method:  'POST',
        headers: { ...h, 'Prefer': 'return=minimal' },
        body:    JSON.stringify({ key, value }),
      })
    }
  } catch { /* best-effort */ }
}

function couponUsageCount(tracker: Record<string, number>, code: string): number {
  return Object.entries(tracker)
    .filter(([key]) => key === `${code}:__total` || key.startsWith(`${code}:`))
    .reduce((sum, [, value]) => sum + Number(value ?? 0), 0)
}

export async function POST(req: NextRequest) {
  // Enforce authenticated user — read user_id from session, ignore body value
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  if (!session.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: Record<string, unknown>
  try { body = await req.json() } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Override any client-supplied user_id with the authenticated session value
  const user_id      = session.userId
  const { items, payment_status } = body
  if (!Array.isArray(items) || !items.length || (payment_status !== 'pending' && payment_status !== 'cod')) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }

  const deliveryAddressCheck = validateDeliveryAddressForZone(body.delivery_address)
  if (!deliveryAddressCheck.ok) return deliveryAddressCheck.response
  const analyticsDeviceId = typeof body.analytics_device_id === 'string'
    ? body.analytics_device_id.slice(0, 64)
    : null
  const deliveryAddress = analyticsDeviceId
    ? { ...deliveryAddressCheck.address, analyticsDeviceId }
    : deliveryAddressCheck.address

  const benefits = body.web_benefits
  const usingBenefits = benefits != null
  const checkout = benefits as { requestId?: string; addons?: Record<string, number>; useWallet?: boolean; referralCode?: string } | undefined
  if (usingBenefits && (!commerceEnabled() || !checkout || typeof checkout.requestId !== 'string' ||
      !uuidPattern.test(checkout.requestId) || typeof checkout.useWallet !== 'boolean' ||
      !checkout.addons || typeof checkout.addons !== 'object' || Array.isArray(checkout.addons) ||
      Object.entries(checkout.addons).length > 30 ||
      Object.entries(checkout.addons).some(([id, quantity]) => !uuidPattern.test(id) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 10) ||
      (checkout.referralCode != null && (typeof checkout.referralCode !== 'string' ||
        !referralCodePattern.test(checkout.referralCode) || Boolean(body.coupon_code))) ||
      !Array.isArray(items) || items.length === 0 || items.length > 100 ||
      (payment_status !== 'cod' && payment_status !== 'pending') ||
      (payment_status === 'cod' && body.cashfree_order_id != null) ||
      typeof body.total_amount !== 'number' || !Number.isFinite(body.total_amount) ||
      body.total_amount < 0 || body.total_amount > 1_000_000)) {
    return NextResponse.json({ error: 'Invalid store benefits checkout' }, { status: 400 })
  }

  const requestedCode = body.coupon_code ? String(body.coupon_code).trim().toUpperCase() : null
  let deliveryFee = 0

  // Keep the existing settings read for orders without a coupon.
  if (!requestedCode) {
    try {
      const response = await fetch(`${SUPA_URL()}/rest/v1/settings?select=key,value`, { headers: srvHeaders() })
      if (response.ok) {
        const rows: { key: string; value: unknown }[] = await response.json()
        if (Array.isArray(rows)) deliveryFee = Number(rows.find(row => row.key === 'delivery_fee')?.value ?? 0)
      }
    } catch { /* preserve the existing fallback for orders without coupons */ }
  }

  const cartItems = items as { pricePerKg: number; quantity: number }[]
  if (usingBenefits) {
    if (cartItems.some(item => !item || !Number.isFinite(item.pricePerKg) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100)) {
      return NextResponse.json({ error: 'Invalid cart items' }, { status: 400 })
    }
    try {
      const { data: prior, error: priorError } = await commerceDb().from('web_order_benefits')
        .select('order_id,gateway_order_id').eq('customer_id', user_id).eq('request_id', checkout!.requestId!).maybeSingle()
      if (priorError) throw priorError
      if (prior && (prior.gateway_order_id ?? null) === (body.cashfree_order_id ?? null)) {
        return NextResponse.json({ id: prior.order_id }, { status: 201 })
      }
      await verifyWebCartPrices(items as CouponCartItem[])
      await releaseExpiredPayments(user_id)
      if (payment_status === 'pending') {
        const gateway = typeof body.cashfree_order_id === 'string' && await cashfreeOrder(body.cashfree_order_id)
        if (!gateway || gateway.order_status !== 'ACTIVE' || gateway.order_currency !== 'INR' ||
            gateway.customer_details?.customer_id !== user_id ||
            Math.round(Number(gateway.order_amount) * 100) !== Math.round(Number(body.total_amount) * 100)) {
          return NextResponse.json({ error: 'Payment session total could not be verified. Review your cart and try again.' }, { status: 409 })
        }
      }
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not verify checkout' }, { status: 409 })
    }
  }
  const subtotal = cartItems.reduce((sum, item) => sum + Number(item.pricePerKg) * Number(item.quantity), 0)
  let serverDiscount = 0
  let deferredCouponTracker: Record<string, number> | undefined
  let freeItems: { productId: string; quantity: number }[] = []

  if (requestedCode) {
    let coupon
    let tracker: Record<string, number> = {}
    try {
      coupon = await loadCoupon(requestedCode)
      if (coupon?.enabled) {
        deliveryFee = await loadCouponDeliveryFee()
        if (coupon.max_uses_per_phone > 0) tracker = await loadCouponUsage()
      }
    } catch (error) {
      console.error('[orders/cod POST] Could not read coupon settings:', error)
      return NextResponse.json({ error: couponUnavailableMessage }, { status: 503 })
    }

    if (!coupon || !coupon.enabled) {
      return NextResponse.json({ error: 'Invalid or inactive coupon code' }, { status: 400 })
    }

    try {
      const couponItems = items as CouponCartItem[]
      if (coupon.discount_type === 'bogo') await validateBogoPrices(couponItems)
      const calculated = calculateCouponDiscount(coupon, couponItems, deliveryFee)
      serverDiscount = calculated.discount
      freeItems = calculated.freeItems
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not validate coupon' }, { status: 400 })
    }

    // Product-specific check
    if (coupon.applies_to === 'specific' && coupon.product_ids.length > 0) {
      const cartItems = items as { productId: string }[]
      const hasMatch  = cartItems.some((i: { productId: string }) => coupon.product_ids.includes(i.productId))
      if (!hasMatch) {
        return NextResponse.json({
          error: 'This coupon does not apply to the items in your order',
        }, { status: 400 })
      }
    }

    // Check total usage limit
    if (coupon.max_uses_per_phone > 0) {
      const tKey    = `${coupon.code}:__total`
      const used    = couponUsageCount(tracker, coupon.code)

      if (used >= coupon.max_uses_per_phone) {
        return NextResponse.json({
          error: `This coupon has reached its usage limit of ${coupon.max_uses_per_phone} order${coupon.max_uses_per_phone !== 1 ? 's' : ''}`,
        }, { status: 400 })
      }

      // Increment usage tracker — await so it's saved before order goes through
      if (payment_status !== 'pending') {
        const updated = { ...tracker, [tKey]: Number(tracker[tKey] ?? 0) + 1 }
        if (usingBenefits) deferredCouponTracker = updated
        else await saveSettingKey('coupon_usage_tracker', updated)
      }
    }

  }

  const verifiedTotal = Math.max(0, subtotal + deliveryFee - serverDiscount)
  if (!usingBenefits && requestedCode && payment_status === 'pending' && typeof body.total_amount === 'number' &&
      Math.round(body.total_amount * 100) !== Math.round(verifiedTotal * 100)) {
    return NextResponse.json({ error: 'Your order total changed. Review your cart before paying.' }, { status: 409 })
  }

  // ── Ensure profile exists (guards against FK violation after DB reset) ──────
  try {
    const profileCheck = await fetch(
      `${SUPA_URL()}/rest/v1/profiles?id=eq.${encodeURIComponent(String(user_id))}&select=id&limit=1`,
      { headers: srvHeaders(), signal: AbortSignal.timeout(6_000) }
    )
    if (profileCheck.ok) {
      const rows = await profileCheck.json()
      if (!Array.isArray(rows) || rows.length === 0) {
        // Profile missing — create a minimal one so the FK constraint passes
        await fetch(`${SUPA_URL()}/rest/v1/profiles`, {
          method:  'POST',
          headers: srvHeaders({ 'Prefer': 'return=minimal' }),
          body: JSON.stringify({
            id:           user_id,
            phone_number: body.customer_phone ?? '',
            full_name:    body.customer_name  ?? '',
          }),
        })
      }
    }
  } catch { /* best-effort — insert will surface the FK error if it still fails */ }

  const customerName =
    typeof body.customer_name === 'string' ? body.customer_name.trim() : ''
  if (customerName) {
    try {
      await fetch(
        `${SUPA_URL()}/rest/v1/profiles?id=eq.${encodeURIComponent(String(user_id))}`,
        {
          method: 'PATCH',
          headers: srvHeaders({ 'Prefer': 'return=minimal' }),
          body: JSON.stringify({ full_name: customerName }),
          signal: AbortSignal.timeout(6_000),
        },
      )
    } catch {
      // Order placement should continue; profile name can be synced next time.
    }
  }

  // ── Build insert payload ───────────────────────────────────────────────────
  const freeRemaining = new Map(freeItems.map(item => [item.productId, item.quantity]))
  const orderItems = (items as (CouponCartItem & Record<string, unknown>)[]).map(item => {
    const { freeQuantity: _clientFreeQuantity, ...saved } = item
    const freeQuantity = Math.min(item.quantity, freeRemaining.get(item.productId) ?? 0)
    freeRemaining.set(item.productId, (freeRemaining.get(item.productId) ?? 0) - freeQuantity)
    return freeQuantity > 0 ? { ...saved, freeQuantity } : saved
  })
  const insert: Record<string, unknown> = {
    user_id,
    items: orderItems,
    total_amount:     verifiedTotal,
    payment_status:   payment_status ?? 'cod',
    order_status:     'placed',
    delivery_address: deliveryAddress,
    notes:            body.notes            ?? null,
    customer_phone:   body.customer_phone   ?? null,
    customer_name:    body.customer_name    ?? null,
  }

  // Coupon fields — saved if columns exist; Supabase ignores unknown fields gracefully
  if (requestedCode) {
    insert.coupon_code     = requestedCode
    insert.coupon_discount = serverDiscount
  }

  // Payment gateway fields
  if (body.cashfree_order_id)   insert.razorpay_order_id   = body.cashfree_order_id

  try {
    let dbCommerceOrder
    if (checkout) {
      const { data, error } = await commerceDb().rpc('web_create_order', {
        draft: insert,
        request_id: checkout.requestId,
        add_on_quantities: checkout.addons,
        referral_code: checkout.referralCode ?? null,
        use_wallet: checkout.useWallet,
        expected_paise: Math.round(Number(body.total_amount) * 100),
        subtotal_paise: Math.round(subtotal * 100),
      })
      if (error) {
        if (error.code === 'P0001' || error.code === '23505') return NextResponse.json({
          error: error.code === 'P0001' ? commerceErrorMessage(error.message) : 'That payment session is already in use',
        }, { status: 409 })
        throw error
      }
      dbCommerceOrder = data
      if (data.duplicate) return NextResponse.json({ id: data.id }, { status: 201 })
    }
    const res = dbCommerceOrder ? new Response(JSON.stringify(dbCommerceOrder)) : await fetch(
      `${SUPA_URL()}/rest/v1/orders`,
      {
        method:  'POST',
        headers: srvHeaders({ 'Prefer': 'return=representation' }),
        body:    JSON.stringify(insert),
      }
    )

    if (!res.ok) {
      // If error mentions coupon columns not existing, retry without them
      const errText = await res.text()
      if (errText.includes('coupon_') && requestedCode) {
        const { coupon_code: _cc, coupon_discount: _cd, ...insertWithoutCoupon } = insert
        const retry = await fetch(`${SUPA_URL()}/rest/v1/orders`, {
          method:  'POST',
          headers: srvHeaders({ 'Prefer': 'return=representation' }),
          body:    JSON.stringify(insertWithoutCoupon),
        })
        if (retry.ok) {
          const d2 = await retry.json()
          const order2 = Array.isArray(d2) ? d2[0] : d2
          return NextResponse.json({ id: order2.id }, { status: 201 })
        }
      }
      if (errText.includes('pending referral payment expire')) {
        return NextResponse.json({ error: 'Finish or let your pending referral payment expire before ordering again' }, { status: 409 })
      }
      console.error('[orders/cod POST] Supabase error:', errText)
      return NextResponse.json({ error: 'Failed to create order', detail: errText }, { status: 500 })
    }

    const data = await res.json()
    const order = Array.isArray(data) ? data[0] : data
    if (deferredCouponTracker) await saveSettingKey('coupon_usage_tracker', deferredCouponTracker)

    // Alert all drivers the moment a live order is placed. COD orders are
    // actionable immediately; online orders only become live once paid (handled
    // in the PATCH / webhook below), so don't double-alert for them here.
    if (order?.id && (order.payment_status === 'cod' || order.payment_status === 'paid')) {
      after(async () => { await notifyAllDrivers(order.id).catch(error => console.error('[driver alert]', error)) })
    } else if (order?.driver_id && order?.id) {
      after(async () => { await notifyDriverAssignment(order.driver_id, order.id).catch(error => console.error('[driver alert]', error)) })
    }

    if (order?.id && order.customer_phone && (order.payment_status === 'cod' || order.payment_status === 'paid')) {
      // The order is already saved. The customer should not wait for WhatsApp to answer.
      after(() => sendOrderConfirmationOnce({
        phone: order.customer_phone,
        name: order.customer_name || 'Customer',
        orderId: order.id,
        itemsText: summarizeItems(order.items),
        total: order.total_amount,
        paymentMode: order.payment_status === 'cod' ? 'COD' : 'PREPAID',
        address: order.delivery_address,
      }))
    }

    return NextResponse.json({ id: order.id }, { status: 201 })
  } catch (err) {
    console.error('[orders/cod POST] Unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  if (!session.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (typeof body?.cashfree_order_id !== 'string' || body.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Invalid payment confirmation request' }, { status: 400 })
  }
  try {
    const { order } = await confirmCashfreePayment({ cashfreeId: body.cashfree_order_id, userId: session.userId })
    const { id, driver_id, order_status, total_amount, items, coupon_code, razorpay_order_id, delivery_address } = order
    return NextResponse.json({ ok: true, order: {
      id, driver_id, order_status, total_amount, items, coupon_code, razorpay_order_id, delivery_address,
    } })
  } catch (error) {
    if (error instanceof ConfirmationError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error('[orders/cod PATCH] Unexpected payment verification error', error)
    return NextResponse.json({ error: 'Payment verification temporarily unavailable' }, { status: 503 })
  }
}
