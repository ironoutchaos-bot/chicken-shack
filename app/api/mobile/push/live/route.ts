export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
import { NextRequest, NextResponse } from 'next/server'
import { getIronSession } from 'iron-session'
import { cookies } from 'next/headers'
import { sessionOptions, type SessionData } from '@/lib/session'

const text = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : null

/** An iPhone tells the store where its live card for one of the customer's own orders can be reached. */
export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ error: 'Not configured' }, { status: 503 })
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  if (!session.userId) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const order = text(body?.orderId, /^[a-zA-Z0-9_-]{1,100}$/)
  const card = text(body?.token, /^[0-9a-f]{32,1024}$/)
  const device = text(body?.device, /^[a-zA-Z0-9_:-]{20,4096}$/)
  if (!order || !card || !device) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const at = Number(body?.arrivesAt)
  const arrives = Number.isFinite(at) && Math.abs(at - Date.now()) < 2 * 86400000 ? new Date(at).toISOString() : null
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  try {
    const owned = await fetch(
      `${url}/rest/v1/orders?id=eq.${encodeURIComponent(order)}&user_id=eq.${encodeURIComponent(session.userId)}&select=id&limit=1`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(8000) }
    )
    if (!owned.ok) throw new Error('orders')
    if (!(await owned.json()).length) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    const saved = await fetch(`${url}/rest/v1/mobile_live_cards?on_conflict=order_id,device_token`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ order_id: order, device_token: device, user_id: session.userId, card_token: card, arrives_at: arrives, updated_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(8000),
    })
    if (!saved.ok) throw new Error('save')
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Temporarily unavailable' }, { status: 503 })
  }
}
