import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type {
  AircraftCategory,
  AircraftRecord,
  TerrainReliefLevel,
  TrafficFilterMode,
} from '../types/flight'
import {
  DIORAMA_RADIUS_M,
  NM_TO_DIORAMA_M,
  altitudeToDioramaY,
  deadReckonPosition,
  getTerrainHeightAtXZ,
  latLonToDioramaXZ,
  matchesTrafficFilter,
} from '../utils/aviation'
import { createAircraftGeometryMap } from '../utils/aircraftGeometries'

export interface AircraftWorldTarget {
  record: AircraftRecord
  worldPos: THREE.Vector3
  tagWorldPos: THREE.Vector3
}

interface AircraftAirspaceProps {
  aircraft: AircraftRecord[]
  selectedHex: string | null
  trafficFilter: TrafficFilterMode
  reliefLevel: TerrainReliefLevel
  showTrailsAndDrops: boolean
  onSelectAircraft: (record: AircraftRecord) => void
  worldTargetsRef: MutableRefObject<Map<string, AircraftWorldTarget>>
}

const CATEGORIES: AircraftCategory[] = [
  'super_quad',
  'widebody_twin',
  'narrowbody_jet',
  'regional_jet',
  'turboprop',
  'standard_delta',
]

const MAX_AIRCRAFT = 160
const MAX_PER_CATEGORY = 128
const DASHES_PER_DROPLINE = 7
const VERTS_PER_DROPLINE = DASHES_PER_DROPLINE * 2 + 4
const MAX_TRAIL_INSTANCES = 3600
const PREDICT_VECTOR_DASHES = 10

// Three staggered vertical tag stem tiers so nearby queued ILS approach tags never collide
const STEM_TIER_HEIGHTS = [0.0122, 0.0205, 0.0288]

const COLOR_SELECTED = new THREE.Color('#fbbf24')
const COLOR_HOVERED = new THREE.Color('#ffffff')
const COLOR_SUPER = new THREE.Color('#38bdf8')
const COLOR_DEFAULT = new THREE.Color('#00f0ff')
const COLOR_TRAIL_HEAD = new THREE.Color('#00f0ff')
const COLOR_TRAIL_TAIL = new THREE.Color('#07364a')

export function AircraftAirspace({
  aircraft,
  selectedHex,
  trafficFilter,
  reliefLevel,
  showTrailsAndDrops,
  onSelectAircraft,
  worldTargetsRef,
}: AircraftAirspaceProps) {
  const [hoveredHex, setHoveredHex] = useState<string | null>(null)

  // Filter visible traffic (always keeping any selected aircraft visible)
  const visibleAircraft = useMemo(
    () => aircraft.filter((ac) => ac.hex === selectedHex || matchesTrafficFilter(ac, trafficFilter)),
    [aircraft, selectedHex, trafficFilter]
  )

  // Auto-stagger tag stem heights (tiers 0, 1, 2) when airborne neighbors are within 3.8 NM & 2,800 ft
  const stemTierByHex = useMemo(() => {
    const map = new Map<string, 0 | 1 | 2>()
    const placed: { x: number; z: number; altFt: number; tier: 0 | 1 | 2 }[] = []
    const horizThresh = 3.8 * NM_TO_DIORAMA_M

    // Sort east-to-west along approach axis for clean deterministic staircase staggering
    const airborne = visibleAircraft
      .filter((ac) => !ac.onGround)
      .map((ac) => {
        const [x, z] = latLonToDioramaXZ(ac.lat, ac.lon)
        return { ac, x, z }
      })
      .sort((a, b) => a.x - b.x)

    for (const item of airborne) {
      const usedTiers = new Set<number>()
      for (const p of placed) {
        if (
          Math.hypot(item.x - p.x, item.z - p.z) < horizThresh &&
          Math.abs(item.ac.altFt - p.altFt) < 2800
        ) {
          usedTiers.add(p.tier)
        }
      }
      const chosenTier: 0 | 1 | 2 = !usedTiers.has(0) ? 0 : !usedTiers.has(1) ? 1 : 2
      map.set(item.ac.hex, chosenTier)
      placed.push({ x: item.x, z: item.z, altFt: item.ac.altFt, tier: chosenTier })
    }
    return map
  }, [visibleAircraft])

  const geometries = useMemo(() => createAircraftGeometryMap(), [])
  const trailDotGeom = useMemo(() => new THREE.OctahedronGeometry(1, 0), [])

  const categoryMeshRefs = useRef<Record<AircraftCategory, THREE.InstancedMesh | null>>({
    super_quad: null,
    widebody_twin: null,
    narrowbody_jet: null,
    regional_jet: null,
    turboprop: null,
    standard_delta: null,
  })
  const trailInstancedRef = useRef<THREE.InstancedMesh>(null)
  const tagGroupRefs = useRef<Map<string, THREE.Group>>(new Map())
  const selectionRingRef = useRef<THREE.Mesh>(null)
  const predictEndpointRef = useRef<THREE.Mesh>(null)

  const dropLineGeometry = useMemo(() => {
    const geom = new THREE.BufferGeometry()
    const buf = new Float32Array(MAX_AIRCRAFT * VERTS_PER_DROPLINE * 3)
    const attr = new THREE.BufferAttribute(buf, 3)
    attr.setUsage(THREE.DynamicDrawUsage)
    geom.setAttribute('position', attr)
    geom.setDrawRange(0, 0)
    return geom
  }, [])

  // 60-second predicted forward trajectory dashed vector for the selected aircraft
  const predictVectorGeom = useMemo(() => {
    const geom = new THREE.BufferGeometry()
    const buf = new Float32Array(PREDICT_VECTOR_DASHES * 2 * 3)
    const attr = new THREE.BufferAttribute(buf, 3)
    attr.setUsage(THREE.DynamicDrawUsage)
    geom.setAttribute('position', attr)
    geom.setDrawRange(0, 0)
    return geom
  }, [])

  const dummyObj = useMemo(() => new THREE.Object3D(), [])
  const tmpColor = useMemo(() => new THREE.Color(), [])
  const tmpWorldPos = useMemo(() => new THREE.Vector3(), [])
  const tmpTagWorldPos = useMemo(() => new THREE.Vector3(), [])
  const tmpCamPos = useMemo(() => new THREE.Vector3(), [])

  // Update 30-second fading dotted trails
  useEffect(() => {
    const mesh = trailInstancedRef.current
    if (!mesh) return

    if (!showTrailsAndDrops) {
      mesh.count = 0
      return
    }

    const nowMono = performance.now()
    let instanceIdx = 0

    for (const ac of visibleAircraft) {
      const isSelected = ac.hex === selectedHex
      for (let i = 0; i < ac.trail.length; i++) {
        if (instanceIdx >= MAX_TRAIL_INSTANCES) break
        const pt = ac.trail[i]
        const ageSec = Math.max(0, (nowMono - pt.timestampMs) / 1000)
        if (ageSec > 30.5) continue

        const [x, z] = latLonToDioramaXZ(pt.lat, pt.lon)
        if (Math.hypot(x, z) > DIORAMA_RADIUS_M * 0.99) continue
        const y = altitudeToDioramaY(pt.altFt, pt.onGround, x, z, reliefLevel)

        const fade = Math.max(0, 1 - ageSec / 30)
        const dotScale = (isSelected ? 0.0011 : 0.00078) * (0.32 + 0.68 * fade)

        dummyObj.position.set(x, y, z)
        dummyObj.rotation.set(0, 0, 0)
        dummyObj.scale.setScalar(dotScale)
        dummyObj.updateMatrix()
        mesh.setMatrixAt(instanceIdx, dummyObj.matrix)

        if (isSelected) {
          tmpColor.copy(COLOR_SELECTED).multiplyScalar(0.35 + 0.65 * fade)
        } else {
          tmpColor.copy(COLOR_TRAIL_TAIL).lerp(COLOR_TRAIL_HEAD, fade * fade)
        }
        mesh.setColorAt(instanceIdx, tmpColor)
        instanceIdx++
      }
    }

    mesh.count = instanceIdx
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [dummyObj, reliefLevel, selectedHex, showTrailsAndDrops, tmpColor, visibleAircraft])

  useFrame((state) => {
    const nowMono = performance.now()
    state.camera.getWorldPosition(tmpCamPos)

    const counts: Record<AircraftCategory, number> = {
      super_quad: 0,
      widebody_twin: 0,
      narrowbody_jet: 0,
      regional_jet: 0,
      turboprop: 0,
      standard_delta: 0,
    }

    const dropAttr = dropLineGeometry.getAttribute('position') as THREE.BufferAttribute
    const dropArr = dropAttr.array as Float32Array
    let dropVertCursor = 0

    let selectedLocalPos: [number, number, number] | null = null
    let selectedRecordLive: { ac: AircraftRecord; lat: number; lon: number; altFt: number } | null = null

    const activeHexes = new Set<string>()

    for (let i = 0; i < visibleAircraft.length && i < MAX_AIRCRAFT; i++) {
      const ac = visibleAircraft[i]
      const dtSec = Math.min(4.0, (nowMono - ac.lastSeenMonoMs) / 1000)
      const dr = deadReckonPosition(
        ac.lat,
        ac.lon,
        ac.altFt,
        ac.onGround,
        ac.groundSpeedKts,
        ac.headingDeg,
        ac.verticalRateFpm,
        dtSec
      )

      const [x, z] = latLonToDioramaXZ(dr.lat, dr.lon)
      if (Math.hypot(x, z) > DIORAMA_RADIUS_M * 0.995) continue

      const groundY = getTerrainHeightAtXZ(x, z, reliefLevel)
      const y = altitudeToDioramaY(dr.altFt, ac.onGround, x, z, reliefLevel)

      activeHexes.add(ac.hex)
      const isSelected = ac.hex === selectedHex
      const isHovered = ac.hex === hoveredHex

      if (isSelected) {
        selectedLocalPos = [x, y, z]
        selectedRecordLive = { ac, lat: dr.lat, lon: dr.lon, altFt: dr.altFt }
      }

      // 1. Update Category InstancedMesh
      const catMesh = categoryMeshRefs.current[ac.category]
      const catIdx = counts[ac.category]
      if (catMesh && catIdx < MAX_PER_CATEGORY) {
        const yawRad = -(ac.headingDeg * Math.PI) / 180
        const pitchRad = THREE.MathUtils.clamp((ac.verticalRateFpm / 3000) * 0.22, -0.16, 0.22)

        dummyObj.position.set(x, y, z)
        dummyObj.rotation.set(pitchRad, yawRad, 0, 'YXZ')
        const baseScale = ac.onGround ? 0.52 : 1.0
        dummyObj.scale.setScalar(baseScale * (isSelected ? 1.3 : isHovered ? 1.18 : 1.0))
        dummyObj.updateMatrix()
        catMesh.setMatrixAt(catIdx, dummyObj.matrix)

        const col = isSelected
          ? COLOR_SELECTED
          : isHovered
            ? COLOR_HOVERED
            : ac.category === 'super_quad'
              ? COLOR_SUPER
              : COLOR_DEFAULT
        catMesh.setColorAt(catIdx, col)
        counts[ac.category] = catIdx + 1
      }

      // 2. Vertical Cyan Dashed Drop-Line descending to real DEM terrain height
      if (showTrailsAndDrops && !ac.onGround && y - groundY > 0.0025) {
        const span = y - groundY
        const step = span / DASHES_PER_DROPLINE
        for (let d = 0; d < DASHES_PER_DROPLINE; d++) {
          const yTop = y - d * step - step * 0.12
          const yBot = y - (d + 1) * step + step * 0.26
          const base = dropVertCursor * 3
          dropArr[base] = x
          dropArr[base + 1] = yTop
          dropArr[base + 2] = z
          dropArr[base + 3] = x
          dropArr[base + 4] = Math.max(groundY, yBot)
          dropArr[base + 5] = z
          dropVertCursor += 2
        }

        const tick = 0.0014
        const gy = groundY + 0.0003
        const b = dropVertCursor * 3
        dropArr[b] = x - tick; dropArr[b + 1] = gy; dropArr[b + 2] = z
        dropArr[b + 3] = x + tick; dropArr[b + 4] = gy; dropArr[b + 5] = z
        dropArr[b + 6] = x; dropArr[b + 7] = gy; dropArr[b + 8] = z - tick
        dropArr[b + 9] = x; dropArr[b + 10] = gy; dropArr[b + 11] = z + tick
        dropVertCursor += 4
      }

      // 3. Position & Billboard Spatial Tag Group
      const tagGroup = tagGroupRefs.current.get(ac.hex)
      if (tagGroup) {
        tagGroup.visible = true
        tagGroup.position.set(x, y, z)
        tagGroup.getWorldPosition(tmpWorldPos)
        tagGroup.lookAt(tmpCamPos.x, tmpCamPos.y, tmpCamPos.z)

        const tier = stemTierByHex.get(ac.hex) ?? 0
        tmpTagWorldPos.copy(tmpWorldPos)
        tmpTagWorldPos.y += STEM_TIER_HEIGHTS[tier]

        const existing = worldTargetsRef.current.get(ac.hex)
        if (existing) {
          existing.record = ac
          existing.worldPos.copy(tmpWorldPos)
          existing.tagWorldPos.copy(tmpTagWorldPos)
        } else {
          worldTargetsRef.current.set(ac.hex, {
            record: ac,
            worldPos: tmpWorldPos.clone(),
            tagWorldPos: tmpTagWorldPos.clone(),
          })
        }
      }
    }

    for (const [hex, grp] of tagGroupRefs.current.entries()) {
      if (!activeHexes.has(hex)) {
        grp.visible = false
        worldTargetsRef.current.delete(hex)
      }
    }

    for (const cat of CATEGORIES) {
      const m = categoryMeshRefs.current[cat]
      if (m) {
        m.count = counts[cat]
        m.instanceMatrix.needsUpdate = true
        if (m.instanceColor) m.instanceColor.needsUpdate = true
      }
    }

    dropLineGeometry.setDrawRange(0, showTrailsAndDrops ? dropVertCursor : 0)
    if (showTrailsAndDrops) {
      dropAttr.needsUpdate = true
    }

    // 4. Update 60-Second Predicted Forward Trajectory Vector + Selection Reticle
    const predAttr = predictVectorGeom.getAttribute('position') as THREE.BufferAttribute
    const predArr = predAttr.array as Float32Array
    if (selectedLocalPos && selectedRecordLive && selectedRecordLive.ac.groundSpeedKts > 15) {
      const { ac, lat, lon, altFt } = selectedRecordLive
      let predVerts = 0
      let endPos: [number, number, number] = selectedLocalPos
      const stepSec = 60 / PREDICT_VECTOR_DASHES

      for (let d = 0; d < PREDICT_VECTOR_DASHES; d++) {
        const t0 = d * stepSec + stepSec * 0.15
        const t1 = (d + 1) * stepSec - stepSec * 0.2
        const p0 = deadReckonPosition(
          lat, lon, altFt, ac.onGround, ac.groundSpeedKts, ac.headingDeg, ac.verticalRateFpm, t0
        )
        const p1 = deadReckonPosition(
          lat, lon, altFt, ac.onGround, ac.groundSpeedKts, ac.headingDeg, ac.verticalRateFpm, t1
        )
        const [x0, z0] = latLonToDioramaXZ(p0.lat, p0.lon)
        const [x1, z1] = latLonToDioramaXZ(p1.lat, p1.lon)
        if (Math.hypot(x1, z1) > DIORAMA_RADIUS_M * 0.99) break

        const y0 = altitudeToDioramaY(p0.altFt, ac.onGround, x0, z0, reliefLevel)
        const y1 = altitudeToDioramaY(p1.altFt, ac.onGround, x1, z1, reliefLevel)

        const base = predVerts * 3
        predArr[base] = x0; predArr[base + 1] = y0; predArr[base + 2] = z0
        predArr[base + 3] = x1; predArr[base + 4] = y1; predArr[base + 5] = z1
        predVerts += 2
        endPos = [x1, y1, z1]
      }

      predictVectorGeom.setDrawRange(0, predVerts)
      predAttr.needsUpdate = true

      if (predictEndpointRef.current) {
        predictEndpointRef.current.visible = predVerts > 0
        predictEndpointRef.current.position.set(endPos[0], endPos[1], endPos[2])
      }
    } else {
      predictVectorGeom.setDrawRange(0, 0)
      if (predictEndpointRef.current) predictEndpointRef.current.visible = false
    }

    if (selectionRingRef.current) {
      if (selectedLocalPos) {
        selectionRingRef.current.visible = true
        selectionRingRef.current.position.set(
          selectedLocalPos[0],
          selectedLocalPos[1],
          selectedLocalPos[2]
        )
        const pulse = 1 + 0.14 * Math.sin(nowMono * 0.006)
        selectionRingRef.current.scale.setScalar(pulse)
      } else {
        selectionRingRef.current.visible = false
      }
    }
  })

  return (
    <group>
      {/* 6 Category InstancedMeshes for 3D Aircraft Type Silhouettes */}
      {CATEGORIES.map((cat) => (
        <instancedMesh
          key={cat}
          ref={(el) => {
            categoryMeshRefs.current[cat] = el
          }}
          args={[geometries[cat], undefined, MAX_PER_CATEGORY]}
          frustumCulled={false}
        >
          <meshStandardMaterial
            color="#ffffff"
            emissive="#00a8cc"
            emissiveIntensity={0.45}
            roughness={0.25}
            metalness={0.35}
          />
        </instancedMesh>
      ))}

      {/* Instanced 30-Second Fading Dotted Flight Trails */}
      <instancedMesh
        ref={trailInstancedRef}
        args={[trailDotGeom, undefined, MAX_TRAIL_INSTANCES]}
        frustumCulled={false}
      >
        <meshBasicMaterial color="#ffffff" transparent opacity={0.82} depthWrite={false} />
      </instancedMesh>

      {/* Batched Luminous Cyan Vertical Dashed Drop-Lines */}
      <lineSegments geometry={dropLineGeometry} frustumCulled={false}>
        <lineBasicMaterial color="#00f0ff" transparent opacity={0.55} depthWrite={false} />
      </lineSegments>

      {/* 60-Second Predicted Forward Trajectory Vector (Selected Aircraft) */}
      <lineSegments geometry={predictVectorGeom} frustumCulled={false}>
        <lineBasicMaterial color="#fbbf24" transparent opacity={0.92} depthWrite={false} />
      </lineSegments>
      <mesh ref={predictEndpointRef} visible={false}>
        <octahedronGeometry args={[0.0016, 0]} />
        <meshBasicMaterial color="#fde047" />
      </mesh>

      {/* Pulsing Holographic Target Reticle around Selected Aircraft */}
      <mesh ref={selectionRingRef} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.0075, 0.0092, 32]} />
        <meshBasicMaterial
          color="#fbbf24"
          transparent
          opacity={0.9}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Auto-Staggered High-Resolution 128px-SDF Spatial Tags */}
      {visibleAircraft.map((ac) => {
        const isSelected = ac.hex === selectedHex
        const isHovered = ac.hex === hoveredHex
        const tagText = `${ac.callsign} • ${ac.icaoType} • ${ac.flightLevel}`
        const badgeWidth = Math.max(0.046, tagText.length * 0.00225 + 0.0065)
        const showLabelVisuals = !ac.onGround || isSelected || isHovered

        const tier = stemTierByHex.get(ac.hex) ?? 0
        const badgeCenterY = STEM_TIER_HEIGHTS[tier]
        const stemHeight = Math.max(0.0065, badgeCenterY - 0.0052)
        const stemCenterY = 0.0018 + stemHeight * 0.5

        return (
          <group
            key={ac.hex}
            ref={(el) => {
              if (el) {
                tagGroupRefs.current.set(ac.hex, el)
              } else {
                tagGroupRefs.current.delete(ac.hex)
              }
            }}
          >
            {showLabelVisuals && (
              <>
                <mesh position={[0, stemCenterY, 0]}>
                  <planeGeometry args={[0.00042, stemHeight]} />
                  <meshBasicMaterial
                    color={isSelected ? '#fbbf24' : '#00f0ff'}
                    transparent
                    opacity={0.75}
                    depthWrite={false}
                  />
                </mesh>

                <mesh position={[0, badgeCenterY, 0]}>
                  <planeGeometry args={[badgeWidth, 0.007]} />
                  <meshBasicMaterial
                    color={isSelected ? '#271a03' : isHovered ? '#0a293d' : '#030a13'}
                    transparent
                    opacity={isSelected ? 0.96 : 0.9}
                    depthWrite={false}
                  />
                </mesh>

                <mesh position={[0, badgeCenterY + 0.0034, 0.0001]}>
                  <planeGeometry args={[badgeWidth, 0.00055]} />
                  <meshBasicMaterial
                    color={isSelected ? '#fbbf24' : isHovered ? '#ffffff' : '#00f0ff'}
                    transparent
                    opacity={0.92}
                    depthWrite={false}
                  />
                </mesh>

                <Text
                  position={[0, badgeCenterY - 0.0001, 0.00035]}
                  sdfGlyphSize={128}
                  fontSize={0.00305}
                  letterSpacing={0.025}
                  outlineWidth={0.00022}
                  outlineColor="#01060d"
                  color={isSelected ? '#fef08a' : isHovered ? '#ffffff' : '#f0f9ff'}
                  anchorX="center"
                  anchorY="middle"
                >
                  {tagText}
                </Text>
              </>
            )}

            {/* Ergonomic Native Pointer / Ray / Poke Hitbox */}
            <mesh
              position={[0, showLabelVisuals ? badgeCenterY * 0.55 : 0.002, 0]}
              onClick={(e) => {
                e.stopPropagation()
                onSelectAircraft(ac)
              }}
              onPointerOver={(e) => {
                e.stopPropagation()
                setHoveredHex(ac.hex)
              }}
              onPointerOut={() => {
                setHoveredHex((prev) => (prev === ac.hex ? null : prev))
              }}
            >
              <boxGeometry
                args={
                  showLabelVisuals
                    ? [Math.max(0.04, badgeWidth + 0.005), badgeCenterY + 0.011, 0.018]
                    : [0.012, 0.008, 0.012]
                }
              />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          </group>
        )
      })}
    </group>
  )
}
