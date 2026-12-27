import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { BurnChart, CorridorChart } from './Corridor'
import { CorridorMap } from './CorridorMap'
import { DIST, OUTCOMES, corridorHaze, predictEvening, skyState, type Corridor, type Evening } from './model'
import { Search } from './Search'
import { Sky } from './Sky'
import { HOUR, MIN, sunEvents, type SunEvents, type SunMode } from './solar'
import { clock, compass, dayMonth, formatCountdown, localNoon, weekday } from './time'
import { fetchDualAtmosphere, type DualAtmosphere, type Place } from './weather'

const DAYS = 7
const STORE = 'sunset-place'
const SUGGESTED: Place[] = [
  { name: 'Goa', region: 'India', lat: 15.30, lon: 74.09, tz: 'Asia/Kolkata' },
  { name: 'Lisbon', region: 'Portugal', lat: 38.73, lon: -9.15, tz: 'Europe/Lisbon' },
  { name: 'San Diego', region: 'United States', lat: 32.72, lon: -117.16, tz: 'America/Los_Angeles' },
  { name: 'Cape Town', region: 'South Africa', lat: -33.93, lon: 18.42, tz: 'Africa/Johannesburg' },
  { name: 'Santorini', region: 'Greece', lat: 36.39, lon: 25.46, tz: 'Europe/Athens' },
]

interface Slot {
  id: string
  mode: SunMode
  noon: number
  offset: number
  label: string
  events: SunEvents
  evening: Evening | null
}

function eventWindow(ev: SunEvents, evening: Evening | null) {
  if (ev.mode === 'sunrise') {
    const start = Math.max(evening?.phases[0]?.from ?? ev.dusk ?? ev.sunset - 55 * MIN, ev.sunset - 75 * MIN)
    const end = Math.min(ev.golden, ev.sunset + 75 * MIN)
    return { start, end }
  }
  const start = Math.max(ev.golden, ev.sunset - 75 * MIN)
  const end = Math.min(evening?.phases[evening.phases.length - 1]?.to ?? ev.dusk ?? ev.sunset + 60 * MIN, ev.sunset + 90 * MIN)
  return { start, end }
}

function sampleAzimuths(place: Place, tz: string, now: number) {
  let sunsetAz = 270
  let sunriseAz = 90
  for (let i = 0; i < DAYS; i++) {
    const noon = localNoon(now, tz, i)
    const setEv = sunEvents(noon, place.lat, place.lon, 'sunset')
    const riseEv = sunEvents(noon, place.lat, place.lon, 'sunrise')
    if (setEv) sunsetAz = setEv.azimuth
    if (riseEv) sunriseAz = riseEv.azimuth
    if (setEv && riseEv) break
  }
  return { sunsetAz, sunriseAz }
}

function listUpcomingSlots(place: Place, tz: string, now: number, atm: DualAtmosphere | null): Slot[] {
  const out: Slot[] = []
  for (let i = 0; i < DAYS; i++) {
    const noon = localNoon(now, tz, i)
    for (const mode of ['sunrise', 'sunset'] as const) {
      const ev = sunEvents(noon, place.lat, place.lon, mode)
      if (!ev) continue
      const cutoff = mode === 'sunrise'
        ? ev.golden + 20 * MIN
        : (ev.dusk ?? ev.sunset + HOUR) + 15 * MIN
      if (now > cutoff) continue
      const evening = atm
        ? predictEvening(mode === 'sunrise' ? atm.sunrise : atm.sunset, ev, place.lat, place.lon, i)
        : null
      const label = i === 0
        ? (mode === 'sunrise' ? 'This morning' : 'Tonight')
        : i === 1
          ? (mode === 'sunrise' ? 'Tomorrow morning' : 'Tomorrow evening')
          : `${weekday(noon, tz)} ${mode === 'sunrise' ? 'morning' : 'evening'}`
      out.push({ id: `${noon}-${mode}`, mode, noon, offset: i, label, events: ev, evening })
    }
  }
  out.sort((a, b) => a.events.sunset - b.events.sunset)
  return out
}

const loadPlace = (): Place | null => {
  try {
    const p = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && typeof p.name === 'string' ? p : null
  } catch { return null }
}

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; atmosphere: DualAtmosphere }

export function App() {
  const [place, setPlace] = useState<Place | null>(loadPlace)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [clockNow, setClockNow] = useState(Date.now)
  const [locating, setLocating] = useState(false)
  const [notice, setNotice] = useState('')

  const choose = useCallback((p: Place) => {
    setNotice('')
    setLoad({ status: 'loading' })
    setAttempt(0)
    const cur = Date.now()
    setNow(cur)
    setClockNow(cur)
    setPlace(p)
    try { localStorage.setItem(STORE, JSON.stringify(p)) } catch { /* private mode */ }
  }, [])

  const locate = () => {
    if (!navigator.geolocation) { setNotice('This browser can’t share a location. Search for a place instead.'); return }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false)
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
    const { sunsetAz, sunriseAz } = sampleAzimuths(place, guessTz, Date.now())
    setLoad({ status: 'loading' })
    fetchDualAtmosphere(place, sunsetAz, sunriseAz, ctl.signal, attempt > 0).then(
      (atmosphere) => setLoad({ status: 'ready', atmosphere }),
      () => { if (!ctl.signal.aborted) setLoad({ status: 'error', message: 'The cloud forecast couldn’t be loaded.' }) },
    )
    return () => ctl.abort()
  }, [place, attempt])

  // Live minute ticker for countdowns and live-time tracking without recomputing forecasts.
  useEffect(() => {
    const id = setInterval(() => setClockNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const tz = load.status === 'ready' ? load.atmosphere.tz : place?.tz ?? 'UTC'
  const slots: Slot[] = useMemo(() => {
    if (!place) return []
    return listUpcomingSlots(place, tz, now, load.status === 'ready' ? load.atmosphere : null)
  }, [place, load, tz, now])

  // Refresh stale forecasts (>30 min) or advance automatically when the current event ends.
  const latestCtx = useRef({ place, tz, firstId: slots[0]?.id ?? '' })
  latestCtx.current = { place, tz, firstId: slots[0]?.id ?? '' }
  useEffect(() => {
    let last = Date.now()
    const onShow = () => {
      if (document.visibilityState !== 'visible') return
      const cur = Date.now()
      setClockNow(cur)
      if (cur - last > 30 * MIN) {
        last = cur
        setNow(cur)
        setAttempt((a) => a + 1)
        return
      }
      const { place: p, tz: curTz, firstId } = latestCtx.current
      if (p) {
        const nextFirst = listUpcomingSlots(p, curTz, cur, null)[0]?.id ?? ''
        if (nextFirst !== firstId) setNow(cur)
      }
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])

  return (
    <div className="shell">
      <header className="topbar">
        <p className="brand">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <defs>
              <linearGradient id="sunMark" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffd36b" />
                <stop offset="100%" stopColor="#ff6f59" />
              </linearGradient>
            </defs>
            <path d="M5 15a7 7 0 0 1 14 0z" fill="url(#sunMark)" />
            <path d="M2.5 17.5h19" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" opacity="0.7" />
            <path d="M6.5 20.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.35" />
          </svg>
          <span>Sunset Predictor</span>
        </p>
        <Search onPick={choose} onLocate={locate} locating={locating} />
      </header>
      {notice && <p className="notice" role="alert">{notice}</p>}
      {!place ? <Welcome onPick={choose} />
        : load.status === 'ready' && slots.some((s) => s.evening)
          ? <Forecast key={`${place.lat},${place.lon}`} place={place} slots={slots} tz={tz} airQuality={load.atmosphere.airQuality} clockNow={clockNow} />
          : <Waiting place={place} load={load} slots={slots} tz={tz} tzKnown={load.status === 'ready' || !!place.tz} retry={() => setAttempt((a) => a + 1)} />}
      <footer>
        <p>Predictions model a sea-level horizon using curved-earth ray marching along the solar azimuth. Hills, buildings, or trees can obscure the final degrees.</p>
        <p>Weather &amp; air quality by <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0, CAMS) · Place search by <a href="https://photon.komoot.io/">Photon</a> / <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Solar geometry computed locally.</p>
      </footer>
    </div>
  )
}

const DEMO: Corridor = DIST.map((d) => ({
  low: d > 200 ? 0.1 : 0, mid: 0.28, high: 0.62, aod: 0.14, aodEstimated: false, visibility: null, humidity: null,
  rainChance: null, temp: null, pm25: null, dust: null,
}))

function Welcome({ onPick }: { onPick: (p: Place) => void }) {
  const state = useMemo(() => skyState(DEMO, -2.1), [])
  return (
    <main>
      <section className="hero-section">
        <div className="stage">
          <Sky state={state} seed={4} label="Atmospheric illustration of clouds lit from below during twilight" className="sky" />
          <div className="stage-scrim" aria-hidden="true" />
        </div>
        <div className="hero-overlay wrap">
          <div className="hero-copy">
            <p className="eyebrow">Live atmospheric ray-marching</p>
            <h1>See the sky right now, and slide forward into golden hour</h1>
            <p className="lede">We trace sunlight 240 km across three cloud layers along the exact solar bearing—automatically tracking whichever sunrise or sunset comes next and letting you scrub straight into the future.</p>
            <div className="chips">
              {SUGGESTED.map((p) => (
                <button key={p.name} onClick={() => onPick(p)}>
                  <strong>{p.name}</strong> <span>{p.region}</span>
                </button>
              ))}
            </div>
            <p className="quiet">Illustrative twilight sky above. Pick a spot or tap Near me for live conditions.</p>
          </div>
        </div>
      </section>
    </main>
  )
}

function Waiting({ place, load, slots, tz, tzKnown, retry }: { place: Place; load: Load; slots: Slot[]; tz: string; tzKnown: boolean; retry: () => void }) {
  const first = slots[0]
  const polar = load.status === 'ready' && slots.length === 0
  const label = first?.mode === 'sunrise' ? 'Sunrise' : 'Sunset'
  const sun = first && tzKnown
    ? `Next ${label.toLowerCase()} is at ${clock(first.events.sunset, tz)}, toward ${compass(first.events.azimuth)} (${Math.round(first.events.azimuth)}°).` : ''
  return (
    <main className="wrap waiting" aria-live="polite">
      <div className="glass waiting-card">
        <p className="eyebrow">{place.name}{place.region && ` · ${place.region}`}</p>
        {polar ? <><h1>No sunrise or sunset here this week</h1><p className="lede">The sun stays above or below the horizon all day at this latitude. Try somewhere closer to the equator.</p></>
          : load.status === 'loading' ? <><h1>Tracing the sky 240 km along the horizon…</h1><p className="lede">{sun}</p><div className="pulse-bar" aria-hidden="true" /></>
          : <>
              <h1>{load.status === 'error' ? load.message : 'There’s no cloud forecast for this spot'}</h1>
              <p className="lede">{sun} {load.status === 'error' && 'Check your connection and try again.'}</p>
              <button className="primary" onClick={retry}>Try again</button>
            </>}
      </div>
    </main>
  )
}

function Forecast({ place, slots, tz, airQuality, clockNow }: { place: Place; slots: Slot[]; tz: string; airQuality: boolean; clockNow: number }) {
  const [picked, setPicked] = useState(() => slots.findIndex((s) => s.evening))
  const [filter, setFilter] = useState<'all' | 'sunset' | 'sunrise'>('all')
  const index = slots[picked]?.evening ? picked : slots.findIndex((s) => s.evening)
  const slot = slots[index]
  const best = useMemo(
    () => slots.reduce((b, s, i) => (s.evening && s.evening.score > (slots[b].evening?.score ?? -1) ? i : b), index),
    [slots, index],
  )
  const slotStates = useMemo(
    () => slots.map((s) => (s.evening ? s.evening.stateAt(s.evening.bestMoment) : null)),
    [slots],
  )
  const top = useRef<HTMLElement>(null)
  const accent = slot.evening?.accent ?? '#ff9d5c'

  const selectSlot = useCallback((i: number, scroll = false) => {
    setPicked(i)
    if (scroll) {
      top.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
  }, [])

  const prevIdx = useMemo(() => {
    for (let i = index - 1; i >= 0; i--) if (slots[i].evening) return i
    return -1
  }, [slots, index])
  const nextIdx = useMemo(() => {
    for (let i = index + 1; i < slots.length; i++) if (slots[i].evening) return i
    return -1
  }, [slots, index])

  const visibleSlots = useMemo(
    () => slots.map((s, i) => ({ s, i })).filter(({ s }) => filter === 'all' || s.mode === filter),
    [slots, filter],
  )

  return (
    <main ref={top} style={{ '--accent': accent } as CSSProperties}>
      <SlotView
        key={slot.id}
        place={place}
        slot={slot}
        tz={tz}
        index={index}
        isCurrent={index === 0}
        airQuality={airQuality}
        clockNow={clockNow}
        prevSlot={prevIdx >= 0 ? slots[prevIdx] : null}
        nextSlot={nextIdx >= 0 ? slots[nextIdx] : null}
        onPrev={prevIdx >= 0 ? () => selectSlot(prevIdx) : undefined}
        onNext={nextIdx >= 0 ? () => selectSlot(nextIdx) : undefined}
      />

      <section className="wrap week-section" aria-labelledby="week">
        <div className="section-head">
          <div>
            <h2 id="week">Upcoming skies</h2>
            <p className="section-sub">Every sunrise and sunset in chronological order—tap any to explore</p>
          </div>
          <div className="filter-pills" role="group" aria-label="Filter upcoming skies">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
            <button type="button" aria-pressed={filter === 'sunset'} onClick={() => setFilter('sunset')}>Sunsets</button>
            <button type="button" aria-pressed={filter === 'sunrise'} onClick={() => setFilter('sunrise')}>Sunrises</button>
          </div>
        </div>
        <ol className="week">
          {visibleSlots.map(({ s, i }) => (
            <li key={s.id}>
              <button disabled={!s.evening} aria-pressed={i === index} className="glass week-card" onClick={() => selectSlot(i, true)}>
                <div className="week-thumb">
                  {slotStates[i] ? <Sky state={slotStates[i]!} seed={i} label="" /> : <div className="blank" />}
                  {s.evening && (
                    <span className="score-chip" style={{ '--chip': s.evening.accent } as CSSProperties}>
                      {s.evening.quality}
                    </span>
                  )}
                </div>
                <div className="week-meta">
                  <span className="day">
                    <strong>{s.label}</strong>
                    <span className={`kind-tag ${s.mode}`}>{s.mode === 'sunrise' ? '↗ Sunrise' : '↘ Sunset'}</span>
                    <span>{dayMonth(s.noon, tz)}</span>
                  </span>
                  <span className="verdict">{s.evening ? s.evening.short : 'No forecast yet'}</span>
                </div>
                <div className="week-times">
                  <span>{s.mode === 'sunrise' ? 'Sunrise' : 'Sunset'} <strong>{clock(s.events.sunset, tz)}</strong></span>
                  {s.evening?.best && <span className="best-range">Best {clock(s.evening.best.from, tz)}–{clock(s.evening.best.to, tz)}</span>}
                </div>
                <div className="week-badges">
                  {s.evening && <span className="tier-pill">{s.evening.tier}</span>}
                  {i === 0 && <span className="next-tag">Up next</span>}
                  {i === best && slots[best].evening!.quality >= 50 && <em>Best this week</em>}
                </div>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}

function SlotView({
  place, slot, tz, index, isCurrent, airQuality, clockNow, prevSlot, nextSlot, onPrev, onNext,
}: {
  place: Place
  slot: Slot
  tz: string
  index: number
  isCurrent: boolean
  airQuality: boolean
  clockNow: number
  prevSlot: Slot | null
  nextSlot: Slot | null
  onPrev?: () => void
  onNext?: () => void
}) {
  const e = slot.evening!
  const ev = e.events
  const isRise = e.mode === 'sunrise'
  const win = eventWindow(ev, e)

  // On the active/upcoming event, default to showing NOW (live sky) and let the slider move forward into the future.
  const canStartAtNow = isCurrent && clockNow <= win.end
  const hasLeadGap = canStartAtNow && clockNow < win.start - 5 * MIN
  const [zoomTwilight, setZoomTwilight] = useState(false)

  const start = canStartAtNow && !zoomTwilight ? Math.min(clockNow, win.start) : win.start
  const end = win.end

  const [t, setT] = useState(() => (canStartAtNow ? Math.min(end, clockNow) : e.bestMoment))
  const [playing, setPlaying] = useState(false)
  const at = Math.min(end, Math.max(start, t))
  const state = useMemo(() => e.stateAt(at), [e, at])
  const phase = e.phases.find((p) => at >= p.from && at < p.to)
    ?? (at < win.start ? null : e.phases[e.phases.length - 1])

  const isLiveNow = isCurrent && Math.abs(at - clockNow) < 2 * MIN
  const rel = Math.round((at - ev.sunset) / MIN)
  const eventWord = isRise ? 'sunrise' : 'sunset'
  const relText = rel === 0
    ? `at ${eventWord}`
    : Math.abs(rel) >= 90
      ? `${Math.floor(Math.abs(rel) / 60)}h ${Math.abs(rel) % 60}m ${rel < 0 ? 'before' : 'after'} ${eventWord}`
      : `${Math.abs(rel)} min ${rel < 0 ? 'before' : 'after'} ${eventWord}`

  const pos = (ms: number) => ((Math.min(end, Math.max(start, ms)) - start) / Math.max(1, end - start)) * 100

  const phaseItems = useMemo(() => e.phases.map((p) => {
    const mid = p.id === 'golden'
      ? (isRise ? Math.min(p.to, ev.sunset + 22 * MIN) : Math.max(p.from, ev.sunset - 25 * MIN))
      : p.id === 'touch' ? p.from : (p.from + p.to) / 2
    return { p, mid, state: e.stateAt(mid) }
  }), [e, ev.sunset, isRise])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let prev = performance.now()
    const duration = (end - start) > 3 * HOUR ? 18_000 : 14_000
    const tick = (n: number) => {
      const dt = n - prev
      prev = n
      setT((v) => Math.min(end, v + (dt / duration) * (end - start)))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, start, end])
  useEffect(() => { if (at >= end) setPlaying(false) }, [at, end])

  const countdown = formatCountdown(ev.sunset, clockNow, isRise ? 'Sunrise' : 'Sunset')
  const peakCountdown = e.best ? formatCountdown(e.best.from, clockNow, 'Best light') : null
  const sliderStep = (end - start) > 3 * HOUR ? MIN : MIN / 4

  const jumpToNow = () => {
    setPlaying(false)
    setZoomTwilight(false)
    setT(Math.min(end, clockNow))
  }
  const jumpToPeak = () => {
    setPlaying(false)
    setT(e.bestMoment)
  }

  return (
    <>
      <section className="hero-section">
        <div className="stage">
          <Sky state={state} seed={index} className="sky" label={`Sky at ${clock(at, tz)}, ${relText}: ${phase?.note ?? 'Live sky before twilight'}`} />
          <div className="stage-scrim" aria-hidden="true" />
        </div>

        <div className="hero-overlay wrap">
          <div className="hero-grid">
            <div className="hero-copy">
              <div className="hero-pills">
                <span className="pill where-pill">{place.name}{place.region && <span> · {place.region}</span>}</span>
                <span className="pill date-pill">
                  {isRise ? '↗' : '↘'} {slot.label}, {dayMonth(slot.noon, tz)}
                </span>
                {isLiveNow ? (
                  <span className="pill live-pill"><i className="dot" aria-hidden="true" />Live now · {countdown ?? clock(at, tz)}</span>
                ) : countdown ? (
                  <span className="pill live-pill"><i className="dot" aria-hidden="true" />{countdown}</span>
                ) : null}
              </div>
              <h1>{e.headline}</h1>
              <p className="lede">{e.summary}</p>
            </div>
            <QualityCard e={e} />
          </div>
        </div>
      </section>

      <div className="wrap timeline-wrap">
        <div className="glass timeline-bar">
          <div className="track">
            {e.best && <div className="band" style={{ left: `${pos(e.best.from)}%`, width: `${Math.max(2, pos(e.best.to) - pos(e.best.from))}%` }} />}
            {canStartAtNow && clockNow >= start && clockNow <= end && (
              <div className="now-mark" style={{ left: `${pos(clockNow)}%` }} title={`Now (${clock(clockNow, tz)})`} />
            )}
            <div className="mark" style={{ left: `${pos(ev.sunset)}%` }} title={`${isRise ? 'Sunrise' : 'Sunset'} ${clock(ev.sunset, tz)}`} />
            <input type="range" min={start} max={end} step={sliderStep} value={at} aria-label="Move through time"
              aria-valuetext={`${clock(at, tz)}, ${relText}${phase ? `, ${phase.name}` : ''}`}
              onKeyDown={(k) => {
                const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[k.key]
                if (d) { k.preventDefault(); setPlaying(false); setT(at + d * (sliderStep * 4)) }
              }}
              onChange={(x) => { setPlaying(false); setT(Number(x.target.value)) }} />
          </div>

          <div className="track-ticks" aria-hidden="true">
            <span>{canStartAtNow && !zoomTwilight && Math.abs(start - clockNow) < 2 * MIN ? `Now (${clock(start, tz)})` : clock(start, tz)}</span>
            <span>{isRise ? 'Sunrise' : 'Sunset'} {clock(ev.sunset, tz)}</span>
            <span>{clock(end, tz)}</span>
          </div>

          <div className="readout">
            <div className="controls-left">
              <button className="play" onClick={() => { if (!playing && at >= end - MIN) setT(start); setPlaying(!playing) }}>
                {playing ? (
                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="3" y="2.5" width="3.5" height="11" rx="1" fill="currentColor" /><rect x="9.5" y="2.5" width="3.5" height="11" rx="1" fill="currentColor" /></svg>
                ) : (
                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><polygon points="3.5,2 13.5,8 3.5,14" fill="currentColor" /></svg>
                )}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>
              {canStartAtNow && (
                <button className="chip-btn" aria-pressed={isLiveNow} onClick={jumpToNow}>Now</button>
              )}
              <button className="chip-btn" aria-pressed={Math.abs(at - e.bestMoment) < 2 * MIN && !isLiveNow} onClick={jumpToPeak}>
                {e.best ? 'Peak' : isRise ? 'Sunrise' : 'Sunset'}
              </button>
              {hasLeadGap && (
                <button className="chip-btn" aria-pressed={zoomTwilight} onClick={() => {
                  setPlaying(false)
                  setZoomTwilight((z) => {
                    const next = !z
                    if (next && at < win.start) setT(e.bestMoment)
                    return next
                  })
                }}>
                  {zoomTwilight ? 'From now' : 'Zoom event'}
                </button>
              )}
            </div>

            <div className="readout-time">
              <strong>{clock(at, tz)}</strong>
              <span>{isLiveNow ? `Now · ${relText}` : relText}</span>
              <span className="elev-chip">Sun {state.elev >= 0 ? '+' : ''}{state.elev.toFixed(1)}°</span>
            </div>

            <div className="slot-nav">
              {onPrev && prevSlot && (
                <button className="step-btn" onClick={onPrev} title={`Previous: ${prevSlot.label}`}>
                  ← {prevSlot.mode === 'sunrise' ? 'Sunrise' : 'Sunset'}
                </button>
              )}
              {onNext && nextSlot && (
                <button className="step-btn" onClick={onNext} title={`Next: ${nextSlot.label}`}>
                  {nextSlot.mode === 'sunrise' ? 'Next sunrise' : 'Next sunset'} →
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <EveningBento e={e} tz={tz} peakCountdown={peakCountdown} activeTime={at} />

      <section className="wrap" aria-labelledby="phases">
        <div className="section-head">
          <div>
            <h2 id="phases">Minute by minute</h2>
            <p className="section-sub">Tap any phase to jump the sky preview above</p>
          </div>
          <p className="facing-inline">Facing <strong>{compass(ev.azimuth)}</strong> · {Math.round(ev.azimuth)}°</p>
        </div>
        <ol className="phases">
          {phaseItems.map(({ p, mid, state: phaseState }) => (
            <li key={p.id}>
              <button className="glass phase-card" aria-pressed={p === phase} onClick={() => { setPlaying(false); setT(mid) }}>
                <Sky state={phaseState} seed={index} label="" />
                <div className="phase-body">
                  <span className="when">{clock(p.from, tz)} – {clock(p.to, tz)}</span>
                  <strong>{p.name}</strong>
                  <span className="note">{p.note}</span>
                </div>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <EveningWhy place={place} e={e} airQuality={airQuality} />
    </>
  )
}

const QualityCard = memo(function QualityCard({ e }: { e: Evening }) {
  const r = 34
  const circ = 2 * Math.PI * r
  const offset = circ * (1 - e.quality / 100)
  const steady = e.agree / Math.max(1, e.trials)
  return (
    <aside className="glass quality-card" aria-label={`Predicted sky quality ${e.quality} out of 100, ${e.tier}`}>
      <div className="quality-top">
        <div className="ring-wrap">
          <svg viewBox="0 0 84 84" width="80" height="80" aria-hidden="true">
            <circle cx="42" cy="42" r={r} className="ring-track" />
            <circle cx="42" cy="42" r={r} className="ring-fill" stroke={e.accent} strokeDasharray={circ} strokeDashoffset={offset} />
          </svg>
          <div className="ring-val">
            <strong>{e.quality}</strong>
            <span>/100</span>
          </div>
        </div>
        <div className="quality-meta">
          <span className="tier-label" style={{ color: e.accent }}>{e.tier}</span>
          <p className="confidence">
            {steady >= 0.8 ? 'Steady forecast' : steady >= 0.5 ? 'Could shift' : 'Toss-up'} · {e.agree}/{e.trials} runs
          </p>
          {e.alternative && steady < 0.8 && (
            <p className="alt-note">Alt: {OUTCOMES[e.alternative].short.toLowerCase()}</p>
          )}
        </div>
      </div>
      <div className="palette-block">
        <span className="palette-label">Predicted sky palette</span>
        <div className="swatches">
          {e.swatches.map((s) => (
            <div key={s.name} className="swatch" title={s.name}>
              <i style={{ background: s.color }} />
              <span>{s.name}</span>
            </div>
          ))}
        </div>
      </div>
    </aside>
  )
})

const EveningBento = memo(function EveningBento({ e, tz, peakCountdown, activeTime }: { e: Evening; tz: string; peakCountdown: string | null; activeTime: number }) {
  const ev = e.events
  const isRise = e.mode === 'sunrise'
  return (
    <section className="wrap bento-3" aria-label="Key forecast answers">
      <article className="glass bento-card accent-card">
        <p className="card-kicker">Best window outside</p>
        <p className="card-value accent-val">
          {e.best ? `${clock(e.best.from, tz)} – ${clock(e.best.to, tz)}` : 'None stand out'}
        </p>
        {peakCountdown && <p className="card-sub">{peakCountdown}</p>}
        <dl className="mini-times">
          {isRise ? (
            <>
              {ev.dusk && <div><dt>Civil dawn</dt><dd>{clock(ev.dusk, tz)}</dd></div>}
              <div><dt>Sunrise</dt><dd>{clock(ev.sunset, tz)}</dd></div>
              <div><dt>Golden ends</dt><dd>{clock(ev.golden, tz)}</dd></div>
            </>
          ) : (
            <>
              <div><dt>Golden hour</dt><dd>{clock(ev.golden, tz)}</dd></div>
              <div><dt>Sunset</dt><dd>{clock(ev.sunset, tz)}</dd></div>
              {ev.dusk && <div><dt>Civil dusk</dt><dd>{clock(ev.dusk, tz)}</dd></div>}
            </>
          )}
        </dl>
      </article>

      <article className="glass bento-card">
        <p className="card-kicker">Sun at the horizon?</p>
        <p className="card-value">{e.sunAnswer.value}</p>
        <p className="card-detail">{e.sunAnswer.detail}</p>
        <div className="card-bar">
          <div className="bar-label"><span>Direct path clarity</span><strong>{Math.round(e.metrics.horizon * 100)}%</strong></div>
          <div className="meter"><i style={{ width: `${Math.round(e.metrics.horizon * 100)}%` }} /></div>
        </div>
      </article>

      <article className="glass bento-card">
        <p className="card-kicker">{isRise ? 'Pre-sunrise cloud glow?' : 'Post-sunset afterglow?'}</p>
        <p className="card-value">{e.glowAnswer.value}</p>
        <p className="card-detail">{e.glowAnswer.detail}</p>
        <BurnChart evening={e} tz={tz} activeTime={activeTime} />
      </article>
    </section>
  )
})

const EveningWhy = memo(function EveningWhy({ place, e, airQuality }: { place: Place; e: Evening; airQuality: boolean }) {
  const c = e.corridor[0]
  const isRise = e.mode === 'sunrise'
  return (
    <section className="wrap why" aria-labelledby="why">
      <div className="section-head">
        <div>
          <h2 id="why">Why the sky behaves this way</h2>
          <p className="section-sub">Ray geometry across 240 km of atmosphere toward the {isRise ? 'rising' : 'setting'} sun</p>
        </div>
      </div>
      <div className="why-grid">
        <div className="glass why-map-wrap">
          <CorridorMap place={place} evening={e} />
        </div>
        <div className="glass why-notes">
          <h3>Atmospheric reading</h3>
          <ul className="reasons">{e.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <dl className="numbers">
            <Stat k="Visibility" v={c.visibility == null ? null : `${Math.round(c.visibility / 1000)} km`} />
            <Stat k={c.aodEstimated ? 'Haze (est.)' : 'Haze (AOD)'} v={corridorHaze(e.corridor).toFixed(2)} />
            <Stat k="Humidity" v={c.humidity == null ? null : `${Math.round(c.humidity)}%`} />
            <Stat k="Temperature" v={c.temp == null ? null : `${Math.round(c.temp)} °C`} />
            <Stat k="Rain chance" v={c.rainChance == null ? null : `${Math.round(c.rainChance)}%`} />
            <Stat k="PM2.5" v={c.pm25 == null ? null : `${Math.round(c.pm25)} µg/m³`} />
            <Stat k="Dust" v={c.dust == null ? null : `${Math.round(c.dust)} µg/m³`} />
          </dl>
        </div>
      </div>

      <div className="glass cross-section-card">
        <h3>Cloud layers &amp; light rays (0–240 km)</h3>
        <CorridorChart evening={e} />
        <p className="quiet">
          {!airQuality ? 'Air quality data didn’t load, so haze is estimated from visibility. ' : c.aodEstimated ? 'Aerosol forecasts only reach about four days out, so this forecast’s haze is estimated from visibility. ' : ''}
          Conditions sampled at {isRise ? 'sunrise' : 'sunset'}. Cloud past 240 km is assumed to match the 240 km sample.
        </p>
      </div>
    </section>
  )
})

const Stat = ({ k, v }: { k: string; v: string | null }) => (v == null ? null : <div><dt>{k}</dt><dd>{v}</dd></div>)
