import { create } from 'zustand'

/**
 * Cross-chart synchronization store sharing hovered timestamp, zoomed time range, and pinned
 * timestamp (all in UTC seconds) across detail charts. Programmatic `setCrosshairPosition` and
 * `setVisibleRange` calls do not re-emit user events in `lightweight-charts`, preventing feedback loops.
 */
interface ChartSync {
  time: number | null
  timeFrom: string | null
  /** Scoped by `key` (`${uuid}-${range}`) so zoomed windows apply only to matching node/range data. */
  range: SharedRange | null
  rangeFrom: string | null
  /** Timestamp pinned via click or `Enter`, shared across all charts until cleared or data changes. */
  pin: number | null
}
export interface SharedRange {
  from: number
  to: number
  key: string
}

export const useChartSync = create<ChartSync>(() => ({ time: null, timeFrom: null, range: null, rangeFrom: null, pin: null }))

export const shareTime = (from: string, time: number | null) => {
  if (useChartSync.getState().time !== time) useChartSync.setState({ time, timeFrom: from })
}
/** Clears `time` only when `from` is the chart that published it. */
export const releaseTime = (from: string) => {
  if (useChartSync.getState().timeFrom === from) shareTime(from, null)
}
export const shareRange = (from: string, range: SharedRange) => useChartSync.setState({ range, rangeFrom: from })
/** Returns the visible time window published by another chart for the same `key`, or `null`. */
export const sharedRangeFor = (id: string, key: string) => {
  const { range, rangeFrom } = useChartSync.getState()
  return range && rangeFrom !== id && range.key === key ? range : null
}
export const resetSync = () => useChartSync.setState({ time: null, timeFrom: null, range: null, rangeFrom: null, pin: null })
export const setPin = (pin: number | null) => useChartSync.setState({ pin })
/** Toggles `pin` at `t`: clears when `t` resolves to the already-pinned bucket, otherwise pins `t`. */
export const togglePin = (times: number[], t: number, interval?: number) => {
  const pin = useChartSync.getState().pin
  const at = bucketAt(times, t, interval)
  setPin(pin !== null && at >= 0 && bucketAt(times, pin, interval) === at ? null : t)
}

/**
 * Steps to the next (`d = 1`) or previous (`d = -1`) entry in ascending `times` relative to `from`
 * (`from` may lie between entries); returns `null` past either boundary.
 */
export function stepTime(times: number[], from: number, d: 1 | -1) {
  const j = lastAtOrBefore(times, from)
  const i = d > 0 ? j + 1 : times[j] === from ? j - 1 : j
  return i >= 0 && i < times.length ? times[i] : null
}

/**
 * Returns the index of the bucket in ascending `times` containing `t`, or `-1` if `t` falls outside
 * the series span. Pass explicit `interval` (seconds) so single-bucket series still match `[t0, t0 + interval)`.
 */
export function bucketAt(times: number[], t: number, interval?: number) {
  const i = lastAtOrBefore(times, t)
  const step = interval !== undefined && Number.isFinite(interval) && interval > 0 ? interval : times.length > 1 ? times[1] - times[0] : 0
  return i >= 0 && (t === times[i] || t - times[i] < step) ? i : -1
}

function lastAtOrBefore(times: number[], t: number) {
  let lo = 0
  let hi = times.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}

export interface PointerTarget {
  addEventListener: (type: 'pointerup' | 'pointercancel', listener: (e: { pointerId: number }) => void, options?: { signal?: AbortSignal }) => void
}

/**
 * Tracks pointer and wheel gestures over a chart container:
 * - `active()`: user drag, pinch, or wheel zoom is in progress (distinguishing user zoom from programmatic `fitContent()`).
 * - `pointed()`: pointer moved or pressed inside the host (ignoring synthetic hover events when a drawer slides under a stationary cursor).
 * - `touch()`: last interaction used touch, so lifting the finger clears residual crosshair state.
 */
export function userGesture(target?: PointerTarget) {
  const pointers = new Set<number>()
  let ac: AbortController | null = null
  let moved = false
  let touch = false
  let wheelUntil = 0
  const release = (e: { pointerId: number }) => {
    if (!pointers.delete(e.pointerId)) return
    if (pointers.size === 0) {
      ac?.abort()
      ac = null
    }
  }
  return {
    active: () => pointers.size > 0 || performance.now() < wheelUntil,
    pointed: () => moved,
    touch: () => touch,
    onPointerMove: () => {
      moved = true
    },
    onPointerLeave: () => {
      moved = false
    },
    onPointerDown: (e: { pointerId: number; pointerType: string }) => {
      moved = true
      touch = e.pointerType === 'touch'
      pointers.add(e.pointerId)
      if (!ac) {
        ac = new AbortController()
        const host = target ?? window
        host.addEventListener('pointerup', release, { signal: ac.signal })
        host.addEventListener('pointercancel', release, { signal: ac.signal })
      }
    },
    onWheel: () => {
      wheelUntil = performance.now() + 300
    },
    dispose: () => {
      pointers.clear()
      ac?.abort()
      ac = null
      wheelUntil = 0
    },
  }
}
