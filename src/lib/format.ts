import { filesize } from 'filesize'
import type { CSSProperties } from 'react'
import i18n, { currentLanguage } from '../i18n'
import { LEVEL } from './thresholds'

export const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

const SYMBOLS = { B: 'B', KB: 'K', MB: 'M', GB: 'G', TB: 'T', PB: 'P' }

/**
 * Formats non-negative byte counts in base-1024 units (`B`/`K`/`M`/`G`/`T`/`P`) as `[number, unit]`.
 * When `fixed` is true (default for rates), values `< 100` keep 2 decimals (`>= 100` keep 1) so live digits hold width.
 */
export function sizeParts(bytes: number | null | undefined, rate = false, fixed = rate): [string, string] | null {
  if (!finite(bytes) || bytes < 0) return null
  const [v, unit] = filesize(bytes, { base: 2, standard: 'jedec', round: 2, symbols: SYMBOLS, output: 'array' }) as [number, string]
  const text = v >= 100 ? v.toFixed(1) : fixed ? v.toFixed(2) : String(v)
  return [bytes > 0 && v === 0 ? '<1' : text, unit + (rate ? '/s' : '')]
}

/** Log-scale position of a formatted value within `[1, 1024)` mapped to `[0, 1]`. */
function unitPos(text: string) {
  const v = Number.parseFloat(text)
  if (!(v > 1)) return 0
  return Math.min(1, Math.log(v) / Math.log(1024))
}

/**
 * Returns CSS class and `--u-pos` variable for unit-based coloring (`.unit-*` in `base.css`).
 * `byMagnitude` scales OKLCH lightness within the unit for static traffic sums (omitted on `B` and live rates).
 */
export function unitTint(p: [string, string] | null, byMagnitude = false): { className?: string; style?: CSSProperties } {
  if (!p) return {}
  const unit = `unit-${p[1][0].toLowerCase()}`
  if (!byMagnitude || p[1][0] === 'B') return { className: unit }
  return { className: `${unit} by-mag`, style: { '--u-pos': unitPos(p[0]).toFixed(3) } as CSSProperties }
}

export function size(bytes: number | null | undefined, rate = false) {
  const p = sizeParts(bytes, rate)
  return p ? p.join('') : '—'
}

export function pct(x: number | null | undefined, digits = 1) {
  return finite(x) ? `${x.toFixed(digits)}%` : '—'
}

export function ratio(used: number | undefined, total: number | undefined) {
  return finite(used) && finite(total) && total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : null
}

export function signed(x: number, digits = 1) {
  const v = x.toFixed(digits)
  // Print values that round to zero (such as `-0.03` at 1 decimal) without a sign.
  if (Number(v) === 0) return (0).toFixed(digits)
  return x > 0 ? `+${v}` : v
}

/** Formats uptime seconds into localized compact spans (such as `18d 4h` or `4h 12m`). */
export function duration(seconds: number | null | undefined) {
  if (!finite(seconds) || seconds <= 0) return '—'
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (seconds >= 86400) return i18n.t('format.dayHour', { d: Math.floor(seconds / 86400), h })
  if (seconds >= 3600) return i18n.t('format.hourMinute', { h: Math.floor(seconds / 3600), m })
  return i18n.t('format.minute', { m: Math.max(1, m) })
}

/** Formats elapsed time since `ms` relative to `now`; `short` omits the suffix in narrow columns where supported. */
export function ago(ms: number | null, now: number, short = false) {
  if (ms === null) return '—'
  const t = Math.max(0, Math.floor((now - ms) / 1000))
  const label =
    t < 60
      ? i18n.t('format.ageSeconds', { n: t })
      : t < 3600
        ? i18n.t('format.ageMinutes', { n: Math.floor(t / 60) })
        : t < 86400
          ? i18n.t('format.ageHours', { n: Math.floor(t / 3600) })
          : i18n.t('format.ageDays', { n: Math.floor(t / 86400) })
  return i18n.t(short ? 'format.agoShort' : 'format.ago', { t: label })
}

const two = (n: number) => String(n).padStart(2, '0')

export function clock(ms: number, seconds = true) {
  const d = new Date(ms)
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? ':' + two(d.getSeconds()) : ''}`
}

const dayFormats = new Map<string, Intl.DateTimeFormat>()

/** Formats month and day in the active locale's order (`pad` controls two-digit zero padding). */
export function monthDay(ms: number, pad = true) {
  const key = `${currentLanguage()}|${pad}`
  let f = dayFormats.get(key)
  if (!f) dayFormats.set(key, (f = new Intl.DateTimeFormat(currentLanguage(), pad ? { month: '2-digit', day: '2-digit' } : { month: 'numeric', day: 'numeric' })))
  return f.format(ms)
}

const weekdayFormats = new Map<string, Intl.DateTimeFormat>()

/** Formats localized short weekday names (such as `Tue` or `Di.`). */
export function weekday(ms: number) {
  const lang = currentLanguage()
  let f = weekdayFormats.get(lang)
  if (!f) weekdayFormats.set(lang, (f = new Intl.DateTimeFormat(lang, { weekday: 'short' })))
  return f.format(ms)
}

/** Formats localized month/day followed by `HH:MM`. */
export function monthDayTime(ms: number) {
  return `${monthDay(ms)} ${clock(ms, false)}`
}

export function sameDay(a: number, b: number) {
  return new Date(a).toDateString() === new Date(b).toDateString()
}

export function dateText(ms: number) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export function utcOffset(ms = Date.now()) {
  const off = -new Date(ms).getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return `UTC${sign}${two(Math.floor(Math.abs(off) / 60))}${off % 60 ? ':' + two(Math.abs(off) % 60) : ''}`
}

export function parseTime(s: string | undefined | null) {
  if (!s) return null
  const v = Date.parse(s)
  return Number.isFinite(v) && v > Date.UTC(2000, 0, 1) ? v : null
}

/**
 * Strips vendor boilerplate (`(R)`, `(TM)`, `@ 2.60GHz`, `48-Core`, `Processor`, standalone `CPU`)
 * from CPU model strings while preserving virtual CPU identifiers such as `QEMU Virtual CPU`.
 */
export function cpuModel(name: string) {
  const short = name
    .replace(/\((?:R|TM)\)|[®™]/gi, '')
    .replace(/\s*@.*$/, '')
    .replace(/\b\d+-Core\b/gi, '')
    .replace(/(?<!Virtual\s)\bCPU\b/g, '')
    .replace(/\bProcessor\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return short || name
}

/** Parses semicolon-delimited Komari tags (`VPS;Internal<plum>`) into deduplicated `{ text, color }` entries. */
export function parseTags(tags: string | undefined) {
  if (!tags) return []
  const seen = new Set<string>()
  const out: { text: string; color?: string }[] = []
  for (const raw of tags.split(';')) {
    const m = raw.trim().match(/^(.*?)(?:<([a-z]+)>)?$/i)
    const text = m?.[1]?.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push({ text, color: m?.[2]?.toLowerCase() })
  }
  return out
}

/** Maps a percentage to `'is-warn'` (`>= 70%`) or `'is-danger'` (`>= 85%`). */
export function levelOf(p: number | null) {
  if (!finite(p)) return ''
  return p >= LEVEL.danger ? 'is-danger' : p >= LEVEL.warn ? 'is-warn' : ''
}
