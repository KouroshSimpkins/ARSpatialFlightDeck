import type { AirportProfile, RunwayApproach } from '../types/airport'
import type {
  AircraftRecord,
  RawAdsbAircraft,
  RawAdsbResponse,
  TrailPoint,
} from '../types/flight'
import { EGLL_AIRPORT } from '../data/airports'
import {
  RADAR_RANGE_NM,
  formatFlightLevel,
  latLonToNm,
  matchAircraftCategory,
  nmToLatLon,
  resolveOperator,
  resolveTypeFullName,
} from '../utils/aviation'
import {
  buildRunwayFlowGroups,
  expandAirportRunways,
  glidepathFtPerNm,
  matchApproachRunway,
} from '../utils/runwayMath'

function getProxyAdsbUrl(airport: AirportProfile): string {
  return `/api/adsb/v3/lat/${airport.lat.toFixed(4)}/lon/${airport.lon.toFixed(4)}/dist/${RADAR_RANGE_NM}`
}

function getDirectAdsbUrl(airport: AirportProfile): string {
  return `https://opendata.adsb.fi/api/v3/lat/${airport.lat.toFixed(4)}/lon/${airport.lon.toFixed(4)}/dist/${RADAR_RANGE_NM}`
}

function inferRouteHint(
  callsign: string,
  lat: number,
  lon: number,
  altFt: number,
  vertRateFpm: number,
  headingDeg: number,
  airport: AirportProfile,
  approaches: RunwayApproach[],
  rawOrig?: string,
  rawDest?: string
): { origin: string; destination: string } {
  if (rawOrig || rawDest) {
    return {
      origin: rawOrig || 'Enroute',
      destination: rawDest || 'Enroute',
    }
  }

  const aglFt = altFt - airport.elevationFt
  const { distNm } = latLonToNm(lat, lon, airport)

  // Generalized runway final-approach alignment check for any airport
  const pseudoAc = {
    lat,
    lon,
    altFt,
    onGround: false,
    headingDeg,
    verticalRateFpm: vertRateFpm,
    groundSpeedKts: 160,
  } as AircraftRecord
  const matched = matchApproachRunway(pseudoAc, airport, approaches)
  if (matched) {
    return {
      origin: 'Inbound IFR',
      destination: `${airport.icao} • ${airport.name} (RWY ${matched.approach.ident})`,
    }
  }

  // Departing airport climbing out
  if (distNm < 12 && aglFt < 8500 && vertRateFpm > 600) {
    return {
      origin: `${airport.icao} • ${airport.name}`,
      destination: 'Outbound SID',
    }
  }

  // High altitude cruise overflight
  if (altFt >= 24000) {
    return {
      origin: `${callsign.slice(0, 3) || 'IFR'} Sector`,
      destination: `${airport.city} FIR Overflight`,
    }
  }

  return {
    origin: `${airport.city} TMA`,
    destination: aglFt < 13000 && vertRateFpm < -250 ? `${airport.icao} / ${airport.city} Terminal` : `${airport.city} TMA`,
  }
}

const cachedApproachesByIcao = new Map<string, RunwayApproach[]>()
function getCachedApproaches(airport: AirportProfile): RunwayApproach[] {
  let list = cachedApproachesByIcao.get(airport.icao)
  if (!list) {
    list = expandAirportRunways(airport)
    cachedApproachesByIcao.set(airport.icao, list)
  }
  return list
}

export function normalizeRawAircraft(
  raw: RawAdsbAircraft,
  nowMonoMs: number,
  existingTrail: TrailPoint[] = [],
  airport: AirportProfile = EGLL_AIRPORT,
  approaches?: RunwayApproach[]
): AircraftRecord | null {
  if (!raw.hex || typeof raw.lat !== 'number' || typeof raw.lon !== 'number') {
    return null
  }

  // Filter out ADS-B surface vehicles & fixed ground obstructions (C1/C2/C3)
  const emitterCat = (raw.category ?? '').trim().toUpperCase()
  if (emitterCat === 'C1' || emitterCat === 'C2' || emitterCat === 'C3') {
    return null
  }

  const { distNm } = latLonToNm(raw.lat, raw.lon, airport)
  if (distNm > RADAR_RANGE_NM + 0.8) {
    return null
  }

  const onGround = raw.alt_baro === 'ground'
  const numericAlt =
    typeof raw.alt_baro === 'number'
      ? raw.alt_baro
      : typeof raw.alt_geom === 'number'
        ? raw.alt_geom
        : onGround
          ? airport.elevationFt
          : 0

  const registration = (raw.r ?? '').trim().toUpperCase()
  const callsignRaw = (raw.flight ?? '').trim().toUpperCase()
  const callsign = callsignRaw || registration || raw.hex.trim().toUpperCase()

  const { category, categoryLabel, normalizedType } = matchAircraftCategory(
    raw.t,
    raw.desc,
    registration,
    emitterCat
  )
  const typeName = resolveTypeFullName(normalizedType, raw.desc)
  const operator = resolveOperator(callsign, raw.ownOp)

  const groundSpeedKts = Math.max(0, Math.round(raw.gs ?? (onGround ? 15 : 220)))
  const headingDeg = ((raw.track ?? raw.true_heading ?? raw.mag_heading ?? 270) % 360 + 360) % 360
  const verticalRateFpm = Math.round(raw.baro_rate ?? raw.geom_rate ?? 0)
  const resolvedApproaches = approaches ?? getCachedApproaches(airport)
  const route = inferRouteHint(
    callsign,
    raw.lat,
    raw.lon,
    numericAlt,
    verticalRateFpm,
    headingDeg,
    airport,
    resolvedApproaches,
    raw.orig,
    raw.dest
  )

  const seenPosAgeSec =
    typeof raw.seen_pos === 'number' && Number.isFinite(raw.seen_pos)
      ? Math.max(0, Math.min(raw.seen_pos, 15))
      : 0

  return {
    hex: raw.hex.toLowerCase(),
    callsign,
    operator,
    icaoType: normalizedType,
    typeName,
    category,
    categoryLabel,
    registration: registration || 'UNREG',
    lat: raw.lat,
    lon: raw.lon,
    altFt: Math.max(0, Math.round(numericAlt)),
    onGround,
    flightLevel: formatFlightLevel(numericAlt, onGround),
    groundSpeedKts,
    headingDeg,
    verticalRateFpm,
    squawk: raw.squawk ?? '1000',
    origin: route.origin,
    destination: route.destination,
    lastSeenMonoMs: nowMonoMs - seenPosAgeSec * 1000,
    trail: existingTrail,
  }
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<RawAdsbResponse> {
  const controller = new AbortController()
  const onExternalAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const id = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const contentType = res.headers.get('content-type') ?? ''
    if (!contentType.includes('json')) {
      throw new Error('Non-JSON response')
    }
    return (await res.json()) as RawAdsbResponse
  } finally {
    window.clearTimeout(id)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

export async function fetchAdsbFiSnapshot(
  airport: AirportProfile = EGLL_AIRPORT,
  signal?: AbortSignal
): Promise<RawAdsbAircraft[]> {
  // Prefer same-origin Vite / server proxy first (avoids browser CORS blocks on opendata.adsb.fi)
  try {
    const viaProxy = await fetchJsonWithTimeout(getProxyAdsbUrl(airport), 4200, signal)
    const list = viaProxy.ac ?? viaProxy.aircraft
    if (Array.isArray(list)) return list
  } catch (err) {
    if (signal?.aborted) throw err
    // Only attempt direct cross-origin request if proxy returned non-JSON/404 (e.g. static hosting without proxy)
    const msg = err instanceof Error ? err.message : ''
    if (!msg.includes('Non-JSON') && !msg.includes('HTTP 404')) {
      throw err
    }
  }

  const direct = await fetchJsonWithTimeout(getDirectAdsbUrl(airport), 3500, signal)
  const list = direct.ac ?? direct.aircraft
  if (!Array.isArray(list)) {
    throw new Error('Invalid adsb.fi payload')
  }
  return list
}

// ============================================================================
// Realistic London Heathrow (EGLL) Simulated Traffic Fallback Loop
// ============================================================================

interface SimFlightDef {
  hex: string
  callsign: string
  ownOp: string
  icaoType: string
  desc: string
  reg: string
  origin: string
  destination: string
  pattern:
    | {
        kind: 'ils'
        runway: '27R' | '27L'
        initialDistNm: number
        speedKts: number
      }
    | {
        kind: 'departure'
        initialEastNm: number
        initialNorthNm: number
        headingDeg: number
        turnRateDegPerSec: number
        speedKts: number
        initialAltFt: number
        climbRateFpm: number
      }
    | {
        kind: 'hold'
        centerEastNm: number
        centerNorthNm: number
        radiusNm: number
        phaseRad: number
        altFt: number
        speedKts: number
      }
    | {
        kind: 'overflight'
        startEastNm: number
        startNorthNm: number
        headingDeg: number
        altFt: number
        speedKts: number
      }
}

const SIM_FLIGHTS: SimFlightDef[] = [
  // ILS 27R Final Approach Stream (North Runway: northNm = +0.45, threshold eastNm = +0.80)
  {
    hex: '40779a',
    callsign: 'BAW112',
    ownOp: 'British Airways',
    icaoType: 'A35K',
    desc: 'Airbus A350-1000',
    reg: 'G-XWBA',
    origin: 'KJFK (New York JFK)',
    destination: 'EGLL (Heathrow 27R)',
    pattern: { kind: 'ils', runway: '27R', initialDistNm: 2.8, speedKts: 145 },
  },
  {
    hex: '8963d1',
    callsign: 'UAE001',
    ownOp: 'Emirates',
    icaoType: 'A388',
    desc: 'Airbus A380-800',
    reg: 'A6-EEU',
    origin: 'OMDB (Dubai Intl)',
    destination: 'EGLL (Heathrow 27R)',
    pattern: { kind: 'ils', runway: '27R', initialDistNm: 6.6, speedKts: 156 },
  },
  {
    hex: '3c659a',
    callsign: 'DLH902',
    ownOp: 'Lufthansa',
    icaoType: 'A20N',
    desc: 'Airbus A320neo',
    reg: 'D-AINZ',
    origin: 'EDDF (Frankfurt)',
    destination: 'EGLL (Heathrow 27R)',
    pattern: { kind: 'ils', runway: '27R', initialDistNm: 10.4, speedKts: 168 },
  },
  {
    hex: 'a9d124',
    callsign: 'AAL100',
    ownOp: 'American Airlines',
    icaoType: 'B77W',
    desc: 'Boeing 777-300ER',
    reg: 'N732AN',
    origin: 'KJFK (New York JFK)',
    destination: 'EGLL (Heathrow 27R)',
    pattern: { kind: 'ils', runway: '27R', initialDistNm: 14.3, speedKts: 178 },
  },

  // ILS 27L Final Approach Stream (South Runway: northNm = -0.31, threshold eastNm = +0.76)
  {
    hex: '406b90',
    callsign: 'VIR401',
    ownOp: 'Virgin Atlantic',
    icaoType: 'B789',
    desc: 'Boeing 787-9 Dreamliner',
    reg: 'G-VDIA',
    origin: 'KLAX (Los Angeles)',
    destination: 'EGLL (Heathrow 27L)',
    pattern: { kind: 'ils', runway: '27L', initialDistNm: 4.4, speedKts: 148 },
  },
  {
    hex: '06a1e8',
    callsign: 'QTR007',
    ownOp: 'Qatar Airways',
    icaoType: 'B77W',
    desc: 'Boeing 777-300ER',
    reg: 'A7-BEB',
    origin: 'OTHH (Doha Hamad)',
    destination: 'EGLL (Heathrow 27L)',
    pattern: { kind: 'ils', runway: '27L', initialDistNm: 8.5, speedKts: 162 },
  },
  {
    hex: '4ca9e2',
    callsign: 'EIN154',
    ownOp: 'Aer Lingus',
    icaoType: 'A21N',
    desc: 'Airbus A321neo',
    reg: 'EI-LRG',
    origin: 'EIDW (Dublin)',
    destination: 'EGLL (Heathrow 27L)',
    pattern: { kind: 'ils', runway: '27L', initialDistNm: 12.4, speedKts: 172 },
  },
  {
    hex: '3c4b28',
    callsign: 'CLX774',
    ownOp: 'Cargolux',
    icaoType: 'B748',
    desc: 'Boeing 747-8F',
    reg: 'LX-VCF',
    origin: 'ELLX (Luxembourg)',
    destination: 'EGLL (Heathrow 27L)',
    pattern: { kind: 'ils', runway: '27L', initialDistNm: 15.8, speedKts: 182 },
  },

  // Westerly Departures climbing out of EGLL
  {
    hex: '405f11',
    callsign: 'BAW283',
    ownOp: 'British Airways',
    icaoType: 'A388',
    desc: 'Airbus A380-800',
    reg: 'G-XLEF',
    origin: 'EGLL (London Heathrow)',
    destination: 'KLAX (Los Angeles)',
    pattern: {
      kind: 'departure',
      initialEastNm: -2.6,
      initialNorthNm: 0.4,
      headingDeg: 278,
      turnRateDegPerSec: 0.35,
      speedKts: 225,
      initialAltFt: 2900,
      climbRateFpm: 1950,
    },
  },
  {
    hex: '4075c3',
    callsign: 'VIR003',
    ownOp: 'Virgin Atlantic',
    icaoType: 'A339',
    desc: 'Airbus A330-900neo',
    reg: 'G-VJAZ',
    origin: 'EGLL (London Heathrow)',
    destination: 'KJFK (New York JFK)',
    pattern: {
      kind: 'departure',
      initialEastNm: -6.8,
      initialNorthNm: 3.5,
      headingDeg: 312,
      turnRateDegPerSec: 0.12,
      speedKts: 265,
      initialAltFt: 6800,
      climbRateFpm: 2200,
    },
  },
  {
    hex: '4061a2',
    callsign: 'BAW478',
    ownOp: 'British Airways',
    icaoType: 'A320',
    desc: 'Airbus A320-200',
    reg: 'G-EUUY',
    origin: 'EGLL (London Heathrow)',
    destination: 'LEBL (Barcelona)',
    pattern: {
      kind: 'departure',
      initialEastNm: -5.4,
      initialNorthNm: -3.2,
      headingDeg: 205,
      turnRateDegPerSec: -0.18,
      speedKts: 250,
      initialAltFt: 5900,
      climbRateFpm: 2400,
    },
  },
  {
    hex: '76ce91',
    callsign: 'SIA317',
    ownOp: 'Singapore Airlines',
    icaoType: 'A388',
    desc: 'Airbus A380-800',
    reg: '9V-SKV',
    origin: 'EGLL (London Heathrow)',
    destination: 'WSSS (Singapore Changi)',
    pattern: {
      kind: 'departure',
      initialEastNm: -8.5,
      initialNorthNm: 7.4,
      headingDeg: 58,
      turnRateDegPerSec: 0.1,
      speedKts: 290,
      initialAltFt: 10800,
      climbRateFpm: 1750,
    },
  },

  // Four Terminal Holding Stacks & Approach Feeders (OCK SW, BNN NW, LAM NE, BIG SE)
  {
    hex: '484f72',
    callsign: 'KLM1009',
    ownOp: 'KLM Royal Dutch Airlines',
    icaoType: 'B738',
    desc: 'Boeing 737-800',
    reg: 'PH-BXA',
    origin: 'EHAM (Amsterdam)',
    destination: 'EGLL (LAM Hold)',
    pattern: {
      kind: 'hold',
      centerEastNm: 14.5,
      centerNorthNm: 12.0,
      radiusNm: 3.1,
      phaseRad: 0.4,
      altFt: 9000,
      speedKts: 215,
    },
  },
  {
    hex: '4b1804',
    callsign: 'SWR316',
    ownOp: 'SWISS International',
    icaoType: 'BCS3',
    desc: 'Airbus A220-300',
    reg: 'HB-JCA',
    origin: 'LSZH (Zurich)',
    destination: 'EGLL (BIG Hold)',
    pattern: {
      kind: 'hold',
      centerEastNm: 15.2,
      centerNorthNm: -11.4,
      radiusNm: 3.0,
      phaseRad: 2.1,
      altFt: 8000,
      speedKts: 210,
    },
  },
  {
    hex: 'c0173e',
    callsign: 'ACA854',
    ownOp: 'Air Canada',
    icaoType: 'B789',
    desc: 'Boeing 787-9 Dreamliner',
    reg: 'C-FGDZ',
    origin: 'CYYZ (Toronto Pearson)',
    destination: 'EGLL (BNN Hold)',
    pattern: {
      kind: 'hold',
      centerEastNm: -3.5,
      centerNorthNm: 14.5,
      radiusNm: 3.3,
      phaseRad: 3.8,
      altFt: 10000,
      speedKts: 220,
    },
  },
  {
    hex: '394a0c',
    callsign: 'AFR1680',
    ownOp: 'Air France',
    icaoType: 'A321',
    desc: 'Airbus A321-200',
    reg: 'F-GTAU',
    origin: 'LFPG (Paris CDG)',
    destination: 'EGLL (OCK Hold)',
    pattern: {
      kind: 'hold',
      centerEastNm: -0.8,
      centerNorthNm: -10.8,
      radiusNm: 2.9,
      phaseRad: 5.1,
      altFt: 7000,
      speedKts: 205,
    },
  },

  // Regional Jets, Turboprops & Business Jets (London City EGLC, Northolt EGWU, Regional)
  {
    hex: '405c02',
    callsign: 'CFE8451',
    ownOp: 'BA CityFlyer',
    icaoType: 'E190',
    desc: 'Embraer E190SR',
    reg: 'G-LCYV',
    origin: 'EDI (Edinburgh)',
    destination: 'EGLC (London City)',
    pattern: {
      kind: 'overflight',
      startEastNm: 11.0,
      startNorthNm: 6.5,
      headingDeg: 142,
      altFt: 3600,
      speedKts: 185,
    },
  },
  {
    hex: '3c5ee1',
    callsign: 'DLH934',
    ownOp: 'Lufthansa CityLine',
    icaoType: 'CRJ9',
    desc: 'Bombardier CRJ-900',
    reg: 'D-ACNM',
    origin: 'EDDM (Munich)',
    destination: 'EGLC (London City)',
    pattern: {
      kind: 'overflight',
      startEastNm: 18.2,
      startNorthNm: -1.8,
      headingDeg: 274,
      altFt: 2900,
      speedKts: 170,
    },
  },
  {
    hex: '4072b4',
    callsign: 'LOG812',
    ownOp: 'Loganair',
    icaoType: 'AT72',
    desc: 'ATR 72-600',
    reg: 'G-LMTD',
    origin: 'EGNS (Isle of Man)',
    destination: 'EGLL (London Heathrow)',
    pattern: {
      kind: 'overflight',
      startEastNm: -12.5,
      startNorthNm: 10.2,
      headingDeg: 128,
      altFt: 5400,
      speedKts: 195,
    },
  },
  {
    hex: '4060d9',
    callsign: 'AUR672',
    ownOp: 'Aurigny Air Services',
    icaoType: 'DH8D',
    desc: 'De Havilland Dash 8-Q400',
    reg: 'G-JECP',
    origin: 'EGJB (Guernsey)',
    destination: 'EGKK (London Gatwick)',
    pattern: {
      kind: 'overflight',
      startEastNm: -14.0,
      startNorthNm: -9.5,
      headingDeg: 86,
      altFt: 7200,
      speedKts: 235,
    },
  },
  {
    hex: '4932a1',
    callsign: 'NJE419K',
    ownOp: 'NetJets Europe',
    icaoType: 'GLF6',
    desc: 'Gulfstream G650ER',
    reg: 'CS-GLF',
    origin: 'LSGG (Geneva)',
    destination: 'EGWU (RAF Northolt)',
    pattern: {
      kind: 'overflight',
      startEastNm: 5.5,
      startNorthNm: 5.2,
      headingDeg: 268,
      altFt: 2400,
      speedKts: 165,
    },
  },

  // High-Altitude Transatlantic Cruise Overflights (FL340 - FL380)
  {
    hex: '780a44',
    callsign: 'CPA251',
    ownOp: 'Cathay Pacific',
    icaoType: 'A359',
    desc: 'Airbus A350-900',
    reg: 'B-LRQ',
    origin: 'VHHH (Hong Kong)',
    destination: 'EGLL (Descending)',
    pattern: {
      kind: 'overflight',
      startEastNm: 17.5,
      startNorthNm: 9.0,
      headingDeg: 248,
      altFt: 16500,
      speedKts: 310,
    },
  },
  {
    hex: 'a4f218',
    callsign: 'UAL918',
    ownOp: 'United Airlines',
    icaoType: 'B78X',
    desc: 'Boeing 787-10 Dreamliner',
    reg: 'N12003',
    origin: 'KIAD (Washington Dulles)',
    destination: 'EDDF (Frankfurt)',
    pattern: {
      kind: 'overflight',
      startEastNm: -16.0,
      startNorthNm: 4.5,
      headingDeg: 98,
      altFt: 37000,
      speedKts: 485,
    },
  },
  {
    hex: '4ca7b1',
    callsign: 'RYR4128',
    ownOp: 'Ryanair',
    icaoType: 'B38M',
    desc: 'Boeing 737 MAX 8-200',
    reg: 'EI-HEN',
    origin: 'EGSS (London Stansted)',
    destination: 'LEMD (Madrid)',
    pattern: {
      kind: 'overflight',
      startEastNm: 9.2,
      startNorthNm: 15.0,
      headingDeg: 196,
      altFt: 24500,
      speedKts: 410,
    },
  },
]

const GENERIC_SIM_ROSTER = [
  { hex: 'e10101', callsign: 'UAL882', ownOp: 'United Airlines', t: 'B789', desc: 'Boeing 787-9 Dreamliner', reg: 'N29971' },
  { hex: 'e10102', callsign: 'BAW215', ownOp: 'British Airways', t: 'A35K', desc: 'Airbus A350-1000', reg: 'G-XWBC' },
  { hex: 'e10103', callsign: 'DLH454', ownOp: 'Lufthansa', t: 'A388', desc: 'Airbus A380-800', reg: 'D-AIMK' },
  { hex: 'e10104', callsign: 'AFR084', ownOp: 'Air France', t: 'B77W', desc: 'Boeing 777-300ER', reg: 'F-GSQD' },
  { hex: 'e10105', callsign: 'DAL412', ownOp: 'Delta Air Lines', t: 'A21N', desc: 'Airbus A321neo', reg: 'N514DE' },
  { hex: 'e10106', callsign: 'AAL178', ownOp: 'American Airlines', t: 'B38M', desc: 'Boeing 737 MAX 8', reg: 'N324RA' },
  { hex: 'e10107', callsign: 'SIA032', ownOp: 'Singapore Airlines', t: 'A359', desc: 'Airbus A350-900', reg: '9V-SMU' },
  { hex: 'e10108', callsign: 'UAE225', ownOp: 'Emirates', t: 'B77W', desc: 'Boeing 777-300ER', reg: 'A6-EPU' },
  { hex: 'e10109', callsign: 'QTR737', ownOp: 'Qatar Airways', t: 'A35K', desc: 'Airbus A350-1000', reg: 'A7-ANF' },
  { hex: 'e1010a', callsign: 'JAL002', ownOp: 'Japan Airlines', t: 'B788', desc: 'Boeing 787-8 Dreamliner', reg: 'JA825J' },
  { hex: 'e1010b', callsign: 'EZY404', ownOp: 'easyJet', t: 'A20N', desc: 'Airbus A320neo', reg: 'G-UZHA' },
  { hex: 'e1010c', callsign: 'SWR104', ownOp: 'SWISS International', t: 'BCS3', desc: 'Airbus A220-300', reg: 'HB-JCB' },
  { hex: 'e1010d', callsign: 'KLM605', ownOp: 'KLM Royal Dutch Airlines', t: 'E190', desc: 'Embraer E190', reg: 'PH-EZT' },
  { hex: 'e1010e', callsign: 'CPA872', ownOp: 'Cathay Pacific', t: 'A359', desc: 'Airbus A350-900', reg: 'B-LRJ' },
  { hex: 'e1010f', callsign: 'QFA011', ownOp: 'Qantas', t: 'A388', desc: 'Airbus A380-800', reg: 'VH-OQG' },
  { hex: 'e10110', callsign: 'NJE801', ownOp: 'NetJets Europe', t: 'GLF6', desc: 'Gulfstream G650ER', reg: 'CS-GLE' },
]

function generateGenericAirportSimulation(
  elapsedSeconds: number,
  airport: AirportProfile
): RawAdsbAircraft[] {
  const approaches = getCachedApproaches(airport)
  const flowGroups = buildRunwayFlowGroups(approaches)
  const activeApproaches = flowGroups[0]?.approaches ?? approaches.slice(0, 2)
  const results: RawAdsbAircraft[] = []

  // 1. 6 ILS approach flights aligned to this airport's active runways & glideslope
  for (let i = 0; i < 6; i++) {
    const def = GENERIC_SIM_ROSTER[i]
    const app = activeApproaches[i % Math.max(1, activeApproaches.length)]
    if (!app) continue

    const cycleNm = 16.0
    const speedKts = 148 + (i % 3) * 12
    const initialDist = 2.6 + i * 2.4
    const traveledNm = (speedKts / 3600) * elapsedSeconds
    let distNm = (initialDist - traveledNm) % cycleNm
    if (distNm < -0.5) distNm += cycleNm

    const eastNm = app.thresholdEastNm + app.outboundEast * distNm
    const northNm = app.thresholdNorthNm + app.outboundNorth * distNm
    const onGround = distNm <= 0
    const ftPerNm = glidepathFtPerNm(app.glideslopeDeg)
    const altFt = onGround ? airport.elevationFt : Math.round(airport.elevationFt + distNm * ftPerNm)
    const gs = onGround ? Math.max(35, speedKts + distNm * 120) : speedKts
    const vertRate = onGround ? 0 : -Math.round((gs * ftPerNm) / 60)
    const { lat, lon } = nmToLatLon(eastNm, northNm, airport)

    results.push({
      hex: def.hex,
      flight: def.callsign,
      ownOp: def.ownOp,
      t: def.t,
      desc: def.desc,
      r: def.reg,
      orig: 'Inbound IFR',
      dest: `${airport.icao} (${app.ident})`,
      lat,
      lon,
      alt_baro: onGround ? 'ground' : altFt,
      gs,
      track: app.approachHeadingDeg,
      baro_rate: vertRate,
      squawk: '4215',
    })
  }

  // 2. 4 Climbing departures off the active runway direction
  const depBaseHdg = activeApproaches[0]?.approachHeadingDeg ?? 270
  for (let i = 0; i < 4; i++) {
    const def = GENERIC_SIM_ROSTER[6 + i]
    const loopSec = 180
    const t = (elapsedSeconds + i * 42) % loopSec
    const turnOffset = (i % 2 === 0 ? 1 : -1) * (12 + i * 9)
    const hdg = (((depBaseHdg + turnOffset) % 360) + 360) % 360
    const rad = (hdg * Math.PI) / 180
    const speedKts = 230 + i * 18
    const distNm = 1.6 + (speedKts / 3600) * t
    const eastNm = Math.sin(rad) * distNm
    const northNm = Math.cos(rad) * distNm
    const climbRate = 1850 + (i % 2) * 350
    const altFt = Math.min(26000, Math.round(airport.elevationFt + 1200 + (climbRate / 60) * t))
    const { lat, lon } = nmToLatLon(eastNm, northNm, airport)

    results.push({
      hex: def.hex,
      flight: def.callsign,
      ownOp: def.ownOp,
      t: def.t,
      desc: def.desc,
      r: def.reg,
      orig: `${airport.icao} (${airport.name})`,
      dest: 'Outbound SID',
      lat,
      lon,
      alt_baro: altFt,
      gs: speedKts,
      track: hdg,
      baro_rate: climbRate,
      squawk: '5142',
    })
  }

  // 3. 3 Terminal holding orbits + 3 high-altitude overflights
  for (let i = 0; i < 3; i++) {
    const def = GENERIC_SIM_ROSTER[10 + i]
    const orbitAngle = (i * 2.1) + 0.5
    const centerE = Math.cos(orbitAngle) * 14.5
    const centerN = Math.sin(orbitAngle) * 14.5
    const radiusNm = 2.9
    const speedKts = 210
    const angle = orbitAngle + elapsedSeconds * (speedKts / 3600 / radiusNm)
    const eastNm = centerE + Math.cos(angle) * radiusNm
    const northNm = centerN - Math.sin(angle) * radiusNm
    const headingDeg = (((angle * 180) / Math.PI + 180) % 360 + 360) % 360
    const { lat, lon } = nmToLatLon(eastNm, northNm, airport)

    results.push({
      hex: def.hex,
      flight: def.callsign,
      ownOp: def.ownOp,
      t: def.t,
      desc: def.desc,
      r: def.reg,
      orig: `${airport.city} Feeder`,
      dest: `${airport.icao} (Hold)`,
      lat,
      lon,
      alt_baro: airport.elevationFt + 7500 + i * 1000,
      gs: speedKts,
      track: headingDeg,
      baro_rate: 0,
      squawk: '2710',
    })
  }

  for (let i = 0; i < 3; i++) {
    const def = GENERIC_SIM_ROSTER[13 + i]
    const hdg = (55 + i * 115) % 360
    const rad = (hdg * Math.PI) / 180
    const speedKts = 410 + i * 35
    const spanNm = 32
    const dist = ((speedKts / 3600) * elapsedSeconds + i * 9) % spanNm
    const offset = dist - spanNm * 0.5
    const cross = (i - 1) * 7.5
    const eastNm = Math.sin(rad) * offset - Math.cos(rad) * cross
    const northNm = Math.cos(rad) * offset + Math.sin(rad) * cross
    const { lat, lon } = nmToLatLon(eastNm, northNm, airport)

    results.push({
      hex: def.hex,
      flight: def.callsign,
      ownOp: def.ownOp,
      t: def.t,
      desc: def.desc,
      r: def.reg,
      orig: 'Enroute IFR',
      dest: `${airport.city} FIR Overflight`,
      lat,
      lon,
      alt_baro: 29000 + i * 4000,
      gs: speedKts,
      track: hdg,
      baro_rate: 0,
      squawk: '1000',
    })
  }

  return results
}

export function generateSimulatedAdsbSnapshot(
  elapsedSeconds: number,
  airport: AirportProfile = EGLL_AIRPORT
): RawAdsbAircraft[] {
  if (airport.icao !== 'EGLL') {
    return generateGenericAirportSimulation(elapsedSeconds, airport)
  }

  return SIM_FLIGHTS.map((def): RawAdsbAircraft => {
    const p = def.pattern

    if (p.kind === 'ils') {
      const cycleNm = 16.5
      const traveledNm = (p.speedKts / 3600) * elapsedSeconds
      let distFromThresholdNm = (p.initialDistNm - traveledNm) % cycleNm
      if (distFromThresholdNm < -0.6) distFromThresholdNm += cycleNm

      const rwyNorthNm = p.runway === '27R' ? 0.45 : -0.31
      const thresholdEastNm = p.runway === '27R' ? 0.8 : 0.76
      const eastNm = thresholdEastNm + distFromThresholdNm
      const northNm = rwyNorthNm

      const onGround = distFromThresholdNm <= 0
      // 3.0 degree ILS glidepath: ~318.4 ft per NM + 83 ft EGLL threshold elevation
      const altFt = onGround ? 83 : Math.round(83 + distFromThresholdNm * 318.4)
      const gs = onGround ? Math.max(35, p.speedKts + distFromThresholdNm * 120) : p.speedKts
      const vertRate = onGround ? 0 : -Math.round((gs * 318.4) / 60)
      const { lat, lon } = nmToLatLon(eastNm, northNm)

      return {
        hex: def.hex,
        flight: def.callsign,
        ownOp: def.ownOp,
        t: def.icaoType,
        desc: def.desc,
        r: def.reg,
        orig: def.origin,
        dest: def.destination,
        lat,
        lon,
        alt_baro: onGround ? 'ground' : altFt,
        gs,
        track: 270,
        baro_rate: vertRate,
        squawk: '4215',
      }
    }

    if (p.kind === 'departure') {
      const loopSec = 190
      const t = (elapsedSeconds + parseInt(def.hex.slice(-2), 16)) % loopSec
      const currentHeading = ((p.headingDeg + p.turnRateDegPerSec * t) % 360 + 360) % 360
      const avgHeadingRad = ((p.headingDeg + 0.5 * p.turnRateDegPerSec * t) * Math.PI) / 180
      const distNm = (p.speedKts / 3600) * t
      const eastNm = p.initialEastNm + Math.sin(avgHeadingRad) * distNm
      const northNm = p.initialNorthNm + Math.cos(avgHeadingRad) * distNm
      const altFt = Math.min(24000, Math.round(p.initialAltFt + (p.climbRateFpm / 60) * t))
      const { lat, lon } = nmToLatLon(eastNm, northNm)

      return {
        hex: def.hex,
        flight: def.callsign,
        ownOp: def.ownOp,
        t: def.icaoType,
        desc: def.desc,
        r: def.reg,
        orig: def.origin,
        dest: def.destination,
        lat,
        lon,
        alt_baro: altFt,
        gs: p.speedKts,
        track: currentHeading,
        baro_rate: p.climbRateFpm,
        squawk: '5142',
      }
    }

    if (p.kind === 'hold') {
      // Orbit circumference = 2 * pi * r
      const angularSpeed = p.speedKts / 3600 / p.radiusNm // rad/sec
      const angle = p.phaseRad + elapsedSeconds * angularSpeed
      const eastNm = p.centerEastNm + Math.cos(angle) * p.radiusNm
      const northNm = p.centerNorthNm - Math.sin(angle) * p.radiusNm
      // Tangent clockwise heading
      const headingDeg = (((angle * 180) / Math.PI + 180) % 360 + 360) % 360
      const { lat, lon } = nmToLatLon(eastNm, northNm)

      return {
        hex: def.hex,
        flight: def.callsign,
        ownOp: def.ownOp,
        t: def.icaoType,
        desc: def.desc,
        r: def.reg,
        orig: def.origin,
        dest: def.destination,
        lat,
        lon,
        alt_baro: p.altFt,
        gs: p.speedKts,
        track: headingDeg,
        baro_rate: 0,
        squawk: '2710',
      }
    }

    // Overflight / regional transit wrapped neatly inside 23 NM chord
    const spanNm = 30
    const dist = ((p.speedKts / 3600) * elapsedSeconds) % spanNm
    const rad = (p.headingDeg * Math.PI) / 180
    let eastNm = p.startEastNm + Math.sin(rad) * dist
    let northNm = p.startNorthNm + Math.cos(rad) * dist
    if (Math.hypot(eastNm, northNm) > 23.5) {
      eastNm = p.startEastNm - Math.sin(rad) * (spanNm - dist) * 0.35
      northNm = p.startNorthNm - Math.cos(rad) * (spanNm - dist) * 0.35
    }
    const { lat, lon } = nmToLatLon(eastNm, northNm)

    return {
      hex: def.hex,
      flight: def.callsign,
      ownOp: def.ownOp,
      t: def.icaoType,
      desc: def.desc,
      r: def.reg,
      orig: def.origin,
      dest: def.destination,
      lat,
      lon,
      alt_baro: p.altFt,
      gs: p.speedKts,
      track: p.headingDeg,
      baro_rate: def.destination.includes('Descending') ? -1150 : 0,
      squawk: '1000',
    }
  })
}
