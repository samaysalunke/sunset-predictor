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
        <input
          ref={input} type="search" enterKeyHint="search" value={text} placeholder="City, beach, region, or coordinates" aria-label="Search for a place"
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
      <button className="locate" onClick={onLocate} disabled={locating}>{locating ? 'Locating…' : 'Use my location'}</button>
    </div>
  )
}
