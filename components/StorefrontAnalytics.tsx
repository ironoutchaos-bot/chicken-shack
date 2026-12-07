'use client'

import { Analytics } from '@vercel/analytics/next'

const excludedPaths = ['/admin', '/driver', '/order-history', '/payment-complete', '/thank-you']

export default function StorefrontAnalytics() {
  return (
    <Analytics beforeSend={event => {
      const url = new URL(event.url, window.location.origin)
      if (excludedPaths.some(path => url.pathname === path || url.pathname.startsWith(path + '/'))) return null
      url.search = ''
      url.hash = ''
      return { ...event, url: url.toString() }
    }} />
  )
}
