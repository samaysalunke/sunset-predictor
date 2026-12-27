// The sunset model. Straight light rays are marched over a curved earth through three cloud
// layers sampled along the bearing of the setting sun. Everything the app says or draws comes
// from the two questions answered here: can the sun reach your eye, and can it reach the clouds?
import { HOUR, MIN, REFRACTION, solarPosition, type SunEvents } from './solar'

/** Distances toward the sun at which the forecast is sampled, km. */
export const DIST = [0, 25, 60, 110, 170, 240]
const INV_SPAN = [1 / 25, 1 / 35, 1 / 50, 1 / 60, 1 / 70]
/** Earth radius enlarged by 7/6: lets refracted rays be treated as straight lines. */
export const KR = 6371 * (7 / 6)
const INV_KR = 1 / KR
const INV_2KR = 1 / (2 * KR)
const RAD = Math.PI / 180

export type LayerName = 'low' | 'mid' | 'high'
/** `reach`: km of in-layer path over which a broken deck blocks as much as it covers. */
export const LAYERS: { name: LayerName; base: number; top: number; reach: number; weight: number }[] = [
  { name: 'low', base: 0.5, top: 2.2, reach: 35, weight: 0.4 },
  { name: 'mid', base: 3, top: 5.5, reach: 45, weight: 0.95 },
  { name: 'high', base: 7.5, top: 10.5, reach: 160, weight: 1 }, // cirrus is thin, so it blocks weakly
]

export interface Column {
  low: number; mid: number; high: number // 0..1
  aod: number; aodEstimated: boolean
  visibility: number | null; humidity: number | null; rainChance: number | null
  temp: number | null; pm25: number | null; dust: number | null
}
export type Corridor = Column[]
export type CorridorAt = (ms: number) => Corridor | null

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export function coverAt(c: Corridor, layer: LayerName, km: number) {
  if (km >= 240) return c[5][layer]
  let i = 0
  while (km > DIST[i + 1]) i++
  return c[i][layer] + (c[i + 1][layer] - c[i][layer]) * (km - DIST[i]) * INV_SPAN[i]
}

/**
 * Follow a ray toward the sun from `x` km down the corridor at height `h0`, leaving at `elev`
 * degrees above that spot's horizontal. Returns the fraction of light surviving the clouds
 * (0 if the earth is in the way) and the ray's lowest height, which sets how red it is.
 */
export function trace(c: Corridor, x: number, h0: number, elev: number, own?: LayerName) {
  const slope = Math.tan(elev * RAD)
  // Analytic Earth-intersection check on the parabola h(s) = h0 + s*slope + s^2/(2*KR).
  if (slope < 0) {
    const sMin = -slope * KR
    const hAtMin = sMin < 520 ? h0 + 0.5 * slope * sMin : h0 + 520 * (slope + 260 * INV_KR)
    if (hAtMin < 0) return { light: 0, lowest: 0 }
  }
  const ownIdx = own === 'low' ? 0 : own === 'mid' ? 1 : own === 'high' ? 2 : -1
  let p0 = 0, p1 = 0, p2 = 0
  let t0 = 0, t1 = 0, t2 = 0
  let lowest = h0
  let di = 0
  for (let s = 0.5; s < 520; ) {
    const ds = s > 20 ? s * 0.05 : 1
    const h = h0 + s * slope + s * s * INV_2KR
    if (h < 0) return { light: 0, lowest: 0 }
    if (h < lowest) lowest = h
    if (h > 10.5 && slope + s * INV_KR > 0) break
    if (h <= 2.2) {
      if (h >= 0.5 && !(ownIdx === 0 && s < 30)) {
        const km = x + s
        let cov: number
        if (km >= 240) { cov = c[5].low }
        else {
          while (di < 4 && km > DIST[di + 1]) di++
          cov = c[di].low + (c[di + 1].low - c[di].low) * (km - DIST[di]) * INV_SPAN[di]
        }
        p0 += ds
        if (cov > 0) t0 -= Math.log(1 - (cov > 0.97 ? 0.97 : cov)) * ds
      }
    } else if (h <= 5.5) {
      if (h >= 3 && !(ownIdx === 1 && s < 30)) {
        const km = x + s
        let cov: number
        if (km >= 240) { cov = c[5].mid }
        else {
          while (di < 4 && km > DIST[di + 1]) di++
          cov = c[di].mid + (c[di + 1].mid - c[di].mid) * (km - DIST[di]) * INV_SPAN[di]
        }
        p1 += ds
        if (cov > 0) t1 -= Math.log(1 - (cov > 0.97 ? 0.97 : cov)) * ds
      }
    } else if (h >= 7.5 && h <= 10.5 && !(ownIdx === 2 && s < 30)) {
      const km = x + s
      let cov: number
      if (km >= 240) { cov = c[5].high }
      else {
        while (di < 4 && km > DIST[di + 1]) di++
        cov = c[di].high + (c[di + 1].high - c[di].high) * (km - DIST[di]) * INV_SPAN[di]
      }
      p2 += ds
      if (cov > 0) t2 -= Math.log(1 - (cov > 0.97 ? 0.97 : cov)) * ds
    }
    s += ds
  }
  let total = 0
  if (p0 > 0 && t0 > 0) total += (t0 / p0) * (p0 > 35 ? p0 / 35 : 1)
  if (p1 > 0 && t1 > 0) total += (t1 / p1) * (p1 > 45 ? p1 / 45 : 1)
  if (p2 > 0 && t2 > 0) total += (t2 / p2) * 0.5 * (p2 > 160 ? p2 / 160 : 1)
  return { light: total === 0 ? 1 : Math.exp(-total), lowest }
}

/** Relative air mass (Kasten & Young 1989). About 38 at the horizon. */
export const airMass = (e: number) => 1 / (Math.sin(Math.max(e, 0) * RAD) + 0.50572 * (Math.max(e, 0) + 6.07995) ** -1.6364)
// Forward-scattered boundary-layer aerosol lets the red solar disc remain visible through moderate coastal haze.
const HAZE_LIMIT = 16.5

/** Apparent elevation at which haze swallows the sun; 0 if it survives to the horizon. */
export function hazeFadeAngle(aod: number) {
  if (aod * airMass(0) <= HAZE_LIMIT) return 0
  if (aod * airMass(20) > HAZE_LIMIT) return 20
  let lo = 0
  let hi = 20
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5
    if (aod * airMass(mid) > HAZE_LIMIT) lo = mid
    else hi = mid
  }
  return hi
}

export const corridorHaze = (c: Corridor) => (c[0].aod * 2 + c[1].aod + c[2].aod + c[3].aod) / 5

// How much of the visible sky each sampled stretch fills for someone looking toward the sunset.
const VIEW = [0.25, 0.25, 0.25, 0.15, 0.1, 0]

export interface SkyState {
  elev: number // geometric sun elevation
  apparent: number
  sunLight: number // share of direct sun getting past clouds
  hazeLight: number // 0 = disc lost in haze
  haze: number
  burn: number // 0..1 color on the underside of the clouds
  burnBy: Record<LayerName, number>
  horizonGlow: number // is the clear-sky glow beyond the horizon getting through?
  lit: Record<LayerName, number[]>
  red: Record<LayerName, number[]>
  corridor: Corridor
}

function cloudRay(c: Corridor, x: number, h: number, base: number, apparent: number, name: LayerName) {
  const r = trace(c, x, h, apparent + (x * INV_KR) / RAD, name)
  if (r.light === 0) return { light: 0, lowest: 0 }
  return { light: r.light * (0.35 + 0.65 * smooth(0, Math.min(1.5, base), r.lowest)), lowest: r.lowest }
}

/** Fast burn-only evaluation used during timeline scans and perturbation runs. */
function measureBurn(c: Corridor, elev: number): { burn: number; burnBy: Record<LayerName, number> } {
  const apparent = elev + REFRACTION
  const lowSun = smooth(14, 1, apparent)
  const clean = Math.exp(-0.75 * corridorHaze(c))
  const burnBy = { low: 0, mid: 0, high: 0 }
  for (let li = 0; li < 3; li++) {
    const L = LAYERS[li]
    const name = L.name
    for (let i = 0; i < 5; i++) { // VIEW[5] === 0
      const cov = c[i][name]
      if (cov <= 0) continue
      const x = DIST[i]
      let seen = 1
      for (let k = 0; k < li; k++) seen *= 1 - coverAt(c, LAYERS[k].name, (x * LAYERS[k].base) / L.base)
      if (seen <= 0) continue
      const lower = cloudRay(c, x, L.base, L.base, apparent, name)
      const upper = cloudRay(c, x, L.top, L.base, apparent, name)
      const light = (lower.light + upper.light) * 0.5
      if (light <= 0) continue
      const redness = Math.exp(-(lower.light * lower.lowest + upper.light * upper.lowest) / (2 * light) / 5) * lowSun
      const canvas = 1 - (1 - cov) ** 1.7
      burnBy[name] += VIEW[i] * canvas * seen * light * (0.3 + 0.7 * redness) * clean * L.weight
    }
  }
  return { burn: 1 - (1 - burnBy.low) * (1 - burnBy.mid) * (1 - burnBy.high), burnBy }
}

export function skyState(c: Corridor, elev: number): SkyState {
  const haze = corridorHaze(c)
  const apparent = elev + REFRACTION
  const lowSun = smooth(14, 1, apparent)
  const lit = { low: new Array<number>(6), mid: new Array<number>(6), high: new Array<number>(6) }
  const red = { low: new Array<number>(6), mid: new Array<number>(6), high: new Array<number>(6) }
  const burnBy = { low: 0, mid: 0, high: 0 }
  const clean = Math.exp(-0.75 * haze)
  for (let li = 0; li < 3; li++) {
    const L = LAYERS[li]
    const name = L.name
    for (let i = 0; i < 6; i++) {
      const x = DIST[i]
      // Clouds nearer the sunset still see the sun after it has set for you.
      // The base goes dark before the top, and dense air near the ground dims the last rays.
      const lower = cloudRay(c, x, L.base, L.base, apparent, name)
      const upper = cloudRay(c, x, L.top, L.base, apparent, name)
      const light = (lower.light + upper.light) * 0.5
      const redness = light > 0 ? Math.exp(-(lower.light * lower.lowest + upper.light * upper.lowest) / (2 * light) / 5) * lowSun : 0
      lit[name][i] = light
      red[name][i] = redness
      if (VIEW[i] === 0) continue
      const cov = c[i][name]
      if (cov <= 0) continue
      let seen = 1
      for (let k = 0; k < li; k++) seen *= 1 - coverAt(c, LAYERS[k].name, (x * LAYERS[k].base) / L.base)
      const canvas = 1 - (1 - cov) ** 1.7
      burnBy[name] += VIEW[i] * canvas * seen * light * (0.3 + 0.7 * redness) * clean * L.weight
    }
  }
  const limb = smooth(-0.55, 0.15, apparent)
  return {
    elev, apparent, haze, lit, red, burnBy, corridor: c,
    sunLight: limb > 0 ? limb * trace(c, 0, 0.01, Math.max(apparent, 0.05)).light : 0,
    hazeLight: 1 - smooth(HAZE_LIMIT * 0.7, HAZE_LIMIT * 1.15, haze * airMass(apparent)),
    burn: 1 - (1 - burnBy.low) * (1 - burnBy.mid) * (1 - burnBy.high),
    horizonGlow: trace(c, 0, 0.01, 0.6).light * clean * smooth(-14, -4, apparent),
  }
}

export type OutcomeId = 'afterglow' | 'clean' | 'hidden' | 'slot' | 'haze' | 'overcast' | 'clearing'
export const OUTCOMES: Record<OutcomeId, { name: string; headline: string; short: string; rank: number }> = {
  afterglow: { name: 'Sun to horizon + afterglow', headline: 'Sun to the horizon, then the clouds light up', short: 'Sun, then lit clouds', rank: 6 },
  clearing: { name: 'Clearing break', headline: 'The sky opens up just before sunset', short: 'Clears in time', rank: 5 },
  slot: { name: 'Horizon slot flash', headline: 'Gray, until the sun drops into a gap at the horizon', short: 'Late flash through a gap', rank: 4 },
  hidden: { name: 'Hidden sun + overhead afterglow', headline: 'The sun stays hidden, but the clouds take color', short: 'No sun, lit clouds', rank: 3.5 },
  clean: { name: 'Clean sun to horizon', headline: 'A clean sun all the way down', short: 'Clean sun, clear sky', rank: 3 },
  haze: { name: 'Hazy, muted fade', headline: 'The sun fades into haze before it sets', short: 'Fades into haze', rank: 1.5 },
  overcast: { name: 'Overcast, no sun to horizon', headline: 'No sun at the horizon, and little color after', short: 'Overcast', rank: 0 },
}
export const GLOW_MIN = 0.15
const GLOW_VIVID = 0.35

interface Metrics { horizon: number; before: number; fade: number; glow: number; glowAt: number; clearing: boolean }

const thick0 = (low: number, mid: number) => 1 - (1 - low) * (1 - mid)

function measureFromSamples(
  c: Corridor,
  earlierLow: number,
  earlierMid: number,
  times: number[],
  elevs: number[],
  corridors: Corridor[],
  fade: number,
  stride: number,
) {
  const horizon = (trace(c, 0, 0.01, 0.1).light + trace(c, 0, 0.01, 0.45).light) * 0.5
  const before = (
    trace(c, 0, 0.01, 1.5).light +
    trace(c, 0, 0.01, 2.5).light +
    trace(c, 0, 0.01, 4).light +
    trace(c, 0, 0.01, 6).light
  ) * 0.25
  let glow = 0
  let glowIdx = 0
  let glowBurnBy: Record<LayerName, number> = { low: 0, mid: 0, high: 0 }
  const burns = stride === 1 ? new Array<number>(corridors.length) : null
  for (let i = 0; i < corridors.length; i += stride) {
    const res = measureBurn(corridors[i], elevs[i])
    if (burns) burns[i] = res.burn
    if (res.burn > glow) {
      glow = res.burn
      glowIdx = i
      glowBurnBy = res.burnBy
    }
  }
  const earlierThick = thick0(earlierLow, earlierMid)
  const clearing = earlierThick > 0.75 && earlierThick - thick0(c[0].low, c[0].mid) > 0.4 && horizon > 0.4
  const metrics: Metrics = { horizon, before, fade, glow, glowAt: times[glowIdx], clearing }
  return { metrics, burns, glowIdx, glowBurnBy }
}

function classify(m: Metrics): OutcomeId {
  if (m.clearing) return 'clearing'
  if (m.fade >= 1 && (m.before > 0.35 || m.horizon > 0.45)) return 'haze'
  if (m.before < 0.35 && m.horizon > 0.4 && m.horizon - m.before > 0.2) return 'slot'
  if (m.horizon >= 0.45) return m.glow >= GLOW_MIN ? 'afterglow' : 'clean'
  return m.glow >= GLOW_MIN ? 'hidden' : 'overcast'
}

/** Shift one or all cloud layers by (dl, dm, dh) without re-sampling weather data. */
function nudgeCorridor(c: Corridor, dl: number, dm: number, dh: number): Corridor {
  const out: Corridor = new Array(c.length)
  for (let i = 0; i < c.length; i++) {
    const col = c[i]
    out[i] = {
      ...col,
      low: dl ? clamp(col.low + dl) : col.low,
      mid: dm ? clamp(col.mid + dm) : col.mid,
      high: dh ? clamp(col.high + dh) : col.high,
    }
  }
  return out
}

export interface Phase { id: string; name: string; from: number; to: number; note: string }
export type QualityTier = 'Spectacular' | 'Vivid' | 'Good' | 'Subtle' | 'Muted'
export interface Swatch { name: string; color: string }
export interface CurvePoint { t: number; elev: number; burn: number }

export interface Evening {
  mode: SunEvents['mode']
  events: SunEvents
  outcome: OutcomeId
  summary: string
  sunAnswer: { value: string; detail: string }
  glowAnswer: { value: string; detail: string }
  peak: { from: number; to: number }
  bestMoment: number
  /** The minutes worth being outside for, or null when nothing stands out. */
  best: { from: number; to: number } | null
  headline: string
  short: string
  phases: Phase[]
  reasons: string[]
  agree: number
  trials: number
  alternative: OutcomeId | null
  glow: number
  score: number
  quality: number
  tier: QualityTier
  swatches: Swatch[]
  accent: string
  burnCurve: CurvePoint[]
  corridor: Corridor
  metrics: Metrics
  stateAt: (ms: number) => SkyState
}

const pct = (x: number) => `${Math.round(x * 100)}%`

function toHex(r: number, g: number, b: number) {
  const f = (v: number) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')
  return `#${f(r)}${f(g)}${f(b)}`
}
function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = clamp(t)
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

function buildSwatches(m: Metrics, haze: number, outcome: OutcomeId): { swatches: Swatch[]; accent: string } {
  const g = clamp(m.glow / 0.55)
  const h = clamp(m.horizon)
  const murk = smooth(0.4, 1.2, haze)
  const zenith = mixRgb([0.11, 0.16, 0.28], [0.16, 0.14, 0.34], g * 0.7)
  const midBase = outcome === 'overcast'
    ? mixRgb([0.23, 0.27, 0.36], [0.34, 0.36, 0.45], m.before * 0.6)
    : mixRgb([0.27, 0.31, 0.48], [0.64, 0.31, 0.45], g)
  const mid = mixRgb(midBase, [0.46, 0.41, 0.42], murk * 0.45)
  const horBase = outcome === 'overcast'
    ? mixRgb([0.36, 0.40, 0.48], [0.62, 0.46, 0.38], m.before * 0.7)
    : mixRgb([0.92, 0.60, 0.34], [0.98, 0.42, 0.29], Math.max(g * 0.85, murk * 0.5))
  const hor = mixRgb(horBase, [0.76, 0.47, 0.34], murk * 0.5)
  const burnBase = m.glow >= GLOW_MIN
    ? mixRgb([0.98, 0.57, 0.35], [0.97, 0.28, 0.42], smooth(0.18, 0.55, m.glow))
    : mixRgb([0.48, 0.50, 0.58], [0.96, 0.76, 0.48], h * 0.85)
  const burn = mixRgb(burnBase, [0.74, 0.45, 0.40], murk * 0.45)
  const goldBase = mixRgb([0.42, 0.46, 0.56], [1.0, 0.82, 0.50], Math.max(h, m.before) * (1 - murk * 0.35))
  const swatches: Swatch[] = [
    { name: 'Zenith', color: toHex(...zenith) },
    { name: 'Mid sky', color: toHex(...mid) },
    { name: m.glow >= GLOW_MIN ? 'Burn' : 'Glow', color: toHex(...burn) },
    { name: 'Horizon', color: toHex(...hor) },
    { name: 'Golden', color: toHex(...goldBase) },
  ]
  const accentRgb: [number, number, number] = m.glow >= GLOW_MIN ? burn : h >= 0.45 ? hor : [0.58, 0.67, 0.86]
  const accent = toHex(...accentRgb)
  return { swatches, accent }
}

function qualityScore(m: Metrics, haze: number, outcome: OutcomeId): { quality: number; tier: QualityTier } {
  const hazePen = smooth(0.45, 1.35, haze) * 24
  const raw = 14
    + m.horizon * 34
    + Math.min(m.glow, 0.55) * 95
    + m.before * 10
    + (m.clearing ? 8 : 0)
    + (outcome === 'slot' ? 6 : 0)
    - hazePen
  const quality = Math.round(clamp(raw, 6, 99))
  const tier: QualityTier =
    quality >= 84 ? 'Spectacular'
    : quality >= 68 ? 'Vivid'
    : quality >= 50 ? 'Good'
    : quality >= 32 ? 'Subtle'
    : 'Muted'
  return { quality, tier }
}

export function predictEvening(at: CorridorAt, ev: SunEvents, lat: number, lon: number, leadDays: number): Evening | null {
  const isRise = ev.mode === 'sunrise'
  const corridor = at(ev.sunset)
  const earlier = at(ev.sunset - 2.5 * HOUR)
  if (!corridor || !earlier) return null

  const elevAt = (t: number) => solarPosition(t, lat, lon).elevation
  const dusk = ev.dusk ?? (isRise ? ev.sunset - 90 * MIN : ev.sunset + 90 * MIN)
  // Pre-sample the twilight window once: post-sunset for sunset, pre-sunrise for sunrise.
  const times: number[] = []
  const elevs: number[] = []
  const corridors: Corridor[] = []
  if (isRise) {
    const startTw = Math.max(ev.dusk ?? -Infinity, ev.sunset - 60 * MIN)
    for (let t = ev.sunset; t >= startTw; t -= MIN) {
      const k = t === ev.sunset ? corridor : at(t)
      if (!k) break
      times.push(t)
      elevs.push(elevAt(t))
      corridors.push(k)
    }
  } else {
    const endTw = Math.min(ev.dusk ?? Infinity, ev.sunset + 60 * MIN)
    for (let t = ev.sunset; t <= endTw; t += MIN) {
      const k = t === ev.sunset ? corridor : at(t)
      if (!k) break
      times.push(t)
      elevs.push(elevAt(t))
      corridors.push(k)
    }
  }

  const baseHaze = corridorHaze(corridor)
  const baseFade = hazeFadeAngle(baseHaze)
  const base = measureFromSamples(corridor, earlier[0].low, earlier[0].mid, times, elevs, corridors, baseFade, 1)
  const m = base.metrics
  const outcome = classify(m)
  const stateAt = (t: number) => skyState(at(t) ?? corridor, elevAt(t))

  // Peak color: when the clouds burn hardest, or the richest stretch of clear twilight.
  let peak: { from: number; to: number }
  const colored = m.glow >= GLOW_MIN
  if (colored) {
    const thresh = m.glow * 0.74
    const burns = base.burns!
    let fi = base.glowIdx
    let ti = base.glowIdx
    while (fi > 0 && burns[fi - 1] >= thresh) fi--
    while (ti + 1 < burns.length && burns[ti + 1] >= thresh) ti++
    if (isRise) {
      // times[] walks backwards from sunrise to dawn, so times[ti] <= times[fi]
      let from = times[ti]
      let to = times[fi]
      if (ti === burns.length - 1) {
        while (from - MIN >= dusk) {
          const k = at(from - MIN) ?? corridor
          if (measureBurn(k, elevAt(from - MIN)).burn < thresh) break
          from -= MIN
        }
      }
      peak = { from: Math.min(from, to - 2 * MIN), to }
    } else {
      let from = times[fi]
      let to = times[ti]
      if (ti === burns.length - 1) {
        while (to + MIN <= dusk) {
          const k = at(to + MIN) ?? corridor
          if (measureBurn(k, elevAt(to + MIN)).burn < thresh) break
          to += MIN
        }
      }
      peak = { from, to: Math.max(to, from + 2 * MIN) }
    }
  } else {
    const cross = (e: number, fallback: number) => {
      for (let i = 0; i < elevs.length; i++) {
        if (elevs[i] <= e) {
          if (i > 0 && elevs[i - 1] > e) {
            const half = isRise ? times[i] + MIN / 2 : times[i] - MIN / 2
            if (elevAt(half) <= e) return half
          }
          return times[i]
        }
      }
      if (isRise) {
        for (let t = times[times.length - 1] - MIN / 2; t > dusk; t -= MIN / 2) if (elevAt(t) <= e) return t
      } else {
        for (let t = times[times.length - 1] + MIN / 2; t < dusk; t += MIN / 2) if (elevAt(t) <= e) return t
      }
      return fallback
    }
    if (isRise) {
      const a = cross(-4, dusk)
      const b = cross(-2, ev.sunset - 8 * MIN)
      peak = { from: Math.min(a, b), to: Math.max(a, b) }
    } else {
      peak = { from: cross(-2, ev.sunset + 8 * MIN), to: cross(-4, dusk) }
    }
  }

  // Build chronological elevation + burn curve across the window for charts.
  const burnCurve: CurvePoint[] = times.map((t, i) => ({ t, elev: elevs[i], burn: base.burns![i] }))
  if (isRise) burnCurve.reverse()

  // Forecast error grows with lead time, so the nudges do too.
  const d = Math.min(0.1 + 0.03 * leadDays, 0.3)
  const others = new Map<OutcomeId, number>()
  let agree = 0
  let trials = 0
  const record = (o: OutcomeId) => {
    trials++
    if (o === outcome) agree++
    else others.set(o, (others.get(o) ?? 0) + 1)
  }

  // Pre-build the 3-minute subset once for the 8 cloud-nudge variants.
  const subTimes: number[] = []
  const subElevs: number[] = []
  const subCorridors: Corridor[] = []
  for (let i = 0; i < corridors.length; i += 3) {
    subTimes.push(times[i])
    subElevs.push(elevs[i])
    subCorridors.push(corridors[i])
  }
  const nudges: [number, number, number][] = [
    [d, 0, 0], [-d, 0, 0],
    [0, d, 0], [0, -d, 0],
    [0, 0, d], [0, 0, -d],
    [d, d, d], [-d, -d, -d],
  ]
  for (const [dl, dm, dh] of nudges) {
    const nc = subCorridors.map((k) => nudgeCorridor(k, dl, dm, dh))
    const mv = measureFromSamples(
      nc[0],
      dl ? clamp(earlier[0].low + dl) : earlier[0].low,
      dm ? clamp(earlier[0].mid + dm) : earlier[0].mid,
      subTimes, subElevs, nc, baseFade, 1,
    ).metrics
    record(classify(mv))
  }
  // Two time-shift variants (±1 hour).
  for (const shift of [HOUR, -HOUR]) {
    const sc = at(ev.sunset + shift)
    const se = at(ev.sunset - 2.5 * HOUR + shift)
    if (!sc || !se) continue
    const shifted: Corridor[] = []
    for (let i = 0; i < subTimes.length; i++) {
      const k = i === 0 ? sc : at(subTimes[i] + shift)
      if (!k) break
      shifted.push(k)
    }
    const mv = measureFromSamples(
      sc, se[0].low, se[0].mid, subTimes, subElevs, shifted, hazeFadeAngle(corridorHaze(sc)), 1,
    ).metrics
    record(classify(mv))
  }
  const alternative = [...others].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null

  const minsBeforeFade = m.fade > 0 ? fadeMinutes(m.fade, ev, elevAt) : 0
  // Sun out all golden hour, then lost behind a distant bank: not what anyone would call overcast.
  const bank = outcome === 'overcast' && m.before > 0.45
  const dir = isRise ? 1 : -1
  const bestMoment =
    outcome === 'clean' || outcome === 'slot' ? ev.touch + dir * 2 * MIN
    : outcome === 'haze' ? ev.sunset + dir * (minsBeforeFade + 4) * MIN
    : bank ? ev.sunset + dir * 18 * MIN
    : outcome === 'overcast' ? ev.sunset + dir * 5 * MIN
    : colored ? (m.glowAt + (isRise ? peak.to : peak.from)) / 2 : ev.touch + dir * 2 * MIN

  const best =
    bank ? (isRise ? { from: ev.sunset + 10 * MIN, to: ev.sunset + 30 * MIN } : { from: ev.sunset - 30 * MIN, to: ev.sunset - 10 * MIN })
    : outcome === 'overcast' ? null
    : outcome === 'haze' && !colored ? (isRise ? { from: bestMoment - 4 * MIN, to: bestMoment + 12 * MIN } : { from: bestMoment - 12 * MIN, to: bestMoment + 4 * MIN })
    : outcome === 'clean' || outcome === 'slot' || !colored
      ? (isRise ? { from: ev.sunset - 3 * MIN, to: ev.sunset + 12 * MIN } : { from: ev.sunset - 12 * MIN, to: ev.sunset + 3 * MIN })
    : peak

  const blocked = m.horizon < 0.45
  const lateFade = m.fade >= 1
  const sunAnswer = blocked
    ? { value: m.horizon < 0.2 ? 'No' : 'Unlikely', detail: isRise ? 'Cloud stands in front of the sun as it rises' : 'Cloud stands in front of the sun as it sets' }
    : lateFade
      ? { value: 'Not quite', detail: isRise ? `Haze hides the disc until about ${minsBeforeFade} min after sunrise` : `Haze swallows the disc about ${minsBeforeFade} min before sunset` }
      : m.horizon < 0.7
        ? { value: 'Partly', detail: isRise ? 'Broken cloud crosses the disc as it climbs' : 'Broken cloud will cross the disc on the way down' }
        : { value: 'Yes', detail: isRise ? 'You should see the disc break cleanly over the horizon' : 'You should see the disc touch the horizon' }

  const gby = base.glowBurnBy
  const main: LayerName = gby.mid > gby.high ? (gby.low > gby.mid ? 'low' : 'mid') : (gby.low > gby.high ? 'low' : 'high')
  const glowAnswer = !colored
    ? corridorCanvas(corridor) < 0.2
      ? { value: 'Gradient only', detail: 'Too few clouds to catch light, so expect a smooth gradient' }
      : { value: 'No', detail: 'The clouds overhead won’t get light from below' }
    : m.glow >= GLOW_VIVID
      ? { value: 'Yes, strongly', detail: `${cap(main)} cloud is well placed to catch the light` }
      : { value: 'Some', detail: `Expect patches of color on the ${main} cloud` }

  const rel = (t: number) => Math.round(Math.abs(t - ev.sunset) / MIN)
  const peakA = isRise ? rel(peak.to) : rel(peak.from)
  const peakB = isRise ? rel(peak.from) : rel(peak.to)
  const winPhrase = isRise
    ? (peakA === 0 ? `from ${peakB} minutes before right up to sunrise` : `${peakB} to ${peakA} minutes before sunrise`)
    : (peakA === 0 ? `from sunset until ${peakB} minutes after` : `${peakA} to ${peakB} minutes after sunset`)
  const summary = isRise
    ? {
        afterglow: `Clouds ignite ${winPhrase}, then the disc rises cleanly above the horizon.`,
        clearing: `Cloud thins ahead of dawn. ${colored ? `Leftover cloud lights up ${winPhrase}.` : 'Expect a crisp, clear sunrise with little cloud left to color.'}`,
        slot: `Cloud covers most of the sky with an opening low to the east. Watch right at sunrise for a sudden burst of horizon light.${colored ? ' The underside of the deck can glow just before.' : ''}`,
        hidden: `Low light slips under the clouds before the sun clears the horizon. Look up ${winPhrase}.`,
        clean: `Little cloud in the way and little overhead to catch dawn color. Expect a smooth violet-to-gold ramp, then a clean rising disc.`,
        haze: `Heavy haze softens the dawn—the disc emerges dull red about ${m.fade.toFixed(0)}° up, roughly ${minsBeforeFade} minutes after sunrise.${colored ? ` High clouds can still catch soft color ${winPhrase}.` : ''}`,
        overcast: bank ? 'A distant cloud bank hides the rising disc at first, then direct golden light breaks through higher up.' : 'Cloud blocks the light path both to you and to the clouds overhead. Expect a muted gray dawn.',
      }[outcome]
    : {
        afterglow: `The disc should stay visible down to the horizon. Stay put afterwards: color peaks ${winPhrase}.`,
        clearing: `It looks closed in earlier, but the cloud thins before sunset. ${colored ? `The leftover cloud should color up ${winPhrase}.` : 'Expect a clean finish with little cloud left to color.'}`,
        slot: `Cloud covers most of the sky, with an opening low down toward the sun. Watch the last few minutes: the light arrives late and suddenly.${colored ? ' The deck can glow from below straight after.' : ''}`,
        hidden: `Low light still gets under the clouds from beyond the horizon. Look up rather than out, ${winPhrase}.`,
        clean: `Little cloud in the way and little to catch the light afterwards. The show is the disc itself, then a smooth orange-to-blue fade.`,
        haze: `Expect a dull red disc that dims and vanishes about ${m.fade.toFixed(0)}° above the horizon, roughly ${minsBeforeFade} minutes before sunset time.${colored ? ` The clouds can still pick up color ${winPhrase}.` : ''}`,
        overcast: bank ? 'You should get sun for most of golden hour, then a bank of cloud far out swallows it before it reaches the horizon. Little color follows.' : `Cloud blocks the light path both to you and to the clouds overhead. Expect the sky to go from gray to dark blue.`,
      }[outcome]

  const phases: Phase[] = isRise
    ? [
        { id: 'twilight', name: 'Blue hour', from: dusk, to: peak.from, note: 'Deep blue sky begins warming low in the east' },
        {
          id: 'peak', name: colored ? 'Peak dawn burn' : blocked ? 'First light' : 'Deepest color', from: peak.from, to: peak.to,
          note: colored
            ? `${m.glow >= GLOW_VIVID ? 'Strong pink and crimson' : (lateFade ? 'Muted pink' : 'Soft orange and pink')} on the ${main} cloud`
            : bank ? 'Dull red low down, blue above' : blocked ? 'Dark blue lifting to gray' : 'Violet overhead, warm amber band below',
        },
        {
          id: 'early', name: 'Pre-sunrise glow', from: peak.to, to: ev.sunset,
          note: colored ? 'Color shifts from crimson to bright gold' : bank ? 'A bright rim behind the distant cloud bank' : blocked ? 'Soft diffuse light before sunrise' : 'Bright golden band hugs the eastern horizon',
        },
        {
          id: 'touch', name: 'Horizon break', from: ev.sunset, to: ev.touch,
          note: blocked ? 'The disc rises behind cloud' : lateFade ? 'Still muted inside the low haze'
            : m.horizon > 0.7 ? 'The disc clears the horizon in view' : 'The disc flashes through cloud gaps',
        },
        {
          id: 'golden', name: 'Golden hour', from: ev.touch, to: ev.golden,
          note: m.before > 0.6 ? (lateFade ? 'Soft, warm light through hazy air' : 'Crisp warm light and long morning shadows')
            : m.before > 0.3 ? 'Sun in and out of cloud' : 'Flat morning light behind cloud',
        },
      ]
    : [
        {
          id: 'golden', name: 'Golden hour', from: ev.golden, to: ev.touch,
          note: m.before > 0.6 ? (lateFade ? 'Soft, warm light with a milky sky' : 'Direct, warm light and long shadows')
            : m.before > 0.3 ? 'Sun in and out of cloud' : 'Flat light, sun behind cloud',
        },
        {
          id: 'touch', name: 'Horizon touch', from: ev.touch, to: ev.sunset,
          note: blocked ? 'The disc is hidden behind cloud' : lateFade ? 'Already lost in the haze'
            : m.horizon > 0.7 ? 'The disc meets the horizon in view' : 'The disc shows through gaps',
        },
        {
          id: 'early', name: 'Early afterglow', from: ev.sunset, to: peak.from,
          note: colored ? 'Clouds turn from gold to orange' : bank ? 'A dim glow above the cloud bank' : blocked ? 'The light drops quickly' : 'Orange band holds along the horizon',
        },
        {
          id: 'peak', name: colored ? 'Peak burn' : blocked ? 'Last light' : 'Deepest color', from: peak.from, to: peak.to,
          note: colored
            ? `${m.glow >= GLOW_VIVID ? 'Strong pink and red' : (lateFade ? 'Muted pink' : 'Soft orange and pink')} on the ${main} cloud`
            : bank ? 'Dull red low down, blue above' : blocked ? 'Gray turning blue' : 'Red low down, violet above it',
        },
        { id: 'twilight', name: 'Blue hour', from: peak.to, to: dusk, note: 'Color drains and the sky goes deep blue' },
      ]

  const riseHeadlines: Record<OutcomeId, string> = {
    afterglow: 'Clouds ignite before dawn, then a clean sunrise',
    clearing: 'The sky opens up just in time for sunrise',
    slot: 'Gray dawn, until the sun flashes through a horizon gap',
    hidden: 'The sun stays hidden, but the dawn clouds catch color',
    clean: 'A clean sunrise all the way off the horizon',
    haze: 'The sun emerges muted through heavy morning haze',
    overcast: 'No sun at the horizon, and little dawn color',
  }
  const { quality, tier } = qualityScore(m, baseHaze, outcome)
  const { swatches, accent } = buildSwatches(m, baseHaze, outcome)

  return {
    mode: ev.mode,
    events: ev, outcome, summary, best,
    headline: bank
      ? (isRise ? 'The sun rises behind distant cloud, then breaks clear' : 'The sun sinks behind distant cloud before it sets')
      : (isRise ? riseHeadlines[outcome] : OUTCOMES[outcome].headline),
    short: bank ? (isRise ? 'Hidden low, clears later' : 'Sinks behind distant cloud') : OUTCOMES[outcome].short,
    sunAnswer, glowAnswer, peak, bestMoment,
    phases: phases.filter((p) => p.to - p.from >= 1.5 * MIN),
    reasons: explain(corridor, m, isRise), agree, trials, alternative, glow: m.glow,
    score: quality,
    quality, tier, swatches, accent, burnCurve,
    corridor, metrics: m, stateAt,
  }
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const corridorCanvas = (c: Corridor) =>
  Math.max(...(['low', 'mid', 'high'] as const).map((l) => (c[0][l] + c[1][l] + c[2][l] + c[3][l]) / 4))

function fadeMinutes(angle: number, ev: SunEvents, elevAt: (t: number) => number) {
  const step = ev.mode === 'sunrise' ? MIN : -MIN
  let t = ev.sunset
  while (elevAt(t) + REFRACTION < angle && Math.abs(t - ev.sunset) < 180 * MIN) t += step
  return Math.round(Math.abs(t - ev.sunset) / MIN)
}

function explain(c: Corridor, m: Metrics, isRise = false): string[] {
  const out: string[] = []
  const label = isRise ? 'first' : 'last'
  const event = isRise ? 'sunrise' : 'sunset'
  // Grazing rays cross low cloud ~50–180 km out and mid cloud ~160–240 km out.
  const lowVals = [c[2].low, c[3].low, c[4].low]
  const lowMax = Math.max(...lowVals)
  const midMax = Math.max(c[4].mid, c[5].mid)
  if (m.horizon >= 0.45)
    out.push(m.horizon < 0.7 ? `The sun’s ${label} rays skim through low cloud 60 to 170 km away. Cover there reaches ${pct(lowMax)}, so the disc may only show in part.` : `The sun’s ${label} rays skim through low cloud 60 to 170 km away. Cover there is ${pct(lowMax)} at most, open enough for the disc to show.`)
  else if (lowMax >= midMax)
    out.push(`The sun’s ${label} rays have to cross low cloud 60 to 170 km away, where cover reaches ${pct(lowMax)}. That hides the disc.`)
  else out.push(`Mid-level cloud 170 to 240 km toward the sun covers ${pct(midMax)} of the sky, right where the ${label} rays pass. That hides the disc.`)

  const near = (l: LayerName) => (c[0][l] + c[1][l] + c[2][l]) / 3
  if (Math.max(near('low'), near('mid'), near('high')) < 0.12) out.push(`There’s almost no cloud between you and the ${event}, so expect a clean sky gradient rather than lit clouds.`)
  else if (m.glow >= GLOW_MIN)
    out.push(`Nearby cloud (${pct(near('high'))} high, ${pct(near('mid'))} mid) gives the light something to hit, and the path beneath it stays open.`)
  else if (near('low') > 0.6) out.push(`Low cloud covers ${pct(near('low'))} of the sky near you, which hides anything happening higher up.`)
  else out.push('There is cloud near you, but light coming from below the horizon is blocked or too weak to color it.')

  const aod = corridorHaze(c)
  const est = c[0].aodEstimated ? ' (estimated from visibility)' : ''
  const hazeKind = (c[0].dust ?? 0) > 40 ? 'Dusty air' : (c[0].pm25 ?? 0) > 35 ? 'Hazy air' : 'Moderate atmospheric haze'
  out.push(
    m.fade >= 1 ? `Haze is heavy, with an aerosol depth of ${aod.toFixed(2)}${est}. Seen through that much air, the sun dims out ${m.fade.toFixed(1)}° up.`
    : aod > 0.3 ? `${hazeKind} (aerosol depth ${aod.toFixed(2)}${est}) will deepen the disc into rich orange and crimson near the horizon.`
    : `The air is crisp, with an aerosol depth of ${aod.toFixed(2)}${est}, so colors should stay vivid and clean.`)
  if (m.clearing) out.push(`Cloud over you thins sharply in the two and a half hours before ${event}.`)
  if ((c[0].rainChance ?? 0) >= 40) out.push(`There’s a ${Math.round(c[0].rainChance!)}% chance of rain where you are around ${event}.`)
  return out
}
