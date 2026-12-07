'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { formatPaise, type ReferralSettings, type WebAddon } from '@/lib/web-commerce-types'

type RecentReferral = {
  order_id: string
  reward_paise: number
  orders: { payment_status: string; order_status: string; created_at: string }
}
type AdminCommerce = { settings: ReferralSettings; addons: WebAddon[]; recent: RecentReferral[] }
type AddonForm = Omit<WebAddon, 'id'> & { id?: string }

const blankAddon: AddonForm = { name: '', price_paise: 0, max_quantity: 1, active: true }
const primary = 'rounded-[10px] bg-[#d97706] px-4 py-2 text-sm font-bold text-white disabled:opacity-50'
const secondary = 'rounded-[10px] bg-gray-100 px-4 py-2 text-sm font-bold text-gray-700 disabled:opacity-50'
const card = 'rounded-[14px] border border-[#e5e7eb] bg-white px-5 py-4'
const label = 'block text-xs font-bold uppercase tracking-wide text-gray-500'
const input = 'mt-1 w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-sm text-[#1a1109]'

async function requestCommerce(options?: RequestInit) {
  const response = await fetch('/api/admin/web-commerce', options)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

function MoneyInput({ title, paise, minimum, onChange }: {
  title: string; paise: number; minimum: number; onChange: (paise: number) => void
}) {
  return (
    <label className={label}>
      {title}
      <input className={input} type="number" inputMode="decimal" min={minimum} max={10000} step="0.01" required
        value={Number.isFinite(paise) ? paise / 100 : ''}
        onChange={event => onChange(Math.round(event.target.valueAsNumber * 100))} />
    </label>
  )
}

export default function WebCommerceAdmin({ panel }: { panel: 'referrals' | 'addons' }) {
  const [data, setData] = useState<AdminCommerce | null>(null)
  const [settings, setSettings] = useState<ReferralSettings | null>(null)
  const [addon, setAddon] = useState<AddonForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function reload(signal?: AbortSignal) {
    const result: AdminCommerce = await requestCommerce({ signal })
    setData(result)
    setSettings(result.settings)
  }

  useEffect(() => {
    const controller = new AbortController()
    reload(controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [])

  async function save(event: FormEvent, values: object) {
    event.preventDefault()
    setMessage('')
    setError('')
    setSaving(true)
    try {
      await requestCommerce({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      setAddon(null)
      setMessage('Saved')
      await reload()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  const referrals = panel === 'referrals'

  return (
    <div className="mx-auto max-w-[800px] px-4 py-6 text-[#1a1109]">
      <header className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">{referrals ? '🎁 Referrals' : 'Add-ons'}</h1>
        {data && !referrals && <button type="button" className={primary} onClick={() => setAddon(blankAddon)}>+ New add-on</button>}
      </header>
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mb-4 rounded-xl bg-green-100 p-3 text-sm text-green-800">{message}</p>}
      {!data && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {data && settings && referrals && (
        <div className="space-y-4">
          <form className={card} onSubmit={event => save(event, { kind: 'referrals', ...settings })}>
            <label className="flex items-center justify-between gap-3 text-sm font-bold">
              Referral program enabled
              <input type="checkbox" checked={settings.enabled}
                onChange={event => setSettings({ ...settings, enabled: event.target.checked })} />
            </label>
            <div className="my-4 grid gap-3 sm:grid-cols-2">
              <MoneyInput title="First-order discount (₹)" paise={settings.discount_paise} minimum={1}
                onChange={discount_paise => setSettings({ ...settings, discount_paise })} />
              <MoneyInput title="Referrer wallet credit (₹)" paise={settings.reward_paise} minimum={1}
                onChange={reward_paise => setSettings({ ...settings, reward_paise })} />
            </div>
            <p className="mb-3 text-sm text-[#6b5744]">COD qualifies on placement. Online orders qualify when payment is verified.</p>
            <button className={primary} disabled={saving}>Save settings</button>
          </form>
          <section className={card}>
            <h2 className="mb-2 text-sm font-bold">Recent referrals</h2>
            {!data.recent.length && <p className="text-sm text-gray-500">No referral orders yet.</p>}
            {data.recent.map(referral => {
              const { payment_status: payment, order_status: status } = referral.orders
              const label = status === 'cancelled' || payment === 'failed' ? 'Cancelled'
                : payment === 'pending' ? 'Pending' : `Successful · ${formatPaise(referral.reward_paise)} credited`
              return (
                <div key={referral.order_id} className="flex items-center justify-between gap-2 border-b border-gray-100 py-2 text-sm last:border-b-0">
                  <span>Order #{referral.order_id.slice(-6).toUpperCase()}</span>
                  <span className="rounded-full bg-gray-100 px-2 py-1 text-xs font-bold">{label}</span>
                </div>
              )
            })}
          </section>
        </div>
      )}
      {data && !referrals && (
        <div className="space-y-3">
          {!data.addons.length && <p className={card}>No add-ons yet.</p>}
          {data.addons.map(item => (
            <div className={card} key={item.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold">{item.name}</h2>
                  <p className="text-sm text-[#6b5744]">{item.price_paise ? formatPaise(item.price_paise) : 'Free'} · Up to {item.max_quantity} per order</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-1 text-xs font-bold ${item.active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                    {item.active ? 'Active' : 'Inactive'}
                  </span>
                  <button type="button" className={secondary} onClick={() => setAddon(item)}>Edit</button>
                </div>
              </div>
            </div>
          ))}
          {addon && (
            <form className={card} onSubmit={event => save(event, { kind: 'addon', ...addon })}>
              <h2 className="mb-3 text-base font-bold">{addon.id ? 'Edit add-on' : 'New add-on'}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={label}>Name
                  <input className={input} required maxLength={80} value={addon.name}
                    onChange={event => setAddon({ ...addon, name: event.target.value })} />
                </label>
                <MoneyInput title="Price (₹)" paise={addon.price_paise} minimum={0}
                  onChange={price_paise => setAddon({ ...addon, price_paise })} />
                <label className={label}>Maximum per order
                  <input className={input} required type="number" min={1} max={10} value={addon.max_quantity}
                    onChange={event => setAddon({ ...addon, max_quantity: Number(event.target.value) })} />
                </label>
                <label className={label}>Availability
                  <select className={input} value={addon.active ? 'active' : 'inactive'}
                    onChange={event => setAddon({ ...addon, active: event.target.value === 'active' })}>
                    <option value="active">Active</option><option value="inactive">Inactive</option>
                  </select>
                </label>
              </div>
              <div className="mt-4 flex gap-2">
                <button className={primary} disabled={saving}>Save add-on</button>
                <button type="button" className={secondary} onClick={() => setAddon(null)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  )
}
