import type { AircraftCategory, AircraftRecord, TrafficFilterMode } from '../types/flight'
import { DEM_GRID_SIZE, DEM_HALF_SPAN_NM, DEM_INT16_BASE64 } from '../data/londonDem'

// Center: London Heathrow (EGLL)
export const EGLL_LAT = 51.47
export const EGLL_LON = -0.4543
export const RADAR_RANGE_NM = 25

// Diorama physical dimensions: 0.40m diameter (0.20m radius)
export const DIORAMA_DIAMETER_M = 0.4
export const DIORAMA_RADIUS_M = DIORAMA_DIAMETER_M * 0.5 // 0.20m
export const NM_TO_DIORAMA_M = DIORAMA_RADIUS_M / RADAR_RANGE_NM // 0.008 m per NM

// Default tabletop placement: ~0.15m above desk (~0.75m floor-to-desk -> y = 0.90m), 0.48m in front
export const DEFAULT_DIORAMA_POS: [number, number, number] = [0, 0.9, -0.48]

const DEG_TO_RAD = Math.PI / 180
const COS_EGLL_LAT = Math.cos(EGLL_LAT * DEG_TO_RAD) // ~0.622925

// Decode baked 160x160 Int16 real Greater London DEM (meters ASL) once synchronously
const DEM_METERS: Float32Array = (() => {
  const binStr = atob(DEM_INT16_BASE64)
  const bytes = new Uint8Array(binStr.length)
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i)
  }
  const int16 = new Int16Array(bytes.buffer)
  const out = new Float32Array(int16.length)
  for (let i = 0; i < int16.length; i++) {
    out[i] = int16[i] * 0.1
  }
  return out
})()

export function sampleDemMetersAtNm(eastNm: number, northNm: number): number {
  const u = ((eastNm + DEM_HALF_SPAN_NM) / (DEM_HALF_SPAN_NM * 2)) * (DEM_GRID_SIZE - 1)
  const v = ((northNm + DEM_HALF_SPAN_NM) / (DEM_HALF_SPAN_NM * 2)) * (DEM_GRID_SIZE - 1)

  const x0 = Math.max(0, Math.min(DEM_GRID_SIZE - 1, Math.floor(u)))
  const y0 = Math.max(0, Math.min(DEM_GRID_SIZE - 1, Math.floor(v)))
  const x1 = Math.min(DEM_GRID_SIZE - 1, x0 + 1)
  const y1 = Math.min(DEM_GRID_SIZE - 1, y0 + 1)

  const tx = Math.max(0, Math.min(1, u - x0))
  const ty = Math.max(0, Math.min(1, v - y0))

  const c00 = DEM_METERS[y0 * DEM_GRID_SIZE + x0]
  const c10 = DEM_METERS[y0 * DEM_GRID_SIZE + x1]
  const c01 = DEM_METERS[y1 * DEM_GRID_SIZE + x0]
  const c11 = DEM_METERS[y1 * DEM_GRID_SIZE + x1]

  const top = c00 + (c10 - c00) * tx
  const bot = c01 + (c11 - c01) * tx
  return top + (bot - top) * ty
}

export function getDemGridArray(): Float32Array {
  return DEM_METERS
}

export function latLonToNm(lat: number, lon: number): {
  eastNm: number
  northNm: number
  distNm: number
  bearingDeg: number
} {
  const northNm = (lat - EGLL_LAT) * 60.0
  const eastNm = (lon - EGLL_LON) * 60.0 * COS_EGLL_LAT
  const distNm = Math.hypot(eastNm, northNm)
  const bearingDeg = ((Math.atan2(eastNm, northNm) * 180) / Math.PI + 360) % 360
  return { eastNm, northNm, distNm, bearingDeg }
}

export function nmToLatLon(eastNm: number, northNm: number): { lat: number; lon: number } {
  const lat = EGLL_LAT + northNm / 60.0
  const lon = EGLL_LON + eastNm / (60.0 * COS_EGLL_LAT)
  return { lat, lon }
}

export function latLonToDioramaXZ(lat: number, lon: number): [number, number] {
  const { eastNm, northNm } = latLonToNm(lat, lon)
  return [eastNm * NM_TO_DIORAMA_M, -northNm * NM_TO_DIORAMA_M]
}

/**
 * Real Greater London / Chilterns / North Downs DEM terrain height (meters above disc top).
 * reliefMultiplier: 0 (Flat), 4 (Default 4x tactical relief), 8 (8x dramatic topographic relief).
 */
export function getTerrainHeightAtXZ(x: number, z: number, reliefMultiplier = 4): number {
  const baseThickness = 0.001
  if (reliefMultiplier <= 0) {
    return baseThickness + 0.0004
  }

  const r = Math.hypot(x, z)
  const edgeFade = Math.max(0, 1 - Math.pow(r / (DIORAMA_RADIUS_M * 0.992), 8))

  const eastNm = x / NM_TO_DIORAMA_M
  const northNm = -z / NM_TO_DIORAMA_M
  const elevMeters = Math.max(0, sampleDemMetersAtNm(eastNm, northNm))

  // True horizontal scale is 1m = 0.008 / 1852 = 0.00000432m; multiply by reliefMultiplier * perceptual factor
  // At 4x preset -> 280m peak rises ~8.4mm; at 8x preset -> 280m peak rises ~16.8mm
  const reliefM = (elevMeters / 280) * 0.0021 * reliefMultiplier
  return baseThickness + reliefM * edgeFade
}

/**
 * Maps aircraft altitude (feet MSL) to diorama local Y coordinate (meters above platform top).
 */
export function altitudeToDioramaY(
  altFt: number,
  onGround = false,
  x = 0,
  z = 0,
  reliefMultiplier = 4
): number {
  const groundY = getTerrainHeightAtXZ(x, z, reliefMultiplier)
  if (onGround || altFt <= 95) {
    return groundY + 0.0014
  }
  const clampedAlt = Math.max(0, Math.min(altFt - 83, 43000))
  const airOffset = Math.pow(clampedAlt / 42000, 0.74) * 0.148
  return groundY + 0.002 + airOffset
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
export function matchesTrafficFilter(ac: AircraftRecord, mode: TrafficFilterMode): boolean {
  if (mode === 'all') return true
  if (mode === 'terminal') {
    return !ac.onGround && ac.altFt <= 15000
  }
  if (mode === 'ils') {
    if (ac.onGround || ac.altFt > 6500 || ac.verticalRateFpm > -80) return false
    const { eastNm, northNm } = latLonToNm(ac.lat, ac.lon)
    const onWestApproach = eastNm > 0.2 && Math.abs(northNm) < 2.4 && ac.headingDeg > 245 && ac.headingDeg < 295
    const onEastApproach = eastNm < -0.2 && Math.abs(northNm) < 2.4 && ac.headingDeg > 65 && ac.headingDeg < 115
    return onWestApproach || onEastApproach
  }
  if (mode === 'heavies') {
    return ac.category === 'super_quad' || ac.category === 'widebody_twin'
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
  dtSeconds: number
): { lat: number; lon: number; altFt: number } {
  const clampedDt = Math.max(0, Math.min(dtSeconds, 65.0))
  if (clampedDt === 0 || gsKts <= 1) {
    return { lat, lon, altFt }
  }
  const distNm = (gsKts / 3600) * clampedDt
  const rad = headingDeg * DEG_TO_RAD
  const dNorthNm = Math.cos(rad) * distNm
  const dEastNm = Math.sin(rad) * distNm

  const nextLat = lat + dNorthNm / 60.0
  const nextLon = lon + dEastNm / (60.0 * COS_EGLL_LAT)
  const nextAlt = onGround ? 83 : Math.max(83, altFt + (vertRateFpm / 60) * clampedDt)
  return { lat: nextLat, lon: nextLon, altFt: nextAlt }
}

const SUPER_QUAD_SET = new Set(['A388', 'B744', 'B748', 'A380', 'B741', 'B742', 'B743', 'B74S', 'A343', 'A346'])
const WIDEBODY_TWIN_SET = new Set([
  'B788', 'B789', 'B78X', 'A359', 'A35K', 'B772', 'B77W', 'B77L', 'B773', 'A332', 'A333', 'A338', 'A339', 'B763', 'B764',
])
const NARROWBODY_JET_SET = new Set([
  'A320', 'A321', 'A20N', 'A21N', 'A319', 'A19N', 'A318', 'B737', 'B738', 'B739', 'B38M', 'B39M', 'BCS1', 'BCS3', 'B752',
])
const REGIONAL_JET_SET = new Set(['E190', 'E195', 'CRJ2', 'CRJ7', 'CRJ9', 'CRJX', 'E170', 'E175', 'E290', 'E295'])
const TURBOPROP_SET = new Set(['DH8D', 'AT72', 'AT45', 'AT75', 'AT76', 'DH8A', 'DH8B', 'DH8C', 'SF34'])

export function matchAircraftCategory(icaoType?: string, desc?: string, registration?: string): {
  category: AircraftCategory
  categoryLabel: string
  normalizedType: string
} {
  const code = (icaoType ?? '').trim().toUpperCase()

  if (SUPER_QUAD_SET.has(code)) {
    return { category: 'super_quad', categoryLabel: 'Super / Heavy Quad', normalizedType: code }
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

  if (upperDesc.includes('A380') || upperDesc.includes('747') || upperReg.startsWith('G-XLE')) {
    return { category: 'super_quad', categoryLabel: 'Super / Heavy Quad', normalizedType: code || 'A388' }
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
