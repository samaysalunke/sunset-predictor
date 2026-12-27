import { describe, expect, it } from 'vitest'
import { DIST, hazeFadeAngle, predictEvening, skyState, trace, type Column, type Corridor, type CorridorAt } from './model'
import { HOUR, sunEvents } from './solar'
import { clock, localNoon } from './time'
import { buildAtmosphere, parseCoordinates } from './weather'

const col = (o: Partial<Column> = {}): Column => ({
  low: 0, mid: 0, high: 0, aod: 0.08, aodEstimated: false, visibility: 30000, humidity: 60,
  rainChance: 0, temp: 18, pm25: 5, dust: 0, ...o,
})
const uniform = (o: Partial<Column> = {}): Corridor => DIST.map(() => col(o))
const LAT = 38.72, LON = -9.14
const ev = sunEvents(Date.UTC(2026, 11, 26, 12), LAT, LON)!
const run = (c: Corridor | CorridorAt) => predictEvening(typeof c === 'function' ? c : () => c, ev, LAT, LON, 0)!

describe('sun', () => {
  const near = (ms: number, h: number, m: number) => Math.abs(((ms / 60000) % 1440) - (h * 60 + m))
  it('matches the published Lisbon sunset (17:21 UTC, 2026-12-26)', () => {
    expect(near(ev.sunset, 17, 21)).toBeLessThan(1.5)
    expect(ev.azimuth).toBeGreaterThan(238)
    expect(ev.azimuth).toBeLessThan(243)
  })
  it('sets due west at the equinox', () => {
    expect(sunEvents(Date.UTC(2026, 2, 20, 12), 0, 0)!.azimuth).toBeCloseTo(270, 0)
  })
  it('has no sunset in polar summer or winter', () => {
    expect(sunEvents(Date.UTC(2026, 5, 21, 11), 70, 19)).toBeNull()
    expect(sunEvents(Date.UTC(2026, 11, 21, 11), 70, 19)).toBeNull()
  })
  it.each([['Pacific/Apia', -13.8, -171.8], ['Pacific/Kiritimati', 1.9, -157.4], ['Pacific/Auckland', -36.8, 174.8], ['Pacific/Honolulu', 21.3, -157.9]])(
    'keeps the local date in %s', (tz, lat, lon) => {
      const noon = localNoon(Date.UTC(2026, 11, 26, 9), tz, 1)
      expect(clock(noon, tz)).toBe('12:00')
      const s = sunEvents(noon, lat, lon)!.sunset
      expect(s - noon).toBeGreaterThan(4 * HOUR)
      expect(s - noon).toBeLessThan(10 * HOUR)
    })
  it('finds local noon across a clock change', () => {
    expect(clock(localNoon(Date.UTC(2026, 9, 24, 12), 'Europe/Lisbon', 3), 'Europe/Lisbon')).toBe('12:00')
  })
})

describe('rays', () => {
  it('are stopped by the earth once the sun is far enough down', () => {
    expect(trace(uniform(), 0, 7.5, -2).light).toBe(1)
    expect(trace(uniform(), 0, 7.5, -4).light).toBe(0)
  })
  it('light high cloud for longer than low cloud', () => {
    expect(trace(uniform(), 0, 0.5, -1).light).toBe(0)
    expect(trace(uniform(), 0, 7.5, -1).light).toBe(1)
  })
  it('lose the sun higher up in thicker haze', () => {
    expect(hazeFadeAngle(0.1)).toBe(0)
    expect(hazeFadeAngle(0.8)).toBeGreaterThan(hazeFadeAngle(0.4))
  })
})

describe('outcomes', () => {
  it('clear sky → clean', () => expect(run(uniform()).outcome).toBe('clean'))
  it('open horizon under cirrus → afterglow, peaking after sunset', () => {
    const e = run(uniform({ high: 0.5 }))
    expect(e.outcome).toBe('afterglow')
    const mins = (e.metrics.glowAt - ev.sunset) / 60000
    expect(mins).toBeGreaterThan(5)
    expect(mins).toBeLessThan(25)
    expect(e.peak.to - e.peak.from).toBeGreaterThanOrEqual(4 * 60000)
  })
  it('solid low deck → overcast', () => expect(run(uniform({ low: 1, mid: 0.8 })).outcome).toBe('overcast'))
  it('deck overhead, clear far out → slot', () => {
    expect(run(DIST.map((d) => col({ low: d <= 25 ? 0.95 : 0.03 }))).outcome).toBe('slot')
  })
  it('low bank on the horizon under high cloud → hidden + afterglow', () => {
    expect(run(DIST.map((d) => col({ high: 0.7, low: d >= 100 && d < 200 ? 0.7 : 0 }))).outcome).toBe('hidden')
  })
  it('sun out until a distant bank → not described as gray', () => {
    const e = run(DIST.map((d) => col({ low: d >= 100 ? 0.6 : 0 })))
    expect(e.outcome).toBe('overcast')
    expect(e.headline).toMatch(/distant cloud/)
    expect(e.best).not.toBeNull()
    expect(run(uniform({ low: 1 })).best).toBeNull()
  })
  it('heavy aerosol → haze, moderate coastal aerosol stays clean', () => {
    expect(run(uniform({ aod: 0.7 })).outcome).toBe('haze')
    expect(run(uniform({ aod: 0.55 })).outcome).toBe('clean')
  })
  it('supports sunrise mode with pre-sunrise afterglow and eastward azimuth', () => {
    const rise = sunEvents(Date.UTC(2026, 11, 26, 12), LAT, LON, 'sunrise')!
    expect(rise.azimuth).toBeGreaterThan(110)
    expect(rise.azimuth).toBeLessThan(125)
    expect(rise.dusk!).toBeLessThan(rise.sunset)
    expect(rise.golden).toBeGreaterThan(rise.sunset)
    const e = predictEvening(() => uniform({ high: 0.5 }), rise, LAT, LON, 0)!
    expect(e.outcome).toBe('afterglow')
    expect(e.peak.to).toBeLessThanOrEqual(rise.sunset)
    expect(e.quality).toBeGreaterThan(70)
    expect(e.swatches).toHaveLength(5)
    e.phases.slice(1).forEach((x, i) => expect(x.from - e.phases[i].to).toBeLessThan(90_000))
  })
  it('deck that breaks up before sunset → clearing', () => {
    expect(run((t) => uniform({ low: t < ev.sunset - 1.5 * HOUR ? 0.95 : 0.1, high: 0.3 })).outcome).toBe('clearing')
  })
  it('phases are ordered and contiguous', () => {
    for (const c of [uniform(), uniform({ high: 0.5 }), uniform({ low: 1 }), uniform({ mid: 0.5 })]) {
      const p = run(c).phases
      p.slice(1).forEach((x, i) => expect(x.from - p[i].to).toBeLessThan(90_000))
      p.forEach((x) => expect(x.to).toBeGreaterThan(x.from))
    }
  })
})

describe('data', () => {
  it('estimates haze past the end of the aerosol forecast and stops at the end of the weather', () => {
    const time = [0, 1, 2].map((h) => h * 3600)
    const three = (v: number | null) => [v, v, v]
    const wx = DIST.map(() => ({ timezone: 'UTC', hourly: { time, cloud_cover_low: three(10), cloud_cover_mid: three(0), cloud_cover_high: three(0), visibility: three(10000) } }))
    const air = DIST.map(() => ({ timezone: 'UTC', hourly: { time, aerosol_optical_depth: [0.1, 0.1, null] } }))
    const a = buildAtmosphere(wx as any, air as any)
    expect(a.at(0.5 * HOUR)![0]).toMatchObject({ aod: 0.1, aodEstimated: false })
    expect(a.at(1.5 * HOUR)![0].aodEstimated).toBe(true)
    expect(a.at(5 * HOUR)).toBeNull()
  })
  it('does not redden clouds at midday', () => {
    const midday = skyState(uniform({ low: 0.5, mid: 0.5 }), 40)
    expect(midday.red.low[0]).toBe(0)
    expect(midday.red.mid[0]).toBe(0)
    expect(midday.horizonGlow).toBeGreaterThan(0)
    expect(skyState(uniform(), -20).horizonGlow).toBe(0)
  })
  it('reads typed coordinates including negative hemispheres and parentheses', () => {
    expect(parseCoordinates('38.72, -9.14')).toMatchObject({ lat: 38.72, lon: -9.14 })
    expect(parseCoordinates('33.9 S, 18.4 E')).toMatchObject({ lat: -33.9, lon: 18.4 })
    expect(parseCoordinates('-33.93°S, 18.42°E')).toMatchObject({ lat: -33.93, lon: 18.42 })
    expect(parseCoordinates('(37.77, -122.42)')).toMatchObject({ lat: 37.77, lon: -122.42 })
    expect(parseCoordinates('Lisbon')).toBeNull()
    expect(parseCoordinates('95, 10')).toBeNull()
  })
})
