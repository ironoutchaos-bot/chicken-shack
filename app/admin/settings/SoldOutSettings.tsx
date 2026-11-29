'use client'

import type { SoldOutNoticeSettings } from '@/lib/sold-out'

export default function SoldOutSettings({ value, saving, onSave }: {
  value: SoldOutNoticeSettings
  saving: boolean
  onSave: (value: SoldOutNoticeSettings) => void
}) {
  return (
    <section style={{ background: '#fff', border: '1px solid #dfccef', borderRadius: 14, padding: '20px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 }}>
      <div>
        <h2 id="sold-out-toggle-label" style={{ margin: 0, fontSize: 17, color: '#4c0381', fontWeight: 800 }}>Sold out for today</h2>
        <p id="sold-out-toggle-description" style={{ fontSize: 14, lineHeight: 1.6, color: '#6b5744', margin: '6px 0 0' }}>Show the website notice. Orders stay open for delivery tomorrow at 9 AM.</p>
        <p role="status" style={{ fontSize: 13, color: '#6b5744', margin: '6px 0 0' }}>{saving ? 'Saving…' : value.enabled ? 'On — visible on the website' : 'Off — hidden on the website'}</p>
      </div>
      <button type="button" role="switch" aria-checked={value.enabled} aria-labelledby="sold-out-toggle-label" aria-describedby="sold-out-toggle-description" disabled={saving} onClick={() => onSave({ ...value, enabled: !value.enabled })} style={{ position: 'relative', flexShrink: 0, width: 58, height: 34, padding: 3, border: '2px solid #4c0381', borderRadius: 20, background: value.enabled ? '#4c0381' : '#e5e7eb', cursor: saving ? 'wait' : 'pointer', opacity: saving ? 0.6 : 1 }}>
        <span style={{ display: 'block', width: 24, height: 24, borderRadius: '50%', background: '#fff', transform: value.enabled ? 'translateX(24px)' : 'translateX(0)', transition: 'transform 150ms ease' }} />
      </button>
    </section>
  )
}
