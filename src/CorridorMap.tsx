import { memo, useMemo } from 'react'
import { DIST, type Evening } from './model'
import { destination } from './solar'
import { compass } from './time'
import type { Place } from './weather'

const W = 520
const H = 300
const TILE = 256

function mercator(lat: number, lon: number, zoom: number) {
  const n = 2 ** zoom
  const x = ((lon + 180) / 360) * n * TILE
  const rad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n * TILE
  return { x, y }
}

/** Dark-tile geographic map showing the 240 km sunset/sunrise light corridor and compass bearing. */
export const CorridorMap = memo(function CorridorMap({ place, evening }: { place: Place; evening: Evening }) {
  const az = evening.events.azimuth
  const isRise = evening.mode === 'sunrise'

  const { tiles, points, rayPath } = useMemo(() => {
    const geo = DIST.map((d) => destination(place.lat, place.lon, az, d))
    // Pick zoom so the 240 km ray spans ~65% of the viewport cleanly across latitudes.
    const cosLat = Math.max(0.25, Math.cos((place.lat * Math.PI) / 180))
    const metersPerPxNeeded = 240_000 / (Math.min(W, H) * 0.68)
    const z = Math.max(4, Math.min(8, Math.round(Math.log2((156543.03392 * cosLat) / metersPerPxNeeded))))
    const proj = geo.map((g) => mercator(g.lat, g.lon, z))
    const midX = (proj[0].x + proj[proj.length - 1].x) * 0.5
    const midY = (proj[0].y + proj[proj.length - 1].y) * 0.5
    const ox = midX - W / 2
    const oy = midY - H / 2

    const n = 2 ** z
    const x0 = Math.floor(ox / TILE)
    const x1 = Math.floor((ox + W) / TILE)
    const y0 = Math.max(0, Math.floor(oy / TILE))
    const y1 = Math.min(n - 1, Math.floor((oy + H) / TILE))

    const tileList: { key: string; url: string; left: number; top: number }[] = []
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const wrapX = ((tx % n) + n) % n
        tileList.push({
          key: `${z}/${tx}/${ty}`,
          url: `https://basemaps.cartocdn.com/dark_all/${z}/${wrapX}/${ty}@2x.png`,
          left: tx * TILE - ox,
          top: ty * TILE - oy,
        })
      }
    }

    const pts = proj.map((p, i) => ({
      x: p.x - ox,
      y: p.y - oy,
      km: DIST[i],
      low: evening.corridor[i].low,
      mid: evening.corridor[i].mid,
      high: evening.corridor[i].high,
    }))
    const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    return { tiles: tileList, points: pts, rayPath: path }
  }, [place.lat, place.lon, az, evening.corridor])

  const last = points[points.length - 1]
  const first = points[0]
  const angleRad = Math.atan2(last.y - first.y, last.x - first.x)
  const labelSide = Math.sin(angleRad) > 0 ? -12 : 16

  return (
    <div className="map-card">
      <div className="map-stage" aria-label={`Map showing the 240 km ${isRise ? 'sunrise' : 'sunset'} light corridor toward ${compass(az)} (${Math.round(az)} degrees)`}>
        <div className="map-tiles" aria-hidden="true">
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              width={TILE}
              height={TILE}
              loading="lazy"
              decoding="async"
              style={{ left: `${(t.left / W) * 100}%`, top: `${(t.top / H) * 100}%`, width: `${(TILE / W) * 100}%`, height: `${(TILE / H) * 100}%` }}
            />
          ))}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="map-overlay" role="img" aria-label={`Light path toward ${compass(az)}, ${Math.round(az)}°`}>
          <defs>
            <linearGradient id="corridorBeam" x1={first.x} y1={first.y} x2={last.x} y2={last.y} gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
              <stop offset="55%" stopColor={evening.accent} stopOpacity="0.95" />
              <stop offset="100%" stopColor="#ffd36b" stopOpacity="1" />
            </linearGradient>
          </defs>
          <path d={rayPath} className="map-beam-glow" stroke="url(#corridorBeam)" />
          <path d={rayPath} className="map-beam" stroke="url(#corridorBeam)" />
          {points.map((p, i) => {
            const total = 1 - (1 - p.low) * (1 - p.mid) * (1 - p.high)
            const showLabel = i === 0 || i === 2 || i === 5
            return (
              <g key={p.km}>
                {total > 0.08 && (
                  <circle cx={p.x} cy={p.y} r={8 + total * 14} className="map-cloud-halo" style={{ fillOpacity: 0.1 + total * 0.25 }} />
                )}
                <circle cx={p.x} cy={p.y} r={i === 0 ? 5.5 : i === 5 ? 4.5 : 3.5} className={i === 0 ? 'map-origin' : 'map-node'} />
                {showLabel && (
                  <text x={p.x} y={p.y + (i === 0 ? -11 : labelSide)} textAnchor="middle" className={i === 0 ? 'map-label origin' : 'map-label'}>
                    {i === 0 ? 'You' : `${p.km} km`}
                  </text>
                )}
              </g>
            )
          })}
        </svg>

        <div className="compass-badge" aria-hidden="true">
          <svg viewBox="0 0 44 44" width="38" height="38">
            <circle cx="22" cy="22" r="19" className="compass-ring" />
            <text x="22" y="9" textAnchor="middle" className="compass-n">N</text>
            <g transform={`rotate(${az} 22 22)`}>
              <polygon points="22,7 25,22 19,22" fill={evening.accent} />
              <polygon points="22,37 24.5,22 19.5,22" fill="rgba(255,255,255,0.28)" />
            </g>
            <circle cx="22" cy="22" r="2.2" fill="#fff" />
          </svg>
          <div>
            <strong>{compass(az)}</strong>
            <span>{Math.round(az)}° {isRise ? 'rise' : 'set'}</span>
          </div>
        </div>
      </div>
      <p className="map-credit">240 km light path toward {isRise ? 'sunrise' : 'sunset'} · Map © CARTO / OpenStreetMap</p>
    </div>
  )
})
