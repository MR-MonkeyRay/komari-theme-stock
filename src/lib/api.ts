import { useQuery, useQueryClient, type Query, type QueryClient, type QueryFilters } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { parseTime } from './format'
import { fetchJson, isAuthDenied, isPermanent, rpc, rpcBatch } from './rpc'
import type { Range } from './settings'
import type { Aggregation, MetricDefinition, MetricQueryResult, NodeInfo, NodeStatus, PingTask, PingTaskStats, PublicSettings } from './types'
import { uptimeStart, type UptimeSource } from './uptime'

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

async function getPublic(signal?: AbortSignal): Promise<PublicSettings> {
  const json = (await fetchJson(`${import.meta.env.BASE_URL}api/public`, { credentials: 'same-origin' }, signal)) as {
    status?: string
    message?: string
    data?: PublicSettings
  }
  if (json?.status !== 'success') throw new Error(json?.message || 'failed to load /api/public')
  return json.data as PublicSettings
}

/** Current viewer; Komari answers with a `Guest` placeholder when nobody is logged in. */
export interface Me {
  logged_in: boolean
  username: string
}

export function useMe() {
  return useQuery<Me>({
    queryKey: ['me'],
    queryFn: ({ signal }) => rpc<Me>('public:getMe', {}, signal),
    staleTime: 60_000,
    // Logging in or out happens in the admin pages, often in another tab; check again whenever the
    // viewer comes back, even within staleTime, so login-only content does not linger.
    refetchOnWindowFocus: 'always',
    retry: (failureCount, error) => !isPermanent(error) && failureCount < 1,
  })
}

export type KnownSession = 'guest' | 'admin'
export type SessionState = KnownSession | 'unknown'
export type SessionChange = 'admin-init' | 'login' | 'logout' | null

/**
 * Session state from `useMe()`. On a private site a guest gets HTTP 401/403 instead of
 * `{ logged_in: false }`, and react-query keeps stale `data` across failed refetches, so an auth
 * denial overrides stale `data`; transient errors keep the last known state.
 */
export function sessionState(me: { data: Me | undefined; error: unknown }): SessionState {
  if (isAuthDenied(me.error)) return 'guest'
  if (me.data) return me.data.logged_in === true ? 'admin' : 'guest'
  return 'unknown'
}

/**
 * Advances the last known session (`prev`) with `next`, reporting:
 * - `'admin-init'` on the first confirmed admin (only retries queries previously denied with auth errors),
 * - `'login'` / `'logout'` on transitions after a session was already known,
 * - `null` for initial guest, unchanged states, and temporary `unknown` states (such as an in-flight
 *   refetch with no cached data).
 */
export function stepSession(prev: KnownSession | null, next: SessionState): { known: KnownSession | null; change: SessionChange } {
  if (next === 'unknown') return { known: prev, change: null }
  if (prev === null) return { known: next, change: next === 'admin' ? 'admin-init' : null }
  if (prev === next) return { known: next, change: null }
  return { known: next, change: next === 'admin' ? 'login' : 'logout' }
}

const SESSION_QUERY_KEYS = [['nodes'], ['status'], ['sparklines'], ['traffic-month'], ['traffic-before']] as const
const PRIVATE_SITE_RETRY_KEYS = [['metric-defs'], ['ping-tasks']] as const

function collectQueries(queryClient: QueryClient, filters: QueryFilters, into: Set<Query>) {
  for (const q of queryClient.getQueryCache().findAll(filters)) into.add(q)
}

/**
 * Syncs the query cache when the session is confirmed or changes in another tab:
 * - `'logout'`: clears stale private-site `logged_in: true`, cancels and removes `['admin']`, and
 *   invalidates session-dependent queries.
 * - `'login'`: cancels in-flight guest requests and refetches session queries, errored/fetching
 *   private-site metadata, and any auth-denied queries.
 * - `'admin-init'`: refetches only queries whose last error was an auth denial (a normal admin
 *   load has none, so it sends no extra requests).
 */
export function applySessionChange(queryClient: QueryClient, change: Exclude<SessionChange, null>) {
  if (change === 'logout') {
    // Clear stale `{ logged_in: true }` kept across a private-site 401 so a later transient error
    // cannot make `sessionState` read logged-in again.
    if (queryClient.getQueryData<Me>(['me'])?.logged_in) {
      queryClient.setQueryData<Me>(['me'], { logged_in: false, username: '' })
    }
    void queryClient.cancelQueries({ queryKey: ['admin'] })
    queryClient.removeQueries({ queryKey: ['admin'] })
    for (const queryKey of SESSION_QUERY_KEYS) {
      void queryClient.invalidateQueries({ queryKey })
    }
    return
  }

  const matched = new Set<Query>()
  // Whenever the session becomes admin (first time or after guest), retry anything whose last
  // error was an auth denial; a normal admin load has none so it sends no extra requests.
  collectQueries(queryClient, { predicate: (q) => isAuthDenied(q.state.error) }, matched)
  if (change === 'login') {
    for (const queryKey of SESSION_QUERY_KEYS) collectQueries(queryClient, { queryKey }, matched)
    // On a private site these have long staleTimes and no polling; refetch if errored or still
    // carrying a guest request in flight.
    for (const queryKey of PRIVATE_SITE_RETRY_KEYS) {
      collectQueries(queryClient, { queryKey, predicate: (q) => q.state.status === 'error' || q.state.fetchStatus === 'fetching' }, matched)
    }
  }
  if (!matched.size) return
  const predicate = (q: Query) => matched.has(q)
  // Cancel before invalidating so an in-flight guest request with no cached data is aborted
  // instead of reused (which would let its late 401 leave the query failed until reload).
  void queryClient.cancelQueries({ predicate })
  void queryClient.invalidateQueries({ predicate })
}

/**
 * Drops stale cached data from a query whose latest attempt failed with an auth denial, without
 * changing its error state or triggering a refetch.
 */
export function dropDeniedData(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true })
  if (query && isAuthDenied(query.state.error) && query.state.data !== undefined) {
    query.setState({ data: undefined, dataUpdatedAt: 0 })
  }
}

/** Follows logins and logouts made in another tab, updating the query cache on confirmed changes. */
export function useSessionSync(session: SessionState) {
  const queryClient = useQueryClient()
  const known = useRef<KnownSession | null>(null)
  useEffect(() => {
    const step = stepSession(known.current, session)
    known.current = step.known
    if (step.change) applySessionChange(queryClient, step.change)
  }, [session, queryClient])
}

/**
 * True only when Komari last confirmed a logged-in session and the latest check was not denied.
 * While getMe is pending (or failed without a session) the page renders as for a guest, so
 * login-only content never flashes up for one.
 */
export function useIsAdmin() {
  return sessionState(useMe()) === 'admin'
}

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

export function usePublicSettings() {
  return useQuery({ queryKey: ['public'], queryFn: ({ signal }) => getPublic(signal), staleTime: 60_000 })
}

export function useNodes() {
  const queryClient = useQueryClient()
  const q = useQuery({
    queryKey: ['nodes'],
    queryFn: async ({ signal }) => {
      const res = await rpc<NodeInfo[] | Record<string, NodeInfo>>('public:getNodesInformation', {}, signal)
      // Komari returns hidden nodes only to logged-in sessions, so whatever arrives may be shown;
      // hidden ones carry a 隐藏 mark.
      const list = Array.isArray(res) ? res : Object.values(res ?? {})
      return list.sort((a, b) => a.weight - b.weight || a.name.localeCompare(b.name))
    },
    refetchInterval: 60_000,
  })
  // Once the node list is denied (private-site logout), drop the pre-logout data from cache so a
  // later transient error (e.g. 502) cannot surface it again before a request succeeds.
  useEffect(() => {
    if (isAuthDenied(q.error) && q.data !== undefined) dropDeniedData(queryClient, ['nodes'])
  }, [q.error, q.data, queryClient])
  return q
}

export function useLatestStatus(refreshSeconds: number) {
  return useQuery<Record<string, NodeStatus>>({
    queryKey: ['status'],
    queryFn: ({ signal }) => rpc<Record<string, NodeStatus>>('common:getNodesLatestStatus', {}, signal).then((r) => r ?? {}),
    refetchInterval: refreshSeconds * 1000,
    refetchIntervalInBackground: false,
    // Polling pauses in a background tab; on return, fetch at once instead of showing 陈旧 for a period.
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  })
}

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

/**
 * Ping tasks that probe this node, in Komari's order, and each task's place in the site's whole list
 * (`place`, by id), so a task keeps its color on nodes that run only some of the tasks.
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

/** Per task: time (ms) -> value. Lost minutes arrive as latency -1 and stay that way here. */
export interface PingLine {
  avg: Map<number, number>
  min: Map<number, number>
  max: Map<number, number>
  /** 0–1 share of probes lost in the bucket. */
  loss: Map<number, number>
}
export interface PingHistory {
  range: Range
  interval: number
  start: number
  end: number
  /** Keyed by task id. */
  lines: Map<string, PingLine>
  /** Komari keeps ping records for its own period; data never starts before this (ms). */
  retainedFrom: number | null
}

const PING_AGGS = ['avg', 'min', 'max'] as const
const PING_AVG_KEYS = ['ping.latency_ms', 'ping.loss'] as const
const PING_BAND_KEYS = ['ping.latency_ms'] as const

/** Fetches one node's ping latency (avg/min/max) and loss (avg only) in one batched request. */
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
 * Latency and loss for one node over the same range and bucket count as the CPU chart, so the time
 * axes line up. avg drives the lines; min/max give the single-carrier band.
 */
export function usePingHistory(uuid: string | undefined, range: Range, refreshSeconds: number, enabled: boolean) {
  const spec = RANGE_SPEC[range]
  const defs = useMetricDefinitions()
  const retention = defs.data?.find((d) => d.name === 'ping.latency_ms')?.retention_days ?? null
  // Derived on read, not cached with the data: the definitions may arrive after the history.
  const withRetention = useCallback(
    (d: Omit<PingHistory, 'retainedFrom'>): PingHistory => ({ ...d, retainedFrom: retention !== null && retention * 24 < spec.hours ? d.end - retention * 86400_000 : null }),
    [retention, spec.hours],
  )
  return useQuery<Omit<PingHistory, 'retainedFrom'>, Error, PingHistory>({
    queryKey: ['ping', uuid, range],
    enabled: enabled && !!uuid,
    // While another range of the same node loads, keep its lines (dimmed); never another node's.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === uuid ? prev : undefined),
    refetchInterval: Math.max(30, refreshSeconds * 10) * 1000,
    select: withRetention,
    queryFn: ({ signal }) => fetchPingHistory(uuid!, range, signal),
  })
}

/** Latest/mean/min/max/σ/loss per task over the range, from raw records. Keyed by task id. */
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

export function monthStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), 1)
}

/** A node's traffic over a period, in bytes. `since` is set when Komari no longer keeps the
 * period's oldest data: the sum then covers only the part from `since` on. */
export interface TrafficSum {
  up: number
  down: number
  since: number | null
}

/** Per node uuid: this calendar month, and everything since the node was added to Komari. */
export interface NodeTraffic {
  month: Map<string, TrafficSum>
  total: Map<string, TrafficSum>
}

const DAY = 86_400_000

/** Sums each node's `traffic.up/down` deltas (bucket average × its sample count) and finds the
 * query's oldest bucket. Buckets of any size add up to the same sum. */
function sumTraffic(res: MetricQueryResult | undefined) {
  const sums = new Map<string, { up: number; down: number }>()
  let first = Infinity
  for (const s of res?.series ?? []) {
    const pts = s.points ?? []
    if (!pts.length) continue
    for (const p of pts) first = Math.min(first, Date.parse(p.time))
    const sum = pts.reduce((acc, p) => acc + p.value * p.count, 0)
    const cur = sums.get(s.entity_id) ?? { up: 0, down: 0 }
    if (s.metric_key === 'traffic.up') cur.up = sum
    else cur.down = sum
    sums.set(s.entity_id, cur)
  }
  return { sums, first: Number.isFinite(first) ? first : null }
}

type TrafficSums = ReturnType<typeof sumTraffic>

function queryTraffic(uuids: string[], start: number, end: number | null, points: number, signal: AbortSignal) {
  return rpc<MetricQueryResult>(
    'public:queryMetrics',
    {
      metric_keys: ['traffic.up', 'traffic.down'],
      entity_ids: uuids,
      start: new Date(start).toISOString(),
      ...(end !== null && { end: new Date(end).toISOString() }),
      max_points: points,
      aggregation: 'avg',
    },
    signal,
  )
}

/**
 * Each node's traffic this calendar month and since it was added, summed from the `traffic.up/down`
 * deltas. The total is the part before this month plus the month, so it never reads below the
 * month; the part before only changes as old data leaves retention, and is fetched hourly.
 *
 * Komari keeps the deltas for a limited time (its hourly rollups: 25 days by default). Retention
 * is one window ending now, so the oldest bucket on the site marks where it starts: a period that
 * begins before it, for a node that already existed then, is only partly counted and gets `since`.
 * `settled` is false while a first answer is on its way.
 */
export function useTraffic(nodes: NodeInfo[] | undefined, enabled: boolean, now: number) {
  const uuids = useMemo(() => (nodes ?? []).map((n) => n.uuid), [nodes])
  const key = uuids.join(',')
  const month0 = monthStart(new Date(now)).getTime()
  // The oldest node's creation (unknown dates count as long ago); before it there is nothing.
  const added = useMemo(() => {
    const ts = (nodes ?? []).map((n) => parseTime(n.created_at))
    return ts.length ? Math.min(...ts.map((v) => v ?? Date.UTC(2020, 0, 1))) : null
  }, [nodes])
  const needBefore = added !== null && added < month0
  // About one bucket a day; empty buckets are not returned, so the answer stays as small as the
  // data Komari still has.
  const beforePoints = needBefore ? Math.min(1000, Math.max(2, Math.ceil((month0 - added) / DAY))) : 0

  const month = useQuery<TrafficSums>({
    queryKey: ['traffic-month', key, month0],
    enabled: enabled && uuids.length > 0,
    refetchInterval: 5 * 60_000,
    placeholderData: (prev) => prev,
    queryFn: ({ signal }) => queryTraffic(uuids, month0, null, 31, signal).then(sumTraffic),
  })
  const before = useQuery<TrafficSums>({
    queryKey: ['traffic-before', key, added, month0],
    enabled: enabled && uuids.length > 0 && needBefore,
    staleTime: 60 * 60_000,
    refetchInterval: 60 * 60_000,
    placeholderData: (prev) => prev,
    queryFn: ({ signal }) => queryTraffic(uuids, added!, month0, beforePoints, signal).then(sumTraffic),
  })

  const beforeDone = !needBefore || before.isSuccess || before.isError
  const data = useMemo<NodeTraffic | undefined>(() => {
    if (!month.data || !beforeDone) return undefined
    const pre: TrafficSums | undefined = needBefore ? before.data : { sums: new Map(), first: null }
    // Where retention starts, give or take a bucket. Unknown when the part before failed.
    const oldest = pre ? (pre.first ?? month.data.first) : null
    const slack = pre?.first != null ? Math.max(DAY, Math.ceil((month0 - added!) / beforePoints / DAY) * DAY) : DAY
    const since = (from: number) => (oldest !== null && from < oldest - slack ? oldest : null)
    const out: NodeTraffic = { month: new Map(), total: new Map() }
    for (const n of nodes ?? []) {
      const created = parseTime(n.created_at) ?? -Infinity
      const m = month.data.sums.get(n.uuid)
      if (m) out.month.set(n.uuid, { ...m, since: since(Math.max(month0, created)) })
      if (!pre) continue
      const b = pre.sums.get(n.uuid)
      if (m || b) out.total.set(n.uuid, { up: (b?.up ?? 0) + (m?.up ?? 0), down: (b?.down ?? 0) + (m?.down ?? 0), since: since(created) })
    }
    return out
  }, [nodes, month.data, before.data, beforeDone, needBefore, month0, added, beforePoints])

  return { data, settled: !enabled || uuids.length === 0 || month.isError || (!!month.data && beforeDone) }
}

const HOUR = 3_600_000

/** Points to request so server span / max_points stays under an hour despite request latency or
 * slight clock drift. */
export function uptimePoints(start: number, now: number) {
  return Math.max(24, Math.ceil((now - start) / HOUR) + 1)
}

/** Sample counts of one node from `start` on, in hourly buckets when Komari still has them. */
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
 * Resolves an uptime count query, following up once when Komari falls back to daily buckets
 * (>= 86400 s). The follow-up starts past the first daily bucket only while that stays before the
 * answer's end; otherwise at that bucket itself. If the follow-up is not finer, has no buckets, or
 * fails (other than caller abort or auth denial), the first answer (and its `from`) is kept.
 * `from` never exceeds `asOf`.
 */
export async function resolveUptime(from: number, query: (start: number) => Promise<MetricQueryResult>, now = Date.now(), signal?: AbortSignal): Promise<UptimeSource> {
  const toSource = (start: number, res: MetricQueryResult): UptimeSource => {
    const asOf = Date.parse(res.end) || now
    return { from: Math.min(start, asOf), asOf, ...countBuckets(res) }
  }
  const first = toSource(from, await query(from))
  if (first.step < 86_400 || !first.buckets.length) return first
  const earliest = Math.min(...first.buckets.map((b) => b.time))
  const retryFrom = Math.max(first.from, earliest + DAY < first.asOf ? earliest + DAY : earliest)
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
 * How many samples a node reported in each hour of the last 30 days (bounded by node creation and
 * `cpu.usage` retention), the source of the detail page's availability strip.
 *
 * `retentionDays` is `undefined` while metric definitions are still pending (query waits), `null`
 * when unknown (falls back to creation/30d window), and `0` when no history is kept (no query).
 */
export function useUptime(uuid: string | undefined, createdAt: number | null, retentionDays: number | null | undefined) {
  const enabled = !!uuid && (retentionDays === null || (typeof retentionDays === 'number' && Number.isFinite(retentionDays) && retentionDays > 0))
  // React-query serializes undefined in a key array as null, so name pending and unknown apart.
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
