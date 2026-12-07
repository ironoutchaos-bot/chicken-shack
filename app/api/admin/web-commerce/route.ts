import { NextRequest } from 'next/server'
import { isAdminRequest } from '@/lib/admin-session'
import { checked, commerceDb, commerceEnabled, readReferralSettings, uuidPattern } from '@/lib/web-commerce'

function authorized(request: NextRequest) {
  return Boolean(process.env.ADMIN_PASSWORD && isAdminRequest(request))
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  if (!commerceEnabled()) return Response.json({ error: 'Store benefits are disabled' }, { status: 404 })
  try {
    const db = commerceDb()
    const [settings, addons, recent] = await Promise.all([
      readReferralSettings(),
      db.from('web_addons').select('id,name,price_paise,max_quantity,active').order('created_at'),
      db.from('web_order_benefits').select('order_id,reward_paise,orders!inner(created_at,order_status,payment_status)')
        .not('referrer_id', 'is', null).order('created_at', { ascending: false }).limit(10),
    ])
    return Response.json({ settings, addons: checked(addons), recent: checked(recent) })
  } catch (error) {
    console.error('[admin web-commerce GET]', error)
    return Response.json({ error: 'Could not load store benefits' }, { status: 503 })
  }
}

export async function PATCH(request: NextRequest) {
  if (!authorized(request)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  if (!commerceEnabled()) return Response.json({ error: 'Store benefits are disabled' }, { status: 404 })
  const money = (value: unknown, minimum: number): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 1_000_000
  try {
    const body = await request.json()
    const db = commerceDb()
    if (body?.kind === 'referrals') {
      const { enabled, discount_paise, reward_paise } = body
      if (typeof enabled !== 'boolean' || !money(discount_paise, 100) || !money(reward_paise, 100)) {
        return Response.json({ error: 'Enter valid discount and reward amounts' }, { status: 400 })
      }
      checked(await db.from('web_referral_settings').update({ enabled, discount_paise, reward_paise }).eq('id', true).select().single())
    } else if (body?.kind === 'addon') {
      const { id, price_paise, max_quantity, active } = body
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name || name.length > 80 || !money(price_paise, 0) || !Number.isInteger(max_quantity) ||
          max_quantity < 1 || max_quantity > 10 || typeof active !== 'boolean' ||
          (id != null && (typeof id !== 'string' || !uuidPattern.test(id)))) {
        return Response.json({ error: 'Enter a name, a valid price and a quantity limit between 1 and 10' }, { status: 400 })
      }
      const addon = { name, price_paise, max_quantity, active }
      const table = db.from('web_addons')
      checked(await (id ? table.update(addon).eq('id', id) : table.insert(addon)).select().single())
    } else {
      return Response.json({ error: 'Invalid request' }, { status: 400 })
    }
    return Response.json({ ok: true })
  } catch (error) {
    console.error('[admin web-commerce PATCH]', error)
    return Response.json({ error: 'Could not save store benefits' }, { status: 503 })
  }
}
