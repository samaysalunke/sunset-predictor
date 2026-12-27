import { useEffect, useId, useRef, useState } from 'react'
import { parseCoordinates, searchPlaces, type Place } from './weather'

export function Search({ onPick, onLocate, locating }: { onPick: (p: Place) => void; onLocate: () => void; locating: boolean }) {
  const [text, setText] = useState('')
  const [results, setResults] = useState<Place[]>([])
  const [status, setStatus] = useState('')
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  useEffect(() => {
    const q = text.trim()
    setResults([])
    setStatus('')
    setActive(0)
    if (q.length < 2) return
    const coords = parseCoordinates(q)
    if (coords) { setResults([coords]); return }
    const ctl = new AbortController()
    const timer = setTimeout(() => {
      searchPlaces(q, ctl.signal).then(
        (r) => { setResults(r); setStatus(r.length ? '' : `No place called “${q}”. Try a nearby town or coordinates.`) },
        () => { if (!ctl.signal.aborted) setStatus('Search isn’t responding. Check your connection, or type coordinates.') },
      )
    }, 220)
    return () => { clearTimeout(timer); ctl.abort() }
  }, [text])

  const pick = (p: Place) => { onPick(p); setText(''); setOpen(false); input.current?.blur() }
  const showing = open && (results.length > 0 || status !== '')

  return (
    <div className="search">
      <div className="field">
        <svg className="search-ico" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.75" />
          <path d="M12.8 12.8L17 17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
        <input
          ref={input} type="search" enterKeyHint="search" value={text} placeholder="Search city, beach, region, or coords…" aria-label="Search for a place"
          role="combobox" aria-expanded={showing} aria-controls={id} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          aria-activedescendant={showing && results[active] ? `${id}-${active}` : undefined}
          onChange={(e) => { setText(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
            else if (e.key === 'Enter' && results[active]) pick(results[active])
            else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) {
              e.preventDefault()
              setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
            }
          }}
        />
        {showing && (
          <div className="results">
            <ul id={id} role="listbox" aria-label="Places">
              {results.map((p, i) => (
                <li key={`${p.lat.toFixed(4)},${p.lon.toFixed(4)},${i}`} id={`${id}-${i}`} role="option" aria-selected={i === active}
                  onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                  <strong>{p.name}</strong> <span>{p.region ?? 'Coordinates'}</span>
                </li>
              ))}
            </ul>
            {status && <p role="status">{status}</p>}
          </div>
        )}
      </div>
      <button className="locate" onClick={onLocate} disabled={locating} title="Use my current location">
        <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
          <circle cx="10" cy="10" r="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path d="M10 2v3M10 15v3M2 10h3M15 10h3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
        <span>{locating ? 'Locating…' : 'Near me'}</span>
      </button>
    </div>
  )
}
