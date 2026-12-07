export const dynamic = 'force-dynamic'

/**
 * Admin login — sets a signed session token rather than storing the raw
 * password as the cookie value, so interception of the cookie does not
 * reveal the admin password.
 */
import { NextRequest, NextResponse } from 'next/server'
import { makeAdminToken, safeEqual } from '@/lib/admin-session'

export async function POST(req: NextRequest) {
  try {
    const { password } = await req.json()
    if (!safeEqual(String(password ?? ''), process.env.ADMIN_PASSWORD ?? '')) {
      return NextResponse.json({ error: 'Wrong password' }, { status: 401 })
    }
    const res = NextResponse.json({ ok: true })
    res.cookies.set('admin_token', makeAdminToken(process.env.ADMIN_PASSWORD!), {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path:     '/',
      maxAge:   60 * 60 * 8, // 8 hours
    })
    return res
  } catch {
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.delete('admin_token')
  return res
}
