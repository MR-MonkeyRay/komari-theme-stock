import { useQuery } from '@tanstack/react-query'
import { isAuthDenied, rpc } from '../rpc'
import type { MetricQueryResult } from '../types'
import { uptimeStart, type UptimeSource } from '../uptime'

const HOUR = 3_600_000

/** Requests one extra point above `ceil(span / 1h)` so server `span / max_points` stays `<= 3600s` under latency or clock skew. */
export function uptimePoints(start: number, now: number) {
  return Math.max(24, Math.ceil((now - start) / HOUR) + 1)
}

/** Queries hourly `cpu.usage` sample counts from `start` to `now` for availability estimation. */
function queryCounts(uuid: string, start: number, now: number, signal: AbortSignal) {
  return rpc<MetricQueryResult>('public:queryMetrics', { metric_keys: ['cpu.usage'], entity_ids: [uuid], start: new Date(start).toISOString(), max_points: uptimePoints(start, now), aggregation: 'avg' }, signal)
}

function countBuckets(res: MetricQueryResult) {
  const s = res.series?.[0]
  return {
    step: s?.interval_seconds ?? 3600,
    buckets: (s?.points ?? []).map((p) => ({ time: Date.parse(p.time), count: p.count ?? 0 })),
  }
}

/**
 * Queries availability sample counts and follows up once when Komari falls back to daily buckets
 * (`>= 86400s`, typically across its 600h hourly-rollup boundary). Re-queries starting past the
 * oldest daily bucket (when before `asOf`, else at `earliest` itself) and keeps the finer response.
 */
export async function resolveUptime(from: number, query: (start: number) => Promise<MetricQueryResult>, now = Date.now(), signal?: AbortSignal): Promise<UptimeSource> {
  const toSource = (start: number, res: MetricQueryResult): UptimeSource => {
    const asOf = Date.parse(res.end) || now
    return { from: Math.min(start, asOf), asOf, ...countBuckets(res) }
  }
  const first = toSource(from, await query(from))
  if (first.step < 86_400 || !first.buckets.length) return first
  const earliest = Math.min(...first.buckets.map((b) => b.time))
  const nextDay = earliest + 86_400_000
  const retryFrom = Math.max(first.from, nextDay < first.asOf ? nextDay : earliest)
  if (!(retryFrom < first.asOf)) return first
  try {
    const second = toSource(retryFrom, await query(retryFrom))
    return second.step > 0 && second.step < first.step && second.buckets.length > 0 ? second : first
  } catch (err) {
    if (signal?.aborted || isAuthDenied(err)) throw err
    return first
  }
}

/**
 * Fetches hourly report counts over up to 30 days (bounded by `createdAt` and `retentionDays`).
 * `retentionDays` is `undefined` while definitions load (query waits), `null` when unknown, and `0` when disabled.
 */
export function useUptime(uuid: string | undefined, createdAt: number | null, retentionDays: number | null | undefined) {
  const enabled = !!uuid && (retentionDays === null || (typeof retentionDays === 'number' && Number.isFinite(retentionDays) && retentionDays > 0))
  // Distinguish `pending` (`undefined`) from `unknown` (`null`) because React Query serializes `undefined` as `null` in keys.
  const retentionKey = retentionDays === undefined ? 'pending' : retentionDays === null ? 'unknown' : retentionDays
  return useQuery<UptimeSource>({
    queryKey: ['uptime', uuid, createdAt, retentionKey],
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    placeholderData: (prev, prevQuery) => (enabled && prevQuery?.queryKey[1] === uuid ? prev : undefined),
    queryFn: ({ signal }) => {
      const now = Date.now()
      return resolveUptime(uptimeStart(now, createdAt, retentionDays ?? null), (start) => queryCounts(uuid!, start, now, signal), now, signal)
    },
  })
}
