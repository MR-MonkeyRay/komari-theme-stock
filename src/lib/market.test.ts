import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row } from './model'
import type { NodeInfo, NodeStatus } from './types'

const t = vi.hoisted(() =>
  vi.fn((key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key)),
)

// market.ts pulls in ../i18n, which starts i18next's browser detector and touches document.
vi.mock('../i18n', () => ({
  default: { t },
  currentLanguage: () => 'en',
}))

import { bulletins, daysLeft, expiryNote, isHot, summarize } from './market'
import { ALERT, HOT } from './thresholds'

function withTimezone<T>(tz: string, fn: () => T): T {
  vi.stubEnv('TZ', tz)
  try {
    return fn()
  } finally {
    vi.unstubAllEnvs()
  }
}

function makeNode(overrides: Partial<NodeInfo> = {}): NodeInfo {
  return {
    uuid: 'node-1',
    name: 'HKG-01',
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
    client: 'node-1',
    time: '2026-06-15T12:00:00Z',
    cpu: 20,
    gpu: 0,
    ram: 1024,
    ram_total: 4096,
    swap: 0,
    swap_total: 0,
    load: 0.4,
    load5: 0.3,
    load15: 0.2,
    temp: 0,
    disk: 1000,
    disk_total: 4000,
    net_in: 500,
    net_out: 300,
    net_total_up: 0,
    net_total_down: 0,
    process: 40,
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
  online?: boolean
  cpu?: number | null
  ram?: number | null
  disk?: number | null
  hidden?: boolean
  expired_at?: string
  auto_renewal?: boolean
  mem_total?: number
  status?: Partial<NodeStatus> | null
} = {}): Row {
  const uuid = overrides.uuid ?? 'node-1'
  const online = overrides.online ?? true
  return {
    node: makeNode({
      uuid,
      name: overrides.name ?? 'HKG-01',
      hidden: overrides.hidden ?? false,
      expired_at: overrides.expired_at ?? '',
      auto_renewal: overrides.auto_renewal ?? false,
      mem_total: overrides.mem_total ?? 4096,
    }),
    status: overrides.status === null ? undefined : makeStatus({ client: uuid, online, ...overrides.status }),
    online,
    region: { code: 'HK', continent: 'AS', name: 'Hong Kong' },
    code: { area: 'AS·HK', hash: 'NODE' },
    cpu: overrides.cpu !== undefined ? overrides.cpu : online ? 20 : null,
    ram: overrides.ram !== undefined ? overrides.ram : online ? 25 : null,
    disk: overrides.disk !== undefined ? overrides.disk : online ? 25 : null,
    lastSeen: Date.parse('2026-06-15T12:00:00Z'),
  }
}

beforeEach(() => {
  t.mockClear()
})

describe('isHot', () => {
  it('flags online nodes at or above HOT cpu or ram thresholds and ignores disk or offline nodes', () => {
    expect(isHot(makeRow({ cpu: HOT.cpu - 0.1, ram: HOT.ram - 0.1, disk: 99 }))).toBe(false)
    expect(isHot(makeRow({ cpu: HOT.cpu, ram: 10 }))).toBe(true)
    expect(isHot(makeRow({ cpu: 10, ram: HOT.ram }))).toBe(true)
    expect(isHot(makeRow({ cpu: null, ram: null }))).toBe(false)
    expect(isHot(makeRow({ online: false, cpu: 99, ram: 99 }))).toBe(false)
  })
})

describe('summarize', () => {
  it('returns null hot and memRatio when there are no live rows with metrics', () => {
    expect(summarize([], null)).toEqual({
      total: 0,
      online: 0,
      offline: 0,
      hot: null,
      memRatio: null,
      up: 0,
      down: 0,
      traffic: null,
    })

    const noMetrics = makeRow({ cpu: null, ram: null, mem_total: 0, status: { ram: 0, ram_total: 0, net_in: 10, net_out: 20 } })
    const noStatus = makeRow({ uuid: 'ghost', online: true, status: null })
    const offline = makeRow({ uuid: 'off', online: false, status: { ram: 2000, ram_total: 4000, net_in: 999, net_out: 999 } })

    expect(summarize([noMetrics, noStatus, offline], null)).toEqual({
      total: 3,
      online: 1,
      offline: 2,
      hot: null,
      memRatio: null,
      up: 20,
      down: 10,
      traffic: null,
    })
  })

  it('aggregates live counts, hot count, memory ratio with node.mem_total fallback and bandwidth', () => {
    const a = makeRow({
      uuid: 'a',
      cpu: 10,
      ram: 20,
      status: { ram: 1000, ram_total: 4000, net_in: 100, net_out: 250 },
    })
    const b = makeRow({
      uuid: 'b',
      cpu: HOT.cpu,
      ram: 50,
      hidden: true,
      mem_total: 6000,
      status: { ram: 3000, ram_total: 0, net_in: 400, net_out: 150 },
    })
    const off = makeRow({ uuid: 'off', online: false })
    const traffic = { up: 1234, down: 5678, since: Date.parse('2026-06-14T00:00:00Z') }

    expect(summarize([a, b, off], traffic)).toEqual({
      total: 3,
      online: 2,
      offline: 1,
      hot: 1,
      memRatio: 40,
      up: 400,
      down: 500,
      traffic,
    })

    // Live rows with finite metrics and none hot report 0 rather than null.
    expect(summarize([a], null).hot).toBe(0)
  })
})

describe('daysLeft and expiryNote', () => {
  it('returns null for missing, invalid or Go zero expiry timestamps', () => {
    const now = Date.parse('2026-06-15T12:00:00+08:00')
    expect(daysLeft(makeNode({ expired_at: '' }), now)).toBeNull()
    expect(daysLeft(makeNode({ expired_at: 'not-a-date' }), now)).toBeNull()
    expect(daysLeft(makeNode({ expired_at: '0001-01-01T00:00:00Z' }), now)).toBeNull()
  })

  it('counts local calendar days in Asia/Shanghai regardless of time of day', () => {
    // 2026-06-15T15:00:00Z is 23:00+08:00 on Jun 15; 2026-06-15T16:30:00Z is 00:30+08:00 on Jun 16.
    const lateJun15 = Date.parse('2026-06-15T15:00:00Z')
    expect(daysLeft(makeNode({ expired_at: '2026-06-15T00:05:00+08:00' }), lateJun15)).toBe(0)
    expect(daysLeft(makeNode({ expired_at: '2026-06-15T16:30:00Z' }), lateJun15)).toBe(1)
    expect(daysLeft(makeNode({ expired_at: '2026-06-13T23:59:00+08:00' }), lateJun15)).toBe(-2)
  })

  it('counts calendar days accurately across 23h and 25h DST days', () => {
    withTimezone('Europe/Berlin', () => {
      const beforeSpring = Date.parse('2026-03-29T00:30:00+01:00')
      expect(daysLeft(makeNode({ expired_at: '2026-03-30T00:30:00+02:00' }), beforeSpring)).toBe(1)

      const beforeFall = Date.parse('2026-10-25T00:30:00+02:00')
      expect(daysLeft(makeNode({ expired_at: '2026-10-26T00:30:00+01:00' }), beforeFall)).toBe(1)
    })
  })

  it('formats expired, today and remaining notes via i18n', () => {
    expect(expiryNote(-3)).toBe('expiry.expired:{"count":3}')
    expect(expiryNote(0)).toBe('expiry.today')
    expect(expiryNote(5)).toBe('expiry.left:{"count":5}')
  })
})

describe('bulletins', () => {
  it('emits offline alerts as bad and online cpu/ram/disk threshold breaches as warn', () => {
    const off = makeRow({ uuid: 'off', name: 'Offline', online: false, cpu: 99, ram: 99, disk: 99 })
    const stressed = makeRow({ uuid: 'hot', name: 'Stressed', cpu: ALERT.cpu, ram: ALERT.ram, disk: ALERT.disk })
    const healthy = makeRow({ uuid: 'ok', name: 'Healthy', cpu: ALERT.cpu - 0.1, ram: ALERT.ram - 0.1, disk: ALERT.disk - 0.1 })

    expect(bulletins([off, stressed, healthy])).toEqual([
      { id: 'off-off', level: 'bad', text: 'bulletin.offline:{"name":"Offline"}', uuid: 'off' },
      { id: 'cpu-hot', level: 'warn', text: `bulletin.cpu:${JSON.stringify({ name: 'Stressed', value: ALERT.cpu.toFixed(1) })}`, uuid: 'hot' },
      { id: 'ram-hot', level: 'warn', text: `bulletin.memory:${JSON.stringify({ name: 'Stressed', value: ALERT.ram.toFixed(1) })}`, uuid: 'hot' },
      { id: 'disk-hot', level: 'warn', text: `bulletin.disk:${JSON.stringify({ name: 'Stressed', value: ALERT.disk.toFixed(1) })}`, uuid: 'hot' },
    ])
  })

  it('appends expiry bulletins only when expiry options are passed and distinguishes bad, warn and info', () => {
    const now = Date.parse('2026-06-15T10:00:00+08:00')
    const expiredAuto = makeRow({ uuid: 'e1', name: 'Expired', expired_at: '2026-06-13T12:00:00+08:00', auto_renewal: true })
    const dueToday = makeRow({ uuid: 'e2', name: 'Today', expired_at: '2026-06-15T23:00:00+08:00', auto_renewal: true })
    const renewSoon = makeRow({ uuid: 'e3', name: 'Auto', expired_at: '2026-06-18T12:00:00+08:00', auto_renewal: true })
    const manualSoon = makeRow({ uuid: 'e4', name: 'Manual', online: false, expired_at: '2026-06-22T12:00:00+08:00', auto_renewal: false })
    const farOut = makeRow({ uuid: 'e5', name: 'Later', expired_at: '2026-06-23T12:00:00+08:00', auto_renewal: false })
    const noDate = makeRow({ uuid: 'e6', name: 'None', expired_at: '' })

    const rows = [expiredAuto, dueToday, renewSoon, manualSoon, farOut, noDate]

    // Without expiry options, only the offline alert appears.
    expect(bulletins(rows, null).map((b) => b.id)).toEqual(['off-e4'])

    const list = bulletins(rows, { now, leadDays: 7 })
    expect(list).toEqual([
      { id: 'off-e4', level: 'bad', text: 'bulletin.offline:{"name":"Manual"}', uuid: 'e4' },
      { id: 'exp-e1', level: 'bad', text: 'bulletin.expiry:{"name":"Expired","note":"expiry.expired:{\\"count\\":2}"}', uuid: 'e1' },
      { id: 'exp-e2', level: 'bad', text: 'bulletin.expiry:{"name":"Today","note":"expiry.today"}', uuid: 'e2' },
      { id: 'exp-e3', level: 'info', text: 'bulletin.expiry:{"name":"Auto","note":"bulletin.renewIn:{\\"count\\":3}"}', uuid: 'e3' },
      { id: 'exp-e4', level: 'warn', text: 'bulletin.expiry:{"name":"Manual","note":"bulletin.expireIn:{\\"count\\":7}"}', uuid: 'e4' },
    ])
  })
})
