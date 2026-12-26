'use client'

import { useEffect } from 'react'

/**
 * Cashfree normally brings the customer back to /thank-you. When its page sends them round to the UPI app again
 * instead, they reach the store by going back or opening it afresh. A payment that did go through is then shown as confirmed.
 */
export default function PaymentReturn() {
  useEffect(() => {
    let checking = false, stopped = false

    async function check() {
      if (checking || stopped || document.visibilityState === 'hidden') return
      const { pathname, search } = window.location
      // These two already finish the payment themselves.
      if (pathname === '/thank-you' || new URLSearchParams(search).has('cashfree_order_id')) return
      let orderId: unknown
      try { orderId = JSON.parse(localStorage.getItem('bf-pending-payment') || '{}')?.cashfreeOrderId } catch { return }
      if (typeof orderId !== 'string' || !orderId.startsWith('cf_')) return
      checking = true
      try {
        const paid = await fetch('/api/cashfree/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order_id: orderId }),
        })
        if (paid.ok && !stopped) window.location.replace(`/thank-you?cashfree_order_id=${encodeURIComponent(orderId)}`)
      } catch {
        // Checked again the next time the page is shown.
      } finally {
        checking = false
      }
    }

    const show = () => { void check() }
    show()
    // "pageshow" is the browser's Back button; the other is a return from the UPI app.
    window.addEventListener('pageshow', show)
    document.addEventListener('visibilitychange', show)
    return () => {
      stopped = true
      window.removeEventListener('pageshow', show)
      document.removeEventListener('visibilitychange', show)
    }
  }, [])

  return null
}
