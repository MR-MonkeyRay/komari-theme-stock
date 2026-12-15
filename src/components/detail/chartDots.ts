import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts'

// Type-only `lightweight-charts` import so Vitest runs isolated-point tests directly in Node.

// `lightweight-charts` 5.3 clamps circle markers to a 9px diameter (`radius = 4px`) whenever
// `shapeHeight * size <= 12`; `0.25` keeps markers at that minimum across all bar spacings.
export const DOT_MARKER_SIZE = 0.25

/**
 * Returns samples surrounded by gaps (including leading/trailing singletons next to a gap and
 * single-point series).
 */
export function isolatedPoints<T = UTCTimestamp>(points: readonly { time: T; value?: number }[]): { time: T; value: number }[] {
  const out: { time: T; value: number }[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (p.value === undefined) continue
    const prev = i > 0 && points[i - 1].value !== undefined
    const next = i + 1 < points.length && points[i + 1].value !== undefined
    if (!prev && !next) out.push({ time: p.time, value: p.value })
  }
  return out
}

/**
 * Builds `atPriceMiddle` circle markers for isolated samples whose outgoing line segment was hidden
 * by `breakAtGaps`, keeping lone readings visible without bridging adjacent gaps.
 */
export function isolatedMarkers(points: readonly { time: UTCTimestamp; value?: number }[], color: string): SeriesMarker<Time>[] {
  return isolatedPoints(points).map((p) => ({
    time: p.time,
    position: 'atPriceMiddle',
    price: p.value,
    shape: 'circle',
    color,
    size: DOT_MARKER_SIZE,
  }))
}
