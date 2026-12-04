import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts'

// Kept separate from chartBase.ts (no lightweight-charts runtime import) so Vitest runs it under Node.

// Smallest effective circle multiplier: lightweight-charts 5.3 clamps circle markers via
// shapeSize('circle', Math.max(size, 12)) = 9px (radius 4px) whenever shapeHeight * size <= 12;
// 0.25 keeps the dot at that minimum across the full barSpacing range (max shapeHeight 28 -> 7 <= 12).
export const DOT_MARKER_SIZE = 0.25

/**
 * Points with a value whose neighbours on both sides (if any) are gaps. A leading or trailing
 * sample next to a gap, or the lone sample of a single-point series, is also isolated.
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
 * Series markers for isolated samples so points stranded between gaps (whose outgoing segment
 * `breakAtGaps` hides) stay visible as opaque dots at their exact value without bridging the gap.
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
