import { useQuery } from '@tanstack/react-query'
import { parseTime } from '../format'
import { rpc } from '../rpc'

/** The few fields the theme takes from `admin:listClients`. */
export interface ClientOps {
  ipv4: string
  ipv6: string
  version: string
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Addresses and agent versions, which Komari gives only to a logged-in session. Pass `enabled` only
 * for one: a guest never sends the request. Each client is cut down to the fields above right
 * here, so the agent token in the same response never reaches the cache or the page.
 */
export function useClientOps(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'clients'],
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const res = await rpc<Record<string, unknown>[] | Record<string, Record<string, unknown>>>('admin:listClients', {}, signal)
      const out: Record<string, ClientOps> = {}
      for (const c of Array.isArray(res) ? res : Object.values(res ?? {})) {
        out[text(c.uuid)] = { ipv4: text(c.ipv4), ipv6: text(c.ipv6), version: text(c.version) }
      }
      return out
    },
  })
}

/** A node's offline notice in Komari: whether it is on, how long the node may be gone before it
 * goes out (seconds), and when the last one went out (ms). */
export interface OfflineNotice {
  enable: boolean
  grace: number
  last: number | null
}

/** Offline notice settings per node uuid, from `admin:listOfflineNotifications`; only for a
 * logged-in session (`enabled`). Each entry is cut down to the fields above. */
export function useOfflineNotices(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'offline-notices'],
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const res = await rpc<Record<string, unknown>[] | null>('admin:listOfflineNotifications', {}, signal)
      const out: Record<string, OfflineNotice> = {}
      for (const n of Array.isArray(res) ? res : []) {
        const grace = typeof n.grace_period === 'number' && Number.isFinite(n.grace_period) ? n.grace_period : 0
        out[text(n.client)] = { enable: n.enable === true, grace, last: parseTime(text(n.last_notified)) }
      }
      return out
    },
  })
}

/** Komari's default for how many days before expiry its own notice goes out. */
const DEFAULT_LEAD_DAYS = 7

/**
 * Days before expiry that count as due soon, from Komari's expiry notice setting, so the theme and
 * Komari's notices agree. Null for a guest (no request is sent) and while loading; the default if
 * the setting cannot be read.
 */
export function useExpiryLeadDays(enabled: boolean) {
  const q = useQuery({
    queryKey: ['admin', 'expiry-lead-days'],
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
    // getSettings also holds credentials (API keys, OAuth secrets): only this number is kept.
    queryFn: async ({ signal }) => {
      const s = await rpc<Record<string, unknown> | null>('admin:getSettings', {}, signal)
      const d = s?.expire_notification_lead_days
      return typeof d === 'number' && Number.isFinite(d) && d >= 0 ? d : DEFAULT_LEAD_DAYS
    },
  })
  if (!enabled) return null
  return q.data ?? (q.isError ? DEFAULT_LEAD_DAYS : null)
}
