import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import type { NodeTraffic } from './api'
import type { Row } from './model'
import type { NodeInfo, NodeStatus } from './types'

const hookState = vi.hoisted(() => ({
  active: false,
  initialized: false,
  value: null as unknown,
  dirty: false,
}))

// Mock only useState/useMemo while driving useHeldOrder outside React so nuqs keeps real React exports.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T,>(init: T | (() => T)) => {
      if (!hookState.active) return actual.useState(init)
      if (!hookState.initialized) {
        hookState.value = typeof init === 'function' ? (init as () => T)() : init
        hookState.initialized = true
      }
      const set = (next: T | ((prev: T) => T)) => {
        hookState.value = typeof next === 'function' ? (next as (prev: T) => T)(hookState.value as T) : next
        hookState.dirty = true
      }
      return [hookState.value as T, set] as const
    },
    useMemo: <T,>(factory: () => T, deps: readonly unknown[]) => {
      if (!hookState.active) return actual.useMemo(factory, deps)
      return factory()
    },
  }
})

// board.ts pulls in format.ts and market.ts, which import ../i18n.
vi.mock('../i18n', () => ({
  default: { t: (key: string) => key },
  currentLanguage: () => 'en',
}))

vi.mock('virtual:geo/countries', () => ({
  default: { HK: 'AS', JP: 'AS', DE: 'EU', US: 'NA', AU: 'OC' },
}))

import { ALL_GROUPS, boardView, firstDir, groupRows, useHeldOrder, type BoardQuery, type BoardView, type SortKey } from './board'
import { HOT } from './thresholds'

const t = ((key: string) => key) as unknown as TFunction

function makeNode(overrides: Partial<NodeInfo> = {}): NodeInfo {
  return {
    uuid: 'aaaa-1111',
    name: 'Node A',
    cpu_name: 'Intel Xeon',
    virtualization: 'kvm',
    arch: 'amd64',
    cpu_cores: 2,
    os: 'Debian 12',
    region: '🇭🇰',
    public_remark: '',
    mem_total: 4 * 1024 ** 3,
    swap_total: 0,
    disk_total: 40 * 1024 ** 3,
    weight: 0,
    price: 0,
    billing_cycle: 30,
    auto_renewal: false,
    currency: '$',
    expired_at: '',
    group: '',
    tags: '',
    hidden: false,
    traffic_limit: 0,
    traffic_limit_type: '',
    ...overrides,
  }
}

function makeStatus(overrides: Partial<NodeStatus> = {}): NodeStatus {
  return {
    client: 'aaaa-1111',
    time: '2026-06-15T12:00:00Z',
    cpu: 25,
    gpu: 0,
    ram: 1 * 1024 ** 3,
    ram_total: 4 * 1024 ** 3,
    swap: 0,
    swap_total: 0,
    load: 0.5,
    load5: 0.4,
    load15: 0.3,
    temp: 0,
    disk: 10 * 1024 ** 3,
    disk_total: 40 * 1024 ** 3,
    net_in: 1000,
    net_out: 2000,
    net_total_up: 0,
    net_total_down: 0,
    process: 50,
    connections: 10,
    connections_udp: 2,
    online: true,
    uptime: 3600,
    ...overrides,
  }
}

function makeRow(overrides: {
  uuid?: string
  name?: string
  group?: string
  tags?: string
  hidden?: boolean
  online?: boolean
  continent?: Row['region']['continent']
  regionCode?: string | null
  regionName?: string
  cpu?: number | null
  ram?: number | null
  disk?: number | null
  lastSeen?: number | null
  status?: Partial<NodeStatus> | null
} = {}): Row {
  const uuid = overrides.uuid ?? 'aaaa-1111'
  const online = overrides.online ?? true
  const continent = overrides.continent ?? 'AS'
  const code = overrides.regionCode === undefined ? 'HK' : overrides.regionCode
  const status = overrides.status === null ? undefined : makeStatus({ client: uuid, online, ...overrides.status })
  return {
    node: makeNode({
      uuid,
      name: overrides.name ?? 'Node A',
      group: overrides.group ?? '',
      tags: overrides.tags ?? '',
      hidden: overrides.hidden ?? false,
    }),
    status,
    online,
    region: {
      code,
      continent,
      name: overrides.regionName ?? 'Hong Kong',
    },
    code: {
      area: `${continent === 'OT' ? '--' : continent}·${code ?? '--'}`,
      hash: uuid.replace(/-/g, '').slice(0, 4).toUpperCase(),
    },
    cpu: overrides.cpu !== undefined ? overrides.cpu : online ? 25 : null,
    ram: overrides.ram !== undefined ? overrides.ram : online ? 30 : null,
    disk: overrides.disk !== undefined ? overrides.disk : online ? 40 : null,
    lastSeen: overrides.lastSeen !== undefined ? overrides.lastSeen : Date.parse('2026-06-15T12:00:00Z'),
  }
}

function query(overrides: Partial<BoardQuery> = {}): BoardQuery {
  return { q: '', group: ALL_GROUPS, quick: null, sort: null, ...overrides }
}

function makeTraffic(month: Record<string, [number, number]>, total: Record<string, [number, number]> = {}): NodeTraffic {
  return {
    month: new Map(Object.entries(month).map(([k, [up, down]]) => [k, { up, down, since: null }])),
    total: new Map(Object.entries(total).map(([k, [up, down]]) => [k, { up, down, since: null }])),
  }
}

function createHeldOrderRunner() {
  const heldOrder = useHeldOrder
  let initialized = false
  let value: unknown = null
  return (view: BoardView, q: BoardQuery, hold: boolean): BoardView => {
    hookState.active = true
    hookState.initialized = initialized
    hookState.value = value
    try {
      let result: BoardView
      let rerenders = 0
      do {
        hookState.dirty = false
        result = heldOrder(view, q, hold)
        rerenders++
      } while (hookState.dirty && rerenders < 5)
      initialized = hookState.initialized
      value = hookState.value
      return result
    } finally {
      hookState.active = false
    }
  }
}

describe('firstDir', () => {
  it('sorts names ascending first and numeric columns descending first', () => {
    expect(firstDir('name')).toBe('asc')
    const numeric: SortKey[] = ['uptime', 'cpu', 'ram', 'disk', 'load', 'net', 'month', 'total', 'seen']
    for (const key of numeric) {
      expect(firstDir(key)).toBe('desc')
    }
  })
})

describe('groupRows', () => {
  it('returns one all-group bucket when grouping is disabled, even for empty input', () => {
    const a = makeRow({ uuid: 'a' })
    expect(groupRows([a], 'none', t)).toEqual([{ key: 'all', label: 'common.all', rows: [a] }])
    expect(groupRows([], 'none', t)).toEqual([{ key: 'all', label: 'common.all', rows: [] }])
  })

  it('orders continent groups in board order, drops empty ones and omits code on OT', () => {
    const us = makeRow({ uuid: 'us', continent: 'NA', regionCode: 'US', regionName: 'US' })
    const ot = makeRow({ uuid: 'ot', continent: 'OT', regionCode: null, regionName: 'Custom' })
    const hk = makeRow({ uuid: 'hk', continent: 'AS', regionCode: 'HK', regionName: 'Hong Kong' })
    const de = makeRow({ uuid: 'de', continent: 'EU', regionCode: 'DE', regionName: 'Germany' })

    const groups = groupRows([us, ot, hk, de], 'continent', t)
    expect(groups).toEqual([
      { key: 'AS', label: 'continent.AS', code: 'AS', rows: [hk] },
      { key: 'EU', label: 'continent.EU', code: 'EU', rows: [de] },
      { key: 'NA', label: 'continent.NA', code: 'NA', rows: [us] },
      { key: 'OT', label: 'continent.OT', code: undefined, rows: [ot] },
    ])
    expect(groupRows([], 'continent', t)).toEqual([])
  })

  it('groups by trimmed admin group in first-seen order and labels missing groups as ungrouped', () => {
    const a = makeRow({ uuid: 'a', group: '  Core  ' })
    const b = makeRow({ uuid: 'b', group: '' })
    const c = makeRow({ uuid: 'c', group: 'Core' })
    const d = makeRow({ uuid: 'd', group: '   ' })
    const e = makeRow({ uuid: 'e', group: 'all' })

    const groups = groupRows([a, b, c, d, e], 'group', t)
    expect(groups).toEqual([
      { key: 'Core', label: 'Core', rows: [a, c] },
      { key: '未分组', label: 'board.ungrouped', rows: [b, d] },
      { key: 'all', label: 'all', rows: [e] },
    ])
  })
})

describe('boardView', () => {
  it('handles empty row lists cleanly', () => {
    const view = boardView([], 'continent', query(), undefined, t)
    expect(view).toEqual({
      allGroups: [],
      filter: ALL_GROUPS,
      groups: [],
      flat: null,
      order: [],
    })

    const noneView = boardView([], 'none', query(), undefined, t)
    expect(noneView.allGroups).toHaveLength(1)
    expect(noneView.groups).toEqual([])
    expect(noneView.order).toEqual([])
  })

  it('applies group tab filters, supports a literal "all" group, and falls back for missing tabs or none mode', () => {
    const prod = makeRow({ uuid: 'p1', name: 'Prod-1', group: 'Prod' })
    const litAll = makeRow({ uuid: 'a1', name: 'All-1', group: 'all' })

    const onlyAll = boardView([prod, litAll], 'group', query({ group: 'all' }), undefined, t)
    expect(onlyAll.filter).toBe('all')
    expect(onlyAll.order.map((r) => r.node.uuid)).toEqual(['a1'])
    expect(onlyAll.allGroups).toHaveLength(2)

    const missing = boardView([prod, litAll], 'group', query({ group: 'deleted-tab' }), undefined, t)
    expect(missing.filter).toBe(ALL_GROUPS)
    expect(missing.order.map((r) => r.node.uuid)).toEqual(['p1', 'a1'])

    const noneMode = boardView([prod, litAll], 'none', query({ group: 'all' }), undefined, t)
    expect(noneMode.filter).toBe(ALL_GROUPS)
    expect(noneMode.order.map((r) => r.node.uuid)).toEqual(['p1', 'a1'])
  })

  it('filters by quick mode (offline and hot) while keeping hidden nodes passed into the board', () => {
    const normal = makeRow({ uuid: 'n1', cpu: 20, ram: 30, disk: 95 })
    const hotCpu = makeRow({ uuid: 'h1', cpu: HOT.cpu, ram: 10, hidden: true })
    const hotRam = makeRow({ uuid: 'h2', cpu: 10, ram: HOT.ram })
    const offline = makeRow({ uuid: 'o1', online: false, cpu: 99, ram: 99 })

    const hotView = boardView([normal, hotCpu, hotRam, offline], 'group', query({ quick: 'hot' }), undefined, t)
    expect(hotView.order.map((r) => r.node.uuid)).toEqual(['h1', 'h2'])

    const offView = boardView([normal, hotCpu, hotRam, offline], 'group', query({ quick: 'offline' }), undefined, t)
    expect(offView.order.map((r) => r.node.uuid)).toEqual(['o1'])
  })

  it('searches across name, region name/code, ticker area/hash, group and parsed tag text without matching tag colors', () => {
    const row = makeRow({
      uuid: 'dead-beef-0001',
      name: 'Tokyo-Edge',
      group: 'Edge',
      tags: 'CN2 GIA<crimson>;BGP<blue>',
      continent: 'AS',
      regionCode: 'JP',
      regionName: 'Japan',
    })
    const other = makeRow({ uuid: '1111-2222', name: 'Frankfurt', group: 'Core', continent: 'EU', regionCode: 'DE', regionName: 'Germany' })
    const rows = [row, other]

    for (const q of ['  tokyo ', 'JAPAN', 'jp', 'as·jp', 'dead', 'edge', 'cn2 gia', 'bgp']) {
      const view = boardView(rows, 'continent', query({ q }), undefined, t)
      expect(view.order.map((r) => r.node.uuid), `query ${q}`).toEqual(['dead-beef-0001'])
    }

    // Tag color suffixes are stripped by parseTags and must not match search.
    expect(boardView(rows, 'continent', query({ q: 'crimson' }), undefined, t).order).toEqual([])
    expect(boardView(rows, 'continent', query({ q: 'no-such-node' }), undefined, t).groups).toEqual([])
  })

  it('sorts by every key with nulls always last and preserves order on ties', () => {
    const t1 = Date.parse('2026-06-15T10:00:00Z')
    const t2 = Date.parse('2026-06-15T11:00:00Z')
    const t3 = Date.parse('2026-06-15T12:00:00Z')

    const a = makeRow({
      uuid: 'a',
      name: 'beta',
      cpu: 50,
      ram: 40,
      disk: 70,
      lastSeen: t2,
      status: { uptime: 100, load: 1.5, net_in: 100, net_out: 200 },
    })
    const b = makeRow({
      uuid: 'b',
      name: 'Alpha',
      cpu: 50,
      ram: 80,
      disk: 20,
      lastSeen: t3,
      status: { uptime: 500, load: 0.2, net_in: 0, net_out: 0 },
    })
    const c = makeRow({
      uuid: 'c',
      name: 'Gamma',
      online: false,
      cpu: null,
      ram: null,
      disk: null,
      lastSeen: t1,
      status: { uptime: 9999, load: 9.9, net_in: 9999, net_out: 9999 },
    })
    const d = makeRow({
      uuid: 'd',
      name: 'Delta',
      online: false,
      cpu: null,
      ram: null,
      disk: null,
      lastSeen: null,
      status: null,
    })

    const rows = [a, b, c, d]
    const traffic = makeTraffic(
      { a: [100, 100], b: [50, 50], c: [500, 100] },
      { a: [1000, 500], c: [300, 100] },
    )

    // Case-insensitive name sort.
    expect(boardView(rows, 'group', query({ sort: { key: 'name', dir: 'asc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['b', 'a', 'd', 'c'])

    // Tie on CPU (a and b both 50) preserves input order; offline nodes stay last in both asc and desc.
    expect(boardView(rows, 'group', query({ sort: { key: 'cpu', dir: 'desc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['a', 'b', 'c', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'cpu', dir: 'asc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['a', 'b', 'c', 'd'])

    // Live-only status columns ignore stale status values on offline nodes; zero sorts ahead of null.
    expect(boardView(rows, 'group', query({ sort: { key: 'uptime', dir: 'desc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['b', 'a', 'c', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'load', dir: 'asc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['b', 'a', 'c', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'net', dir: 'asc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['b', 'a', 'c', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'ram', dir: 'desc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['b', 'a', 'c', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'disk', dir: 'desc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['a', 'b', 'c', 'd'])

    // Traffic and lastSeen apply to offline nodes too, with missing entries sorted last.
    expect(boardView(rows, 'group', query({ sort: { key: 'month', dir: 'desc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['c', 'a', 'b', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'total', dir: 'asc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['c', 'a', 'b', 'd'])
    expect(boardView(rows, 'group', query({ sort: { key: 'seen', dir: 'asc' } }), traffic, t).order.map((r) => r.node.uuid)).toEqual(['c', 'a', 'b', 'd'])

    // Without traffic data, month/total treat every node as null and keep group order.
    const noTraffic = boardView(rows, 'group', query({ sort: { key: 'month', dir: 'desc' } }), undefined, t)
    expect(noTraffic.flat?.map((r) => r.node.uuid)).toEqual(['a', 'b', 'c', 'd'])
    expect(noTraffic.order).toEqual(noTraffic.flat)
  })
})

describe('useHeldOrder', () => {
  it('freezes the sorted order while held, updates row data, drops removed rows and appends new ones', () => {
    const run = createHeldOrderRunner()
    const q = query({ sort: { key: 'cpu', dir: 'desc' } })

    const a1 = makeRow({ uuid: 'a', cpu: 80 })
    const b1 = makeRow({ uuid: 'b', cpu: 40 })
    const view1 = boardView([a1, b1], 'group', q, undefined, t)
    expect(run(view1, q, true).order.map((r) => r.node.uuid)).toEqual(['a', 'b'])

    // On refresh, b overtakes a, yet the held board keeps [a, b] with fresh metrics.
    const a2 = makeRow({ uuid: 'a', cpu: 20 })
    const b2 = makeRow({ uuid: 'b', cpu: 90 })
    const view2 = boardView([a2, b2], 'group', q, undefined, t)
    expect(view2.order.map((r) => r.node.uuid)).toEqual(['b', 'a'])
    const held2 = run(view2, q, true)
    expect(held2.order.map((r) => r.node.uuid)).toEqual(['a', 'b'])
    expect(held2.order[0].cpu).toBe(20)
    expect(held2.order[1].cpu).toBe(90)

    // When a disappears and c arrives with the highest CPU, a drops out and c joins at the end.
    const c3 = makeRow({ uuid: 'c', cpu: 95 })
    const view3 = boardView([b2, c3], 'group', q, undefined, t)
    expect(view3.order.map((r) => r.node.uuid)).toEqual(['c', 'b'])
    expect(run(view3, q, true).order.map((r) => r.node.uuid)).toEqual(['b', 'c'])

    // Releasing hold immediately restores the live sorted order.
    expect(run(view3, q, false).order.map((r) => r.node.uuid)).toEqual(['c', 'b'])
  })

  it('applies a changed sort or filter immediately even while held', () => {
    const run = createHeldOrderRunner()
    const desc = query({ sort: { key: 'cpu', dir: 'desc' } })
    const asc = query({ sort: { key: 'cpu', dir: 'asc' } })

    const a = makeRow({ uuid: 'a', cpu: 80 })
    const b = makeRow({ uuid: 'b', cpu: 20 })
    expect(run(boardView([a, b], 'group', desc, undefined, t), desc, true).order.map((r) => r.node.uuid)).toEqual(['a', 'b'])
    expect(run(boardView([a, b], 'group', asc, undefined, t), asc, true).order.map((r) => r.node.uuid)).toEqual(['b', 'a'])
  })

  it('does not lock an empty or unsorted view before rows arrive', () => {
    const run = createHeldOrderRunner()
    const q = query({ sort: { key: 'cpu', dir: 'desc' } })

    // Empty initial list while hold is already on must not prevent the first populated list from sorting.
    const emptyView = boardView([], 'group', q, undefined, t)
    expect(run(emptyView, q, true).order).toEqual([])

    const low = makeRow({ uuid: 'low', cpu: 10 })
    const high = makeRow({ uuid: 'high', cpu: 90 })
    const populated = boardView([low, high], 'group', q, undefined, t)
    expect(run(populated, q, true).order.map((r) => r.node.uuid)).toEqual(['high', 'low'])

    // Unsorted views pass through untouched.
    const unsortedQ = query()
    const unsorted = boardView([low, high], 'group', unsortedQ, undefined, t)
    expect(run(unsorted, unsortedQ, true)).toBe(unsorted)
  })
})
