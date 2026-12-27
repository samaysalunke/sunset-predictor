import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CorridorChart } from './Corridor'
import { DIST, OUTCOMES, corridorHaze, predictEvening, skyState, type Corridor, type Evening } from './model'
import { Search } from './Search'
import { Sky } from './Sky'
import { HOUR, MIN, sunEvents, type SunEvents } from './solar'
import { clock, compass, dayMonth, localNoon, weekday } from './time'
import { fetchAtmosphere, type Atmosphere, type Place } from './weather'

const DAYS = 7
const STORE = 'sunset-place'
const SUGGESTED: Place[] = [
  { name: 'Lisbon', region: 'Portugal', lat: 38.73, lon: -9.15, tz: 'Europe/Lisbon' },
  { name: 'Mumbai', region: 'India', lat: 19.07, lon: 72.88, tz: 'Asia/Kolkata' },
  { name: 'San Diego', region: 'United States', lat: 32.72, lon: -117.16, tz: 'America/Los_Angeles' },
  { name: 'Cape Town', region: 'South Africa', lat: -33.93, lon: 18.42, tz: 'Africa/Johannesburg' },
]

interface Day { noon: number; label: string; events: SunEvents | null; evening: Evening | null }

function firstDayOffset(place: Place, tz: string, now: number) {
  const noon = localNoon(now, tz, 0)
  const events = sunEvents(noon, place.lat, place.lon)
  const over = events && now > (events.dusk ?? events.sunset + HOUR)
  return { noon, events, first: over ? 1 : 0 }
}

function firstAzimuth(place: Place, tz: string, now: number) {
  const { events, first } = firstDayOffset(place, tz, now)
  if (first === 0 && events) return events.azimuth
  for (let i = first; i < DAYS + first; i++) {
    const ev = sunEvents(localNoon(now, tz, i), place.lat, place.lon)
    if (ev) return ev.azimuth
  }
  return 270
}

function listDays(place: Place, tz: string, now: number) {
  const today = firstDayOffset(place, tz, now)
  const first = today.first
  return Array.from({ length: DAYS }, (_, i) => {
    const offset = i + first
    const d = offset === 0
      ? { noon: today.noon, events: today.events }
      : (() => { const noon = localNoon(now, tz, offset); return { noon, events: sunEvents(noon, place.lat, place.lon) } })()
    return { ...d, label: offset === 0 ? 'Tonight' : offset === 1 ? 'Tomorrow' : weekday(d.noon, tz) }
  })
}

const loadPlace = (): Place | null => {
  try {
    const p = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && typeof p.name === 'string' ? p : null
  } catch { return null }
}

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; atmosphere: Atmosphere }

export function App() {
  const [place, setPlace] = useState<Place | null>(loadPlace)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [locating, setLocating] = useState(false)
  const [notice, setNotice] = useState('')

  const choose = useCallback((p: Place) => {
    setNotice('')
    setLoad({ status: 'loading' })
    setAttempt(0)
    setNow(Date.now())
    setPlace(p)
    try { localStorage.setItem(STORE, JSON.stringify(p)) } catch { /* private mode: just don't remember it */ }
  }, [])

  const locate = () => {
    if (!navigator.geolocation) { setNotice('This browser can’t share a location. Search for a place instead.'); return }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false)
        // Two decimals (~1 km) is finer than the forecast grid; no need to send more.
        const r = (v: number) => Math.round(v * 100) / 100
        choose({ name: 'Your location', region: `${r(coords.latitude)}, ${r(coords.longitude)}`, lat: r(coords.latitude), lon: r(coords.longitude), tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
      },
      (e) => {
        setLocating(false)
        setNotice(e.code === e.PERMISSION_DENIED
          ? 'Location access is off for this site. Allow it in your browser, or search for a place.'
          : 'Your location couldn’t be found. Try again, or search for a place.')
      },
      { timeout: 12_000, maximumAge: 10 * MIN },
    )
  }

  useEffect(() => {
    if (!place) return
    const ctl = new AbortController()
    const guessTz = place.tz ?? 'UTC'
    const bearing = firstAzimuth(place, guessTz, Date.now())
    setLoad({ status: 'loading' })
    fetchAtmosphere(place, bearing, ctl.signal, attempt > 0).then(
      (atmosphere) => setLoad({ status: 'ready', atmosphere }),
      () => { if (!ctl.signal.aborted) setLoad({ status: 'error', message: 'The cloud forecast couldn’t be loaded.' }) },
    )
    return () => ctl.abort()
  }, [place, attempt])

  const tz = load.status === 'ready' ? load.atmosphere.tz : place?.tz ?? 'UTC'
  const days: Day[] = useMemo(() => {
    if (!place) return []
    return listDays(place, tz, now).map((d, i) => ({
      ...d,
      evening: load.status === 'ready' && d.events ? predictEvening(load.atmosphere.at, d.events, place.lat, place.lon, i) : null,
    }))
  }, [place, load, tz, now])

  // Refresh stale forecasts (>30 min) or advance the day only when tonight's twilight actually rolls over.
  const latestCtx = useRef({ place, tz, firstNoon: days[0]?.noon ?? 0 })
  latestCtx.current = { place, tz, firstNoon: days[0]?.noon ?? 0 }
  useEffect(() => {
    let last = Date.now()
    const onShow = () => {
      if (document.visibilityState !== 'visible') return
      const cur = Date.now()
      if (cur - last > 30 * MIN) {
        last = cur
        setNow(cur)
        setAttempt((a) => a + 1)
        return
      }
      const { place: p, tz: curTz, firstNoon } = latestCtx.current
      if (p) {
        const nextFirst = firstDayOffset(p, curTz, cur)
        const nextNoon = nextFirst.first === 0 ? nextFirst.noon : localNoon(cur, curTz, 1)
        if (nextNoon !== firstNoon) setNow(cur)
      }
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])

  return (
    <>
      <header>
        <p className="brand">Sunset Predictor</p>
        <Search onPick={choose} onLocate={locate} locating={locating} />
      </header>
      {notice && <p className="notice" role="alert">{notice}</p>}
      {!place ? <Welcome onPick={choose} />
        : load.status === 'ready' && days.some((d) => d.evening)
          ? <Forecast key={`${place.lat},${place.lon}`} place={place} days={days} tz={tz} airQuality={load.atmosphere.airQuality} />
          : <Waiting place={place} load={load} days={days} tz={tz} tzKnown={load.status === 'ready' || !!place.tz} retry={() => setAttempt((a) => a + 1)} />}
      <footer>
        <p>Predictions assume a flat, sea-level horizon. Hills, buildings or trees can hide the last few degrees.</p>
        <p>Weather and air quality by <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0, CAMS). Place search by <a href="https://photon.komoot.io/">Photon</a> / <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>. Sun position is calculated in your browser.</p>
      </footer>
    </>
  )
}

const DEMO: Corridor = DIST.map((d) => ({
  low: d > 200 ? 0.1 : 0, mid: 0.25, high: 0.6, aod: 0.08, aodEstimated: false, visibility: null, humidity: null,
  rainChance: null, temp: null, pm25: null, dust: null,
}))

function Welcome({ onPick }: { onPick: (p: Place) => void }) {
  const state = useMemo(() => skyState(DEMO, -2.3), [])
  return (
    <main>
      <div className="stage"><Sky state={state} seed={4} label="Illustration of clouds lit from below after sunset" className="sky" /></div>
      <section className="wrap welcome">
        <h1>See how tonight’s sunset will unfold</h1>
        <p className="lede">Find out if the sun will reach the horizon, if the clouds will light up afterwards, and which minutes to be outside for. Use your location, search for a place, or start with one of these.</p>
        <div className="chips">{SUGGESTED.map((p) => <button key={p.name} onClick={() => onPick(p)}>{p.name}</button>)}</div>
        <p className="quiet">The sky above is an illustration, not a forecast.</p>
      </section>
    </main>
  )
}

function Waiting({ place, load, days, tz, tzKnown, retry }: { place: Place; load: Load; days: Day[]; tz: string; tzKnown: boolean; retry: () => void }) {
  const first = days[0]
  const polar = days.length > 0 && days.every((d) => !d.events)
  const sun = first?.events && tzKnown
    ? `Sunset is at ${clock(first.events.sunset, tz)}, toward ${compass(first.events.azimuth)} (${Math.round(first.events.azimuth)}°).` : ''
  return (
    <main className="wrap waiting" aria-live="polite">
      <p className="where">{place.name}{place.region && <span> {place.region}</span>}</p>
      {polar ? <><h1>No sunset here this week</h1><p className="lede">The sun stays above or below the horizon all day at this latitude. Try somewhere closer to the equator.</p></>
        : load.status === 'loading' ? <><h1>Reading the sky toward the sunset…</h1><p className="lede">{sun}</p></>
        : <>
            <h1>{load.status === 'error' ? load.message : 'There’s no cloud forecast for this spot'}</h1>
            <p className="lede">{sun} {load.status === 'error' && 'Check your connection and try again.'}</p>
            <button className="primary" onClick={retry}>Try again</button>
          </>}
    </main>
  )
}

function Forecast({ place, days, tz, airQuality }: { place: Place; days: Day[]; tz: string; airQuality: boolean }) {
  const [picked, setPicked] = useState(() => days.findIndex((d) => d.evening))
  const index = days[picked]?.evening ? picked : days.findIndex((d) => d.evening)
  const day = days[index]
  const best = useMemo(
    () => days.reduce((b, d, i) => (d.evening && d.evening.score > (days[b].evening?.score ?? -1) ? i : b), index),
    [days, index],
  )
  const weekStates = useMemo(
    () => days.map((d) => (d.evening ? d.evening.stateAt(d.evening.bestMoment) : null)),
    [days],
  )
  const top = useRef<HTMLElement>(null)
  return (
    <main ref={top}>
      <EveningView key={day.noon} place={place} day={day} tz={tz} index={index} airQuality={airQuality} />
      <section className="wrap" aria-labelledby="week">
        <h2 id="week">The next {days.length} evenings</h2>
        <ol className="week">
          {days.map((d, i) => (
            <li key={d.noon}>
              <button disabled={!d.evening} aria-pressed={i === index} onClick={() => {
                setPicked(i)
                top.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
              }}>
                {weekStates[i] ? <Sky state={weekStates[i]!} seed={i} label="" /> : <div className="blank" />}
                <span className="day"><strong>{d.label}</strong> {dayMonth(d.noon, tz)}</span>
                <span className="verdict">{d.evening ? d.evening.short : d.events ? 'No forecast yet' : 'No sunset'}</span>
                <span className="times">
                  {d.events && <>Sunset {clock(d.events.sunset, tz)}</>}
                  {d.evening?.best && <><br />Best {clock(d.evening.best.from, tz)} to {clock(d.evening.best.to, tz)}</>}
                </span>
                {i === best && days[best].evening!.score > 3 && <em>Best this week</em>}
              </button>
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}

function EveningView({ place, day, tz, index, airQuality }: { place: Place; day: Day; tz: string; index: number; airQuality: boolean }) {
  const e = day.evening!
  const ev = e.events
  const start = Math.max(ev.golden, ev.sunset - 75 * MIN)
  const end = Math.min(e.phases[e.phases.length - 1].to, ev.sunset + 90 * MIN)
  const [t, setT] = useState(e.bestMoment)
  const [playing, setPlaying] = useState(false)
  const at = Math.min(end, Math.max(start, t))
  const state = useMemo(() => e.stateAt(at), [e, at])
  const phase = e.phases.find((p) => at < p.to) ?? e.phases[e.phases.length - 1]
  const rel = Math.round((at - ev.sunset) / MIN)
  const relText = rel === 0 ? 'at sunset' : `${Math.abs(rel)} min ${rel < 0 ? 'before' : 'after'} sunset`
  const pos = (ms: number) => ((Math.min(end, Math.max(start, ms)) - start) / (end - start)) * 100

  const phaseItems = useMemo(() => e.phases.map((p) => {
    const mid = p.id === 'golden' ? Math.max(p.from, ev.sunset - 25 * MIN) : p.id === 'touch' ? p.from : (p.from + p.to) / 2
    return { p, mid, state: e.stateAt(mid) }
  }), [e, ev.sunset])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let prev = performance.now()
    const tick = (n: number) => {
      const dt = n - prev
      prev = n
      setT((v) => Math.min(end, v + (dt / 14_000) * (end - start)))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, start, end])
  useEffect(() => { if (at >= end) setPlaying(false) }, [at, end])

  return (
    <>
      <div className="stage">
        <Sky state={state} seed={index} className="sky" label={`Predicted sky at ${clock(at, tz)}, ${relText}: ${phase.note}`} />
      </div>
      <div className="horizon">
        <div className="track">
          {e.best && <div className="band" style={{ left: `${pos(e.best.from)}%`, width: `${pos(e.best.to) - pos(e.best.from)}%` }} />}
          <div className="mark" style={{ left: `${pos(ev.sunset)}%` }} />
          <input type="range" min={start} max={end} step={MIN / 4} value={at} aria-label="Time of evening"
            aria-valuetext={`${clock(at, tz)}, ${relText}, ${phase.name}`}
            onKeyDown={(k) => {
              const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[k.key]
              if (d) { k.preventDefault(); setPlaying(false); setT(at + d * MIN) }
            }}
            onChange={(x) => { setPlaying(false); setT(Number(x.target.value)) }} />
        </div>
        <div className="readout">
          <button className="play" onClick={() => { if (!playing && at >= end - MIN) setT(start); setPlaying(!playing) }}>
            {playing ? 'Pause' : 'Play the evening'}
          </button>
          <p><strong>{clock(at, tz)}</strong> {relText}</p>
          <p className="facing">Facing {compass(ev.azimuth)}, {Math.round(ev.azimuth)}°</p>
        </div>
      </div>

      <EveningSummary place={place} day={day} e={e} tz={tz} />

      <section className="wrap" aria-labelledby="phases">
        <h2 id="phases">Minute by minute</h2>
        <ol className="phases">
          {phaseItems.map(({ p, mid, state: phaseState }) => (
            <li key={p.id}>
              <button aria-pressed={p === phase} onClick={() => { setPlaying(false); setT(mid) }}>
                <Sky state={phaseState} seed={index} label="" />
                <span className="when">{clock(p.from, tz)} to {clock(p.to, tz)}</span>
                <strong>{p.name}</strong>
                <span className="note">{p.note}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <EveningWhy e={e} airQuality={airQuality} />
    </>
  )
}

const EveningSummary = memo(function EveningSummary({ place, day, e, tz }: { place: Place; day: Day; e: Evening; tz: string }) {
  const ev = e.events
  const steady = e.agree / Math.max(1, e.trials)
  return (
    <section className="wrap answer">
      <div>
        <p className="where">{place.name}{place.region && <span> {place.region}</span>}<span> · {day.label}, {dayMonth(day.noon, tz)}</span></p>
        <h1>{e.headline}</h1>
        <p className="lede">{e.summary}</p>
        <p className="quiet">
          {steady >= 0.8 ? 'Steady forecast' : steady >= 0.5 ? 'Could shift' : 'Toss-up'}: this result held in {e.agree} of {e.trials} runs with the forecast nudged.
          {e.alternative && steady < 0.8 && <> The most likely alternative is “{OUTCOMES[e.alternative].name.toLowerCase()}”.</>}
        </p>
      </div>
      <dl className="answers">
        <div><dt>Best minutes</dt><dd>{e.best ? `${clock(e.best.from, tz)} to ${clock(e.best.to, tz)}` : 'None stand out'}</dd><dd>Sunset at {clock(ev.sunset, tz)}</dd></div>
        <div><dt>Sun reaches the horizon?</dt><dd>{e.sunAnswer.value}</dd><dd>{e.sunAnswer.detail}</dd></div>
        <div><dt>Color after sunset?</dt><dd>{e.glowAnswer.value}</dd><dd>{e.glowAnswer.detail}</dd></div>
      </dl>
    </section>
  )
})

const EveningWhy = memo(function EveningWhy({ e, airQuality }: { e: Evening; airQuality: boolean }) {
  const c = e.corridor[0]
  return (
    <section className="wrap why" aria-labelledby="why">
      <h2 id="why">Why it should look like this</h2>
      <CorridorChart evening={e} />
      <div className="proof">
        <ul>{e.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <dl className="numbers">
          <Stat k="Humidity" v={c.humidity == null ? null : `${Math.round(c.humidity)}%`} />
          <Stat k="Visibility" v={c.visibility == null ? null : `${Math.round(c.visibility / 1000)} km`} />
          <Stat k={c.aodEstimated ? 'Haze depth, estimated' : 'Haze depth'} v={corridorHaze(e.corridor).toFixed(2)} />
          <Stat k="Fine particles" v={c.pm25 == null ? null : `${Math.round(c.pm25)} µg/m³`} />
          <Stat k="Dust" v={c.dust == null ? null : `${Math.round(c.dust)} µg/m³`} />
          <Stat k="Rain chance" v={c.rainChance == null ? null : `${Math.round(c.rainChance)}%`} />
          <Stat k="Temperature" v={c.temp == null ? null : `${Math.round(c.temp)} °C`} />
        </dl>
      </div>
      <p className="quiet">
        {!airQuality ? 'Air quality data didn’t load, so haze is estimated from visibility. ' : c.aodEstimated ? 'Haze forecasts only reach about four days out, so this evening’s is estimated from visibility. ' : ''}
        Conditions are for the minute of sunset. Cloud past 240 km is assumed to match the last sample.
      </p>
    </section>
  )
})

const Stat = ({ k, v }: { k: string; v: string | null }) => (v == null ? null : <div><dt>{k}</dt><dd>{v}</dd></div>)
