import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HistoryResult } from './api'
import { buildCandles, inferEvents, rangeStats, type Candle, type Slot } from './candles'
import { CPU_EVENT } from './thresholds'

const STEP = 300
const STEP_MS = STEP * 1000
const T0 = Date.parse('2026-06-15T00:00:00Z')
const UUID = 'node-1'

interface RawBucket {
  index: number
  avg: number
  min: number
  max: number
  last: number
}

function makeHistory(buckets: RawBucket[], totalBuckets: number): HistoryResult {
  const id = `cpu.usage|${UUID}`
  const avg = new Map<number, number>()
  const min = new Map<number, number>()
  const max = new Map<number, number>()
  const last = new Map<number, number>()
  for (const b of buckets) {
    const t = T0 + b.index * STEP_MS
    avg.set(t, b.avg)
    min.set(t, b.min)
    max.set(t, b.max)
    last.set(t, b.last)
  }
  return {
    range: '6h',
    interval: STEP,
    start: T0,
    end: T0 + (totalBuckets - 1) * STEP_MS,
    agg: {
      avg: new Map([[id, avg]]),
      min: new Map([[id, min]]),
      max: new Map([[id, max]]),
      last: new Map([[id, last]]),
    },
  }
}

function candle(index: number, close: number, high = close): Candle {
  return { time: T0 / 1000 + index * STEP, open: close, high, low: close, close, avg: close }
}

function empty(index: number): Slot {
  return { time: T0 / 1000 + index * STEP, empty: true }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('buildCandles', () => {
  it('sets open to previous close clamped into the bucket range', () => {
    const history = makeHistory(
      [
        { index: 0, avg: 30, min: 20, max: 40, last: 35 },
        // prevClose (35) is below low (45), so open clamps up to 45.
        { index: 1, avg: 50, min: 45, max: 60, last: 55 },
        // prevClose (55) is inside [40, 60], so open stays 55.
        { index: 2, avg: 50, min: 40, max: 60, last: 58 },
        // prevClose (58) is above high (30), so open clamps down to 30.
        { index: 3, avg: 25, min: 20, max: 30, last: 22 },
      ],
      4,
    )

    const slots = buildCandles(history, 'cpu.usage', UUID)
    expect(slots).toEqual([
      { time: T0 / 1000, open: 30, high: 40, low: 20, close: 35, avg: 30 },
      { time: T0 / 1000 + STEP, open: 45, high: 60, low: 45, close: 55, avg: 50 },
      { time: T0 / 1000 + 2 * STEP, open: 55, high: 60, low: 40, close: 58, avg: 50 },
      { time: T0 / 1000 + 3 * STEP, open: 30, high: 30, low: 20, close: 22, avg: 25 },
    ])
  })

  it('turns a missing bucket into an empty slot and resets open after the gap', () => {
    const history = makeHistory(
      [
        { index: 0, avg: 20, min: 10, max: 30, last: 28 },
        { index: 2, avg: 40, min: 20, max: 50, last: 45 },
      ],
      3,
    )

    const slots = buildCandles(history, 'cpu.usage', UUID)
    expect(slots).toEqual([
      { time: T0 / 1000, open: 20, high: 30, low: 10, close: 28, avg: 20 },
      { time: T0 / 1000 + STEP, empty: true },
      { time: T0 / 1000 + 2 * STEP, open: 40, high: 50, low: 20, close: 45, avg: 40 },
    ])
  })

  it('trims leading empty slots before the first sample', () => {
    const history = makeHistory(
      [
        { index: 2, avg: 15, min: 10, max: 20, last: 18 },
        { index: 3, avg: 20, min: 15, max: 25, last: 22 },
      ],
      4,
    )

    const slots = buildCandles(history, 'cpu.usage', UUID)
    expect(slots).toHaveLength(2)
    expect(slots[0].time).toBe(T0 / 1000 + 2 * STEP)
    expect(slots[1].time).toBe(T0 / 1000 + 3 * STEP)
  })
})

describe('inferEvents', () => {
  it('emits a rise event after three consecutive buckets at or above CPU_EVENT.rise', () => {
    const twoHot = [candle(0, CPU_EVENT.rise), candle(1, CPU_EVENT.rise + 5)]
    expect(inferEvents(twoHot, [], null, true, null)).toEqual([])

    const threeHot = [
      candle(0, 30),
      candle(1, CPU_EVENT.rise),
      candle(2, CPU_EVENT.rise + 2),
      candle(3, CPU_EVENT.rise + 4),
    ]
    expect(inferEvents(threeHot, [], null, true, null)).toEqual([
      { time: T0 + 3 * STEP_MS, kind: 'rise', value: CPU_EVENT.rise + 4 },
    ])
  })

  it('emits a fall event on two adjacent closes below CPU_EVENT.fall after a rise', () => {
    const oneCool = [
      candle(0, CPU_EVENT.rise),
      candle(1, CPU_EVENT.rise + 1),
      candle(2, CPU_EVENT.rise + 2),
      candle(3, CPU_EVENT.fall - 1),
    ]
    expect(inferEvents(oneCool, [], null, true, null)).toEqual([
      { time: T0 + 2 * STEP_MS, kind: 'rise', value: CPU_EVENT.rise + 2 },
    ])

    const twoCool = [...oneCool, candle(4, CPU_EVENT.fall - 10)]
    expect(inferEvents(twoCool, [], null, true, null)).toEqual([
      { time: T0 + 4 * STEP_MS, kind: 'fall', value: CPU_EVENT.fall - 10 },
      { time: T0 + 2 * STEP_MS, kind: 'rise', value: CPU_EVENT.rise + 2 },
    ])
  })

  it('does not emit a fall event when a close at CPU_EVENT.fall is followed by one below it', () => {
    const atBoundary = [
      candle(0, CPU_EVENT.rise),
      candle(1, CPU_EVENT.rise + 1),
      candle(2, CPU_EVENT.rise + 2),
      candle(3, CPU_EVENT.fall),
      candle(4, CPU_EVENT.fall - 1),
    ]
    expect(inferEvents(atBoundary, [], null, true, null)).toEqual([
      { time: T0 + 2 * STEP_MS, kind: 'rise', value: CPU_EVENT.rise + 2 },
    ])
  })

  it('resets the cool streak on a close between fall and rise', () => {
    const interrupted = [candle(0, 80), candle(1, 80), candle(2, 80), candle(3, 70), candle(4, 77), candle(5, 70)]
    expect(inferEvents(interrupted, [], null, true, null)).toEqual([
      { time: T0 + 2 * STEP_MS, kind: 'rise', value: 80 },
    ])

    const recovered = [candle(0, 80), candle(1, 80), candle(2, 80), candle(3, 70), candle(4, 70)]
    expect(inferEvents(recovered, [], null, true, null)).toEqual([
      { time: T0 + 4 * STEP_MS, kind: 'fall', value: 70 },
      { time: T0 + 2 * STEP_MS, kind: 'rise', value: 80 },
    ])
  })

  it('emits one high-mem event per episode at its peak bucket', () => {
    const mem: Slot[] = [
      candle(0, 80, 85),
      candle(1, 80, 90),
      candle(2, 80, 96),
      candle(3, 80, 93),
      candle(4, 80, 89),
      candle(5, 80, 92),
      candle(6, 80, 98),
      candle(7, 80, 80),
    ]
    expect(inferEvents([], mem, 100, true, null)).toEqual([
      { time: T0 + 6 * STEP_MS, kind: 'high-mem', value: 98 },
      { time: T0 + 2 * STEP_MS, kind: 'high-mem', value: 96 },
    ])
  })

  it('ends a high-mem run at an empty slot and emits a run open at the end', () => {
    const withGap: Slot[] = [
      candle(0, 80, 91),
      candle(1, 80, 95),
      empty(2),
      candle(3, 80, 94),
      candle(4, 80, 80),
    ]
    expect(inferEvents([], withGap, 100, true, null)).toEqual([
      { time: T0 + 3 * STEP_MS, kind: 'high-mem', value: 94 },
      { time: T0 + 1 * STEP_MS, kind: 'high-mem', value: 95 },
    ])

    const openAtEnd: Slot[] = [candle(0, 80, 80), candle(1, 80, 92), candle(2, 80, 97), candle(3, 80, 93)]
    expect(inferEvents([], openAtEnd, 100, true, null)).toEqual([
      { time: T0 + 2 * STEP_MS, kind: 'high-mem', value: 97 },
    ])
  })

  it('emits a gap event for a run of empty buckets between samples', () => {
    const slots = [candle(0, 20), empty(1), empty(2), empty(3), candle(4, 25)]

    expect(inferEvents(slots, [], null, true, null)).toEqual([
      { time: T0 + STEP_MS, kind: 'gap', buckets: 3, minutes: 15 },
    ])
  })

  it('emits an offline event when not online using lastSeen or the current clock', () => {
    const lastSeen = T0 + 10 * STEP_MS
    expect(inferEvents([], [], null, false, lastSeen)).toEqual([
      { time: lastSeen, kind: 'offline' },
    ])

    vi.useFakeTimers()
    const now = Date.parse('2026-06-15T06:00:00Z')
    vi.setSystemTime(now)
    expect(inferEvents([], [], null, false, null)).toEqual([
      { time: now, kind: 'offline' },
    ])
  })
})

describe('rangeStats', () => {
  it('reports full coverage when every slot in a completed range has data', () => {
    const slots: Slot[] = [
      { time: T0 / 1000, open: 10, high: 20, low: 5, close: 15, avg: 10 },
      { time: T0 / 1000 + STEP, open: 15, high: 30, low: 12, close: 25, avg: 20 },
      { time: T0 / 1000 + 2 * STEP, open: 25, high: 40, low: 20, close: 35, avg: 30 },
      { time: T0 / 1000 + 3 * STEP, open: 35, high: 50, low: 30, close: 40, avg: 40 },
    ]
    const completed = rangeStats(slots, STEP, T0 + 4 * STEP_MS)
    expect(completed).toEqual({
      low: 5,
      high: 50,
      avg: 25,
      p95: 40,
      open: 10,
      close: 40,
      change: 30,
      changePct: 300,
      coverage: 1,
    })

    // While the newest slot is still filling, coverage stays 1 and every other stat still includes it.
    const filling = rangeStats(slots, STEP, T0 + 3 * STEP_MS + 60_000)
    expect(filling).toEqual(completed)
  })

  it('ignores an empty newest slot while it is still filling, and counts it once completed', () => {
    const slots: Slot[] = [
      { time: T0 / 1000, open: 20, high: 25, low: 15, close: 22, avg: 20 },
      { time: T0 / 1000 + STEP, open: 22, high: 35, low: 20, close: 30, avg: 30 },
      { time: T0 / 1000 + 2 * STEP, open: 30, high: 45, low: 28, close: 40, avg: 40 },
      empty(3),
    ]

    const filling = rangeStats(slots, STEP, T0 + 3 * STEP_MS + 60_000)
    expect(filling).toEqual({
      low: 15,
      high: 45,
      avg: 30,
      p95: 40,
      open: 20,
      close: 40,
      change: 20,
      changePct: 100,
      coverage: 1,
    })

    const completed = rangeStats(slots, STEP, T0 + 4 * STEP_MS)
    expect(completed?.coverage).toBe(0.75)
  })

  it('counts a gap in the middle and drops a filling newest slot from both counts', () => {
    const withEmptyTip: Slot[] = [candle(0, 20), empty(1), candle(2, 40), empty(3)]
    expect(rangeStats(withEmptyTip, STEP, T0 + 3 * STEP_MS + 60_000)?.coverage).toBeCloseTo(2 / 3)

    const withFilledTip: Slot[] = [
      candle(0, 20),
      empty(1),
      candle(2, 40),
      { time: T0 / 1000 + 3 * STEP, open: 40, high: 95, low: 10, close: 60, avg: 60 },
    ]
    const whileFilling = rangeStats(withFilledTip, STEP, T0 + 3 * STEP_MS + 60_000)
    expect(whileFilling).toEqual({
      low: 10,
      high: 95,
      avg: 40,
      p95: 60,
      open: 20,
      close: 60,
      change: 40,
      changePct: 200,
      coverage: 2 / 3,
    })

    const onceCompleted = rangeStats(withFilledTip, STEP, T0 + 4 * STEP_MS)
    expect(onceCompleted?.coverage).toBe(0.75)
  })

  it('returns null coverage with unchanged stats when only the filling slot exists', () => {
    const slots: Slot[] = [{ time: T0 / 1000, open: 20, high: 40, low: 10, close: 30, avg: 25 }]

    expect(rangeStats(slots, STEP, T0 + 60_000)).toEqual({
      low: 10,
      high: 40,
      avg: 25,
      p95: 25,
      open: 20,
      close: 30,
      change: 10,
      changePct: 50,
      coverage: null,
    })

    vi.useFakeTimers()
    vi.setSystemTime(T0 + 60_000)
    expect(rangeStats(slots, STEP)?.coverage).toBeNull()
  })
})
