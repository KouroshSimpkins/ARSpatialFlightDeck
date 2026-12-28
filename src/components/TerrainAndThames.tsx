import { useMemo } from 'react'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type { TerrainReliefLevel } from '../types/flight'
import { DEM_GRID_SIZE, DEM_HALF_SPAN_NM } from '../data/londonDem'
import { OSM_RESERVOIRS } from '../data/londonOsmData'
import {
  DIORAMA_RADIUS_M,
  NM_TO_DIORAMA_M,
  getDemGridArray,
  getTerrainHeightAtXZ,
  latLonToDioramaXZ,
  sampleDemMetersAtNm,
} from '../utils/aviation'

// Real geographic waypoints tracing the River Thames across the 25 NM Heathrow radar disc
const THAMES_LAT_LON: [number, number][] = [
  [51.523, -0.712], // Maidenhead
  [51.486, -0.608], // Windsor / Eton
  [51.456, -0.548], // Wraysbury
  [51.432, -0.514], // Staines-upon-Thames
  [51.404, -0.495], // Laleham / Penton Hook
  [51.388, -0.448], // Chertsey / Shepperton
  [51.391, -0.391], // Walton / Sunbury
  [51.403, -0.341], // Hampton Court
  [51.412, -0.308], // Kingston upon Thames
  [51.434, -0.324], // Teddington
  [51.455, -0.306], // Richmond
  [51.474, -0.312], // Isleworth / Syon
  [51.487, -0.285], // Kew Gardens
  [51.473, -0.251], // Chiswick loop
  [51.489, -0.231], // Hammersmith
  [51.467, -0.214], // Putney / Fulham
  [51.466, -0.181], // Wandsworth / Chelsea Reach
  [51.483, -0.147], // Battersea
  [51.487, -0.125], // Vauxhall
  [51.501, -0.124], // Westminster
  [51.508, -0.104], // Blackfriars / South Bank
  [51.506, -0.075], // Tower Bridge / City
  [51.505, -0.042], // Wapping / Rotherhithe
  [51.488, -0.022], // Isle of Dogs / Canary Wharf South Loop
  [51.485, -0.006], // Greenwich Reach
  [51.504, 0.004],  // North Greenwich / O2 Peninsula
  [51.498, 0.032],  // Thames Barrier / Silvertown
  [51.497, 0.075],  // Woolwich
  [51.511, 0.118],  // Barking Reach
  [51.491, 0.178],  // Erith / Rainham
]

// Neighboring London TMA Airports within the 25 NM Heathrow disc
const SECONDARY_AIRPORTS = [
  { code: 'EGLC', name: 'LONDON CITY', lat: 51.5053, lon: 0.0553, headingDeg: 93, lenNm: 0.82 },
  { code: 'EGKK', name: 'GATWICK', lat: 51.1481, lon: -0.1903, headingDeg: 258, lenNm: 1.79 },
  { code: 'EGWU', name: 'NORTHOLT', lat: 51.553, lon: -0.4182, headingDeg: 251, lenNm: 0.91 },
  { code: 'EGLF', name: 'FARNBOROUGH', lat: 51.2758, lon: -0.7763, headingDeg: 242, lenNm: 1.32 },
  { code: 'EGKB', name: 'BIGGIN HILL', lat: 51.3308, lon: 0.0325, headingDeg: 208, lenNm: 0.98 },
]

// Heathrow's 4 Iconic Terminal Holding Stacks (VOR/DME fix + inbound course & turn side)
const HEATHROW_HOLD_STACKS = [
  { id: 'BNN', label: 'BNN • BOVINGDON', lat: 51.7261, lon: -0.5497, inboundDeg: 119 },
  { id: 'LAM', label: 'LAM • LAMBOURNE', lat: 51.6461, lon: 0.1517, inboundDeg: 264 },
  { id: 'BIG', label: 'BIG • BIGGIN', lat: 51.3309, lon: 0.0348, inboundDeg: 305 },
  { id: 'OCK', label: 'OCK • OCKHAM', lat: 51.305, lon: -0.4472, inboundDeg: 36 },
]

const CONTOUR_LEVELS_M = [50, 100, 150, 200, 250]

export function TerrainAndThames({ reliefLevel }: { reliefLevel: TerrainReliefLevel }) {
  // 1. High-resolution polar DEM relief mesh (60 rings x 128 angular segments = 7,681 vertices) with subtle hypsometric shading
  const terrainGeometry = useMemo(() => {
    const radialRings = 60
    const angularSegs = 128
    const maxR = DIORAMA_RADIUS_M * 0.986

    const positions: number[] = []
    const colors: number[] = []
    const indices: number[] = []

    const lowCol = new THREE.Color('#07121c')
    const midCol = new THREE.Color('#0c1e30')
    const highCol = new THREE.Color('#173954')
    const tmpCol = new THREE.Color()

    const pushVertex = (x: number, z: number) => {
      const y = getTerrainHeightAtXZ(x, z, reliefLevel)
      positions.push(x, y, z)

      const eastNm = x / NM_TO_DIORAMA_M
      const northNm = -z / NM_TO_DIORAMA_M
      const elevM = Math.max(0, sampleDemMetersAtNm(eastNm, northNm))
      const t = Math.min(1, elevM / 250)
      if (t < 0.45) {
        tmpCol.copy(lowCol).lerp(midCol, t / 0.45)
      } else {
        tmpCol.copy(midCol).lerp(highCol, (t - 0.45) / 0.55)
      }
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b)
    }

    pushVertex(0, 0)

    for (let ir = 1; ir <= radialRings; ir++) {
      const r = (ir / radialRings) * maxR
      for (let ia = 0; ia < angularSegs; ia++) {
        const theta = (ia / angularSegs) * Math.PI * 2
        pushVertex(Math.sin(theta) * r, -Math.cos(theta) * r)
      }
    }

    for (let ia = 0; ia < angularSegs; ia++) {
      const next = (ia + 1) % angularSegs
      indices.push(0, 1 + next, 1 + ia)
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
        indices.push(a, b, c)
        indices.push(b, d, c)
      }
    }

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geom.setIndex(indices)
    geom.computeVertexNormals()
    return geom
  }, [reliefLevel])

  // 2. Real Marching-Squares 50m Topographic Contour Lines extracted directly from the 160x160 DEM
  const contourLinesGeom = useMemo(() => {
    const dem = getDemGridArray()
    const positions: number[] = []
    const maxRadius = DIORAMA_RADIUS_M * 0.965

    const gridToXZ = (gx: number, gy: number): [number, number] => {
      const eastNm = -DEM_HALF_SPAN_NM + (gx / (DEM_GRID_SIZE - 1)) * (DEM_HALF_SPAN_NM * 2)
      const northNm = -DEM_HALF_SPAN_NM + (gy / (DEM_GRID_SIZE - 1)) * (DEM_HALF_SPAN_NM * 2)
      return [eastNm * NM_TO_DIORAMA_M, -northNm * NM_TO_DIORAMA_M]
    }

    const interp = (v0: number, v1: number, level: number) => {
      const denom = v1 - v0
      if (Math.abs(denom) < 1e-5) return 0.5
      return Math.max(0, Math.min(1, (level - v0) / denom))
    }

    for (const level of CONTOUR_LEVELS_M) {
      for (let iy = 0; iy < DEM_GRID_SIZE - 1; iy++) {
        for (let ix = 0; ix < DEM_GRID_SIZE - 1; ix++) {
          const v00 = dem[iy * DEM_GRID_SIZE + ix]
          const v10 = dem[iy * DEM_GRID_SIZE + ix + 1]
          const v11 = dem[(iy + 1) * DEM_GRID_SIZE + ix + 1]
          const v01 = dem[(iy + 1) * DEM_GRID_SIZE + ix]

          let mask = 0
          if (v00 >= level) mask |= 1
          if (v10 >= level) mask |= 2
          if (v11 >= level) mask |= 4
          if (v01 >= level) mask |= 8
          if (mask === 0 || mask === 15) continue

          // Edge crossing points in grid coordinates: 0=bottom, 1=right, 2=top, 3=left
          const e0: [number, number] = [ix + interp(v00, v10, level), iy]
          const e1: [number, number] = [ix + 1, iy + interp(v10, v11, level)]
          const e2: [number, number] = [ix + interp(v01, v11, level), iy + 1]
          const e3: [number, number] = [ix, iy + interp(v00, v01, level)]

          const addSeg = (pA: [number, number], pB: [number, number]) => {
            const [ax, az] = gridToXZ(pA[0], pA[1])
            const [bx, bz] = gridToXZ(pB[0], pB[1])
            if (Math.hypot(ax, az) > maxRadius || Math.hypot(bx, bz) > maxRadius) return
            const ay = getTerrainHeightAtXZ(ax, az, reliefLevel) + 0.00028
            const by = getTerrainHeightAtXZ(bx, bz, reliefLevel) + 0.00028
            positions.push(ax, ay, az, bx, by, bz)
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

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return geom
  }, [reliefLevel])

  // 3. Illuminated Blue-Cyan Thames River + 21 Real OSM West London Reservoirs (#0ea5e9)
  const { thamesRibbonGeom, thamesCenterLine, reservoirsMeshGeom, reservoirsOutlineGeom } = useMemo(() => {
    const rawPts = THAMES_LAT_LON.map(([lat, lon]) => {
      const [x, z] = latLonToDioramaXZ(lat, lon)
      return new THREE.Vector3(x, getTerrainHeightAtXZ(x, z, reliefLevel) + 0.00055, z)
    }).filter((pt) => Math.hypot(pt.x, pt.z) <= DIORAMA_RADIUS_M * 0.97)

    const curve = new THREE.CatmullRomCurve3(rawPts, false, 'centripetal', 0.5)
    const sampled = curve.getPoints(160)

    const ribbonVerts: number[] = []
    const ribbonIdx: number[] = []
    const lineVerts: number[] = []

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
      const y = getTerrainHeightAtXZ(p.x, p.z, reliefLevel) + 0.00055

      ribbonVerts.push(p.x - nx * halfWidth, y, p.z - nz * halfWidth)
      ribbonVerts.push(p.x + nx * halfWidth, y, p.z + nz * halfWidth)
      lineVerts.push(p.x, y + 0.00018, p.z)

      if (i < sampled.length - 1) {
        const base = i * 2
        ribbonIdx.push(base, base + 1, base + 2)
        ribbonIdx.push(base + 1, base + 3, base + 2)
      }
    }

    const rGeom = new THREE.BufferGeometry()
    rGeom.setAttribute('position', new THREE.Float32BufferAttribute(ribbonVerts, 3))
    rGeom.setIndex(ribbonIdx)
    rGeom.computeVertexNormals()

    const cGeom = new THREE.BufferGeometry()
    cGeom.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3))
    const lineObj = new THREE.Line(
      cGeom,
      new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.92 })
    )

    // Merge all 21 real OSM West London & Thames Valley reservoirs
    const resPositions: number[] = []
    const resOutlines: number[] = []

    for (const res of OSM_RESERVOIRS) {
      const vec2s = res.pts.map(
        ([eastNm, northNm]) => new THREE.Vector2(eastNm * NM_TO_DIORAMA_M, -northNm * NM_TO_DIORAMA_M)
      )
      if (vec2s.length < 3) continue
      const tris = THREE.ShapeUtils.triangulateShape(vec2s, [])
      for (const [i0, i1, i2] of tris) {
        const p0 = vec2s[i0]
        const p1 = vec2s[i1]
        const p2 = vec2s[i2]
        // Ensure upward face winding (+Y)
        resPositions.push(
          p0.x, getTerrainHeightAtXZ(p0.x, p0.y, reliefLevel) + 0.0005, p0.y,
          p2.x, getTerrainHeightAtXZ(p2.x, p2.y, reliefLevel) + 0.0005, p2.y,
          p1.x, getTerrainHeightAtXZ(p1.x, p1.y, reliefLevel) + 0.0005, p1.y
        )
      }
      for (let i = 0; i < vec2s.length; i++) {
        const a = vec2s[i]
        const b = vec2s[(i + 1) % vec2s.length]
        resOutlines.push(
          a.x, getTerrainHeightAtXZ(a.x, a.y, reliefLevel) + 0.0006, a.y,
          b.x, getTerrainHeightAtXZ(b.x, b.y, reliefLevel) + 0.0006, b.y
        )
      }
    }

    const resMGeom = new THREE.BufferGeometry()
    resMGeom.setAttribute('position', new THREE.Float32BufferAttribute(resPositions, 3))
    resMGeom.computeVertexNormals()

    const resOGeom = new THREE.BufferGeometry()
    resOGeom.setAttribute('position', new THREE.Float32BufferAttribute(resOutlines, 3))

    return {
      thamesRibbonGeom: rGeom,
      thamesCenterLine: lineObj,
      reservoirsMeshGeom: resMGeom,
      reservoirsOutlineGeom: resOGeom,
    }
  }, [reliefLevel])

  // 4. Heathrow's 4 Holding Stack Racetrack Fixes (BNN, LAM, BIG, OCK) batched into 1 LineSegments
  const holdRacetracksGeom = useMemo(() => {
    const positions: number[] = []
    const legLen = 2.6 * NM_TO_DIORAMA_M
    const turnR = 0.85 * NM_TO_DIORAMA_M

    for (const h of HEATHROW_HOLD_STACKS) {
      const [fx, fz] = latLonToDioramaXZ(h.lat, h.lon)
      if (Math.hypot(fx, fz) > DIORAMA_RADIUS_M * 0.96) continue
      const y = getTerrainHeightAtXZ(fx, fz, reliefLevel) + 0.0008

      // Inbound course unit vector (+X = East, -Z = North)
      const rad = (h.inboundDeg * Math.PI) / 180
      const ux = Math.sin(rad)
      const uz = -Math.cos(rad)
      // Right-hand holding turn perpendicular vector
      const rx = -uz
      const rz = ux

      // Inbound & outbound straight legs
      const p0x = fx, p0z = fz
      const p1x = fx - ux * legLen, p1z = fz - uz * legLen
      const q0x = p0x + rx * turnR * 2, q0z = p0z + rz * turnR * 2
      const q1x = p1x + rx * turnR * 2, q1z = p1z + rz * turnR * 2

      positions.push(p1x, y, p1z, p0x, y, p0z)
      positions.push(q0x, y, q0z, q1x, y, q1z)

      // Semicircular end turns (10 segments each)
      const segs = 10
      const cAx = fx + rx * turnR, cAz = fz + rz * turnR
      const cBx = p1x + rx * turnR, cBz = p1z + rz * turnR

      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI
        const a1 = ((s + 1) / segs) * Math.PI
        // Fix end turn
        const tA0x = cAx - rx * Math.cos(a0) * turnR + ux * Math.sin(a0) * turnR
        const tA0z = cAz - rz * Math.cos(a0) * turnR + uz * Math.sin(a0) * turnR
        const tA1x = cAx - rx * Math.cos(a1) * turnR + ux * Math.sin(a1) * turnR
        const tA1z = cAz - rz * Math.cos(a1) * turnR + uz * Math.sin(a1) * turnR
        positions.push(tA0x, y, tA0z, tA1x, y, tA1z)

        // Outbound end turn
        const tB0x = cBx + rx * Math.cos(a0) * turnR - ux * Math.sin(a0) * turnR
        const tB0z = cBz + rz * Math.cos(a0) * turnR - uz * Math.sin(a0) * turnR
        const tB1x = cBx + rx * Math.cos(a1) * turnR - ux * Math.sin(a1) * turnR
        const tB1z = cBz + rz * Math.cos(a1) * turnR - uz * Math.sin(a1) * turnR
        positions.push(tB0x, y, tB0z, tB1x, y, tB1z)
      }
    }

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return geom
  }, [reliefLevel])

  // EGLL Parallel Runways: 09L/27R & 09R/27L
  const rwyY = getTerrainHeightAtXZ(0, 0, reliefLevel) + 0.00075
  const rwy27RZ = -0.45 * NM_TO_DIORAMA_M
  const rwy27LZ = 0.31 * NM_TO_DIORAMA_M
  const rwy27RLen = 2.11 * NM_TO_DIORAMA_M
  const rwy27LLen = 1.98 * NM_TO_DIORAMA_M

  return (
    <group>
      {/* Real Greater London DEM Topographic Relief Mesh */}
      <mesh geometry={terrainGeometry}>
        <meshStandardMaterial
          vertexColors
          emissive="#040d16"
          roughness={0.78}
          metalness={0.14}
          flatShading
          transparent
          opacity={0.9}
        />
      </mesh>

      {/* 50m Marching-Squares Topographic Elevation Contour Lines */}
      <lineSegments geometry={contourLinesGeom}>
        <lineBasicMaterial color="#0ea5e9" transparent opacity={0.22} depthWrite={false} />
      </lineSegments>

      {/* 21 Real OSM West London & Thames Valley Reservoirs */}
      <mesh geometry={reservoirsMeshGeom}>
        <meshBasicMaterial
          color="#0284c7"
          transparent
          opacity={0.54}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments geometry={reservoirsOutlineGeom}>
        <lineBasicMaterial color="#38bdf8" transparent opacity={0.75} depthWrite={false} />
      </lineSegments>

      {/* Illuminated Blue-Cyan Thames River Contour (#0ea5e9) */}
      <mesh geometry={thamesRibbonGeom}>
        <meshBasicMaterial
          color="#0ea5e9"
          transparent
          opacity={0.68}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <primitive object={thamesCenterLine} />

      {/* Heathrow 4 Holding Stack Racetrack Fixes (BNN, LAM, BIG, OCK) */}
      <lineSegments geometry={holdRacetracksGeom}>
        <lineBasicMaterial color="#38bdf8" transparent opacity={0.34} depthWrite={false} />
      </lineSegments>
      {HEATHROW_HOLD_STACKS.map((h) => {
        const [fx, fz] = latLonToDioramaXZ(h.lat, h.lon)
        if (Math.hypot(fx, fz) > DIORAMA_RADIUS_M * 0.96) return null
        const y = getTerrainHeightAtXZ(fx, fz, reliefLevel) + 0.0011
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

      {/* Neighboring London TMA Airports (EGLC, EGKK, EGWU, EGLF, EGKB) */}
      {SECONDARY_AIRPORTS.map((apt) => {
        const [ax, az] = latLonToDioramaXZ(apt.lat, apt.lon)
        if (Math.hypot(ax, az) > DIORAMA_RADIUS_M * 0.96) return null
        const ay = getTerrainHeightAtXZ(ax, az, reliefLevel) + 0.0008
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

      {/* Heathrow Primary Runways 09L/27R & 09R/27L */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[-0.25 * NM_TO_DIORAMA_M, rwyY, rwy27RZ]}
      >
        <planeGeometry args={[rwy27RLen, 0.0015]} />
        <meshBasicMaterial color="#bae6fd" transparent opacity={0.92} />
      </mesh>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[-0.23 * NM_TO_DIORAMA_M, rwyY, rwy27LZ]}
      >
        <planeGeometry args={[rwy27LLen, 0.0015]} />
        <meshBasicMaterial color="#bae6fd" transparent opacity={0.92} />
      </mesh>

      {/* EGLL Center Airport Label */}
      <Text
        sdfGlyphSize={128}
        position={[-0.25 * NM_TO_DIORAMA_M, rwyY + 0.0008, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        fontSize={0.004}
        outlineWidth={0.00024}
        outlineColor="#020810"
        color="#f0f9ff"
        fillOpacity={0.95}
        anchorX="center"
        anchorY="middle"
      >
        EGLL • LHR
      </Text>
    </group>
  )
}
