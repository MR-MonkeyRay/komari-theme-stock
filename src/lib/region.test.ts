import { describe, expect, it, vi } from 'vitest'

vi.mock('virtual:geo/countries', () => ({
  default: {
    HK: 'AS',
    US: 'NA',
    GB: 'EU',
    AQ: 'AN',
  },
}))

vi.mock('../i18n', () => ({
  default: { t: (key: string) => key },
}))

import { regionCode, regionInfo } from './region'

describe('regionCode', () => {
  it('parses flag emojis and plain ISO2 codes', () => {
    expect(regionCode('🇭🇰')).toBe('HK')
    expect(regionCode(' us ')).toBe('US')
    expect(regionCode('UK')).toBe('GB')
    expect(regionCode('🇬🇧')).toBe('GB')
  })

  it('returns null for missing or non-ISO inputs', () => {
    expect(regionCode(undefined)).toBeNull()
    expect(regionCode('')).toBeNull()
    expect(regionCode('Tokyo')).toBeNull()
  })
})

describe('regionInfo', () => {
  it('resolves known countries from the virtual continent table', () => {
    expect(regionInfo('🇭🇰', 'en')).toEqual({ code: 'HK', continent: 'AS', name: 'Hong Kong' })
    expect(regionInfo('UK', 'en')).toEqual({ code: 'GB', continent: 'EU', name: 'UK' })
    expect(regionInfo('🇦🇶', 'en')).toEqual({ code: 'AQ', continent: 'AN', name: 'Antarctica' })
  })

  it('falls back to OT for unknown or unparsed regions', () => {
    expect(regionInfo('ZZ', 'en')).toEqual({ code: 'ZZ', continent: 'OT', name: 'ZZ' })
    expect(regionInfo('Custom', 'en')).toEqual({ code: null, continent: 'OT', name: 'Custom' })
    expect(regionInfo('', 'en')).toEqual({ code: null, continent: 'OT', name: 'continent.OT' })
  })
})
