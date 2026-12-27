import { memo } from 'react'
import { DIST, KR, LAYERS, coverAt, type Evening } from './model'
import { REFRACTION, SUNSET_ELEV } from './solar'

const W = 960, H = 330, L = 46, B = 34, TOP = 12
const KM = 250
const x = (km: number) => L + (km / KM) * (W - L - 10)
const y = (h: number) => TOP + (1 - h / 10.8) * (H - TOP - B)
const EDGES = [0, 12, 42, 85, 140, 205, KM]

/** Side view from you (left) toward the sunset (right), heights measured from your own horizontal ground. */
export const CorridorChart = memo(function CorridorChart({ evening }: { evening: Evening }) {
  const c = evening.corridor
  const RAD = Math.PI / 180
  // Curved earth is flattened, so straight light appears as a curve.
  const ray = (h0: number, deg: number) => {
    const pts: string[] = []
    for (let d = 0; d <= KM; d += 5) {
      const h = h0 + d * Math.tan(deg * RAD) + (d * d) / (2 * KR)
      if (h > 11.4) break
      pts.push(`${x(d).toFixed(1)},${y(Math.max(h, 0)).toFixed(1)}`)
    }
    return pts.join(' ')
  }
  const depression = -(evening.stateAt(evening.peak.from + (evening.peak.to - evening.peak.from) / 2).elev + REFRACTION)
  const blocked = evening.metrics.horizon < 0.45
  const summary = LAYERS.map((l) => `${l.name} cloud ${DIST.map((d) => `${Math.round(coverAt(c, l.name, d) * 100)}% at ${d} km`).join(', ')}`).join('; ')
  return (
    <figure className="corridor">
      <div className="scroller" tabIndex={0} role="group" aria-label="Light corridor diagram, scrollable">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Side view toward the sunset. ${summary}.`}>
          {[0, 3, 6, 9].map((h) => (
            <g key={h}>
              <line x1={L} x2={W - 10} y1={y(h)} y2={y(h)} className="grid" />
              <text x={L - 8} y={y(h) + 4} textAnchor="end">{h} km</text>
            </g>
          ))}
          {LAYERS.map((l) => DIST.map((d, i) => {
            const cover = c[i][l.name]
            const left = x(EDGES[i]) + 1.5
            const width = x(EDGES[i + 1]) - x(EDGES[i]) - 3
            const height = y(l.base) - y(l.top)
            return (
              <g key={l.name + d}>
                <rect x={left} y={y(l.top)} width={width} height={height} rx={5} className="cell" style={{ fillOpacity: 0.05 + cover * 0.68 }} />
                <text x={left + width / 2} y={y((l.base + l.top) / 2) + 4} textAnchor="middle" className={cover > 0.55 ? 'on' : 'num'}>
                  {Math.round(cover * 100)}
                </text>
              </g>
            )
          }))}
          <polyline points={ray(0.02, (SUNSET_ELEV + REFRACTION) / 4)} className={blocked ? 'ray direct cut' : 'ray direct'} />
          <polyline points={ray(9, -Math.max(depression, 0.3))} className="ray under" />
          <circle cx={x(0)} cy={y(0)} r={5} className="you" />
          {DIST.map((d) => <text key={d} x={d === 0 ? x(0) : x(d)} y={H - 12} textAnchor={d === 0 ? 'start' : 'middle'}>{d === 0 ? 'You' : `${d} km`}</text>)}
        </svg>
      </div>
      <p className="scroll-hint" aria-hidden="true">Swipe sideways to inspect the full 240 km path →</p>
      <figcaption>
        <span><i className="k direct" />Last direct ray to your eye{blocked ? ' (blocked)' : ''}</span>
        <span><i className="k under" />Light path to high cloud after sunset</span>
        <span><i className="k cell" />Cloud cover, %</span>
      </figcaption>
    </figure>
  )
})
