import { afterEach, describe, expect, it, vi } from 'vitest'

// api.ts imports format.ts, which pulls in ../i18n (starts i18next's browser detector and touches document).
vi.mock('../i18n', () => ({
  default: {},
  currentLanguage: () => 'en',
}))

import { HISTORY_KEYS, RANGE_SPEC, fetchHistory, fetchPingHistory, resolveUptime, uptimePoints } from './api'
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
