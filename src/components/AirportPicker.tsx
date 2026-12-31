import { useEffect, useMemo, useRef, useState } from 'react'
import type { AirportProfile } from '../types/airport'
import { BUILTIN_AIRPORTS } from '../data/airports'
import { lookupCustomAirportByIcao } from '../services/geoDataService'

interface AirportPickerProps {
  airport: AirportProfile
  isLoadingMap: boolean
  onSelectAirport: (next: AirportProfile) => void
}

export function AirportPicker({ airport, isLoadingMap, onSelectAirport }: AirportPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [lookupPending, setLookupPending] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    const onDocPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDocPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const cleanQuery = query.trim().toUpperCase()

  const filtered = useMemo(() => {
    if (!cleanQuery) return BUILTIN_AIRPORTS
    return BUILTIN_AIRPORTS.filter(
      (a) =>
        a.icao.includes(cleanQuery) ||
        a.iata.includes(cleanQuery) ||
        a.name.toUpperCase().includes(cleanQuery) ||
        a.city.toUpperCase().includes(cleanQuery) ||
        a.country.toUpperCase().includes(cleanQuery)
    )
  }, [cleanQuery])

  const canCustomLookup =
    /^[A-Z0-9]{3,4}$/.test(cleanQuery) &&
    !BUILTIN_AIRPORTS.some((a) => a.icao === cleanQuery || a.iata === cleanQuery)

  const handleCustomLookup = async () => {
    if (!canCustomLookup || lookupPending) return
    setLookupPending(true)
    setLookupError(null)
    try {
      const resolved = await lookupCustomAirportByIcao(cleanQuery)
      if (resolved) {
        onSelectAirport(resolved)
        setOpen(false)
        setQuery('')
      } else {
        setLookupError(`Airport "${cleanQuery}" not found on OpenStreetMap.`)
      }
    } catch {
      setLookupError('Lookup failed — check network connection.')
    } finally {
      setLookupPending(false)
    }
  }

  return (
    <div className="airport-picker" ref={containerRef}>
      <button
        type="button"
        className={`xr-btn ap-trigger ${open ? 'active-ar' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="Switch radar center to any airport worldwide"
      >
        <span>{`✈ ${airport.icao}${airport.iata ? `/${airport.iata}` : ''}`}</span>
        <span className="ap-caret">▾</span>
      </button>

      {isLoadingMap && (
        <span className="ap-loading-badge" title="Fetching global Terrarium DEM terrain and OSM buildings">
          LOADING TERRAIN…
        </span>
      )}

      {open && (
        <div className="ap-popover" role="dialog" aria-label="Select airport">
          <div className="ap-popover-head">
            <div className="fb-kicker">GLOBAL AIRPORT SELECTOR • LIVE DEM + OSM + ADSB.FI</div>
            <input
              ref={inputRef}
              type="search"
              className="fb-search ap-search"
              placeholder="Search built-in hubs or type any ICAO (e.g. KSEA, EBBR, LPMA)..."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setLookupError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canCustomLookup) {
                  e.preventDefault()
                  void handleCustomLookup()
                }
              }}
            />
          </div>

          {canCustomLookup && (
            <button
              type="button"
              className="ap-custom-btn"
              disabled={lookupPending}
              onClick={() => void handleCustomLookup()}
            >
              {lookupPending
                ? `Searching OpenStreetMap for ${cleanQuery}…`
                : `+ Load Any Airport: "${cleanQuery}" (Global OSM + Terrarium DEM)`}
            </button>
          )}

          {lookupError && <div className="ap-error">{lookupError}</div>}

          <div className="ap-list">
            {filtered.map((item) => {
              const active = item.icao === airport.icao
              return (
                <button
                  key={item.icao}
                  type="button"
                  className={`ap-item ${active ? 'active' : ''}`}
                  onClick={() => {
                    onSelectAirport(item)
                    setOpen(false)
                    setQuery('')
                  }}
                >
                  <div className="ap-item-left">
                    <span className="ap-code">{item.icao}</span>
                    {item.iata && <span className="ap-iata">{item.iata}</span>}
                    <span className="ap-name">{item.name}</span>
                  </div>
                  <div className="ap-item-right">
                    <span className="ap-loc">{`${item.city}, ${item.country}`}</span>
                    <span className="ap-meta">{`${item.runways.length} RWY • ${item.elevationFt} ft`}</span>
                  </div>
                </button>
              )
            })}
            {filtered.length === 0 && !canCustomLookup && (
              <div className="fb-no-results">
                No built-in match. Type any 4-letter ICAO code (e.g. KSEA, CYYZ, EGPH) to load globally.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
