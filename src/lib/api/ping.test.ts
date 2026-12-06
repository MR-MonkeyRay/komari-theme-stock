import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MetricQueryResult } from '../types'
import { RANGE_SPEC } from './metrics'
import { fetchPingHistory } from './ping'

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
