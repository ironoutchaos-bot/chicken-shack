import { SOLD_OUT_MESSAGE, SOLD_OUT_TITLE } from '@/lib/sold-out'

export default function SoldOutNotice({ style = 'simple' }: { style?: 'illustrated' | 'simple' }) {
  const illustrated = style === 'illustrated'
  return (
    <section role="status" aria-label="Store availability" style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 24,
      padding: illustrated ? 'clamp(24px, 5vw, 44px)' : '20px 24px',
      background: '#f4edfb', color: '#34104d', border: '1px solid #dfccef', borderRadius: 20,
      fontFamily: 'inherit', textAlign: illustrated ? 'center' : 'left',
    }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/sold-out-next-day.svg" alt="Sold out today. Delivery tomorrow at 9 AM." width={illustrated ? 200 : 152} height={illustrated ? 162 : 123} style={{ display: 'block', width: illustrated ? 200 : 152, height: illustrated ? 162 : 123, maxWidth: '100%', flexShrink: 0, objectFit: 'contain' }} />
      <div style={{ maxWidth: 520, flex: illustrated ? '1 1 260px' : '1 1 200px' }}>
        <p style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase', color: '#6b397f' }}>Thank you for the love</p>
        <h2 style={{ margin: '0 0 12px', fontSize: illustrated ? 'clamp(26px, 4vw, 36px)' : 24, lineHeight: 1.15, fontWeight: 900, color: '#4c0381' }}>{SOLD_OUT_TITLE}</h2>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.65 }}>{SOLD_OUT_MESSAGE}</p>
        <p style={{ margin: '16px 0 0', fontSize: 14, lineHeight: 1.5, color: '#6b397f' }}>Freshly prepared for your next-day delivery.</p>
      </div>
    </section>
  )
}
