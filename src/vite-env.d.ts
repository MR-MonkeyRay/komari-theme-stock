/// <reference types="vite/client" />

declare module 'virtual:geo/countries' {
  /** ISO2 -> continent */
  const countries: Record<string, string>
  export default countries
}

declare module 'virtual:geo/world-map' {
  /** Precomputed dotted-map SVG, viewBox size, and ISO2 -> [x, y] pins */
  const map: {
    svg: string
    width: number
    height: number
    pins: Record<string, [number, number]>
  }
  export default map
}
