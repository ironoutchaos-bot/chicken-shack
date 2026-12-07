'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CommerceAccount, WebAddon } from '@/lib/web-commerce-types'

type CommerceResponse =
  | { enabled: false }
  | { enabled: true; addons: WebAddon[]; account: CommerceAccount | null; customerId: string | null }

const noAddons: WebAddon[] = []

export function useCommerceBenefits(userId: string | undefined) {
  const [data, setData] = useState<CommerceResponse>()
  const [error, setError] = useState(false)
  const request = useRef<AbortController | null>(null)

  const reload = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setError(false)

    fetch('/api/web-commerce', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load benefits')
        const result: CommerceResponse = await response.json()
        if (!controller.signal.aborted) setData(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
  }, [])

  useEffect(() => {
    reload()
    return () => request.current?.abort()
  }, [reload])

  function updateAccount(customerId: string, account: CommerceAccount) {
    setData(current => current?.enabled && current.customerId === customerId
      ? { ...current, account }
      : current)
  }

  return {
    enabled: data?.enabled === true,
    addons: data?.enabled ? data.addons : noAddons,
    account: data?.enabled && userId && data.customerId === userId ? data.account : null,
    error,
    reload,
    updateAccount,
  }
}

export type CommerceBenefits = ReturnType<typeof useCommerceBenefits>
