import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { PublicSettings } from './types'

export type Range = '1h' | '6h' | '24h' | '3d' | '7d'
export const RANGES: Range[] = ['1h', '6h', '24h', '3d', '7d']
export const REFRESH_OPTIONS = [1, 2, 5, 10, 30] as const

export type ChartStyle = 'candle' | 'line'

// ---- Visitor preferences: chosen on the page, kept in this browser only.

export interface Prefs {
  /** true: red means rising (East Asian style); false: green means rising (Western style). */
  redUp: boolean
  showSparkline: boolean
  refreshSeconds: number
  defaultRange: Range
  showEvents: boolean
  /** Detail charts as candles or as a line of bucket averages. */
  chartStyle: ChartStyle
}

export const defaultPrefs: Prefs = {
  redUp: true,
  showSparkline: true,
  refreshSeconds: 10,
  defaultRange: '24h',
  showEvents: true,
  chartStyle: 'candle',
}

// ---- Site settings: the managed `configuration` in komari-theme.json, saved by the admin and
// returned under `theme_settings` in /api/public.

export type SiteDefaultPrefs = Pick<Prefs, 'redUp' | 'chartStyle' | 'defaultRange' | 'refreshSeconds'>

export interface SiteSettings extends SiteDefaultPrefs {
  groupBy: 'continent' | 'group' | 'none'
}

const groupOptions: Record<string, SiteSettings['groupBy']> = {
  大洲: 'continent',
  后台分组: 'group',
  不分组: 'none',
}

/** Parses refresh interval values from Komari's select ("10s") as well as bare numbers ("10", 10). */
function parseRefreshSeconds(v: unknown): number | undefined {
  if (typeof v === 'number') return REFRESH_OPTIONS.includes(v as never) ? v : undefined
  if (typeof v !== 'string') return undefined
  const m = v.trim().match(/^(\d+)s?$/i)
  if (!m) return undefined
  const n = Number(m[1])
  return REFRESH_OPTIONS.includes(n as never) ? n : undefined
}

export function readSiteSettings(pub: PublicSettings | undefined): SiteSettings {
  const raw = (pub?.theme_settings ?? {}) as Record<string, unknown>
  return {
    groupBy: groupOptions[String(raw.groupBy)] ?? 'continent',
    redUp: typeof raw.redUp === 'boolean' ? raw.redUp : defaultPrefs.redUp,
    chartStyle: raw.chartStyle === 'candle' || raw.chartStyle === 'line' ? raw.chartStyle : defaultPrefs.chartStyle,
    defaultRange: typeof raw.defaultRange === 'string' && RANGES.includes(raw.defaultRange as Range) ? (raw.defaultRange as Range) : defaultPrefs.defaultRange,
    refreshSeconds: parseRefreshSeconds(raw.refreshSeconds) ?? defaultPrefs.refreshSeconds,
  }
}

export type ThemeSettings = SiteSettings & Prefs

/** Effective defaults for a site: built-in defaults overridden by what the admin configured. */
export function siteDefaults(site: SiteSettings): Prefs {
  return {
    ...defaultPrefs,
    redUp: site.redUp,
    chartStyle: site.chartStyle,
    defaultRange: site.defaultRange,
    refreshSeconds: site.refreshSeconds,
  }
}

/** Resolves effective visitor preferences: visitor's explicit choice > site default > built-in default. */
export function resolvePrefs(overrides: Partial<Prefs>, site: SiteSettings): Prefs {
  return { ...siteDefaults(site), ...overrides }
}

/** Keeps only valid stored values, so a hand-edited or outdated entry falls back to defaults. */
function sanitize(raw: unknown): Partial<Prefs> {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Partial<Prefs> = {}
  for (const key of ['redUp', 'showSparkline', 'showEvents'] as const) if (typeof s[key] === 'boolean') out[key] = s[key]
  if (REFRESH_OPTIONS.includes(s.refreshSeconds as never)) out.refreshSeconds = s.refreshSeconds as number
  if (RANGES.includes(s.defaultRange as never)) out.defaultRange = s.defaultRange as Range
  if (s.chartStyle === 'candle' || s.chartStyle === 'line') out.chartStyle = s.chartStyle
  return out
}

/**
 * Migrates stored v1 preferences (which persisted every key, including untouched built-in defaults)
 * to v2 (explicit overrides only), keeping only keys that differed from the old built-in defaults
 * so site defaults apply to everything the visitor did not change.
 */
export function migratePrefs(stored: unknown, version: number): Partial<Prefs> {
  const clean = sanitize(stored)
  if (version >= 2) return clean
  const out: Partial<Prefs> = {}
  for (const k of Object.keys(clean) as (keyof Prefs)[]) {
    if (clean[k] !== defaultPrefs[k]) (out as Record<keyof Prefs, Prefs[keyof Prefs]>)[k] = clean[k]!
  }
  return out
}

interface PrefsStore {
  overrides: Partial<Prefs>
  update: (p: Partial<Prefs>) => void
  reset: () => void
}

export const usePrefs = create<PrefsStore>()(
  persist(
    (set) => ({
      overrides: {},
      update: (p) => set((s) => ({ overrides: { ...s.overrides, ...sanitize(p) } })),
      reset: () => set({ overrides: {} }),
    }),
    {
      name: 'komari-theme-stock.prefs',
      version: 2,
      partialize: ({ overrides }) => overrides,
      migrate: migratePrefs,
      merge: (stored, current) => ({ ...current, overrides: sanitize(stored) }),
    },
  ),
)

export function isDefaultPrefs(p: Prefs, base: Prefs = defaultPrefs) {
  return (Object.keys(defaultPrefs) as (keyof Prefs)[]).every((k) => p[k] === base[k])
}
