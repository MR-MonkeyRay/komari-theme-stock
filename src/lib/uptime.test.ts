import { describe, expect, it } from 'vitest'
import { buildUptime, dayStart, uptimeLevel, uptimeWindowStart } from './uptime'

const HOUR = 3_600_000
const DAY_START = Date.parse('2026-06-15T00:00:00+08:00')
const DAY_END = DAY_START + 24 * HOUR

function hourlyBuckets(counts: number[], start = DAY_START) {
  return counts.map((count, i) => ({ time: start + i * HOUR, count })).filter((b) => b.count > 0)
}

describe('uptimeLevel', () => {
  it('maps ratios to ok, brief, partial and severe across thresholds', () => {
    expect(uptimeLevel(1)).toBe('ok')
    expect(uptimeLevel(0.998)).toBe('ok')
    expect(uptimeLevel(0.9979)).toBe('brief')
    expect(uptimeLevel(0.98)).toBe('brief')
    expect(uptimeLevel(0.9799)).toBe('partial')
    expect(uptimeLevel(0.9)).toBe('partial')
    expect(uptimeLevel(0.8999)).toBe('severe')
    expect(uptimeLevel(0)).toBe('severe')
  })
})

describe('dayStart and uptimeWindowStart', () => {
  it('computes local midnight in the pinned Asia/Shanghai zone', () => {
    // 2026-06-14T18:00:00Z is already 2026-06-15T02:00:00 in Asia/Shanghai (UTC+8).
    expect(dayStart(Date.parse('2026-06-14T18:00:00Z'))).toBe(DAY_START)
    expect(dayStart(Date.parse('2026-06-15T23:59:59+08:00'))).toBe(DAY_START)
  })

  it('opens the 30-day window 29 days before local midnight', () => {
    const now = Date.parse('2026-06-15T14:30:00+08:00')
    expect(uptimeWindowStart(now)).toBe(Date.parse('2026-05-17T00:00:00+08:00'))
  })
})

describe('buildUptime', () => {
  it('marks a fully reported day as ok with ratio 1', () => {
    const res = buildUptime(
      { from: DAY_START, asOf: DAY_END, step: 3600, buckets: hourlyBuckets(Array<number>(24).fill(60)) },
      { online: true, lastSeen: DAY_END },
    )
    expect(res).not.toBeNull()
    expect(res!.ratio).toBe(1)
    expect(res!.level).toBe('ok')
    expect(res!.days).toHaveLength(1)
    expect(res!.days[0]).toMatchObject({
      day: DAY_START,
      tracked: 86_400,
      online: 86_400,
      ratio: 1,
      level: 'ok',
      gaps: [],
    })
  })

  it('records one missing hourly bucket as a gap and lowers the ratio', () => {
    const counts = Array<number>(24).fill(60)
    counts[10] = 0
    const res = buildUptime(
      { from: DAY_START, asOf: DAY_END, step: 3600, buckets: hourlyBuckets(counts) },
      { online: true, lastSeen: DAY_END },
    )
    expect(res).not.toBeNull()
    expect(res!.ratio).toBeCloseTo(23 / 24, 10)
    expect(res!.level).toBe('partial')
    expect(res!.days[0].gaps).toEqual([[DAY_START + 10 * HOUR, DAY_START + 11 * HOUR]])
    expect(res!.days[0].online).toBe(23 * 3600)
  })

  it('counts a bucket with half the usual sample count as half online', () => {
    const counts = Array<number>(24).fill(60)
    counts[10] = 30
    const res = buildUptime(
      { from: DAY_START, asOf: DAY_END, step: 3600, buckets: hourlyBuckets(counts) },
      { online: true, lastSeen: DAY_END },
    )
    expect(res).not.toBeNull()
    expect(res!.days[0].online).toBe(23.5 * 3600)
    expect(res!.ratio).toBeCloseTo(23.5 / 24, 10)
  })
})
