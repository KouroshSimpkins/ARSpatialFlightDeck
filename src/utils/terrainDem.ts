import { DEM_GRID_SIZE, DEM_HALF_SPAN_NM, DEM_INT16_BASE64 } from '../data/londonDem'
import { DIORAMA_RADIUS_M, NM_TO_DIORAMA_M } from './aviation'

export const TERRAIN_BASE_THICKNESS = 0.001
export const TERRAIN_FLAT_OFFSET = 0.0004

let cachedDemMeters: Float32Array | null = null

function decodeDemMeters(): Float32Array {
  if (cachedDemMeters) return cachedDemMeters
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
  cachedDemMeters = out
  return out
}

export function sampleDemMetersAtNm(eastNm: number, northNm: number): number {
  const dem = decodeDemMeters()
  const u = ((eastNm + DEM_HALF_SPAN_NM) / (DEM_HALF_SPAN_NM * 2)) * (DEM_GRID_SIZE - 1)
  const v = ((northNm + DEM_HALF_SPAN_NM) / (DEM_HALF_SPAN_NM * 2)) * (DEM_GRID_SIZE - 1)

  const x0 = Math.max(0, Math.min(DEM_GRID_SIZE - 1, Math.floor(u)))
  const y0 = Math.max(0, Math.min(DEM_GRID_SIZE - 1, Math.floor(v)))
  const x1 = Math.min(DEM_GRID_SIZE - 1, x0 + 1)
  const y1 = Math.min(DEM_GRID_SIZE - 1, y0 + 1)

  const tx = Math.max(0, Math.min(1, u - x0))
  const ty = Math.max(0, Math.min(1, v - y0))

  const c00 = dem[y0 * DEM_GRID_SIZE + x0]
  const c10 = dem[y0 * DEM_GRID_SIZE + x1]
  const c01 = dem[y1 * DEM_GRID_SIZE + x0]
  const c11 = dem[y1 * DEM_GRID_SIZE + x1]

  const top = c00 + (c10 - c00) * tx
  const bot = c01 + (c11 - c01) * tx
  return top + (bot - top) * ty
}

export function getDemGridArray(): Float32Array {
  return decodeDemMeters()
}

/**
 * Per-unit-relief terrain elevation slope (meters per reliefMultiplier unit) at diorama (x, z).
 * Used for both CPU queries and zero-allocation GPU/in-place relief switching.
 */
export function getTerrainReliefSlopeAtXZ(x: number, z: number): number {
  const r = Math.hypot(x, z)
  const edgeFade = Math.max(0, 1 - Math.pow(r / (DIORAMA_RADIUS_M * 0.992), 8))

  const eastNm = x / NM_TO_DIORAMA_M
  const northNm = -z / NM_TO_DIORAMA_M
  const elevMeters = Math.max(0, sampleDemMetersAtNm(eastNm, northNm))

  // True horizontal scale is 1m = 0.008 / 1852 = 0.00000432m; multiply by reliefMultiplier * perceptual factor
  // At 4x preset -> 280m peak rises ~8.4mm; at 8x preset -> 280m peak rises ~16.8mm
  return (elevMeters / 280) * 0.0021 * edgeFade
}

/**
 * Real Greater London / Chilterns / North Downs DEM terrain height (meters above disc top).
 * reliefMultiplier: 0 (Flat), 4 (Default 4x tactical relief), 8 (8x dramatic topographic relief).
 */
export function getTerrainHeightAtXZ(x: number, z: number, reliefMultiplier = 4): number {
  if (reliefMultiplier <= 0) {
    return TERRAIN_BASE_THICKNESS + TERRAIN_FLAT_OFFSET
  }
  return TERRAIN_BASE_THICKNESS + getTerrainReliefSlopeAtXZ(x, z) * reliefMultiplier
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
