import clsx from 'clsx'
import {
  createChart,
  createSeriesMarkers,
  customSeriesDefaultOptions,
  HistogramSeries,
  LineSeries,
  type CustomData,
  type CustomSeriesOptions,
  type CustomSeriesWhitespaceData,
  type IChartApi,
  type ICustomSeriesPaneRenderer,
  type ICustomSeriesPaneView,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type PaneRendererCustomData,
  type PriceToCoordinateConverter,
  type Time,
  type WhitespaceData,
} from 'lightweight-charts'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import i18next from '../../i18n'
import { cssVar, usePaletteVersion } from '../../lib/appearance'
import { isPhone, useIsPhone } from '../../lib/media'
import { lossText, type PingLineData } from '../../lib/ping'
import { pingBucketText } from './chartAnnounce'
import { asTs, baseChartOptions, breakAtGaps, chartPalette, chartPhoneOptions, HIDE_LINE, isolatedMarkers, localLabel, revealTime } from './chartBase'
import { bucketAt, releaseTime, shareRange, sharedRangeFor, shareTime, stepTime, togglePin, useChartSync, userGesture, type SharedRange } from './chartSync'
import { crosshairLabel } from './chartTime'
import { PinMark } from './pinLine'

// Custom `lightweight-charts` series drawing translucent `min–max` latency bands per contiguous run
// so reporting gaps remain unbridged.

interface BandData extends CustomData {
  lo: number
  hi: number
}

type DrawTarget = Parameters<ICustomSeriesPaneRenderer['draw']>[0]

class BandRenderer implements ICustomSeriesPaneRenderer {
  data: PaneRendererCustomData<Time, BandData> | null = null
  color = '#888'

  draw(target: DrawTarget, toY: PriceToCoordinateConverter) {
    const d = this.data
    if (!d?.visibleRange) return
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      ctx.save()
      ctx.fillStyle = this.color
      ctx.globalAlpha = 0.2
      let run: { x: number; top: number; bottom: number }[] = []
      const flush = () => {
        if (run.length > 1) {
          ctx.beginPath()
          ctx.moveTo(run[0].x, run[0].top)
          for (const p of run) ctx.lineTo(p.x, p.top)
          for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x, run[i].bottom)
          ctx.closePath()
          ctx.fill()
        } else if (run.length === 1) {
          const w = Math.max(2, d.barSpacing * hr * 0.5)
          ctx.fillRect(run[0].x - w / 2, run[0].top, w, Math.max(1, run[0].bottom - run[0].top))
        }
        run = []
      }
      const from = Math.max(0, d.visibleRange!.from - 1)
      const to = Math.min(d.bars.length, d.visibleRange!.to + 1)
      for (let i = from; i < to; i++) {
        const bar = d.bars[i]
        const v = bar.originalData
        const top = 'hi' in v ? toY(v.hi) : null
        const bottom = 'lo' in v ? toY(v.lo) : null
        if (top === null || bottom === null) {
          flush()
          continue
        }
        run.push({ x: bar.x * hr, top: top * vr, bottom: bottom * vr })
      }
      flush()
      ctx.restore()
    })
  }
}

class BandView implements ICustomSeriesPaneView<Time, BandData, CustomSeriesOptions> {
  private r = new BandRenderer()
  renderer() {
    return this.r
  }
  update(data: PaneRendererCustomData<Time, BandData>, options: CustomSeriesOptions) {
    this.r.data = data
    this.r.color = options.color
  }
  priceValueBuilder(row: BandData) {
    return [row.lo, row.hi, row.hi]
  }
  isWhitespace(row: BandData | CustomSeriesWhitespaceData<Time>): row is CustomSeriesWhitespaceData<Time> {
    return (row as BandData).hi === undefined
  }
  defaultOptions() {
    return { ...customSeriesDefaultOptions, lastValueVisible: false, priceLineVisible: false }
  }
}

const slotColor = (slot: number) => cssVar(`--ping-${slot + 1}`)

/** Places the crosshair on the first visible line with a sample at bucket `i`, or on the loss bar when all probes were lost. */
function crosshairAt(c: IChartApi, lineMap: Map<string, ISeriesApi<'Line'>>, lossBars: ISeriesApi<'Histogram'> | null, lines: PingLineData[], selected: string | null, i: number) {
  const t = lines[0]?.points[i]?.time
  if (t === undefined) return c.clearCrosshairPosition()
  const one = selected !== null ? lines.find((l) => l.id === selected) : undefined
  const shown = one ? [one] : lines
  const withValue = shown.find((l) => l.points[i]?.avg != null)
  const s = withValue && lineMap.get(withValue.id)
  if (withValue && s) return c.setCrosshairPosition(withValue.points[i].avg!, asTs(t), s)
  const worst = Math.max(0, ...shown.map((l) => l.points[i]?.loss ?? 0))
  if (worst > 0 && lossBars) return c.setCrosshairPosition(worst * 100, asTs(t), lossBars)
  c.clearCrosshairPosition()
}

/** Applies a shared time window when it overlaps `[first, ...]`; skips windows earlier than ping retention. */
function showRange(c: IChartApi, r: SharedRange, first: number | undefined) {
  if (first === undefined || r.to <= first) return
  try {
    c.timeScale().setVisibleRange({ from: asTs(r.from), to: asTs(r.to) })
  } catch {
    // Keep current visible range.
  }
}

const axisFormat = {
  type: 'custom' as const,
  formatter: (v: number) => {
    if (v <= 0) return ''
    const r = Math.round(v * 10) / 10
    return Number.isInteger(r) ? String(r) : r.toFixed(1)
  },
  minMove: 0.1,
}

export interface PingChartProps {
  lines: PingLineData[]
  /** Bucket width in seconds, used for single-bucket `bucketAt` matching. */
  interval?: number
  /** Selected `task_id` to isolate, or `null` to display all tasks. */
  selected: string | null
  loading?: boolean
  /** True while displaying placeholder data from the node's previous range. */
  stale?: boolean
  /** True when the latency history query failed with no cached lines to display. */
  failed?: boolean
  retrying?: boolean
  onRetry?: () => void
  offline?: boolean
  rangeKey: string
  legend?: ReactNode
  legendPinned?: boolean
  /** Reports hovered bucket timestamp (UTC seconds) or `null` to `PingPanel`. */
  onHover?: (time: number | null) => void
}

export default function PingChart({ lines, interval, selected, loading, stale, failed, retrying, onRetry, offline, rangeKey, legend, legendPinned, onHover }: PingChartProps) {
  const { t, i18n } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const band = useRef<ISeriesApi<'Custom', Time, BandData | WhitespaceData<Time>> | null>(null)
  const loss = useRef<ISeriesApi<'Histogram'> | null>(null)
  const series = useRef(new Map<string, ISeriesApi<'Line'>>())
  const markers = useRef(new Map<string, ISeriesMarkersPluginApi<Time>>())
  const pinMarks = useRef<PinMark[]>([])
  const showPin = useRef<(t: number | null, reveal?: boolean) => void>(() => {})
  const palette = usePaletteVersion()
  const phone = useIsPhone()
  const appliedPhone = useRef(phone)
  const [cursor, setCursor] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [cursorData, setCursorData] = useState(rangeKey)
  if (cursorData !== rangeKey) {
    setCursorData(rangeKey)
    setCursor(null)
    setAnnouncement('')
  }
  const report = useRef(onHover)
  useEffect(() => {
    report.current = onHover
  }, [onHover])
  const id = useId()
  const gesture = useMemo(() => userGesture(), [])

  const times = useMemo(() => lines[0]?.points.map((p) => p.time) ?? [], [lines])
  const latest = useRef({ lines, times, interval, selected, rangeKey })
  useEffect(() => {
    latest.current = { lines, times, interval, selected, rangeKey }
  }, [lines, times, interval, selected, rangeKey])
  const hasData = useMemo(() => lines.some((l) => l.points.some((p) => p.avg !== null || p.loss !== null)), [lines])
  const ids = lines.map((l) => l.id).join(',')

  useEffect(() => {
    if (!host.current) return
    const c = createChart(host.current, baseChartOptions())
    appliedPhone.current = isPhone()
    band.current = c.addCustomSeries(new BandView(), { lastValueVisible: false, priceLineVisible: false, priceFormat: axisFormat })
    // Render packet loss along the bottom 20% of the pane on a hidden `[0, 100]` scale.
    loss.current = c.addSeries(HistogramSeries, {
      priceScaleId: 'loss',
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: { type: 'custom', formatter: (v: number) => i18next.t('ping.lossAxis', { value: lossText(v) }), minMove: 0.1 },
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
    })
    c.priceScale('loss').applyOptions({ visible: false, scaleMargins: { top: 0.8, bottom: 0 } })
    const pins = [new PinMark('line', true), new PinMark('label')]
    c.panes()[0].attachPrimitive(pins[0])
    loss.current.attachPrimitive(pins[1])
    pinMarks.current = pins
    showPin.current = (t, reveal = false) => {
      const { times: ts, interval: step } = latest.current
      const i = t === null ? -1 : bucketAt(ts, t, step)
      for (const m of pins) m.set(i < 0 ? null : ts[i])
      if (reveal && i >= 0) revealTime(c, ts[i])
    }
    chart.current = c
    const lineMap = series.current
    const markerMap = markers.current
    const followTime = (time: number | null) => {
      const { lines: ls, times: ts, interval: step, selected: sel } = latest.current
      const i = time === null ? -1 : bucketAt(ts, time, step)
      const t = i < 0 ? time : ts[i]
      report.current?.(t)
      if (i < 0) c.clearCrosshairPosition()
      else crosshairAt(c, lineMap, loss.current, ls, sel, i)
    }

    const onMove = (p: MouseEventParams) => {
      if (!gesture.pointed()) return followTime(useChartSync.getState().time)
      const t = p.time === undefined ? null : (p.time as number)
      report.current?.(t)
      if (t === null) releaseTime(id)
      else shareTime(id, t)
    }
    c.subscribeCrosshairMove(onMove)
    const onClick = (p: MouseEventParams) => {
      if (p.time === undefined) return
      togglePin(latest.current.times, p.time as number, latest.current.interval)
      if (gesture.touch()) {
        c.clearCrosshairPosition()
        report.current?.(null)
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
        if (r) showRange(c, r, latest.current.times[0])
      }
      if (st.pin !== prev.pin) showPin.current(st.pin, true)
    })
    return () => {
      gesture.dispose()
      unfollow()
      c.timeScale().unsubscribeVisibleTimeRangeChange(onWindow)
      c.unsubscribeClick(onClick)
      c.unsubscribeCrosshairMove(onMove)
      pinMarks.current = []
      showPin.current = () => {}
      for (const m of markerMap.values()) m.detach()
      markerMap.clear()
      c.remove()
      chart.current = null
      band.current = null
      loss.current = null
      lineMap.clear()
    }
  }, [id, gesture])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    const want = new Set(ids ? ids.split(',') : [])
    for (const [id, s] of series.current) {
      if (!want.has(id)) {
        markers.current.get(id)?.detach()
        markers.current.delete(id)
        c.removeSeries(s)
        series.current.delete(id)
      }
    }
    for (const id of want) {
      if (!series.current.has(id)) {
        const s = c.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: axisFormat, crosshairMarkerRadius: 3 })
        series.current.set(id, s)
        markers.current.set(id, createSeriesMarkers(s, [], { autoScale: false }))
      }
    }
  }, [ids])

  useEffect(() => {
    chart.current?.applyOptions(chartPalette())
    loss.current?.applyOptions({ color: cssVar('--ping-loss') })
    for (const m of pinMarks.current) m.palette()
  }, [palette])

  useEffect(() => {
    showPin.current(useChartSync.getState().pin)
  }, [times])

  useEffect(() => {
    chart.current?.applyOptions({ timeScale: { tickMarkFormatter: localLabel }, localization: { timeFormatter: crosshairLabel } })
  }, [i18n.language])

  useEffect(() => {
    if (!chart.current || appliedPhone.current === phone) return
    appliedPhone.current = phone
    chart.current.applyOptions(chartPhoneOptions(phone))
  }, [phone])

  useEffect(() => {
    const c = chart.current
    if (!c || !band.current || !loss.current) return
    for (const l of lines) {
      const s = series.current.get(l.id)
      if (!s) continue
      const on = selected === null || selected === l.id
      const color = slotColor(l.slot)
      const pts = l.points.map((p) => (p.avg === null ? { time: asTs(p.time) } : { time: asTs(p.time), value: p.avg }))
      s.applyOptions({ visible: on, color, lastValueVisible: on && selected !== null })
      s.setData(breakAtGaps(pts, HIDE_LINE))
      markers.current.get(l.id)?.setMarkers(on ? isolatedMarkers(pts, color) : [])
    }
    const one = selected !== null ? lines.find((l) => l.id === selected) : undefined
    band.current.applyOptions({ visible: !!one, color: one ? slotColor(one.slot) : '#888' })
    band.current.setData(one ? one.points.map((p) => (p.min === null || p.max === null ? { time: asTs(p.time) } : { time: asTs(p.time), lo: p.min, hi: p.max })) : [])
    const shown = one ? [one] : lines
    const lossData = times.map((t, i) => {
      const worst = Math.max(...shown.map((l) => l.points[i]?.loss ?? 0))
      return worst > 0 ? { time: asTs(t), value: worst * 100 } : { time: asTs(t) }
    })
    loss.current.setData(lossData)
    const anyLoss = lossData.some((d) => 'value' in d)
    c.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: anyLoss ? 0.26 : 0.08 }, entireTextOnly: true })
  }, [lines, times, selected, palette])

  useEffect(() => {
    const c = chart.current
    if (!c || !times.length) return
    if (window.matchMedia('(max-width: 640px)').matches && times.length > 48) c.timeScale().setVisibleLogicalRange({ from: times.length - 48, to: times.length + 1 })
    else c.timeScale().fitContent()
    const shared = sharedRangeFor(id, rangeKey)
    if (shared) showRange(c, shared, times[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, times.length > 0])

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && cursor !== null && times[cursor] !== undefined) {
      e.preventDefault()
      togglePin(times, times[cursor], interval)
      return
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    if (!times.length || !chart.current) return
    e.preventDefault()
    const d = e.key === 'ArrowLeft' ? -1 : 1
    const pin = useChartSync.getState().pin
    let i = times.length - 1
    if (cursor !== null) i = Math.max(0, Math.min(times.length - 1, cursor + d))
    else if (pin !== null) {
      const at = bucketAt(times, pin, interval)
      i = at >= 0 ? Math.max(0, Math.min(times.length - 1, at + d)) : times.indexOf(stepTime(times, pin, d) ?? (d < 0 ? times[0] : times[times.length - 1]))
    }
    setCursor(i)
    report.current?.(times[i])
    shareTime(id, times[i])
    crosshairAt(chart.current, series.current, loss.current, lines, selected, i)
    setAnnouncement(pingBucketText(crosshairLabel(times[i] as Time), lines, selected, i, t))
  }
  const onBlur = () => {
    setCursor(null)
    setAnnouncement('')
    report.current?.(null)
    chart.current?.clearCrosshairPosition()
    releaseTime(id)
  }

  const one = selected !== null ? lines.find((l) => l.id === selected) : undefined
  const showFailed = !!failed && !hasData
  const showLoading = !!loading && !hasData && !showFailed

  return (
    <div className={clsx('kline ping-chart', offline && 'is-offline', stale && 'is-stale')}>
      <div className={clsx('kline-legend ping-legend num', legendPinned && 'is-pinned')} aria-hidden="true">
        {hasData ? legend : showFailed ? null : <span className="dim">{loading ? t('common.loading') : t('ping.noSamples')}</span>}
      </div>
      <div
        ref={host}
        className="kline-canvas"
        tabIndex={0}
        role="img"
        aria-label={t('ping.chartLabel', { names: one ? one.name : new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(lines.map((l) => l.name)) })}
        onKeyDown={onKey}
        onBlur={onBlur}
        onPointerDownCapture={gesture.onPointerDown}
        onPointerMoveCapture={gesture.onPointerMove}
        onWheel={gesture.onWheel}
        onPointerLeave={() => {
          gesture.onPointerLeave()
          releaseTime(id)
          if (gesture.touch()) chart.current?.clearCrosshairPosition()
          if (useChartSync.getState().time === null) report.current?.(null)
        }}
      />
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
