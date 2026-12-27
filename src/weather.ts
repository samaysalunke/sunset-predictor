import { destination } from './solar'
import type { Corridor } from './model'
import { DIST } from './model'

export interface Place {
  name: string
  region?: string
  lat: number
  lon: number
  tz?: string
}

const VARS = [
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'visibility',
  'relative_humidity_2m', 'precipitation_probability', 'temperature_2m',
] as const
const AIR = ['aerosol_optical_depth', 'pm2_5', 'dust'] as const
const CACHE_TTL = 20 * 60_000
const MAX_CACHE = 24
const atmCache = new Map<string, { at: number; value: Atmosphere }>()
const dualCache = new Map<string, { at: number; value: DualAtmosphere }>()
const searchCache = new Map<string, Place[]>()

type NumSeries = (number | null)[] | undefined
type Series = Record<string, (number | null)[]> & { time: number[] }
interface ApiPoint { timezone: string; hourly: Series }

export interface Atmosphere {
  tz: string
  airQuality: boolean
  /** Weather along the corridor at an instant, or null if the forecast doesn't reach it. */
  at: (ms: number) => Corridor | null
}

export interface DualAtmosphere {
  tz: string
  airQuality: boolean
  sunset: (ms: number) => Corridor | null
  sunrise: (ms: number) => Corridor | null
}

async function getJson(url: string, signal?: AbortSignal, ms = 15_000) {
  const timeout = AbortSignal.timeout(ms)
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`)
  return res.json()
}

function lerp(v: NumSeries, idx: number, frac: number): number | null {
  if (!v || idx < 0 || idx + 1 >= v.length) return null
  const a = v[idx]
  const b = v[idx + 1]
  if (a == null || b == null) return null
  return a + (b - a) * frac
}

export function buildAtmosphere(wx: ApiPoint[], air: ApiPoint[] | null): Atmosphere {
  const pts = DIST.map((_, i) => {
    const wh = wx[i].hourly
    const ah = air?.[i]?.hourly
    return {
      wt0: wh.time[0],
      at0: ah?.time[0] ?? 0,
      low: wh.cloud_cover_low,
      mid: wh.cloud_cover_mid,
      high: wh.cloud_cover_high,
      vis: i <= 3 ? wh.visibility : undefined,
      humidity: i === 0 ? wh.relative_humidity_2m : undefined,
      rainChance: i === 0 ? wh.precipitation_probability : undefined,
      temp: i === 0 ? wh.temperature_2m : undefined,
      aod: i <= 3 ? ah?.aerosol_optical_depth : undefined,
      pm25: i === 0 ? ah?.pm2_5 : undefined,
      dust: i === 0 ? ah?.dust : undefined,
    }
  })

  return {
    tz: wx[0].timezone,
    airQuality: air != null,
    at: (ms) => {
      const sec = ms / 1000
      const cols: Corridor = new Array(pts.length)
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        const wxX = (sec - p.wt0) / 3600
        const wi = Math.floor(wxX)
        const wf = wxX - wi
        const low = lerp(p.low, wi, wf)
        const mid = lerp(p.mid, wi, wf)
        const high = lerp(p.high, wi, wf)
        if (low == null || mid == null || high == null) return null
        let aod = 0.15
        let aodEstimated = true
        let vis: number | null = null
        let pm25: number | null = null
        let dust: number | null = null
        if (i <= 3) {
          vis = lerp(p.vis, wi, wf)
          let measured: number | null = null
          if (p.aod) {
            const airX = (sec - p.at0) / 3600
            const ai = Math.floor(airX)
            const af = airX - ai
            measured = lerp(p.aod, ai, af)
            if (i === 0) {
              pm25 = lerp(p.pm25, ai, af)
              dust = lerp(p.dust, ai, af)
            }
          }
          // Past the aerosol forecast, infer haze from visibility through a ~1 km deep haze layer.
          const fromVis = vis == null ? null : Math.min(3, 3.9 / Math.max(vis / 1000, 0.2))
          aod = measured ?? fromVis ?? 0.15
          aodEstimated = measured == null
          // Fog and mist near the ground don't show in aerosol depth but still hide the sun.
          if (fromVis != null && vis! < 8000) aod = Math.max(aod, fromVis)
        }
        cols[i] = {
          low: low / 100, mid: mid / 100, high: high / 100,
          aod, aodEstimated, visibility: vis,
          humidity: i === 0 ? lerp(p.humidity, wi, wf) : null,
          rainChance: i === 0 ? lerp(p.rainChance, wi, wf) : null,
          temp: i === 0 ? lerp(p.temp, wi, wf) : null,
          pm25, dust,
        }
      }
      return cols
    },
  }
}

export async function fetchDualAtmosphere(
  place: Place,
  sunsetAz: number,
  sunriseAz: number,
  signal?: AbortSignal,
  force = false,
): Promise<DualAtmosphere> {
  const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)},${Math.round(sunsetAz)},${Math.round(sunriseAz)}`
  if (!force) {
    const hit = dualCache.get(key)
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value
  }
  const origin = { lat: place.lat, lon: place.lon }
  const setPts = DIST.slice(1).map((d) => destination(place.lat, place.lon, sunsetAz, d))
  const risePts = DIST.slice(1).map((d) => destination(place.lat, place.lon, sunriseAz, d))
  const wxPts = [origin, ...setPts, ...risePts]
  const airPts = [origin, ...setPts.slice(0, 3), ...risePts.slice(0, 3)]
  const coords = (list: { lat: number; lon: number }[]) =>
    `latitude=${list.map((p) => p.lat.toFixed(3))}&longitude=${list.map((p) => p.lon.toFixed(3))}&timezone=auto&timeformat=unixtime&past_days=1`
  const [wx, air] = await Promise.all([
    getJson(`https://api.open-meteo.com/v1/forecast?${coords(wxPts)}&hourly=${VARS}&forecast_days=9`, signal),
    getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${coords(airPts)}&hourly=${AIR}&forecast_days=7`, signal, 4_000).catch(() => null),
  ])
  const airArr = Array.isArray(air) && air.length >= 7 ? air : null
  const setAtm = buildAtmosphere([wx[0], ...wx.slice(1, 6)], airArr ? [airArr[0], ...airArr.slice(1, 4)] : null)
  const riseAtm = buildAtmosphere([wx[0], ...wx.slice(6, 11)], airArr ? [airArr[0], ...airArr.slice(4, 7)] : null)
  const value: DualAtmosphere = {
    tz: wx[0].timezone,
    airQuality: airArr != null,
    sunset: setAtm.at,
    sunrise: riseAtm.at,
  }
  if (dualCache.size >= MAX_CACHE) dualCache.delete(dualCache.keys().next().value!)
  dualCache.set(key, { at: Date.now(), value })
  return value
}

export async function fetchAtmosphere(place: Place, azimuth: number, signal?: AbortSignal, force = false): Promise<Atmosphere> {
  const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)},${Math.round(azimuth)}`
  if (!force) {
    const hit = atmCache.get(key)
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value
  }
  const pts = DIST.map((d) => destination(place.lat, place.lon, azimuth, d))
  const coords = (list: typeof pts) =>
    `latitude=${list.map((p) => p.lat.toFixed(3))}&longitude=${list.map((p) => p.lon.toFixed(3))}&timezone=auto&timeformat=unixtime&past_days=1`
  const [wx, air] = await Promise.all([
    getJson(`https://api.open-meteo.com/v1/forecast?${coords(pts)}&hourly=${VARS}&forecast_days=9`, signal),
    // Only the first 4 points (0–110 km) affect haze; don't fail or wait long for air quality.
    getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${coords(pts.slice(0, 4))}&hourly=${AIR}&forecast_days=7`, signal, 4_000).catch(() => null),
  ])
  const value = buildAtmosphere(wx, Array.isArray(air) ? air : null)
  if (atmCache.size >= MAX_CACHE) atmCache.delete(atmCache.keys().next().value!)
  atmCache.set(key, { at: Date.now(), value })
  return value
}

export function parseCoordinates(text: string): Place | null {
  const clean = text.trim().replace(/^\((.*)\)$/, '$1').trim()
  const m = clean.match(/^(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?$/i)
  if (!m) return null
  const latRaw = Number(m[1])
  const lonRaw = Number(m[3])
  const lat = m[2] ? Math.abs(latRaw) * (m[2].toUpperCase() === 'S' ? -1 : 1) : latRaw
  const lon = m[4] ? Math.abs(lonRaw) * (m[4].toUpperCase() === 'W' ? -1 : 1) : lonRaw
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { name: `${lat.toFixed(2)}, ${lon.toFixed(2)}`, lat, lon }
}

function mapPhoton(j: any): Place[] {
  const seen = new Set<string>()
  const out: Place[] = []
  for (const f of j?.features ?? []) {
    const coords = f?.geometry?.coordinates
    const p = f?.properties
    if (!Array.isArray(coords) || coords.length < 2 || !p) continue
    const [lon, lat] = coords
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const name: string | undefined = p.name || p.city || p.state || p.country
    if (!name) continue
    const region = [p.city, p.state, p.country]
      .filter((v, i, arr): v is string => !!v && v !== name && arr.indexOf(v) === i)
      .join(', ')
    const dedupe = `${name.toLowerCase()}|${region.toLowerCase()}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    out.push({ name, region: region || undefined, lat, lon })
    if (out.length >= 6) break
  }
  return out
}

async function searchOpenMeteo(text: string, signal: AbortSignal): Promise<Place[]> {
  const j = await getJson(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(text)}&count=6&language=en&format=json`, signal)
  return (j.results ?? []).map((r: any) => ({
    name: r.name, region: [r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude, tz: r.timezone,
  }))
}

export async function searchPlaces(text: string, signal: AbortSignal): Promise<Place[]> {
  const key = text.trim().toLowerCase()
  const hit = searchCache.get(key)
  if (hit) return hit
  let places: Place[] = []
  try {
    const j = await getJson(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=8&lang=en`, signal, 5_000)
    places = mapPhoton(j)
  } catch (e) {
    if (signal.aborted) throw e
  }
  if (places.length === 0) places = await searchOpenMeteo(text, signal)
  if (places.length > 0) {
    if (searchCache.size >= 50) searchCache.delete(searchCache.keys().next().value!)
    searchCache.set(key, places)
  }
  return places
}

