import { describe, expect, it } from 'vitest'
import type { AircraftRecord } from '../types/flight'
import { BUILTIN_AIRPORTS, EGLL_AIRPORT, findBuiltinAirport, getSecondaryAirportsForOrigin } from '../data/airports'
import { generateSimulatedAdsbSnapshot, normalizeRawAircraft } from '../services/adsbService'
import { nmToLatLon } from './aviation'
import {
  buildRunwayFlowGroups,
  detectActiveRunwayFlow,
  expandAirportRunways,
  glidepathFtPerNm,
  matchApproachRunway,
} from './runwayMath'

function makeAc(overrides: Partial<AircraftRecord> = {}): AircraftRecord {
  return {
    hex: 'a1b2c3',
    callsign: 'UAL123',
    operator: 'United Airlines',
    icaoType: 'B789',
    typeName: 'Boeing 787-9 Dreamliner',
    category: 'widebody_twin',
    categoryLabel: 'Widebody Twin',
    registration: 'N29971',
    lat: 0,
    lon: 0,
    altFt: 3000,
    onGround: false,
    flightLevel: 'FL030',
    groundSpeedKts: 180,
    headingDeg: 270,
    verticalRateFpm: -800,
    squawk: '4215',
    origin: 'Inbound',
    destination: 'Dest',
    lastSeenMonoMs: 1000,
    trail: [],
    ...overrides,
  }
}

describe('generalized runwayMath & multi-airport catalog', () => {
  it('expands EGLL into 4 directional approaches grouped into 27 and 09 flows', () => {
    const approaches = expandAirportRunways(EGLL_AIRPORT)
    expect(approaches.length).toBe(4)
    const groups = buildRunwayFlowGroups(approaches)
    expect(groups.map((g) => g.id)).toEqual(['27', '09'])
    expect(groups[0].approaches.map((a) => a.ident)).toEqual(['27R', '27L'])
    expect(groups[1].approaches.map((a) => a.ident)).toEqual(['09R', '09L'])
  })

  it('supports arbitrary non-cardinal headings and steep glideslopes (KSFO, EGLC, LOWI)', () => {
    const ksfo = findBuiltinAirport('KSFO')!
    const eglc = findBuiltinAirport('EGLC')!
    const lowi = findBuiltinAirport('LOWI')!

    expect(ksfo).not.toBeNull()
    expect(eglc).not.toBeNull()
    expect(lowi).not.toBeNull()

    // London City steep 5.5° glidepath
    expect(glidepathFtPerNm(3.0)).toBeCloseTo(318.4, 0)
    expect(glidepathFtPerNm(5.5)).toBeCloseTo(585.0, 0)

    // Place an aircraft 6 NM out on KSFO RWY 28R extended centerline
    const sfoApproaches = expandAirportRunways(ksfo)
    const rwy28R = sfoApproaches.find((a) => a.ident === '28R')!
    const pt = nmToLatLon(
      rwy28R.thresholdEastNm + rwy28R.outboundEast * 6.0,
      rwy28R.thresholdNorthNm + rwy28R.outboundNorth * 6.0,
      ksfo
    )
    const sfoAc = makeAc({
      lat: pt.lat,
      lon: pt.lon,
      altFt: 2000,
      groundSpeedKts: 180,
      headingDeg: rwy28R.approachHeadingDeg,
      verticalRateFpm: -750,
    })

    const matched = matchApproachRunway(sfoAc, ksfo, sfoApproaches)
    expect(matched?.approach.ident).toBe('28R')
    expect(matched?.alongTrackNm).toBeCloseTo(6.0, 1)
    expect(matched?.etaMin).toBeCloseTo(2.0, 1)

    const sfoGroups = buildRunwayFlowGroups(sfoApproaches)
    expect(detectActiveRunwayFlow([sfoAc], ksfo, sfoGroups)).toBe('28')
  })

  it('generates valid simulated traffic and nearby airports for non-EGLL airports', () => {
    const ksfo = findBuiltinAirport('KSFO')!
    const lowi = findBuiltinAirport('LOWI')!
    const klax = findBuiltinAirport('KLAX')!

    for (const apt of [ksfo, lowi, klax]) {
      const sim = generateSimulatedAdsbSnapshot(35, apt)
      expect(sim.length).toBeGreaterThanOrEqual(14)
      const normalized = sim
        .map((r) => normalizeRawAircraft(r, 10000, [], apt))
        .filter((x): x is AircraftRecord => x !== null)
      expect(normalized.length).toBeGreaterThanOrEqual(12)
    }

    // SFO should discover Oakland (KOAK) nearby, and EGLL should discover EGLC/EGKK/EGWU/EGLF/EGKB
    expect(getSecondaryAirportsForOrigin(ksfo).some((a) => a.code === 'KOAK')).toBe(true)
    expect(getSecondaryAirportsForOrigin(EGLL_AIRPORT).length).toBeGreaterThanOrEqual(5)
    expect(BUILTIN_AIRPORTS.length).toBeGreaterThanOrEqual(20)
  })
})
