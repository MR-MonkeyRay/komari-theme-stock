import { describe, expect, it } from 'vitest'
import type { PingHistory } from './api'
import { buildPingLines, lossText, ms, PING_SLOTS } from './ping'
import type { PingTask } from './types'

const STEP = 300
const STEP_MS = STEP * 1000
const T0 = Date.parse('2026-06-15T00:00:00Z')

function makeTask(id: number, name: string): PingTask {
  return { id, name, weight: 0, type: 'icmp', interval: 60, clients: null }
}

function makeLine(entries: { index: number; avg?: number; min?: number; max?: number; loss?: number }[]) {
  const avg = new Map<number, number>()
  const min = new Map<number, number>()
  const max = new Map<number, number>()
  const loss = new Map<number, number>()
  for (const e of entries) {
    const t = T0 + e.index * STEP_MS
    if (e.avg !== undefined) avg.set(t, e.avg)
    if (e.min !== undefined) min.set(t, e.min)
    if (e.max !== undefined) max.set(t, e.max)
    if (e.loss !== undefined) loss.set(t, e.loss)
  }
  return { avg, min, max, loss }
}

function makeHistory(overrides: Partial<PingHistory> = {}): PingHistory {
  return {
    range: '6h',
    interval: STEP,
    start: T0,
    end: T0 + 2 * STEP_MS,
    lines: new Map(),
    retainedFrom: null,
    ...overrides,
  }
}

describe('buildPingLines', () => {
  it('aligns tasks on one bucket grid, trims leading empty buckets and maps negative probes to null', () => {
    const history = makeHistory({
      // Unaligned start floors down to T0.
      start: T0 + 45_000,
      end: T0 + 4 * STEP_MS,
      lines: new Map([
        [
          '1',
          makeLine([
            { index: 2, avg: 12.5, min: 11, max: 15, loss: 0 },
            // Komari uses -1 when every probe in the bucket is lost.
            { index: 3, avg: -1, min: -1, max: -1, loss: 1 },
          ]),
        ],
        [
          '2',
          makeLine([
            { index: 1, avg: 0, min: 0, max: 0, loss: 0 },
            { index: 3, avg: 40, min: 35, max: 50, loss: 0.25 },
          ]),
        ],
      ]),
    })

    const tasks = [makeTask(1, 'Cloudflare'), makeTask(2, 'Tokyo'), makeTask(3, 'Missing')]
    const slots = new Map([
      ['1', 2],
      ['2', 5],
    ])

    const lines = buildPingLines(history, tasks, slots)
    expect(PING_SLOTS).toBe(6)
    expect(lines.map((l) => ({ id: l.id, name: l.name, slot: l.slot }))).toEqual([
      { id: '1', name: 'Cloudflare', slot: 2 },
      { id: '2', name: 'Tokyo', slot: 5 },
      { id: '3', name: 'Missing', slot: 0 },
    ])

    // Bucket 0 is empty across all tasks and trimmed; bucket 4 is trailing empty and kept.
    const expectedTimes = [1, 2, 3, 4].map((i) => T0 / 1000 + i * STEP)
    for (const line of lines) {
      expect(line.points.map((p) => p.time)).toEqual(expectedTimes)
    }

    expect(lines[0].points).toEqual([
      { time: expectedTimes[0], avg: null, min: null, max: null, loss: null },
      { time: expectedTimes[1], avg: 12.5, min: 11, max: 15, loss: 0 },
      { time: expectedTimes[2], avg: null, min: null, max: null, loss: 1 },
      { time: expectedTimes[3], avg: null, min: null, max: null, loss: null },
    ])
    expect(lines[1].points[0]).toEqual({ time: expectedTimes[0], avg: 0, min: 0, max: 0, loss: 0 })
    expect(lines[2].points.every((p) => p.avg === null && p.loss === null)).toBe(true)
  })

  it('keeps a leading bucket that recorded 100% probe loss even when avg is -1', () => {
    const history = makeHistory({
      lines: new Map([['1', makeLine([{ index: 1, avg: -1, min: -1, max: -1, loss: 1 }])]]),
    })

    const [line] = buildPingLines(history, [makeTask(1, 'Probe')], new Map([['1', 0]]))
    expect(line.points).toEqual([
      { time: T0 / 1000 + STEP, avg: null, min: null, max: null, loss: 1 },
      { time: T0 / 1000 + 2 * STEP, avg: null, min: null, max: null, loss: null },
    ])
  })

  it('returns empty point lists when no task has data or the window is empty', () => {
    const emptyHistory = makeHistory()
    const lines = buildPingLines(emptyHistory, [makeTask(1, 'Probe')], new Map())
    expect(lines).toEqual([{ id: '1', name: 'Probe', slot: 0, points: [] }])

    const inverted = makeHistory({ start: T0 + STEP_MS, end: T0 })
    expect(buildPingLines(inverted, [makeTask(1, 'Probe')], new Map())[0].points).toEqual([])
    expect(buildPingLines(emptyHistory, [], new Map())).toEqual([])
  })
})

describe('ms', () => {
  it('formats sub-10ms with one decimal, 10ms+ as integers and missing values as a dash', () => {
    expect(ms(null)).toBe('—')
    expect(ms(undefined)).toBe('—')
    expect(ms(Number.NaN)).toBe('—')
    expect(ms(Number.POSITIVE_INFINITY)).toBe('—')
    expect(ms(0)).toBe('0.0')
    expect(ms(3.46)).toBe('3.5')
    expect(ms(9.94)).toBe('9.9')
    expect(ms(10)).toBe('10')
    expect(ms(42.6)).toBe('43')
    expect(ms(125.2)).toBe('125')
  })
})

describe('lossText', () => {
  it('formats zero, tiny non-zero, fractional and integer packet loss percentages', () => {
    expect(lossText(-1)).toBe('0%')
    expect(lossText(0)).toBe('0%')
    expect(lossText(0.001)).toBe('<0.1%')
    expect(lossText(0.099)).toBe('<0.1%')
    expect(lossText(0.1)).toBe('0.1%')
    expect(lossText(0.44)).toBe('0.4%')
    expect(lossText(0.94)).toBe('0.9%')
    expect(lossText(0.95)).toBe('1%')
    expect(lossText(2.6)).toBe('3%')
    expect(lossText(12.4)).toBe('12%')
    expect(lossText(100)).toBe('100%')
  })
})
