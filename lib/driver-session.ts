import { createHash, createHmac, timingSafeEqual } from 'crypto'

/** SHA-256 hash of the password for storage/comparison. */
export function hashPassword(password: string): string {
  return createHash('sha256').update(password).digest('hex')
}

/**
 * Signs the driver UUID with HMAC-SHA256 to produce an unforgeable token.
 * The token is what gets stored in the cookie — not the raw UUID.
 */
export function signDriverToken(driverId: string): string {
  const secret = process.env.SESSION_SECRET ?? 'driver-token-secret'
  return `${driverId}.${createHmac('sha256', secret).update(driverId).digest('hex')}`
}

/** Verifies and extracts the driver UUID from a signed token. Returns null if invalid. */
export function verifyDriverToken(token: string): string | null {
  const dot = token.lastIndexOf('.')
  if (dot === -1) return null
  const driverId  = token.slice(0, dot)
  const expected  = signDriverToken(driverId)
  try {
    if (!timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return null
  } catch {
    return null
  }
  return driverId
}
