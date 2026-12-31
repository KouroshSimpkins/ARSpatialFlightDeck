export type AircraftCategory =
  | 'super_quad'
  | 'heavy_747'
  | 'widebody_twin'
  | 'narrowbody_jet'
  | 'regional_jet'
  | 'turboprop'
  | 'helicopter'
  | 'standard_delta'

export interface TrailPoint {
  lat: number
  lon: number
  altFt: number
  onGround: boolean
  timestampMs: number
}

export interface AircraftRecord {
  hex: string
  callsign: string
  operator: string
  icaoType: string
  typeName: string
  category: AircraftCategory
  categoryLabel: string
  registration: string
  lat: number
  lon: number
  altFt: number
  onGround: boolean
  flightLevel: string
  groundSpeedKts: number
  headingDeg: number
  verticalRateFpm: number
  squawk: string
  origin: string
  destination: string
  lastSeenMonoMs: number
  trail: TrailPoint[]
}

export interface InspectionState {
  hex: string
  isFrozen: boolean
  timestampLabel: string
  snapshot: AircraftRecord
}

export type DataSourceStatus = 'connecting' | 'live' | 'simulated'
export type SpatialViewMode = 'passthrough' | 'vr'
export type TerrainReliefLevel = 0 | 4 | 8
export type TrafficFilterMode = 'all' | 'terminal' | 'ils' | 'heavies'
export type CorridorRunwayMode = string
export type DeckTiltPreset = 0 | 18 | 32
export type AircraftColorMode = 'livery' | 'phase' | 'cyan'

export interface RawAdsbAircraft {
  hex?: string
  flight?: string | null
  r?: string
  t?: string
  desc?: string
  ownOp?: string
  lat?: number
  lon?: number
  alt_baro?: number | 'ground'
  alt_geom?: number
  gs?: number
  track?: number
  true_heading?: number
  mag_heading?: number
  baro_rate?: number
  geom_rate?: number
  squawk?: string
  category?: string
  orig?: string
  dest?: string
  seen_pos?: number
  seen?: number
}

export interface RawAdsbResponse {
  now?: number
  total?: number
  count?: number
  ac?: RawAdsbAircraft[]
  aircraft?: RawAdsbAircraft[]
}
