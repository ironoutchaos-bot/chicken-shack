import { cookies } from 'next/headers'
import { getIronSession } from 'iron-session'
import { sessionOptions, type SessionData } from '@/lib/session'
import {
  checked, commerceDb, commerceEnabled, commerceErrorMessage, readCommerceAccount, referralCodePattern, releaseExpiredPayments,
} from '@/lib/web-commerce'

export async function GET() {
  if (!commerceEnabled()) return Response.json({ enabled: false })
  try {
    const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
    const [addons, account] = await Promise.all([
      commerceDb().from('web_addons').select('id,name,price_paise,max_quantity,active')
        .eq('active', true).order('created_at').limit(100),
      session.userId ? readCommerceAccount(session.userId) : null,
    ])
    return Response.json({
      enabled: true, addons: checked(addons), account, customerId: session.userId ?? null,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[web-commerce GET]', error)
    return Response.json({ error: 'Store benefits are temporarily unavailable' }, { status: 503 })
  }
}

export async function POST(request: Request) {
  if (!commerceEnabled()) return Response.json({ error: 'Store benefits are unavailable' }, { status: 404 })
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  if (!session.userId) return Response.json({ error: 'Sign in to use a referral code' }, { status: 401 })
  try {
    const body = await request.json()
    if (body?.action === 'refresh') {
      await releaseExpiredPayments(session.userId)
      return Response.json({ account: await readCommerceAccount(session.userId) })
    }
    const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
    if (!referralCodePattern.test(code)) return Response.json({ valid: false, error: 'Invalid referral code' })
    await releaseExpiredPayments(session.userId)
    const { data, error } = await commerceDb().rpc('web_referral_offer', { customer: session.userId, entered_code: code })
    if (error?.code === 'P0001') return Response.json({ valid: false, error: commerceErrorMessage(error.message) })
    if (error) throw error
    return Response.json({ valid: true, discount: data.discount_paise / 100, label: 'Referral' })
  } catch (error) {
    console.error('[web-commerce POST]', error)
    return Response.json({ valid: false, error: 'Could not check store benefits. Try again shortly.' }, { status: 503 })
  }
}
