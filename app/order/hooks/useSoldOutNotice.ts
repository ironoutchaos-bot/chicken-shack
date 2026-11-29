'use client'

import { useEffect, useState } from 'react'
import { parseSoldOutNotice, SOLD_OUT_DEFAULTS } from '@/lib/sold-out'

export function useSoldOutNotice() {
  const [notice, setNotice] = useState(SOLD_OUT_DEFAULTS)
  useEffect(() => {
    let disposed = false
    let inFlight = false
    const controller = new AbortController()
    const refresh = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const response = await fetch('/api/settings', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) return
        const data = await response.json()
        if (!disposed) setNotice(parseSoldOutNotice(data.sold_out_notice))
      } catch { /* Keep the last known state; checkout also verifies on the server. */ }
      finally { inFlight = false }
    }
    const visibleRefresh = () => { if (document.visibilityState === 'visible') void refresh() }
    void refresh()
    const timer = setInterval(visibleRefresh, 15_000)
    document.addEventListener('visibilitychange', visibleRefresh)
    window.addEventListener('focus', visibleRefresh)
    window.addEventListener('online', visibleRefresh)
    return () => {
      disposed = true
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visibleRefresh)
      window.removeEventListener('focus', visibleRefresh)
      window.removeEventListener('online', visibleRefresh)
    }
  }, [])
  return notice
}
