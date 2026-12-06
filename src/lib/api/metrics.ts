import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { rpc, rpcBatch } from '../rpc'
import type { Range } from '../settings'
import type { Aggregation, MetricDefinition, MetricQueryResult } from '../types'

export const RANGE_SPEC: Record<Range, { hours: number; points: number }> = {
  '1h': { hours: 1, points: 60 },
  '6h': { hours: 6, points: 72 },
  '24h': { hours: 24, points: 144 },
  '3d': { hours: 72, points: 144 },
  '7d': { hours: 168, points: 168 },
}

// Include 1m load and swap in the same batch so all detail charts share identical bucket boundaries.
// Only OHLC candle series request `max`/`min`/`last`; throughput and swap require `avg` only.
const CANDLE_KEYS = ['cpu.usage', 'memory.used', 'disk.used', 'load.average'] as const
const AVG_ONLY_KEYS = ['net.out.rate', 'net.in.rate', 'swap.used'] as const
export const HISTORY_KEYS = [...CANDLE_KEYS, ...AVG_ONLY_KEYS] as const
export type HistoryKey = (typeof HISTORY_KEYS)[number]

export function useMetricDefinitions() {
  return useQuery({
    queryKey: ['metric-defs'],
    queryFn: ({ signal }) => rpc<MetricDefinition[]>('public:listMetricDefinitions', {}, signal).then((r) => r ?? []),
    staleTime: 10 * 60_000,
  })
}

/**
 * Returns time ranges covered by the site's `cpu.usage` retention (`1h`–`24h` are always offered).
 * `ready` becomes true once `public:listMetricDefinitions` succeeds.
 */
export function useAvailableRanges() {
  const defs = useMetricDefinitions()
  const retention = defs.data?.find((d) => d.name === 'cpu.usage')?.retention_days ?? 1
  const ranges = useMemo(() => (Object.keys(RANGE_SPEC) as Range[]).filter((k) => RANGE_SPEC[k].hours <= Math.max(24, retention * 24)), [retention])
  return { ranges, ready: defs.isSuccess }
}

/** Clamps `preferred` to the longest available range once metric definitions have loaded. */
export function fitRange(preferred: Range, { ranges, ready }: ReturnType<typeof useAvailableRanges>) {
  return !ready || ranges.includes(preferred) ? preferred : ranges[ranges.length - 1]
}

/** Nested map keyed by `${metric_key}|${entity_id}` -> `timestampMs` -> `value`. */
export type SeriesMap = Map<string, Map<number, number>>

function toMap(res: MetricQueryResult): SeriesMap {
  const out: SeriesMap = new Map()
  for (const s of res.series ?? []) {
    const m = new Map<number, number>()
    for (const p of s.points ?? []) m.set(Date.parse(p.time), p.value)
    out.set(`${s.metric_key}|${s.entity_id}`, m)
  }
  return out
}

export interface HistoryResult {
  /** Time range represented by this payload (may hold the prior range as placeholder data while switching). */
  range: Range
  interval: number
  start: number
  end: number
  agg: Record<Aggregation, SeriesMap>
}

const HISTORY_AGGS = ['max', 'min', 'last', 'avg'] as const

/** Fetches a node's OHLC and average history in a single JSON-RPC batch request. */
export async function fetchHistory(uuid: string, range: Range, signal?: AbortSignal): Promise<HistoryResult> {
  const spec = RANGE_SPEC[range]
  const base = { entity_ids: [uuid], hours: spec.hours, max_points: spec.points }
  const results = await rpcBatch<MetricQueryResult[]>(
    HISTORY_AGGS.map((aggregation) => ({
      method: 'public:queryMetrics',
      params: { metric_keys: aggregation === 'avg' ? HISTORY_KEYS : CANDLE_KEYS, ...base, aggregation },
    })),
    signal,
  )
  const avg = results[HISTORY_AGGS.indexOf('avg')]
  const interval = avg.series?.find((s) => s.interval_seconds)?.interval_seconds ?? (spec.hours * 3600) / spec.points
  return {
    range,
    interval,
    start: Date.parse(avg.start),
    end: Date.parse(avg.end),
    agg: Object.fromEntries(HISTORY_AGGS.map((a, i) => [a, toMap(results[i])])) as Record<Aggregation, SeriesMap>,
  }
}

/** Queries historical OHLC series for one node, keeping same-node placeholder data while switching ranges. */
export function useHistory(uuid: string | undefined, range: Range, refreshSeconds: number) {
  return useQuery<HistoryResult>({
    queryKey: ['history', uuid, range],
    enabled: !!uuid,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === uuid ? prev : undefined),
    refetchInterval: Math.max(30, refreshSeconds * 10) * 1000,
    queryFn: ({ signal }) => fetchHistory(uuid!, range, signal),
  })
}

/** Per-bucket average TCP and UDP connection counts aligned with the CPU chart's range. */
export interface ConnPoint {
  time: number
  tcp: number | null
  udp: number | null
}

/** Queries TCP/UDP connection history on demand while the CPU sub-pane is set to `'conn'`. */
export function useConnHistory(uuid: string | undefined, range: Range, refreshSeconds: number, enabled: boolean) {
  const spec = RANGE_SPEC[range]
  return useQuery<{ range: Range; points: ConnPoint[] }>({
    queryKey: ['connections', uuid, range],
    enabled: enabled && !!uuid,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === uuid ? prev : undefined),
    refetchInterval: Math.max(30, refreshSeconds * 10) * 1000,
    queryFn: async ({ signal }) => {
      const res = await rpc<MetricQueryResult>('public:queryMetrics', { metric_keys: ['connections.tcp', 'connections.udp'], entity_id: uuid, hours: spec.hours, max_points: spec.points, aggregation: 'avg' }, signal)
      const tcp = new Map<number, number>()
      const udp = new Map<number, number>()
      for (const s of res.series ?? []) {
        const into = s.metric_key === 'connections.tcp' ? tcp : s.metric_key === 'connections.udp' ? udp : null
        for (const p of s.points ?? []) into?.set(Date.parse(p.time) / 1000, p.value)
      }
      const times = [...new Set([...tcp.keys(), ...udp.keys()])].sort((a, b) => a - b)
      return { range, points: times.map((time) => ({ time, tcp: tcp.get(time) ?? null, udp: udp.get(time) ?? null })) }
    },
  })
}

/** 1-hour CPU (%), memory (bytes), and disk (bytes) samples fetched in one batch for board sparklines. */
export type Trail = { t: number; v: number }[]
export interface SparkSet {
  cpu: Trail
  mem: Trail
  disk: Trail
}
export type Sparks = Map<string, SparkSet>
const SPARK_KEYS = { 'cpu.usage': 'cpu', 'memory.used': 'mem', 'disk.used': 'disk' } as const

export function useSparklines(uuids: string[], enabled: boolean) {
  return useQuery<Sparks>({
    queryKey: ['sparklines', uuids.join(',')],
    enabled: enabled && uuids.length > 0,
    refetchInterval: 60_000,
    // Keep cached data fresh for 60 s so briefly opening and closing a node drawer triggers no extra fetch.
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: async ({ signal }) => {
      const res = await rpc<MetricQueryResult>(
        'public:queryMetrics',
        { metric_keys: Object.keys(SPARK_KEYS), entity_ids: uuids, hours: 1, max_points: 60, aggregation: 'avg' },
        signal,
      )
      const out: Sparks = new Map()
      for (const s of res.series ?? []) {
        const field = SPARK_KEYS[s.metric_key as keyof typeof SPARK_KEYS]
        if (!field) continue
        let set = out.get(s.entity_id)
        if (!set) out.set(s.entity_id, (set = { cpu: [], mem: [], disk: [] }))
        set[field] = (s.points ?? []).filter((p) => Number.isFinite(p.value)).map((p) => ({ t: Date.parse(p.time), v: p.value }))
      }
      return out
    },
  })
}
