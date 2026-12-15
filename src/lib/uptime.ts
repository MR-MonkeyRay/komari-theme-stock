/**
 * Estimates daily availability over up to 30 local calendar days from `queryMetrics` bucket sample counts.
 *
 * Komari stores no separate online/offline event log; a node is offline whenever it stops reporting.
 * Comparing each bucket's `count` against the node's local median baseline yields estimated online seconds
 * and reporting gap intervals per local calendar day.
 */

/** Maximum number of calendar days displayed in the availability strip. */
export const UPTIME_DAYS = 30

/** Buckets reaching at least 95% of baseline count as 100% online (absorbs ~1% clock jitter while catching >= 3m gaps in hourly buckets). */
const FULL = 0.95

/** Sliding `±24h` window (ms) for computing the median full-bucket sample count so agent interval changes adapt within a day. */
const BASELINE_REACH = 86_400_000

export type UptimeLevel = 'ok' | 'brief' | 'partial' | 'severe'

/** Minimum daily online ratio per grade (`ok >= 99.8%`, `brief >= 98%`, `partial >= 90%`, else `severe`). */
export const UPTIME_LEVELS: [Exclude<UptimeLevel, 'severe'>, number][] = [
  ['ok', 0.998],
  ['brief', 0.98],
  ['partial', 0.9],
]

export function uptimeLevel(ratio: number): UptimeLevel {
  return UPTIME_LEVELS.find(([, min]) => ratio >= min)?.[0] ?? 'severe'
}

/** Single `queryMetrics` bucket timestamp (ms) and reported sample count. */
export interface CountBucket {
  time: number
  count: number
}

/** Normalized sample-count payload cached by `useUptime`. */
export interface UptimeSource {
  /** Tracking start timestamp (ms), bounded by the 30-day window, node `created_at`, and metric retention. */
  from: number
  /** Query end timestamp (ms). */
  asOf: number
  /** Bucket width in seconds. */
  step: number
  buckets: CountBucket[]
}

export interface UptimeDay {
  /** Local midnight timestamp (ms). */
  day: number
  /** Tracked duration (seconds) within `[max(dayStart, from), min(nextDayStart, asOf)]`. */
  tracked: number
  /** Estimated seconds with active reporting. */
  online: number
  ratio: number
  level: UptimeLevel
  /** Merged `[startMs, endMs]` intervals containing missed reports. */
  gaps: [number, number][]
}

export interface Uptime {
  days: UptimeDay[]
  /** Aggregate online ratio across all tracked days. */
  ratio: number
  level: UptimeLevel
}

/** Local midnight at or before `ms`. */
export function dayStart(ms: number) {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Next local midnight after `ms` (DST-safe across 23h and 25h calendar days). */
export function nextDayStart(ms: number) {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
}

/** Local midnight opening the 30-day window ending today. */
export function uptimeWindowStart(now: number) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - (UPTIME_DAYS - 1))
  return d.getTime()
}

/** Effective availability start (ms): latest of the 30-day window, `createdAt`, and `retentionDays`. */
export function uptimeStart(now: number, createdAt: number | null, retentionDays: number | null) {
  const retained = retentionDays !== null && Number.isFinite(retentionDays) && retentionDays >= 0 ? now - retentionDays * 86_400_000 : -Infinity
  return Math.max(uptimeWindowStart(now), createdAt ?? -Infinity, retained)
}

function median(sorted: number[]) {
  const m = sorted.length >> 1
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2
}

/**
 * Aggregates bucket sample counts into local calendar days.
 * An in-progress trailing bucket (`t + stepMs > asOf`) follows `live` status rather than partial sample counts,
 * and buckets spanning local midnight (such as UTC daily buckets or half/quarter-hour zones) split cleanly across days.
 */
export function buildUptime(src: UptimeSource, live: { online: boolean; lastSeen: number | null }): Uptime | null {
  const { from, asOf } = src
  const stepMs = src.step * 1000
  if (!(asOf > from) || !(stepMs > 0)) return null
  const counts = new Map<number, number>()
  for (const b of src.buckets) {
    const t = Math.floor(b.time / stepMs) * stepMs
    counts.set(t, (counts.get(t) ?? 0) + b.count)
  }
  const first = Math.floor(from / stepMs) * stepMs

  const full = [...counts]
    .filter(([t, c]) => c > 0 && t >= from && t + stepMs <= asOf)
    .map(([time, count]) => ({ time, count }))
    .sort((a, b) => a.time - b.time)
  let lo = 0
  let hi = 0
  const usual = (t: number) => {
    while (lo < full.length && full[lo].time < t - BASELINE_REACH) lo++
    while (hi < full.length && full[hi].time <= t + BASELINE_REACH) hi++
    return hi > lo ? median(full.slice(lo, hi).map((b) => b.count).sort((a, b) => a - b)) : null
  }

  const days: UptimeDay[] = []
  for (let t = first; t < asOf; t += stepMs) {
    const s = Math.max(t, from)
    const e = Math.min(t + stepMs, asOf)
    if (e <= s) continue
    const tracked = (e - s) / 1000
    const filling = t + stepMs > asOf
    let reach = e
    let online = 0
    if (filling) {
      reach = live.online ? e : Math.max(s, Math.min(e, live.lastSeen ?? s))
    } else {
      const c = counts.get(t) ?? 0
      const base = usual(t)
      const share = c === 0 ? 0 : base === null ? 1 : c / ((base * tracked) / src.step)
      online = share >= FULL ? tracked : tracked * share
    }
    for (let a = s; a < e; ) {
      const key = dayStart(a)
      const b = Math.min(e, nextDayStart(a))
      const partTracked = (b - a) / 1000
      let partOnline: number
      let gapFrom: number
      if (filling) {
        const partReach = Math.max(a, Math.min(b, reach))
        partOnline = (partReach - a) / 1000
        gapFrom = partReach
      } else {
        partOnline = online === tracked ? partTracked : a === s && b === e ? online : (online * (b - a)) / (e - s)
        gapFrom = a
      }
      let day = days[days.length - 1]
      if (!day || day.day !== key) days.push((day = { day: key, tracked: 0, online: 0, ratio: 1, level: 'ok', gaps: [] }))
      day.tracked += partTracked
      day.online += partOnline
      if (partTracked - partOnline >= 1) {
        const last = day.gaps[day.gaps.length - 1]
        if (last && last[1] === gapFrom) last[1] = b
        else day.gaps.push([gapFrom, b])
      }
      a = b
    }
  }

  let tracked = 0
  let online = 0
  for (const d of days) {
    d.ratio = d.online / d.tracked
    d.level = uptimeLevel(d.ratio)
    tracked += d.tracked
    online += d.online
  }
  if (!tracked) return null
  const ratio = online / tracked
  return { days: days.slice(-UPTIME_DAYS), ratio, level: uptimeLevel(ratio) }
}
