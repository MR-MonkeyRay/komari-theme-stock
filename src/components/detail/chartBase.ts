import { ColorType, CrosshairMode, LineStyle, TickMarkType, type ChartOptions, type DeepPartial, type IChartApi, type Time, type UTCTimestamp } from 'lightweight-charts'
import { cssVar } from '../../lib/appearance'
import { monthDay } from '../../lib/format'
import { isPhone } from '../../lib/media'
import { crosshairLabel } from './chartTime'

export { DOT_MARKER_SIZE, isolatedMarkers, isolatedPoints } from './chartDots'

// Shared `lightweight-charts` configuration, gap-breaking helpers, and palette wiring for detail charts.

const two = (n: number) => String(n).padStart(2, '0')
export const asTs = (t: number) => t as UTCTimestamp

/**
 * Scrolls the visible logical range (preserving zoom width) when `time` (UTC seconds) lies outside
 * the viewport, placing `time` 1/8th of the span inward from the approached edge.
 */
export function revealTime(c: IChartApi, time: number) {
  const ts = c.timeScale()
  const i = ts.timeToIndex(asTs(time), true)
  const r = ts.getVisibleLogicalRange()
  if (i === null || !r || (i >= r.from && i <= r.to)) return
  const span = r.to - r.from
  const pad = Math.max(1, Math.round(span / 8))
  const from = i < r.from ? i - pad : i + pad - span
  ts.setVisibleLogicalRange({ from, to: from + span })
}

export function localLabel(time: Time, type?: TickMarkType) {
  const d = new Date((time as number) * 1000)
  if (type === TickMarkType.Year) return String(d.getFullYear())
  if (type === TickMarkType.Month || type === TickMarkType.DayOfMonth) return monthDay(d.getTime(), false)
  return `${two(d.getHours())}:${two(d.getMinutes())}`
}

/**
 * Prevents `lightweight-charts` from drawing connecting lines or fills across whitespace buckets by
 * setting transparent outgoing styles on the last sample preceding each gap.
 */
export function breakAtGaps<P extends { time: UTCTimestamp; value?: number }>(points: P[], hide: typeof HIDE_LINE | typeof HIDE_AREA): P[] {
  return points.map((p, i) => (p.value !== undefined && i + 1 < points.length && points[i + 1].value === undefined ? { ...p, ...hide } : p))
}
export const HIDE_LINE = { color: 'transparent' }

/** Projects sparse `values` onto `grid` (UTC seconds), emitting whitespace entries for missing buckets. */
export function onGrid(grid: number[], values: Map<number, number | null | undefined>) {
  const times = [...new Set([...grid, ...values.keys()])].sort((a, b) => a - b)
  return times.map((t) => {
    const v = values.get(t)
    return v === null || v === undefined ? { time: asTs(t) } : { time: asTs(t), value: v }
  })
}
export const HIDE_AREA = { lineColor: 'transparent', topColor: 'transparent', bottomColor: 'transparent' }

/** Viewport-dependent axis typography and right-scale width updated when crossing `PHONE_QUERY`. */
export function chartPhoneOptions(phone: boolean): DeepPartial<ChartOptions> {
  return {
    layout: { fontSize: phone ? 10 : 11 },
    rightPriceScale: { minimumWidth: phone ? 48 : 68 },
  }
}

/** Base chart options applied at creation; theme colors are layered via `chartPalette()`. */
export function baseChartOptions(): DeepPartial<ChartOptions> {
  const { layout, rightPriceScale } = chartPhoneOptions(isPhone())
  return {
    autoSize: true,
    layout: { attributionLogo: false, fontFamily: cssVar('--font-mono'), ...layout, panes: { enableResize: false } },
    crosshair: { mode: CrosshairMode.Normal },
    rightPriceScale: { ...rightPriceScale, scaleMargins: { top: 0.12, bottom: 0.08 } },
    timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 2, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: localLabel },
    localization: { timeFormatter: crosshairLabel },
    handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: false },
  }
}

/** Reads CSS custom properties for chart background, grid, axes, and crosshair on theme switches. */
export function chartPalette(): DeepPartial<ChartOptions> {
  return {
    layout: { background: { type: ColorType.Solid, color: cssVar('--bg-chart') }, textColor: cssVar('--chart-axis'), panes: { separatorColor: cssVar('--chart-grid-strong'), separatorHoverColor: cssVar('--chart-grid-strong') } },
    grid: { vertLines: { color: cssVar('--chart-grid') }, horzLines: { color: cssVar('--chart-grid') } },
    crosshair: {
      vertLine: { color: cssVar('--chart-cross'), labelBackgroundColor: cssVar('--chart-cross-bg'), style: LineStyle.Dashed, width: 1 },
      horzLine: { color: cssVar('--chart-cross'), labelBackgroundColor: cssVar('--chart-cross-bg'), style: LineStyle.Dashed, width: 1 },
    },
    rightPriceScale: { borderColor: cssVar('--chart-grid-strong') },
    timeScale: { borderColor: cssVar('--chart-grid-strong') },
  }
}
