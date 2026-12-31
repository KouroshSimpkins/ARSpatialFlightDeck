import type {
  AirportProfile,
  RunwayApproach,
  RunwayFlowGroup,
} from '../types/airport'
import type { AircraftRecord } from '../types/flight'
import { latLonToNm } from './aviation'

const DEG_TO_RAD = Math.PI / 180

export function angularDiffDeg(a: number, b: number): number {
  const d = ((((a - b) % 360) + 540) % 360) - 180
  return Math.abs(d)
}

/**
 * Expands an airport's runway pairs into directional approach ends with exact
 * threshold offsets (NM) and outbound extended-centerline unit vectors.
 */
export function expandAirportRunways(airport: AirportProfile): RunwayApproach[] {
  const approaches: RunwayApproach[] = []

  for (const rwy of airport.runways) {
    const { eastNm: cE, northNm: cN } = latLonToNm(rwy.centerLat, rwy.centerLon, airport)
    const gs = rwy.glideslopeDeg ?? 3.0
    const halfLen = rwy.lengthNm * 0.5

    // Unit vector pointing from lowIdent threshold toward highIdent threshold
    const lowRad = rwy.headingDeg * DEG_TO_RAD
    const dirE = Math.sin(lowRad)
    const dirN = Math.cos(lowRad)

    // 1. Low-number end (e.g. '09L'): aircraft lands heading = rwy.headingDeg
    //    Threshold is at center - halfLen * dir; funnel extends outbound in -dir
    const lowThrE = cE - dirE * halfLen
    const lowThrN = cN - dirN * halfLen
    approaches.push({
      ident: rwy.lowIdent,
      approachHeadingDeg: ((rwy.headingDeg % 360) + 360) % 360,
      thresholdEastNm: lowThrE,
      thresholdNorthNm: lowThrN,
      outboundEast: -dirE,
      outboundNorth: -dirN,
      lengthNm: rwy.lengthNm,
      glideslopeDeg: gs,
      label: `ILS ${rwy.lowIdent} • ${gs.toFixed(1)}°`,
    })

    // 2. High-number end (e.g. '27R'): aircraft lands heading = (rwy.headingDeg + 180) % 360
    //    Threshold is at center + halfLen * dir; funnel extends outbound in +dir
    const highThrE = cE + dirE * halfLen
    const highThrN = cN + dirN * halfLen
    const highHdg = ((rwy.headingDeg + 180) % 360 + 360) % 360
    approaches.push({
      ident: rwy.highIdent,
      approachHeadingDeg: highHdg,
      thresholdEastNm: highThrE,
      thresholdNorthNm: highThrN,
      outboundEast: dirE,
      outboundNorth: dirN,
      lengthNm: rwy.lengthNm,
      glideslopeDeg: gs,
      label: `ILS ${rwy.highIdent} • ${gs.toFixed(1)}°`,
    })
  }

  return approaches
}

/**
 * Groups directional runway ends into coherent operating flow directions (within ±35°),
 * sorted with the dominant westerly/primary flow first.
 */
export function buildRunwayFlowGroups(approaches: RunwayApproach[]): RunwayFlowGroup[] {
  const buckets: { sumSin: number; sumCos: number; items: RunwayApproach[] }[] = []

  for (const app of approaches) {
    let matched = false
    for (const b of buckets) {
      const meanHdg = ((Math.atan2(b.sumSin, b.sumCos) * 180) / Math.PI + 360) % 360
      if (angularDiffDeg(app.approachHeadingDeg, meanHdg) <= 35) {
        const rad = app.approachHeadingDeg * DEG_TO_RAD
        b.sumSin += Math.sin(rad)
        b.sumCos += Math.cos(rad)
        b.items.push(app)
        matched = true
        break
      }
    }
    if (!matched) {
      const rad = app.approachHeadingDeg * DEG_TO_RAD
      buckets.push({ sumSin: Math.sin(rad), sumCos: Math.cos(rad), items: [app] })
    }
  }

  const groups: RunwayFlowGroup[] = buckets.map((b) => {
    const meanHeadingDeg = ((Math.atan2(b.sumSin, b.sumCos) * 180) / Math.PI + 360) % 360
    // Sort approaches within group left-to-right perpendicular to approach course
    const rad = meanHeadingDeg * DEG_TO_RAD
    const rightE = Math.cos(rad)
    const rightN = -Math.sin(rad)
    const sorted = [...b.items].sort((a, bApp) => {
      const projA = a.thresholdEastNm * rightE + a.thresholdNorthNm * rightN
      const projB = bApp.thresholdEastNm * rightE + bApp.thresholdNorthNm * rightN
      return projB - projA
    })

    // Derive clean short flow ID like '27', '09', '24/25', '08/09/10'
    const baseNums = Array.from(
      new Set(sorted.map((a) => a.ident.replace(/[LRC]$/i, '')))
    ).sort()
    const id = baseNums.slice(0, 2).join('/')

    return {
      id,
      meanHeadingDeg,
      approaches: sorted,
    }
  })

  // Prefer higher-heading westerly flows first (e.g. '27' before '09' at EGLL, '28' before '10' at KSFO)
  groups.sort((a, b) => {
    if (b.approaches.length !== a.approaches.length) {
      return b.approaches.length - a.approaches.length
    }
    return b.meanHeadingDeg - a.meanHeadingDeg
  })

  return groups
}

export interface ApproachMatch {
  approach: RunwayApproach
  alongTrackNm: number
  crossTrackNm: number
  etaMin: number | null
}

/**
 * Projects an aircraft onto all runway approach corridors of the active airport
 * and returns the best-aligned final-approach match (if any).
 */
export function matchApproachRunway(
  ac: AircraftRecord,
  airport: AirportProfile,
  approaches: RunwayApproach[]
): ApproachMatch | null {
  const aglFt = ac.altFt - airport.elevationFt
  if (ac.onGround || aglFt > 6500 || ac.verticalRateFpm > 120) return null

  const { eastNm, northNm } = latLonToNm(ac.lat, ac.lon, airport)
  let best: ApproachMatch | null = null

  for (const app of approaches) {
    if (angularDiffDeg(ac.headingDeg, app.approachHeadingDeg) > 25) continue

    const dx = eastNm - app.thresholdEastNm
    const dy = northNm - app.thresholdNorthNm

    // Positive alongTrackNm = out on the approach side of the threshold
    const alongTrackNm = dx * app.outboundEast + dy * app.outboundNorth
    if (alongTrackNm < 0.2 || alongTrackNm > 18.0) continue

    // Perpendicular distance from extended centerline
    const crossTrackNm = Math.abs(dx * -app.outboundNorth + dy * app.outboundEast)
    if (crossTrackNm > 2.2) continue

    if (!best || crossTrackNm < best.crossTrackNm) {
      const etaMin = ac.groundSpeedKts >= 60 ? (alongTrackNm / ac.groundSpeedKts) * 60 : null
      best = { approach: app, alongTrackNm, crossTrackNm, etaMin }
    }
  }

  return best
}

/**
 * Auto-detects the active landing runway flow group for any airport based on live final-approach traffic.
 */
export function detectActiveRunwayFlow(
  aircraft: AircraftRecord[],
  airport: AirportProfile,
  flowGroups: RunwayFlowGroup[]
): string {
  if (flowGroups.length === 0) return 'OFF'
  if (flowGroups.length === 1) return flowGroups[0].id

  const scores = new Map<string, number>()
  for (const g of flowGroups) scores.set(g.id, 0)

  for (const ac of aircraft) {
    const aglFt = ac.altFt - airport.elevationFt
    if (ac.onGround || aglFt > 6000 || ac.verticalRateFpm > 80) continue
    const { eastNm, northNm } = latLonToNm(ac.lat, ac.lon, airport)

    for (const g of flowGroups) {
      for (const app of g.approaches) {
        if (angularDiffDeg(ac.headingDeg, app.approachHeadingDeg) > 22) continue
        const dx = eastNm - app.thresholdEastNm
        const dy = northNm - app.thresholdNorthNm
        const along = dx * app.outboundEast + dy * app.outboundNorth
        const cross = Math.abs(dx * -app.outboundNorth + dy * app.outboundEast)
        if (along >= 0.4 && along <= 18 && cross <= 2.0) {
          scores.set(g.id, (scores.get(g.id) ?? 0) + 1)
          break
        }
      }
    }
  }

  let bestId = flowGroups[0].id
  let bestScore = 0
  for (const g of flowGroups) {
    const sc = scores.get(g.id) ?? 0
    if (sc > bestScore) {
      bestScore = sc
      bestId = g.id
    }
  }
  return bestId
}

/**
 * Glidepath altitude rise in feet per nautical mile for a given glideslope angle (e.g. 3.0° ≈ 318.4 ft/NM).
 */
export function glidepathFtPerNm(glideslopeDeg = 3.0): number {
  return Math.tan(glideslopeDeg * DEG_TO_RAD) * 6076.12
}
