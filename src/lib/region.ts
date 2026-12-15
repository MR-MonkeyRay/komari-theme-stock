import countries from 'virtual:geo/countries'
import i18n from '../i18n'

// Resolves Komari `region` values (regional-indicator flag emojis such as `🇭🇰` or plain ISO2 codes).

/** Continent display order on the board; `'OT'` buckets unrecognized or empty regions. */
export const CONTINENTS = ['AS', 'EU', 'NA', 'SA', 'OC', 'AF', 'AN', 'OT'] as const

export type ContinentCode = (typeof CONTINENTS)[number]

/** Extracts an ISO 3166-1 alpha-2 code from a flag emoji or 2-letter code (`UK` normalizes to `GB`). */
export function regionCode(region: string | undefined): string | null {
  if (!region) return null
  const chars = [...region.trim()]
  if (chars.length === 2 && chars.every((c) => c.codePointAt(0)! >= 0x1f1e6 && c.codePointAt(0)! <= 0x1f1ff)) {
    return chars.map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join('')
  }
  const plain = region.trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(plain)) return plain === 'UK' ? 'GB' : plain
  return null
}

export interface RegionInfo {
  code: string | null
  continent: ContinentCode
  name: string
}

const regionNames = new Map<string, Intl.DisplayNames>()

/** Localized short country/region name via `Intl.DisplayNames`. */
function countryName(code: string, lang: string) {
  let names = regionNames.get(lang)
  if (!names) regionNames.set(lang, (names = new Intl.DisplayNames(lang, { type: 'region', style: 'short', fallback: 'code' })))
  return names.of(code) ?? code
}

/** Resolves ISO2 code, continent bucket, and localized region label in `lang`. */
export function regionInfo(region: string | undefined, lang: string): RegionInfo {
  const code = regionCode(region)
  const continent = code ? countries[code] : undefined
  if (!code || !continent) return { code, continent: 'OT', name: region?.trim() || continentName('OT') }
  return { code, continent: continent as ContinentCode, name: countryName(code, lang) }
}

export function continentName(code: string) {
  return (CONTINENTS as readonly string[]).includes(code) ? i18n.t(`continent.${code as ContinentCode}`) : code
}
