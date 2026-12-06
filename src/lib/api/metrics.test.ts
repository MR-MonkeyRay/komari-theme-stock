import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MetricQueryResult } from '../types'
import { HISTORY_KEYS, RANGE_SPEC, fetchHistory } from './metrics'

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
