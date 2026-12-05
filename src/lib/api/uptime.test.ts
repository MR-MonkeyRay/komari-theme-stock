import { describe, expect, it, vi } from 'vitest'
import { RpcError } from '../rpc'
import type { MetricQueryResult } from '../types'
import { resolveUptime, uptimePoints } from './uptime'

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
