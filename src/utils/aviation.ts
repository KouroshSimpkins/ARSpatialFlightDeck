import type { GeoOrigin } from '../types/airport'
import type { AircraftCategory, AircraftRecord, TrafficFilterMode } from '../types/flight'

// Default center: London Heathrow (EGLL)
export const EGLL_LAT = 51.47
export const EGLL_LON = -0.4543
export const EGLL_ELEV_FT = 83
export const DEFAULT_GEO_ORIGIN: GeoOrigin = {
  lat: EGLL_LAT,
  lon: EGLL_LON,
  elevationFt: EGLL_ELEV_FT,
}
export const RADAR_RANGE_NM = 25

// Diorama physical dimensions: 0.40m diameter (0.20m radius)
export const DIORAMA_DIAMETER_M = 0.4
export const DIORAMA_RADIUS_M = DIORAMA_DIAMETER_M * 0.5 // 0.20m
export const NM_TO_DIORAMA_M = DIORAMA_RADIUS_M / RADAR_RANGE_NM // 0.008 m per NM

// Default tabletop placement: ~0.15m above desk (~0.75m floor-to-desk -> y = 0.90m), 0.48m in front
export const DEFAULT_DIORAMA_POS: [number, number, number] = [0, 0.9, -0.48]

const DEG_TO_RAD = Math.PI / 180

export function latLonToNm(
  lat: number,
  lon: number,
  origin: GeoOrigin = DEFAULT_GEO_ORIGIN
): {
  eastNm: number
  northNm: number
  distNm: number
  bearingDeg: number
} {
  const cosLat = Math.max(0.05, Math.cos(origin.lat * DEG_TO_RAD))
  const northNm = (lat - origin.lat) * 60.0
  const eastNm = (lon - origin.lon) * 60.0 * cosLat
  const distNm = Math.hypot(eastNm, northNm)
  const bearingDeg = ((Math.atan2(eastNm, northNm) * 180) / Math.PI + 360) % 360
  return { eastNm, northNm, distNm, bearingDeg }
}

export function nmToLatLon(
  eastNm: number,
  northNm: number,
  origin: GeoOrigin = DEFAULT_GEO_ORIGIN
): { lat: number; lon: number } {
  const cosLat = Math.max(0.05, Math.cos(origin.lat * DEG_TO_RAD))
  const lat = origin.lat + northNm / 60.0
  const lon = origin.lon + eastNm / (60.0 * cosLat)
  return { lat, lon }
}

export function latLonToDioramaXZ(
  lat: number,
  lon: number,
  origin: GeoOrigin = DEFAULT_GEO_ORIGIN
): [number, number] {
  const { eastNm, northNm } = latLonToNm(lat, lon, origin)
  return [eastNm * NM_TO_DIORAMA_M, -northNm * NM_TO_DIORAMA_M]
}

export function isEmergencySquawk(squawk: string): boolean {
  return squawk === '7700' || squawk === '7600' || squawk === '7500'
}

/**
 * Estimates arrival ETA in minutes if the aircraft is aligned on final approach to Heathrow.
 */
export function estimateEgllApproachEtaMin(ac: AircraftRecord): number | null {
  if (ac.onGround || ac.altFt > 6500 || ac.groundSpeedKts < 60 || ac.verticalRateFpm > 100) {
    return null
  }
  const { eastNm, northNm } = latLonToNm(ac.lat, ac.lon)
  if (Math.abs(northNm) > 2.4) return null

  const onWest = eastNm > 0.2 && ac.headingDeg > 245 && ac.headingDeg < 295
  const onEast = eastNm < -0.2 && ac.headingDeg > 65 && ac.headingDeg < 115
  if (!onWest && !onEast) return null

  const thresholdDistNm = Math.max(0, Math.abs(eastNm) - (onWest ? 0.78 : 1.26))
  return (thresholdDistNm / ac.groundSpeedKts) * 60
}

/**
 * Maps real building height (meters AGL) to diorama height calibrated coherently below the aircraft altitude curve.
 * Example: The Shard (310m / 1,017 ft) -> ~7.3mm tall, clearing 1,500-3,500 ft traffic realistically.
 */
export function buildingMetersToDioramaHeight(heightMeters: number): number {
  const heightFt = Math.max(12, heightMeters * 3.28084)
  return Math.pow(heightFt / 42000, 0.78) * 0.132
}

/**
 * Evaluates whether an aircraft matches the active HUD / FlightBoard traffic filter.
 */
export function isHiddenGroundAircraft(ac: AircraftRecord): boolean {
  // Hide parked & slow-taxiing ground transponders while letting high-speed landing rollouts (>45 kts) finish
  return ac.onGround && ac.groundSpeedKts < 45
}

export function matchesTrafficFilter(
  ac: AircraftRecord,
  mode: TrafficFilterMode,
  origin: GeoOrigin = DEFAULT_GEO_ORIGIN,
  isAlignedApproach?: (ac: AircraftRecord) => boolean,
  showGroundTraffic = true
): boolean {
  if (!showGroundTraffic && isHiddenGroundAircraft(ac)) return false
  if (mode === 'all') return true
  if (mode === 'terminal') {
    return !ac.onGround && ac.altFt - origin.elevationFt <= 15000
  }
  if (mode === 'ils') {
    if (isAlignedApproach) return isAlignedApproach(ac)
    if (ac.onGround || ac.altFt - origin.elevationFt > 6500 || ac.verticalRateFpm > -80) return false
    const { eastNm, northNm } = latLonToNm(ac.lat, ac.lon, origin)
    const onWestApproach = eastNm > 0.2 && Math.abs(northNm) < 2.4 && ac.headingDeg > 245 && ac.headingDeg < 295
    const onEastApproach = eastNm < -0.2 && Math.abs(northNm) < 2.4 && ac.headingDeg > 65 && ac.headingDeg < 115
    return onWestApproach || onEastApproach
  }
  if (mode === 'heavies') {
    return (
      ac.category === 'super_quad' ||
      ac.category === 'heavy_747' ||
      ac.category === 'widebody_twin'
    )
  }
  return true
}

/**
 * Auto-detects whether Heathrow (EGLL) is operating Westerlies (27L/27R) or Easterlies (09L/09R)
 * from live low-altitude aligned final-approach traffic (defaults to '27' Westerlies).
 */
export function detectActiveHeathrowRunwayDir(aircraft: AircraftRecord[]): '27' | '09' {
  let score27 = 0
  let score09 = 0
  for (const ac of aircraft) {
    if (ac.onGround || ac.altFt > 6000 || ac.verticalRateFpm > 50) continue
    const { eastNm, northNm } = latLonToNm(ac.lat, ac.lon)
    if (Math.abs(northNm) > 2.2) continue
    if (eastNm > 0.5 && eastNm < 18 && ac.headingDeg > 250 && ac.headingDeg < 290) {
      score27++
    } else if (eastNm < -0.5 && eastNm > -18 && ac.headingDeg > 70 && ac.headingDeg < 110) {
      score09++
    }
  }
  return score09 > score27 ? '09' : '27'
}

export function deadReckonPosition(
  lat: number,
  lon: number,
  altFt: number,
  onGround: boolean,
  gsKts: number,
  headingDeg: number,
  vertRateFpm: number,
  dtSeconds: number,
  origin: GeoOrigin = DEFAULT_GEO_ORIGIN
): { lat: number; lon: number; altFt: number } {
  const clampedDt = Math.max(0, Math.min(dtSeconds, 65.0))
  if (clampedDt === 0 || gsKts <= 1) {
    return { lat, lon, altFt }
  }
  const distNm = (gsKts / 3600) * clampedDt
  const rad = headingDeg * DEG_TO_RAD
  const dNorthNm = Math.cos(rad) * distNm
  const dEastNm = Math.sin(rad) * distNm
  const cosLat = Math.max(0.05, Math.cos(lat * DEG_TO_RAD))

  const nextLat = lat + dNorthNm / 60.0
  const nextLon = lon + dEastNm / (60.0 * cosLat)
  const minAlt = origin.elevationFt
  const nextAlt = onGround ? minAlt : Math.max(minAlt, altFt + (vertRateFpm / 60) * clampedDt)
  return { lat: nextLat, lon: nextLon, altFt: nextAlt }
}

const SUPER_QUAD_SET = new Set(['A388', 'A380'])
const HEAVY_747_SET = new Set(['B744', 'B748', 'B741', 'B742', 'B743', 'B74S'])
const WIDEBODY_TWIN_SET = new Set([
  'B788', 'B789', 'B78X', 'A359', 'A35K', 'B772', 'B77W', 'B77L', 'B773', 'A332', 'A333', 'A338', 'A339', 'A343', 'A346', 'B763', 'B764',
])
const NARROWBODY_JET_SET = new Set([
  'A320', 'A321', 'A20N', 'A21N', 'A319', 'A19N', 'A318', 'B737', 'B738', 'B739', 'B38M', 'B39M', 'BCS1', 'BCS3', 'B752',
])
const REGIONAL_JET_SET = new Set(['E190', 'E195', 'CRJ2', 'CRJ7', 'CRJ9', 'CRJX', 'E170', 'E175', 'E290', 'E295'])
const TURBOPROP_SET = new Set(['DH8D', 'AT72', 'AT45', 'AT75', 'AT76', 'DH8A', 'DH8B', 'DH8C', 'SF34'])
const HELICOPTER_SET = new Set([
  'EC20', 'EC25', 'EC30', 'EC35', 'EC45', 'EC55', 'EC75',
  'H125', 'H130', 'H135', 'H145', 'H155', 'H160', 'H175', 'H215', 'H225',
  'AS32', 'AS50', 'AS55', 'AS65', 'BK17', 'BO10', 'GAZL',
  'A109', 'A119', 'A139', 'A149', 'A169', 'A189', 'AW09', 'EH10', 'LYNX',
  'S61', 'S70', 'S76', 'S92', 'UH60', 'CH47', 'NH90',
  'B06', 'B206', 'B212', 'B222', 'B407', 'B412', 'B429', 'B430', 'B505',
  'R22', 'R44', 'R66', 'G2CA', 'MD52', 'MD60', 'MD90', 'EXPL', 'H500', 'HU50',
])

export function matchAircraftCategory(
  icaoType?: string,
  desc?: string,
  registration?: string,
  emitterCategory?: string
): {
  category: AircraftCategory
  categoryLabel: string
  normalizedType: string
} {
  const code = (icaoType ?? '').trim().toUpperCase()
  const emitCat = (emitterCategory ?? '').trim().toUpperCase()

  if (emitCat === 'A7' || HELICOPTER_SET.has(code)) {
    return { category: 'helicopter', categoryLabel: 'Helicopter / Rotorcraft', normalizedType: code || 'HELI' }
  }
  if (SUPER_QUAD_SET.has(code)) {
    return { category: 'super_quad', categoryLabel: 'Super Heavy (A380)', normalizedType: code }
  }
  if (HEAVY_747_SET.has(code)) {
    return { category: 'heavy_747', categoryLabel: 'Heavy Quad (747)', normalizedType: code }
  }
  if (WIDEBODY_TWIN_SET.has(code)) {
    return { category: 'widebody_twin', categoryLabel: 'Widebody Twin', normalizedType: code }
  }
  if (NARROWBODY_JET_SET.has(code)) {
    return { category: 'narrowbody_jet', categoryLabel: 'Narrowbody Jet', normalizedType: code }
  }
  if (REGIONAL_JET_SET.has(code)) {
    return { category: 'regional_jet', categoryLabel: 'Regional Jet', normalizedType: code }
  }
  if (TURBOPROP_SET.has(code)) {
    return { category: 'turboprop', categoryLabel: 'Turboprop', normalizedType: code }
  }

  const upperDesc = (desc ?? '').toUpperCase()
  const upperReg = (registration ?? '').toUpperCase()

  if (
    upperDesc.includes('HELI') ||
    upperDesc.includes('ROTOR') ||
    upperDesc.includes('SIKORSKY') ||
    upperDesc.includes('AGUSTA') ||
    upperDesc.includes('LEONARDO AW') ||
    upperDesc.includes('EUROCOPTER') ||
    upperDesc.includes('ROBINSON R') ||
    upperDesc.includes('BELL 2') ||
    upperDesc.includes('BELL 4') ||
    upperDesc.includes('BELL 5') ||
    upperDesc.includes('AW139') ||
    upperDesc.includes('AW109') ||
    upperDesc.includes('EC135') ||
    upperDesc.includes('EC145')
  ) {
    return { category: 'helicopter', categoryLabel: 'Helicopter / Rotorcraft', normalizedType: code || 'HELI' }
  }

  if (upperDesc.includes('747')) {
    return { category: 'heavy_747', categoryLabel: 'Heavy Quad (747)', normalizedType: code || 'B748' }
  }
  if (upperDesc.includes('A380') || upperReg.startsWith('G-XLE')) {
    return { category: 'super_quad', categoryLabel: 'Super Heavy (A380)', normalizedType: code || 'A388' }
  }
  if (
    upperDesc.includes('787') ||
    upperDesc.includes('A350') ||
    upperDesc.includes('777') ||
    upperDesc.includes('A330') ||
    upperReg.startsWith('G-XWB') ||
    upperReg.startsWith('G-ZBJ') ||
    upperReg.startsWith('G-V')
  ) {
    return { category: 'widebody_twin', categoryLabel: 'Widebody Twin', normalizedType: code || 'A35K' }
  }
  if (
    upperDesc.includes('A320') ||
    upperDesc.includes('A321') ||
    upperDesc.includes('737') ||
    upperDesc.includes('A220') ||
    upperReg.startsWith('G-EUU') ||
    upperReg.startsWith('G-TTN')
  ) {
    return { category: 'narrowbody_jet', categoryLabel: 'Narrowbody Jet', normalizedType: code || 'A20N' }
  }
  if (upperDesc.includes('ERJ') || upperDesc.includes('E190') || upperDesc.includes('CRJ')) {
    return { category: 'regional_jet', categoryLabel: 'Regional Jet', normalizedType: code || 'E190' }
  }
  if (upperDesc.includes('ATR') || upperDesc.includes('DASH') || upperDesc.includes('DHC-8')) {
    return { category: 'turboprop', categoryLabel: 'Turboprop', normalizedType: code || 'DH8D' }
  }

  return {
    category: 'standard_delta',
    categoryLabel: 'Standard Tactical Jet',
    normalizedType: code || 'JET',
  }
}

export function formatFlightLevel(altFt: number, onGround: boolean): string {
  if (onGround || altFt <= 100) return 'GND'
  const fl = Math.max(1, Math.round(altFt / 100))
  return `FL${String(fl).padStart(3, '0')}`
}

const ICAO_TYPE_NAMES: Record<string, string> = {
  A388: 'Airbus A380-800',
  B744: 'Boeing 747-400',
  B748: 'Boeing 747-8 Intercontinental',
  B788: 'Boeing 787-8 Dreamliner',
  B789: 'Boeing 787-9 Dreamliner',
  B78X: 'Boeing 787-10 Dreamliner',
  A359: 'Airbus A350-900',
  A35K: 'Airbus A350-1000',
  B772: 'Boeing 777-200ER',
  B77W: 'Boeing 777-300ER',
  B77L: 'Boeing 777-200LR',
  A332: 'Airbus A330-200',
  A333: 'Airbus A330-300',
  A339: 'Airbus A330-900neo',
  B763: 'Boeing 767-300ER',
  B764: 'Boeing 767-400ER',
  A319: 'Airbus A319-100',
  A320: 'Airbus A320-200',
  A321: 'Airbus A321-200',
  A20N: 'Airbus A320neo',
  A21N: 'Airbus A321neo',
  B737: 'Boeing 737-700',
  B738: 'Boeing 737-800',
  B739: 'Boeing 737-900ER',
  B38M: 'Boeing 737 MAX 8',
  BCS1: 'Airbus A220-100',
  BCS3: 'Airbus A220-300',
  E190: 'Embraer E190',
  E195: 'Embraer E195',
  CRJ2: 'Bombardier CRJ-200',
  CRJ7: 'Bombardier CRJ-700',
  CRJ9: 'Bombardier CRJ-900',
  DH8D: 'De Havilland Dash 8-Q400',
  AT72: 'ATR 72-600',
  AT45: 'ATR 42-500',
  GLF6: 'Gulfstream G650',
  GLEX: 'Bombardier Global Express',
  CL60: 'Bombardier Challenger 650',
  A109: 'Leonardo AW109',
  A139: 'Leonardo AW139',
  A169: 'Leonardo AW169',
  EC35: 'Airbus H135 / EC135',
  EC45: 'Airbus H145 / EC145',
  H135: 'Airbus H135',
  H145: 'Airbus H145',
  H160: 'Airbus H160',
  S76: 'Sikorsky S-76',
  S92: 'Sikorsky S-92',
  AS50: 'Airbus H125 / AS350',
  AS55: 'Airbus AS355 Twin Squirrel',
  B06: 'Bell 206 JetRanger',
  B429: 'Bell 429 GlobalRanger',
  R44: 'Robinson R44',
  R66: 'Robinson R66',
}

export function resolveTypeFullName(icaoType: string, rawDesc?: string): string {
  if (rawDesc && rawDesc.trim().length > 2) return rawDesc.trim()
  return ICAO_TYPE_NAMES[icaoType] ?? `ICAO Type ${icaoType || 'Unknown'}`
}

const AIRLINE_PREFIXES: Record<string, string> = {
  BAW: 'British Airways',
  SHT: 'British Airways Shuttle',
  CFE: 'BA CityFlyer',
  VIR: 'Virgin Atlantic',
  EIN: 'Aer Lingus',
  DLH: 'Lufthansa',
  AFR: 'Air France',
  KLM: 'KLM Royal Dutch Airlines',
  UAE: 'Emirates',
  QTR: 'Qatar Airways',
  ETD: 'Etihad Airways',
  SIA: 'Singapore Airlines',
  CPA: 'Cathay Pacific',
  QFA: 'Qantas',
  AAL: 'American Airlines',
  UAL: 'United Airlines',
  DAL: 'Delta Air Lines',
  JBU: 'JetBlue Airways',
  ACA: 'Air Canada',
  JAL: 'Japan Airlines',
  ANA: 'All Nippon Airways',
  IBE: 'Iberia',
  VLG: 'Vueling',
  SWR: 'SWISS International',
  AUA: 'Austrian Airlines',
  BEL: 'Brussels Airlines',
  SAS: 'Scandinavian Airlines',
  FIN: 'Finnair',
  ICE: 'Icelandair',
  TAP: 'TAP Air Portugal',
  AZA: 'ITA Airways',
  ITY: 'ITA Airways',
  THY: 'Turkish Airlines',
  AIC: 'Air India',
  SVA: 'Saudia',
  ETH: 'Ethiopian Airlines',
  RAM: 'Royal Air Maroc',
  KAL: 'Korean Air',
  EVA: 'EVA Air',
  CCA: 'Air China',
  CSN: 'China Southern',
  CES: 'China Eastern',
  MAS: 'Malaysia Airlines',
  THA: 'Thai Airways',
  EZY: 'easyJet',
  EZS: 'easyJet Switzerland',
  EJU: 'easyJet Europe',
  RYR: 'Ryanair',
  RUK: 'Ryanair UK',
  WZZ: 'Wizz Air',
  WUK: 'Wizz Air UK',
  LOG: 'Loganair',
  AUR: 'Aurigny Air Services',
  EXS: 'Jet2.com',
  TOM: 'TUI Airways',
  NJE: 'NetJets Europe',
  VJT: 'VistaJet',
  GTI: 'Atlas Air',
  CLX: 'Cargolux',
  FDX: 'FedEx Express',
  UPS: 'UPS Airlines',
  DHK: 'DHL Air UK',
}

export function resolveOperator(callsign: string, ownOp?: string): string {
  if (ownOp && ownOp.trim().length > 1) return ownOp.trim()
  const clean = callsign.trim().toUpperCase()
  if (clean.length >= 3) {
    const prefix = clean.slice(0, 3)
    if (AIRLINE_PREFIXES[prefix]) {
      return AIRLINE_PREFIXES[prefix]
    }
  }
  if (clean.startsWith('G-')) return 'UK Private / General Aviation'
  return 'Commercial / Civil Operator'
}

export function compassDirection(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8]
}
