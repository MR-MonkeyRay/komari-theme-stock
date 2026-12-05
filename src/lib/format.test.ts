import { beforeEach, describe, expect, it, vi } from 'vitest'

const t = vi.hoisted(() =>
  vi.fn((key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key)),
)

// format.ts pulls in ../i18n, which starts i18next's browser detector and touches document.
vi.mock('../i18n', () => ({
  default: { t },
  currentLanguage: () => 'en',
}))

import { ago, sizeParts, unitTint } from './format'

const NOW = Date.parse('2026-06-15T12:00:00Z')
const expected = (wrap: 'format.ago' | 'format.agoShort', unit: string, n: number) =>
  `${wrap}:${JSON.stringify({ t: `${unit}:${JSON.stringify({ n })}` })}`

beforeEach(() => {
  t.mockClear()
})

describe('ago', () => {
  it('returns a dash for null', () => {
    expect(ago(null, NOW)).toBe('—')
    expect(t).not.toHaveBeenCalled()
  })

  it('formats ages in seconds, minutes, hours and days', () => {
    expect(ago(NOW + 5_000, NOW)).toBe(expected('format.ago', 'format.ageSeconds', 0))
    expect(ago(NOW - 45_000, NOW)).toBe(expected('format.ago', 'format.ageSeconds', 45))
    expect(ago(NOW - 9 * 60_000, NOW)).toBe(expected('format.ago', 'format.ageMinutes', 9))
    expect(ago(NOW - 5 * 3_600_000, NOW)).toBe(expected('format.ago', 'format.ageHours', 5))
    expect(ago(NOW - 3 * 86_400_000, NOW)).toBe(expected('format.ago', 'format.ageDays', 3))
  })

  it('uses the short key when requested', () => {
    expect(ago(NOW - 9 * 60_000, NOW, true)).toBe(expected('format.agoShort', 'format.ageMinutes', 9))
  })

  it('switches unit keys at the 60s, 3600s and 86400s boundaries', () => {
    const cases: [number, string, number][] = [
      [59, 'format.ageSeconds', 59],
      [60, 'format.ageMinutes', 1],
      [3_599, 'format.ageMinutes', 59],
      [3_600, 'format.ageHours', 1],
      [86_399, 'format.ageHours', 23],
      [86_400, 'format.ageDays', 1],
    ]
    for (const [sec, key, n] of cases) {
      t.mockClear()
      expect(ago(NOW - sec * 1_000, NOW)).toBe(expected('format.ago', key, n))
      expect(t).toHaveBeenNthCalledWith(1, key, { n })
      expect(t).toHaveBeenNthCalledWith(2, 'format.ago', { t: `${key}:${JSON.stringify({ n })}` })
    }
  })
})

describe('unitTint', () => {
  it('names the unit, and only a sum slides in lightness', () => {
    expect(unitTint(sizeParts(1.5 * 1024 ** 2, true))).toEqual({ className: 'unit-m' })
    const sum = unitTint(sizeParts(32 * 1024 ** 3, false, true), true)
    expect(sum.className).toBe('unit-g by-mag')
    expect(sum.style).toEqual({ '--u-pos': '0.500' })
  })

  it('keeps bytes plain and places a figure inside its unit from 0 to 1', () => {
    expect(unitTint(sizeParts(512, false, true), true)).toEqual({ className: 'unit-b' })
    expect(unitTint(['1.00', 'K'], true).style).toEqual({ '--u-pos': '0.000' })
    expect(unitTint(['1023.0', 'K'], true).style).toEqual({ '--u-pos': '1.000' })
    expect(unitTint(null, true)).toEqual({})
  })
})
