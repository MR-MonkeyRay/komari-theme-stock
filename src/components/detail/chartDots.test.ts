import type { UTCTimestamp } from 'lightweight-charts'
import { describe, expect, it } from 'vitest'
import { DOT_MARKER_SIZE, isolatedMarkers, isolatedPoints } from './chartDots'

const ts = (t: number) => t as UTCTimestamp

describe('isolatedPoints', () => {
  it('returns nothing for empty input', () => {
    expect(isolatedPoints([])).toEqual([])
  })

  it('returns the lone point of a single-point series', () => {
    expect(isolatedPoints([{ time: 100, value: 42 }])).toEqual([{ time: 100, value: 42 }])
  })

  it('returns nothing when every entry is a gap', () => {
    expect(isolatedPoints([{ time: 100 }])).toEqual([])
    expect(isolatedPoints([{ time: 100 }, { time: 160 }, { time: 220 }])).toEqual([])
  })

  it('finds a middle singleton surrounded by gaps', () => {
    const pts = [
      { time: 1, value: 10 },
      { time: 2, value: 20 },
      { time: 3 },
      { time: 4, value: 40 },
      { time: 5 },
      { time: 6, value: 60 },
      { time: 7, value: 70 },
    ]
    expect(isolatedPoints(pts)).toEqual([{ time: 4, value: 40 }])
  })

  it('finds leading and trailing singletons next to gaps', () => {
    expect(isolatedPoints([{ time: 1, value: 10 }, { time: 2 }, { time: 3, value: 30 }, { time: 4, value: 40 }])).toEqual([{ time: 1, value: 10 }])
    expect(isolatedPoints([{ time: 1, value: 10 }, { time: 2, value: 20 }, { time: 3 }, { time: 4, value: 40 }])).toEqual([{ time: 4, value: 40 }])
    expect(isolatedPoints([{ time: 1, value: 10 }, { time: 2 }, { time: 3, value: 30 }])).toEqual([
      { time: 1, value: 10 },
      { time: 3, value: 30 },
    ])
  })

  it('does not treat a run of two adjacent samples as isolated', () => {
    expect(isolatedPoints([{ time: 1, value: 10 }, { time: 2, value: 20 }])).toEqual([])
    expect(isolatedPoints([{ time: 1 }, { time: 2, value: 20 }, { time: 3, value: 30 }, { time: 4 }])).toEqual([])
  })

  it('treats zero as a value and preserves alternating singletons', () => {
    const pts = [{ time: 1 }, { time: 2, value: 0 }, { time: 3 }, { time: 4, value: 5 }, { time: 5 }]
    expect(isolatedPoints(pts)).toEqual([
      { time: 2, value: 0 },
      { time: 4, value: 5 },
    ])
  })
})

describe('isolatedMarkers', () => {
  it('builds atPriceMiddle circle markers at each isolated point value with the given color', () => {
    const pts = [{ time: ts(10), value: 12.5 }, { time: ts(20) }, { time: ts(30), value: 30 }, { time: ts(40), value: 40 }]
    expect(isolatedMarkers(pts, '#4d8dff')).toEqual([
      {
        time: ts(10),
        position: 'atPriceMiddle',
        price: 12.5,
        shape: 'circle',
        color: '#4d8dff',
        size: DOT_MARKER_SIZE,
      },
    ])
  })
})
