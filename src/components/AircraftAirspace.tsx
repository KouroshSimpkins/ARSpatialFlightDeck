import { memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type { AirportProfile, DemGridData, RunwayApproach } from '../types/airport'
import type {
  AircraftCategory,
  AircraftColorMode,
  AircraftRecord,
  TerrainReliefLevel,
  TrafficFilterMode,
} from '../types/flight'
import { resolveAirlineLivery } from '../data/liveries'
import {
  DIORAMA_RADIUS_M,
  NM_TO_DIORAMA_M,
  deadReckonPosition,
  isEmergencySquawk,
  latLonToDioramaXZ,
  matchesTrafficFilter,
} from '../utils/aviation'
import { matchApproachRunway } from '../utils/runwayMath'
import { altitudeToDioramaY, getTerrainHeightAtXZ } from '../utils/terrainDem'
import { getSharedAircraftGeometryMap } from '../utils/aircraftGeometries'
import { createLiveryMaterial, type PatchedLiveryMaterial } from '../utils/liveryMaterial'

export interface AircraftWorldTarget {
  record: AircraftRecord
  worldPos: THREE.Vector3
  tagWorldPos: THREE.Vector3
}

interface AircraftAirspaceProps {
  airport: AirportProfile
  approaches: RunwayApproach[]
  dem: DemGridData
  aircraft: AircraftRecord[]
  selectedHex: string | null
  trafficFilter: TrafficFilterMode
  reliefLevel: TerrainReliefLevel
  showTrailsAndDrops: boolean
  showGroundTraffic: boolean
  colorMode: AircraftColorMode
  onSelectAircraft: (record: AircraftRecord) => void
  worldTargetsRef: MutableRefObject<Map<string, AircraftWorldTarget>>
}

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

const MAX_AIRCRAFT = 160
const MAX_PER_CATEGORY = 128
const DASHES_PER_DROPLINE = 7
const VERTS_PER_DROPLINE = DASHES_PER_DROPLINE * 2 + 4
const MAX_TRAIL_INSTANCES = 3600
const PREDICT_VECTOR_DASHES = 10

// Three staggered vertical tag stem tiers so nearby queued ILS approach tags never collide
const STEM_TIER_HEIGHTS = [0.0122, 0.0205, 0.0288]

const COLOR_NONE = new THREE.Color(0, 0, 0)
const COLOR_SELECTED = new THREE.Color('#fbbf24')
const COLOR_HOVERED = new THREE.Color('#ffffff')
const COLOR_EMERGENCY = new THREE.Color('#ef4444')
const COLOR_SUPER = new THREE.Color('#38bdf8')
const COLOR_DEFAULT = new THREE.Color('#00f0ff')
const COLOR_CLIMB = new THREE.Color('#4ade80')
const COLOR_DESCEND = new THREE.Color('#f59e0b')
const COLOR_GROUND = new THREE.Color('#64748b')
const COLOR_TRAIL_HEAD = new THREE.Color('#00f0ff')
const COLOR_TRAIL_TAIL = new THREE.Color('#07364a')

// Shared unit geometries and materials for aircraft tags (avoids allocating ~600 geometries/materials)
const UNIT_PLANE_GEOM = new THREE.PlaneGeometry(1, 1)
const UNIT_BOX_GEOM = new THREE.BoxGeometry(1, 1, 1)

const TAG_MAT_HITBOX = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
const TAG_MAT_STEM_DEFAULT = new THREE.MeshBasicMaterial({ color: '#00f0ff', transparent: true, opacity: 0.75, depthWrite: false })
const TAG_MAT_STEM_SELECTED = new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.85, depthWrite: false })
const TAG_MAT_STEM_EMERGENCY = new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.95, depthWrite: false })
const TAG_MAT_BG_DEFAULT = new THREE.MeshBasicMaterial({ color: '#030a13', transparent: true, opacity: 0.9, depthWrite: false })
const TAG_MAT_BG_HOVERED = new THREE.MeshBasicMaterial({ color: '#0a293d', transparent: true, opacity: 0.94, depthWrite: false })
const TAG_MAT_BG_SELECTED = new THREE.MeshBasicMaterial({ color: '#271a03', transparent: true, opacity: 0.96, depthWrite: false })
const TAG_MAT_BG_EMERGENCY = new THREE.MeshBasicMaterial({ color: '#3b0909', transparent: true, opacity: 0.96, depthWrite: false })
const TAG_MAT_BAR_DEFAULT = new THREE.MeshBasicMaterial({ color: '#00f0ff', transparent: true, opacity: 0.92, depthWrite: false })
const TAG_MAT_BAR_HOVERED = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthWrite: false })
const TAG_MAT_BAR_SELECTED = new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.96, depthWrite: false })
const TAG_MAT_BAR_EMERGENCY = new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.98, depthWrite: false })

interface CategoryInstancedBundle {
  geometry: THREE.BufferGeometry
  patched: PatchedLiveryMaterial
  bodyAttr: THREE.InstancedBufferAttribute
  bellyAttr: THREE.InstancedBufferAttribute
  tailAttr: THREE.InstancedBufferAttribute
  accentAttr: THREE.InstancedBufferAttribute
}

interface AircraftTagProps {
  ac: AircraftRecord
  tier: 0 | 1 | 2
  isSelected: boolean
  isHovered: boolean
  registerGroupRef: (hex: string, el: THREE.Group | null) => void
  onSelect: (ac: AircraftRecord) => void
  onHoverChange: (hex: string | null) => void
}

const AircraftTag = memo(function AircraftTag({
  ac,
  tier,
  isSelected,
  isHovered,
  registerGroupRef,
  onSelect,
  onHoverChange,
}: AircraftTagProps) {
  const isEmergency = isEmergencySquawk(ac.squawk)
  const tagText = isEmergency
    ? `⚠ ${ac.callsign} • SQK ${ac.squawk} • ${ac.flightLevel}`
    : `${ac.callsign} • ${ac.icaoType} • ${ac.flightLevel}`
  const badgeWidth = Math.max(0.046, tagText.length * 0.00225 + 0.0065)
  const showLabelVisuals = !ac.onGround || isSelected || isHovered || isEmergency

  const badgeCenterY = STEM_TIER_HEIGHTS[tier]
  const stemHeight = Math.max(0.0065, badgeCenterY - 0.0052)
  const stemCenterY = 0.0018 + stemHeight * 0.5

  const stemMat = isEmergency
    ? TAG_MAT_STEM_EMERGENCY
    : isSelected
      ? TAG_MAT_STEM_SELECTED
      : TAG_MAT_STEM_DEFAULT
  const bgMat = isEmergency
    ? TAG_MAT_BG_EMERGENCY
    : isSelected
      ? TAG_MAT_BG_SELECTED
      : isHovered
        ? TAG_MAT_BG_HOVERED
        : TAG_MAT_BG_DEFAULT
  const barMat = isEmergency
    ? TAG_MAT_BAR_EMERGENCY
    : isSelected
      ? TAG_MAT_BAR_SELECTED
      : isHovered
        ? TAG_MAT_BAR_HOVERED
        : TAG_MAT_BAR_DEFAULT

  return (
    <group ref={(el) => registerGroupRef(ac.hex, el)}>
      {showLabelVisuals && (
        <>
          <mesh
            geometry={UNIT_PLANE_GEOM}
            material={stemMat}
            position={[0, stemCenterY, 0]}
            scale={[0.00042, stemHeight, 1]}
          />
          <mesh
            geometry={UNIT_PLANE_GEOM}
            material={bgMat}
            position={[0, badgeCenterY, 0]}
            scale={[badgeWidth, 0.007, 1]}
          />
          <mesh
            geometry={UNIT_PLANE_GEOM}
            material={barMat}
            position={[0, badgeCenterY + 0.0034, 0.0001]}
            scale={[badgeWidth, 0.00055, 1]}
          />
          <Text
            position={[0, badgeCenterY - 0.0001, 0.00035]}
            sdfGlyphSize={128}
            fontSize={0.00305}
            letterSpacing={0.025}
            outlineWidth={0.00022}
            outlineColor="#01060d"
            color={isEmergency ? '#fecaca' : isSelected ? '#fef08a' : isHovered ? '#ffffff' : '#f0f9ff'}
            anchorX="center"
            anchorY="middle"
          >
            {tagText}
          </Text>
        </>
      )}

      <mesh
        geometry={UNIT_BOX_GEOM}
        material={TAG_MAT_HITBOX}
        position={[0, showLabelVisuals ? badgeCenterY * 0.55 : 0.002, 0]}
        scale={
          showLabelVisuals
            ? [Math.max(0.04, badgeWidth + 0.005), badgeCenterY + 0.011, 0.018]
            : [0.012, 0.008, 0.012]
        }
        onClick={(e) => {
          e.stopPropagation()
          onSelect(ac)
        }}
        onPointerOver={(e) => {
          e.stopPropagation()
          onHoverChange(ac.hex)
        }}
        onPointerOut={() => {
          onHoverChange(null)
        }}
      />
    </group>
  )
})

export function AircraftAirspace({
  airport,
  approaches,
  dem,
  aircraft,
  selectedHex,
  trafficFilter,
  reliefLevel,
  showTrailsAndDrops,
  showGroundTraffic,
  colorMode,
  onSelectAircraft,
  worldTargetsRef,
}: AircraftAirspaceProps) {
  const [hoveredHex, setHoveredHex] = useState<string | null>(null)

  const isAlignedApproach = useCallback(
    (ac: AircraftRecord) => matchApproachRunway(ac, airport, approaches) !== null,
    [airport, approaches]
  )

  const visibleAircraft = useMemo(
    () =>
      aircraft.filter(
        (ac) =>
          ac.hex === selectedHex ||
          matchesTrafficFilter(ac, trafficFilter, airport, isAlignedApproach, showGroundTraffic)
      ),
    [aircraft, airport, isAlignedApproach, selectedHex, showGroundTraffic, trafficFilter]
  )

  const stemTierByHex = useMemo(() => {
    const map = new Map<string, 0 | 1 | 2>()
    const placed: { x: number; z: number; altFt: number; tier: 0 | 1 | 2 }[] = []
    const horizThresh = 3.8 * NM_TO_DIORAMA_M

    const airborne = visibleAircraft
      .filter((ac) => !ac.onGround)
      .map((ac) => {
        const [x, z] = latLonToDioramaXZ(ac.lat, ac.lon, airport)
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
  }, [airport, visibleAircraft])

  // Build shallow geometry wrappers sharing vertex attributes with singleton geometries,
  // plus per-instance livery color buffers & patched MeshStandardMaterial (strictly 6 draw calls!)
  const categoryBundles = useMemo(() => {
    const baseGeoms = getSharedAircraftGeometryMap()
    const out = {} as Record<AircraftCategory, CategoryInstancedBundle>

    for (const cat of CATEGORIES) {
      const base = baseGeoms[cat]
      const wrapper = new THREE.BufferGeometry()
      wrapper.setAttribute('position', base.getAttribute('position'))
      wrapper.setAttribute('normal', base.getAttribute('normal'))
      wrapper.setAttribute('aPartZone', base.getAttribute('aPartZone'))
      wrapper.setAttribute('aLocalPos', base.getAttribute('aLocalPos'))

      const bodyAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_CATEGORY * 3), 3)
      const bellyAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_CATEGORY * 3), 3)
      const tailAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_CATEGORY * 3), 3)
      const accentAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_CATEGORY * 3), 3)
      bodyAttr.setUsage(THREE.DynamicDrawUsage)
      bellyAttr.setUsage(THREE.DynamicDrawUsage)
      tailAttr.setUsage(THREE.DynamicDrawUsage)
      accentAttr.setUsage(THREE.DynamicDrawUsage)

      wrapper.setAttribute('aLiveryBody', bodyAttr)
      wrapper.setAttribute('aLiveryBelly', bellyAttr)
      wrapper.setAttribute('aLiveryTail', tailAttr)
      wrapper.setAttribute('aLiveryAccent', accentAttr)

      out[cat] = {
        geometry: wrapper,
        patched: createLiveryMaterial(true),
        bodyAttr,
        bellyAttr,
        tailAttr,
        accentAttr,
      }
    }
    return out
  }, [])

  // Sync uUseLivery uniform across all 6 category materials whenever colorMode changes
  useEffect(() => {
    const useLivery = colorMode === 'livery' ? 1.0 : 0.0
    for (const cat of CATEGORIES) {
      categoryBundles[cat].patched.uniforms.uUseLivery.value = useLivery
    }
  }, [categoryBundles, colorMode])

  const trailDotGeom = useMemo(() => new THREE.OctahedronGeometry(1, 0), [])

  const categoryMeshRefs = useRef<Record<AircraftCategory, THREE.InstancedMesh | null>>({
    super_quad: null,
    heavy_747: null,
    widebody_twin: null,
    narrowbody_jet: null,
    regional_jet: null,
    turboprop: null,
    helicopter: null,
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

  const predictVectorGeom = useMemo(() => {
    const geom = new THREE.BufferGeometry()
    const buf = new Float32Array(PREDICT_VECTOR_DASHES * 2 * 3)
    const attr = new THREE.BufferAttribute(buf, 3)
    attr.setUsage(THREE.DynamicDrawUsage)
    geom.setAttribute('position', attr)
    geom.setDrawRange(0, 0)
    return geom
  }, [])

  useEffect(() => {
    return () => {
      trailDotGeom.dispose()
      dropLineGeometry.dispose()
      predictVectorGeom.dispose()
      for (const cat of CATEGORIES) {
        categoryBundles[cat].geometry.dispose()
        categoryBundles[cat].patched.material.dispose()
      }
    }
  }, [categoryBundles, dropLineGeometry, predictVectorGeom, trailDotGeom])

  const dummyObj = useMemo(() => new THREE.Object3D(), [])
  const tmpColor = useMemo(() => new THREE.Color(), [])
  const tmpWorldPos = useMemo(() => new THREE.Vector3(), [])
  const tmpTagWorldPos = useMemo(() => new THREE.Vector3(), [])
  const tmpCamPos = useMemo(() => new THREE.Vector3(), [])

  const activeHexesRef = useRef<Set<string>>(new Set())
  const countsRef = useRef<Record<AircraftCategory, number>>({
    super_quad: 0,
    heavy_747: 0,
    widebody_twin: 0,
    narrowbody_jet: 0,
    regional_jet: 0,
    turboprop: 0,
    helicopter: 0,
    standard_delta: 0,
  })

  const registerGroupRef = useCallback((hex: string, el: THREE.Group | null) => {
    if (el) {
      tagGroupRefs.current.set(hex, el)
    } else {
      tagGroupRefs.current.delete(hex)
    }
  }, [])

  const handleHoverChange = useCallback((hex: string | null) => {
    setHoveredHex((prev) => (prev === hex ? prev : hex))
  }, [])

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
      const isEmergency = isEmergencySquawk(ac.squawk)
      for (let i = 0; i < ac.trail.length; i++) {
        if (instanceIdx >= MAX_TRAIL_INSTANCES) break
        const pt = ac.trail[i]
        const ageSec = Math.max(0, (nowMono - pt.timestampMs) / 1000)
        if (ageSec > 30.5) continue

        const [x, z] = latLonToDioramaXZ(pt.lat, pt.lon, airport)
        if (Math.hypot(x, z) > DIORAMA_RADIUS_M * 0.99) continue
        const y = altitudeToDioramaY(pt.altFt, pt.onGround, x, z, reliefLevel, dem, airport.elevationFt)

        const fade = Math.max(0, 1 - ageSec / 30)
        const dotScale = (isSelected || isEmergency ? 0.0011 : 0.00078) * (0.32 + 0.68 * fade)

        dummyObj.position.set(x, y, z)
        dummyObj.rotation.set(0, 0, 0)
        dummyObj.scale.setScalar(dotScale)
        dummyObj.updateMatrix()
        mesh.setMatrixAt(instanceIdx, dummyObj.matrix)

        if (isEmergency) {
          tmpColor.copy(COLOR_EMERGENCY).multiplyScalar(0.35 + 0.65 * fade)
        } else if (isSelected) {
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
  }, [airport, dem, dummyObj, reliefLevel, selectedHex, showTrailsAndDrops, tmpColor, visibleAircraft])

  useFrame((state) => {
    const nowMono = performance.now()
    state.camera.getWorldPosition(tmpCamPos)

    const counts = countsRef.current
    counts.super_quad = 0
    counts.heavy_747 = 0
    counts.widebody_twin = 0
    counts.narrowbody_jet = 0
    counts.regional_jet = 0
    counts.turboprop = 0
    counts.helicopter = 0
    counts.standard_delta = 0

    const dropAttr = dropLineGeometry.getAttribute('position') as THREE.BufferAttribute
    const dropArr = dropAttr.array as Float32Array
    let dropVertCursor = 0

    let selectedLocalPos: [number, number, number] | null = null
    let selectedRecordLive: { ac: AircraftRecord; lat: number; lon: number; altFt: number } | null = null

    const activeHexes = activeHexesRef.current
    activeHexes.clear()

    for (let i = 0; i < visibleAircraft.length && i < MAX_AIRCRAFT; i++) {
      const ac = visibleAircraft[i]
      const dtSec = Math.min(6.0, Math.max(0, (nowMono - ac.lastSeenMonoMs) / 1000))
      const dr = deadReckonPosition(
        ac.lat,
        ac.lon,
        ac.altFt,
        ac.onGround,
        ac.groundSpeedKts,
        ac.headingDeg,
        ac.verticalRateFpm,
        dtSec,
        airport
      )

      const [x, z] = latLonToDioramaXZ(dr.lat, dr.lon, airport)
      if (Math.hypot(x, z) > DIORAMA_RADIUS_M * 0.995) continue

      const groundY = getTerrainHeightAtXZ(x, z, reliefLevel, dem)
      const y = altitudeToDioramaY(dr.altFt, ac.onGround, x, z, reliefLevel, dem, airport.elevationFt)

      activeHexes.add(ac.hex)
      const isSelected = ac.hex === selectedHex
      const isHovered = ac.hex === hoveredHex
      const isEmergency = isEmergencySquawk(ac.squawk)

      if (isSelected) {
        selectedLocalPos = [x, y, z]
        selectedRecordLive = { ac, lat: dr.lat, lon: dr.lon, altFt: dr.altFt }
      }

      // 1. Update Category InstancedMesh + Per-Instance Airline Livery Buffers
      const catMesh = categoryMeshRefs.current[ac.category]
      const bundle = categoryBundles[ac.category]
      const catIdx = counts[ac.category]
      if (catMesh && catIdx < MAX_PER_CATEGORY) {
        const yawRad = -(ac.headingDeg * Math.PI) / 180
        const pitchRad = THREE.MathUtils.clamp((ac.verticalRateFpm / 3000) * 0.22, -0.16, 0.22)

        dummyObj.position.set(x, y, z)
        dummyObj.rotation.set(pitchRad, yawRad, 0, 'YXZ')
        const baseScale = ac.onGround ? 0.56 : 1.0
        dummyObj.scale.setScalar(baseScale * (isSelected ? 1.3 : isHovered ? 1.18 : 1.0))
        dummyObj.updateMatrix()
        catMesh.setMatrixAt(catIdx, dummyObj.matrix)

        if (colorMode === 'livery') {
          const livery = resolveAirlineLivery(ac.callsign)
          tmpColor.set(livery.body)
          bundle.bodyAttr.setXYZ(catIdx, tmpColor.r, tmpColor.g, tmpColor.b)
          tmpColor.set(livery.belly)
          bundle.bellyAttr.setXYZ(catIdx, tmpColor.r, tmpColor.g, tmpColor.b)
          tmpColor.set(livery.tail)
          bundle.tailAttr.setXYZ(catIdx, tmpColor.r, tmpColor.g, tmpColor.b)
          tmpColor.set(livery.accent)
          bundle.accentAttr.setXYZ(catIdx, tmpColor.r, tmpColor.g, tmpColor.b)

          const tint = isEmergency
            ? COLOR_EMERGENCY
            : isSelected
              ? COLOR_SELECTED
              : isHovered
                ? COLOR_HOVERED
                : COLOR_NONE
          catMesh.setColorAt(catIdx, tint)
        } else {
          let col: THREE.Color
          if (isEmergency) {
            col = COLOR_EMERGENCY
          } else if (isSelected) {
            col = COLOR_SELECTED
          } else if (isHovered) {
            col = COLOR_HOVERED
          } else if (colorMode === 'phase') {
            if (ac.onGround) {
              col = COLOR_GROUND
            } else if (ac.verticalRateFpm > 250) {
              col = COLOR_CLIMB
            } else if (ac.verticalRateFpm < -250) {
              col = COLOR_DESCEND
            } else {
              col = ac.category === 'super_quad' || ac.category === 'heavy_747' ? COLOR_SUPER : COLOR_DEFAULT
            }
          } else {
            col = ac.category === 'super_quad' || ac.category === 'heavy_747' ? COLOR_SUPER : COLOR_DEFAULT
          }
          catMesh.setColorAt(catIdx, col)
        }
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
      const bundle = categoryBundles[cat]
      if (m) {
        m.count = counts[cat]
        m.instanceMatrix.needsUpdate = true
        if (m.instanceColor) m.instanceColor.needsUpdate = true
        if (colorMode === 'livery' && counts[cat] > 0) {
          bundle.bodyAttr.needsUpdate = true
          bundle.bellyAttr.needsUpdate = true
          bundle.tailAttr.needsUpdate = true
          bundle.accentAttr.needsUpdate = true
        }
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
          lat, lon, altFt, ac.onGround, ac.groundSpeedKts, ac.headingDeg, ac.verticalRateFpm, t0, airport
        )
        const p1 = deadReckonPosition(
          lat, lon, altFt, ac.onGround, ac.groundSpeedKts, ac.headingDeg, ac.verticalRateFpm, t1, airport
        )
        const [x0, z0] = latLonToDioramaXZ(p0.lat, p0.lon, airport)
        const [x1, z1] = latLonToDioramaXZ(p1.lat, p1.lon, airport)
        if (Math.hypot(x1, z1) > DIORAMA_RADIUS_M * 0.99) break

        const y0 = altitudeToDioramaY(p0.altFt, ac.onGround, x0, z0, reliefLevel, dem, airport.elevationFt)
        const y1 = altitudeToDioramaY(p1.altFt, ac.onGround, x1, z1, reliefLevel, dem, airport.elevationFt)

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
      {/* 6 Category InstancedMeshes with Smooth Geometry & Multi-Zone Instanced Airline Liveries */}
      {CATEGORIES.map((cat) => (
        <instancedMesh
          key={cat}
          ref={(el) => {
            categoryMeshRefs.current[cat] = el
          }}
          args={[categoryBundles[cat].geometry, categoryBundles[cat].patched.material, MAX_PER_CATEGORY]}
          frustumCulled={false}
        />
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
      {visibleAircraft.map((ac) => (
        <AircraftTag
          key={ac.hex}
          ac={ac}
          tier={stemTierByHex.get(ac.hex) ?? 0}
          isSelected={ac.hex === selectedHex}
          isHovered={ac.hex === hoveredHex}
          registerGroupRef={registerGroupRef}
          onSelect={onSelectAircraft}
          onHoverChange={handleHoverChange}
        />
      ))}
    </group>
  )
}
