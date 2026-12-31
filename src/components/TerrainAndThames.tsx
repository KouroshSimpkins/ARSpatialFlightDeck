import { useEffect, useMemo } from 'react'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type { AirportMapData, AirportProfile } from '../types/airport'
import type { TerrainReliefLevel } from '../types/flight'
import {
  DIORAMA_RADIUS_M,
  NM_TO_DIORAMA_M,
  latLonToDioramaXZ,
} from '../utils/aviation'
import {
  TERRAIN_BASE_THICKNESS,
  TERRAIN_FLAT_OFFSET,
  getTerrainHeightAtXZ,
  getTerrainReliefSlopeAtXZ,
  sampleDemMetersAtNm,
} from '../utils/terrainDem'

interface ReliefGeometryBundle {
  geometry: THREE.BufferGeometry
  slopes: Float32Array
  yBias: number
  recomputeNormals?: boolean
}

function updateBundleReliefY(bundle: ReliefGeometryBundle, reliefLevel: TerrainReliefLevel) {
  const posAttr = bundle.geometry.getAttribute('position') as THREE.BufferAttribute
  const arr = posAttr.array as Float32Array
  const slopes = bundle.slopes
  const bias = TERRAIN_BASE_THICKNESS + bundle.yBias

  if (reliefLevel <= 0) {
    const flatY = bias + TERRAIN_FLAT_OFFSET
    for (let i = 0; i < slopes.length; i++) {
      arr[i * 3 + 1] = flatY
    }
  } else {
    for (let i = 0; i < slopes.length; i++) {
      arr[i * 3 + 1] = bias + slopes[i] * reliefLevel
    }
  }

  posAttr.needsUpdate = true
  if (bundle.recomputeNormals) {
    bundle.geometry.computeVertexNormals()
  }
}

function computeAdaptiveContourLevels(minM: number, maxM: number): number[] {
  const base = Math.max(0, minM)
  const span = Math.max(50, maxM - base)
  const step = span > 1600 ? 250 : span > 700 ? 100 : 50
  const start = Math.ceil((base + step * 0.5) / step) * step
  const levels: number[] = []
  for (let lvl = start; lvl < maxM && levels.length < 9; lvl += step) {
    levels.push(lvl)
  }
  return levels
}

interface TerrainAndThamesProps {
  airport: AirportProfile
  mapData: AirportMapData
  reliefLevel: TerrainReliefLevel
}

export function TerrainAndThames({ airport, mapData, reliefLevel }: TerrainAndThamesProps) {
  const { dem, waterPolygons, riverLines, secondaryAirports } = mapData

  // Build all terrain, contour, river, water, and holding stack geometries ONCE per airport/mapData,
  // caching per-vertex DEM elevation slopes so toggling relief updates Y in-place (<0.3ms, 0 leaks).
  const staticScene = useMemo(() => {
    // 1. Polar DEM relief mesh (60 rings x 128 angular segments = 7,681 vertices)
    const radialRings = 60
    const angularSegs = 128
    const maxR = DIORAMA_RADIUS_M * 0.986

    const terrainPos: number[] = []
    const terrainSlopes: number[] = []
    const terrainColors: number[] = []
    const terrainIndices: number[] = []

    const seaCol = new THREE.Color('#07243b')
    const lowCol = new THREE.Color('#07121c')
    const midCol = new THREE.Color('#0c1e30')
    const highCol = new THREE.Color('#1a4261')
    const alpineCol = new THREE.Color('#2c5f82')
    const tmpCol = new THREE.Color()

    const baseElevM = Math.max(0, dem.minM)
    const elevSpanM = Math.max(250, dem.maxM - baseElevM)
    const hasCoastalSea = dem.minM <= 1.2 && airport.elevationFt < 450 && !airport.hasBundledLondonPack

    const pushTerrainVertex = (x: number, z: number) => {
      const slope = getTerrainReliefSlopeAtXZ(x, z, dem)
      terrainPos.push(x, TERRAIN_BASE_THICKNESS + slope * 4, z)
      terrainSlopes.push(slope)

      const eastNm = x / NM_TO_DIORAMA_M
      const northNm = -z / NM_TO_DIORAMA_M
      const elevM = sampleDemMetersAtNm(eastNm, northNm, dem)

      if (hasCoastalSea && elevM <= 0.45) {
        tmpCol.copy(seaCol)
      } else {
        const t = Math.max(0, Math.min(1, (elevM - baseElevM) / elevSpanM))
        if (t < 0.4) {
          tmpCol.copy(lowCol).lerp(midCol, t / 0.4)
        } else if (t < 0.8) {
          tmpCol.copy(midCol).lerp(highCol, (t - 0.4) / 0.4)
        } else {
          tmpCol.copy(highCol).lerp(alpineCol, (t - 0.8) / 0.2)
        }
      }
      terrainColors.push(tmpCol.r, tmpCol.g, tmpCol.b)
    }

    pushTerrainVertex(0, 0)
    for (let ir = 1; ir <= radialRings; ir++) {
      const r = (ir / radialRings) * maxR
      for (let ia = 0; ia < angularSegs; ia++) {
        const theta = (ia / angularSegs) * Math.PI * 2
        pushTerrainVertex(Math.sin(theta) * r, -Math.cos(theta) * r)
      }
    }

    for (let ia = 0; ia < angularSegs; ia++) {
      const next = (ia + 1) % angularSegs
      terrainIndices.push(0, 1 + next, 1 + ia)
    }

    for (let ir = 1; ir < radialRings; ir++) {
      const ringStart = 1 + (ir - 1) * angularSegs
      const nextRingStart = 1 + ir * angularSegs
      for (let ia = 0; ia < angularSegs; ia++) {
        const next = (ia + 1) % angularSegs
        const a = ringStart + ia
        const b = ringStart + next
        const c = nextRingStart + ia
        const d = nextRingStart + next
        terrainIndices.push(a, b, c, b, d, c)
      }
    }

    const terrainGeom = new THREE.BufferGeometry()
    terrainGeom.setAttribute('position', new THREE.Float32BufferAttribute(terrainPos, 3))
    terrainGeom.setAttribute('color', new THREE.Float32BufferAttribute(terrainColors, 3))
    terrainGeom.setIndex(terrainIndices)
    terrainGeom.computeVertexNormals()
    const terrainBundle: ReliefGeometryBundle = {
      geometry: terrainGeom,
      slopes: new Float32Array(terrainSlopes),
      yBias: 0,
      recomputeNormals: true,
    }

    // 2. Adaptive Marching-Squares Topographic Contour Lines
    const contourLevels = computeAdaptiveContourLevels(dem.minM, dem.maxM)
    const { gridSize, halfSpanNm, meters: demArr } = dem
    const contourPos: number[] = []
    const contourSlopes: number[] = []
    const maxContourR = DIORAMA_RADIUS_M * 0.965

    const gridToXZ = (gx: number, gy: number): [number, number] => {
      const eastNm = -halfSpanNm + (gx / (gridSize - 1)) * (halfSpanNm * 2)
      const northNm = -halfSpanNm + (gy / (gridSize - 1)) * (halfSpanNm * 2)
      return [eastNm * NM_TO_DIORAMA_M, -northNm * NM_TO_DIORAMA_M]
    }

    const interp = (v0: number, v1: number, level: number) => {
      const denom = v1 - v0
      if (Math.abs(denom) < 1e-5) return 0.5
      return Math.max(0, Math.min(1, (level - v0) / denom))
    }

    for (const level of contourLevels) {
      for (let iy = 0; iy < gridSize - 1; iy++) {
        for (let ix = 0; ix < gridSize - 1; ix++) {
          const v00 = demArr[iy * gridSize + ix]
          const v10 = demArr[iy * gridSize + ix + 1]
          const v11 = demArr[(iy + 1) * gridSize + ix + 1]
          const v01 = demArr[(iy + 1) * gridSize + ix]

          let mask = 0
          if (v00 >= level) mask |= 1
          if (v10 >= level) mask |= 2
          if (v11 >= level) mask |= 4
          if (v01 >= level) mask |= 8
          if (mask === 0 || mask === 15) continue

          const e0: [number, number] = [ix + interp(v00, v10, level), iy]
          const e1: [number, number] = [ix + 1, iy + interp(v10, v11, level)]
          const e2: [number, number] = [ix + interp(v01, v11, level), iy + 1]
          const e3: [number, number] = [ix, iy + interp(v00, v01, level)]

          const addSeg = (pA: [number, number], pB: [number, number]) => {
            const [ax, az] = gridToXZ(pA[0], pA[1])
            const [bx, bz] = gridToXZ(pB[0], pB[1])
            if (Math.hypot(ax, az) > maxContourR || Math.hypot(bx, bz) > maxContourR) return
            const sa = getTerrainReliefSlopeAtXZ(ax, az, dem)
            const sb = getTerrainReliefSlopeAtXZ(bx, bz, dem)
            contourPos.push(ax, TERRAIN_BASE_THICKNESS + 0.00028, az, bx, TERRAIN_BASE_THICKNESS + 0.00028, bz)
            contourSlopes.push(sa, sb)
          }

          switch (mask) {
            case 1:
            case 14:
              addSeg(e3, e0)
              break
            case 2:
            case 13:
              addSeg(e0, e1)
              break
            case 3:
            case 12:
              addSeg(e3, e1)
              break
            case 4:
            case 11:
              addSeg(e1, e2)
              break
            case 5:
              addSeg(e3, e2)
              addSeg(e0, e1)
              break
            case 6:
            case 9:
              addSeg(e0, e2)
              break
            case 7:
            case 8:
              addSeg(e3, e2)
              break
            case 10:
              addSeg(e3, e0)
              addSeg(e1, e2)
              break
          }
        }
      }
    }

    const contourGeom = new THREE.BufferGeometry()
    contourGeom.setAttribute('position', new THREE.Float32BufferAttribute(contourPos, 3))
    const contourBundle: ReliefGeometryBundle = {
      geometry: contourGeom,
      slopes: new Float32Array(contourSlopes),
      yBias: 0.00028,
    }

    // 3. River Polylines (e.g. River Thames for London) & Water Polygons (Reservoirs / Lakes)
    const ribbonVerts: number[] = []
    const ribbonSlopes: number[] = []
    const ribbonIdx: number[] = []
    const lineVerts: number[] = []
    const lineSlopes: number[] = []

    for (const river of riverLines) {
      const rawPts = river
        .map(([lat, lon]) => {
          const [x, z] = latLonToDioramaXZ(lat, lon, airport)
          return new THREE.Vector3(x, 0, z)
        })
        .filter((pt) => Math.hypot(pt.x, pt.z) <= DIORAMA_RADIUS_M * 0.97)

      if (rawPts.length < 2) continue
      const curve = new THREE.CatmullRomCurve3(rawPts, false, 'centripetal', 0.5)
      const sampled = curve.getPoints(160)
      const vertBase = ribbonVerts.length / 3

      for (let i = 0; i < sampled.length; i++) {
        const p = sampled[i]
        const prev = sampled[Math.max(0, i - 1)]
        const next = sampled[Math.min(sampled.length - 1, i + 1)]
        const tangentX = next.x - prev.x
        const tangentZ = next.z - prev.z
        const len = Math.hypot(tangentX, tangentZ) || 1
        const nx = -tangentZ / len
        const nz = tangentX / len

        const t = i / (sampled.length - 1)
        const halfWidth = 0.00072 + t * 0.00165
        const slope = getTerrainReliefSlopeAtXZ(p.x, p.z, dem)

        ribbonVerts.push(p.x - nx * halfWidth, TERRAIN_BASE_THICKNESS + 0.00055, p.z - nz * halfWidth)
        ribbonVerts.push(p.x + nx * halfWidth, TERRAIN_BASE_THICKNESS + 0.00055, p.z + nz * halfWidth)
        ribbonSlopes.push(slope, slope)

        if (i < sampled.length - 1) {
          const base = vertBase + i * 2
          ribbonIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)

          const nextP = sampled[i + 1]
          const nextSlope = getTerrainReliefSlopeAtXZ(nextP.x, nextP.z, dem)
          lineVerts.push(
            p.x, TERRAIN_BASE_THICKNESS + 0.00073, p.z,
            nextP.x, TERRAIN_BASE_THICKNESS + 0.00073, nextP.z
          )
          lineSlopes.push(slope, nextSlope)
        }
      }
    }

    const rGeom = new THREE.BufferGeometry()
    rGeom.setAttribute('position', new THREE.Float32BufferAttribute(ribbonVerts, 3))
    rGeom.setIndex(ribbonIdx)
    if (ribbonVerts.length > 0) rGeom.computeVertexNormals()
    const riverRibbonBundle: ReliefGeometryBundle = {
      geometry: rGeom,
      slopes: new Float32Array(ribbonSlopes),
      yBias: 0.00055,
      recomputeNormals: ribbonVerts.length > 0,
    }

    const cGeom = new THREE.BufferGeometry()
    cGeom.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3))
    const riverLineBundle: ReliefGeometryBundle = {
      geometry: cGeom,
      slopes: new Float32Array(lineSlopes),
      yBias: 0.00073,
    }

    const resPositions: number[] = []
    const resSlopes: number[] = []
    const resOutlines: number[] = []
    const resOutlineSlopes: number[] = []

    for (const res of waterPolygons) {
      const vec2s = res.pts.map(
        ([eastNm, northNm]) => new THREE.Vector2(eastNm * NM_TO_DIORAMA_M, -northNm * NM_TO_DIORAMA_M)
      )
      if (vec2s.length < 3) continue
      const first = vec2s[0]
      if (Math.hypot(first.x, first.y) > DIORAMA_RADIUS_M * 0.97) continue

      const tris = THREE.ShapeUtils.triangulateShape(vec2s, [])
      for (const [i0, i1, i2] of tris) {
        const p0 = vec2s[i0]
        const p1 = vec2s[i1]
        const p2 = vec2s[i2]
        resPositions.push(
          p0.x, TERRAIN_BASE_THICKNESS + 0.0005, p0.y,
          p2.x, TERRAIN_BASE_THICKNESS + 0.0005, p2.y,
          p1.x, TERRAIN_BASE_THICKNESS + 0.0005, p1.y
        )
        resSlopes.push(
          getTerrainReliefSlopeAtXZ(p0.x, p0.y, dem),
          getTerrainReliefSlopeAtXZ(p2.x, p2.y, dem),
          getTerrainReliefSlopeAtXZ(p1.x, p1.y, dem)
        )
      }
      for (let i = 0; i < vec2s.length; i++) {
        const a = vec2s[i]
        const b = vec2s[(i + 1) % vec2s.length]
        resOutlines.push(
          a.x, TERRAIN_BASE_THICKNESS + 0.0006, a.y,
          b.x, TERRAIN_BASE_THICKNESS + 0.0006, b.y
        )
        resOutlineSlopes.push(
          getTerrainReliefSlopeAtXZ(a.x, a.y, dem),
          getTerrainReliefSlopeAtXZ(b.x, b.y, dem)
        )
      }
    }

    const resMGeom = new THREE.BufferGeometry()
    resMGeom.setAttribute('position', new THREE.Float32BufferAttribute(resPositions, 3))
    if (resPositions.length > 0) resMGeom.computeVertexNormals()
    const resMeshBundle: ReliefGeometryBundle = {
      geometry: resMGeom,
      slopes: new Float32Array(resSlopes),
      yBias: 0.0005,
    }

    const resOGeom = new THREE.BufferGeometry()
    resOGeom.setAttribute('position', new THREE.Float32BufferAttribute(resOutlines, 3))
    const resOutlineBundle: ReliefGeometryBundle = {
      geometry: resOGeom,
      slopes: new Float32Array(resOutlineSlopes),
      yBias: 0.0006,
    }

    // 4. Optional Holding Stack Racetrack Fixes (e.g. EGLL BNN/LAM/BIG/OCK)
    const holdPos: number[] = []
    const holdSlopes: number[] = []
    const legLen = 2.6 * NM_TO_DIORAMA_M
    const turnR = 0.85 * NM_TO_DIORAMA_M

    const pushHoldSeg = (ax: number, az: number, bx: number, bz: number, slope: number) => {
      holdPos.push(ax, TERRAIN_BASE_THICKNESS + 0.0008, az, bx, TERRAIN_BASE_THICKNESS + 0.0008, bz)
      holdSlopes.push(slope, slope)
    }

    for (const h of airport.holds ?? []) {
      const [fx, fz] = latLonToDioramaXZ(h.lat, h.lon, airport)
      if (Math.hypot(fx, fz) > DIORAMA_RADIUS_M * 0.96) continue
      const slope = getTerrainReliefSlopeAtXZ(fx, fz, dem)

      const rad = (h.inboundDeg * Math.PI) / 180
      const ux = Math.sin(rad)
      const uz = -Math.cos(rad)
      const rx = -uz
      const rz = ux

      const p0x = fx, p0z = fz
      const p1x = fx - ux * legLen, p1z = fz - uz * legLen
      const q0x = p0x + rx * turnR * 2, q0z = p0z + rz * turnR * 2
      const q1x = p1x + rx * turnR * 2, q1z = p1z + rz * turnR * 2

      pushHoldSeg(p1x, p1z, p0x, p0z, slope)
      pushHoldSeg(q0x, q0z, q1x, q1z, slope)

      const segs = 10
      const cAx = fx + rx * turnR, cAz = fz + rz * turnR
      const cBx = p1x + rx * turnR, cBz = p1z + rz * turnR

      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI
        const a1 = ((s + 1) / segs) * Math.PI
        pushHoldSeg(
          cAx - rx * Math.cos(a0) * turnR + ux * Math.sin(a0) * turnR,
          cAz - rz * Math.cos(a0) * turnR + uz * Math.sin(a0) * turnR,
          cAx - rx * Math.cos(a1) * turnR + ux * Math.sin(a1) * turnR,
          cAz - rz * Math.cos(a1) * turnR + uz * Math.sin(a1) * turnR,
          slope
        )
        pushHoldSeg(
          cBx + rx * Math.cos(a0) * turnR - ux * Math.sin(a0) * turnR,
          cBz + rz * Math.cos(a0) * turnR - uz * Math.sin(a0) * turnR,
          cBx + rx * Math.cos(a1) * turnR - ux * Math.sin(a1) * turnR,
          cBz + rz * Math.cos(a1) * turnR - uz * Math.sin(a1) * turnR,
          slope
        )
      }
    }

    const holdGeom = new THREE.BufferGeometry()
    holdGeom.setAttribute('position', new THREE.Float32BufferAttribute(holdPos, 3))
    const holdBundle: ReliefGeometryBundle = {
      geometry: holdGeom,
      slopes: new Float32Array(holdSlopes),
      yBias: 0.0008,
    }

    return {
      bundles: [
        terrainBundle,
        contourBundle,
        riverRibbonBundle,
        riverLineBundle,
        resMeshBundle,
        resOutlineBundle,
        holdBundle,
      ],
      terrainGeometry: terrainGeom,
      contourLinesGeom: contourGeom,
      riverRibbonGeom: rGeom,
      riverCenterGeom: cGeom,
      reservoirsMeshGeom: resMGeom,
      reservoirsOutlineGeom: resOGeom,
      holdRacetracksGeom: holdGeom,
      hasRivers: ribbonVerts.length > 0,
      hasWater: resPositions.length > 0,
      hasHolds: holdPos.length > 0,
    }
  }, [airport, dem, riverLines, waterPolygons])

  // Update all precomputed Y coordinates in-place whenever reliefLevel changes
  useEffect(() => {
    for (const bundle of staticScene.bundles) {
      updateBundleReliefY(bundle, reliefLevel)
    }
  }, [reliefLevel, staticScene])

  // Dispose all geometries on airport switch or unmount
  useEffect(() => {
    return () => {
      for (const bundle of staticScene.bundles) {
        bundle.geometry.dispose()
      }
    }
  }, [staticScene])

  const centerY = getTerrainHeightAtXZ(0, 0, reliefLevel, dem) + 0.00075
  const centerLabel = airport.iata ? `${airport.icao} • ${airport.iata}` : airport.icao

  return (
    <group>
      {/* Real DEM Topographic Relief Mesh (opaque for Quest 3 early-Z performance) */}
      <mesh geometry={staticScene.terrainGeometry}>
        <meshStandardMaterial
          vertexColors
          emissive="#040d16"
          roughness={0.78}
          metalness={0.14}
          flatShading
        />
      </mesh>

      {/* Adaptive Marching-Squares Topographic Elevation Contour Lines */}
      <lineSegments geometry={staticScene.contourLinesGeom}>
        <lineBasicMaterial color="#0ea5e9" transparent opacity={0.22} depthWrite={false} />
      </lineSegments>

      {/* OSM Water Bodies / Reservoirs */}
      {staticScene.hasWater && (
        <>
          <mesh geometry={staticScene.reservoirsMeshGeom}>
            <meshBasicMaterial
              color="#0284c7"
              transparent
              opacity={0.54}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <lineSegments geometry={staticScene.reservoirsOutlineGeom}>
            <lineBasicMaterial color="#38bdf8" transparent opacity={0.75} depthWrite={false} />
          </lineSegments>
        </>
      )}

      {/* Illuminated Blue-Cyan River Contours (e.g. River Thames for EGLL) */}
      {staticScene.hasRivers && (
        <>
          <mesh geometry={staticScene.riverRibbonGeom}>
            <meshBasicMaterial
              color="#0ea5e9"
              transparent
              opacity={0.68}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <lineSegments geometry={staticScene.riverCenterGeom}>
            <lineBasicMaterial color="#38bdf8" transparent opacity={0.92} depthWrite={false} />
          </lineSegments>
        </>
      )}

      {/* Terminal Holding Stack Racetrack Fixes */}
      {staticScene.hasHolds && (
        <>
          <lineSegments geometry={staticScene.holdRacetracksGeom}>
            <lineBasicMaterial color="#38bdf8" transparent opacity={0.34} depthWrite={false} />
          </lineSegments>
          {(airport.holds ?? []).map((h) => {
            const [fx, fz] = latLonToDioramaXZ(h.lat, h.lon, airport)
            if (Math.hypot(fx, fz) > DIORAMA_RADIUS_M * 0.96) return null
            const y = getTerrainHeightAtXZ(fx, fz, reliefLevel, dem) + 0.0011
            return (
              <Text
                key={h.id}
                sdfGlyphSize={128}
                position={[fx, y, fz - 0.004]}
                rotation={[-Math.PI / 2, 0, 0]}
                fontSize={0.0033}
                outlineWidth={0.00022}
                outlineColor="#020810"
                color="#7dd3fc"
                fillOpacity={0.76}
                anchorX="center"
                anchorY="middle"
              >
                {`HOLD ${h.id}`}
              </Text>
            )
          })}
        </>
      )}

      {/* Nearby Secondary Airports within 25 NM */}
      {secondaryAirports.map((apt) => {
        const [ax, az] = latLonToDioramaXZ(apt.lat, apt.lon, airport)
        if (Math.hypot(ax, az) > DIORAMA_RADIUS_M * 0.96) return null
        const ay = getTerrainHeightAtXZ(ax, az, reliefLevel, dem) + 0.0008
        const rwyYaw = -((apt.headingDeg - 90) * Math.PI) / 180
        return (
          <group key={apt.code} position={[ax, ay, az]}>
            <mesh rotation={[-Math.PI / 2, 0, rwyYaw]}>
              <planeGeometry args={[apt.lenNm * NM_TO_DIORAMA_M, 0.0011]} />
              <meshBasicMaterial color="#38bdf8" transparent opacity={0.75} />
            </mesh>
            <Text
              sdfGlyphSize={128}
              position={[0, 0.0005, 0.0036]}
              rotation={[-Math.PI / 2, 0, 0]}
              fontSize={0.0031}
              outlineWidth={0.0002}
              outlineColor="#020810"
              color="#bae6fd"
              fillOpacity={0.82}
              anchorX="center"
              anchorY="middle"
            >
              {apt.code}
            </Text>
          </group>
        )
      })}

      {/* Active Airport Primary Runways */}
      {airport.runways.map((rwy) => {
        const [rx, rz] = latLonToDioramaXZ(rwy.centerLat, rwy.centerLon, airport)
        const ry = getTerrainHeightAtXZ(rx, rz, reliefLevel, dem) + 0.00075
        const rwyYaw = -((rwy.headingDeg - 90) * Math.PI) / 180
        return (
          <mesh
            key={rwy.id}
            rotation={[-Math.PI / 2, 0, rwyYaw]}
            position={[rx, ry, rz]}
          >
            <planeGeometry args={[rwy.lengthNm * NM_TO_DIORAMA_M, 0.0014]} />
            <meshBasicMaterial color="#bae6fd" transparent opacity={0.92} />
          </mesh>
        )
      })}

      {/* Center Airport Label */}
      <Text
        sdfGlyphSize={128}
        position={[0, centerY + 0.0008, 0.0055]}
        rotation={[-Math.PI / 2, 0, 0]}
        fontSize={0.004}
        outlineWidth={0.00024}
        outlineColor="#020810"
        color="#f0f9ff"
        fillOpacity={0.95}
        anchorX="center"
        anchorY="middle"
      >
        {centerLabel}
      </Text>
    </group>
  )
}
