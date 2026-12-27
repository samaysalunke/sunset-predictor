import { useEffect, useId, useRef, useState } from 'react'
import { parseCoordinates, searchPlaces, type Place } from './weather'

export function Search({ onPick, onLocate, locating }: { onPick: (p: Place) => void; onLocate: () => void; locating: boolean }) {
  const [text, setText] = useState('')
  const [results, setResults] = useState<Place[]>([])
  const [searching, setSearching] = useState(false)
  const [status, setStatus] = useState('')
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const fieldRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const id = useId()

  useEffect(() => {
    const q = text.trim()
    setResults([])
    setStatus('')
    setActive(0)
    if (q.length < 2) { setSearching(false); return }
    const coords = parseCoordinates(q)
    if (coords) { setSearching(false); setResults([coords]); return }
    setSearching(true)
    const ctl = new AbortController()
    const timer = setTimeout(() => {
      searchPlaces(q, ctl.signal).then(
        (r) => {
          setSearching(false)
          setResults(r)
          setStatus(r.length ? `${r.length} places found` : `No place called “${q}”. Try a nearby town or coordinates.`)
        },
        () => {
          if (!ctl.signal.aborted) {
            setSearching(false)
            setStatus('Search isn’t responding. Check your connection, or type coordinates.')
          }
        },
      )
    }, 220)
    return () => { clearTimeout(timer); ctl.abort() }
  }, [text])

  // Close dropdown on outside pointerdown so touch scrolling inside .results never races with blur.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!fieldRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  // Keep keyboard-selected item scrolled into view.
  useEffect(() => {
    if (!open || !listRef.current) return
    const item = listRef.current.children[active] as HTMLElement | undefined
    item?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const pick = (p: Place) => { onPick(p); setText(''); setOpen(false); input.current?.blur() }
  const showing = open && (results.length > 0 || searching || (status !== '' && results.length === 0))

  return (
    <div className="search">
      <div
        ref={fieldRef}
        className="field"
        onBlur={(e) => { if (!fieldRef.current?.contains(e.relatedTarget as Node)) setOpen(false) }}
      >
        <svg className="search-ico" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.75" />
          <path d="M12.8 12.8L17 17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
        <input
          ref={input} type="search" enterKeyHint="search" value={text} placeholder="Search city, beach, region, or coords…" aria-label="Search for a place"
          role="combobox" aria-expanded={showing} aria-controls={showing && results.length > 0 ? id : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          aria-activedescendant={showing && results[active] ? `${id}-${active}` : undefined}
          onChange={(e) => { setText(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setOpen(false) }
            else if (e.key === 'Enter') {
              if (open && results[active]) { e.preventDefault(); pick(results[active]) }
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) {
              e.preventDefault()
              setOpen(true)
              setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
            }
          }}
        />
        {text.length > 0 && (
          <button
            type="button"
            className="clear-btn"
            aria-label="Clear search"
            onClick={() => { setText(''); setResults([]); setStatus(''); input.current?.focus() }}
          >
            ×
          </button>
        )}
        <div className="sr-only" role="status" aria-live="polite">{searching ? 'Searching places…' : status}</div>
        {showing && (
          <div className="results" tabIndex={-1}>
            {results.length > 0 && (
              <ul ref={listRef} id={id} role="listbox" aria-label="Places">
                {results.map((p, i) => (
                  <li key={`${p.lat.toFixed(4)},${p.lon.toFixed(4)},${i}`} id={`${id}-${i}`} role="option" aria-selected={i === active}
                    onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                    <strong>{p.name}</strong> <span>{p.region ?? 'Coordinates'}</span>
                  </li>
                ))}
              </ul>
            )}
            {searching && results.length === 0 && <p>Searching…</p>}
            {!searching && results.length === 0 && status && <p>{status}</p>}
          </div>
        )}
      </div>
      <button
        type="button"
        className="locate"
        onClick={onLocate}
        disabled={locating}
        aria-label={locating ? 'Locating your current position' : 'Use my current location'}
        title="Use my current location"
      >
        <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
          <circle cx="10" cy="10" r="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path d="M10 2v3M10 15v3M2 10h3M15 10h3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
        <span>{locating ? 'Locating…' : 'Near me'}</span>
      </button>
    </div>
  )
}
