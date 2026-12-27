// Solar position from the NOAA low-precision equations (good to ~0.01° / a few seconds).
const RAD = Math.PI / 180
export const MIN = 60_000
export const HOUR = 3_600_000
/** Geometric elevation of the sun's centre when its upper edge disappears. */
export const SUNSET_ELEV = -0.833
/** Refraction at the horizon: apparent elevation = geometric + this. */
export const REFRACTION = 0.567

export function solarPosition(ms: number, lat: number, lon: number) {
  const T = (ms / 86_400_000 + 2440587.5 - 2451545) / 36525
  const L = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360
  const M = (357.52911 + T * (35999.05029 - 0.0001537 * T)) * RAD
  const ecc = 0.016708634 - T * 0.000042037
  const C =
    Math.sin(M) * (1.914602 - T * 0.004817) + Math.sin(2 * M) * (0.019993 - 0.000101 * T) + Math.sin(3 * M) * 0.000289
  const omega = (125.04 - 1934.136 * T) * RAD
  const lambda = (L + C - 0.00569 - 0.00478 * Math.sin(omega)) * RAD
  const eps = (23.439291 - 0.0130042 * T + 0.00256 * Math.cos(omega)) * RAD
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda))
  const y = Math.tan(eps / 2) ** 2
  const L2 = 2 * L * RAD
  const eot =
    (4 / RAD) *
    (y * Math.sin(L2) - 2 * ecc * Math.sin(M) + 4 * ecc * y * Math.sin(M) * Math.cos(L2) -
      0.5 * y * y * Math.sin(2 * L2) - 1.25 * ecc * ecc * Math.sin(2 * M))
  const utcMin = (ms / MIN) % 1440
  // Hour angle, wrapped to -180..180 with 0 at solar noon.
  const ha = ((((utcMin + eot + 4 * lon) / 4 - 180 + 540) % 360) + 360) % 360 - 180
  const h = ha * RAD
  const p = lat * RAD
  const elevation = Math.asin(Math.sin(p) * Math.sin(decl) + Math.cos(p) * Math.cos(decl) * Math.cos(h)) / RAD
  const azimuth =
    (Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(p) - Math.tan(decl) * Math.cos(p)) / RAD + 180 + 360) % 360
  return { elevation, azimuth, hourAngle: ha }
}

export type SunMode = 'sunset' | 'sunrise'

/** First time in (from, to) at which the sun sinks through `elev`; assumes it is descending there. */
export function descentTime(elev: number, from: number, to: number, lat: number, lon: number): number | null {
  const at = (t: number) => solarPosition(t, lat, lon).elevation
  if (at(from) <= elev) return null
  const step = 5 * MIN
  for (let t = from; t < to; t += step) {
    if (at(t + step) <= elev) {
      let a = t
      let b = t + step
      while (b - a > 500) {
        const m = (a + b) / 2
        if (at(m) > elev) a = m
        else b = m
      }
      return (a + b) / 2
    }
  }
  return null
}

/** First time in (from, to) at which the sun climbs through `elev`; assumes it is ascending there. */
export function ascentTime(elev: number, from: number, to: number, lat: number, lon: number): number | null {
  const at = (t: number) => solarPosition(t, lat, lon).elevation
  if (at(from) >= elev) return null
  const step = 5 * MIN
  for (let t = from; t < to; t += step) {
    if (at(t + step) >= elev) {
      let a = t
      let b = t + step
      while (b - a > 500) {
        const m = (a + b) / 2
        if (at(m) < elev) a = m
        else b = m
      }
      return (a + b) / 2
    }
  }
  return null
}

export interface SunEvents {
  mode: SunMode
  noon: number
  golden: number // +6° (golden hour start for sunset, end for sunrise)
  touch: number // -0.3° (lower edge meets/clears the horizon)
  sunset: number // -0.833° (horizon crossing: sunset or sunrise instant)
  blueStart: number | null // -4°
  dusk: number | null // -6° (civil dusk for sunset, civil dawn for sunrise)
  azimuth: number
}

/** `localNoon` is 12:00 civil time on the wanted date, which keeps dates right near the date line. */
export function sunEvents(localNoon: number, lat: number, lon: number, mode: SunMode = 'sunset'): SunEvents | null {
  const noon = localNoon - (solarPosition(localNoon, lat, lon).hourAngle / 15) * HOUR
  if (mode === 'sunrise') {
    const start = noon - 12 * HOUR
    const up = (e: number, from = start) => ascentTime(e, from, noon, lat, lon)
    const dusk = up(-6)
    const blueStart = up(-4, dusk ?? start)
    const sunrise = up(SUNSET_ELEV, blueStart ?? dusk ?? start)
    if (sunrise === null) return null
    const touch = up(-0.3, sunrise) ?? sunrise + 3 * MIN
    const golden = up(6, touch) ?? noon
    return {
      mode,
      noon,
      golden,
      touch,
      sunset: sunrise,
      blueStart,
      dusk,
      azimuth: solarPosition(sunrise, lat, lon).azimuth,
    }
  }
  const end = noon + 12 * HOUR
  const down = (e: number, from = noon) => descentTime(e, from, end, lat, lon)
  const golden = down(6) ?? noon
  const touch = down(-0.3, golden)
  const sunset = down(SUNSET_ELEV, touch ?? golden)
  if (sunset === null) return null
  const blueStart = down(-4, sunset)
  const dusk = blueStart === null ? null : down(-6, blueStart)
  return {
    mode,
    noon,
    golden,
    touch: touch ?? sunset - 3 * MIN,
    sunset,
    blueStart,
    dusk,
    azimuth: solarPosition(sunset, lat, lon).azimuth,
  }
}

export function destination(lat: number, lon: number, bearing: number, km: number) {
  const d = km / 6371
  const p = lat * RAD
  const b = bearing * RAD
  const p2 = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b))
  const l2 = lon * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(p2))
  return { lat: p2 / RAD, lon: ((l2 / RAD + 540) % 360) - 180 }
}
