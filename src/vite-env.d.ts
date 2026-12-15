/// <reference types="vite/client" />

declare module 'virtual:geo/countries' {
  /** Maps ISO 3166-1 alpha-2 country codes to continent codes (`AS`, `EU`, `NA`, `SA`, `OC`, `AF`, `AN`, `OT`). */
  const countries: Record<string, string>
  export default countries
}

declare module 'virtual:geo/world-map' {
  /** Build-time precomputed dotted world map SVG, viewBox dimensions, and ISO2 `[x, y]` pin coordinates. */
  const map: {
    svg: string
    width: number
    height: number
    pins: Record<string, [number, number]>
  }
  export default map
}
