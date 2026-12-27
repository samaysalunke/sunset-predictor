import { HOUR } from './solar'

const cache = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string, key: string, opts: Intl.DateTimeFormatOptions, locale?: string) {
  const k = tz + key
  let f = cache.get(k)
  if (!f) cache.set(k, (f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: tz })))
  return f
}

export const clock = (ms: number, tz: string) =>
  fmt(tz, 'clock', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en-GB').format(ms)
export const weekday = (ms: number, tz: string) => fmt(tz, 'wd', { weekday: 'long' }, 'en').format(ms)
export const dayMonth = (ms: number, tz: string) => fmt(tz, 'dm', { day: 'numeric', month: 'short' }, 'en').format(ms)

function parts(ms: number, tz: string) {
  const p = fmt(tz, 'parts', {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }, 'en-US').formatToParts(ms)
  const n = (t: string) => Number(p.find((x) => x.type === t)!.value)
  return { y: n('year'), m: n('month'), d: n('day'), asUtc: Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute')) }
}

/** The instant of 12:00 local time, `add` days after the local date of `ms`. */
export function localNoon(ms: number, tz: string, add = 0) {
  const { y, m, d, asUtc } = parts(ms, tz)
  const wall = Date.UTC(y, m - 1, d + add, 12)
  const guess = wall - (asUtc - Math.floor(ms / 60000) * 60000)
  // Correct once for a clock change between now and then.
  const err = wall - parts(guess, tz).asUtc
  return Math.abs(err) <= 3 * HOUR ? guess + err : guess
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
export const compass = (deg: number) => COMPASS[Math.round(deg / 22.5) % 16]

export function formatCountdown(targetMs: number, nowMs: number, label: string): string | null {
  const diff = targetMs - nowMs
  if (diff < -45 * 60_000 || diff > 36 * HOUR) return null
  if (Math.abs(diff) < 60_000) return `${label} now`
  if (diff < 0) return `${label} ${Math.round(-diff / 60_000)}m ago`
  const totalMin = Math.round(diff / 60_000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${label} in ${m}m`
  return m === 0 ? `${label} in ${h}h` : `${label} in ${h}h ${m}m`
}
