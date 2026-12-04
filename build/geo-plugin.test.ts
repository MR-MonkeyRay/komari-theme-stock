import { describe, expect, it } from 'vitest'
import { geoPlugin } from './geo-plugin.ts'

const plugin = geoPlugin()

function loadVirtual<T>(id: string): T {
  const hook = typeof plugin.load === 'function' ? plugin.load : plugin.load?.handler
  if (!hook) throw new Error('geoPlugin missing load hook')
  const rawId = '\0' + id
  const out = hook.call({} as never, rawId, { rawId, attributes: {} })
  if (typeof out !== 'string' || !out.startsWith('export default ')) {
    throw new Error(`unexpected module output for ${id}`)
  }
  return JSON.parse(out.slice('export default '.length)) as T
}

const worldMap = loadVirtual<{
  svg: string
  width: number
  height: number
  pins: Record<string, [number, number]>
}>('virtual:geo/world-map')

const countries = loadVirtual<Record<string, string>>('virtual:geo/countries')

describe('geoPlugin', () => {
  it('emits the precomputed world map SVG and viewBox dimensions', () => {
    expect(worldMap.width).toBe(91)
    expect(worldMap.height).toBe(46)
    expect(worldMap.svg.startsWith('<svg aria-hidden="true"')).toBe(true)
  })

  it('emits projected pins inside the viewBox and omits pinless countries', () => {
    expect(worldMap.pins.HK[0]).toBeCloseTo(76, 3)
    expect(worldMap.pins.HK[1]).toBeCloseTo(21.651, 3)
    for (const code of ['GB', 'US', 'DE']) {
      const pin = worldMap.pins[code]
      expect(pin).toHaveLength(2)
      expect(Number.isFinite(pin[0])).toBe(true)
      expect(Number.isFinite(pin[1])).toBe(true)
      expect(pin[0]).toBeGreaterThanOrEqual(0)
      expect(pin[0]).toBeLessThanOrEqual(worldMap.width)
      expect(pin[1]).toBeGreaterThanOrEqual(0)
      expect(pin[1]).toBeLessThanOrEqual(worldMap.height)
    }
    expect(worldMap.pins.AQ).toBeUndefined()
  })

  it('emits ISO2-to-continent entries for virtual:geo/countries', () => {
    expect(countries.HK).toBe('AS')
    expect(countries.GB).toBe('EU')
    expect(countries.US).toBe('NA')
  })
})
