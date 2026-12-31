import { describe, expect, it } from 'vitest'
import { createAircraftGeometryMap, getSharedAircraftGeometryMap } from './aircraftGeometries'
import { DEFAULT_LIVERY, resolveAirlineLivery } from '../data/liveries'
import { extractAirlineIcaoPrefix, getAirlineLogoCandidateUrls } from './airlineBadge'
import type { AircraftCategory } from '../types/flight'

const CATEGORIES: AircraftCategory[] = [
  'super_quad',
  'heavy_747',
  'widebody_twin',
  'narrowbody_jet',
  'regional_jet',
  'turboprop',
  'helicopter',
  'standard_delta',
]

describe('aircraftGeometries & airline liveries', () => {
  it('builds slender multi-zone position, normal, aPartZone, and aLocalPos buffers for all 8 categories', () => {
    const map = createAircraftGeometryMap()
    for (const cat of CATEGORIES) {
      const geom = map[cat]
      expect(geom).toBeDefined()
      const pos = geom.getAttribute('position')
      const norm = geom.getAttribute('normal')
      const zone = geom.getAttribute('aPartZone')
      const localPos = geom.getAttribute('aLocalPos')
      expect(pos.count).toBeGreaterThan(500)
      expect(norm.count).toBe(pos.count)
      expect(zone).toBeDefined()
      expect(zone.count).toBe(pos.count)
      expect(localPos).toBeDefined()
      expect(localPos.count).toBe(pos.count)

      const uniqueZones = new Set<number>()
      for (let i = 0; i < zone.count; i++) {
        uniqueZones.add(zone.getX(i))
      }
      expect(uniqueZones.has(0)).toBe(true) // fuselage
      expect(uniqueZones.has(3)).toBe(true) // tail fin
      expect(uniqueZones.has(5)).toBe(true) // dark intakes/rotors
      if (cat !== 'helicopter') {
        expect(uniqueZones.has(2)).toBe(true) // wings & pylons
      }
      geom.dispose()
    }
  })

  it('returns the same cached singleton map from getSharedAircraftGeometryMap', () => {
    const a = getSharedAircraftGeometryMap()
    const b = getSharedAircraftGeometryMap()
    expect(a).toBe(b)
    expect(a.widebody_twin).toBe(b.widebody_twin)
  })

  it('resolves recognizable airline liveries, motifs & badges and falls back cleanly', () => {
    const ba = resolveAirlineLivery('BAW112')
    expect(ba.badge).toBe('BA')
    expect(ba.belly).toBe('#0f2557')
    expect(ba.motif).toBe('ribbon')

    expect(resolveAirlineLivery('VIR401').badge).toBe('VS')
    expect(resolveAirlineLivery('EZY404').tail).toBe('#ff6600')
    expect(resolveAirlineLivery('SWR316').motif).toBe('cross')
    expect(resolveAirlineLivery('KLM1009').body).toBe('#00a1de')
    expect(resolveAirlineLivery('ZZZ999')).toEqual({ ...DEFAULT_LIVERY, badge: 'ZZZ' })
    expect(resolveAirlineLivery('A')).toEqual(DEFAULT_LIVERY)
  })

  it('builds real airline logo candidate URLs for ICAO callsigns and skips GA registrations', () => {
    expect(extractAirlineIcaoPrefix('BAW112')).toBe('BAW')
    expect(extractAirlineIcaoPrefix('G-XWBA')).toBeNull()

    const bawUrls = getAirlineLogoCandidateUrls('BAW112', resolveAirlineLivery('BAW112'))
    expect(bawUrls[0]).toContain('flightaware_logos/BAW.png')
    expect(bawUrls[1]).toContain('radarbox_logos/BAW.png')
    expect(bawUrls[2]).toContain('pics.avs.io/200/200/BA.png')

    const gaUrls = getAirlineLogoCandidateUrls('G-ABCD', resolveAirlineLivery('G-ABCD'))
    expect(gaUrls).toEqual([])
  })
})
