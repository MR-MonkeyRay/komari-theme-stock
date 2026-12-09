import { useQuery } from '@tanstack/react-query'
import { parseTime } from '../format'
import { rpc } from '../rpc'

/** Subset of `admin:listClients` fields retained in memory. */
export interface ClientOps {
  ipv4: string
  ipv6: string
  version: string
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Fetches per-node IP addresses and agent versions from `admin:listClients` when `enabled` (signed-in admin).
 * Projects only `{ ipv4, ipv6, version }` immediately so agent `token` secrets never enter the query cache.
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

/** Per-node offline notification state: enabled flag, grace period (seconds), and last sent timestamp (ms). */
export interface OfflineNotice {
  enable: boolean
  grace: number
  last: number | null
}

/** Fetches per-node offline notification rules from `admin:listOfflineNotifications` for signed-in sessions. */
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

/** Default Komari expiry-notice lead window in days. */
const DEFAULT_LEAD_DAYS = 7

/**
 * Reads `expire_notification_lead_days` from `admin:getSettings` for signed-in sessions (`null` for guests
 * or while loading; falls back to `7` days on error). Strips all credential fields before caching.
 */
export function useExpiryLeadDays(enabled: boolean) {
  const q = useQuery({
    queryKey: ['admin', 'expiry-lead-days'],
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const s = await rpc<Record<string, unknown> | null>('admin:getSettings', {}, signal)
      const d = s?.expire_notification_lead_days
      return typeof d === 'number' && Number.isFinite(d) && d >= 0 ? d : DEFAULT_LEAD_DAYS
    },
  })
  if (!enabled) return null
  return q.data ?? (q.isError ? DEFAULT_LEAD_DAYS : null)
}
