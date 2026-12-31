import { useCallback, useEffect, useRef, useState } from 'react'
import type { AirportProfile } from '../types/airport'
import type { AircraftRecord, DataSourceStatus, InspectionState } from '../types/flight'
import { EGLL_AIRPORT, findBuiltinAirport } from '../data/airports'
import { useFlightTraffic } from '../hooks/useFlightTraffic'
import { createCompanionChannel, type CompanionMessage } from '../utils/companionSync'
import { FlightBoardPanel } from '../components/FlightBoardPanel'

const SYNC_GRACE_MS = 1600

function getInitialCompanionAirport(): AirportProfile {
  if (typeof window !== 'undefined') {
    const param = new URLSearchParams(window.location.search).get('airport')
    if (param) {
      const found = findBuiltinAirport(param)
      if (found) return found
    }
  }
  return EGLL_AIRPORT
}

export default function CompanionApp() {
  const [standaloneFallback, setStandaloneFallback] = useState(false)
  const [airport, setAirport] = useState<AirportProfile>(() => getInitialCompanionAirport())
  const [syncedState, setSyncedState] = useState<{
    airport?: AirportProfile
    aircraft: AircraftRecord[]
    sourceStatus: DataSourceStatus
    lastUpdatedLabel: string
    fallbackReason?: string | null
  } | null>(null)
  const [inspection, setInspection] = useState<InspectionState | null>(null)
  const channelRef = useRef<BroadcastChannel | null>(null)
  const receivedSyncRef = useRef(false)

  const fallbackTraffic = useFlightTraffic(false, standaloneFallback, airport)

  useEffect(() => {
    document.title = `${airport.icao} Flight Board — Side-by-Side Companion`
  }, [airport.icao])

  useEffect(() => {
    const ch = createCompanionChannel()
    channelRef.current = ch

    if (!ch) {
      setStandaloneFallback(true)
      return
    }

    ch.onmessage = (ev: MessageEvent<CompanionMessage>) => {
      const msg = ev.data
      if (msg.type === 'TRAFFIC_STATE') {
        receivedSyncRef.current = true
        setStandaloneFallback(false)
        if (msg.airport) {
          setAirport(msg.airport)
        }
        setSyncedState({
          airport: msg.airport,
          aircraft: msg.aircraft,
          sourceStatus: msg.sourceStatus,
          lastUpdatedLabel: msg.lastUpdatedLabel,
          fallbackReason: msg.fallbackReason ?? null,
        })
      } else if (msg.type === 'INSPECTION_SELECT') {
        setInspection(msg.inspection)
      }
    }

    ch.postMessage({ type: 'HELLO_COMPANION' } satisfies CompanionMessage)
    const graceTimer = window.setTimeout(() => {
      if (!receivedSyncRef.current) {
        setStandaloneFallback(true)
      }
    }, SYNC_GRACE_MS)

    return () => {
      window.clearTimeout(graceTimer)
      ch.close()
      channelRef.current = null
    }
  }, [])

  const activeAirport = syncedState?.airport ?? airport
  const activeAircraft = syncedState?.aircraft ?? fallbackTraffic.aircraft
  const activeStatus = syncedState?.sourceStatus ?? fallbackTraffic.sourceStatus
  const activeUpdated = syncedState?.lastUpdatedLabel ?? fallbackTraffic.lastUpdatedLabel
  const activeFallbackReason = syncedState ? syncedState.fallbackReason ?? null : fallbackTraffic.fallbackReason

  useEffect(() => {
    if (!inspection || inspection.isFrozen) return
    const latest = activeAircraft.find((a) => a.hex === inspection.hex)
    if (latest && latest.lastSeenMonoMs !== inspection.snapshot.lastSeenMonoMs) {
      setInspection({
        hex: latest.hex,
        isFrozen: false,
        timestampLabel: activeUpdated,
        snapshot: { ...latest, trail: [...latest.trail] },
      })
    }
  }, [activeAircraft, activeUpdated, inspection])

  const publishInspection = useCallback((next: InspectionState | null) => {
    setInspection(next)
    channelRef.current?.postMessage({
      type: 'INSPECTION_SELECT',
      inspection: next,
    } satisfies CompanionMessage)
  }, [])

  const handleSelect = useCallback(
    (record: AircraftRecord) => {
      const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false })
      publishInspection({
        hex: record.hex,
        isFrozen: false,
        timestampLabel: stamp,
        snapshot: { ...record, trail: [...record.trail] },
      })
    },
    [publishInspection]
  )

  const handleToggleFreeze = useCallback(() => {
    if (!inspection) return
    const nextFrozen = !inspection.isFrozen
    const latest = !nextFrozen
      ? activeAircraft.find((a) => a.hex === inspection.hex) ?? inspection.snapshot
      : inspection.snapshot
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false })
    publishInspection({
      hex: inspection.hex,
      isFrozen: nextFrozen,
      timestampLabel: stamp,
      snapshot: { ...latest, trail: [...latest.trail] },
    })
  }, [activeAircraft, inspection, publishInspection])

  return (
    <div className="companion-root">
      <FlightBoardPanel
        airport={activeAirport}
        aircraft={activeAircraft}
        sourceStatus={activeStatus}
        lastUpdatedLabel={activeUpdated}
        fallbackReason={activeFallbackReason}
        inspection={inspection}
        isStandaloneWindow
        onSelectAircraft={handleSelect}
        onToggleFreeze={handleToggleFreeze}
        onClearInspection={() => publishInspection(null)}
      />
    </div>
  )
}
