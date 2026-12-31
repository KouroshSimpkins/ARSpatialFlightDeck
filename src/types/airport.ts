export interface GeoOrigin {
  lat: number
  lon: number
  elevationFt: number
}

export interface RunwayPairSpec {
  /** Combined identifier e.g. '09L/27R' */
  id: string
  /** Low-number runway end designator e.g. '09L' (landing heading ~headingDeg) */
  lowIdent: string
  /** High-number runway end designator e.g. '27R' (landing heading ~(headingDeg + 180) % 360) */
  highIdent: string
  /** Runway center latitude (degrees) */
  centerLat: number
  /** Runway center longitude (degrees) */
  centerLon: number
  /** True heading from lowIdent threshold toward highIdent threshold (degrees, 0-360) */
  headingDeg: number
  /** Runway length in nautical miles */
  lengthNm: number
  /** Glidepath angle in degrees (defaults to 3.0; e.g. 5.5 for EGLC) */
  glideslopeDeg?: number
}

export interface RunwayApproach {
  /** Approach runway designator e.g. '27R' */
  ident: string
  /** True inbound landing heading (degrees, 0-360) */
  approachHeadingDeg: number
  /** Threshold east/north offset from airport center (NM) */
  thresholdEastNm: number
  thresholdNorthNm: number
  /** Unit vector pointing OUTBOUND along the extended approach centerline (from threshold into approach) */
  outboundEast: number
  outboundNorth: number
  /** Runway length (NM) */
  lengthNm: number
  /** Glidepath angle (degrees) */
  glideslopeDeg: number
  /** Display label e.g. 'ILS 27R • 3.0°' */
  label: string
}

export interface RunwayFlowGroup {
  /** Compact flow identifier e.g. '27', '09', '24/25', '04/31' */
  id: string
  /** Representative landing heading (degrees) */
  meanHeadingDeg: number
  /** All runway approaches in this operating flow */
  approaches: RunwayApproach[]
}

export interface HoldStackSpec {
  id: string
  label: string
  lat: number
  lon: number
  inboundDeg: number
}

export interface SecondaryAirportSpec {
  code: string
  name: string
  lat: number
  lon: number
  headingDeg: number
  lenNm: number
}

export interface AirportProfile {
  icao: string
  iata: string
  name: string
  city: string
  country: string
  lat: number
  lon: number
  elevationFt: number
  runways: RunwayPairSpec[]
  holds?: HoldStackSpec[]
  /** True when bundled London high-detail DEM/OSM/landmarks pack applies */
  hasBundledLondonPack?: boolean
}

export interface BuildingFootprint {
  /** Height in meters above local ground */
  h: number
  /** 1 if major landmark / tall tower, 0 otherwise */
  lm: 0 | 1
  /** [eastNm, northNm] polygon vertices relative to airport center */
  pts: [number, number][]
}

export interface WaterPolygon {
  name: string
  /** [eastNm, northNm] polygon vertices relative to airport center */
  pts: [number, number][]
}

export interface DemGridData {
  gridSize: number
  halfSpanNm: number
  minM: number
  maxM: number
  /** Row-major Float32Array (gridSize * gridSize) of elevations in meters ASL */
  meters: Float32Array
}

export interface AirportMapData {
  icao: string
  dem: DemGridData
  buildings: BuildingFootprint[]
  waterPolygons: WaterPolygon[]
  /** Optional polyline rivers in [lat, lon] pairs */
  riverLines: [number, number][][]
  /** Whether to include London's 7 custom sculpted architectural landmarks */
  includeLondonLandmarks: boolean
  /** Nearby airports within 25 NM */
  secondaryAirports: SecondaryAirportSpec[]
  /** Loading status for UI badge */
  source: 'bundled' | 'cached' | 'live' | 'loading'
}
