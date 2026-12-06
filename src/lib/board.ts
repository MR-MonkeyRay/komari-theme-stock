import type { TFunction } from 'i18next'
import { createParser, createSerializer, debounce, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useCallback, useMemo, useState } from 'react'
import type { NodeTraffic } from './api'
import { parseTags } from './format'
import { isHot } from './market'
import type { Row } from './model'
import { CONTINENTS } from './region'
import type { SiteSettings } from './settings'

// Persists board search, group tab, quick filter, and column sort in URL query parameters so views
// survive reloads, can be shared via link, and remain intact while the node detail drawer is open.

export type SortKey = 'name' | 'uptime' | 'cpu' | 'ram' | 'disk' | 'load' | 'net' | 'month' | 'total' | 'seen'
export type Sort = { key: SortKey; dir: 'asc' | 'desc' } | null

/** Quick filters toggled from the overview strip (`offline` or high-load `hot`). */
export type Quick = 'offline' | 'hot' | null

export interface BoardQuery {
  /** Free-text search query. */
  q: string
  /** Active group tab key; `ALL_GROUPS` (`''`) shows all groups. */
  group: string
  quick: Quick
  sort: Sort
}

/**
 * Sentinel key for the "All" tab (`''`), omitted from the URL when active.
 * Empty admin groups use `UNGROUPED`, allowing a real Komari group literally named `"all"` to have its own tab.
 */
export const ALL_GROUPS = ''

const SORT_KEYS: SortKey[] = ['name', 'uptime', 'cpu', 'ram', 'disk', 'load', 'net', 'month', 'total', 'seen']

function parseSort(raw: string | null): Sort {
  const [key, dir] = (raw ?? '').split('-')
  if (!SORT_KEYS.includes(key as SortKey) || (dir !== 'asc' && dir !== 'desc')) return null
  return { key: key as SortKey, dir }
}

/** Natural sort direction on first header click: ascending for names, descending for numeric metrics. */
export const firstDir = (key: SortKey) => (key === 'name' ? 'asc' : 'desc')

const parseAsSort = createParser<NonNullable<Sort>>({
  parse: (raw) => parseSort(raw),
  serialize: (s) => `${s.key}-${s.dir}`,
  eq: (a, b) => a.key === b.key && a.dir === b.dir,
})

/** Serialized as `?q=…&g=…&f=…&sort=key-dir`; default values are omitted from the query string. */
const boardParams = {
  q: parseAsString.withDefault(''),
  group: parseAsString.withDefault(ALL_GROUPS),
  quick: parseAsStringLiteral(['offline', 'hot'] as const),
  sort: parseAsSort,
}
const urlKeys = { group: 'g', quick: 'f' }

// Filter rows immediately on each keystroke while debouncing URL `replaceState` updates by 250 ms
// to avoid hitting browser history rate limits (such as Safari's 100-calls/30s cap) or re-routing on every IME event.
const DEBOUNCE_MS = 250

export function useBoardQuery() {
  const [state, set] = useQueryStates(boardParams, { urlKeys, history: 'replace', shallow: false })
  const { q, group, quick, sort } = state
  const query = useMemo<BoardQuery>(() => ({ q, group, quick, sort }), [q, group, quick, sort])

  const update = useCallback(
    (patch: Partial<BoardQuery>) => {
      // Debounce non-empty `q` typing; apply clears and filter/sort changes immediately along with any pending `q`.
      if (Object.keys(patch).length === 1 && patch.q) void set(patch, { limitUrlUpdates: debounce(DEBOUNCE_MS) })
      else void set((s) => ({ q: s.q, ...patch }))
    },
    [set],
  )

  /** Immediately commits any debounced search text to the URL (called on input blur or middle-click). */
  const flush = useCallback(() => {
    void set((s) => (s.q !== (new URLSearchParams(window.location.search).get('q') ?? '') ? { q: s.q } : {}))
  }, [set])

  return [query, update, flush] as const
}

const serializeBoard = createSerializer(boardParams, { urlKeys })

/**
 * Returns a serializer that merges live board state (including not-yet-flushed search text) onto
 * `window.location.search` when navigating to `/instance/:uuid` or opening a node in a new tab.
 */
export function useBoardSearch() {
  const [query] = useBoardQuery()
  return useCallback(() => serializeBoard(window.location.search, query), [query])
}

export interface Group {
  key: string
  label: string
  code?: string
  rows: Row[]
}

/** Tab key for nodes with an empty Komari `group` field; preserved verbatim for URL compatibility. */
const UNGROUPED = '未分组'

/** Groups board rows by continent, Komari `group`, or a single `'all'` bucket when ungrouped. */
export function groupRows(rows: Row[], by: SiteSettings['groupBy'], t: TFunction): Group[] {
  if (by === 'none') return [{ key: 'all', label: t('common.all'), rows }]
  const map = new Map<string, Row[]>()
  for (const r of rows) {
    const k = by === 'continent' ? r.region.continent : r.node.group?.trim() || UNGROUPED
    map.set(k, [...(map.get(k) ?? []), r])
  }
  if (by === 'continent') {
    return CONTINENTS.filter((c) => map.has(c)).map((c) => ({ key: c, label: t(`continent.${c}`), code: c === 'OT' ? undefined : c, rows: map.get(c)! }))
  }
  return [...map.entries()].map(([k, rs]) => ({ key: k, label: k === UNGROUPED ? t('board.ungrouped') : k, rows: rs }))
}

function sortValue(r: Row, key: SortKey, traffic: NodeTraffic | undefined): number | string | null {
  const st = r.online ? r.status : undefined
  switch (key) {
    case 'name':
      return r.node.name.toLowerCase()
    case 'uptime':
      return st?.uptime ?? null
    case 'cpu':
      return r.cpu
    case 'ram':
      return r.ram
    case 'disk':
      return r.disk
    case 'load':
      return st?.load ?? null
    case 'net':
      return st ? st.net_in + st.net_out : null
    case 'month':
    case 'total': {
      const t = traffic?.[key].get(r.node.uuid)
      return t ? t.up + t.down : null
    }
    case 'seen':
      return r.lastSeen
  }
}

export interface BoardView {
  /** Unfiltered groups used to render group tabs and total counts. */
  allGroups: Group[]
  /** Effective group tab key (`ALL_GROUPS` when the URL tab no longer exists or grouping is off). */
  filter: string
  /** Non-empty groups after applying group tab, quick filter, and search text. */
  groups: Group[]
  /** Flattened sorted row list when a column sort is active; `null` otherwise. */
  flat: Row[] | null
  /** Visible rows in display order, used by `↑`/`↓` navigation and drawer `[`/`]` paging. */
  order: Row[]
}

/** Computes grouped, filtered, and optionally sorted board views from raw node rows. */
export function boardView(rows: Row[], by: SiteSettings['groupBy'], query: BoardQuery, traffic: NodeTraffic | undefined, t: TFunction): BoardView {
  const allGroups = groupRows(rows, by, t)
  const filter = by !== 'none' && allGroups.some((g) => g.key === query.group) ? query.group : ALL_GROUPS
  const q = query.q.trim().toLowerCase()
  const quick = (r: Row) => (query.quick === 'offline' ? !r.online : query.quick === 'hot' ? isHot(r) : true)
  const match = (r: Row) =>
    quick(r) && (!q || [r.node.name, r.region.name, r.region.code ?? '', r.code.area, r.code.hash, r.node.group, ...parseTags(r.node.tags).map((t) => t.text)].some((s) => s?.toLowerCase().includes(q)))
  const groups = allGroups
    .filter((g) => filter === ALL_GROUPS || g.key === filter)
    .map((g) => ({ ...g, rows: g.rows.filter(match) }))
    .filter((g) => g.rows.length)

  let flat: Row[] | null = null
  const sort = query.sort
  if (sort) {
    const dir = sort.dir === 'asc' ? 1 : -1
    flat = groups
      .flatMap((g) => g.rows)
      .sort((a, b) => {
        const va = sortValue(a, sort.key, traffic)
        const vb = sortValue(b, sort.key, traffic)
        if (va === null && vb === null) return 0
        if (va === null) return 1
        if (vb === null) return -1
        return (va < vb ? -1 : va > vb ? 1 : 0) * dir
      })
  }
  return { allGroups, filter, groups, flat, order: flat ?? groups.flatMap((g) => g.rows) }
}

/**
 * Freezes row order on a sorted board while `hold` is true (mouse hover or keyboard focus on a row)
 * so live metric refreshes update values in place without shifting rows under the cursor.
 * Changing search, group, quick filter, or sort immediately resets the held order.
 */
export function useHeldOrder(view: BoardView, query: BoardQuery, hold: boolean): BoardView {
  const [held, setHeld] = useState<{ key: string; ids: string[] } | null>(null)
  const key = `${query.q}|${view.filter}|${query.quick}|${query.sort?.key}-${query.sort?.dir}`
  // Do not snapshot an empty list while loading, or newly arrived rows would bypass sorting.
  const live = hold && view.flat?.length ? view.flat : null
  if (!live) {
    if (held) setHeld(null)
  } else if (held?.key !== key) {
    setHeld({ key, ids: live.map((r) => r.node.uuid) })
  }
  return useMemo(() => {
    if (!live || held?.key !== key) return view
    const byId = new Map(live.map((r) => [r.node.uuid, r]))
    const kept = held.ids.flatMap((id) => byId.get(id) ?? [])
    const seen = new Set(held.ids)
    const flat = [...kept, ...live.filter((r) => !seen.has(r.node.uuid))]
    return { ...view, flat, order: flat }
  }, [view, live, held, key])
}
