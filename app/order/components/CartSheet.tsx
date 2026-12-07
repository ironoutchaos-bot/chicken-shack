'use client'

import SoldOutNotice from '@/components/SoldOutNotice'
import type { SoldOutNoticeSettings } from '@/lib/sold-out'
import { useState, useEffect, useRef } from 'react'
import { X, Minus, Plus, Trash2, ShoppingBag, Loader2, ShieldCheck, Banknote, AlertTriangle, RotateCcw, Tag, CheckCircle2, Gift, LockKeyhole, Wallet } from 'lucide-react'
import { type CartItem } from '@/lib/supabase-browser'
import { formatPaise, type CommerceAccount, type WebAddon } from '@/lib/web-commerce-types'
import { type AuthUser } from '@/lib/auth-types'
import type { DeliveryAddress } from './AddressSheet'
import AddressSheet from './AddressSheetV2'
import styles from './CartSheet.module.css'
import { getAnalyticsDeviceId, trackFunnelEvent } from '@/lib/analytics-client'

type CheckoutMode = 'cashfree' | 'cod'

interface Props {
  soldOutNotice?: SoldOutNoticeSettings
  open: boolean
  onClose: () => void
  cart: CartItem[]
  onUpdateQty: (productId: string, qty: number) => void
  onClear: () => void
  user: AuthUser | null
  authLoading?: boolean
  onLoginRequired: () => void
  onOrderPlaced: () => void
  savedPincode?: string
  onDeliveryAddressSaved?: (address: DeliveryAddress) => void
  minOrderAmount?: number
  deliveryFee?: number
  outOfStockMode?: boolean
}

// Formats a product's pack size using the admin-chosen unit (pc / g / kg).
function formatUnit(amount: number | null | undefined, unit?: string | null): string {
  if (!amount) return ''
  const u = unit ?? 'g'
  if (u === 'pc') return `${amount} pc${amount > 1 ? 's' : ''}`
  if (u === 'kg') return `${amount % 1 === 0 ? amount : amount.toFixed(2)} kg`
  return `${amount}g`
}

// Wraps any promise with a hard timeout. Rejects with a user-friendly message
// if the promise doesn't resolve within `ms` milliseconds.
function withTimeout<T>(promise: Promise<T>, ms: number, msg: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error(msg)), ms)),
  ])
}

export default function CartSheet({
  soldOutNotice = { enabled: false, style: 'simple' },
  open, onClose, cart, onUpdateQty, onClear,
  user, authLoading = false, onLoginRequired, onOrderPlaced, savedPincode,
  onDeliveryAddressSaved,
  minOrderAmount = 0, deliveryFee = 0, outOfStockMode = false,
}: Props) {
  const [loading,        setLoading]        = useState(false)
  const [slowConn,       setSlowConn]       = useState(false)
  const [payStep,        setPayStep]        = useState('')
  const [error,          setError]          = useState('')
  const [addressOpen,    setAddressOpen]    = useState(false)
  const [checkoutMode,   setCheckoutMode]   = useState<CheckoutMode>('cashfree')
  const [codEnabled,     setCodEnabled]     = useState(true)
  const [cfEnabled,      setCfEnabled]      = useState(true)
  const [storeOpen,      setStoreOpen]      = useState(true)
  const [outOfStock,     setOutOfStock]     = useState<string[]>([])
  const [weightMap,      setWeightMap]      = useState<Record<string, number | null>>({})
  const [unitMap,        setUnitMap]        = useState<Record<string, string>>({})
  const [lastAddr,       setLastAddr]       = useState<DeliveryAddress | null>(null)

  const [commerceEnabled, setCommerceEnabled] = useState(false)
  const [benefitsStatus, setBenefitsStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [benefitsAttempt, setBenefitsAttempt] = useState(0)
  const [addons, setAddons] = useState<WebAddon[]>([])
  const [selectedAddons, setSelectedAddons] = useState<Record<string, number>>({})
  const [account, setAccount] = useState<CommerceAccount | null>(null)
  const [walletSelected, setWalletSelected] = useState(false)
  const [commerceError, setCommerceError] = useState('')
  const [refreshingWallet, setRefreshingWallet] = useState(false)
  const orderAttempt = useRef<{ key: string; requestId: string; payment?: { order_id: string; payment_session_id: string } }>(null)

  useEffect(() => {
    setAccount(null)
    setWalletSelected(false)
  }, [user?.id])

  useEffect(() => {
    if (authLoading) return
    const controller = new AbortController()
    fetch('/api/web-commerce', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load benefits')
        const data = await response.json()
        if (controller.signal.aborted) return
        setCommerceEnabled(data.enabled === true)
        if (data.enabled) {
          setAddons(data.addons)
          setSelectedAddons(current => Object.fromEntries(
            (data.addons as WebAddon[]).filter(addon => current[addon.id] > 0)
              .map(addon => [addon.id, Math.min(current[addon.id], addon.max_quantity)]),
          ))
          setAccount(data.account)
        } else {
          setAddons([])
          setSelectedAddons({})
          setAccount(null)
          setWalletSelected(false)
        }
        setBenefitsStatus(data.enabled && user?.id && !data.account ? 'error' : 'ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) setBenefitsStatus('error')
      })
    return () => controller.abort()
  }, [open, user?.id, authLoading, benefitsAttempt])

  async function refreshWallet() {
    setRefreshingWallet(true)
    setCommerceError('')
    try {
      const response = await fetch('/api/web-commerce', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh' }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setAccount(data.account)
    } catch {
      setCommerceError('Could not refresh the wallet. Try again shortly.')
    } finally {
      setRefreshingWallet(false)
    }
  }

  // Coupon state
  const [couponInput,    setCouponInput]    = useState('')
  const [hasAppliedCoupon, setCouponApplied] = useState(false)
  const [couponCartKey, setCouponCartKey] = useState('')
  const [freeItems, setFreeItems] = useState<{ productId: string; quantity: number }[]>([])
  const [couponError,    setCouponError]    = useState('')
  const [couponDiscount, setCouponDiscount] = useState(0)
  const [couponLabel,    setCouponLabel]    = useState('')
  const couponInputRef    = useRef<HTMLInputElement>(null)
  const checkoutOpenedRef = useRef(false)

  const showReferralCode = commerceEnabled && (!user || (account?.settings.enabled && account.referralEligible))
  const cartKey = JSON.stringify([cart, deliveryFee])
  const currentCartKey = useRef(cartKey)
  currentCartKey.current = cartKey
  const couponApplied = hasAppliedCoupon && couponCartKey === cartKey

  const subtotal   = cart.reduce((s, c) => s + c.pricePerKg * c.quantity, 0)
  const referralApplied = commerceEnabled && couponApplied && /^BFREF-[A-F0-9]{12}$/.test(couponInput.trim())
  const addonsPaise = addons.reduce((sum, addon) => sum + addon.price_paise * (selectedAddons[addon.id] ?? 0), 0)
  const discount = couponApplied
    ? referralApplied ? Math.min(couponDiscount, subtotal, Math.max(0, subtotal + deliveryFee + addonsPaise / 100 - 1)) : couponDiscount
    : 0
  const beforeWalletPaise = Math.max(0, Math.round((subtotal + deliveryFee - discount) * 100) + addonsPaise)
  const availableWalletPaise = account?.balancePaise ?? 0
  const walletPaise = walletSelected ? Math.min(availableWalletPaise, Math.max(0, beforeWalletPaise - 100)) : 0
  const total = (beforeWalletPaise - walletPaise) / 100
  const totalPaise = Math.round(total * 100)
  const belowMin   = minOrderAmount > 0 && subtotal < minOrderAmount
  const morningPreorderActive = !soldOutNotice.enabled && (!storeOpen || outOfStockMode)
  const morningPreorderNote = soldOutNotice.enabled
    ? 'Sold-out preorder: deliver tomorrow at 9 AM.'
    : !storeOpen
    ? 'Store closed night preorder: deliver fresh between 7 AM - 9 AM.'
    : outOfStockMode
      ? 'Out-of-stock preorder: deliver fresh between 7 AM - 9 AM.'
    : null

  // Fetch settings + check stock freshness when cart opens
  useEffect(() => {
    if (!open) {
      setCouponInput('')
      setCouponApplied(false)
      setCouponError('')
      setCouponDiscount(0)
      setCouponLabel('')
      return
    }
    setError('')

    // Settings
    fetch('/api/settings', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        setCodEnabled(d.cod_enabled !== false)
        setCfEnabled(d.cashfree_enabled !== false)
        setStoreOpen(d.store_open !== false)
        // This is a separate operational state from the store schedule.
        // It allows preorder messaging without showing the store-closed message.
        // The parent supplies the current setting so the cart updates immediately.
      })
      .catch(() => {})

    // Out-of-stock check
    if (cart.length > 0) {
      fetch('/api/products', { cache: 'no-store' })
        .then(r => r.json())
        .then((products: { id: string; stock_quantity: number; name: string; weight_per_unit: number | null }[]) => {
          const oos = cart
            .filter(item => {
              const p = products.find(p => p.id === item.productId)
              return p && p.stock_quantity === 0
            })
            .map(item => item.name)
          setOutOfStock(oos)

          const wmap: Record<string, number | null> = {}
          for (const p of products) wmap[p.id] = p.weight_per_unit ?? null
          setWeightMap(wmap)
        })
        .catch(() => {})

      // Per-product display units (pc / g / kg) chosen by the admin
      fetch('/api/settings', { cache: 'no-store' })
        .then(r => r.json())
        .then(d => setUnitMap(d?.product_units && typeof d.product_units === 'object' ? d.product_units : {}))
        .catch(() => {})
    } else {
      setOutOfStock([])
    }
  }, [open, cart])

  useEffect(() => {
    if (open) {
      if (!checkoutOpenedRef.current) {
        checkoutOpenedRef.current = true
        window.dataLayer = window.dataLayer || []
        window.dataLayer.push({ ecommerce: null })
        window.dataLayer.push({
          event: 'begin_checkout',
          ecommerce: {
            value: total,
            coupon: couponApplied ? couponInput.trim().toUpperCase() : null,
            currency: 'INR',
            items: cart.map(c => ({
              item_id: c.productId,
              item_name: c.name,
              price: c.pricePerKg,
              quantity: c.quantity
            }))
          }
        })
      }
    } else {
      checkoutOpenedRef.current = false
    }
  }, [open])

  const showCOD = codEnabled
  const showCF  = cfEnabled

  function handleCheckout(mode: CheckoutMode) {
    if (couponChecking) return
    if (cart.length > 0) trackFunnelEvent('checkout_started')
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ ecommerce: null });
    window.dataLayer.push({
      event: 'add_payment_info',
      payment_type: mode === 'cod' ? 'COD' : 'Online',
      ecommerce: {
        payment_type: mode === 'cod' ? 'COD' : 'Online',
        value: total,
        coupon: couponApplied ? couponInput.trim().toUpperCase() : null,
        currency: 'INR',
        items: cart.map(c => ({
          item_id: c.productId,
          item_name: c.name,
          price: c.pricePerKg,
          quantity: c.quantity
        }))
      }
    });

    if (!user && !authLoading) { onClose(); onLoginRequired(); return }
    if (!user && authLoading) return  // still loading — ignore tap, spinner shows
    if (cart.length === 0) return
    setError('')
    setCheckoutMode(mode)
    setAddressOpen(true)
  }

  const [couponChecking, setCouponChecking] = useState(false)

  function getOrderAttempt(mode: CheckoutMode, address: DeliveryAddress) {
    const key = JSON.stringify([user?.id, mode, address, cartKey, totalPaise, selectedAddons, referralApplied, walletPaise, couponInput])
    if (orderAttempt.current?.key !== key) orderAttempt.current = { key, requestId: crypto.randomUUID() }
    return orderAttempt.current
  }

  function getWebBenefits(requestId: string) {
    if (!referralApplied && !walletPaise && !Object.keys(selectedAddons).length) return undefined
    return {
      requestId, addons: selectedAddons, useWallet: walletPaise > 0,
      referralCode: referralApplied ? couponInput.trim().toUpperCase() : undefined,
    }
  }

  async function validateCoupon(code: string) {
    if (commerceEnabled && /^BFREF-[A-F0-9]{12}$/.test(code)) {
      const response = await fetch('/api/web-commerce', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
      })
      return response.json()
    }
    const res = await fetch('/api/coupon/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        code,
        cart_items: cart,
        customer_phone: user?.phone ?? '',
        subtotal,
        delivery_fee: deliveryFee,
      }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error ?? 'Could not verify coupon. Please try again.')
    return data
  }

  async function applyCoupon() {
    if (couponChecking || loading) return
    setCouponError('')
    const entered = couponInput.trim().toUpperCase()
    if (!entered) { setCouponError(showReferralCode ? 'Enter a coupon or referral code' : 'Please enter a coupon code'); return }
    setCouponChecking(true)
    const requestedCartKey = cartKey
    try {
      const data = await validateCoupon(entered)
      if (currentCartKey.current !== requestedCartKey) {
        setCouponError('Your cart changed. Please apply the coupon again.')
        return
      }
      if (!data.valid) {
        setCouponError(data.error ?? 'Invalid coupon code')
        setCouponChecking(false)
        return
      }
      setCouponDiscount(data.discount)
      setCouponLabel(data.label)
      setCouponCartKey(requestedCartKey)
      setFreeItems(Array.isArray(data.freeItems) ? data.freeItems : [])
      setCouponApplied(true)
    } catch (error) {
      setCouponError(error instanceof Error && error.name === 'Error' ? error.message : 'Could not verify coupon. Please try again.')
    } finally {
      setCouponChecking(false)
    }
  }

  function removeCoupon() {
    setCouponApplied(false)
    setCouponDiscount(0)
    setCouponLabel('')
    setCouponInput('')
    setCouponError('')
  }

  function clearCart() {
    setSelectedAddons({})
    setWalletSelected(false)
    orderAttempt.current = null
    onClear()
  }

  function handleRetry() {
    setError('')
    if (lastAddr) {
      if (checkoutMode === 'cod') proceedCOD(lastAddr)
      else proceedCashfree(lastAddr)
    } else {
      setAddressOpen(true)
    }
  }

  // Show "slow connection" hint after 8 s; clear it when loading ends
  function startSlowTimer(): ReturnType<typeof setTimeout> {
    return setTimeout(() => setSlowConn(true), 8_000)
  }
  function stopSlowTimer(t: ReturnType<typeof setTimeout>) {
    clearTimeout(t)
    setSlowConn(false)
  }

  // Step 2a — Cashfree flow (direct URL redirect — no SDK, no Supabase calls)
  async function proceedCashfree(deliveryAddress: DeliveryAddress) {
    setLastAddr(deliveryAddress)
    setAddressOpen(false)
    setLoading(true)
    setPayStep('Creating order…')

    try {
      const attempt = getOrderAttempt('cashfree', deliveryAddress)
      if (couponApplied && !attempt.payment) {
        setPayStep('Checking coupon…')
        const data = await validateCoupon(couponInput.trim().toUpperCase())
        if (currentCartKey.current !== cartKey) {
          setLastAddr(null)
          throw new Error('Your cart changed. Review it before paying.')
        }
        if (!data.valid) {
          setCouponApplied(false)
          setLastAddr(null)
          throw new Error(`${data.error ?? 'This coupon is no longer available.'} Review your cart before paying.`)
        }
        if (Math.round(data.discount * 100) !== Math.round(couponDiscount * 100)) {
          setCouponDiscount(data.discount)
          setCouponLabel(data.label)
          setFreeItems(Array.isArray(data.freeItems) ? data.freeItems : [])
          setLastAddr(null)
          throw new Error('Your coupon discount changed. Review the updated total before paying.')
        }
        setPayStep('Creating order…')
      }
      // Use user prop directly — no Supabase network calls at all
      // Derive base URL from the current window so staging/dev redirects work too
      const baseUrl   = typeof window !== 'undefined' ? window.location.origin : 'https://blurufresh.com'
      const returnUrl = `${baseUrl}/thank-you?cashfree_order_id={order_id}`

      if (!attempt.payment) {
        const orderRes = await fetch('/api/cashfree/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount_inr:     total,
            customer_id:    user!.id,
            customer_name:  user!.name ?? 'Customer',
            customer_email: `${user!.id}@blurufresh.com`,
            customer_phone: deliveryAddress.customerPhone || user!.phone || '9999999999',
            return_url:     returnUrl,
          }),
        })


        if (!orderRes.ok) {
          const errJson = await orderRes.json().catch(() => ({ error: orderRes.status }))
          throw new Error(`Order failed: ${errJson.detail ?? errJson.error ?? orderRes.status}`)
        }

        const payment = await orderRes.json()
        if (!payment.payment_session_id || !payment.order_id) throw new Error('No payment session returned')
        attempt.payment = payment
      }
      const { order_id, payment_session_id } = attempt.payment!

      // Save order to DB with pending status BEFORE redirecting.
      // This ensures the webhook can find and mark it as paid even if the user
      // closes the browser before being redirected back.
      setPayStep('Saving order…')
      const dbRes = await withTimeout(
        fetch('/api/orders/cod', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id:           user!.id,
            items:             cart,
            total_amount:      total,
            payment_status:    'pending',
            order_status:      'placed',
            cashfree_order_id: order_id,
            delivery_address:  deliveryAddress,
            notes:             morningPreorderNote,
            customer_phone:    deliveryAddress.customerPhone || null,
            customer_name:     deliveryAddress.customerName  || null,
            coupon_code:       couponApplied && !referralApplied ? couponInput.trim().toUpperCase() : null,
            web_benefits:      getWebBenefits(attempt.requestId),
            coupon_discount:   couponApplied ? couponDiscount : 0,
            analytics_device_id: getAnalyticsDeviceId(),
          }),
        }),
        20_000,
        'Server took too long — please try again.'
      )
      const dbData = await dbRes.json().catch(() => ({}))
      if (!dbRes.ok) {
        if (dbRes.status === 409) {
          setLastAddr(null)
          orderAttempt.current = null
        }
        throw new Error(dbData.error ?? `Failed to save order (${dbRes.status})`)
      }
      const realOrderId = dbData.id

      // Store cashfree order ID and supporting tracking data for the thank-you conversion event.
      localStorage.setItem('bf-pending-payment', JSON.stringify({
        cashfreeOrderId: order_id,
        realOrderId,
        total,
        coupon: couponApplied ? couponInput.trim().toUpperCase() : null,
        cart,
        currency: 'INR',
        paymentType: 'Online',
      }))

      // Clear cart now — order is safely in DB, no need to keep it locally
      onClear()

      setPayStep('Redirecting to payment…')
      // Use Cashfree SDK to redirect — ensures session state is set up correctly
      const { load } = await import('@cashfreepayments/cashfree-js')
      const cashfree = await load({ mode: 'production' })
      await cashfree.checkout({
        paymentSessionId: payment_session_id,
        redirectTarget: '_self',
      })
    } catch (e) {
      localStorage.removeItem('bf-pending-payment')
      setPayStep('')
      setError(e instanceof Error ? e.message : 'Something went wrong')
      setLoading(false)
    }
  }

  // Step 2b — COD flow
  async function proceedCOD(deliveryAddress: DeliveryAddress) {
    setLastAddr(deliveryAddress)
    setAddressOpen(false)
    setLoading(true)
    const slowTimer = startSlowTimer()
    try {
      const attempt = getOrderAttempt('cod', deliveryAddress)
      // Route through the server-side API so we use the service-role key.
      // This is faster (bypasses RLS round-trip) and lets us set a hard
      // 25-second timeout so the UI never gets permanently stuck on cold starts.
      const res = await withTimeout(
        fetch('/api/orders/cod', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id:          user!.id,
            items:            cart,
            total_amount:     total,
            payment_status:   'cod',
            order_status:     'placed',
            delivery_address: deliveryAddress,
            notes:            morningPreorderNote,
            customer_phone:   deliveryAddress.customerPhone || null,
            customer_name:    deliveryAddress.customerName  || null,
            coupon_code:      couponApplied && !referralApplied ? couponInput.trim().toUpperCase() : null,
            web_benefits:     getWebBenefits(attempt.requestId),
            coupon_discount:  couponApplied ? couponDiscount : 0,
            analytics_device_id: getAnalyticsDeviceId(),
          }),
        }),
        25_000,
        'The server took too long to respond. Supabase may be waking up — please try again in a moment.'
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 409) orderAttempt.current = null
        throw new Error(data.error ?? `Server error ${res.status}`)
      }
      stopSlowTimer(slowTimer)

      orderAttempt.current = null
      setSelectedAddons({})
      setWalletSelected(false)
      const realOrderId = data.id || data.order_id || data.razorpay_order_id || `cod-${Date.now()}`
      localStorage.setItem('bf-pending-payment', JSON.stringify({
        realOrderId,
        total,
        coupon: couponApplied ? couponInput.trim().toUpperCase() : null,
        cart,
        currency: 'INR',
        paymentType: 'COD',
      }))

      setLoading(false)
      onOrderPlaced()
      window.location.href = `/thank-you?cod=1&order_id=${encodeURIComponent(String(realOrderId))}`
    } catch (e) {
      stopSlowTimer(slowTimer)
      setError(e instanceof Error ? e.message : 'Something went wrong')
      setLoading(false)
    }
  }

  function onAddressConfirmed(addr: DeliveryAddress) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ ecommerce: null });
    window.dataLayer.push({
      event: 'add_shipping_info',
      ecommerce: {
        value: total,
        coupon: couponApplied ? couponInput.trim().toUpperCase() : null,
        currency: 'INR',
        items: cart.map(c => ({
          item_id: c.productId,
          item_name: c.name,
          price: c.pricePerKg,
          quantity: c.quantity
        }))
      }
    });

    onDeliveryAddressSaved?.(addr)
    if (checkoutMode === 'cod') proceedCOD(addr)
    else proceedCashfree(addr)
  }

  if (!open) return null
  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0)

  return (
    <>
      <div
        className="fixed inset-0 z-[2147483000] flex items-end justify-center"
        onClick={e => { if (e.target === e.currentTarget) onClose() }}
      >
        <div className="pointer-events-none absolute inset-0 bg-[#200d33]/55 backdrop-blur-sm animate-fade-in" />

        <div
          className={`${styles.sheet} relative flex w-full max-w-[450px] flex-col rounded-t-[28px] animate-slide-up motion-reduce:animate-none`}
          role="dialog"
          aria-modal="true"
          aria-label="Your cart"
        >
          <div className="flex justify-center pt-2.5" aria-hidden="true">
            <div className="h-1 w-9 rounded-full bg-[#ded4df]" />
          </div>
          <div className={styles.header}>
            <div className={styles.title}>
              <ShoppingBag size={17} className={styles.titleIcon} />
              <h2>Your Cart</h2>
              {itemCount > 0 && <span className={styles.count}>{itemCount} {itemCount === 1 ? 'item' : 'items'}</span>}
            </div>
            <div className={styles.headerActions}>
              {cart.length > 0 && (
                <button type="button" onClick={clearCart} disabled={loading} className={styles.clear} aria-label="Clear cart">
                  <Trash2 size={13} /> Clear
                </button>
              )}
              <button type="button" onClick={onClose} className={styles.close} aria-label="Close cart"><X size={17} /></button>
            </div>
          </div>

          <div className={styles.content}>
            {morningPreorderActive && (
              <div
                className="rounded-3xl px-4 py-4"
                style={{
                  background: 'linear-gradient(135deg, #fff7ed 0%, #fef3c7 48%, #fff7ed 100%)',
                  border: '2px solid rgba(217,119,6,.35)',
                  boxShadow: '0 14px 34px rgba(217,119,6,.22)',
                }}
              >
                <div className="flex items-start gap-3">
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                    style={{
                      background: 'linear-gradient(135deg,#f59e0b,#d97706)',
                      color: '#fff',
                      fontSize: 24,
                      boxShadow: '0 8px 20px rgba(217,119,6,.35)',
                    }}
                  >
                    🌙
                  </div>
                  <div className="min-w-0">
                    <p
                      className="text-sm font-black uppercase"
                      style={{ color: '#7c2d12', letterSpacing: '0.04em', lineHeight: 1.15 }}
                    >
                      {!storeOpen ? 'Store is closed now' : 'Temporarily out of stock'}
                    </p>
                    <p className="mt-1 text-[13px] font-bold leading-relaxed" style={{ color: '#1f110b' }}>
                      {!storeOpen
                        ? 'Your order will be cut fresh and delivered to you in the morning between '
                        : 'You can place your preorder now. It will be cut fresh and delivered in the morning between '}
                      <span style={{ color: '#d97706', fontWeight: 900 }}>7 AM - 9 AM</span>.
                    </p>
                  </div>
                </div>
              </div>
            )}
            {soldOutNotice.enabled && <SoldOutNotice style={soldOutNotice.style} />}
            {cart.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3">
                <span className="text-5xl">🛒</span>
                <p className="text-sm font-medium" style={{ color: 'rgba(22,20,15,.35)' }}>Your cart is empty</p>
              </div>
            ) : (
              <>
                {cart.map(item => {
                  const weight = formatUnit(weightMap[item.productId] ?? item.weightPerUnit, unitMap[item.productId])
                  const freeQuantity = couponApplied ? freeItems.find(free => free.productId === item.productId)?.quantity : 0
                  return (
                    <div key={item.productId} className={styles.item}>
                      <div className={styles.thumbnail} aria-hidden="true">
                        {item.imageUrl ? (
                          // Product URLs come from the same catalog used by the storefront.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imageUrl} alt="" decoding="async" />
                        ) : <span>🍗</span>}
                      </div>
                      <div>
                        <p className={styles.itemName}>{item.name}</p>
                        <p className={styles.itemMeta}>{formatPaise(Math.round(item.pricePerKg * 100))}{weight && ` · ${weight}`}</p>
                        {item.pieceSize && <p className={styles.piece}>{item.pieceSize} pieces</p>}
                        {item.itemNote && <p className={styles.itemMeta}>Note: {item.itemNote}</p>}
                        {!!freeQuantity && <p className={styles.piece}>{freeQuantity} of {item.quantity} packs FREE</p>}
                      </div>
                      <div className={styles.itemControls}>
                        <div className={styles.stepper}>
                          <button type="button" onClick={() => onUpdateQty(item.productId, item.quantity - 1)}
                            aria-label={`Remove one ${item.name}`} disabled={loading}><Minus size={15} /></button>
                          <span>{item.quantity} pc{item.quantity === 1 ? '' : 's'}</span>
                          <button type="button" onClick={() => onUpdateQty(item.productId, item.quantity + 1)}
                            aria-label={`Add one ${item.name}`} disabled={loading}><Plus size={15} /></button>
                        </div>
                        <strong className={styles.price}>{formatPaise(Math.round(item.pricePerKg * item.quantity * 100))}</strong>
                      </div>
                    </div>
                  )
                })}

                {outOfStock.length > 0 && (
                  <div className="flex items-start gap-2.5 rounded-2xl px-3.5 py-3" style={{ background: 'rgba(239,68,68,.1)', border: '1px solid rgba(239,68,68,.25)' }}>
                    <AlertTriangle size={15} color="#f87171" className="shrink-0 mt-0.5" strokeWidth={2.2} />
                    <div>
                      <p className="text-xs font-bold" style={{ color: '#fca5a5' }}>Some items are now out of stock</p>
                      <p className="text-[11px] mt-0.5" style={{ color: '#f87171' }}>{outOfStock.join(', ')} — remove them to proceed.</p>
                    </div>
                  </div>
                )}

                {benefitsStatus === 'loading' && addons.length === 0 && (
                  <p className={styles.addonMeta} role="status">Checking add-ons and referral eligibility…</p>
                )}
                {benefitsStatus === 'error' && (
                  <div className={styles.coupon}>
                    <p className={styles.error} role="status">Could not refresh cart benefits.</p>
                    <button type="button" className={styles.apply} onClick={() => {
                      setBenefitsStatus('loading')
                      setBenefitsAttempt(current => current + 1)
                    }}>Retry</button>
                  </div>
                )}
                {addons.length > 0 && (
                  <div className={styles.addons} role="region" aria-label="Optional add-ons">
                    <h3 className={styles.sectionTitle}><Gift size={15} /> Optional add-ons</h3>
                    {addons.map(addon => {
                      const quantity = selectedAddons[addon.id] ?? 0
                      const changeQuantity = (value: number) => setSelectedAddons(current => {
                        const next = { ...current }
                        if (value === 0) delete next[addon.id]
                        else next[addon.id] = value
                        return next
                      })
                      return (
                        <div key={addon.id} className={styles.addon}>
                          <div>
                            <p className={styles.addonName}>{addon.name}</p>
                            <p className={styles.addonMeta}>
                              {addon.price_paise ? formatPaise(addon.price_paise) : <span className={styles.addonFree}>Free</span>}
                              {' · '}{addon.max_quantity === 1 ? '1 per order' : `Up to ${addon.max_quantity} per order`}
                            </p>
                          </div>
                          {quantity > 0 ? (
                            <div className={styles.stepper}>
                              <button type="button" disabled={loading} onClick={() => changeQuantity(quantity - 1)}
                                aria-label={`Remove one ${addon.name}`}><Minus size={14} /></button>
                              <span>{quantity}</span>
                              <button type="button" disabled={loading || quantity >= addon.max_quantity} onClick={() => changeQuantity(quantity + 1)}
                                aria-label={`Add one ${addon.name}`}><Plus size={14} /></button>
                            </div>
                          ) : (
                            <button type="button" className={styles.add} disabled={loading} onClick={() => changeQuantity(1)}
                              aria-label={`Add ${addon.name}`}><Plus size={13} /> Add</button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className={styles.coupon}>
                  <label className={styles.sectionTitle} htmlFor="cart-coupon-code">
                    <Tag size={15} /> {showReferralCode ? 'Coupon or referral code' : 'Coupon code'}
                    <span className={styles.optional}>· optional</span>
                  </label>
                  {couponApplied ? (
                    <div className={styles.applied}>
                      <CheckCircle2 size={16} className="shrink-0" />
                      <div className={styles.appliedText}>
                        <strong>{couponInput.toUpperCase()}</strong>
                        <p>{couponLabel} applied · Save {formatPaise(Math.round(discount * 100))}</p>
                      </div>
                      <button type="button" disabled={loading} onClick={removeCoupon}>Remove</button>
                    </div>
                  ) : (
                    <div className={styles.couponForm}>
                      <input
                        id="cart-coupon-code"
                        ref={couponInputRef}
                        type="text" placeholder={showReferralCode ? 'Enter coupon or referral code' : 'Enter coupon code'}
                        value={couponInput}
                        disabled={couponChecking || loading}
                        onChange={e => { setCouponInput(e.target.value.toUpperCase()); setCouponError('') }}
                        onKeyDown={e => e.key === 'Enter' && applyCoupon()}
                        maxLength={20}
                        className={styles.codeInput}
                      />
                      <button type="button" onClick={applyCoupon} disabled={couponChecking || loading} className={styles.apply}>
                        {couponChecking ? <Loader2 size={15} className="animate-spin" aria-label="Checking code" /> : 'Apply'}
                      </button>
                    </div>
                  )}
                  {couponError && <p role="alert" className={styles.error}>{couponError}</p>}
                </div>

                {account && (
                  <div className={styles.wallet}>
                    <div className={styles.walletRow}>
                      {availableWalletPaise > 0 ? (
                        <label>
                          <input type="checkbox" checked={walletSelected} disabled={loading} onChange={event => setWalletSelected(event.target.checked)} />
                          Use Bluru Wallet
                        </label>
                      ) : (
                        <span className={styles.walletLabel}><Wallet size={15} /> Bluru Wallet</span>
                      )}
                      <span>{formatPaise(availableWalletPaise)} available</span>
                    </div>
                    {(account.pendingReferral || account.activity.some(item => item.label === 'Reserved for payment')) && (
                      <button type="button" className={styles.walletCheck} disabled={refreshingWallet || loading} onClick={refreshWallet}>
                        {refreshingWallet ? 'Checking payment…' : 'Check pending payment'}
                      </button>
                    )}
                    {commerceError && <p role="alert" className={styles.error}>{commerceError}</p>}
                  </div>
                )}

                <div className={styles.summary} aria-label="Order summary">
                  <div className={styles.summaryRow}>
                    <span>Subtotal</span><strong>{formatPaise(Math.round(subtotal * 100))}</strong>
                  </div>
                  <div className={styles.summaryRow}>
                    <span>Delivery fee</span>
                    <strong className={deliveryFee ? undefined : styles.savings}>{deliveryFee ? formatPaise(Math.round(deliveryFee * 100)) : 'Free'}</strong>
                  </div>
                  {Object.keys(selectedAddons).length > 0 && (
                    <div className={styles.summaryRow}><span>Add-ons</span><strong>{addonsPaise ? formatPaise(addonsPaise) : 'Free'}</strong></div>
                  )}
                  {couponApplied && (
                    <div className={styles.summaryRow}>
                      <span>{couponInput.toUpperCase()}</span><strong className={styles.savings}>−{formatPaise(Math.round(discount * 100))}</strong>
                    </div>
                  )}
                  {walletPaise > 0 && (
                    <div className={styles.summaryRow}>
                      <span>Bluru Wallet</span><strong className={styles.credit}>−{formatPaise(walletPaise)}</strong>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {cart.length > 0 && (
            <div className={styles.footer}>
              <div className={styles.total}>
                <span>Total</span>
                <div>
                  {couponApplied && <del>{formatPaise(Math.round((subtotal + deliveryFee) * 100) + addonsPaise)}</del>}
                  <strong>{formatPaise(totalPaise)}</strong>
                </div>
              </div>
              {belowMin && (
                <p className={styles.warning}>Minimum order is ₹{minOrderAmount}. Add ₹{(minOrderAmount - subtotal).toFixed(0)} more to proceed.</p>
              )}
              {error && (
                <div role="alert" className={styles.warning}>
                  <p>{error}</p>
                  <button type="button" onClick={handleRetry}><RotateCcw size={12} /> Try again</button>
                </div>
              )}
              {outOfStock.length > 0 && <p className={styles.warning}>Remove out-of-stock items before checking out</p>}
              <div className={styles.payments}>
                {showCF && (
                  <button
                    onClick={() => handleCheckout('cashfree')}
                    disabled={loading || belowMin || outOfStock.length > 0}
                    className={styles.pay}
                  >
                    {loading && checkoutMode === 'cashfree'
                      ? <><Loader2 size={18} className="animate-spin" /> {payStep || 'Processing…'}</>
                      : <><ShieldCheck size={18} /> Pay {formatPaise(totalPaise)} Online</>}
                  </button>
                )}

                {showCOD && (
                  <button
                    onClick={() => handleCheckout('cod')}
                    disabled={loading || belowMin || outOfStock.length > 0}
                    className={styles.cod}
                  >
                    {loading && checkoutMode === 'cod'
                      ? <><Loader2 size={16} className="animate-spin" /> {slowConn ? 'Waking server up…' : 'Placing order…'}</>
                      : <><Banknote size={16} /> Cash on Delivery</>}
                  </button>
                )}
              </div>
              {loading && slowConn && <p className={styles.security}>Server is waking up — usually under 30s</p>}
              <p className={styles.security}><LockKeyhole size={11} /> Secure checkout</p>
            </div>
          )}
        </div>
      </div>

      <AddressSheet
        open={addressOpen}
        onClose={() => setAddressOpen(false)}
        onConfirm={onAddressConfirmed}
        savedPincode={savedPincode}
      />
    </>
  )
}
