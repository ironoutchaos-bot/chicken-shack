'use client'

import type { SoldOutNoticeSettings } from '@/lib/sold-out'
import SoldOutNotice from '@/components/SoldOutNotice'

export default function SoldOutSettings({ value, saving, onSave }: {
  value: SoldOutNoticeSettings
  saving: boolean
  onSave: (value: SoldOutNoticeSettings) => void
}) {
  return (
    <section style={{ background: '#fff', border: '1px solid #dfccef', borderRadius: 14, padding: 'clamp(16px, 4vw, 28px)' }}>
      <h2 style={{ margin: 0, fontSize: 20, color: '#4c0381', fontWeight: 800 }}>Sold out for today</h2>
      <p style={{ fontSize: 15, lineHeight: 1.6, color: '#6b5744', margin: '8px 0 18px' }}>Show a sold-out notice while continuing to accept orders for delivery tomorrow at 9 AM.</p>
      <p role="status" style={{ fontSize: 15, fontWeight: 700, color: value.enabled ? '#9a3412' : '#166534' }}>{value.enabled ? 'Preorders open — tomorrow at 9 AM' : 'Sold-out notice off — normal ordering available'}</p>
      <div role="group" aria-label="Sold-out notice appearance" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '18px 0' }}>
        {(['simple', 'illustrated'] as const).map(style => (
          <button key={style} type="button" aria-pressed={value.style === style} disabled={saving} onClick={() => onSave({ ...value, style })} style={{ padding: '12px 18px', borderRadius: 10, border: '1px solid #4c0381', background: value.style === style ? '#4c0381' : '#fff', color: value.style === style ? '#fff' : '#4c0381', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>{style === 'illustrated' ? 'Large illustrated notice' : 'Compact illustrated banner'}</button>
        ))}
      </div>
      <p style={{ fontSize: 14, fontWeight: 700, color: '#6b397f', marginBottom: 10 }}>Customer preview</p>
      <SoldOutNotice style={value.style} />
      <button type="button" disabled={saving} onClick={() => onSave({ ...value, enabled: !value.enabled })} style={{ marginTop: 20, width: '100%', border: 0, borderRadius: 12, padding: '16px 20px', background: value.enabled ? '#166534' : '#4c0381', color: '#fff', fontSize: 16, fontWeight: 800, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>{saving ? 'Saving…' : value.enabled ? 'Hide sold-out notice' : 'Show sold out for today'}</button>
      <p style={{ fontSize: 14, lineHeight: 1.5, color: '#6b5744', margin: '12px 0 0' }}>Stays on until you select Hide sold-out notice. Customers can still place orders. Their order notes will show delivery tomorrow at 9 AM.</p>
    </section>
  )
}
