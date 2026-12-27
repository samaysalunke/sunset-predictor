import { memo } from 'react'
import { DIST, GLOW_MIN, KR, LAYERS, coverAt, type Evening } from './model'
import { REFRACTION, SUNSET_ELEV } from './solar'
import { clock } from './time'

const W = 960, H = 330, L = 46, B = 34, TOP = 14
const KM = 250
const x = (km: number) => L + (km / KM) * (W - L - 12)
const y = (h: number) => TOP + (1 - h / 10.8) * (H - TOP - B)
const EDGES = [0, 12, 42, 85, 140, 205, KM]
const LAYER_FILL: Record<string, string> = {
  low: '#8fa4d8',
  mid: '#d5a8d4',
  high: '#ffb88a',
}

/** Side view from you (left) toward the sunset/sunrise (right), heights measured from your own horizontal ground. */
export const CorridorChart = memo(function CorridorChart({ evening }: { evening: Evening }) {
  const c = evening.corridor
  const RAD = Math.PI / 180
  const isRise = evening.mode === 'sunrise'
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
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Side view toward the ${isRise ? 'sunrise' : 'sunset'}. ${summary}.`}>
          <defs>
            <linearGradient id="corridorBg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0a1024" stopOpacity="0.7" />
              <stop offset="100%" stopColor="#1b2646" stopOpacity="0.45" />
            </linearGradient>
          </defs>
          <rect x={L} y={TOP} width={W - L - 12} height={H - TOP - B} rx={10} fill="url(#corridorBg)" />
          {[0, 3, 6, 9].map((h) => (
            <g key={h}>
              <line x1={L} x2={W - 12} y1={y(h)} y2={y(h)} className="grid" />
              <text x={L - 8} y={y(h) + 4} textAnchor="end">{h} km</text>
            </g>
          ))}
          {LAYERS.map((l) => DIST.map((d, i) => {
            const cover = c[i][l.name]
            const left = x(EDGES[i]) + 2
            const width = x(EDGES[i + 1]) - x(EDGES[i]) - 4
            const height = y(l.base) - y(l.top)
            return (
              <g key={l.name + d}>
                <rect
                  x={left} y={y(l.top)} width={width} height={height} rx={7}
                  fill={LAYER_FILL[l.name]}
                  style={{ fillOpacity: 0.06 + cover * 0.68 }}
                />
                <text x={left + width / 2} y={y((l.base + l.top) / 2) + 4} textAnchor="middle" className={cover > 0.52 ? 'on' : 'num'}>
                  {Math.round(cover * 100)}%
                </text>
              </g>
            )
          }))}
          <polyline points={ray(0.02, (SUNSET_ELEV + REFRACTION) / 4)} className={blocked ? 'ray direct cut' : 'ray direct'} />
          <polyline points={ray(9, -Math.max(depression, 0.3))} className="ray under" />
          <circle cx={x(0)} cy={y(0)} r={5.5} className="you" />
          {DIST.map((d) => <text key={d} x={d === 0 ? x(0) : x(d)} y={H - 11} textAnchor={d === 0 ? 'start' : 'middle'}>{d === 0 ? 'You' : `${d} km`}</text>)}
        </svg>
      </div>
      <p className="scroll-hint" aria-hidden="true">Swipe sideways to inspect the full 240 km path →</p>
      <figcaption>
        <span><i className="k direct" />{isRise ? 'First' : 'Last'} direct ray to your eye{blocked ? ' (blocked)' : ''}</span>
        <span><i className="k under" />Underlighting path to high cloud</span>
        <span><i className="k cell" />Cloud cover (low / mid / high)</span>
      </figcaption>
    </figure>
  )
})

/** Compact afterglow intensity curve across twilight. */
export const BurnChart = memo(function BurnChart({ evening, tz, activeTime }: { evening: Evening; tz: string; activeTime?: number }) {
  const pts = evening.burnCurve
  if (pts.length < 2) return null
  const CW = 440, CH = 112, padL = 8, padR = 8, padT = 14, padB = 22
  const t0 = pts[0].t
  const t1 = pts[pts.length - 1].t
  const span = Math.max(1, t1 - t0)
  const maxB = Math.max(0.45, ...pts.map((p) => p.burn))
  const px = (t: number) => padL + ((t - t0) / span) * (CW - padL - padR)
  const py = (b: number) => padT + (1 - b / maxB) * (CH - padT - padB)
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${px(p.t).toFixed(1)},${py(p.burn).toFixed(1)}`).join(' ')
  const area = `${line} L${px(t1).toFixed(1)},${(CH - padB).toFixed(1)} L${px(t0).toFixed(1)},${(CH - padB).toFixed(1)} Z`
  const threshY = py(GLOW_MIN)
  const peakX0 = Math.max(padL, px(evening.peak.from))
  const peakX1 = Math.min(CW - padR, px(evening.peak.to))
  const activeIn = activeTime != null && activeTime >= t0 && activeTime <= t1 ? px(activeTime) : null

  return (
    <div className="burn-chart">
      <div className="burn-head">
        <span>Afterglow intensity</span>
        <span>Peak {Math.round(evening.glow * 100)}%</span>
      </div>
      <svg viewBox={`0 0 ${CW} ${CH}`} role="img" aria-label={`Cloud burn curve peaking at ${Math.round(evening.glow * 100)}%`}>
        <defs>
          <linearGradient id="burnFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={evening.accent} stopOpacity="0.55" />
            <stop offset="100%" stopColor={evening.accent} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {evening.glow >= GLOW_MIN && peakX1 > peakX0 && (
          <rect x={peakX0} y={padT} width={peakX1 - peakX0} height={CH - padT - padB} rx={4} fill={evening.accent} fillOpacity="0.14" />
        )}
        <line x1={padL} x2={CW - padR} y1={threshY} y2={threshY} className="burn-thresh" />
        <path d={area} fill="url(#burnFill)" />
        <path d={line} fill="none" stroke={evening.accent} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {activeIn != null && (
          <line x1={activeIn} x2={activeIn} y1={padT} y2={CH - padB} className="burn-cursor" />
        )}
        <text x={padL} y={CH - 5} className="burn-tick">{clock(t0, tz)}</text>
        <text x={CW / 2} y={CH - 5} textAnchor="middle" className="burn-tick">{clock((t0 + t1) / 2, tz)}</text>
        <text x={CW - padR} y={CH - 5} textAnchor="end" className="burn-tick">{clock(t1, tz)}</text>
      </svg>
    </div>
  )
})
