import {
  DEM_GRID_SIZE,
  DEM_HALF_SPAN_NM,
  DEM_INT16_BASE64,
  DEM_MAX_M,
  DEM_MIN_M,
} from '../data/londonDem'
import type { DemGridData } from '../types/airport'
import { DIORAMA_RADIUS_M, EGLL_ELEV_FT, NM_TO_DIORAMA_M } from './aviation'

export const TERRAIN_BASE_THICKNESS = 0.001
export const TERRAIN_FLAT_OFFSET = 0.0004

let cachedLondonDem: DemGridData | null = null

export function getBundledLondonDem(): DemGridData {
  if (cachedLondonDem) return cachedLondonDem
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
  cachedLondonDem = {
    gridSize: DEM_GRID_SIZE,
    halfSpanNm: DEM_HALF_SPAN_NM,
    minM: DEM_MIN_M,
    maxM: DEM_MAX_M,
    meters: out,
  }
  return cachedLondonDem
}

export function createFlatDem(elevationM = 0): DemGridData {
  const gridSize = 64
  const meters = new Float32Array(gridSize * gridSize)
  meters.fill(elevationM)
  return {
    gridSize,
    halfSpanNm: DEM_HALF_SPAN_NM,
    minM: elevationM,
    maxM: elevationM,
    meters,
  }
}

export function sampleDemMetersAtNm(
  eastNm: number,
  northNm: number,
  dem: DemGridData = getBundledLondonDem()
): number {
  const { gridSize, halfSpanNm, meters } = dem
  const u = ((eastNm + halfSpanNm) / (halfSpanNm * 2)) * (gridSize - 1)
  const v = ((northNm + halfSpanNm) / (halfSpanNm * 2)) * (gridSize - 1)

  const x0 = Math.max(0, Math.min(gridSize - 1, Math.floor(u)))
  const y0 = Math.max(0, Math.min(gridSize - 1, Math.floor(v)))
  const x1 = Math.min(gridSize - 1, x0 + 1)
  const y1 = Math.min(gridSize - 1, y0 + 1)

  const tx = Math.max(0, Math.min(1, u - x0))
  const ty = Math.max(0, Math.min(1, v - y0))

  const c00 = meters[y0 * gridSize + x0]
  const c10 = meters[y0 * gridSize + x1]
  const c01 = meters[y1 * gridSize + x0]
  const c11 = meters[y1 * gridSize + x1]

  const top = c00 + (c10 - c00) * tx
  const bot = c01 + (c11 - c01) * tx
  return top + (bot - top) * ty
}

export function getDemGridArray(dem: DemGridData = getBundledLondonDem()): Float32Array {
  return dem.meters
}

/**
 * Per-unit-relief terrain elevation slope (meters per reliefMultiplier unit) at diorama (x, z).
 * Preserves London's exact 280m relief curve while adapting smoothly to high-altitude alpine valleys
 * (e.g. Innsbruck, Queenstown) without clipping aircraft traffic.
 */
export function getTerrainReliefSlopeAtXZ(
  x: number,
  z: number,
  dem: DemGridData = getBundledLondonDem()
): number {
  const r = Math.hypot(x, z)
  const edgeFade = Math.max(0, 1 - Math.pow(r / (DIORAMA_RADIUS_M * 0.992), 8))

  const eastNm = x / NM_TO_DIORAMA_M
  const northNm = -z / NM_TO_DIORAMA_M
  const elevMeters = sampleDemMetersAtNm(eastNm, northNm, dem)

  const baseElevM = Math.max(0, dem.minM)
  const spanM = Math.max(280, dem.maxM - baseElevM)
  const peakHeightAt1x = 0.0021 * Math.pow(spanM / 280, 0.35)
  const norm = Math.max(0, (elevMeters - baseElevM) / spanM)

  return norm * peakHeightAt1x * edgeFade
}

/**
 * Real DEM terrain height (meters above disc top) for any loaded DemGridData.
 * reliefMultiplier: 0 (Flat), 4 (Default 4x tactical relief), 8 (8x dramatic topographic relief).
 */
export function getTerrainHeightAtXZ(
  x: number,
  z: number,
  reliefMultiplier = 4,
  dem: DemGridData = getBundledLondonDem()
): number {
  if (reliefMultiplier <= 0) {
    return TERRAIN_BASE_THICKNESS + TERRAIN_FLAT_OFFSET
  }
  return TERRAIN_BASE_THICKNESS + getTerrainReliefSlopeAtXZ(x, z, dem) * reliefMultiplier
}

/**
 * Maps aircraft altitude (feet MSL) to diorama local Y coordinate (meters above platform top).
 */
export function altitudeToDioramaY(
  altFt: number,
  onGround = false,
  x = 0,
  z = 0,
  reliefMultiplier = 4,
  dem: DemGridData = getBundledLondonDem(),
  fieldElevationFt = EGLL_ELEV_FT
): number {
  const groundY = getTerrainHeightAtXZ(x, z, reliefMultiplier, dem)
  const aglFt = altFt - fieldElevationFt
  if (onGround || aglFt <= 25) {
    return groundY + 0.0014
  }
  const clampedAlt = Math.max(0, Math.min(aglFt, 43000))
  const airOffset = Math.pow(clampedAlt / 42000, 0.74) * 0.148
  return groundY + 0.002 + airOffset
}
