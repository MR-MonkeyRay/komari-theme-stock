import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultPrefs, isDefaultPrefs, migratePrefs, readSiteSettings, resolvePrefs, siteDefaults, usePrefs } from './settings'
import type { PublicSettings } from './types'

function pubWith(theme_settings: Record<string, unknown> | null): PublicSettings {
  return { sitename: 'Komari', description: '', theme: 'komari-theme-stock', theme_settings }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    raw: (k: string) => data.get(k),
  }
}

afterEach(() => {
  usePrefs.setState({ overrides: {} })
  vi.unstubAllGlobals()
})

describe('readSiteSettings', () => {
  it('returns built-in defaults when /api/public is missing or theme_settings is empty/null', () => {
    const expected = {
      groupBy: 'continent',
      redUp: true,
      chartStyle: 'candle',
      defaultRange: '24h',
      refreshSeconds: 10,
    }
    expect(readSiteSettings(undefined)).toEqual(expected)
    expect(readSiteSettings(pubWith(null))).toEqual(expected)
    expect(readSiteSettings(pubWith({}))).toEqual(expected)
  })

  it('reads valid admin-managed settings including select strings ("5s") and bare numbers', () => {
    expect(
      readSiteSettings(
        pubWith({
          groupBy: '后台分组',
          redUp: false,
          chartStyle: 'line',
          defaultRange: '6h',
          refreshSeconds: '5s',
        }),
      ),
    ).toEqual({
      groupBy: 'group',
      redUp: false,
      chartStyle: 'line',
      defaultRange: '6h',
      refreshSeconds: 5,
    })

    expect(readSiteSettings(pubWith({ refreshSeconds: 30 }))).toMatchObject({ refreshSeconds: 30 })
    expect(readSiteSettings(pubWith({ refreshSeconds: '2' }))).toMatchObject({ refreshSeconds: 2 })
    expect(readSiteSettings(pubWith({ refreshSeconds: ' 1S ' }))).toMatchObject({ refreshSeconds: 1 })
  })

  it('keeps legacy stored groupBy-only configs working unchanged', () => {
    expect(readSiteSettings(pubWith({ groupBy: '大洲' }))).toEqual({
      groupBy: 'continent',
      redUp: true,
      chartStyle: 'candle',
      defaultRange: '24h',
      refreshSeconds: 10,
    })
    expect(readSiteSettings(pubWith({ groupBy: '后台分组' }))).toMatchObject({ groupBy: 'group', redUp: true })
    expect(readSiteSettings(pubWith({ groupBy: '不分组' }))).toMatchObject({ groupBy: 'none', redUp: true })
  })

  it('falls back to built-in defaults for invalid or out-of-range values', () => {
    expect(
      readSiteSettings(
        pubWith({
          groupBy: 'unknown',
          redUp: 'false',
          chartStyle: 'bar',
          defaultRange: '30d',
          refreshSeconds: '3s',
        }),
      ),
    ).toEqual({
      groupBy: 'continent',
      redUp: true,
      chartStyle: 'candle',
      defaultRange: '24h',
      refreshSeconds: 10,
    })

    expect(readSiteSettings(pubWith({ refreshSeconds: 0 }))).toMatchObject({ refreshSeconds: 10 })
    expect(readSiteSettings(pubWith({ refreshSeconds: '10ms' }))).toMatchObject({ refreshSeconds: 10 })
    expect(readSiteSettings(pubWith({ redUp: 0 }))).toMatchObject({ redUp: true })
  })
})

describe('precedence (visitor > site > built-in) and isDefaultPrefs', () => {
  const westernSite = readSiteSettings(
    pubWith({
      groupBy: '不分组',
      redUp: false,
      chartStyle: 'line',
      defaultRange: '6h',
      refreshSeconds: '5s',
    }),
  )

  it('applies site defaults over built-in defaults when visitor has no overrides', () => {
    const resolved = resolvePrefs({}, westernSite)
    expect(resolved).toEqual({
      redUp: false,
      showSparkline: true,
      refreshSeconds: 5,
      defaultRange: '6h',
      showEvents: true,
      chartStyle: 'line',
    })
    expect(isDefaultPrefs(resolved, siteDefaults(westernSite))).toBe(true)
    expect(isDefaultPrefs(resolved, defaultPrefs)).toBe(false)
  })

  it('lets a visitor explicit choice override the site default even when it equals the built-in default', () => {
    const resolved = resolvePrefs({ redUp: true, chartStyle: 'candle' }, westernSite)
    expect(resolved).toEqual({
      redUp: true,
      showSparkline: true,
      refreshSeconds: 5,
      defaultRange: '6h',
      showEvents: true,
      chartStyle: 'candle',
    })
    expect(isDefaultPrefs(resolved, siteDefaults(westernSite))).toBe(false)
  })

  it('reports non-customized once effective prefs match the site defaults again', () => {
    const resolved = resolvePrefs({ redUp: false }, westernSite)
    expect(isDefaultPrefs(resolved, siteDefaults(westernSite))).toBe(true)
  })
})

describe('migratePrefs (v1 -> v2)', () => {
  it('drops v1 keys that matched the old built-in defaults and keeps only explicit changes', () => {
    const v1 = {
      redUp: true,
      showSparkline: true,
      refreshSeconds: 5,
      defaultRange: '24h',
      showEvents: false,
      chartStyle: 'line',
    }
    expect(migratePrefs(v1, 1)).toEqual({
      refreshSeconds: 5,
      showEvents: false,
      chartStyle: 'line',
    })
  })

  it('drops every key when a v1 record only held the old built-in defaults', () => {
    expect(migratePrefs({ ...defaultPrefs }, 1)).toEqual({})
  })

  it('strips invalid values during migration', () => {
    expect(migratePrefs({ redUp: 'no', refreshSeconds: 99, defaultRange: '7d', chartStyle: 'pie' }, 1)).toEqual({
      defaultRange: '7d',
    })
  })

  it('keeps keys equal to built-in defaults once already on v2', () => {
    expect(migratePrefs({ redUp: true, chartStyle: 'candle' }, 2)).toEqual({
      redUp: true,
      chartStyle: 'candle',
    })
  })
})

describe('usePrefs persistence, migration and reset', () => {
  const KEY = 'komari-theme-stock.prefs'

  it('migrates persisted v1 storage on startup, persists only explicit updates, and clears choices on reset', async () => {
    const mem = memoryStorage({
      [KEY]: JSON.stringify({
        state: {
          redUp: true,
          showSparkline: true,
          refreshSeconds: 2,
          defaultRange: '24h',
          showEvents: true,
          chartStyle: 'line',
        },
        version: 1,
      }),
    })
    vi.stubGlobal('window', { localStorage: mem })
    vi.resetModules()
    const mod = await import('./settings')

    // Only the keys that differed from built-in v1 defaults remain; untouched keys defer to site defaults.
    expect(mod.usePrefs.getState().overrides).toEqual({ refreshSeconds: 2, chartStyle: 'line' })
    expect(JSON.parse(mem.raw(KEY)!)).toEqual({
      state: { refreshSeconds: 2, chartStyle: 'line' },
      version: 2,
    })

    // Updating one key persists only explicit visitor choices, not untouched keys.
    mod.usePrefs.getState().update({ redUp: true })
    expect(mod.usePrefs.getState().overrides).toEqual({ refreshSeconds: 2, chartStyle: 'line', redUp: true })
    expect(JSON.parse(mem.raw(KEY)!)).toEqual({
      state: { refreshSeconds: 2, chartStyle: 'line', redUp: true },
      version: 2,
    })

    // Reset clears all visitor overrides so effective settings fall back to the site defaults.
    const westernSite = mod.readSiteSettings(pubWith({ redUp: false, chartStyle: 'line', defaultRange: '6h', refreshSeconds: '5s' }))
    mod.usePrefs.getState().reset()
    expect(mod.usePrefs.getState().overrides).toEqual({})
    expect(JSON.parse(mem.raw(KEY)!)).toEqual({ state: {}, version: 2 })
    expect(mod.resolvePrefs(mod.usePrefs.getState().overrides, westernSite)).toEqual({
      redUp: false,
      showSparkline: true,
      refreshSeconds: 5,
      defaultRange: '6h',
      showEvents: true,
      chartStyle: 'line',
    })
  })

  it('ignores invalid keys in persisted v2 storage and in update()', async () => {
    const mem = memoryStorage({
      [KEY]: JSON.stringify({
        state: { redUp: 'nope', refreshSeconds: 99, defaultRange: '6h' },
        version: 2,
      }),
    })
    vi.stubGlobal('window', { localStorage: mem })
    vi.resetModules()
    const mod = await import('./settings')

    expect(mod.usePrefs.getState().overrides).toEqual({ defaultRange: '6h' })
    mod.usePrefs.getState().update({ refreshSeconds: 999 as never, chartStyle: 'line' })
    expect(mod.usePrefs.getState().overrides).toEqual({ defaultRange: '6h', chartStyle: 'line' })
  })
})
