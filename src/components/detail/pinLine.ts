import type { IChartApi, IPanePrimitive, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, PaneAttachedParameter, SeriesAttachedParameter, Time } from 'lightweight-charts'
import { cssVar } from '../../lib/appearance'
import { crosshairLabel } from './chartTime'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

/**
 * Custom `lightweight-charts` primitive rendering the pinned timestamp as a solid vertical accent line:
 * - `kind = 'line'` (pane primitive): vertical rule across the pane, with an optional top triangle marker.
 * - `kind = 'label'` (series primitive): accent badge on the time axis.
 */
export class PinMark implements IPanePrimitive<Time>, ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null
  private request: (() => void) | null = null
  private time: number | null = null
  private x: number | null = null
  private color = '#888'
  private text = '#fff'
  private readonly kind: 'line' | 'label'
  private readonly marker: boolean

  constructor(kind: 'line' | 'label', marker = false) {
    this.kind = kind
    this.marker = marker
    this.palette()
  }

  attached({ chart, requestUpdate }: PaneAttachedParameter<Time> | SeriesAttachedParameter<Time>) {
    this.chart = chart as IChartApi
    this.request = requestUpdate
  }

  detached() {
    this.chart = null
    this.request = null
  }

  set(time: number | null) {
    if (time === this.time) return
    this.time = time
    this.request?.()
  }

  /** Reloads `--chart-pin` and `--chart-pin-text` colors when the active theme changes. */
  palette() {
    this.color = cssVar('--chart-pin')
    this.text = cssVar('--chart-pin-text')
    this.request?.()
  }

  updateAllViews() {
    // Hide both line and axis badge when the pinned bucket scrolls outside the visible plot width.
    const ts = this.chart?.timeScale()
    const x = this.time === null || !ts ? null : ts.timeToCoordinate(this.time as Time)
    this.x = x !== null && ts && x >= 0 && x <= ts.width() ? x : null
  }

  private readonly pane: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: () => ({
      draw: (target: DrawTarget) => {
        const x = this.x
        if (x === null) return
        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
          const cx = Math.round(x * hr)
          const w = Math.max(1, Math.round(1.5 * hr))
          ctx.save()
          ctx.fillStyle = this.color
          ctx.globalAlpha = 0.85
          ctx.fillRect(cx - Math.floor(w / 2), 0, w, bitmapSize.height)
          if (this.marker) {
            const s = Math.round(4 * hr)
            ctx.globalAlpha = 1
            ctx.beginPath()
            ctx.moveTo(cx - s, 0)
            ctx.lineTo(cx + s, 0)
            ctx.lineTo(cx, Math.round(5 * vr))
            ctx.closePath()
            ctx.fill()
          }
          ctx.restore()
        })
      },
    }),
  }

  private readonly label: ISeriesPrimitiveAxisView = {
    coordinate: () => this.x ?? -1000,
    text: () => (this.time === null ? '' : crosshairLabel(this.time as Time)),
    textColor: () => this.text,
    backColor: () => this.color,
    visible: () => this.x !== null,
    tickVisible: () => false,
  }

  paneViews() {
    return this.kind === 'line' ? [this.pane] : []
  }

  timeAxisViews() {
    return this.kind === 'label' ? [this.label] : []
  }
}
