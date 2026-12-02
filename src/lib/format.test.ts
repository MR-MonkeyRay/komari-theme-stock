import { describe, expect, it, vi } from 'vitest'

// format.ts pulls in ../i18n, which starts i18next's browser detector and touches document.
vi.mock('../i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  },
  currentLanguage: () => 'en',
}))

import { ago } from './format'

const NOW = Date.parse('2026-06-15T12:00:00Z')

describe('ago', () => {
  it('returns a dash for null', () => {
    expect(ago(null, NOW)).toBe('—')
  })

  it('formats ages in seconds, minutes, hours and days', () => {
    expect(ago(NOW + 5_000, NOW)).toBe('format.ago:{"t":"0s"}')
    expect(ago(NOW - 45_000, NOW)).toBe('format.ago:{"t":"45s"}')
    expect(ago(NOW - 9 * 60_000, NOW)).toBe('format.ago:{"t":"9m"}')
    expect(ago(NOW - 5 * 3_600_000, NOW)).toBe('format.ago:{"t":"5h"}')
    expect(ago(NOW - 3 * 86_400_000, NOW)).toBe('format.ago:{"t":"3d"}')
  })

  it('uses the short key when requested', () => {
    expect(ago(NOW - 9 * 60_000, NOW, true)).toBe('format.agoShort:{"t":"9m"}')
  })
})
