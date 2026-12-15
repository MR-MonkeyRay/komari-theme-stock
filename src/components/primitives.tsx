import * as RadioGroup from '@radix-ui/react-radio-group'
import { Slot } from '@radix-ui/react-slot'
import * as Tooltip from '@radix-ui/react-tooltip'
import clsx from 'clsx'
import { m } from 'motion/react'
import { createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { finite, levelOf, sizeParts, unitTint } from '../lib/format'
import type { MetricTrail } from '../lib/model'

// Resolve `flag-icons` SVGs as external asset URLs so only visible country flags are fetched.
const flagUrls = import.meta.glob('../../node_modules/flag-icons/flags/4x3/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>
const flagByCode = new Map(
  Object.entries(flagUrls).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4).toUpperCase(), url]),
)

export function Flag({ code, title }: { code: string | null; title?: string }) {
  const url = code ? flagByCode.get(code) : undefined
  if (!url) return <Tip content={title}><span className="flag-none" aria-label={title}>{code ?? '—'}</span></Tip>
  return <Tip content={title}><span className="flag" role="img" aria-label={title} style={{ backgroundImage: `url("${url}")` }} /></Tip>
}

/**
 * Flashes its background in `--up-soft` or `--down-soft` whenever `value` changes by at least `threshold`.
 * Re-keying restarts the CSS animation cleanly across back-to-back ticks.
 */
export function Tick({ value, threshold = 0, children, className }: { value: number | null | undefined; threshold?: number; children: ReactNode; className?: string }) {
  const prev = useRef(value)
  const [tick, setTick] = useState<{ dir: 'up' | 'down' | null; n: number }>({ dir: null, n: 0 })
  useEffect(() => {
    const p = prev.current
    prev.current = value
    if (!finite(p) || !finite(value) || p === value) return
    if (Math.abs(value - p) < threshold) return
    setTick((t) => ({ dir: value > p ? 'up' : 'down', n: t.n + 1 }))
  }, [value, threshold])
  return (
    <span key={tick.n} className={clsx('tick', tick.dir && `tick-${tick.dir}`, className)}>
      {children}
    </span>
  )
}

export function Meter({ value }: { value: number | null }) {
  return (
    <span className={clsx('meter', levelOf(value))} aria-hidden="true">
      <i style={{ transform: `scaleX(${finite(value) ? Math.max(0.01, value / 100) : 0})` }} />
    </span>
  )
}

/**
 * Renders paired upload/download figures (`↑1.62M/s ↓2.41M/s`).
 * `byUnit` colors each value by byte unit (`B`/`K`/`M`/`G`/`T`/`P`); `byMagnitude` scales OKLCH lightness within the unit.
 */
export function Pair({ up, down, rate = false, tickUp, tickDown, byUnit = false, byMagnitude = false }: { up: number | null | undefined; down: number | null | undefined; rate?: boolean; tickUp?: boolean; tickDown?: boolean; byUnit?: boolean; byMagnitude?: boolean }) {
  if (!finite(up) && !finite(down)) return <span className="pair dash">—</span>
  const one = (v: number | null | undefined, arrow: string, cls: string, flash?: boolean) => {
    const p = sizeParts(v, rate, true)
    const tint = byUnit ? unitTint(p, byMagnitude) : {}
    const body = p ? (
      <>
        <i className="arrow">{arrow}</i>
        {p[0]}
        <small>{p[1]}</small>
      </>
    ) : (
      <>
        <i className="arrow">{arrow}</i>—
      </>
    )
    return (
      <b className={clsx('pair-line', cls, tint.className)} style={tint.style}>
        {flash && finite(v) ? (
          <Tick value={v} threshold={Math.max(v * 0.1, 8 * 1024)}>
            {body}
          </Tick>
        ) : (
          body
        )}
      </b>
    )
  }
  return (
    <span className={clsx('pair num', byUnit && 'by-unit')}>
      {one(up, '↑', 'pair-up', tickUp)}
      {one(down, '↓', 'pair-down', tickDown)}
    </span>
  )
}

const SPARK_W = 100
const SPARK_H = 24

/**
 * 1-hour sparkline with shaded area, dashed mean reference, and endpoint dot (`stopped` renders a
 * hollow dot for offline nodes; `minSpan` prevents amplifying flat-metric noise).
 */
export function Sparkline({ trail, minSpan = 6, stopped = false, state = 'ready' }: { trail: MetricTrail; minSpan?: number; stopped?: boolean; state?: 'loading' | 'ready' | 'error' }) {
  const { t } = useTranslation()
  const gid = 'spk' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const { points, avg, dir } = trail
  if (points.length < 2 || avg === null) {
    if (state === 'loading') return <span className="spark spark-empty" aria-hidden="true" />
    return <Tip content={t(state === 'error' ? 'chart.loadFailed' : 'spark.empty')}><span className="spark spark-empty" /></Tip>
  }
  const vs = points.map((p) => p.v)
  const lo = Math.min(...vs, avg)
  const hi = Math.max(...vs, avg)
  const span = Math.max(minSpan, hi - lo) * 1.25
  const min = Math.max(0, Math.min((lo + hi) / 2 - span / 2, 100 - span))
  const [t0, t1] = trail.window
  const x = (t: number) => Math.max(0, Math.min(1, (t - t0) / Math.max(1, t1 - t0))) * (SPARK_W - 5)
  const y = (v: number) => 2 + (1 - (v - min) / span) * (SPARK_H - 4)
  const first = points[0]
  const last = points[points.length - 1]
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(2)} ${y(p.v).toFixed(2)}`).join('')
  const ya = y(avg).toFixed(2)
  return (
    <span className={clsx('spark', `spark-${dir ?? 'flat'}`, hi - lo < 1.5 && 'is-steady', stopped && 'is-stopped')} aria-hidden="true">
      <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={SPARK_H}>
            <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="spark-axis" d={`M0 ${SPARK_H - 0.5}H${SPARK_W}`} />
        <path className="spark-area" fill={`url(#${gid})`} d={`${line}L${x(last.t).toFixed(2)} ${SPARK_H}L${x(first.t).toFixed(2)} ${SPARK_H}Z`} />
        <path className="spark-avg" d={`M${x(first.t).toFixed(2)} ${ya}H${x(last.t).toFixed(2)}`} />
        <path className="spark-line" d={line} />
      </svg>
      <i className="spark-dot" style={{ left: `${(x(last.t) / SPARK_W) * 100}%`, top: `${(y(last.v) / SPARK_H) * 100}%` }} />
    </span>
  )
}

/** Single-select segmented control backed by Radix `RadioGroup` with a shared-layout sliding pill. */
export function Segmented<T extends string>({ value, options, onChange, label, labelledBy, format, className }: { value: T; options: readonly T[]; onChange: (v: T) => void; label?: string; labelledBy?: string; format?: (v: T) => ReactNode; className?: string }) {
  const pill = useId()
  return (
    <RadioGroup.Root className={clsx('seg', className)} value={value} onValueChange={(v) => onChange(v as T)} orientation="horizontal" loop aria-label={label} aria-labelledby={labelledBy}>
      {options.map((o) => (
        <RadioGroup.Item key={o} value={o}>
          {value === o && <m.span layoutId={pill} className="seg-pill" transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }} />}
          <span className="seg-label num">{format ? format(o) : o}</span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}

type TipProps = { content: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; delay?: number }

const TipInfo = createContext<{ has: boolean; text: string | null; open: boolean; setOpen: (open: boolean) => void }>({ has: false, text: null, open: false, setOpen: () => {} })

/**
 * Controlled Radix `Tooltip` wrapper (`Tooltip.Provider` is mounted in `main.tsx`).
 * Keeps the tree structure stable when `content` is empty without opening or triggering skip-delay timers.
 * When composing around a Radix trigger that manages its own `data-state` (such as `RadioGroup.Item` or
 * `Popover.Trigger`), place that trigger outside `<TipTrigger>` with `asChild`; otherwise use `<Tip>`.
 */
export function TipRoot({ content, side = 'top', delay, children }: TipProps & { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const has = !!content
  if (!has && open) setOpen(false)
  return (
    <Tooltip.Root open={open && has} onOpenChange={setOpen} delayDuration={delay}>
      <TipInfo.Provider value={{ has, text: typeof content === 'string' ? content : null, open, setOpen }}>{children}</TipInfo.Provider>
      <Tooltip.Portal>
        <Tooltip.Content className="tip" side={side} sideOffset={6} collisionPadding={8}>
          {content}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** Strips redundant `aria-describedby` when tooltip text duplicates the trigger's `aria-label`. */
function Undescribed({ drop, ...props }: ComponentProps<typeof Slot> & { drop: boolean }) {
  if (drop) delete props['aria-describedby']
  return <Slot {...props} />
}

/**
 * Tooltip trigger handling keyboard-only focus (`:focus-visible`), nested tooltip event isolation,
 * deduplicated `aria-describedby`, and optional touch/pen tap-to-toggle (`tap`).
 */
export function TipTrigger({ tap = false, onFocus, onPointerMove, onPointerDown, onClick, asChild, children, ...props }: ComponentProps<typeof Tooltip.Trigger> & { tap?: boolean }) {
  const { has, text, open, setOpen } = useContext(TipInfo)
  const tapFrom = useRef<boolean | null>(null)
  const target = asChild && isValidElement<{ 'aria-label'?: string }>(children) ? children : <button type="button">{children}</button>
  const repeats = text !== null && (props['aria-label'] ?? target.props['aria-label']) === text
  return (
    <Tooltip.Trigger
      {...props}
      asChild
      onPointerMove={(e) => {
        onPointerMove?.(e)
        if (!has) e.preventDefault()
        else if (e.pointerType === 'mouse') e.stopPropagation()
      }}
      onFocus={(e) => {
        onFocus?.(e)
        if (!has || !e.currentTarget.matches(':focus-visible')) e.preventDefault()
      }}
      onPointerDown={(e) => {
        onPointerDown?.(e)
        tapFrom.current = tap && e.pointerType !== 'mouse' ? open : null
      }}
      onClick={(e) => {
        onClick?.(e)
        const was = tapFrom.current
        tapFrom.current = null
        if (was === null || !has) return
        e.preventDefault()
        setOpen(!was)
      }}
    >
      <Undescribed drop={repeats}>{target}</Undescribed>
    </Tooltip.Trigger>
  )
}

/** Shorthand wrapping a single child element as its own tooltip trigger. */
export function Tip({ children, tap, ...props }: TipProps & { children: ReactElement; tap?: boolean }) {
  return (
    <TipRoot {...props}>
      <TipTrigger asChild tap={tap}>
        {children}
      </TipTrigger>
    </TipRoot>
  )
}
