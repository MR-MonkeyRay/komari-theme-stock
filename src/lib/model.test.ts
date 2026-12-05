import { describe, expect, it, vi } from 'vitest'
import type { SparkSet } from './api'
import type { NodeInfo, NodeStatus } from './types'

const hookState = vi.hoisted(() => ({
  active: false,
  initialized: false,
  value: null as unknown,
  dirty: false,
}))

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
  }
})

vi.mock('virtual:geo/countries', () => ({
  default: { DE: 'EU', HK: 'AS', US: 'NA' },
}))

vi.mock('../i18n', () => ({
  default: { t: (key: string) => key },
  currentLanguage: () => 'en',
}))

import { buildRows, connState, dirOf, metricTrail, useHeld } from './model'

const HOUR = 3_600_000
const MIN = 60_000
const END = Date.parse('2026-06-15T12:00:00Z')

function makeNode(overrides: Partial<NodeInfo> = {}): NodeInfo {
  return {
    uuid: '7c74-abcd-1234',
    name: 'FRA-01',
    cpu_name: 'AMD EPYC',
    virtualization: 'kvm',
    arch: 'amd64',
    cpu_cores: 4,
    os: 'Debian 12',
    region: '🇩🇪',
    public_remark: '',
    mem_total: 8000,
    swap_total: 0,
    disk_total: 100_000,
    weight: 0,
    price: 0,
    billing_cycle: 30,
    auto_renewal: false,
    currency: '$',
    expired_at: '',
    group: 'Core',
    tags: '',
    hidden: false,
    traffic_limit: 0,
    traffic_limit_type: '',
    ...overrides,
  }
}

function makeStatus(overrides: Partial<NodeStatus> = {}): NodeStatus {
  return {
    client: '7c74-abcd-1234',
    time: '2026-06-15T11:59:00Z',
    cpu: 32.5,
    gpu: 0,
    ram: 2000,
    ram_total: 8000,
    swap: 0,
    swap_total: 0,
    load: 0.8,
    load5: 0.7,
    load15: 0.6,
    temp: 0,
    disk: 25_000,
    disk_total: 100_000,
    net_in: 100,
    net_out: 200,
    net_total_up: 0,
    net_total_down: 0,
    process: 60,
    connections: 12,
    connections_udp: 1,
    online: true,
    uptime: 7200,
    ...overrides,
  }
}

function createHeldRunner<T>() {
  const held = useHeld
  let initialized = false
  let value: unknown = null
  return (live: T, hold: boolean, key?: unknown): T => {
    hookState.active = true
    hookState.initialized = initialized
    hookState.value = value
    try {
      let result: T
      let rerenders = 0
      do {
        hookState.dirty = false
        result = held(live, hold, key)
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

describe('buildRows', () => {
  it('returns an empty list when nodes are missing or empty', () => {
    expect(buildRows(undefined, undefined, 'en')).toEqual([])
    expect(buildRows([], {}, 'en')).toEqual([])
  })

  it('builds online rows with region codes, ticker hashes and capacity fallbacks', () => {
    const node = makeNode({ uuid: '7c74-ef01-9999', mem_total: 4000, disk_total: 50_000, hidden: true })
    const status = makeStatus({
      client: node.uuid,
      cpu: 0,
      ram: 1000,
      ram_total: 0,
      disk: 75_000,
      disk_total: 0,
      time: '2026-06-15T11:59:00Z',
    })

    const [row] = buildRows([node], { [node.uuid]: status }, 'en')
    expect(row.online).toBe(true)
    expect(row.node.hidden).toBe(true)
    expect(row.code).toEqual({ area: 'EU·DE', hash: '7C74' })
    expect(row.region).toEqual({ code: 'DE', continent: 'EU', name: 'Germany' })
    expect(row.cpu).toBe(0)
    // Falls back to node.mem_total / node.disk_total and clamps ratios to 100%.
    expect(row.ram).toBe(25)
    expect(row.disk).toBe(100)
    expect(row.lastSeen).toBe(Date.parse('2026-06-15T11:59:00Z'))
  })

  it('nulls live metrics on offline or unreported nodes while retaining lastSeen and handling unknown regions', () => {
    const offlineNode = makeNode({ uuid: 'a-b-c-d-1', region: 'ZZ', mem_total: 0, disk_total: 0 })
    const neverSeen = makeNode({ uuid: '9988-7766', region: '' })
    const badCpu = makeNode({ uuid: '5544-3322', region: 'Custom', mem_total: 0, disk_total: 0 })

    const rows = buildRows(
      [offlineNode, neverSeen, badCpu],
      {
        [offlineNode.uuid]: makeStatus({ client: offlineNode.uuid, online: false, cpu: 90, time: '2026-06-14T08:00:00Z' }),
        [badCpu.uuid]: makeStatus({ client: badCpu.uuid, online: true, cpu: Number.NaN, ram: 10, ram_total: 0, disk: 10, disk_total: 0, time: '0001-01-01T00:00:00Z' }),
      },
      'en',
    )

    expect(rows[0]).toMatchObject({
      online: false,
      code: { area: '--·ZZ', hash: 'ABCD' },
      cpu: null,
      ram: null,
      disk: null,
      lastSeen: Date.parse('2026-06-14T08:00:00Z'),
    })
    expect(rows[1]).toMatchObject({
      online: false,
      status: undefined,
      code: { area: '--·--', hash: '9988' },
      cpu: null,
      ram: null,
      disk: null,
      lastSeen: null,
    })
    expect(rows[2]).toMatchObject({
      online: true,
      code: { area: '--·--', hash: '5544' },
      cpu: null,
      ram: null,
      disk: null,
      lastSeen: null,
    })
  })
})

describe('dirOf', () => {
  it('classifies deltas across the threshold boundary and rejects non-finite values', () => {
    expect(dirOf(null)).toBeNull()
    expect(dirOf(undefined)).toBeNull()
    expect(dirOf(Number.NaN)).toBeNull()
    expect(dirOf(Number.POSITIVE_INFINITY)).toBeNull()

    expect(dirOf(0.5)).toBe('up')
    expect(dirOf(0.49)).toBe('flat')
    expect(dirOf(0)).toBe('flat')
    expect(dirOf(-0.49)).toBe('flat')
    expect(dirOf(-0.5)).toBe('down')

    expect(dirOf(0.9, 1)).toBe('flat')
    expect(dirOf(1, 1)).toBe('up')
    expect(dirOf(-1, 1)).toBe('down')
  })
})

describe('metricTrail', () => {
  it('returns an empty trail when sparklines are missing, capacity is zero or fewer than two samples remain', () => {
    const [row] = buildRows([makeNode({ mem_total: 0 })], { '7c74-abcd-1234': makeStatus({ ram_total: 0 }) }, 'en')

    expect(metricTrail(row, undefined, 'cpu', END)).toEqual({
      points: [],
      window: [END - HOUR, END],
      avg: null,
      delta: null,
      dir: null,
    })

    const set: SparkSet = {
      cpu: [
        { t: END - HOUR - 2 * MIN, v: 10 }, // older than the 1-minute grace margin
        { t: END - 10 * MIN, v: 20 },
      ],
      mem: [
        { t: END - 20 * MIN, v: 100 },
        { t: END - 10 * MIN, v: 200 },
      ],
      disk: [],
    }
    expect(metricTrail(row, set, 'cpu', END).points).toEqual([])
    expect(metricTrail(row, set, 'ram', END).points).toEqual([])
  })

  it('appends the live point when newer than stored samples, keeps avg over stored samples and respects per-metric noise floors', () => {
    const node = makeNode({ mem_total: 1000, disk_total: 1000 })
    const status = makeStatus({
      client: node.uuid,
      time: new Date(END - MIN).toISOString(),
      cpu: 20.6,
      ram: 507,
      ram_total: 1000,
      disk: 509,
      disk_total: 1000,
    })
    const [row] = buildRows([node], { [node.uuid]: status }, 'en')

    const set: SparkSet = {
      cpu: [
        { t: END - HOUR - 60_000, v: 20 }, // exactly on the 1-minute grace edge: included
        { t: END - 40 * MIN, v: 20 },
        { t: END - 20 * MIN, v: 20 },
        { t: END - 10 * MIN, v: 20 },
      ],
      mem: [
        { t: END - 40 * MIN, v: 500 },
        { t: END - 30 * MIN, v: 500 },
        { t: END - 20 * MIN, v: 500 },
        { t: END - 10 * MIN, v: 500 },
      ],
      disk: [
        { t: END - 40 * MIN, v: 500 },
        { t: END - 30 * MIN, v: 500 },
        { t: END - 20 * MIN, v: 500 },
        { t: END - 10 * MIN, v: 1200 }, // clamps to 100%
      ],
    }

    const cpuTrail = metricTrail(row, set, 'cpu', END)
    expect(cpuTrail.points).toHaveLength(5)
    expect(cpuTrail.points[4]).toEqual({ t: END - MIN, v: 20.6 })
    expect(cpuTrail.avg).toBe(20)
    expect(cpuTrail.delta).toBeCloseTo(0.6, 5)
    expect(cpuTrail.dir).toBe('up') // CPU noise floor is 0.5

    const ramTrail = metricTrail(row, set, 'ram', END)
    expect(ramTrail.avg).toBe(50)
    expect(ramTrail.delta).toBeCloseTo(0.7, 5)
    expect(ramTrail.dir).toBe('flat') // RAM noise floor is 0.8

    const diskTrail = metricTrail(row, set, 'disk', END)
    expect(diskTrail.points[3].v).toBe(100)
    expect(diskTrail.avg).toBe(62.5)
    expect(diskTrail.delta).toBeCloseTo(50.9 - 62.5, 5)
    expect(diskTrail.dir).toBe('down') // Disk noise floor is 1.0
  })

  it('withholds delta when fewer than four stored samples exist or the node is offline, and skips appending an older live timestamp', () => {
    const node = makeNode()
    const [onlineRow] = buildRows([node], { [node.uuid]: makeStatus({ time: new Date(END - 15 * MIN).toISOString(), cpu: 50 }) }, 'en')
    const [offlineRow] = buildRows([node], { [node.uuid]: makeStatus({ online: false, time: new Date(END - MIN).toISOString(), cpu: 50 }) }, 'en')

    const shortSet: SparkSet = {
      cpu: [
        { t: END - 30 * MIN, v: 10 },
        { t: END - 20 * MIN, v: 20 },
        { t: END - 10 * MIN, v: 30 },
      ],
      mem: [],
      disk: [],
    }
    const shortTrail = metricTrail(onlineRow, shortSet, 'cpu', END)
    expect(shortTrail.points).toHaveLength(3) // lastSeen is older than last stored sample
    expect(shortTrail.avg).toBe(20)
    expect(shortTrail.delta).toBeNull()
    expect(shortTrail.dir).toBeNull()

    const fullSet: SparkSet = {
      cpu: [...shortSet.cpu, { t: END - 5 * MIN, v: 40 }],
      mem: [],
      disk: [],
    }
    const offTrail = metricTrail(offlineRow, fullSet, 'cpu', END)
    expect(offTrail.points).toHaveLength(4)
    expect(offTrail.avg).toBe(25)
    expect(offTrail.delta).toBeNull()
    expect(offTrail.dir).toBeNull()
  })
})

describe('connState', () => {
  it('transitions between connecting, live, stale and down across refresh thresholds', () => {
    expect(connState({ isSuccess: false, isError: false, dataUpdatedAt: 0 }, 2, END)).toBe('connecting')
    expect(connState({ isSuccess: true, isError: true, dataUpdatedAt: END }, 2, END)).toBe('down')
    expect(connState({ isSuccess: false, isError: true, dataUpdatedAt: 0 }, 2, END)).toBe('down')

    // Minimum staleness floor is 6 s even for short refresh periods.
    expect(connState({ isSuccess: true, isError: false, dataUpdatedAt: END - 6000 }, 1, END)).toBe('live')
    expect(connState({ isSuccess: true, isError: false, dataUpdatedAt: END - 6001 }, 1, END)).toBe('stale')

    // Longer refresh periods scale to 3x refreshSeconds.
    expect(connState({ isSuccess: true, isError: false, dataUpdatedAt: END - 15_000 }, 5, END)).toBe('live')
    expect(connState({ isSuccess: true, isError: false, dataUpdatedAt: END - 15_001 }, 5, END)).toBe('stale')
  })
})

describe('useHeld', () => {
  it('holds the captured value while enabled, refreshes when key changes and releases when disabled', () => {
    const run = createHeldRunner<number>()
    expect(run(10, false, 'a')).toBe(10)
    expect(run(20, true, 'a')).toBe(20)
    expect(run(30, true, 'a')).toBe(20)
    expect(run(40, true, 'b')).toBe(40)
    expect(run(50, true, 'b')).toBe(40)
    // NaN keys compare equal under Object.is so the held value stays frozen.
    expect(run(60, true, Number.NaN)).toBe(60)
    expect(run(70, true, Number.NaN)).toBe(60)
    expect(run(80, false, Number.NaN)).toBe(80)
  })
})
