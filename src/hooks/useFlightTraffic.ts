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
const LIVE_FAILURE_FALLBACK_THRESHOLD = 3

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

export function useFlightTraffic(forceSimulated = false, enabled = true) {
  const [aircraft, setAircraft] = useState<AircraftRecord[]>([])
  const [sourceStatus, setSourceStatus] = useState<DataSourceStatus>('connecting')
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState<string>('--:--:--')
  const [fallbackReason, setFallbackReason] = useState<string | null>(null)

  const trailsMapRef = useRef<Map<string, TrailPoint[]>>(new Map())
  const simStartMonoRef = useRef<number>(performance.now())
  const consecutiveFailuresRef = useRef<number>(0)
  const hadLiveFixRef = useRef<boolean>(false)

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
    if (!enabled) return

    let active = true
    let timerId: number | null = null
    let inFlightAbort: AbortController | null = null

    const scheduleNext = (delayMs: number) => {
      if (!active) return
      timerId = window.setTimeout(() => {
        void poll()
      }, delayMs)
    }

    const poll = async () => {
      if (!active) return

      if (forceSimulated) {
        consecutiveFailuresRef.current = 0
        setFallbackReason(null)
        const elapsedSec = (performance.now() - simStartMonoRef.current) / 1000
        const simRaw = generateSimulatedAdsbSnapshot(elapsedSec)
        if (active) ingestRawList(simRaw, 'simulated')
        scheduleNext(POLL_INTERVAL_MS)
        return
      }

      inFlightAbort = new AbortController()
      const startMs = performance.now()

      try {
        const liveRaw = await fetchAdsbFiSnapshot(inFlightAbort.signal)
        if (!active) return

        if (liveRaw.length > 0) {
          consecutiveFailuresRef.current = 0
          hadLiveFixRef.current = true
          setFallbackReason(null)
          ingestRawList(liveRaw, 'live')
        } else {
          consecutiveFailuresRef.current++
          if (!hadLiveFixRef.current || consecutiveFailuresRef.current >= LIVE_FAILURE_FALLBACK_THRESHOLD) {
            setFallbackReason('No live aircraft in 25 NM range')
            const elapsedSec = (performance.now() - simStartMonoRef.current) / 1000
            ingestRawList(generateSimulatedAdsbSnapshot(elapsedSec), 'simulated')
          }
        }
      } catch (err) {
        if (!active || inFlightAbort.signal.aborted) return
        consecutiveFailuresRef.current++
        const reason = err instanceof Error && err.message ? err.message : 'Feed unreachable'

        // Avoid jarring live->sim flapping & trail wipes on a single transient blip
        if (!hadLiveFixRef.current || consecutiveFailuresRef.current >= LIVE_FAILURE_FALLBACK_THRESHOLD) {
          setFallbackReason(reason)
          const elapsedSec = (performance.now() - simStartMonoRef.current) / 1000
          ingestRawList(generateSimulatedAdsbSnapshot(elapsedSec), 'simulated')
        }
      } finally {
        inFlightAbort = null
      }

      if (!active) return
      // Back off slightly if repeatedly failing while still recovering quickly
      const backoffMs =
        consecutiveFailuresRef.current >= LIVE_FAILURE_FALLBACK_THRESHOLD
          ? Math.min(8000, POLL_INTERVAL_MS + (consecutiveFailuresRef.current - LIVE_FAILURE_FALLBACK_THRESHOLD) * 1000)
          : POLL_INTERVAL_MS
      const elapsed = performance.now() - startMs
      scheduleNext(Math.max(400, backoffMs - elapsed))
    }

    void poll()

    return () => {
      active = false
      if (timerId !== null) window.clearTimeout(timerId)
      inFlightAbort?.abort()
    }
  }, [enabled, forceSimulated, ingestRawList])

  return {
    aircraft,
    sourceStatus,
    lastUpdatedLabel,
    fallbackReason,
  }
}
