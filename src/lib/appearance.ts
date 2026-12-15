import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

// Shares the `appearance` localStorage key with Komari's default theme.
// Defaults to `'dark'` when unset or when storage access is blocked, matching `index.html`.
export type Appearance = 'light' | 'dark' | 'system'
const KEY = 'appearance'
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null

function readStored(): Appearance {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'dark'
  } catch {
    return 'dark'
  }
}

export function resolveTheme(a: Appearance): 'light' | 'dark' {
  return a === 'system' ? (media?.matches ? 'dark' : 'light') : a
}

// Matches `--bg-app` in `src/styles/tokens.css` and the pre-paint script in `index.html`.
export const THEME_COLORS: Record<'dark' | 'light', string> = {
  dark: '#08090c',
  light: '#eceff4',
}

function apply(a: Appearance) {
  const theme = resolveTheme(a)
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = THEME_COLORS[theme]
}

export function useAppearance() {
  const [appearance, setState] = useState<Appearance>(readStored)

  useEffect(() => {
    apply(appearance)
    if (appearance !== 'system' || !media) return
    const onChange = () => apply('system')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [appearance])

  const set = useCallback((a: Appearance) => {
    try {
      localStorage.setItem(KEY, a)
    } catch {
      // Storage unavailable; apply in memory for the current session.
    }
    // Use the View Transition API to cross-fade the entire page (including chart canvases) when the
    // resolved palette changes and motion is enabled; otherwise apply immediately.
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const same = resolveTheme(a) === document.documentElement.dataset.theme
    if (reduce || same || !document.startViewTransition) {
      apply(a)
      setState(a)
      return
    }
    // Commit state synchronously inside the transition callback without awaiting frames so the browser
    // never stalls waiting for the snapshot callback to resolve.
    document.startViewTransition(() => {
      apply(a)
      flushSync(() => setState(a))
    })
  }, [])

  return [appearance, set] as const
}

function subscribeTheme(cb: () => void) {
  const obs = new MutationObserver(cb)
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-convention'] })
  return () => obs.disconnect()
}

/** Subscribes to `data-theme` and `data-convention` changes on `<html>` so charts repaint their palettes. */
export function usePaletteVersion() {
  return useSyncExternalStore(
    subscribeTheme,
    () => `${document.documentElement.dataset.theme}|${document.documentElement.dataset.convention}`,
  )
}

export function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
