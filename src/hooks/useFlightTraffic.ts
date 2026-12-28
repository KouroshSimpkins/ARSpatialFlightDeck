import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AircraftRecord,
  DataSourceStatus,
  RawAdsbAircraft,
  TrailPoint,
} from '../types/flight'
import {
  fetchAdsbFiSnapshot,
  generateSimulatedAdsbSnapshot,
  normalizeRawAircraft,
} from '../services/adsbService'
import { deadReckonPosition } from '../utils/aviation'

const POLL_INTERVAL_MS = 2500
const TRAIL_DURATION_MS = 30000
const TRAIL_DOT_STEPS = 18

function buildSeededTrail(
  lat: number,
  lon: number,
  altFt: number,
  onGround: boolean,
  gsKts: number,
  headingDeg: number,
  vertRateFpm: number,
  nowMs: number
): TrailPoint[] {
  const reverseHeading = (headingDeg + 180) % 360
  const points: TrailPoint[] = []
  // Seed 30 seconds of historical dotted breadcrumbs so newly acquired aircraft immediately show a crisp 30s trail
  for (let i = TRAIL_DOT_STEPS; i >= 0; i--) {
    const ageSec = (i / TRAIL_DOT_STEPS) * 30
    const pos = deadReckonPosition(
      lat,
      lon,
      altFt,
      onGround,
      gsKts,
      reverseHeading,
      -vertRateFpm,
      ageSec
    )
    points.push({
      lat: pos.lat,
      lon: pos.lon,
      altFt: pos.altFt,
      onGround,
      timestampMs: nowMs - ageSec * 1000,
    })
  }
  return points
}

export function useFlightTraffic(forceSimulated = false) {
  const [aircraft, setAircraft] = useState<AircraftRecord[]>([])
  const [sourceStatus, setSourceStatus] = useState<DataSourceStatus>('connecting')
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState<string>('--:--:--')

  const trailsMapRef = useRef<Map<string, TrailPoint[]>>(new Map())
  const simStartMonoRef = useRef<number>(performance.now())

  const ingestRawList = useCallback((rawList: RawAdsbAircraft[], status: DataSourceStatus) => {
    const nowMono = performance.now()
    const cutoffMs = nowMono - TRAIL_DURATION_MS
    const nextRecords: AircraftRecord[] = []
    const seenHex = new Set<string>()

    for (const raw of rawList) {
      const normalized = normalizeRawAircraft(raw, nowMono)
      if (!normalized) continue

      seenHex.add(normalized.hex)
      const prevTrail = trailsMapRef.current.get(normalized.hex)

      let updatedTrail: TrailPoint[]
      if (!prevTrail || prevTrail.length === 0) {
        updatedTrail = buildSeededTrail(
          normalized.lat,
          normalized.lon,
          normalized.altFt,
          normalized.onGround,
          normalized.groundSpeedKts,
          normalized.headingDeg,
          normalized.verticalRateFpm,
          nowMono
        )
      } else {
        const pruned = prevTrail.filter((pt) => pt.timestampMs >= cutoffMs)
        const lastPt = pruned[pruned.length - 1]
        // Sub-sample midpoint between 2.5s polls so dotted 30s trail stays evenly spaced (~1.25s spacing = 24 dots)
        if (lastPt && nowMono - lastPt.timestampMs > 1800) {
          pruned.push({
            lat: (lastPt.lat + normalized.lat) * 0.5,
            lon: (lastPt.lon + normalized.lon) * 0.5,
            altFt: (lastPt.altFt + normalized.altFt) * 0.5,
            onGround: normalized.onGround,
            timestampMs: (lastPt.timestampMs + nowMono) * 0.5,
          })
        }
        pruned.push({
          lat: normalized.lat,
          lon: normalized.lon,
          altFt: normalized.altFt,
          onGround: normalized.onGround,
          timestampMs: nowMono,
        })
        updatedTrail = pruned
      }

      trailsMapRef.current.set(normalized.hex, updatedTrail)
      normalized.trail = updatedTrail
      nextRecords.push(normalized)
    }

    // Prune stale aircraft trails not seen in last poll
    for (const key of trailsMapRef.current.keys()) {
      if (!seenHex.has(key)) {
        trailsMapRef.current.delete(key)
      }
    }

    // Keep deterministic ordering by hex for stable GPU instancing & tag rendering
    nextRecords.sort((a, b) => a.hex.localeCompare(b.hex))

    setAircraft(nextRecords)
    setSourceStatus(status)
    const nowDate = new Date()
    setLastUpdatedLabel(nowDate.toLocaleTimeString('en-GB', { hour12: false }))
  }, [])

  useEffect(() => {
    let active = true

    const poll = async () => {
      if (!active) return

      if (forceSimulated) {
        const elapsedSec = (performance.now() - simStartMonoRef.current) / 1000
        const simRaw = generateSimulatedAdsbSnapshot(elapsedSec)
        if (active) ingestRawList(simRaw, 'simulated')
        return
      }

      try {
        const liveRaw = await fetchAdsbFiSnapshot()
        if (!active) return
        if (liveRaw.length > 0) {
          ingestRawList(liveRaw, 'live')
        } else {
          // Empty airspace fallback to simulated loop
          const elapsedSec = (performance.now() - simStartMonoRef.current) / 1000
          ingestRawList(generateSimulatedAdsbSnapshot(elapsedSec), 'simulated')
        }
      } catch {
        if (!active) return
        const elapsedSec = (performance.now() - simStartMonoRef.current) / 1000
        ingestRawList(generateSimulatedAdsbSnapshot(elapsedSec), 'simulated')
      }
    }

    void poll()
    const timer = window.setInterval(() => {
      void poll()
    }, POLL_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [forceSimulated, ingestRawList])

  return {
    aircraft,
    sourceStatus,
    lastUpdatedLabel,
  }
}
