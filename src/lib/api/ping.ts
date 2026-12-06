import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { rpc, rpcBatch } from '../rpc'
import type { Range } from '../settings'
import type { MetricQueryResult, PingTask, PingTaskStats } from '../types'
import { RANGE_SPEC, useMetricDefinitions } from './metrics'

/**
 * Returns probe tasks assigned to `uuid` sorted by `(weight, id)`, along with `place` (each task's
 * global index across the site so carrier colors stay consistent on nodes running a subset of tasks).
 */
export function usePingTasks(uuid: string | undefined) {
  const all = useQuery({
    queryKey: ['ping-tasks'],
    queryFn: async ({ signal }) => {
      const res = await rpc<PingTask[] | null>('public:getPublicPingTasks', {}, signal)
      return (res ?? []).slice().sort((a, b) => a.weight - b.weight || a.id - b.id)
    },
    staleTime: 5 * 60_000,
  })
  const tasks = useMemo(() => (uuid ? (all.data ?? []).filter((t) => t.clients?.includes(uuid)) : []), [all.data, uuid])
  const place = useMemo(() => new Map((all.data ?? []).map((t, i) => [String(t.id), i])), [all.data])
  return { tasks, place, ready: all.isSuccess }
}

/** Per-task timestamp (ms) maps; all-lost buckets remain `-1` here until normalized in `buildPingLines`. */
export interface PingLine {
  avg: Map<number, number>
  min: Map<number, number>
  max: Map<number, number>
  /** Packet-loss ratio in `[0, 1]` per bucket. */
  loss: Map<number, number>
}
export interface PingHistory {
  range: Range
  interval: number
  start: number
  end: number
  /** Keyed by `task_id`. */
  lines: Map<string, PingLine>
  /** Earliest retained timestamp (ms) when `ping.latency_ms` retention is shorter than `range`; `null` otherwise. */
  retainedFrom: number | null
}

const PING_AGGS = ['avg', 'min', 'max'] as const
const PING_AVG_KEYS = ['ping.latency_ms', 'ping.loss'] as const
const PING_BAND_KEYS = ['ping.latency_ms'] as const

/** Fetches probe latency (`avg`/`min`/`max`) and packet loss (`avg` only) in a single batched RPC call. */
export async function fetchPingHistory(uuid: string, range: Range, signal?: AbortSignal): Promise<Omit<PingHistory, 'retainedFrom'>> {
  const spec = RANGE_SPEC[range]
  const base = { entity_id: uuid, hours: spec.hours, max_points: spec.points }
  const results = await rpcBatch<MetricQueryResult[]>(
    PING_AGGS.map((aggregation) => ({
      method: 'public:queryMetrics',
      params: { metric_keys: aggregation === 'avg' ? PING_AVG_KEYS : PING_BAND_KEYS, ...base, aggregation },
    })),
    signal,
  )
  const lines = new Map<string, PingLine>()
  const line = (id: string) => {
    let l = lines.get(id)
    if (!l) lines.set(id, (l = { avg: new Map(), min: new Map(), max: new Map(), loss: new Map() }))
    return l
  }
  results.forEach((res, k) => {
    const agg = PING_AGGS[k]
    for (const s of res.series ?? []) {
      const id = s.tags?.task_id
      if (!id) continue
      const isLoss = s.metric_key === 'ping.loss'
      if (isLoss && agg !== 'avg') continue
      const target = isLoss ? line(id).loss : line(id)[agg]
      for (const p of s.points ?? []) target.set(Date.parse(p.time), p.value)
    }
  })
  const avg = results[PING_AGGS.indexOf('avg')]
  return {
    range,
    interval: avg.series?.find((s) => s.interval_seconds)?.interval_seconds ?? (spec.hours * 3600) / spec.points,
    start: Date.parse(avg.start),
    end: Date.parse(avg.end),
    lines,
  }
}

/**
 * Queries probe latency and loss over the same `hours` and `max_points` as `useHistory` so time axes align.
 * Computes `retainedFrom` via `select` so late-arriving metric definitions update it without re-fetching.
 */
export function usePingHistory(uuid: string | undefined, range: Range, refreshSeconds: number, enabled: boolean) {
  const spec = RANGE_SPEC[range]
  const defs = useMetricDefinitions()
  const retention = defs.data?.find((d) => d.name === 'ping.latency_ms')?.retention_days ?? null
  const withRetention = useCallback(
    (d: Omit<PingHistory, 'retainedFrom'>): PingHistory => ({ ...d, retainedFrom: retention !== null && retention * 24 < spec.hours ? d.end - retention * 86400_000 : null }),
    [retention, spec.hours],
  )
  return useQuery<Omit<PingHistory, 'retainedFrom'>, Error, PingHistory>({
    queryKey: ['ping', uuid, range],
    enabled: enabled && !!uuid,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === uuid ? prev : undefined),
    refetchInterval: Math.max(30, refreshSeconds * 10) * 1000,
    select: withRetention,
    queryFn: ({ signal }) => fetchPingHistory(uuid!, range, signal),
  })
}

/** Queries raw-probe summary statistics (`latest`, `avg`, `min`, `max`, `stddev`, `loss`) keyed by `task_id`. */
export function usePingStats(uuid: string | undefined, range: Range, refreshSeconds: number, enabled: boolean) {
  const hours = RANGE_SPEC[range].hours
  return useQuery<Map<string, PingTaskStats>>({
    queryKey: ['ping-stats', uuid, range],
    enabled: enabled && !!uuid,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === uuid ? prev : undefined),
    refetchInterval: Math.max(30, refreshSeconds * 10) * 1000,
    queryFn: async ({ signal }) => {
      const res = await rpc<{ stats: PingTaskStats[] | null }>('public:getPingMetricStats', { uuid, hours }, signal)
      return new Map((res?.stats ?? []).map((s) => [String(s.task_id), s]))
    },
  })
}
