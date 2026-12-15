import { create } from 'zustand'

/** Expanded calendar day under the availability strip; `Esc` closes it before dismissing the drawer. */
export const useOpenDay = create<{ uuid: string | null; day: number | null }>(() => ({ uuid: null, day: null }))

/** Restores focus to `day`'s bar inside `root`, falling back to the strip's active roving tab stop. */
export function focusDayBar(root: ParentNode | null | undefined, day: number) {
  const bar = root?.querySelector<HTMLElement>(`.ubar[data-day="${day}"]`) ?? root?.querySelector<HTMLElement>('.ubar[tabindex="0"]')
  bar?.focus({ preventScroll: true })
}

/**
 * Closes any expanded availability day, returning `true` when closed and restoring keyboard focus
 * to the corresponding day bar when focus was inside `.uptime-day`.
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
