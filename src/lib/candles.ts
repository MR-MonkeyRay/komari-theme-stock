import type { HistoryKey, HistoryResult } from './api'
import { CPU_EVENT, HOT } from './thresholds'

export interface Candle {
  /** Bucket start timestamp in UTC seconds. */
  time: number
  open: number
  high: number
  low: number
  close: number
  avg: number
}

/** A time-axis bucket: either a populated `Candle` or `{ time, empty: true }` so reporting gaps stay blank. */
export type Slot = Candle | { time: number; empty: true }

export const isCandle = (s: Slot): s is Candle => !('empty' in s)

/**
 * Constructs OHLC slots from server-side bucket aggregations (`max`, `min`, `last`, `avg`):
 * `high = max`, `low = min`, `close = last`, and `open = clamp(prevClose ?? avg, low, high)`,
 * resetting `prevClose` across empty buckets and trimming leading empty slots.
 */
export function buildCandles(h: HistoryResult, key: HistoryKey, uuid: string, scale = 1): Slot[] {
  const id = `${key}|${uuid}`
  const max = h.agg.max.get(id)
  const min = h.agg.min.get(id)
  const last = h.agg.last.get(id)
  const avg = h.agg.avg.get(id)
  if (!avg) return []
  const step = h.interval * 1000
  const first = Math.floor(h.start / step) * step
  const out: Slot[] = []
  let prevClose: number | null = null
  for (let t = first; t <= h.end; t += step) {
    const a = avg.get(t)
    if (a === undefined) {
      out.push({ time: t / 1000, empty: true })
      prevClose = null
      continue
    }
    const hi = (max?.get(t) ?? a) / scale
    const lo = (min?.get(t) ?? a) / scale
    const close = (last?.get(t) ?? a) / scale
    const open = Math.min(hi, Math.max(lo, prevClose ?? a / scale))
    out.push({ time: t / 1000, open, high: Math.max(hi, open, close), low: Math.min(lo, open, close), close, avg: a / scale })
    prevClose = close
  }
  const firstReal = out.findIndex(isCandle)
  return firstReal < 0 ? [] : out.slice(firstReal)
}

export interface Volume {
  time: number
  up: number
  down: number
}

export function buildVolume(h: HistoryResult, uuid: string): Volume[] {
  const up = h.agg.avg.get(`net.out.rate|${uuid}`)
  const down = h.agg.avg.get(`net.in.rate|${uuid}`)
  const times = new Set([...(up?.keys() ?? []), ...(down?.keys() ?? [])])
  return [...times]
    .sort((a, b) => a - b)
    .map((t) => ({ time: t / 1000, up: up?.get(t) ?? 0, down: down?.get(t) ?? 0 }))
}

/** Single bar in the throughput (`VOL`) sub-pane, colored by the corresponding CPU bucket's direction. */
export interface VolBar extends Volume {
  total: number
  dir: 'up' | 'down' | 'flat'
  ma5?: number
  ma10?: number
}

/**
 * Builds `up + down` throughput bars with 5- and 10-bucket moving averages (resetting across gaps).
 * Bar direction follows `close` vs. `open` in candle mode, or bucket `avg` vs. the prior candle's `avg` in line mode.
 */
export function volumeBars(volume: Volume[], candles: Candle[], line = false): VolBar[] {
  const byTime = new Map(candles.map((c) => [c.time, c]))
  const prevAvg = new Map(candles.map((c, i) => [c.time, i > 0 ? candles[i - 1].avg : null]))
  const totals: number[] = []
  const avg = (n: number) => (totals.length >= n ? totals.slice(-n).reduce((a, b) => a + b, 0) / n : undefined)
  const direction = (c: Candle | undefined): VolBar['dir'] => {
    if (!c) return 'flat'
    const from = line ? prevAvg.get(c.time) : c.open
    const to = line ? c.avg : c.close
    return from === null || from === undefined || to === from ? 'flat' : to > from ? 'up' : 'down'
  }
  const step = Math.min(...volume.slice(1).map((v, i) => v.time - volume[i].time))
  return volume.map((v, i) => {
    if (i > 0 && v.time - volume[i - 1].time > step * 1.5) totals.length = 0
    const total = v.up + v.down
    totals.push(total)
    return { ...v, total, dir: direction(byTime.get(v.time)), ma5: avg(5), ma10: avg(10) }
  })
}

/** Computes an `n`-bucket simple moving average over candle closes, resetting across empty slots. */
export function movingAverage(slots: Slot[], n: number) {
  const out: { time: number; value?: number }[] = []
  const win: number[] = []
  for (const s of slots) {
    if (!isCandle(s)) {
      win.length = 0
      out.push({ time: s.time })
      continue
    }
    win.push(s.close)
    if (win.length > n) win.shift()
    out.push(win.length === n ? { time: s.time, value: win.reduce((a, b) => a + b, 0) / n } : { time: s.time })
  }
  return out
}

export interface RangeStats {
  low: number
  high: number
  avg: number
  p95: number
  open: number
  close: number
  change: number
  changePct: number | null
  coverage: number | null
}

/**
 * Computes summary statistics for a slot series. When `interval` (seconds) is provided, a trailing
 * slot whose bucket is still in progress (`(time + interval) * 1000 > end`) is excluded from both
 * numerator and denominator of `coverage` so an incomplete bucket is not counted as a gap.
 */
export function rangeStats(slots: Slot[], interval?: number, end = Date.now()): RangeStats | null {
  const candles = slots.filter(isCandle)
  if (!candles.length) return null
  const avgs = candles.map((c) => c.avg).sort((a, b) => a - b)
  const open = candles[0].open
  const close = candles[candles.length - 1].close
  const last = slots[slots.length - 1]
  const filling = interval !== undefined && Number.isFinite(interval) && interval > 0 && Number.isFinite(end) && (last.time + interval) * 1000 > end
  const completedSlots = filling ? slots.length - 1 : slots.length
  const completedCandles = filling && isCandle(last) ? candles.length - 1 : candles.length
  return {
    low: Math.min(...candles.map((c) => c.low)),
    high: Math.max(...candles.map((c) => c.high)),
    avg: avgs.reduce((a, b) => a + b, 0) / avgs.length,
    // Nearest-rank P95 over bucket averages.
    p95: avgs[Math.max(0, Math.ceil(avgs.length * 0.95) - 1)],
    open,
    close,
    change: close - open,
    changePct: open > 0 ? ((close - open) / open) * 100 : null,
    coverage: completedSlots > 0 ? completedCandles / completedSlots : null,
  }
}

/**
 * Sample-inferred node event rendered in the detail events list (`rise`, `fall`, and `high-mem`
 * also render as chart markers).
 */
export type NodeEvent = {
  /** Event timestamp in epoch milliseconds. */
  time: number
} & (
  // `value`: closing CPU percentage (`rise`/`fall`) or peak memory percentage (`high-mem`).
  | { kind: 'rise' | 'fall' | 'high-mem'; value: number }
  // Contiguous run of empty buckets strictly inside the range.
  | { kind: 'gap'; buckets: number; minutes: number }
  // Node is currently offline with no live samples since `lastSeen`.
  | { kind: 'offline' }
)

/**
 * Infers up to 50 newest events from historical slots and live status:
 * sustained CPU rise (`>= 80%` for 3 buckets), recovery (`< 75%` for 2 buckets),
 * contiguous memory highs (`>= 90%`), interior reporting gaps, and current offline state.
 */
export function inferEvents(cpu: Slot[], mem: Slot[], memTotalGiB: number | null, online: boolean, lastSeen: number | null): NodeEvent[] {
  const events: NodeEvent[] = []
  let run = 0
  let hot = false
  let cool = 0
  for (const s of cpu) {
    if (!isCandle(s)) {
      run = 0
      cool = 0
      continue
    }
    if (s.close >= CPU_EVENT.rise) {
      run++
      cool = 0
      if (run === 3 && !hot) {
        hot = true
        events.push({ time: s.time * 1000, kind: 'rise', value: s.close })
      }
    } else {
      run = 0
      if (hot && s.close < CPU_EVENT.fall) {
        cool++
        if (cool === 2) {
          hot = false
          cool = 0
          events.push({ time: s.time * 1000, kind: 'fall', value: s.close })
        }
      } else {
        cool = 0
      }
    }
  }
  if (memTotalGiB && memTotalGiB > 0) {
    let peak: { time: number; value: number } | null = null
    for (const s of mem) {
      const value = isCandle(s) ? (s.high / memTotalGiB) * 100 : -1
      if (value >= HOT.ram) {
        if (!peak || value > peak.value) peak = { time: s.time * 1000, value }
      } else if (peak) {
        events.push({ time: peak.time, kind: 'high-mem', value: peak.value })
        peak = null
      }
    }
    if (peak) events.push({ time: peak.time, kind: 'high-mem', value: peak.value })
  }
  // Emit one `gap` event per interior empty-bucket run; trailing empty buckets belong to `offline`.
  for (let i = 1; i < cpu.length; i++) {
    if (isCandle(cpu[i]) || !isCandle(cpu[i - 1])) continue
    let j = i
    while (j < cpu.length && !isCandle(cpu[j])) j++
    if (j === cpu.length) break
    const minutes = Math.max(1, Math.round((cpu[j].time - cpu[i].time) / 60))
    events.push({ time: cpu[i].time * 1000, kind: 'gap', buckets: j - i, minutes })
    i = j
  }
  if (!online) events.push({ time: lastSeen ?? Date.now(), kind: 'offline' })
  return events.sort((a, b) => b.time - a.time).slice(0, 50)
}
