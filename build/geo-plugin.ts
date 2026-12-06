import { createRequire } from 'node:module'
import DottedMap from 'dotted-map'
import type { Plugin } from 'vite'
import type { Countries } from 'world-countries'

const countries = createRequire(import.meta.url)('world-countries/countries.json') as Countries

// Build-time Vite plugin that extracts compact geographic assets from `world-countries` and `dotted-map`
// so neither library is shipped to the browser:
// - `virtual:geo/countries`: `{ [ISO2]: ContinentCode }` (localized country names come from `Intl.DisplayNames`)
// - `virtual:geo/world-map`: pre-rendered dotted SVG map, viewBox dimensions, and projected `[x, y]` country pins

const COUNTRIES_ID = 'virtual:geo/countries'
const MAP_ID = 'virtual:geo/world-map'

const round = (n: number) => Math.round(n * 1000) / 1000

function continentOf(region: string, subregion: string): string {
  switch (region) {
    case 'Asia':
      return 'AS'
    case 'Europe':
      return 'EU'
    case 'Africa':
      return 'AF'
    case 'Oceania':
      return 'OC'
    case 'Antarctic':
      return 'AN'
    case 'Americas':
      return subregion === 'South America' ? 'SA' : 'NA'
    default:
      return 'OT'
  }
}

export function geoPlugin(): Plugin {
  return {
    name: 'komari-theme-geo',
    resolveId(id) {
      if (id === COUNTRIES_ID || id === MAP_ID) return '\0' + id
    },
    load(id) {
      if (id === '\0' + COUNTRIES_ID) {
        const table: Record<string, string> = {}
        for (const c of countries) table[c.cca2] = continentOf(c.region, c.subregion)
        return `export default ${JSON.stringify(table)}`
      }
      if (id === '\0' + MAP_ID) {
        const map = new DottedMap({ height: 46, grid: 'diagonal' })
        const svg = map
          .getSVG({ shape: 'circle', radius: 0.24, color: 'currentColor', backgroundColor: 'transparent' })
          .replace('<svg ', '<svg aria-hidden="true" preserveAspectRatio="xMidYMid meet" ')
        const { width, height } = map.image
        const pins: Record<string, [number, number]> = {}
        for (const c of countries) {
          const [lat, lng] = c.latlng ?? []
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
          const pin = map.getPin({ lat, lng })
          if (pin) pins[c.cca2] = [round(pin.x), round(pin.y)]
        }
        return `export default ${JSON.stringify({ svg, width, height, pins })}`
      }
    },
  }
}
