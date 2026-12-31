import type {
  AircraftRecord,
  RawAdsbAircraft,
  RawAdsbResponse,
  TrailPoint,
} from '../types/flight'
import {
  EGLL_LAT,
  EGLL_LON,
  RADAR_RANGE_NM,
  formatFlightLevel,
  latLonToNm,
  matchAircraftCategory,
  nmToLatLon,
  resolveOperator,
  resolveTypeFullName,
} from '../utils/aviation'

const PROXY_ADSB_URL = `/api/adsb/v3/lat/${EGLL_LAT.toFixed(4)}/lon/${EGLL_LON.toFixed(4)}/dist/${RADAR_RANGE_NM}`
const DIRECT_ADSB_URL = `https://opendata.adsb.fi/api/v3/lat/${EGLL_LAT.toFixed(4)}/lon/${EGLL_LON.toFixed(4)}/dist/${RADAR_RANGE_NM}`

function inferRouteHint(
  callsign: string,
  lat: number,
  lon: number,
  altFt: number,
  vertRateFpm: number,
  headingDeg: number,
  rawOrig?: string,
  rawDest?: string
): { origin: string; destination: string } {
  if (rawOrig || rawDest) {
    return {
      origin: rawOrig || 'Enroute',
      destination: rawDest || 'Enroute',
    }
  }

  const { eastNm, northNm, distNm } = latLonToNm(lat, lon)
  // Aligned east of EGLL heading ~270° below 5,800 ft descending -> ILS 27L/27R arrival
  const isHeadingWest = headingDeg > 245 && headingDeg < 295
  if (eastNm > 0.2 && Math.abs(northNm) < 2.2 && altFt < 5800 && isHeadingWest && vertRateFpm <= 100) {
    const rwy = northNm >= 0.05 ? 'RWY 27R' : 'RWY 27L'
    return {
      origin: 'Inbound IFR',
      destination: `EGLL • Heathrow (${rwy})`,
    }
  }

  // Aligned west of EGLL heading ~090° below 5,800 ft descending -> ILS 09L/09R arrival
  const isHeadingEast = headingDeg > 65 && headingDeg < 115
  if (eastNm < -0.2 && Math.abs(northNm) < 2.2 && altFt < 5800 && isHeadingEast && vertRateFpm <= 100) {
    const rwy = northNm >= 0.05 ? 'RWY 09L' : 'RWY 09R'
    return {
      origin: 'Inbound IFR',
      destination: `EGLL • Heathrow (${rwy})`,
    }
  }

  // Departing west of EGLL climbing out
  if (distNm < 12 && altFt < 8500 && vertRateFpm > 600) {
    return {
      origin: 'EGLL • London Heathrow',
      destination: 'Outbound SID',
    }
  }

  // High altitude cruise overflight
  if (altFt >= 24000) {
    return {
      origin: `${callsign.slice(0, 3) || 'IFR'} Sector`,
      destination: 'London FIR Overflight',
    }
  }

  return {
    origin: 'London TMA',
    destination: altFt < 13000 && vertRateFpm < -250 ? 'EGLL / London Terminal' : 'London TMA',
  }
}

export function normalizeRawAircraft(
  raw: RawAdsbAircraft,
  nowMonoMs: number,
  existingTrail: TrailPoint[] = []
): AircraftRecord | null {
  if (!raw.hex || typeof raw.lat !== 'number' || typeof raw.lon !== 'number') {
    return null
  }

  const { distNm } = latLonToNm(raw.lat, raw.lon)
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
          ? 83
          : 0

  const registration = (raw.r ?? '').trim().toUpperCase()
  const callsignRaw = (raw.flight ?? '').trim().toUpperCase()
  const callsign = callsignRaw || registration || raw.hex.trim().toUpperCase()

  const { category, categoryLabel, normalizedType } = matchAircraftCategory(raw.t, raw.desc, registration)
  const typeName = resolveTypeFullName(normalizedType, raw.desc)
  const operator = resolveOperator(callsign, raw.ownOp)

  const groundSpeedKts = Math.max(0, Math.round(raw.gs ?? (onGround ? 15 : 220)))
  const headingDeg = ((raw.track ?? raw.true_heading ?? raw.mag_heading ?? 270) % 360 + 360) % 360
  const verticalRateFpm = Math.round(raw.baro_rate ?? raw.geom_rate ?? 0)
  const route = inferRouteHint(
    callsign,
    raw.lat,
    raw.lon,
    numericAlt,
    verticalRateFpm,
    headingDeg,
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

export async function fetchAdsbFiSnapshot(signal?: AbortSignal): Promise<RawAdsbAircraft[]> {
  // Prefer same-origin Vite / server proxy first (avoids browser CORS blocks on opendata.adsb.fi)
  try {
    const viaProxy = await fetchJsonWithTimeout(PROXY_ADSB_URL, 4200, signal)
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

  const direct = await fetchJsonWithTimeout(DIRECT_ADSB_URL, 3500, signal)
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

export function generateSimulatedAdsbSnapshot(elapsedSeconds: number): RawAdsbAircraft[] {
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
