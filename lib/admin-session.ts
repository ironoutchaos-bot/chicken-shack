import type { NextRequest } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'

/** Derives a short HMAC token from the admin password so the password itself
 *  is never stored in the cookie. */
export function makeAdminToken(password: string): string {
  return createHmac('sha256', password).update('admin-session-v1').digest('hex')
}

/** Constant-time comparison to resist timing attacks. */
export function safeEqual(a: string, b: string): boolean {
  try {
    return timingSafeEqual(Buffer.from(a), Buffer.from(b))
  } catch {
    return false
  }
}

export function isAdminRequest(req: NextRequest): boolean {
  const token    = req.cookies.get('admin_token')?.value ?? ''
  const expected = makeAdminToken(process.env.ADMIN_PASSWORD ?? '')
  return !!token && safeEqual(token, expected)
}
