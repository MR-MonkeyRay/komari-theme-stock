import { describe, expect, it, vi } from 'vitest'
import { buildUptime, dayStart, nextDayStart, uptimeLevel, uptimeStart, uptimeWindowStart } from './uptime'

const HOUR = 3_600_000
const DAY = 86_400_000
const DAY_START = Date.parse('2026-06-15T00:00:00+08:00')
const DAY_END = DAY_START + 24 * HOUR

function hourlyBuckets(counts: number[], start = DAY_START) {
  return counts.map((count, i) => ({ time: start + i * HOUR, count })).filter((b) => b.count > 0)
}

function withTimezone<T>(tz: string, fn: () => T): T {
  vi.stubEnv('TZ', tz)
  try {
    return fn()
  } finally {
    vi.unstubAllEnvs()
  }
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

  it('computes nextDayStart across normal days and 23h/25h DST days in Europe/Berlin', () => {
    expect(nextDayStart(DAY_START)).toBe(DAY_END)
    withTimezone('Europe/Berlin', () => {
      // 2026-03-29 springs forward from +01:00 to +02:00 (23-hour day).
      const mar29 = Date.parse('2026-03-29T00:00:00+01:00')
      const mar30 = Date.parse('2026-03-30T00:00:00+02:00')
      expect(nextDayStart(mar29)).toBe(mar30)
      expect(nextDayStart(mar29) - mar29).toBe(23 * HOUR)
      expect(nextDayStart(Date.parse('2026-03-29T12:00:00+02:00'))).toBe(mar30)

      // 2026-10-25 falls back from +02:00 to +01:00 (25-hour day).
      const oct25 = Date.parse('2026-10-25T00:00:00+02:00')
      const oct26 = Date.parse('2026-10-26T00:00:00+01:00')
      expect(nextDayStart(oct25)).toBe(oct26)
      expect(nextDayStart(oct25) - oct25).toBe(25 * HOUR)
      expect(nextDayStart(Date.parse('2026-10-25T12:00:00+01:00'))).toBe(oct26)
    })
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

  it('bounds counting by metric retention so pruned days before retention are never painted as outages', () => {
    // Production scenario: retention 1 day, node created 11 days ago, only last 27h of buckets exist.
    const now = Date.parse('2026-12-02T14:30:00+08:00')
    const createdAt = now - 11 * DAY
    const from = uptimeStart(now, createdAt, 1)
    expect(from).toBe(now - DAY)

    const oldestBucket = Math.floor((now - 27 * HOUR) / HOUR) * HOUR
    const buckets = hourlyBuckets(Array<number>(28).fill(60), oldestBucket)
    const res = buildUptime({ from, asOf: now, step: 3600, buckets }, { online: true, lastSeen: now })

    expect(res).not.toBeNull()
    const totalTracked = res!.days.reduce((sum, d) => sum + d.tracked, 0)
    expect(totalTracked).toBe(86_400)
    expect(res!.days.every((d) => d.level !== 'severe')).toBe(true)
    expect(res!.ratio).toBe(1)
    expect(res!.level).toBe('ok')
    expect(res!.days.every((d) => d.ratio === 1 && d.gaps.length === 0)).toBe(true)
  })

  it('still counts missing buckets after created_at as offline when created_at binds the window', () => {
    const now = Date.parse('2026-12-02T12:00:00+08:00')
    const createdAt = Date.parse('2026-11-29T12:00:00+08:00')
    const from = uptimeStart(now, createdAt, 30)
    expect(from).toBe(createdAt)

    // 72 hours since creation; the very first bucket right after creation is missing.
    const counts = Array<number>(72).fill(60)
    counts[0] = 0
    const res = buildUptime({ from, asOf: now, step: 3600, buckets: hourlyBuckets(counts, createdAt) }, { online: true, lastSeen: now })

    expect(res).not.toBeNull()
    expect(res!.days[0].tracked).toBe(12 * 3600)
    expect(res!.days[0].online).toBe(11 * 3600)
    expect(res!.days[0].gaps).toEqual([[createdAt, createdAt + HOUR]])
  })

  it('keeps existing behavior when retention is unknown and yields an empty window for retention 0', () => {
    const now = Date.parse('2026-12-02T12:00:00+08:00')
    const createdAt = now - 11 * DAY
    expect(uptimeStart(now, createdAt, null)).toBe(createdAt)
    expect(uptimeStart(now, null, null)).toBe(uptimeWindowStart(now))
    expect(uptimeStart(now, createdAt, 0)).toBe(now)
  })

  it('splits hourly buckets across local midnight in UTC+05:30 (Asia/Kolkata)', () => {
    withTimezone('Asia/Kolkata', () => {
      const jun15 = Date.parse('2026-06-15T00:00:00+05:30') // 2026-06-14T18:30:00Z
      const jun16 = Date.parse('2026-06-16T00:00:00+05:30') // 2026-06-15T18:30:00Z
      const jun17 = Date.parse('2026-06-17T00:00:00+05:30') // 2026-06-16T18:30:00Z
      const firstUtcHour = Date.parse('2026-06-14T18:00:00Z') // 23:30+05:30 on Jun 14

      // 49 UTC hourly buckets cover the full 48 hours from Jun 15 00:00 to Jun 17 00:00 IST.
      const full = buildUptime(
        { from: jun15, asOf: jun17, step: 3600, buckets: hourlyBuckets(Array<number>(49).fill(60), firstUtcHour) },
        { online: true, lastSeen: jun17 },
      )
      expect(full).not.toBeNull()
      expect(full!.days).toHaveLength(2)
      expect(full!.days[0]).toMatchObject({ day: jun15, tracked: 86_400, online: 86_400, ratio: 1, level: 'ok', gaps: [] })
      expect(full!.days[1]).toMatchObject({ day: jun16, tracked: 86_400, online: 86_400, ratio: 1, level: 'ok', gaps: [] })

      // Index 24 is 2026-06-15T18:00:00Z = 23:30–00:30 local across the Jun 15 / Jun 16 midnight.
      const counts = Array<number>(49).fill(60)
      counts[24] = 0
      const withGap = buildUptime(
        { from: jun15, asOf: jun17, step: 3600, buckets: hourlyBuckets(counts, firstUtcHour) },
        { online: true, lastSeen: jun17 },
      )
      expect(withGap).not.toBeNull()
      expect(withGap!.days).toHaveLength(2)
      expect(withGap!.days[0]).toMatchObject({
        day: jun15,
        tracked: 86_400,
        online: 84_600,
        gaps: [[jun16 - HOUR / 2, jun16]],
      })
      expect(withGap!.days[1]).toMatchObject({
        day: jun16,
        tracked: 86_400,
        online: 84_600,
        gaps: [[jun16, jun16 + HOUR / 2]],
      })

      // A filling bucket crossing midnight (23:30–00:20) still follows live state and clips its gap per day.
      const asOf = jun16 + 20 * 60_000
      const lastSeen = jun16 - 15 * 60_000
      const filling = buildUptime(
        { from: jun15, asOf, step: 3600, buckets: hourlyBuckets(Array<number>(24).fill(60), firstUtcHour) },
        { online: false, lastSeen },
      )
      expect(filling).not.toBeNull()
      expect(filling!.days).toHaveLength(2)
      expect(filling!.days[0]).toMatchObject({
        day: jun15,
        tracked: 86_400,
        online: 86_400 - 15 * 60,
        gaps: [[lastSeen, jun16]],
      })
      expect(filling!.days[1]).toMatchObject({
        day: jun16,
        tracked: 20 * 60,
        online: 0,
        gaps: [[jun16, asOf]],
      })
    })
  })

  it('splits daily UTC buckets across local midnight in a non-UTC zone without duplicating gaps', () => {
    // In Asia/Shanghai (+08:00), UTC day 2026-06-14 is Jun 14 08:00..Jun 15 08:00 (16h / 8h split).
    const utcJun14 = Date.parse('2026-06-14T00:00:00Z')
    const utcJun15 = Date.parse('2026-06-15T00:00:00Z')
    const utcJun16 = Date.parse('2026-06-16T00:00:00Z')
    const res = buildUptime(
      {
        from: utcJun14,
        asOf: utcJun16,
        step: 86_400,
        buckets: [{ time: utcJun15, count: 1440 }],
      },
      { online: true, lastSeen: utcJun16 },
    )
    expect(res).not.toBeNull()
    expect(res!.days).toHaveLength(3)
    expect(res!.days[0]).toMatchObject({
      day: Date.parse('2026-06-14T00:00:00+08:00'),
      tracked: 16 * 3600,
      online: 0,
      gaps: [[utcJun14, DAY_START]],
    })
    expect(res!.days[1]).toMatchObject({
      day: DAY_START,
      tracked: 86_400,
      online: 16 * 3600,
      gaps: [[DAY_START, utcJun15]],
    })
    expect(res!.days[2]).toMatchObject({
      day: DAY_END,
      tracked: 8 * 3600,
      online: 8 * 3600,
      gaps: [],
    })
  })
})
