export type WebAddon = {
  id: string
  name: string
  price_paise: number
  max_quantity: number
  active: boolean
}

export type ReferralSettings = {
  enabled: boolean
  discount_paise: number
  reward_paise: number
}

export type ReferralActivity = {
  orderId: string
  date: string
  status: 'Pending' | 'Successful' | 'Cancelled'
  rewardPaise: number
}

export type WalletActivity = {
  orderId: string
  date: string
  label: string
  amountPaise: number
}

export type CommerceAccount = {
  code: string | null
  settings: ReferralSettings
  balancePaise: number
  pendingReferral: boolean
  referralEligible: boolean
  referrals: ReferralActivity[]
  activity: WalletActivity[]
}

export function formatPaise(paise: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 }).format(paise / 100)
}
