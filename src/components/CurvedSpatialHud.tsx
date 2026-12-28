import { useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type {
  CorridorRunwayMode,
  DataSourceStatus,
  DeckTiltPreset,
  SpatialViewMode,
  TerrainReliefLevel,
  TrafficFilterMode,
} from '../types/flight'

interface CurvedSpatialHudProps {
  viewMode: SpatialViewMode
  xrActive: boolean
  sourceStatus: DataSourceStatus
  forceSimulated: boolean
  aircraftCount: number
  visibleCount: number
  lastUpdatedLabel: string
  corridorMode: CorridorRunwayMode
  detectedRunwayDir: '27' | '09'
  trafficFilter: TrafficFilterMode
  reliefLevel: TerrainReliefLevel
  deckTiltDeg: DeckTiltPreset
  showTrailsAndDrops: boolean
  dioramaScale: number
  frontOffsetZ: number
  onSelectViewMode: (mode: SpatialViewMode) => void
  onExitXrToWindow: () => void
  onSummonInFrontOfCamera: (camPos: THREE.Vector3, camQuat: THREE.Quaternion) => void
  onCycleCorridorMode: () => void
  onCycleTrafficFilter: () => void
  onCycleReliefLevel: () => void
  onCycleDeckTilt: () => void
  onToggleTrailsAndDrops: () => void
  onToggleForceSimulated: () => void
  onScaleStep: (factor: number) => void
  onResetTransform: () => void
}

interface SpatialButtonProps {
  label: string
  position: [number, number, number]
  rotationY?: number
  width?: number
  height?: number
  active?: boolean
  accentColor?: string
  onTrigger: () => void
}

function SpatialHudButton({
  label,
  position,
  rotationY = 0,
  width = 0.052,
  height = 0.0165,
  active = false,
  accentColor = '#00f0ff',
  onTrigger,
}: SpatialButtonProps) {
  const [hovered, setHovered] = useState(false)

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh
        onClick={(e) => {
          e.stopPropagation()
          onTrigger()
        }}
        onPointerOver={(e) => {
          e.stopPropagation()
          setHovered(true)
        }}
        onPointerOut={() => setHovered(false)}
      >
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial
          color={active ? '#0b3b52' : hovered ? '#0f2b42' : '#040c15'}
          transparent
          opacity={active ? 0.95 : 0.86}
        />
      </mesh>

      <mesh position={[0, height * 0.5 - 0.0006, 0.0002]}>
        <planeGeometry args={[width, 0.0012]} />
        <meshBasicMaterial
          color={active ? accentColor : hovered ? '#7dd3fc' : '#155e75'}
          transparent
          opacity={active || hovered ? 0.98 : 0.6}
        />
      </mesh>
      <mesh position={[0, -height * 0.5 + 0.0006, 0.0002]}>
        <planeGeometry args={[width, 0.0008]} />
        <meshBasicMaterial
          color={active ? accentColor : '#155e75'}
          transparent
          opacity={active ? 0.88 : 0.45}
        />
      </mesh>

      <Text
        sdfGlyphSize={128}
        position={[0, 0, 0.0005]}
        fontSize={0.00345}
        letterSpacing={0.02}
        outlineWidth={0.00022}
        outlineColor="#01060d"
        color={active ? '#ffffff' : hovered ? '#f0f9ff' : '#bae6fd'}
        anchorX="center"
        anchorY="middle"
      >
        {label}
      </Text>
    </group>
  )
}

const FILTER_LABELS: Record<TrafficFilterMode, string> = {
  all: 'FLT: ALL',
  terminal: 'FLT: <FL150',
  ils: 'FLT: ILS APP',
  heavies: 'FLT: HEAVIES',
}

export function CurvedSpatialHud({
  viewMode,
  xrActive,
  sourceStatus,
  forceSimulated,
  aircraftCount,
  visibleCount,
  lastUpdatedLabel,
  corridorMode,
  detectedRunwayDir,
  trafficFilter,
  reliefLevel,
  deckTiltDeg,
  showTrailsAndDrops,
  dioramaScale,
  frontOffsetZ,
  onSelectViewMode,
  onExitXrToWindow,
  onSummonInFrontOfCamera,
  onCycleCorridorMode,
  onCycleTrafficFilter,
  onCycleReliefLevel,
  onCycleDeckTilt,
  onToggleTrailsAndDrops,
  onToggleForceSimulated,
  onScaleStep,
  onResetTransform,
}: CurvedSpatialHudProps) {
  const { camera } = useThree()
  const curveRadius = 0.36
  const arcAngle = 0.92
  const panelHeight = 0.074

  const { curvedGlassGeom, curvedRailsGeom } = useMemo(() => {
    const glass = new THREE.CylinderGeometry(
      curveRadius,
      curveRadius,
      panelHeight,
      40,
      1,
      true,
      -arcAngle * 0.5,
      arcAngle
    )

    const railPositions: number[] = []
    const segs = 40
    for (const ySign of [-1, 1]) {
      const y = ySign * (panelHeight * 0.5)
      for (let i = 0; i < segs; i++) {
        const a0 = -arcAngle * 0.5 + (i / segs) * arcAngle
        const a1 = -arcAngle * 0.5 + ((i + 1) / segs) * arcAngle
        railPositions.push(
          Math.sin(a0) * (curveRadius + 0.0004),
          y,
          Math.cos(a0) * (curveRadius + 0.0004),
          Math.sin(a1) * (curveRadius + 0.0004),
          y,
          Math.cos(a1) * (curveRadius + 0.0004)
        )
      }
    }
    const rails = new THREE.BufferGeometry()
    rails.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3))

    return { curvedGlassGeom: glass, curvedRailsGeom: rails }
  }, [])

  const arcPose = (angleRad: number, y: number, rOffset = 0.0018) => {
    const r = curveRadius + rOffset
    return {
      pos: [Math.sin(angleRad) * r, y, Math.cos(angleRad) * r] as [number, number, number],
      rotY: angleRad,
    }
  }

  const countBadge =
    visibleCount === aircraftCount ? `${aircraftCount} ACFT` : `${visibleCount}/${aircraftCount} ACFT`
  const statusText =
    sourceStatus === 'live'
      ? `LIVE ADSB.FI  |  ${countBadge}  |  RWY ${detectedRunwayDir}  |  ${lastUpdatedLabel}`
      : `SIMULATED EGLL  |  ${countBadge}  |  ${Math.round(dioramaScale * 40)}cm DECK`

  const ilsLabel =
    corridorMode === 'auto'
      ? `ILS: AUTO (${detectedRunwayDir})`
      : corridorMode === '27'
        ? 'ILS: 27L/27R'
        : corridorMode === '09'
          ? 'ILS: 09L/09R'
          : 'ILS: OFF'

  const reliefLabel =
    reliefLevel === 0 ? 'DEM: FLAT' : reliefLevel === 4 ? 'DEM: 4X' : 'DEM: 8X'

  // Row 1 (5 controls across curved arc)
  const r1ModeAr = arcPose(-0.31, 0.0035)
  const r1ModeVr = arcPose(-0.155, 0.0035)
  const r1Ils = arcPose(0.0, 0.0035)
  const r1Filter = arcPose(0.16, 0.0035)
  const r1Trails = arcPose(0.315, 0.0035)

  // Row 2 (6 ergonomic controls across curved arc)
  const r2Relief = arcPose(-0.32, -0.0195)
  const r2Tilt = arcPose(-0.19, -0.0195)
  const r2Feed = arcPose(-0.065, -0.0195)
  const r2ZoomOut = arcPose(0.05, -0.0195)
  const r2ZoomIn = arcPose(0.155, -0.0195)
  const r2SummonOrExit = arcPose(0.295, -0.0195)

  const handleSummon = () => {
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    camera.getWorldPosition(pos)
    camera.getWorldQuaternion(quat)
    onSummonInFrontOfCamera(pos, quat)
  }

  return (
    <group position={[0, -0.006, frontOffsetZ]} rotation={[-0.66, 0, 0]}>
      <group position={[0, 0, -curveRadius]}>
        <mesh geometry={curvedGlassGeom}>
          <meshPhysicalMaterial
            color="#050b13"
            transparent
            opacity={0.88}
            roughness={0.15}
            metalness={0.2}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>

        <lineSegments geometry={curvedRailsGeom}>
          <lineBasicMaterial color="#00f0ff" transparent opacity={0.62} />
        </lineSegments>

        <Text
          sdfGlyphSize={128}
          position={[0, 0.0245, curveRadius + 0.0018]}
          fontSize={0.004}
          letterSpacing={0.025}
          outlineWidth={0.00024}
          outlineColor="#01060d"
          color="#38bdf8"
          anchorX="center"
          anchorY="middle"
        >
          {`SPATIAL FLIGHT DECK • EGLL HEATHROW • ${statusText}`}
        </Text>

        {/* Primary Row: AR/VR, Auto-Runway ILS, Traffic Filter, Trails */}
        <SpatialHudButton
          label="PASSTHROUGH"
          position={r1ModeAr.pos}
          rotationY={r1ModeAr.rotY}
          width={0.052}
          active={viewMode === 'passthrough'}
          accentColor="#00f0ff"
          onTrigger={() => onSelectViewMode('passthrough')}
        />
        <SpatialHudButton
          label="FULL VR"
          position={r1ModeVr.pos}
          rotationY={r1ModeVr.rotY}
          width={0.046}
          active={viewMode === 'vr'}
          accentColor="#38bdf8"
          onTrigger={() => onSelectViewMode('vr')}
        />
        <SpatialHudButton
          label={ilsLabel}
          position={r1Ils.pos}
          rotationY={r1Ils.rotY}
          width={0.052}
          active={corridorMode !== 'off'}
          accentColor="#22c55e"
          onTrigger={onCycleCorridorMode}
        />
        <SpatialHudButton
          label={FILTER_LABELS[trafficFilter]}
          position={r1Filter.pos}
          rotationY={r1Filter.rotY}
          width={0.052}
          active={trafficFilter !== 'all'}
          accentColor="#fbbf24"
          onTrigger={onCycleTrafficFilter}
        />
        <SpatialHudButton
          label="TRAILS"
          position={r1Trails.pos}
          rotationY={r1Trails.rotY}
          width={0.046}
          active={showTrailsAndDrops}
          accentColor="#00f0ff"
          onTrigger={onToggleTrailsAndDrops}
        />

        {/* Secondary Row: DEM Relief, Deck Tilt, Feed, Scale -/+, Place/Exit */}
        <SpatialHudButton
          label={reliefLabel}
          position={r2Relief.pos}
          rotationY={r2Relief.rotY}
          width={0.044}
          height={0.0155}
          active={reliefLevel > 0}
          accentColor="#0ea5e9"
          onTrigger={onCycleReliefLevel}
        />
        <SpatialHudButton
          label={`TILT: ${deckTiltDeg}°`}
          position={r2Tilt.pos}
          rotationY={r2Tilt.rotY}
          width={0.042}
          height={0.0155}
          active={deckTiltDeg > 0}
          accentColor="#38bdf8"
          onTrigger={onCycleDeckTilt}
        />
        <SpatialHudButton
          label={forceSimulated ? 'SIM' : 'LIVE'}
          position={r2Feed.pos}
          rotationY={r2Feed.rotY}
          width={0.038}
          height={0.0155}
          active={!forceSimulated && sourceStatus === 'live'}
          accentColor="#22c55e"
          onTrigger={onToggleForceSimulated}
        />
        <SpatialHudButton
          label="SCALE -"
          position={r2ZoomOut.pos}
          rotationY={r2ZoomOut.rotY}
          width={0.036}
          height={0.0155}
          onTrigger={() => onScaleStep(0.86)}
        />
        <SpatialHudButton
          label="SCALE +"
          position={r2ZoomIn.pos}
          rotationY={r2ZoomIn.rotY}
          width={0.036}
          height={0.0155}
          onTrigger={() => onScaleStep(1.16)}
        />
        <SpatialHudButton
          label={xrActive ? 'EXIT -> WIN' : 'RESET DECK'}
          position={r2SummonOrExit.pos}
          rotationY={r2SummonOrExit.rotY}
          width={0.05}
          height={0.0155}
          active={xrActive}
          accentColor={xrActive ? '#fbbf24' : '#00f0ff'}
          onTrigger={xrActive ? onExitXrToWindow : () => {
            handleSummon()
            onResetTransform()
          }}
        />
      </group>
    </group>
  )
}
