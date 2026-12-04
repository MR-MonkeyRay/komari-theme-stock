import worldMap from 'virtual:geo/world-map'

// Loaded lazily by the detail panel. The dotted SVG and per-country pins are precomputed at build time.
const { svg, width, height, pins } = worldMap

export default function WorldMap({ code, online }: { code: string | null; online: boolean }) {
  const pin = code && Object.hasOwn(pins, code) ? pins[code] : undefined
  return (
    // The map's height-to-width ratio, for the CSS that sizes the box to fit it whole.
    <div className="world-map" style={{ '--map-ratio': height / width } as React.CSSProperties}>
      <div className="world-dots" dangerouslySetInnerHTML={{ __html: svg }} />
      {pin && (
        <svg className="world-pins" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <circle className={online ? 'pin-halo' : 'pin-halo is-off'} cx={pin[0]} cy={pin[1]} r="1.6" />
          {/* The pulse means "reporting now"; an offline node keeps a still, grey pin. */}
          {online && <circle className="pin-ring" cx={pin[0]} cy={pin[1]} r="3" />}
          <circle className={online ? 'pin-on' : 'pin-off'} cx={pin[0]} cy={pin[1]} r="1" />
        </svg>
      )}
    </div>
  )
}
