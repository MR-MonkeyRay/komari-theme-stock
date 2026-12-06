import { useCallback, type KeyboardEvent, type MouseEvent } from 'react'
import { useNavigate } from 'react-router'
import { useBoardSearch } from './board'

/**
 * Opens `/instance/:uuid` from board rows or status-bar alert buttons while preserving link-like
 * modifier behavior (`Ctrl`/`⌘`/`Shift` or middle-click opens a new tab) without showing browser
 * status-bar URL previews across every hovered row.
 */
export function useOpenNode() {
  const navigate = useNavigate()
  const boardSearch = useBoardSearch()
  const open = useCallback(
    (uuid: string, e: MouseEvent | KeyboardEvent) => {
      const search = boardSearch()
      if (newTab(e)) {
        window.open(`${import.meta.env.BASE_URL}instance/${encodeURIComponent(uuid)}${search}`, '_blank', 'noopener')
        return
      }
      // Flush any debounced search text into the current history entry first so browser Back restores it.
      if (new URLSearchParams(search).toString() !== new URLSearchParams(window.location.search).toString()) navigate({ search }, { replace: true, state: window.history.state?.usr })
      navigate({ pathname: `/instance/${uuid}`, search }, { state: { fromBoard: true } })
    },
    [navigate, boardSearch],
  )
  return open
}

const newTab = (e: MouseEvent | KeyboardEvent) => ('button' in e && e.button === 1) || e.ctrlKey || e.metaKey || e.shiftKey

/**
 * Handles `Ctrl`/`⌘`/`Shift` + `Enter` on focused buttons to open in a new tab without firing a duplicate click.
 */
export function newTabKey(e: KeyboardEvent) {
  if (e.key !== 'Enter' || !newTab(e)) return false
  e.preventDefault()
  return true
}

/** Event props for buttons that open node `uuid` (suppressing middle-button autoscroll on `mousedown`). */
export function openProps(uuid: string, open: ReturnType<typeof useOpenNode>) {
  return {
    onClick: (e: MouseEvent) => open(uuid, e),
    onAuxClick: (e: MouseEvent) => e.button === 1 && open(uuid, e),
    onMouseDown: (e: MouseEvent) => e.button === 1 && e.preventDefault(),
    onKeyDown: (e: KeyboardEvent) => newTabKey(e) && open(uuid, e),
  }
}
