'use client'

import { Gift, MessageCircle, Wallet, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatPaise, type CommerceAccount } from '@/lib/web-commerce-types'

type Panel = 'referrals' | 'wallet'

export default function CommerceProfile({ menuOpen }: { menuOpen: boolean }) {
  const [account, setAccount] = useState<CommerceAccount | null>(null)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [feedback, setFeedback] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const messagePreview = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/web-commerce', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load benefits')
        const data = await response.json()
        if (data.enabled && !data.account) throw new Error('Account unavailable')
        setAccount(data.account ?? null)
        setLoadState('ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadState('error')
      })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    const element = dialog.current
    if (panel && element && !element.open) element.showModal()
  }, [panel])

  if (!account) {
    if (loadState === 'loading') return <p className="nav-profile-action" role="status">Loading benefits…</p>
    if (loadState === 'error') return (
      <button type="button" className="nav-profile-action" onClick={() => {
        setLoadState('loading')
        setAttempt(current => current + 1)
      }}>Retry loading benefits</button>
    )
    return null
  }

  function open(next: Panel) {
    setPanel(next)
    setFeedback('')
  }

  const invitation = account.code
    ? `Get ${formatPaise(account.settings.discount_paise)} off your first eligible Bluru Fresh order. Enter my referral code ${account.code} in your cart before checkout.\n\nShop at https://blurufresh.com`
    : ''

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(invitation)
      setFeedback('Invitation copied')
    } catch {
      if (messagePreview.current) messagePreview.current.open = true
      setFeedback('Select the invitation below to copy it.')
    }
  }

  const title = panel === 'referrals' ? 'Refer & Earn' : 'Bluru Wallet'
  const date = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

  return (
    <>
      {menuOpen && (
        <>
          {(account.settings.enabled || account.referrals.length > 0) && (
            <button type="button" className="nav-profile-action" onClick={() => open('referrals')}><Gift size={16} /> Refer & Earn</button>
          )}
          {(account.settings.enabled || account.activity.length > 0) && (
            <button type="button" className="nav-profile-action" onClick={() => open('wallet')}><Wallet size={16} /> Bluru Wallet</button>
          )}
        </>
      )}
      {panel && createPortal(
        <dialog ref={dialog} onClose={() => setPanel(null)} aria-labelledby="commerce-profile-title"
          onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}
          className="fixed inset-x-0 bottom-0 top-auto m-auto max-h-[90dvh] w-full max-w-[430px] overflow-y-auto rounded-t-[28px] border-0 bg-[#faf7f0] p-0 text-[#1c0f00] backdrop:bg-black/50">
          <div className="px-5 pb-6 pt-3">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-black/10" />
            <header className="flex items-center justify-between gap-2 border-b border-black/10 pb-3">
              <h2 id="commerce-profile-title" className="text-lg font-black">{title}</h2>
              <button type="button" className="rounded-full bg-black/5 p-2" aria-label="Close" onClick={() => dialog.current?.close()}><X size={16} /></button>
            </header>
            {panel === 'referrals' ? (
              <>
                {account.settings.enabled && account.code ? (
                  <>
                    <p className="my-3 text-sm">
                      Give a friend {formatPaise(account.settings.discount_paise)} off their first eligible order.
                      Earn {formatPaise(account.settings.reward_paise)} in your wallet when their order is confirmed.
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-black/10 bg-white p-3">
                      <div>
                        <p className="text-xs text-[#6b5744]">Your referral code</p>
                        <p className="text-sm font-bold text-[#60079d]">{account.code}</p>
                      </div>
                      <button type="button" className="rounded-xl bg-[#91d852] px-3 py-2 text-xs font-bold"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(account.code!)
                            setFeedback('Referral code copied')
                          } catch { setFeedback('Select and copy the code above.') }
                        }}>Copy code</button>
                    </div>
                    <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                      <a href={`https://wa.me/?text=${encodeURIComponent(invitation)}`} target="_blank" rel="noopener noreferrer"
                        className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#146b43] px-2 text-center text-xs font-bold text-white no-underline">
                        <MessageCircle size={15} aria-hidden="true" /> Share on WhatsApp
                      </a>
                      <button type="button" className="min-h-[42px] rounded-xl border-0 bg-[#efe4f5] px-3 text-xs font-bold text-[#60079d]"
                        onClick={copyInvitation}>Copy invitation</button>
                    </div>
                    <details ref={messagePreview} className="mt-2 text-xs text-[#6b5744]">
                      <summary className="cursor-pointer py-1 font-semibold">Preview message</summary>
                      <p className="mt-1 select-text whitespace-pre-wrap break-words rounded-xl bg-white p-3 leading-relaxed">{invitation}</p>
                    </details>
                  </>
                ) : <p className="my-3 text-sm">The referral program is paused.</p>}
                {feedback && <p role="status" className="mt-2 text-xs text-[#60079d]">{feedback}</p>}
                <div className="my-3 grid grid-cols-3 gap-2 text-center">
                  {([
                    ['Referred', account.referrals.length],
                    ['Successful', account.referrals.filter(item => item.status === 'Successful').length],
                    ['Pending', account.referrals.filter(item => item.status === 'Pending').length],
                  ] as const).map(([label, count]) => (
                    <div key={label} className="rounded-xl border border-black/10 bg-white p-2">
                      <p className="text-lg font-black text-[#60079d]">{count}</p><p className="text-xs">{label}</p>
                    </div>
                  ))}
                </div>
                <h3 className="text-sm font-bold">Your referrals</h3>
                {!account.referrals.length && <p className="mt-2 text-xs text-[#6b5744]">Referrals appear when a friend places an order using your code.</p>}
                {account.referrals.length > 0 && (
                  <ul className="mt-2 rounded-2xl border border-black/10 bg-white px-3">
                    {account.referrals.map(item => (
                      <li key={item.orderId} className="flex items-center justify-between gap-2 border-b border-black/10 py-2.5 text-xs last:border-b-0">
                        <span><b>Order #{item.orderId.slice(-6).toUpperCase()}</b><br />{date(item.date)}</span>
                        <span className="rounded-full px-2 py-1 font-bold"
                          style={{ background: item.status === 'Successful' ? '#edf4de' : '#f6ead8' }}>{item.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <div className="my-3 rounded-2xl border border-black/10 bg-white p-3">
                  <p className="text-xs text-[#6b5744]">Available balance</p>
                  <p className="text-2xl font-black text-[#60079d]">{formatPaise(account.balancePaise)}</p>
                  <p className="text-xs text-[#6b5744]">Apply your credit in the cart before checkout.</p>
                </div>
                <h3 className="text-sm font-bold">Wallet activity</h3>
                {!account.activity.length && <p className="mt-2 text-xs text-[#6b5744]">Your earned and used credit will appear here.</p>}
                {account.activity.length > 0 && (
                  <ul className="mt-2 rounded-2xl border border-black/10 bg-white px-3">
                    {account.activity.map(item => (
                      <li key={item.orderId + item.label} className="flex items-center justify-between gap-2 border-b border-black/10 py-2.5 text-xs last:border-b-0">
                        <span><b>{item.label}</b><br />{date(item.date)} · #{item.orderId.slice(-6).toUpperCase()}</span>
                        <b>{item.amountPaise > 0 ? '+' : '−'}{formatPaise(Math.abs(item.amountPaise))}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </dialog>, document.body,
      )}
    </>
  )
}
