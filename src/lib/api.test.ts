import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

// api.ts imports format.ts, which pulls in ../i18n (starts i18next's browser detector and touches document).
vi.mock('../i18n', () => ({
  default: {},
  currentLanguage: () => 'en',
}))

import { HISTORY_KEYS, RANGE_SPEC, applySessionChange, dropDeniedData, fetchHistory, fetchPingHistory, resolveUptime, sessionState, stepSession, uptimePoints, type Me } from './api'
import { RpcError } from './rpc'
import type { MetricQueryResult } from './types'

interface RpcCall {
  jsonrpc: string
  id: number
  method: string
  params: Record<string, unknown>
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockBatchFetch(respond: (req: RpcCall) => MetricQueryResult) {
  let captured: RpcCall[] = []
  const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
    captured = JSON.parse(String(init?.body)) as RpcCall[]
    return jsonResponse(captured.map((req) => ({ jsonrpc: '2.0', id: req.id, result: respond(req) })))
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, calls: () => captured }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchHistory', () => {
  const CANDLE = ['cpu.usage', 'memory.used', 'disk.used', 'load.average']
  const ALL = ['cpu.usage', 'memory.used', 'disk.used', 'load.average', 'net.out.rate', 'net.in.rate', 'swap.used']
  const START = '2026-06-15T00:00:00Z'
  const END = '2026-06-15T06:00:00Z'

  it('exports HISTORY_KEYS as the union of candle and avg-only keys', () => {
    expect([...HISTORY_KEYS]).toEqual(ALL)
  })

  it('asks max/min/last only for candle keys and avg for all history keys, using hours + max_points', async () => {
    const t0 = '2026-06-15T01:00:00Z'
    const { fetchMock, calls } = mockBatchFetch((req) => {
      const agg = req.params.aggregation as string
      const keys = req.params.metric_keys as string[]
      const valueByAgg: Record<string, number> = { max: 80, min: 20, last: 50, avg: 45 }
      return {
        start: agg === 'avg' ? START : '2026-06-14T23:59:00Z',
        end: agg === 'avg' ? END : '2026-06-15T05:59:00Z',
        series: keys.map((metric_key) => ({
          metric_key,
          entity_id: 'node-1',
          interval_seconds: agg === 'avg' ? 300 : 120,
          points: [{ time: t0, value: valueByAgg[agg], count: 10 }],
        })),
      }
    })

    const res = await fetchHistory('node-1', '6h')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const batch = calls()
    expect(batch).toHaveLength(4)
    expect(batch.map((c) => c.method)).toEqual([
      'public:queryMetrics',
      'public:queryMetrics',
      'public:queryMetrics',
      'public:queryMetrics',
    ])

    const byAgg = new Map(batch.map((c) => [c.params.aggregation as string, c.params]))
    expect(byAgg.get('max')?.metric_keys).toEqual(CANDLE)
    expect(byAgg.get('min')?.metric_keys).toEqual(CANDLE)
    expect(byAgg.get('last')?.metric_keys).toEqual(CANDLE)
    expect(byAgg.get('avg')?.metric_keys).toEqual(ALL)

    for (const call of batch) {
      expect(call.params.entity_ids).toEqual(['node-1'])
      expect(call.params.hours).toBe(RANGE_SPEC['6h'].hours)
      expect(call.params.max_points).toBe(RANGE_SPEC['6h'].points)
      expect(call.params).not.toHaveProperty('start')
      expect(call.params).not.toHaveProperty('end')
    }

    const ts = Date.parse(t0)
    expect(res.range).toBe('6h')
    expect(res.interval).toBe(300)
    expect(res.start).toBe(Date.parse(START))
    expect(res.end).toBe(Date.parse(END))
    expect(res.agg.max.get('cpu.usage|node-1')?.get(ts)).toBe(80)
    expect(res.agg.min.get('load.average|node-1')?.get(ts)).toBe(20)
    expect(res.agg.last.get('disk.used|node-1')?.get(ts)).toBe(50)
    expect(res.agg.avg.get('net.out.rate|node-1')?.get(ts)).toBe(45)
    expect(res.agg.avg.get('net.in.rate|node-1')?.get(ts)).toBe(45)
    expect(res.agg.avg.get('swap.used|node-1')?.get(ts)).toBe(45)
    expect(res.agg.max.has('net.out.rate|node-1')).toBe(false)
    expect(res.agg.min.has('net.in.rate|node-1')).toBe(false)
    expect(res.agg.last.has('swap.used|node-1')).toBe(false)
  })
})

describe('fetchPingHistory', () => {
  const START = '2026-06-15T00:00:00Z'
  const END = '2026-06-15T01:00:00Z'

  it('asks avg for latency and loss, min/max only for latency, and keeps loss + window metadata from avg', async () => {
    const t0 = '2026-06-15T00:30:00Z'
    const { fetchMock, calls } = mockBatchFetch((req) => {
      const agg = req.params.aggregation as string
      if (agg === 'avg') {
        return {
          start: START,
          end: END,
          series: [
            {
              metric_key: 'ping.latency_ms',
              entity_id: 'node-1',
              interval_seconds: 60,
              tags: { task_id: '1' },
              points: [{ time: t0, value: 24.5, count: 2 }],
            },
            {
              metric_key: 'ping.loss',
              entity_id: 'node-1',
              interval_seconds: 60,
              tags: { task_id: '1' },
              points: [{ time: t0, value: 0.25, count: 2 }],
            },
          ],
        }
      }
      // Return different window metadata and a stray ping.loss on min/max to verify they are ignored.
      return {
        start: '2026-06-14T23:00:00Z',
        end: '2026-06-15T00:00:00Z',
        series: [
          {
            metric_key: 'ping.latency_ms',
            entity_id: 'node-1',
            interval_seconds: 300,
            tags: { task_id: '1' },
            points: [{ time: t0, value: agg === 'min' ? 20 : 30, count: 2 }],
          },
          {
            metric_key: 'ping.loss',
            entity_id: 'node-1',
            interval_seconds: 300,
            tags: { task_id: '1' },
            points: [{ time: t0, value: 0.99, count: 2 }],
          },
        ],
      }
    })

    const res = await fetchPingHistory('node-1', '1h')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const batch = calls()
    expect(batch).toHaveLength(3)
    expect(batch.map((c) => c.method)).toEqual(['public:queryMetrics', 'public:queryMetrics', 'public:queryMetrics'])
    expect(batch.map((c) => c.params.aggregation)).toEqual(['avg', 'min', 'max'])

    const byAgg = new Map(batch.map((c) => [c.params.aggregation as string, c.params]))
    expect(byAgg.get('avg')?.metric_keys).toEqual(['ping.latency_ms', 'ping.loss'])
    expect(byAgg.get('min')?.metric_keys).toEqual(['ping.latency_ms'])
    expect(byAgg.get('max')?.metric_keys).toEqual(['ping.latency_ms'])

    for (const call of batch) {
      expect(call.params.entity_id).toBe('node-1')
      expect(call.params.hours).toBe(RANGE_SPEC['1h'].hours)
      expect(call.params.max_points).toBe(RANGE_SPEC['1h'].points)
      expect(call.params).not.toHaveProperty('start')
      expect(call.params).not.toHaveProperty('end')
    }

    const ts = Date.parse(t0)
    expect(res.range).toBe('1h')
    expect(res.interval).toBe(60)
    expect(res.start).toBe(Date.parse(START))
    expect(res.end).toBe(Date.parse(END))

    const line = res.lines.get('1')
    expect(line).toBeDefined()
    expect(line?.avg.get(ts)).toBe(24.5)
    expect(line?.min.get(ts)).toBe(20)
    expect(line?.max.get(ts)).toBe(30)
    expect(line?.loss.get(ts)).toBe(0.25)
  })
})

describe('resolveUptime', () => {
  const HOUR = 3_600_000
  const DAY = 86_400_000
  const END_ISO = '2026-12-02T10:00:00Z'
  const END = Date.parse(END_ISO)
  const TODAY_UTC = Date.parse('2026-12-02T00:00:00Z')
  const MONTH_AGO = Date.parse('2026-11-03T00:00:00Z')

  function countsResult(interval_seconds: number, times: string[], end = END_ISO): MetricQueryResult {
    return {
      start: times[0] ?? end,
      end,
      series: times.length
        ? [{ metric_key: 'cpu.usage', entity_id: 'node-1', interval_seconds, points: times.map((time) => ({ time, value: 10, count: 60 })) }]
        : [],
    }
  }

  it('returns an hourly answer without re-querying', async () => {
    const query = vi.fn(async () => countsResult(3600, ['2026-12-02T08:00:00Z', '2026-12-02T09:00:00Z']))
    const src = await resolveUptime(END - DAY, query, END)
    expect(query).toHaveBeenCalledTimes(1)
    expect(src.from).toBe(END - DAY)
    expect(src.asOf).toBe(END)
    expect(src.step).toBe(3600)
    expect(src.buckets).toHaveLength(2)
  })

  it('keeps a 2-hour (7200 s) answer without triggering the daily follow-up', async () => {
    const query = vi.fn(async () => countsResult(7200, ['2026-12-01T10:00:00Z', '2026-12-02T08:00:00Z']))
    const src = await resolveUptime(END - DAY, query, END)
    expect(query).toHaveBeenCalledTimes(1)
    expect(src.from).toBe(END - DAY)
    expect(src.asOf).toBe(END)
    expect(src.step).toBe(7200)
    expect(src.buckets).toHaveLength(2)
  })

  it('starts the hourly re-query at firstDailyBucket + DAY when that is before the answer end', async () => {
    const nov20 = '2026-11-20T00:00:00Z'
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, [nov20, '2026-11-21T00:00:00Z']))
      .mockResolvedValueOnce(countsResult(3600, ['2026-11-21T00:00:00Z', '2026-11-21T01:00:00Z']))

    const src = await resolveUptime(MONTH_AGO, query, END)

    expect(query).toHaveBeenCalledTimes(2)
    expect(query).toHaveBeenNthCalledWith(2, Date.parse(nov20) + DAY)
    expect(src.from).toBe(Date.parse(nov20) + DAY)
    expect(src.step).toBe(3600)
    expect(src.buckets).toHaveLength(2)
  })

  it('starts at the first daily bucket itself when it is today instead of asking in the future', async () => {
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, ['2026-12-02T00:00:00Z']))
      .mockResolvedValueOnce(countsResult(3600, ['2026-12-02T00:00:00Z', '2026-12-02T01:00:00Z']))

    const src = await resolveUptime(MONTH_AGO, query, END)

    expect(query).toHaveBeenCalledTimes(2)
    expect(query).toHaveBeenNthCalledWith(2, TODAY_UTC)
    expect(src.from).toBe(TODAY_UTC)
    expect(src.from).toBeLessThanOrEqual(src.asOf)
    expect(src.step).toBe(3600)
    expect(src.buckets).toHaveLength(2)
  })

  it('keeps the first answer and its from when the second answer is still daily', async () => {
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, ['2026-12-02T00:00:00Z']))
      .mockResolvedValueOnce(countsResult(86_400, ['2026-12-02T00:00:00Z']))

    const src = await resolveUptime(MONTH_AGO, query, END)

    expect(query).toHaveBeenCalledTimes(2)
    expect(src.from).toBe(MONTH_AGO)
    expect(src.step).toBe(86_400)
    expect(src.buckets).toEqual([{ time: TODAY_UTC, count: 60 }])
  })

  it('keeps the first answer and its from when the second answer has no buckets', async () => {
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, ['2026-11-25T00:00:00Z']))
      .mockResolvedValueOnce(countsResult(3600, []))

    const src = await resolveUptime(MONTH_AGO, query, END)

    expect(query).toHaveBeenCalledTimes(2)
    expect(src.from).toBe(MONTH_AGO)
    expect(src.step).toBe(86_400)
    expect(src.buckets).toEqual([{ time: Date.parse('2026-11-25T00:00:00Z'), count: 60 }])
  })

  it('never lets from exceed the answer end', async () => {
    const query = vi.fn(async () => countsResult(3600, [], END_ISO))
    const src = await resolveUptime(END + HOUR, query, END)
    expect(src.from).toBe(END)
    expect(src.from).toBeLessThanOrEqual(src.asOf)
  })

  it('keeps the first answer and its from when the follow-up fails with a transient error', async () => {
    const controller = new AbortController()
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, ['2026-11-25T00:00:00Z']))
      .mockRejectedValueOnce(new RpcError(-32011, 'request timed out'))

    const src = await resolveUptime(MONTH_AGO, query, END, controller.signal)

    expect(query).toHaveBeenCalledTimes(2)
    expect(src.from).toBe(MONTH_AGO)
    expect(src.asOf).toBe(END)
    expect(src.step).toBe(86_400)
    expect(src.buckets).toEqual([{ time: Date.parse('2026-11-25T00:00:00Z'), count: 60 }])
  })

  it.each([401, 403, -32040, -32041])('rethrows auth denial %i from the follow-up instead of keeping the first answer', async (code) => {
    const err = new RpcError(code, 'denied')
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, ['2026-11-25T00:00:00Z']))
      .mockRejectedValueOnce(err)

    await expect(resolveUptime(MONTH_AGO, query, END)).rejects.toBe(err)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('rethrows when the caller signal aborts during the follow-up', async () => {
    const controller = new AbortController()
    let startedFollowUp!: () => void
    const followUpStarted = new Promise<void>((resolve) => {
      startedFollowUp = resolve
    })
    const query = vi
      .fn<(start: number) => Promise<MetricQueryResult>>()
      .mockResolvedValueOnce(countsResult(86_400, ['2026-11-25T00:00:00Z']))
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
            startedFollowUp()
          }),
      )

    const pending = resolveUptime(MONTH_AGO, query, END, controller.signal)
    await followUpStarted
    controller.abort()

    await expect(pending).rejects.toBe(controller.signal.reason)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('still rejects when the first query fails', async () => {
    const err = new RpcError(-32011, 'request timed out')
    const query = vi.fn<(start: number) => Promise<MetricQueryResult>>().mockRejectedValueOnce(err)

    await expect(resolveUptime(MONTH_AGO, query, END)).rejects.toBe(err)
    expect(query).toHaveBeenCalledTimes(1)
  })
})

describe('uptimePoints', () => {
  const HOUR = 3_600_000
  const DAY = 86_400_000
  const NOW = Date.parse('2026-12-02T10:00:00Z')

  it('asks for a spare point so a 24 h span plus 500 ms latency stays under 3600 s per point', () => {
    const start = NOW - DAY
    const points = uptimePoints(start, NOW)
    expect(points).toBe(25)
    expect((NOW + 500 - start) / 1000 / points).toBeLessThan(3600)
  })

  it('keeps the minimum of 24 points on shorter spans', () => {
    expect(uptimePoints(NOW - 2 * HOUR, NOW)).toBe(24)
  })
})

describe('sessionState', () => {
  const adminMe: Me = { logged_in: true, username: 'admin' }
  const guestMe: Me = { logged_in: false, username: 'Guest' }

  it('returns unknown while pending or after a transient initial error', () => {
    expect(sessionState({ data: undefined, error: null })).toBe('unknown')
    expect(sessionState({ data: undefined, error: new RpcError(502, 'HTTP 502') })).toBe('unknown')
    expect(sessionState({ data: undefined, error: new TypeError('Failed to fetch') })).toBe('unknown')
  })

  it('returns admin or guest from a successful getMe reply', () => {
    expect(sessionState({ data: adminMe, error: null })).toBe('admin')
    expect(sessionState({ data: guestMe, error: null })).toBe('guest')
  })

  it.each([401, 403, -32040, -32041])('returns guest on auth denial %i even when stale data says logged_in', (code) => {
    const err = new RpcError(code, 'denied')
    expect(sessionState({ data: undefined, error: err })).toBe('guest')
    expect(sessionState({ data: adminMe, error: err })).toBe('guest')
    expect(sessionState({ data: guestMe, error: err })).toBe('guest')
  })

  it('keeps the last known session across transient or non-auth errors', () => {
    expect(sessionState({ data: adminMe, error: new RpcError(502, 'HTTP 502') })).toBe('admin')
    expect(sessionState({ data: adminMe, error: new RpcError(-32011, 'request timed out') })).toBe('admin')
    expect(sessionState({ data: adminMe, error: new RpcError(404, 'HTTP 404') })).toBe('admin')
    expect(sessionState({ data: adminMe, error: new TypeError('Failed to fetch') })).toBe('admin')
    expect(sessionState({ data: guestMe, error: new RpcError(502, 'HTTP 502') })).toBe('guest')
  })
})

describe('stepSession', () => {
  it('stays quiet on initial pending and initial guest, and reports admin-init on first admin', () => {
    expect(stepSession(null, 'unknown')).toEqual({ known: null, change: null })
    expect(stepSession(null, 'guest')).toEqual({ known: 'guest', change: null })
    expect(stepSession(null, 'admin')).toEqual({ known: 'admin', change: 'admin-init' })
  })

  it('does not fire when the session stays the same', () => {
    expect(stepSession('guest', 'guest')).toEqual({ known: 'guest', change: null })
    expect(stepSession('admin', 'admin')).toEqual({ known: 'admin', change: null })
  })

  it('preserves the last known session across a temporary unknown refetch (private-site guest)', () => {
    const duringRefetch = stepSession('guest', 'unknown')
    expect(duringRefetch).toEqual({ known: 'guest', change: null })
    expect(stepSession(duringRefetch.known, 'admin')).toEqual({ known: 'admin', change: 'login' })
    expect(stepSession(duringRefetch.known, 'guest')).toEqual({ known: 'guest', change: null })
  })

  it('reports admin-init, logout, and login across repeated transitions', () => {
    let s = stepSession(null, 'admin')
    expect(s).toEqual({ known: 'admin', change: 'admin-init' })

    s = stepSession(s.known, 'guest')
    expect(s).toEqual({ known: 'guest', change: 'logout' })

    s = stepSession(s.known, 'admin')
    expect(s).toEqual({ known: 'admin', change: 'login' })

    s = stepSession(s.known, 'guest')
    expect(s).toEqual({ known: 'guest', change: 'logout' })
  })
})

describe('applySessionChange', () => {
  function observe(qc: QueryClient, queryKey: readonly unknown[], queryFn: (ctx: { signal: AbortSignal }) => Promise<unknown>, enabled = true) {
    const obs = new QueryObserver(qc, { queryKey, queryFn, enabled, staleTime: 60_000, retry: false })
    const unsub = obs.subscribe(() => {})
    return () => unsub()
  }

  it('cancels and removes admin queries, clears stale private-site me data, and refetches active session queries on logout', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      // Stale logged_in: true left in cache after a private-site 401 refetch.
      qc.setQueryData<Me>(['me'], { logged_in: true, username: 'admin' })
      qc.setQueryData(['admin', 'offline-notices'], { n1: { enable: true, grace: 60, last: null } })
      qc.setQueryData(['admin', 'expiry-lead-days'], 7)

      let adminAborted = false
      const pendingAdmin = qc.fetchQuery({
        queryKey: ['admin', 'clients'],
        queryFn: ({ signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              adminAborted = true
              reject(signal.reason)
            })
          }),
      })

      const nodesFn = vi.fn(async () => ['n1'])
      const statusFn = vi.fn(async () => ({}))
      const sparksShownFn = vi.fn(async () => new Map())
      const sparksHiddenFn = vi.fn(async () => new Map())
      const trafficMonthFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const trafficBeforeFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const disabledSparksFn = vi.fn(async () => new Map())

      qc.setQueryData(['nodes'], ['n1', 'h1'])
      qc.setQueryData(['status'], {})
      qc.setQueryData(['sparklines', 'n1'], new Map())
      qc.setQueryData(['sparklines', 'n1,h1'], new Map())
      qc.setQueryData(['traffic-month', 'n1', 1000], { sums: new Map(), first: null })
      qc.setQueryData(['traffic-before', 'n1', 0, 1000], { sums: new Map(), first: null })
      qc.setQueryData(['sparklines', 'disabled'], new Map())

      unsubs.push(
        observe(qc, ['nodes'], nodesFn),
        observe(qc, ['status'], statusFn),
        observe(qc, ['sparklines', 'n1'], sparksShownFn),
        observe(qc, ['traffic-month', 'n1', 1000], trafficMonthFn),
        observe(qc, ['traffic-before', 'n1', 0, 1000], trafficBeforeFn),
        observe(qc, ['sparklines', 'disabled'], disabledSparksFn, false),
      )
      // Keep an inactive hidden-inclusive sparklines entry in cache to verify it is only invalidated, not refetched.
      qc.getQueryCache().find({ queryKey: ['sparklines', 'n1,h1'] })?.setOptions({ queryKey: ['sparklines', 'n1,h1'], queryFn: sparksHiddenFn })

      applySessionChange(qc, 'logout')
      await pendingAdmin.catch(() => {})
      await Promise.resolve()

      expect(adminAborted).toBe(true)
      expect(qc.getQueryCache().findAll({ queryKey: ['admin'] })).toHaveLength(0)
      expect(qc.getQueryData<Me>(['me'])).toEqual({ logged_in: false, username: '' })

      expect(nodesFn).toHaveBeenCalledTimes(1)
      expect(statusFn).toHaveBeenCalledTimes(1)
      expect(sparksShownFn).toHaveBeenCalledTimes(1)
      expect(trafficMonthFn).toHaveBeenCalledTimes(1)
      expect(trafficBeforeFn).toHaveBeenCalledTimes(1)
      expect(sparksHiddenFn).not.toHaveBeenCalled()
      expect(disabledSparksFn).not.toHaveBeenCalled()
      expect(qc.getQueryState(['sparklines', 'n1,h1'])?.isInvalidated).toBe(true)
      expect(qc.getQueryState(['sparklines', 'disabled'])?.isInvalidated).toBe(true)
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })

  it('leaves public-site guest me data untouched on logout', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      const guest: Me = { logged_in: false, username: 'Guest' }
      qc.setQueryData<Me>(['me'], guest)
      applySessionChange(qc, 'logout')
      expect(qc.getQueryData<Me>(['me'])).toBe(guest)
    } finally {
      qc.clear()
    }
  })

  it('refetches session queries and errored private-site metadata on login, without touching healthy metadata or admin cache', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      qc.setQueryData(['admin', 'expiry-lead-days'], 7)
      qc.setQueryData(['nodes'], ['n1'])
      qc.setQueryData(['status'], {})
      qc.setQueryData(['sparklines', 'n1'], new Map())
      qc.setQueryData(['traffic-month', 'n1', 1000], { sums: new Map(), first: null })
      qc.setQueryData(['traffic-before', 'n1', 0, 1000], { sums: new Map(), first: null })
      qc.setQueryData(['ping-tasks'], [])

      const nodesFn = vi.fn(async () => ['n1', 'h1'])
      const statusFn = vi.fn(async () => ({}))
      const sparksFn = vi.fn(async () => new Map())
      const trafficMonthFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const trafficBeforeFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const defsFn = vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(new RpcError(401, 'private site'))
        .mockResolvedValueOnce([{ name: 'traffic.up', retention_days: 25 }])
      const pingTasksFn = vi.fn(async () => [])

      unsubs.push(
        observe(qc, ['nodes'], nodesFn),
        observe(qc, ['status'], statusFn),
        observe(qc, ['sparklines', 'n1'], sparksFn),
        observe(qc, ['traffic-month', 'n1', 1000], trafficMonthFn),
        observe(qc, ['traffic-before', 'n1', 0, 1000], trafficBeforeFn),
        observe(qc, ['metric-defs'], defsFn),
        observe(qc, ['ping-tasks'], pingTasksFn),
      )

      // Wait for the guest's initial private-site metric-defs fetch to settle in error.
      await vi.waitFor(() => {
        expect(qc.getQueryState(['metric-defs'])?.status).toBe('error')
        expect(qc.getQueryState(['metric-defs'])?.fetchStatus).toBe('idle')
      })
      defsFn.mockClear()

      applySessionChange(qc, 'login')
      await vi.waitFor(() => {
        expect(defsFn).toHaveBeenCalledTimes(1)
        expect(qc.getQueryState(['metric-defs'])?.status).toBe('success')
      })

      expect(qc.getQueryData(['admin', 'expiry-lead-days'])).toBe(7)
      expect(nodesFn).toHaveBeenCalledTimes(1)
      expect(statusFn).toHaveBeenCalledTimes(1)
      expect(sparksFn).toHaveBeenCalledTimes(1)
      expect(trafficMonthFn).toHaveBeenCalledTimes(1)
      expect(trafficBeforeFn).toHaveBeenCalledTimes(1)
      expect(pingTasksFn).not.toHaveBeenCalled()
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })

  it('cancels in-flight guest requests with no cached data on login so their late 401s cannot leave queries failed', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      function guestThenAdmin<T>(adminResult: T) {
        let aborted = false
        let calls = 0
        const fn = vi.fn(({ signal }: { signal: AbortSignal }) => {
          calls++
          if (calls === 1) {
            return new Promise<T>((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                aborted = true
                // Even if the old request rejects with 401 after abort, the new request must win.
                reject(new RpcError(401, 'late 401'))
              })
            })
          }
          return Promise.resolve(adminResult)
        })
        return { fn, isAborted: () => aborted }
      }

      const nodes = guestThenAdmin(['n1', 'h1'])
      const status = guestThenAdmin({ n1: { online: true } })
      const defs = guestThenAdmin([{ name: 'traffic.up', retention_days: 25 }])
      const pingTasks = guestThenAdmin([{ id: 1 }])

      unsubs.push(
        observe(qc, ['nodes'], nodes.fn),
        observe(qc, ['status'], status.fn),
        observe(qc, ['metric-defs'], defs.fn),
        observe(qc, ['ping-tasks'], pingTasks.fn),
      )

      // All four guest fetches are in flight with no cached data.
      expect(qc.getQueryState(['nodes'])?.fetchStatus).toBe('fetching')
      expect(qc.getQueryState(['status'])?.fetchStatus).toBe('fetching')
      expect(qc.getQueryState(['metric-defs'])?.fetchStatus).toBe('fetching')
      expect(qc.getQueryState(['ping-tasks'])?.fetchStatus).toBe('fetching')

      applySessionChange(qc, 'login')

      await vi.waitFor(() => {
        expect(qc.getQueryState(['nodes'])?.status).toBe('success')
        expect(qc.getQueryState(['status'])?.status).toBe('success')
        expect(qc.getQueryState(['metric-defs'])?.status).toBe('success')
        expect(qc.getQueryState(['ping-tasks'])?.status).toBe('success')
      })

      expect(nodes.isAborted()).toBe(true)
      expect(status.isAborted()).toBe(true)
      expect(defs.isAborted()).toBe(true)
      expect(pingTasks.isAborted()).toBe(true)
      expect(nodes.fn).toHaveBeenCalledTimes(2)
      expect(status.fn).toHaveBeenCalledTimes(2)
      expect(defs.fn).toHaveBeenCalledTimes(2)
      expect(pingTasks.fn).toHaveBeenCalledTimes(2)
      expect(qc.getQueryData(['nodes'])).toEqual(['n1', 'h1'])
      expect(qc.getQueryData(['metric-defs'])).toEqual([{ name: 'traffic.up', retention_days: 25 }])
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })

  it('refetches only auth-denied queries on first confirmed admin, and nothing on first guest or normal admin load', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      const deniedFn = vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(new RpcError(401, 'private site'))
        .mockResolvedValueOnce(['n1'])
      const transientFn = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new RpcError(502, 'HTTP 502'))
      const healthyFn = vi.fn(async () => ({ sitename: 'Komari' }))

      qc.setQueryData(['public'], { sitename: 'Komari' })

      unsubs.push(
        observe(qc, ['nodes'], deniedFn),
        observe(qc, ['status'], transientFn),
        observe(qc, ['public'], healthyFn),
      )

      await vi.waitFor(() => {
        expect(qc.getQueryState(['nodes'])?.status).toBe('error')
        expect(qc.getQueryState(['status'])?.status).toBe('error')
      })
      deniedFn.mockClear()
      transientFn.mockClear()
      healthyFn.mockClear()

      // First guest: stepSession returns no change, so nothing refetches.
      const firstGuest = stepSession(null, 'guest')
      expect(firstGuest.change).toBeNull()
      expect(deniedFn).not.toHaveBeenCalled()
      expect(transientFn).not.toHaveBeenCalled()
      expect(healthyFn).not.toHaveBeenCalled()

      // First admin: only the auth-denied query refetches; healthy and transient-error queries do not.
      const firstAdmin = stepSession(null, 'admin')
      expect(firstAdmin.change).toBe('admin-init')
      applySessionChange(qc, firstAdmin.change!)

      await vi.waitFor(() => {
        expect(deniedFn).toHaveBeenCalledTimes(1)
        expect(qc.getQueryState(['nodes'])?.status).toBe('success')
      })
      expect(transientFn).not.toHaveBeenCalled()
      expect(healthyFn).not.toHaveBeenCalled()

      // Normal admin load (no auth-denied queries in cache): admin-init sends no extra requests.
      deniedFn.mockClear()
      applySessionChange(qc, 'admin-init')
      await Promise.resolve()
      expect(deniedFn).not.toHaveBeenCalled()
      expect(transientFn).not.toHaveBeenCalled()
      expect(healthyFn).not.toHaveBeenCalled()
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })
})

describe('dropDeniedData', () => {
  it('drops cached node data after an auth denial without refetching, and keeps it gone across a later 502 until success', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const fn = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValueOnce(new RpcError(401, 'private site'))
      .mockRejectedValueOnce(new RpcError(502, 'HTTP 502'))
      .mockResolvedValueOnce(['n1', 'n2'])

    qc.setQueryData(['nodes'], ['n1', 'h1'])
    const obs = new QueryObserver<string[]>(qc, { queryKey: ['nodes'], queryFn: fn, staleTime: 60_000, retry: false })
    const unsub = obs.subscribe(() => {})
    try {
      // Simulate logout refetch hitting 401 while pre-logout data is cached.
      await qc.refetchQueries({ queryKey: ['nodes'] })
      expect(fn).toHaveBeenCalledTimes(1)
      expect(qc.getQueryState(['nodes'])?.error).toBeInstanceOf(RpcError)
      expect(qc.getQueryData(['nodes'])).toEqual(['n1', 'h1'])

      dropDeniedData(qc, ['nodes'])
      await Promise.resolve()

      // Data is gone, error remains, and no extra request was triggered.
      expect(qc.getQueryData(['nodes'])).toBeUndefined()
      expect(qc.getQueryState(['nodes'])?.status).toBe('error')
      expect(fn).toHaveBeenCalledTimes(1)

      // Later transient 502 must not bring the pre-logout data back.
      await qc.refetchQueries({ queryKey: ['nodes'] })
      expect(fn).toHaveBeenCalledTimes(2)
      expect(qc.getQueryData(['nodes'])).toBeUndefined()
      expect(qc.getQueryState(['nodes'])?.status).toBe('error')

      // Once a request succeeds again, fresh data populates the cache.
      await qc.refetchQueries({ queryKey: ['nodes'] })
      expect(fn).toHaveBeenCalledTimes(3)
      expect(qc.getQueryData(['nodes'])).toEqual(['n1', 'n2'])
    } finally {
      unsub()
      qc.clear()
    }
  })

  it('keeps cached data when the error is transient (502)', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const fn = vi.fn<() => Promise<string[]>>().mockRejectedValueOnce(new RpcError(502, 'HTTP 502'))
    qc.setQueryData(['nodes'], ['n1'])
    const obs = new QueryObserver<string[]>(qc, { queryKey: ['nodes'], queryFn: fn, staleTime: 60_000, retry: false })
    const unsub = obs.subscribe(() => {})
    try {
      await qc.refetchQueries({ queryKey: ['nodes'] })
      dropDeniedData(qc, ['nodes'])
      expect(qc.getQueryData(['nodes'])).toEqual(['n1'])
    } finally {
      unsub()
      qc.clear()
    }
  })
})
