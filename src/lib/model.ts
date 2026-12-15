import { useCallback, useState, useSyncExternalStore } from 'react'
import type { SparkSet, Trail } from './api'
import { finite, parseTime, ratio } from './format'
import { regionInfo, type RegionInfo } from './region'
import type { NodeInfo, NodeStatus } from './types'

export interface Row {
  node: NodeInfo
  status: NodeStatus | undefined
  online: boolean
  region: RegionInfo
  /** Ticker-style identifier (`continent·ISO2` + 4-hex UUID prefix, such as `EU·DE·7C74`). */
  code: { area: string; hash: string }
  cpu: number | null
  ram: number | null
  disk: number | null
  lastSeen: number | null
}

/** Combines static node metadata and live status snapshots into normalized board rows. */
export function buildRows(nodes: NodeInfo[] | undefined, statuses: Record<string, NodeStatus> | undefined, lang: string): Row[] {
  if (!nodes) return []
  return nodes.map((node) => {
    const status = statuses?.[node.uuid]
    const online = status?.online === true
    const region = regionInfo(node.region, lang)
    const live = online ? status : undefined
    return {
      node,
      status,
      online,
      region,
      code: {
        area: [region.continent === 'OT' ? '--' : region.continent, region.code ?? '--'].join('·'),
        hash: node.uuid.replace(/-/g, '').slice(0, 4).toUpperCase(),
      },
      cpu: finite(live?.cpu) ? live!.cpu : null,
      ram: live ? ratio(live.ram, live.ram_total || node.mem_total) : null,
      disk: live ? ratio(live.disk, live.disk_total || node.disk_total) : null,
      lastSeen: parseTime(status?.time),
    }
  })
}

export type BoardMetric = 'cpu' | 'ram' | 'disk'
export type Dir = 'up' | 'down' | 'flat'

export interface MetricTrail {
  /** Percentage samples over the trailing hour, appending the latest live reading when newer. */
  points: Trail
  /** Fixed `[end - 1h, end]` time axis so offline nodes visibly stop where reporting ended. */
  window: [number, number]
  /** Mean of stored 1h samples (rendered as the dashed reference line). */
  avg: number | null
  /** Live reading minus 1h mean in percentage points (`null` when fewer than 4 stored samples exist). */
  delta: number | null
  dir: Dir | null
}

const HOUR = 3600_000

/** Classifies `delta` against `±threshold` percentage points (`'flat'` inside the deadband). */
export function dirOf(delta: number | null | undefined, threshold = 0.5): Dir | null {
  return finite(delta) ? (delta >= threshold ? 'up' : delta <= -threshold ? 'down' : 'flat') : null
}

/** Per-metric deadbands (`pp`) preventing minor RAM/disk drift from coloring as directional moves. */
const FLAT_BELOW: Record<BoardMetric, number> = { cpu: 0.5, ram: 0.8, disk: 1 }

/** Builds a 1-hour percentage trail ending at `end` with mean reference and live `Δ` (`pp`). */
export function metricTrail(r: Row, set: SparkSet | undefined, key: BoardMetric, end: number): MetricTrail {
  const window: [number, number] = [end - HOUR, end]
  const empty: MetricTrail = { points: [], window, avg: null, delta: null, dir: null }
  if (!set) return empty
  const raw = (key === 'cpu' ? set.cpu : key === 'ram' ? set.mem : set.disk).filter((p) => p.t >= window[0] - 60_000)
  const total = key === 'cpu' ? 100 : key === 'ram' ? r.status?.ram_total || r.node.mem_total : r.status?.disk_total || r.node.disk_total
  if (!total || raw.length < 2) return empty
  const base = key === 'cpu' ? raw : raw.map((p) => ({ t: p.t, v: Math.min(100, (p.v / total) * 100) }))
  const avg = base.reduce((a, p) => a + p.v, 0) / base.length
  const live = r[key]
  const last = base[base.length - 1]
  const points = finite(live) && r.lastSeen !== null && r.lastSeen > last.t ? [...base, { t: r.lastSeen, v: live }] : base
  const delta = finite(live) && base.length >= 4 ? live - avg : null
  return { points, window, avg, delta, dir: dirOf(delta, FLAT_BELOW[key]) }
}

/**
 * Live status connection state: `'connecting'` before first reply, `'down'` on query error,
 * `'stale'` when elapsed time exceeds `max(6s, 3 * refreshSeconds)`, otherwise `'live'`.
 */
export type Conn = 'connecting' | 'live' | 'stale' | 'down'

export function connState(q: { isSuccess: boolean; isError: boolean; dataUpdatedAt: number }, refreshSeconds: number, now: number): Conn {
  if (q.isError) return 'down'
  if (!q.isSuccess) return 'connecting'
  return now - q.dataUpdatedAt > Math.max(6, refreshSeconds * 3) * 1000 ? 'stale' : 'live'
}

// Multiplexes one `setInterval` per period across all subscribers so dozens of relative-age labels
// update in a single batched render pass.
const clocks = new Map<number, { now: number; subs: Set<() => void>; id: number }>()

function clockFor(ms: number) {
  let c = clocks.get(ms)
  if (!c) clocks.set(ms, (c = { now: Date.now(), subs: new Set(), id: 0 }))
  return c
}

function subscribeClock(ms: number, cb: () => void) {
  const c = clockFor(ms)
  c.subs.add(cb)
  if (!c.id) {
    if (Date.now() - c.now >= ms) c.now = Date.now()
    c.id = window.setInterval(() => {
      c.now = Date.now()
      c.subs.forEach((f) => f())
    }, ms)
  }
  return () => {
    c.subs.delete(cb)
    if (!c.subs.size) {
      window.clearInterval(c.id)
      if (clocks.get(ms) === c) clocks.delete(ms)
    }
  }
}

const still = () => () => {}

/**
 * Returns current epoch time (ms) updated every `ms` via a shared timer; freezes at the last
 * rendered timestamp while `paused` is true.
 */
export function useNow(ms = 1000, paused = false) {
  const subscribe = useCallback((cb: () => void) => (paused ? still() : subscribeClock(ms, cb)), [ms, paused])
  const read = useCallback(() => clockFor(ms).now, [ms])
  return useHeld(useSyncExternalStore(subscribe, read), paused)
}

/**
 * Freezes `value` at its snapshot when `hold` becomes true (re-snapshotting if `key` changes while
 * held), and returns live `value` whenever `hold` is false.
 */
export function useHeld<T>(value: T, hold: boolean, key?: unknown): T {
  const [held, setHeld] = useState<{ value: T; key: unknown } | null>(null)
  const fresh = hold && (!held || !Object.is(held.key, key))
  if (fresh) setHeld({ value, key })
  if (!hold && held) setHeld(null)
  return hold && held && !fresh ? held.value : value
}
