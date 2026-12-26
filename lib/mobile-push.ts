import { createHash, createSign } from 'node:crypto'
import { after } from 'next/server'
type PushJob = {
  id: string
  event_key: string
  role: 'customer' | 'driver'
  recipient_id?: string | null
  order_id: string
  kind: 'order_status' | 'driver_dispatch'
  title: string
  body: string
  attempts: number
}
type Device = { token: string; recipient_id: string }
export type MobilePushInput = Omit<PushJob, 'id' | 'attempts'>
type Sender = {
  access?: { value: string; expires: number }
  pending?: Promise<string>
}
const defaultSender: Sender = {}
const filmSender: Sender = {}
const filmPrefix = 'bluru-test/'
function configured() {
  return (
    process.env.MOBILE_PUSH_ENABLED === 'true' &&
    !!process.env.FIREBASE_SERVICE_ACCOUNT_JSON &&
    !!process.env.SUPABASE_SERVICE_ROLE_KEY
  )
}
async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('mobile-push-db-unconfigured')
  const result = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!result.ok) throw new Error(`mobile-push-db-${result.status}`)
  const raw = await result.text()
  return (raw ? JSON.parse(raw) : undefined) as T
}
function serviceAccount(film: boolean) {
  const raw = film
    ? process.env.FILM_FIREBASE_SERVICE_ACCOUNT_JSON
    : process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  if (!raw) throw new Error('mobile-push-service-account-missing')
  const account = JSON.parse(raw) as { client_email: string; private_key: string; project_id: string }
  if (!account.client_email || !account.private_key || !account.project_id ||
      (film && account.project_id !== 'bluru-test')) {
    throw new Error('mobile-push-service-account-invalid')
  }
  return account
}

async function bearer(sender: Sender, account: ReturnType<typeof serviceAccount>) {
  if (sender.access && sender.access.expires > Date.now()) return sender.access.value
  if (sender.pending) return sender.pending
  sender.pending = (async () => {
    const now = Math.floor(Date.now() / 1000)
    const encoded = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const unsigned = `${encoded({ alg: 'RS256', typ: 'JWT' })}.${encoded({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })}`
    const signature = createSign('RSA-SHA256')
      .update(unsigned)
      .sign(account.private_key)
      .toString('base64url')
    const result = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!result.ok) throw new Error(`mobile-push-oauth-${result.status}`)
    const data = (await result.json()) as {
      access_token?: string
      expires_in?: number
    }
    if (!data.access_token) throw new Error('mobile-push-oauth-invalid')
    sender.access = {
      value: data.access_token,
      expires: Date.now() + (data.expires_in ?? 3600) * 1000 - 120000,
    }
    return data.access_token
  })()
  try {
    return await sender.pending
  } finally {
    sender.pending = undefined
  }
}
export function scheduleFilmCancellation(userId: string, orderId: string) {
  scheduleMobilePush({
    event_key: `order:${orderId}:cancelled:${userId}`,
    role: 'customer', recipient_id: userId, order_id: orderId,
    kind: 'order_status', title: 'Order cancelled', body: 'Your order was cancelled.',
  })
}

export function scheduleMobilePush(input: MobilePushInput) {
  if (!configured()) return
  // Request lifetime is extended by Next after; persisted events survive subsequent send failures.
  try {
    after(async () => {
      try {
        await db('mobile_push_outbox?on_conflict=event_key', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({
            ...input,
            expires_at: new Date(
              Date.now() + (input.role === 'driver' ? 600 : 86400) * 1000
            ).toISOString(),
          }),
        })
        await drainMobilePush(5)
      } catch (error) {
        console.error(
          '[mobile push]',
          error instanceof Error ? error.message : 'failed'
        )
      }
    })
  } catch {
    console.error('[mobile push] scheduling unavailable; web flow continues')
  }
}
export async function drainMobilePush(limit = 10) {
  if (!configured()) return { configured: false, accepted: 0, failed: 0, skipped: 0 }
  const jobs = await db<PushJob[]>('rpc/claim_mobile_push_jobs', {
    method: 'POST',
    body: JSON.stringify({ p_limit: limit }),
  })
  const deadline = Date.now() + 30000
  let accepted = 0,
    failed = 0,
    skipped = 0
  for (const job of jobs) {
    try {
      if (Date.now() >= deadline) throw new Error('mobile-push-worker-budget')
      let recipients = job.recipient_id ? [job.recipient_id] : []
      if (job.role === 'driver') {
        const [order] = await db<{ order_status: string; payment_status: string }[]>(
          `orders?id=eq.${encodeURIComponent(job.order_id)}&select=order_status,payment_status&limit=1`
        )
        if (!order || !['cod', 'paid'].includes(order.payment_status)
            || ['cancelled', 'delivered'].includes(order.order_status)) {
          await closeJob(job.id, 'order-no-longer-actionable')
          skipped++
          continue
        }
        const drivers = await db<{ id: string }[]>(
          `drivers?select=id&is_active=eq.true${
            job.recipient_id
              ? `&id=eq.${encodeURIComponent(job.recipient_id)}`
              : ''
          }`
        )
        recipients = drivers.map((driver) => driver.id)
      }
      if (!recipients.length) {
        if (job.role === 'driver') throw new Error('no-active-driver')
        await closeJob(job.id, 'no-active-recipient')
        skipped++
        continue
      }
      if (job.role === 'customer' && job.kind === 'order_status') await moveLiveCards(job)
      const devices = await db<Device[]>(
        `mobile_push_devices?select=token,recipient_id&role=eq.${
          job.role
        }&recipient_id=in.(${recipients.map(encodeURIComponent).join(',')})`
      )
      const receipts = await db<{ token_hash: string }[]>(
        `mobile_push_receipts?event_id=eq.${job.id}&select=token_hash`
      )
      const seen = new Set(receipts.map((receipt) => receipt.token_hash))
      if (!devices.length) {
        if (!seen.size && job.role === 'driver') throw new Error('no-registered-driver-device')
        await closeJob(job.id, seen.size ? null : 'no-registered-device')
        if (!seen.size) skipped++
        continue
      }
      let hasReceipt = seen.size > 0
      // Bound concurrency to keep provider/worker load predictable.
      for (let offset = 0; offset < devices.length; offset += 8) {
        if (Date.now() >= deadline) throw new Error('mobile-push-worker-budget')
        const results = await Promise.allSettled(
          devices.slice(offset, offset + 8).map(async (device) => {
            const hash = createHash('sha256').update(device.token).digest('hex')
            if (seen.has(hash)) return
            // Film registrations are namespaced so the same buyer can use both builds.
            const film = job.role === 'customer' && device.token.startsWith(filmPrefix)
            const status = job.kind === 'order_status' ? job.event_key.split(':')[2] : undefined
            if (!film && status === 'cancelled') return
            const account = serviceAccount(film)
            const sender = film ? filmSender : defaultSender
            const result = await fetch(
              `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
                account.project_id
              )}/messages:send`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${await bearer(sender, account)}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  message: {
                    token: film ? device.token.slice(filmPrefix.length) : device.token,
                    notification: film ? undefined : { title: job.title, body: job.body },
                    data: {
                      eventId: job.id,
                      ...(film ? { status, title: job.title, body: job.body } : {}),
                      orderId: job.order_id,
                      role: job.role,
                      type: job.kind,
                      version: '1',
                    },
                    android: {
                      priority: 'HIGH',
                      ttl: job.role === 'driver' ? '600s' : '86400s',
                      notification: film ? undefined : {
                        channel_id:
                          job.role === 'driver' ? 'deliveries_reward_v1' : 'orders',
                        ...(job.role === 'driver' ? { sound: 'partner_reward' } : {}),
                        tag: job.event_key,
                        icon: 'ic_stat_bluru',
                      },
                    },
                    // iPhones stay silent unless the message itself asks for a sound. An app
                    // without this one plays the ordinary sound instead.
                    ...(job.role === 'customer' && !film
                      ? { apns: { payload: { aps: { sound: 'buyer_doorbell.wav', category: 'order' } } } }
                      : {}),
                  },
                }),
                signal: AbortSignal.timeout(8000),
              }
            )
            if (!result.ok) {
              const data = (await result.json().catch(() => ({}))) as {
                error?: { details?: { errorCode?: string }[] }
              }
              if (
                data.error?.details?.some(
                  (detail) => detail.errorCode === 'UNREGISTERED'
                )
              ) {
                await db(
                  `mobile_push_devices?token=eq.${encodeURIComponent(
                    device.token
                  )}`,
                  { method: 'DELETE' }
                )
                return
              }
              if (result.status === 401) sender.access = undefined
              throw new Error(`mobile-push-fcm-${result.status}`)
            }
            await db('mobile_push_receipts?on_conflict=event_id,token_hash', {
              method: 'POST',
              headers: {
                Prefer: 'resolution=ignore-duplicates,return=minimal',
              },
              body: JSON.stringify({ event_id: job.id, token_hash: hash }),
            })
            accepted++
            hasReceipt = true
          })
        )
        const rejection = results.find(result => result.status === 'rejected')
        if (rejection) throw rejection.reason
      }
      if (!hasReceipt && job.role === 'driver') throw new Error('no-valid-driver-device')
      await closeJob(job.id, hasReceipt ? null : 'no-valid-device')
      if (!hasReceipt) skipped++
    } catch (error) {
      failed++
      const budget =
        error instanceof Error && error.message === 'mobile-push-worker-budget'
      await db(`mobile_push_outbox?id=eq.${job.id}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          lease_until: null,
          attempts: budget ? Math.max(0, job.attempts - 1) : job.attempts,
          last_error:
            error instanceof Error ? error.message : 'mobile-push-failed',
          available_at: new Date(
            Date.now() +
              (budget ? 5000 : Math.min(3600, 15 * 2 ** job.attempts) * 1000)
          ).toISOString(),
        }),
      }).catch(() => {})
    }
  }
  return { configured: true, accepted, failed, skipped }
}
const cardSteps: Record<string, number> = { placed: 0, packed: 1, on_the_way: 2, delivered: 3 }
/** Moves the iPhone's live order card. It must never hold up or fail the ordinary notification. */
async function moveLiveCards(job: PushJob) {
  try {
    const status = job.event_key.split(':')[2]
    const step = cardSteps[status]
    if (step === undefined && status !== 'cancelled') return
    const where = `mobile_live_cards?order_id=eq.${encodeURIComponent(job.order_id)}&user_id=eq.${encodeURIComponent(job.recipient_id ?? '')}`
    const cards = await db<{ device_token: string; card_token: string; arrives_at: string | null }[]>(
      `${where}&select=device_token,card_token,arrives_at&limit=8`
    )
    if (!cards.length) return
    const account = serviceAccount(false)
    const access = await bearer(defaultSender, account)
    const now = Math.floor(Date.now() / 1000)
    const over = step === undefined || step === 3
    const sent = await Promise.allSettled(cards.map(async (card) => {
      const result = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: {
            token: card.device_token,
            apns: {
              live_activity_token: card.card_token,
              headers: { 'apns-priority': '10' },
              payload: { aps: {
                timestamp: now,
                event: over ? 'end' : 'update',
                'content-state': { step: step ?? 0, ...(step === 3 ? { at: now } : {}) },
                ...(over
                  ? { 'dismissal-date': step === 3 ? now + 600 : now }
                  : card.arrives_at ? { 'stale-date': Math.floor(Date.parse(card.arrives_at) / 1000) } : {}),
              } },
            },
          } }),
          signal: AbortSignal.timeout(8000),
        }
      )
      if (!result.ok) throw new Error(`live-card-fcm-${result.status}`)
    }))
    const failed = sent.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
    if (over) await db(where, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
  } catch (error) {
    console.error('[live card]', error instanceof Error ? error.message : 'failed')
  }
}
async function closeJob(id: string, outcome: string | null = null) {
  await db(`mobile_push_outbox?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      ...(outcome ? { attempts: 8 } : { delivered_at: new Date().toISOString() }),
      lease_until: null,
      last_error: outcome,
    }),
  })
}
export async function enqueueNewOrderPush(orderId: string) {
  if (!configured()) return
  const rows = await db<
    {
      user_id?: string
      driver_id?: string
      payment_status: string
      order_status: string
    }[]
  >(
    `orders?id=eq.${encodeURIComponent(
      orderId
    )}&select=user_id,driver_id,payment_status,order_status`
  )
  const order = rows[0]
  if (
    !order ||
    !['cod', 'paid'].includes(order.payment_status) ||
    ['delivered', 'cancelled'].includes(order.order_status)
  )
    return
  const inputs: MobilePushInput[] = [
    {
      event_key: order.driver_id
        ? `order:${orderId}:assigned:${order.driver_id}`
        : `order:${orderId}:available`,
      role: 'driver',
      recipient_id: order.driver_id ?? null,
      order_id: orderId,
      kind: 'driver_dispatch',
      title: order.driver_id
        ? 'New delivery assigned'
        : 'New fresh order',
      body: 'Open your delivery desk to review the order.',
    },
  ]
  if (order.user_id)
    inputs.push({
      event_key: `order:${orderId}:placed:${order.user_id}`,
      role: 'customer',
      recipient_id: order.user_id,
      order_id: orderId,
      kind: 'order_status',
      title: 'Order received',
      body: 'Your order is confirmed. We’re getting it ready.',
    })
  for (const input of inputs)
    await db('mobile_push_outbox?on_conflict=event_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        ...input,
        expires_at: new Date(
          Date.now() + (input.role === 'driver' ? 600 : 86400) * 1000
        ).toISOString(),
      }),
    })
  await drainMobilePush(5)
}
