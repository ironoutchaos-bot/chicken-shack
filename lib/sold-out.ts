export type SoldOutNoticeSettings = { enabled: boolean; style: 'illustrated' | 'simple' }
export const SOLD_OUT_DEFAULTS: SoldOutNoticeSettings = { enabled: false, style: 'illustrated' }
export const SOLD_OUT_TITLE = 'Sold out for today'
export const SOLD_OUT_MESSAGE = 'You can still order now. Your order will be delivered tomorrow at 9 AM.'

export function parseSoldOutNotice(value: unknown): SoldOutNoticeSettings {
  const data = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return { enabled: data.enabled === true, style: data.style === 'simple' ? 'simple' : 'illustrated' }
}
