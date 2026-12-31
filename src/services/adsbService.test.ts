import { describe, expect, it } from 'vitest'
import { generateSimulatedAdsbSnapshot, normalizeRawAircraft } from './adsbService'
import { EGLL_LAT, EGLL_LON, nmToLatLon } from '../utils/aviation'

describe('adsbService normalization and simulator', () => {
  it('infers both Westerly (27R/27L) and Easterly (09L/09R) ILS routes', () => {
    const pos27R = nmToLatLon(5, 0.45)
    const ac27R = normalizeRawAircraft(
      {
        hex: '400111',
        flight: 'BAW10',
        lat: pos27R.lat,
        lon: pos27R.lon,
        alt_baro: 1800,
        gs: 150,
        track: 270,
        baro_rate: -750,
        t: 'A35K',
      },
      10000
    )
    expect(ac27R?.destination).toContain('RWY 27R')

    const pos09R = nmToLatLon(-5, -0.31)
    const ac09R = normalizeRawAircraft(
      {
        hex: '400222',
        flight: 'BAW11',
        lat: pos09R.lat,
        lon: pos09R.lon,
        alt_baro: 1800,
        gs: 150,
        track: 90,
        baro_rate: -750,
        t: 'A35K',
      },
      10000
    )
    expect(ac09R?.destination).toContain('RWY 09R')
  })

  it('offsets lastSeenMonoMs using seen_pos age and rejects out-of-range aircraft', () => {
    const ac = normalizeRawAircraft(
      {
        hex: 'abc123',
        flight: 'VIR401',
        lat: EGLL_LAT,
        lon: EGLL_LON,
        alt_baro: 4000,
        seen_pos: 2.5,
      },
      20000
    )
    expect(ac?.lastSeenMonoMs).toBe(17500)

    const far = nmToLatLon(40, 0)
    const rejected = normalizeRawAircraft(
      {
        hex: 'fff999',
        lat: far.lat,
        lon: far.lon,
        alt_baro: 30000,
      },
      20000
    )
    expect(rejected).toBeNull()

    // Reject ADS-B surface vehicles (C1/C2) and classify rotorcraft (A7) as helicopter
    const groundVehicle = normalizeRawAircraft(
      { hex: 'c10001', lat: EGLL_LAT, lon: EGLL_LON, category: 'C2', alt_baro: 'ground' },
      20000
    )
    expect(groundVehicle).toBeNull()

    const heli = normalizeRawAircraft(
      { hex: 'a70001', flight: 'UKP15', lat: EGLL_LAT, lon: EGLL_LON, category: 'A7', alt_baro: 1200 },
      20000
    )
    expect(heli?.category).toBe('helicopter')
  })

  it('generates a complete set of valid simulated Heathrow flights', () => {
    const sim = generateSimulatedAdsbSnapshot(42)
    expect(sim.length).toBeGreaterThanOrEqual(20)
    const normalized = sim.map((raw) => normalizeRawAircraft(raw, 50000)).filter(Boolean)
    expect(normalized.length).toBe(sim.length)
  })
})
