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

// The load chart's 1-minute load and swap ride along so its buckets match the CPU chart's.
// Only candle series need max/min/last; throughput and swap are read only from avg.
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
 * History ranges this site keeps enough data for (by `cpu.usage` retention; up to 24h is always
 * offered). `ready` is false until the metric definitions have loaded.
 */
export function useAvailableRanges() {
  const defs = useMetricDefinitions()
  const retention = defs.data?.find((d) => d.name === 'cpu.usage')?.retention_days ?? 1
  const ranges = useMemo(() => (Object.keys(RANGE_SPEC) as Range[]).filter((k) => RANGE_SPEC[k].hours <= Math.max(24, retention * 24)), [retention])
  return { ranges, ready: defs.isSuccess }
}

/** Range to show for a preferred one: itself when available, else the longest available. */
export function fitRange(preferred: Range, { ranges, ready }: ReturnType<typeof useAvailableRanges>) {
  return !ready || ranges.includes(preferred) ? preferred : ranges[ranges.length - 1]
}

/** Point maps keyed by `${metric}|${entity}` -> time(ms) -> value. */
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
  /** The range this data covers; differs from the requested one while another range loads. */
  range: Range
  interval: number
  start: number
  end: number
  agg: Record<Aggregation, SeriesMap>
}

const HISTORY_AGGS = ['max', 'min', 'last', 'avg'] as const

/** Fetches one node's history in one batch: max/min/last for candle keys only, avg for all. */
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

/** OHLC source for one node: max/min/last/avg aggregations in one batched request. */
export function useHistory(uuid: string | undefined, range: Range, refreshSeconds: number) {
  return useQuery<HistoryResult>({
    queryKey: ['history', uuid, range],
    enabled: !!uuid,
    // While another range of the same node loads, keep the old one (dimmed); never another node's.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === uuid ? prev : undefined),
    refetchInterval: Math.max(30, refreshSeconds * 10) * 1000,
    queryFn: ({ signal }) => fetchHistory(uuid!, range, signal),
  })
}

/** Average TCP and UDP connections per bucket, on the CPU chart's range and buckets. */
export interface ConnPoint {
  time: number
  tcp: number | null
  udp: number | null
}

/** Connection counts for the CPU chart's sub-pane; fetched only while that view is on. */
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

/** 1h CPU %, memory bytes and disk bytes for every node in one request, used by the board sparklines. */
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
    // Turned off while a drawer covers the board (the cache stays): back on, it fetches only if its
    // last data is a full interval old, so opening and closing a few nodes sends nothing.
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
