import { SOLD_OUT_MESSAGE, SOLD_OUT_TITLE } from '@/lib/sold-out'

export default function SoldOutNotice({ style = 'illustrated' }: { style?: 'illustrated' | 'simple' }) {
  const illustrated = style === 'illustrated'
  return (
    <section role="status" aria-label="Store availability" style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 24,
      padding: illustrated ? 'clamp(24px, 5vw, 44px)' : '20px 24px',
      background: '#f4edfb', color: '#34104d', border: '1px solid #dfccef', borderRadius: 20,
      fontFamily: 'inherit', textAlign: illustrated ? 'center' : 'left',
    }}>
      {illustrated && (
        <svg width="132" height="120" viewBox="0 0 160 145" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
          <ellipse cx="80" cy="133" rx="60" ry="7" fill="#dfccef" />
          <path d="M38 43h84l9 83H29l9-83Z" fill="#fffaf2" stroke="#4c0381" strokeWidth="3" />
          <path d="M60 48V30a20 20 0 0 1 40 0v18" stroke="#4c0381" strokeWidth="4" strokeLinecap="round" />
          <rect x="42" y="69" width="76" height="38" rx="9" fill="#4c0381" />
          <path d="m65 87 10 10 22-22" stroke="#8eea2f" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="127" cy="43" r="22" fill="#8eea2f" stroke="#4c0381" strokeWidth="2" />
          <path d="M127 30v14l9 5" stroke="#4c0381" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
      <div style={{ maxWidth: 520, flex: illustrated ? '1 1 260px' : '1 1 200px' }}>
        <p style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase', color: '#6b397f' }}>Thank you for the love</p>
        <h2 style={{ margin: '0 0 12px', fontSize: illustrated ? 'clamp(26px, 4vw, 36px)' : 24, lineHeight: 1.15, fontWeight: 900, color: '#4c0381' }}>{SOLD_OUT_TITLE}</h2>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.65 }}>{SOLD_OUT_MESSAGE}</p>
        <p style={{ margin: '16px 0 0', fontSize: 14, lineHeight: 1.5, color: '#6b397f' }}>Freshly prepared for your next-day delivery.</p>
      </div>
    </section>
  )
}
