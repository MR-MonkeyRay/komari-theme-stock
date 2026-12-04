import { create } from 'zustand'

/** The day opened under the availability strip, for one node; Esc closes it before the drawer. */
export const useOpenDay = create<{ uuid: string | null; day: number | null }>(() => ({ uuid: null, day: null }))

/** Moves focus to `day`'s bar inside `root`, falling back to the strip's current tab stop. */
export function focusDayBar(root: ParentNode | null | undefined, day: number) {
  const bar = root?.querySelector<HTMLElement>(`.ubar[data-day="${day}"]`) ?? root?.querySelector<HTMLElement>('.ubar[tabindex="0"]')
  bar?.focus({ preventScroll: true })
}

/**
 * Closes the opened day; false when none was open. Focus inside the day box moves back to that
 * day's bar (or the strip's tab stop if the bar is gone), instead of falling to the page.
 */
export function closeUptimeDay() {
  const { day } = useOpenDay.getState()
  if (day === null) return false
  const from = typeof document !== 'undefined' ? document.activeElement : null
  const strip = from?.closest('.uptime-day')?.closest('.uptime-strip') ?? null
  useOpenDay.setState({ day: null })
  if (strip) focusDayBar(strip, day)
  return true
}
