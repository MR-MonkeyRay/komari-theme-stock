import { useSyncExternalStore } from 'react'

/** Breakpoint matching the single-column mobile layout in `src/styles/*.css`. */
export const PHONE_QUERY = '(max-width: 860px)'

const phone = typeof window !== 'undefined' ? window.matchMedia(PHONE_QUERY) : null

/** Synchronous snapshot of whether the viewport matches `PHONE_QUERY`. */
export function isPhone() {
  return phone?.matches ?? false
}

/** Reactive hook that re-renders when the viewport crosses `PHONE_QUERY`. */
export function useIsPhone() {
  return useSyncExternalStore(
    (cb) => {
      phone?.addEventListener('change', cb)
      return () => phone?.removeEventListener('change', cb)
    },
    isPhone,
  )
}
