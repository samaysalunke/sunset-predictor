import { memo, useId, useMemo, useState } from 'react'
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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Dark-tile geographic map showing the 240 km sunset/sunrise light corridor and compass bearing. */
export const CorridorMap = memo(function CorridorMap({ place, evening }: { place: Place; evening: Evening }) {
  const az = evening.events.azimuth
  const isRise = evening.mode === 'sunrise'
  const beamId = useId()
  const [failedTiles, setFailedTiles] = useState(0)

  const { tiles, points, rayPath, pxPerKm, badgeCorner } = useMemo(() => {
    const raw = DIST.map((d) => destination(place.lat, place.lon, az, d))
    // Unwrap longitudes relative to origin so antimeridian crossings stay contiguous.
    let prevLon = raw[0].lon
    const geo = raw.map((g) => {
      let lon = g.lon
      while (lon - prevLon > 180) lon -= 360
      while (lon - prevLon < -180) lon += 360
      prevLon = lon
      return { lat: g.lat, lon }
    })

    // Pick the largest integer zoom where the full 240 km ray fits with generous margins.
    let z = 4
    for (let cand = 8; cand >= 4; cand--) {
      const a = mercator(geo[0].lat, geo[0].lon, cand)
      const b = mercator(geo[geo.length - 1].lat, geo[geo.length - 1].lon, cand)
      if (Math.abs(b.x - a.x) <= W - 120 && Math.abs(b.y - a.y) <= H - 84) {
        z = cand
        break
      }
    }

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
    const totalPx = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y)

    // Place compass badge in whichever corner stays clearest of the origin and 240 km endpoints.
    const corners: { id: string; cx: number; cy: number }[] = [
      { id: 'tr', cx: W - 64, cy: 32 },
      { id: 'tl', cx: 64, cy: 32 },
      { id: 'br', cx: W - 64, cy: H - 32 },
      { id: 'bl', cx: 64, cy: H - 32 },
    ]
    const bestCorner = corners.reduce((best, c) => {
      const score = Math.min(
        Math.hypot(c.cx - pts[0].x, c.cy - pts[0].y),
        Math.hypot(c.cx - pts[pts.length - 1].x, c.cy - pts[pts.length - 1].y),
      )
      return score > best.score ? { id: c.id, score } : best
    }, { id: 'tr', score: -1 }).id

    return { tiles: tileList, points: pts, rayPath: path, pxPerKm: totalPx / 240, badgeCorner: bestCorner }
  }, [place.lat, place.lon, az, evening.corridor])

  const first = points[0]
  const last = points[points.length - 1]
  const len = Math.max(1, Math.hypot(last.x - first.x, last.y - first.y))
  const ux = (last.x - first.x) / len
  const uy = (last.y - first.y) / len
  const nx = -uy
  const ny = ux

  return (
    <div className="map-card">
      <div className="map-stage">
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
              onError={(e) => {
                e.currentTarget.style.display = 'none'
                setFailedTiles((n) => n + 1)
              }}
              style={{
                left: `${(t.left / W) * 100}%`,
                top: `${(t.top / H) * 100}%`,
                width: `calc(${(TILE / W) * 100}% + 0.5px)`,
                height: `calc(${(TILE / H) * 100}% + 0.5px)`,
              }}
            />
          ))}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="map-overlay" role="img" aria-label={`240 km light path toward ${isRise ? 'sunrise' : 'sunset'} (${compass(az)}, ${Math.round(az)}°)`}>
          <defs>
            <linearGradient id={beamId} x1={first.x} y1={first.y} x2={last.x} y2={last.y} gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.88" />
              <stop offset="55%" stopColor={evening.accent} stopOpacity="0.95" />
              <stop offset="100%" stopColor="#ffd36b" stopOpacity="1" />
            </linearGradient>
          </defs>
          {/* Subtle distance rings keep the map legible even if offline tiles fail */}
          {[60, 120, 240].map((km) => (
            <circle key={km} cx={first.x} cy={first.y} r={km * pxPerKm} className="map-ring" />
          ))}
          <path d={rayPath} className="map-beam-glow" stroke={`url(#${beamId})`} />
          <path d={rayPath} className="map-beam" stroke={`url(#${beamId})`} />
          {points.map((p, i) => {
            const total = 1 - (1 - p.low) * (1 - p.mid) * (1 - p.high)
            const showLabel = i === 0 || i === 2 || i === 5
            let lx = p.x
            let ly = p.y
            if (i === 0) { lx = p.x - ux * 18; ly = p.y - uy * 16 + 4 }
            else if (i === 5) { lx = p.x + ux * 24; ly = p.y + uy * 18 + 4 }
            else { lx = p.x + nx * 16; ly = p.y + ny * 16 + 4 }
            lx = clamp(lx, 30, W - 30)
            ly = clamp(ly, 18, H - 10)
            return (
              <g key={p.km}>
                {total > 0.08 && (
                  <circle cx={p.x} cy={p.y} r={8 + total * 14} className="map-cloud-halo" style={{ fillOpacity: 0.1 + total * 0.25 }} />
                )}
                <circle cx={p.x} cy={p.y} r={i === 0 ? 5.5 : i === 5 ? 4.5 : 3.5} className={i === 0 ? 'map-origin' : 'map-node'} />
                {showLabel && (
                  <text x={lx} y={ly} textAnchor="middle" className={i === 0 ? 'map-label origin' : 'map-label'}>
                    {i === 0 ? 'You' : `${p.km} km`}
                  </text>
                )}
              </g>
            )
          })}
        </svg>

        <div className={`compass-badge ${badgeCorner}`} aria-hidden="true">
          <svg viewBox="0 0 44 44" width="34" height="34">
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
      <p className="map-credit">
        240 km light path toward {isRise ? 'sunrise' : 'sunset'}
        {failedTiles >= tiles.length ? ' · Distance rings shown (offline)' : ' · Map © CARTO / OpenStreetMap'}
      </p>
    </div>
  )
})
