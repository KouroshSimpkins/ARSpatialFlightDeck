import { describe, expect, it } from 'vitest'
import { createAircraftGeometryMap, getSharedAircraftGeometryMap } from './aircraftGeometries'
import type { AircraftCategory } from '../types/flight'

const CATEGORIES: AircraftCategory[] = [
  'super_quad',
  'widebody_twin',
  'narrowbody_jet',
  'regional_jet',
  'turboprop',
  'standard_delta',
]

describe('aircraftGeometries', () => {
  it('builds valid non-empty position and normal buffers for all 6 aircraft categories', () => {
    const map = createAircraftGeometryMap()
    for (const cat of CATEGORIES) {
      const geom = map[cat]
      expect(geom).toBeDefined()
      const pos = geom.getAttribute('position')
      const norm = geom.getAttribute('normal')
      expect(pos.count).toBeGreaterThan(30)
      expect(norm.count).toBe(pos.count)
      geom.dispose()
    }
  })

  it('returns the same cached singleton map from getSharedAircraftGeometryMap', () => {
    const a = getSharedAircraftGeometryMap()
    const b = getSharedAircraftGeometryMap()
    expect(a).toBe(b)
    expect(a.widebody_twin).toBe(b.widebody_twin)
  })
})
