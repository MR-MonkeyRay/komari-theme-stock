import * as RadioGroup from '@radix-ui/react-radio-group'
import clsx from 'clsx'
import { AreaSeries, CandlestickSeries, createChart, createSeriesMarkers, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type MouseEventParams, type SeriesMarker, type Time } from 'lightweight-charts'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnPoint } from '../../lib/api'
import { cssVar, usePaletteVersion } from '../../lib/appearance'
import { isCandle, movingAverage, volumeBars, type Candle, type Slot, type Volume } from '../../lib/candles'
import { signed, size } from '../../lib/format'
import { isPhone, useIsPhone } from '../../lib/media'
import type { ChartStyle } from '../../lib/settings'
import { klineBucketText } from './chartAnnounce'
import { asTs, baseChartOptions, breakAtGaps, chartPalette, chartPhoneOptions, HIDE_AREA, HIDE_LINE, isolatedMarkers, localLabel, onGrid, revealTime } from './chartBase'
import { bucketAt, releaseTime, shareRange, sharedRangeFor, shareTime, stepTime, togglePin, useChartSync, userGesture, type SharedRange } from './chartSync'
import { crosshairLabel } from './chartTime'
import { PinMark } from './pinLine'

// Omit `/s` on phone volume axes to keep the right scale width compact (the pane legend retains units).
const volFormat = (phone: boolean) => ({ type: 'custom' as const, formatter: (v: number) => (v > 0 ? size(v, !phone) : '0'), minMove: 1 })
const COUNT_FORMAT = { type: 'custom' as const, formatter: (v: number) => (v >= 10_000 ? `${(v / 1000).toFixed(0)}k` : String(Math.round(v))), minMove: 1 }

// Per-series value formatter (avoids overriding the sub-pane's formatter) clamping labels to `[0, 100]`
// for percentages and `>= 0` when `zero` is enabled.
function makeValueFormat(fmt: { current: (v: number) => string }, percent: boolean | undefined, zero: boolean | undefined, minMove: number) {
  return {
    type: 'custom' as const,
    formatter: (v: number) => ((percent && v > 100.001) || ((percent || zero) && v < -0.001) ? '' : fmt.current(v)),
    minMove,
  }
}

/** Applies a shared time window when it overlaps `[first, ...]`; ignores windows ending before `first`. */
function showRange(c: IChartApi, r: SharedRange, first: number | undefined) {
  if (first === undefined || r.to <= first) return
  try {
    c.timeScale().setVisibleRange({ from: asTs(r.from), to: asTs(r.to) })
  } catch {
    // Keep current visible range if `lightweight-charts` rejects out-of-bounds timestamps.
  }
}

/** Inferred event marker placed on its bucket (`time` in UTC seconds). */
export interface ChartMark {
  time: number
  kind: 'rise' | 'fall' | 'high-mem'
}

/** CPU chart lower sub-pane mode: throughput volume bars (`'vol'`) or TCP/UDP connection lines (`'conn'`). */
export type SubPane = 'vol' | 'conn'

export interface KLineProps {
  slots: Slot[]
  volume?: Volume[]
  /** Sub-pane mode, switcher, and connection series (`undefined` while loading, `null` on error). */
  sub?: SubPane
  onSub?: (s: SubPane) => void
  conn?: ConnPoint[] | null
  connRetrying?: boolean
  onRetryConn?: () => void
  /** Chart style: OHLC candlesticks (`'candle'`) or bucket-average area line (`'line'`). */
  look?: ChartStyle
  marks?: ChartMark[]
  /** Axis and legend value formatter. */
  format: (v: number) => string
  /** Minimum price tick step matching `format` precision (defaults to `0.1` when `percent`, else `0.01`). */
  minMove?: number
  /** Bucket width in seconds, enabling `bucketAt` matching on single-bucket series. */
  interval?: number
  /** Clamp autoscale range to `[0, 100]`. */
  percent?: boolean
  /** Pin autoscale minimum to `0`. */
  zero?: boolean
  /** Horizontal dashed reference line always included in autoscale (such as logical core count on the load chart). */
  level?: { value: number; title: string } | null
  /** Secondary line series plotted on an independent `[0, max]` hidden scale (such as swap usage over load). */
  overlay?: { points: { time: number; value: number }[]; max: number; label: string; color: string; format: (v: number) => string } | null
  ma?: boolean
  loading?: boolean
  /** True while displaying placeholder data from the node's previous range during a range switch. */
  stale?: boolean
  /** True when the metric query failed with no cached candles to display. */
  failed?: boolean
  retrying?: boolean
  onRetry?: () => void
  offline?: boolean
  label: string
  rangeKey: string
}

interface Hover {
  candle: Candle | null
  time: number
  volume?: Volume
}

export default function KLineChart({ slots, volume, sub = 'vol', onSub, conn, connRetrying, onRetryConn, look = 'candle', marks, format, minMove, interval, percent, zero, level, overlay, ma, loading, stale, failed, retrying, onRetry, offline, label, rangeKey }: KLineProps) {
  const { t, i18n } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<{
    candle: ISeriesApi<'Candlestick'>
    area: ISeriesApi<'Area'>
    ma5?: ISeriesApi<'Line'>
    ma20?: ISeriesApi<'Line'>
    vol?: ISeriesApi<'Candlestick'>
    volMa5?: ISeriesApi<'Line'>
    volMa10?: ISeriesApi<'Line'>
    tcp?: ISeriesApi<'Line'>
    udp?: ISeriesApi<'Line'>
    overlay?: ISeriesApi<'Line'>
  } | null>(null)
  const lastLine = useRef<IPriceLine | null>(null)
  const levelLines = useRef<[ISeriesApi<'Candlestick'> | ISeriesApi<'Area'>, IPriceLine][]>([])
  const levelAt = useRef<number | null>(null)
  const overlayMax = useRef(1)
  const markers = useRef<{
    candle: ISeriesMarkersPluginApi<Time>
    area: ISeriesMarkersPluginApi<Time>
    tcp?: ISeriesMarkersPluginApi<Time>
    udp?: ISeriesMarkersPluginApi<Time>
    overlay?: ISeriesMarkersPluginApi<Time>
  } | null>(null)
  const pinMarks = useRef<PinMark[]>([])
  const showPin = useRef<(t: number | null, reveal?: boolean) => void>(() => {})
  const id = useId()
  const gesture = useMemo(() => userGesture(), [])
  const palette = usePaletteVersion()
  const phone = useIsPhone()
  const priceStep = minMove ?? (percent ? 0.1 : 0.01)
  const appliedStep = useRef(priceStep)
  const appliedPhone = useRef(phone)
  const [hover, setHover] = useState<Hover | null>(null)
  const [pinned, setPinned] = useState<Hover | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [cursorData, setCursorData] = useState(rangeKey)
  if (cursorData !== rangeKey) {
    setCursorData(rangeKey)
    setCursor(null)
    setAnnouncement('')
  }
  const fmt = useRef(format)
  useEffect(() => {
    fmt.current = format
  }, [format])

  const candles = useMemo(() => slots.filter(isCandle), [slots])
  const areaPoints = useMemo(() => slots.map((x) => (isCandle(x) ? { time: asTs(x.time), value: x.avg } : { time: asTs(x.time) })), [slots])
  const connPoints = useMemo(() => {
    if (!volume) return null
    const grid = slots.map((x) => x.time)
    const build = (k: 'tcp' | 'udp') => onGrid(grid, new Map((conn ?? []).map((c) => [c.time, c[k]])))
    return { tcp: build('tcp'), udp: build('udp') }
  }, [volume, conn, slots])
  const line = look === 'line'
  const bars = useMemo(() => (volume ? volumeBars(volume, candles, line) : []), [volume, candles, line])
  const byTime = useRef(new Map<number, Candle>())
  useEffect(() => {
    byTime.current = new Map(candles.map((c) => [c.time, c]))
  }, [candles])
  const barByTime = useMemo(() => new Map(bars.map((b) => [b.time, b])), [bars])
  const connByTime = useMemo(() => new Map(conn?.map((c) => [c.time, c])), [conn])
  const lastConn = useMemo(() => conn?.findLast((c) => c.tcp !== null || c.udp !== null), [conn])
  const latest = useRef({ slots, interval, line, rangeKey })
  useEffect(() => {
    latest.current = { slots, interval, line, rangeKey }
  }, [slots, interval, line, rangeKey])
  // Tracks the vertical offset of the lower sub-pane (`VOL` / `Conn`) header as the chart resizes.
  const legend = useRef<HTMLDivElement>(null)
  const [subTop, setSubTop] = useState<number | null>(null)

  useEffect(() => {
    if (!host.current) return
    const c = createChart(host.current, baseChartOptions())
    appliedPhone.current = isPhone()
    appliedStep.current = priceStep
    const valueFormat = makeValueFormat(fmt, percent, zero, priceStep)
    const fit = (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
      const r = original()
      if (!r) return r
      let { minValue, maxValue } = r.priceRange
      if (percent) [minValue, maxValue] = [Math.max(0, minValue), Math.min(100, maxValue)]
      if (zero) minValue = 0
      if (levelAt.current !== null) maxValue = Math.max(maxValue, levelAt.current)
      return { ...r, priceRange: { minValue, maxValue } }
    }
    const candle = c.addSeries(CandlestickSeries, {
      priceFormat: valueFormat,
      // Disable built-in last-value label (which inherits transparent hollow-body fill) in favor of `lastLine`.
      lastValueVisible: false,
      priceLineVisible: false,
      autoscaleInfoProvider: percent || zero || level !== undefined ? fit : undefined,
    })
    const area = c.addSeries(AreaSeries, { priceFormat: valueFormat, lineWidth: 2, visible: false, priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 3, autoscaleInfoProvider: candle.options().autoscaleInfoProvider })
    const s: NonNullable<typeof series.current> = { candle, area }
    if (ma) {
      const line = { lineWidth: 1 as const, priceFormat: valueFormat, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }
      // Hide MA5 on phone viewports to avoid cluttering narrow candle series; retain MA20.
      s.ma5 = c.addSeries(LineSeries, { ...line, visible: !isPhone() })
      s.ma20 = c.addSeries(LineSeries, line)
    }
    if (volume) {
      // Render `VOL` throughput bars via CandlestickSeries (`0 -> total` hollow on rising buckets,
      // `total -> 0` solid on falling buckets) so bar styling matches the primary candles above.
      const vf = volFormat(isPhone())
      s.vol = c.addSeries(CandlestickSeries, { priceFormat: vf, wickVisible: false, priceLineVisible: false, lastValueVisible: false }, 1)
      const avgLine = { lineWidth: 1 as const, priceFormat: vf, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }
      s.volMa5 = c.addSeries(LineSeries, { ...avgLine, visible: !isPhone() }, 1)
      s.volMa10 = c.addSeries(LineSeries, avgLine, 1)
      const connLine = { lineWidth: 1 as const, priceFormat: COUNT_FORMAT, priceLineVisible: false, lastValueVisible: false, visible: false, autoscaleInfoProvider: (base: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const r = base()
        return r && { ...r, priceRange: { minValue: 0, maxValue: r.priceRange.maxValue } }
      } }
      s.tcp = c.addSeries(LineSeries, { ...connLine, lineWidth: 2 }, 1)
      s.udp = c.addSeries(LineSeries, connLine, 1)
      s.vol.priceScale().applyOptions({ scaleMargins: { top: 0.3, bottom: 0 } })
      c.panes()[0].setStretchFactor(0.73)
      c.panes()[1].setStretchFactor(0.27)
    }
    if (!volume) c.applyOptions({ rightPriceScale: { scaleMargins: { top: 0.14, bottom: 0.12 } } })
    if (overlay !== undefined) {
      s.overlay = c.addSeries(LineSeries, {
        priceScaleId: 'overlay',
        lineWidth: 1,
        visible: false,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: overlayMax.current } }),
      })
      c.priceScale('overlay').applyOptions({ scaleMargins: { top: 0.14, bottom: 0.12 } })
    }
    chart.current = c
    series.current = s

    markers.current = {
      candle: createSeriesMarkers(candle, []),
      area: createSeriesMarkers(area, []),
      tcp: s.tcp && createSeriesMarkers(s.tcp, [], { autoScale: false }),
      udp: s.udp && createSeriesMarkers(s.udp, [], { autoScale: false }),
      overlay: s.overlay && createSeriesMarkers(s.overlay, [], { autoScale: false }),
    }

    const pins = [new PinMark('line', true), new PinMark('label')]
    c.panes()[0].attachPrimitive(pins[0])
    candle.attachPrimitive(pins[1])
    if (volume) {
      pins.push(new PinMark('line'))
      c.panes()[1].attachPrimitive(pins[2])
    }
    pinMarks.current = pins
    showPin.current = (t, reveal = false) => {
      const { slots: ss, interval: step } = latest.current
      const k = t === null ? undefined : ss[bucketAt(ss.map((x) => x.time), t, step)]
      for (const m of pins) m.set(k ? k.time : null)
      setPinned(t === null ? null : { time: k?.time ?? t, candle: k && isCandle(k) ? k : null })
      if (reveal && k) revealTime(c, k.time)
    }

    const followTime = (t: number | null) => {
      const sr = series.current
      if (!sr) return
      const { slots: ss, interval: step, line: ln } = latest.current
      const k = t === null ? undefined : ss[bucketAt(ss.map((x) => x.time), t, step)]
      if (t === null) {
        c.clearCrosshairPosition()
        setHover(null)
      } else if (k && isCandle(k)) {
        if (ln) c.setCrosshairPosition(k.avg, asTs(k.time), sr.area)
        else c.setCrosshairPosition(k.close, asTs(k.time), sr.candle)
        setHover({ time: k.time, candle: k })
      } else {
        c.clearCrosshairPosition()
        setHover({ time: k?.time ?? t, candle: null })
      }
    }

    const onMove = (p: MouseEventParams) => {
      if (!gesture.pointed()) return followTime(useChartSync.getState().time)
      if (p.time === undefined) {
        setHover(null)
        releaseTime(id)
        return
      }
      const t = p.time as number
      setHover({ time: t, candle: byTime.current.get(t) ?? null })
      shareTime(id, t)
    }
    c.subscribeCrosshairMove(onMove)
    const onClick = (p: MouseEventParams) => {
      if (p.time === undefined) return
      togglePin(latest.current.slots.map((x) => x.time), p.time as number, latest.current.interval)
      if (gesture.touch()) {
        c.clearCrosshairPosition()
        setHover(null)
        releaseTime(id)
      }
    }
    c.subscribeClick(onClick)
    const onWindow = () => {
      const r = c.timeScale().getVisibleRange()
      if (gesture.active() && r) shareRange(id, { from: r.from as number, to: r.to as number, key: latest.current.rangeKey })
    }
    c.timeScale().subscribeVisibleTimeRangeChange(onWindow)

    const unfollow = useChartSync.subscribe((st, prev) => {
      if (st.time !== prev.time && st.timeFrom !== id) followTime(st.time)
      if (st.range !== prev.range && st.range) {
        const r = sharedRangeFor(id, latest.current.rangeKey)
        if (r) showRange(c, r, latest.current.slots[0]?.time)
      }
      if (st.pin !== prev.pin) showPin.current(st.pin, true)
    })
    return () => {
      gesture.dispose()
      unfollow()
      c.timeScale().unsubscribeVisibleTimeRangeChange(onWindow)
      c.unsubscribeClick(onClick)
      c.unsubscribeCrosshairMove(onMove)
      for (const m of Object.values(markers.current ?? {})) m?.detach()
      markers.current = null
      levelLines.current = []
      pinMarks.current = []
      showPin.current = () => {}
      c.remove()
      chart.current = null
      series.current = null
      lastLine.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    chart.current?.applyOptions({ timeScale: { tickMarkFormatter: localLabel }, localization: { timeFormatter: crosshairLabel } })
  }, [i18n.language])

  useEffect(() => {
    if (!chart.current || appliedPhone.current === phone) return
    appliedPhone.current = phone
    chart.current.applyOptions(chartPhoneOptions(phone))
  }, [phone])

  useEffect(() => {
    const s = series.current
    if (!s || appliedStep.current === priceStep) return
    appliedStep.current = priceStep
    const vf = makeValueFormat(fmt, percent, zero, priceStep)
    for (const x of [s.candle, s.area, s.ma5, s.ma20]) x?.applyOptions({ priceFormat: vf })
  }, [priceStep, percent, zero])

  useEffect(() => {
    const c = chart.current
    const s = series.current
    if (!c || !s) return
    const up = cssVar('--up')
    const down = cssVar('--down')
    c.applyOptions(chartPalette())
    // Rising candles render hollow (outline only); falling candles render solid.
    s.candle.applyOptions({ upColor: cssVar('--bg-chart'), borderUpColor: up, wickUpColor: up, downColor: down, borderDownColor: down, wickDownColor: down })
    s.area.applyOptions({ lineColor: cssVar('--chart-line'), topColor: cssVar('--chart-area-top'), bottomColor: cssVar('--chart-area-bottom') })
    s.ma5?.applyOptions({ color: cssVar('--ma5') })
    s.ma20?.applyOptions({ color: cssVar('--ma20') })
    const volDown = cssVar('--vol-down')
    s.vol?.applyOptions({ upColor: cssVar('--vol-up-fill'), borderUpColor: cssVar('--vol-up-stroke'), downColor: volDown, borderDownColor: volDown })
    s.volMa5?.applyOptions({ color: cssVar('--ma5') })
    s.volMa10?.applyOptions({ color: cssVar('--ma20') })
    s.tcp?.applyOptions({ color: cssVar('--conn-tcp') })
    s.udp?.applyOptions({ color: cssVar('--conn-udp') })
    for (const m of pinMarks.current) m.palette()
  }, [palette])

  useEffect(() => {
    showPin.current(useChartSync.getState().pin)
  }, [slots])

  useEffect(() => {
    const s = series.current
    if (!s) return
    s.candle.applyOptions({ visible: !line })
    s.area.applyOptions({ visible: line })
    s.ma5?.applyOptions({ visible: !line && !phone })
  }, [line, phone])

  useEffect(() => {
    const s = series.current
    if (!s?.vol) return
    const vol = sub === 'vol'
    // Pane 1's right axis reads `priceFormat` from its first series (`s.vol`), even when hidden.
    const vf = volFormat(phone)
    for (const x of [s.vol, s.volMa5, s.volMa10]) x?.applyOptions({ visible: vol && (x !== s.volMa5 || !phone), priceFormat: vol ? vf : COUNT_FORMAT })
    s.tcp?.applyOptions({ visible: !vol })
    s.udp?.applyOptions({ visible: !vol })
  }, [sub, phone])

  useEffect(() => {
    const s = series.current
    if (!s?.tcp || !s.udp || !connPoints) return
    s.tcp.setData(breakAtGaps(connPoints.tcp, HIDE_LINE))
    s.udp.setData(breakAtGaps(connPoints.udp, HIDE_LINE))
  }, [connPoints])

  useEffect(() => {
    const m = markers.current
    if (!m?.tcp || !m.udp || !connPoints) return
    const show = sub !== 'vol'
    m.tcp.setMarkers(show ? isolatedMarkers(connPoints.tcp, cssVar('--conn-tcp')) : [])
    m.udp.setMarkers(show ? isolatedMarkers(connPoints.udp, cssVar('--conn-udp')) : [])
  }, [connPoints, sub, palette])

  const levelValue = level?.value ?? null
  const levelTitle = level?.title ?? ''
  useEffect(() => {
    const s = series.current
    if (!s) return
    levelAt.current = levelValue
    for (const [x, l] of levelLines.current) x.removePriceLine(l)
    levelLines.current =
      levelValue === null
        ? []
        : [s.candle, s.area].map((x) => [x, x.createPriceLine({ price: levelValue, color: cssVar('--warn'), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: levelTitle })])
  }, [levelValue, levelTitle, palette])

  const overlayByTime = useMemo(() => new Map(overlay?.points.map((p) => [p.time, p.value])), [overlay])
  useEffect(() => {
    const s = series.current
    if (!s?.overlay) return
    overlayMax.current = overlay?.max || 1
    const color = overlay ? cssVar(overlay.color) : 'transparent'
    s.overlay.applyOptions({ visible: !!overlay, color })
    const pts = overlay ? onGrid(slots.map((x) => x.time), overlayByTime) : []
    s.overlay.setData(overlay ? breakAtGaps(pts, HIDE_LINE) : [])
    markers.current?.overlay?.setMarkers(overlay ? isolatedMarkers(pts, color) : [])
  }, [overlay, overlayByTime, slots, palette])

  useEffect(() => {
    const s = series.current
    if (!s) return
    const last = candles[candles.length - 1]
    if (lastLine.current) s.candle.removePriceLine(lastLine.current)
    lastLine.current = last
      ? s.candle.createPriceLine({
          price: last.close,
          color: cssVar(last.close > last.open ? '--up' : last.close < last.open ? '--down' : '--flat'),
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
        })
      : null
    s.candle.setData(slots.map((x) => (isCandle(x) ? { time: asTs(x.time), open: x.open, high: x.high, low: x.low, close: x.close } : { time: asTs(x.time) })))
    s.area.setData(breakAtGaps(areaPoints, HIDE_AREA))
    if (s.ma5 && s.ma20) {
      const conv = (arr: { time: number; value?: number }[]) => breakAtGaps(arr.map((p) => (p.value === undefined ? { time: asTs(p.time) } : { time: asTs(p.time), value: p.value })), HIDE_LINE)
      s.ma5.setData(conv(movingAverage(slots, 5)))
      s.ma20.setData(conv(movingAverage(slots, 20)))
    }
    if (s.vol && s.volMa5 && s.volMa10) {
      const flat = cssVar('--vol-flat')
      const upSolid = line ? cssVar('--vol-up-solid') : null
      s.vol.setData(
        bars.map((b) => {
          const time = asTs(b.time)
          if (b.dir === 'down') return { time, open: b.total, high: b.total, low: 0, close: 0 }
          const bar = { time, open: 0, high: b.total, low: 0, close: b.total }
          if (b.dir === 'flat') return { ...bar, color: flat, borderColor: flat }
          return upSolid ? { ...bar, color: upSolid, borderColor: upSolid } : bar
        }),
      )
      const grid = slots.map((x) => x.time)
      s.volMa5.setData(breakAtGaps(onGrid(grid, new Map(bars.map((b) => [b.time, b.ma5]))), HIDE_LINE))
      s.volMa10.setData(breakAtGaps(onGrid(grid, new Map(bars.map((b) => [b.time, b.ma10]))), HIDE_LINE))
    }
  }, [slots, candles, areaPoints, bars, palette, line])

  // Apply inferred event markers (`▲` rise, `▼` fall, `●` high-mem) alongside isolated-point dots in line mode.
  useEffect(() => {
    const m = markers.current
    if (!m) return
    const known = new Set(candles.map((c) => c.time))
    const list: SeriesMarker<Time>[] = (marks ?? [])
      .filter((e) => known.has(e.time))
      .sort((a, b) => a.time - b.time)
      .map((e) =>
        e.kind === 'rise'
          ? { time: asTs(e.time), position: 'aboveBar', shape: 'arrowUp', color: cssVar('--alert'), size: 0.7 }
          : e.kind === 'fall'
            ? { time: asTs(e.time), position: 'belowBar', shape: 'arrowDown', color: cssVar('--online'), size: 0.7 }
            : { time: asTs(e.time), position: 'aboveBar', shape: 'circle', color: cssVar('--warn'), size: 0.6 },
      )
    const dots = line ? isolatedMarkers(areaPoints, cssVar('--chart-line')) : []
    const areaList = dots.length && list.length ? [...dots, ...list].sort((a, b) => (a.time as number) - (b.time as number)) : dots.length ? dots : list
    m.candle.setMarkers(line ? [] : list)
    m.area.setMarkers(line ? areaList : [])
  }, [marks, candles, areaPoints, line, palette])

  useLayoutEffect(() => {
    if (!volume || !host.current) return
    const place = () => {
      const panes = chart.current?.panes()
      if (!panes || panes.length < 2 || !legend.current) return
      setSubTop(legend.current.offsetHeight + panes[0].getHeight() + 1)
      const h = panes[1].getHeight()
      if (h > 0) series.current?.vol?.priceScale().applyOptions({ scaleMargins: { top: Math.min(0.55, Math.max(0.2, 30 / h)), bottom: 0 }, entireTextOnly: true })
    }
    const ro = new ResizeObserver(() => requestAnimationFrame(place))
    ro.observe(host.current)
    place()
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Fit visible range only when `rangeKey` changes so background refetches preserve manual zoom.
  useEffect(() => {
    const c = chart.current
    if (!c || !slots.length) return
    // On `<= 640px` viewports, open on the latest ~48 buckets so candle bodies remain legible.
    if (window.matchMedia('(max-width: 640px)').matches && slots.length > 48) c.timeScale().setVisibleLogicalRange({ from: slots.length - 48, to: slots.length + 1 })
    else c.timeScale().fitContent()
    const shared = sharedRangeFor(id, rangeKey)
    if (shared) showRange(c, shared, slots[0]?.time)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, slots.length > 0])

  // Keyboard navigation: `←`/`→` steps across candles and announces readings; `Enter` toggles pin.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && cursor !== null && candles[cursor]) {
      e.preventDefault()
      togglePin(slots.map((x) => x.time), candles[cursor].time, interval)
      return
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    if (!candles.length || !chart.current || !series.current) return
    e.preventDefault()
    const d = e.key === 'ArrowLeft' ? -1 : 1
    let i = candles.length - 1
    if (cursor !== null) i = Math.max(0, Math.min(candles.length - 1, cursor + d))
    else if (pinned) {
      const ts = candles.map((c) => c.time)
      i = ts.indexOf(stepTime(ts, pinned.time, d) ?? (d < 0 ? ts[0] : ts[ts.length - 1]))
    }
    setCursor(i)
    const c = candles[i]
    if (line) chart.current.setCrosshairPosition(c.avg, asTs(c.time), series.current.area)
    else chart.current.setCrosshairPosition(c.close, asTs(c.time), series.current.candle)
    setHover({ time: c.time, candle: c })
    shareTime(id, c.time)
    setAnnouncement(klineBucketText(crosshairLabel(c.time as Time), c, line, format, t))
  }
  const onBlur = () => {
    setCursor(null)
    setHover(null)
    setAnnouncement('')
    chart.current?.clearCrosshairPosition()
    releaseTime(id)
  }

  // Legend priority: hovered bucket -> pinned bucket -> latest candle (gaps show `chart.noSamples`).
  const read = hover ?? pinned
  const onPin = pinned !== null && (hover === null || hover.time === pinned.time)
  const gap = read !== null && read.candle === null
  const shown = gap ? null : (read?.candle ?? candles[candles.length - 1] ?? null)
  const shownTime = read?.time ?? shown?.time
  const bar = shownTime !== undefined ? barByTime.get(shownTime) : undefined
  const cn = read ? connByTime.get(read.time) : lastConn
  const chg = shown ? shown.close - shown.open : 0
  const dir = chg > 0 ? 'up' : chg < 0 ? 'down' : 'flat'
  const ov = overlay && shownTime !== undefined ? overlayByTime.get(shownTime) : undefined
  const overlayRead = overlay && ov !== undefined && (
    <span className="lg-overlay">
      <i style={{ background: `var(${overlay.color})` }} />
      {overlay.label} <b>{overlay.format(ov)}</b>
    </span>
  )

  const showFailed = !!failed && !candles.length
  const showLoading = !!loading && !candles.length && !showFailed

  return (
    <div className={clsx('kline', offline && 'is-offline', showLoading && 'is-loading', stale && 'is-stale')}>
      <div className={clsx('kline-legend num', onPin && 'is-pinned')} aria-hidden="true" ref={legend}>
        {gap ? (
          <>
            <span className="lg-time">{crosshairLabel(read.time as Time)}</span>
            <span className="dim">{t('chart.noSamples')}</span>
          </>
        ) : shown && line ? (
          <>
            <span className="lg-time">{crosshairLabel(shown.time as Time)}</span>
            <span>
              {t('chart.avg')} <b>{format(shown.avg)}</b>
            </span>
            <span>
              {t('chart.high')} <b>{format(shown.high)}</b>
            </span>
            <span>
              {t('chart.low')} <b>{format(shown.low)}</b>
            </span>
            {overlayRead}
            {ma && (
              <span className="lg-ma">
                <i className="ma20" />
                MA20
              </span>
            )}
          </>
        ) : shown ? (
          <>
            <span className="lg-time">{crosshairLabel(shown.time as Time)}</span>
            <span className="lg-open">
              {t('chart.open')} <b className={dir}>{format(shown.open)}</b>
            </span>
            <span>
              {t('chart.high')} <b className={dir}>{format(shown.high)}</b>
            </span>
            <span>
              {t('chart.low')} <b className={dir}>{format(shown.low)}</b>
            </span>
            <span>
              {t('chart.close')} <b className={dir}>{format(shown.close)}</b>
            </span>
            {(percent || shown.open > 0) && (
              <span className="lg-chg">
                {t('chart.change')} <b className={dir}>{percent ? <>{signed(chg, 1)}<small>pp</small></> : `${((chg / shown.open) * 100).toFixed(2)}%`}</b>
              </span>
            )}
            {overlayRead}
            {ma && (
              <span className="lg-ma">
                <i className="ma5" />
                MA5 <i className="ma20" />
                MA20
              </span>
            )}
          </>
        ) : showFailed ? null : (
          <span className="dim">{loading ? t('common.loading') : t('chart.noneInRange')}</span>
        )}
      </div>
      <div
        ref={host}
        className="kline-canvas"
        tabIndex={0}
        role="img"
        aria-label={line ? t('chart.lineLabel', { label }) : t('chart.candleLabel', { label })}
        onKeyDown={onKey}
        onBlur={onBlur}
        onPointerDownCapture={gesture.onPointerDown}
        onPointerMoveCapture={gesture.onPointerMove}
        onWheel={gesture.onWheel}
        onPointerLeave={() => {
          gesture.onPointerLeave()
          releaseTime(id)
          if (gesture.touch()) {
            chart.current?.clearCrosshairPosition()
            setHover(null)
          }
        }}
      />
      {volume && subTop !== null && candles.length > 0 && (
        <div className="kline-sublegend num" style={{ top: subTop }}>
          {onSub && (
            <RadioGroup.Root className="sub-switch" value={sub} onValueChange={(v) => onSub(v as SubPane)} orientation="horizontal" loop aria-label={t('chart.sub')}>
              <RadioGroup.Item value="vol">{t('chart.subVol')}</RadioGroup.Item>
              <RadioGroup.Item value="conn">{t('chart.subConn')}</RadioGroup.Item>
            </RadioGroup.Root>
          )}
          {sub === 'conn' ? (
            <>
              <span className="sub-read" aria-hidden="true">
                {cn && (cn.tcp !== null || cn.udp !== null) ? (
                  <>
                    <span className="lg-tag">{t('panel.total')}</span>
                    <b>{Math.round((cn.tcp ?? 0) + (cn.udp ?? 0))}</b>
                    <span className="lg-tcp">
                      TCP <b>{cn.tcp === null ? '—' : Math.round(cn.tcp)}</b>
                    </span>
                    <span className="lg-udp">
                      UDP <b>{cn.udp === null ? '—' : Math.round(cn.udp)}</b>
                    </span>
                  </>
                ) : (
                  <span className="dim">{conn ? t('chart.noConn') : conn === null ? t('chart.connFailed') : t('common.loading')}</span>
                )}
              </span>
              {conn === null && onRetryConn && (
                <button type="button" className="sub-retry" onClick={onRetryConn} disabled={connRetrying}>
                  {connRetrying ? t('common.retrying') : t('common.retry')}
                </button>
              )}
            </>
          ) : (
          <span className="sub-read" aria-hidden="true">
          <span className="lg-tag">{t('panel.total')}</span>
          {bar ? (
            <>
              <b className={bar.dir}>{size(bar.total, true)}</b>
              <span className="lg-split">
                (<i className="net-up">↑</i>
                {size(bar.up, true)} <i className="net-down">↓</i>
                {size(bar.down, true)})
              </span>
              {bar.ma5 !== undefined && (
                <span className="lg-ma5">
                  MA5 <b>{size(bar.ma5, true)}</b>
                </span>
              )}
              {bar.ma10 !== undefined && (
                <span className="lg-ma10">
                  MA10 <b>{size(bar.ma10, true)}</b>
                </span>
              )}
            </>
          ) : (
            <span className="dim">{t('chart.noTraffic')}</span>
          )}
          </span>
          )}
        </div>
      )}
      {showLoading && <div className="kline-skeleton skeleton" aria-hidden="true" />}
      {showFailed && (
        <div className="chart-error" role="alert">
          <span className="dim">{t('chart.loadFailed')}</span>
          {onRetry && (
            <button type="button" className="tool-btn" onClick={onRetry} disabled={retrying}>
              {retrying ? t('common.retrying') : t('common.retry')}
            </button>
          )}
        </div>
      )}
      {offline && !showFailed && <span className="kline-watermark">{t('chart.offline')}</span>}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </div>
  )
}
