import { useMemo, useState } from 'react'
import type { AirportProfile, RunwayApproach } from '../types/airport'
import type { AircraftRecord, DataSourceStatus, InspectionState } from '../types/flight'
import { resolveAirlineLivery } from '../data/liveries'
import { AirlineLogoBadge } from './AirlineLogoBadge'
import {
  compassDirection,
  isEmergencySquawk,
  latLonToNm,
} from '../utils/aviation'
import { expandAirportRunways, matchApproachRunway } from '../utils/runwayMath'

type FilterTab = 'all' | 'airborne' | 'approach' | 'heavy' | 'widebody' | 'narrowbody'

interface FlightBoardPanelProps {
  airport: AirportProfile
  approaches?: RunwayApproach[]
  aircraft: AircraftRecord[]
  sourceStatus: DataSourceStatus
  lastUpdatedLabel: string
  fallbackReason?: string | null
  inspection: InspectionState | null
  isStandaloneWindow?: boolean
  onSelectAircraft: (record: AircraftRecord) => void
  onToggleFreeze: () => void
  onClearInspection: () => void
  onPopOutWindow?: () => void
  onCloseSidebar?: () => void
}

export function FlightBoardPanel({
  airport,
  approaches: approachesProp,
  aircraft,
  sourceStatus,
  lastUpdatedLabel,
  fallbackReason,
  inspection,
  isStandaloneWindow = false,
  onSelectAircraft,
  onToggleFreeze,
  onClearInspection,
  onPopOutWindow,
  onCloseSidebar,
}: FlightBoardPanelProps) {
  const [filter, setFilter] = useState<FilterTab>('airborne')
  const [query, setQuery] = useState('')

  const approaches = useMemo(
    () => approachesProp ?? expandAirportRunways(airport),
    [airport, approachesProp]
  )

  const filteredAircraft = useMemo(() => {
    const q = query.trim().toUpperCase()
    return aircraft
      .filter((ac) => {
        if (filter === 'airborne' && ac.onGround) return false
        if (
          filter === 'approach' &&
          matchApproachRunway(ac, airport, approaches) === null &&
          (ac.onGround || ac.altFt - airport.elevationFt > 6500 || ac.verticalRateFpm > -100)
        ) {
          return false
        }
        if (filter === 'heavy' && ac.category !== 'super_quad' && ac.category !== 'heavy_747') return false
        if (filter === 'widebody' && ac.category !== 'widebody_twin') return false
        if (filter === 'narrowbody' && ac.category !== 'narrowbody_jet') return false

        if (!q) return true
        return (
          ac.callsign.includes(q) ||
          ac.icaoType.includes(q) ||
          ac.operator.toUpperCase().includes(q) ||
          ac.registration.includes(q) ||
          ac.squawk.includes(q)
        )
      })
      .sort((a, b) => {
        const aEmerg = isEmergencySquawk(a.squawk)
        const bEmerg = isEmergencySquawk(b.squawk)
        if (aEmerg !== bEmerg) return aEmerg ? -1 : 1
        if (a.onGround !== b.onGround) return a.onGround ? 1 : -1
        return a.altFt - b.altFt
      })
  }, [aircraft, airport, approaches, filter, query])

  const s = inspection?.snapshot ?? null
  const rangeInfo = s ? latLonToNm(s.lat, s.lon, airport) : null
  const etaMin = s ? (matchApproachRunway(s, airport, approaches)?.etaMin ?? null) : null
  const isTargetInRange = useMemo(
    () => (inspection ? aircraft.some((a) => a.hex === inspection.hex) : false),
    [aircraft, inspection]
  )
  const signalLost = Boolean(inspection && !inspection.isFrozen && !isTargetInRange)
  const isEmergency = Boolean(s && isEmergencySquawk(s.squawk))

  return (
    <aside className={`flight-board ${isStandaloneWindow ? 'is-standalone' : 'is-sidebar'}`}>
      <div className="fb-header">
        <div>
          <div className="fb-kicker">
            {isStandaloneWindow ? 'COMPANION TELEMETRY WINDOW • SYNCED' : 'TACTICAL TELEMETRY & FLIGHT STRIPS'}
          </div>
          <div className="fb-title-row">
            <h2>{`${airport.icao} FLIGHT BOARD`}</h2>
            <span
              className={`fb-status ${sourceStatus === 'live' ? 'live' : 'sim'}`}
              title={fallbackReason ? `Fallback reason: ${fallbackReason}` : undefined}
            >
              {sourceStatus === 'live'
                ? `LIVE • ${lastUpdatedLabel}`
                : fallbackReason
                  ? `SIM (${fallbackReason})`
                  : 'SIM LOOP'}
            </span>
          </div>
        </div>

        <div className="fb-header-actions">
          {!isStandaloneWindow && onPopOutWindow && (
            <button type="button" className="fb-icon-btn" onClick={onPopOutWindow} title="Open in separate side-by-side window">
              ↗ POP-OUT
            </button>
          )}
          {!isStandaloneWindow && onCloseSidebar && (
            <button type="button" className="fb-icon-btn" onClick={onCloseSidebar} title="Close sidebar">
              ✕
            </button>
          )}
        </div>
      </div>

      {/* High-DPI 2D Live / Frozen Telemetry Inspector */}
      <div className={`fb-inspector ${s ? 'has-target' : ''} ${isEmergency ? 'is-emergency' : ''}`}>
        {s && inspection ? (
          <>
            <div className="fb-insp-top">
              <span
                className="fb-frozen-tag"
                style={{
                  color: isEmergency
                    ? '#ef4444'
                    : signalLost
                      ? '#f97316'
                      : inspection.isFrozen
                        ? '#fbbf24'
                        : '#4ade80',
                }}
              >
                {isEmergency
                  ? `⚠ EMERGENCY SQK ${s.squawk} • ${inspection.timestampLabel}`
                  : signalLost
                    ? `SIGNAL LOST (OUT OF 25 NM) • LAST ${inspection.timestampLabel}`
                    : inspection.isFrozen
                      ? `FROZEN @ ${inspection.timestampLabel}`
                      : `● LIVE TRACK • ${inspection.timestampLabel}`}
              </span>
              <div className="fb-insp-btns">
                <button type="button" onClick={onToggleFreeze}>
                  {inspection.isFrozen ? 'GO LIVE' : 'FREEZE'}
                </button>
                <button type="button" onClick={onClearInspection}>
                  CLEAR
                </button>
              </div>
            </div>

            <div className="fb-insp-identity">
              <AirlineLogoBadge callsign={s.callsign} livery={resolveAirlineLivery(s.callsign)} size={48} />
              <div className="fb-insp-id-text">
                <div className="fb-callsign-row">
                  <span className="fb-callsign">{s.callsign}</span>
                  <span className="fb-operator">{s.operator}</span>
                </div>
                <div className="fb-submeta">
                  {`${s.typeName} (${s.icaoType})  •  REG ${s.registration}  •  SQK ${s.squawk}`}
                </div>
                {rangeInfo && (
                  <div className="fb-submeta fb-submeta-range">
                    {`${rangeInfo.distNm.toFixed(1)} NM @ ${String(Math.round(rangeInfo.bearingDeg)).padStart(3, '0')}° ${compassDirection(rangeInfo.bearingDeg)} of ${airport.icao}`}
                  </div>
                )}
              </div>
            </div>

            <div className="fb-metrics-grid">
              <div className="fb-metric">
                <label>ALTITUDE</label>
                <strong>{s.onGround ? 'GROUND' : `${s.altFt.toLocaleString()} ft (${s.flightLevel})`}</strong>
              </div>
              <div className="fb-metric">
                <label>GROUND SPEED</label>
                <strong>{`${s.groundSpeedKts} kts`}</strong>
              </div>
              <div className="fb-metric">
                <label>HEADING</label>
                <strong>{`${String(Math.round(s.headingDeg)).padStart(3, '0')}° ${compassDirection(s.headingDeg)}`}</strong>
              </div>
              <div className="fb-metric">
                <label>VERTICAL RATE</label>
                <strong
                  className={
                    s.verticalRateFpm > 180
                      ? 'v-climb'
                      : s.verticalRateFpm < -180
                        ? 'v-desc'
                        : 'v-level'
                  }
                >
                  {s.onGround
                    ? 'SURFACE'
                    : `${s.verticalRateFpm > 0 ? '+' : ''}${s.verticalRateFpm.toLocaleString()} fpm`}
                </strong>
              </div>
            </div>

            <div className="fb-route-box">
              <label>ORIGIN / DESTINATION</label>
              <div>
                {`${s.origin || 'N/A'}  →  ${s.destination || 'N/A'}`}
                {etaMin !== null && <span className="fb-eta-pill">{`ETA ~${etaMin.toFixed(1)} min`}</span>}
              </div>
            </div>
          </>
        ) : (
          <div className="fb-empty-inspector">
            Select any flight strip below or tap/pinch an aircraft tag in the 3D radar for live tracking (+60s forward trajectory vector).
          </div>
        )}
      </div>

      <div className="fb-controls">
        <input
          type="search"
          className="fb-search"
          placeholder="Filter callsign, ICAO type (A388, B77W), reg, squawk..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="fb-tabs">
          {(
            [
              ['airborne', 'AIRBORNE'],
              ['approach', 'ILS/APP'],
              ['heavy', 'QUAD'],
              ['widebody', 'WIDE'],
              ['narrowbody', 'NARROW'],
              ['all', 'ALL'],
            ] as [FilterTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={filter === key ? 'active' : ''}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="fb-list">
        {filteredAircraft.map((ac) => {
          const isSelected = inspection?.hex === ac.hex
          const stripEmergency = isEmergencySquawk(ac.squawk)
          const livery = resolveAirlineLivery(ac.callsign)
          const vArrow =
            ac.onGround ? 'GND' : ac.verticalRateFpm > 180 ? '▲' : ac.verticalRateFpm < -180 ? '▼' : '—'
          return (
            <button
              key={ac.hex}
              type="button"
              className={`fb-strip ${isSelected ? 'selected' : ''} ${stripEmergency ? 'emergency' : ''}`}
              style={{ borderLeft: `3px solid ${stripEmergency ? '#ef4444' : livery.tail}` }}
              onClick={() => onSelectAircraft(ac)}
            >
              <div className="fb-strip-main">
                <span className="fb-strip-cs">{stripEmergency ? `⚠ ${ac.callsign}` : ac.callsign}</span>
                <span className="fb-strip-type">{ac.icaoType}</span>
                <span className="fb-strip-op">{ac.operator}</span>
              </div>
              <div className="fb-strip-tele">
                <span className="fb-strip-fl">{ac.flightLevel}</span>
                <span className="fb-strip-v">{vArrow}</span>
                <span className="fb-strip-gs">{`${ac.groundSpeedKts}kt`}</span>
              </div>
            </button>
          )
        })}
        {filteredAircraft.length === 0 && (
          <div className="fb-no-results">No aircraft match current filter.</div>
        )}
      </div>
    </aside>
  )
}
