import { describe, expect, it } from 'vitest'
import type { AircraftRecord } from '../types/flight'
import {
  DIORAMA_RADIUS_M,
  EGLL_LAT,
  EGLL_LON,
  NM_TO_DIORAMA_M,
  buildingMetersToDioramaHeight,
  compassDirection,
  deadReckonPosition,
  detectActiveHeathrowRunwayDir,
  estimateEgllApproachEtaMin,
  formatFlightLevel,
  isEmergencySquawk,
  latLonToDioramaXZ,
  latLonToNm,
  matchAircraftCategory,
  matchesTrafficFilter,
  nmToLatLon,
  resolveOperator,
} from './aviation'
import {
  TERRAIN_BASE_THICKNESS,
  TERRAIN_FLAT_OFFSET,
  altitudeToDioramaY,
  getTerrainHeightAtXZ,
  getTerrainReliefSlopeAtXZ,
  sampleDemMetersAtNm,
} from './terrainDem'

function makeAircraft(overrides: Partial<AircraftRecord> = {}): AircraftRecord {
  return {
    hex: '40779a',
    callsign: 'BAW112',
    operator: 'British Airways',
    icaoType: 'A35K',
    typeName: 'Airbus A350-1000',
    category: 'widebody_twin',
    categoryLabel: 'Widebody Twin',
    registration: 'G-XWBA',
    lat: EGLL_LAT,
    lon: EGLL_LON,
    altFt: 3000,
    onGround: false,
    flightLevel: 'FL030',
    groundSpeedKts: 160,
    headingDeg: 270,
    verticalRateFpm: -750,
    squawk: '4215',
    origin: 'KJFK',
    destination: 'EGLL',
    lastSeenMonoMs: 1000,
    trail: [],
    ...overrides,
  }
}

describe('aviation coordinate & DEM utilities', () => {
  it('round-trips lat/lon <-> NM centered at EGLL', () => {
    const { lat, lon } = nmToLatLon(10, -5)
    const back = latLonToNm(lat, lon)
    expect(back.eastNm).toBeCloseTo(10, 4)
    expect(back.northNm).toBeCloseTo(-5, 4)
    expect(back.distNm).toBeCloseTo(Math.hypot(10, -5), 4)
  })

  it('maps +North to -Z and +East to +X in diorama coordinates', () => {
    const { lat, lon } = nmToLatLon(5, 10)
    const [x, z] = latLonToDioramaXZ(lat, lon)
    expect(x).toBeCloseTo(5 * NM_TO_DIORAMA_M, 6)
    expect(z).toBeCloseTo(-10 * NM_TO_DIORAMA_M, 6)
  })

  it('samples reasonable Greater London DEM elevation at EGLL (~25m ASL)', () => {
    const egllElev = sampleDemMetersAtNm(0, 0)
    expect(egllElev).toBeGreaterThan(10)
    expect(egllElev).toBeLessThan(45)
  })

  it('computes consistent terrain height across FLAT, 4X, and 8X relief', () => {
    const [x, z] = [0.04, -0.06]
    const flat = getTerrainHeightAtXZ(x, z, 0)
    const rel4 = getTerrainHeightAtXZ(x, z, 4)
    const rel8 = getTerrainHeightAtXZ(x, z, 8)
    const slope = getTerrainReliefSlopeAtXZ(x, z)

    expect(flat).toBeCloseTo(TERRAIN_BASE_THICKNESS + TERRAIN_FLAT_OFFSET, 8)
    expect(rel4).toBeCloseTo(TERRAIN_BASE_THICKNESS + slope * 4, 8)
    expect(rel8).toBeCloseTo(TERRAIN_BASE_THICKNESS + slope * 8, 8)
    expect(rel8).toBeGreaterThan(rel4)
    // Edge fade approaches base thickness at perimeter
    expect(getTerrainHeightAtXZ(DIORAMA_RADIUS_M, 0, 8)).toBeCloseTo(TERRAIN_BASE_THICKNESS, 6)
  })

  it('keeps aircraft altitudes strictly above terrain and buildings below low overflights', () => {
    const groundY = getTerrainHeightAtXZ(0, 0, 4)
    const onGroundY = altitudeToDioramaY(83, true, 0, 0, 4)
    const lowAirY = altitudeToDioramaY(2000, false, 0, 0, 4)
    const highAirY = altitudeToDioramaY(38000, false, 0, 0, 4)
    const shardHeight = buildingMetersToDioramaHeight(310)

    expect(onGroundY).toBeGreaterThan(groundY)
    expect(lowAirY).toBeGreaterThan(onGroundY)
    expect(highAirY).toBeGreaterThan(lowAirY)
    expect(groundY + shardHeight).toBeLessThan(lowAirY)
  })
})

describe('dead reckoning, categorization, filtering & runway detection', () => {
  it('dead-reckons due east at 360 kts for 10 seconds by 1 NM', () => {
    const next = deadReckonPosition(EGLL_LAT, EGLL_LON, 10000, false, 360, 90, 600, 10)
    const delta = latLonToNm(next.lat, next.lon)
    expect(delta.eastNm).toBeCloseTo(1.0, 3)
    expect(delta.northNm).toBeCloseTo(0.0, 3)
    expect(next.altFt).toBeCloseTo(10100, 2)
  })

  it('clamps ground aircraft altitude at 83 ft during dead reckoning', () => {
    const next = deadReckonPosition(EGLL_LAT, EGLL_LON, 83, true, 20, 270, -500, 5)
    expect(next.altFt).toBe(83)
  })

  it('classifies all 8 aircraft categories correctly', () => {
    expect(matchAircraftCategory('A388').category).toBe('super_quad')
    expect(matchAircraftCategory('B748').category).toBe('heavy_747')
    expect(matchAircraftCategory('B744').category).toBe('heavy_747')
    expect(matchAircraftCategory('B77W').category).toBe('widebody_twin')
    expect(matchAircraftCategory('A20N').category).toBe('narrowbody_jet')
    expect(matchAircraftCategory('E190').category).toBe('regional_jet')
    expect(matchAircraftCategory('DH8D').category).toBe('turboprop')
    expect(matchAircraftCategory('A139').category).toBe('helicopter')
    expect(matchAircraftCategory(undefined, undefined, undefined, 'A7').category).toBe('helicopter')
    expect(matchAircraftCategory(undefined, 'Airbus Helicopters H135').category).toBe('helicopter')
    expect(matchAircraftCategory('GLF6').category).toBe('standard_delta')
    // Fallback by description / registration
    expect(matchAircraftCategory(undefined, 'Airbus A380-800').category).toBe('super_quad')
    expect(matchAircraftCategory(undefined, 'Boeing 747-8F').category).toBe('heavy_747')
    expect(matchAircraftCategory(undefined, undefined, 'G-XWBA').category).toBe('widebody_twin')
  })

  it('detects active Westerly (27) vs Easterly (09) Heathrow operations', () => {
    const west1 = nmToLatLon(6, 0.45)
    const west2 = nmToLatLon(10, -0.31)
    const east1 = nmToLatLon(-6, 0.45)
    const east2 = nmToLatLon(-10, -0.31)

    const westerlyTraffic = [
      makeAircraft({ hex: 'a1', lat: west1.lat, lon: west1.lon, headingDeg: 270, altFt: 2000, verticalRateFpm: -700 }),
      makeAircraft({ hex: 'a2', lat: west2.lat, lon: west2.lon, headingDeg: 272, altFt: 3200, verticalRateFpm: -800 }),
    ]
    const easterlyTraffic = [
      makeAircraft({ hex: 'b1', lat: east1.lat, lon: east1.lon, headingDeg: 90, altFt: 2000, verticalRateFpm: -700 }),
      makeAircraft({ hex: 'b2', lat: east2.lat, lon: east2.lon, headingDeg: 88, altFt: 3200, verticalRateFpm: -800 }),
    ]

    expect(detectActiveHeathrowRunwayDir(westerlyTraffic)).toBe('27')
    expect(detectActiveHeathrowRunwayDir(easterlyTraffic)).toBe('09')
    expect(detectActiveHeathrowRunwayDir([])).toBe('27')
  })

  it('filters traffic by mode and estimates approach ETA', () => {
    const pos = nmToLatLon(6.78, 0.45)
    const ilsHeavy = makeAircraft({
      lat: pos.lat,
      lon: pos.lon,
      altFt: 2100,
      groundSpeedKts: 180,
      headingDeg: 270,
      verticalRateFpm: -800,
      category: 'super_quad',
    })
    const cruiseNarrow = makeAircraft({
      altFt: 36000,
      verticalRateFpm: 0,
      category: 'narrowbody_jet',
    })

    expect(matchesTrafficFilter(ilsHeavy, 'ils')).toBe(true)
    expect(matchesTrafficFilter(ilsHeavy, 'heavies')).toBe(true)
    expect(matchesTrafficFilter(ilsHeavy, 'terminal')).toBe(true)
    expect(matchesTrafficFilter(cruiseNarrow, 'ils')).toBe(false)
    expect(matchesTrafficFilter(cruiseNarrow, 'terminal')).toBe(false)
    expect(matchesTrafficFilter(cruiseNarrow, 'heavies')).toBe(false)

    // 6 NM from 27R threshold at 180 kts (3 NM/min) = 2.0 min ETA
    const eta = estimateEgllApproachEtaMin(ilsHeavy)
    expect(eta).not.toBeNull()
    expect(eta!).toBeCloseTo(2.0, 1)
    expect(estimateEgllApproachEtaMin(cruiseNarrow)).toBeNull()
  })

  it('formats flight levels, operators, compass headings, and emergency squawks', () => {
    expect(formatFlightLevel(83, true)).toBe('GND')
    expect(formatFlightLevel(3500, false)).toBe('FL035')
    expect(formatFlightLevel(37000, false)).toBe('FL370')
    expect(resolveOperator('BAW112')).toBe('British Airways')
    expect(resolveOperator('G-ABCD')).toBe('UK Private / General Aviation')
    expect(compassDirection(0)).toBe('N')
    expect(compassDirection(90)).toBe('E')
    expect(compassDirection(270)).toBe('W')
    expect(isEmergencySquawk('7700')).toBe(true)
    expect(isEmergencySquawk('7600')).toBe(true)
    expect(isEmergencySquawk('7500')).toBe(true)
    expect(isEmergencySquawk('4215')).toBe(false)
  })

  it('hides parked/taxiing ground aircraft when showGroundTraffic is false while keeping fast rollouts', () => {
    const parked = makeAircraft({ onGround: true, groundSpeedKts: 8 })
    const rollout = makeAircraft({ onGround: true, groundSpeedKts: 85 })
    const airborne = makeAircraft({ onGround: false, groundSpeedKts: 180 })

    expect(matchesTrafficFilter(parked, 'all', undefined, undefined, false)).toBe(false)
    expect(matchesTrafficFilter(rollout, 'all', undefined, undefined, false)).toBe(true)
    expect(matchesTrafficFilter(airborne, 'all', undefined, undefined, false)).toBe(true)
    expect(matchesTrafficFilter(parked, 'all', undefined, undefined, true)).toBe(true)
  })
})
