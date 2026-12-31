import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type { AirportProfile, RunwayApproach } from '../types/airport'
import type { InspectionState } from '../types/flight'
import { resolveAirlineLivery } from '../data/liveries'
import { getAirlineLogoTexture } from '../utils/airlineBadge'
import { compassDirection, isEmergencySquawk, latLonToNm } from '../utils/aviation'
import { matchApproachRunway } from '../utils/runwayMath'
import type { AircraftWorldTarget } from './AircraftAirspace'

interface TelemetryCardProps {
  airport: AirportProfile
  approaches: RunwayApproach[]
  inspection: InspectionState | null
  isTargetInRange: boolean
  worldTargetsRef: MutableRefObject<Map<string, AircraftWorldTarget>>
  onToggleFreeze: () => void
  onClose: () => void
}

/**
 * Floating 3D Holographic Inspection & Telemetry Card (128px SDF <Text>).
 * Defaults to LIVE TRACKING with 1-tap FREEZE, signal-loss awareness, ILS ETA,
 * and automatic camera-right anchoring so it stays readable when walking around the diorama in AR.
 */
export function TelemetryCard({
  airport,
  approaches,
  inspection,
  isTargetInRange,
  worldTargetsRef,
  onToggleFreeze,
  onClose,
}: TelemetryCardProps) {
  const cardGroupRef = useRef<THREE.Group>(null)
  const [closeHovered, setCloseHovered] = useState(false)
  const [freezeHovered, setFreezeHovered] = useState(false)

  const logoTexture = useMemo(() => {
    if (!inspection) return null
    const cs = inspection.snapshot.callsign
    return getAirlineLogoTexture(cs, resolveAirlineLivery(cs))
  }, [inspection])

  const { leaderLineGeom, leaderLineMat, leaderLineObj } = useMemo(() => {
    const geom = new THREE.BufferGeometry()
    const arr = new Float32Array(6)
    const attr = new THREE.BufferAttribute(arr, 3)
    attr.setUsage(THREE.DynamicDrawUsage)
    geom.setAttribute('position', attr)
    const mat = new THREE.LineBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.62,
    })
    return { leaderLineGeom: geom, leaderLineMat: mat, leaderLineObj: new THREE.Line(geom, mat) }
  }, [])

  useEffect(() => {
    return () => {
      leaderLineGeom.dispose()
      leaderLineMat.dispose()
    }
  }, [leaderLineGeom, leaderLineMat])

  const tmpLocalTarget = useMemo(() => new THREE.Vector3(), [])
  const tmpCamPos = useMemo(() => new THREE.Vector3(), [])
  const tmpCamLocal = useMemo(() => new THREE.Vector3(), [])
  const tmpRight = useMemo(() => new THREE.Vector3(), [])
  const tmpDesiredPos = useMemo(() => new THREE.Vector3(), [])

  useFrame((state, delta) => {
    if (!inspection || !cardGroupRef.current) return
    const dt = Math.min(delta, 0.05)

    state.camera.getWorldPosition(tmpCamPos)

    // Dynamically keep the telemetry card gently positioned to the user's right side of the diorama
    const parent = cardGroupRef.current.parent
    if (parent) {
      tmpCamLocal.copy(tmpCamPos)
      parent.worldToLocal(tmpCamLocal)

      const horizLen = Math.hypot(tmpCamLocal.x, tmpCamLocal.z)
      if (horizLen > 0.05) {
        const toCamX = tmpCamLocal.x / horizLen
        const toCamZ = tmpCamLocal.z / horizLen
        // User's right vector looking toward diorama center: cross((0,1,0), toCam)
        tmpRight.set(toCamZ, 0, -toCamX).normalize()
        tmpDesiredPos.set(
          tmpRight.x * 0.12 - toCamX * 0.035,
          0.122,
          tmpRight.z * 0.12 - toCamZ * 0.035
        )
        cardGroupRef.current.position.lerp(tmpDesiredPos, 1 - Math.exp(-dt * 5.5))
      }
    }

    cardGroupRef.current.lookAt(tmpCamPos.x, tmpCamPos.y, tmpCamPos.z)

    const liveTarget = worldTargetsRef.current.get(inspection.hex)
    const attr = leaderLineGeom.getAttribute('position') as THREE.BufferAttribute
    const arr = attr.array as Float32Array
    if (liveTarget && parent) {
      tmpLocalTarget.copy(liveTarget.worldPos)
      parent.worldToLocal(tmpLocalTarget)

      arr[0] = cardGroupRef.current.position.x
      arr[1] = cardGroupRef.current.position.y - 0.042
      arr[2] = cardGroupRef.current.position.z
      arr[3] = tmpLocalTarget.x
      arr[4] = tmpLocalTarget.y
      arr[5] = tmpLocalTarget.z
      leaderLineGeom.setDrawRange(0, 2)
      attr.needsUpdate = true
    } else {
      leaderLineGeom.setDrawRange(0, 0)
    }
  })

  if (!inspection) return null

  const s = inspection.snapshot
  const cardW = 0.172
  const cardH = 0.116

  const signalLost = !inspection.isFrozen && !isTargetInRange
  const isEmergency = isEmergencySquawk(s.squawk)
  const { distNm, bearingDeg } = latLonToNm(s.lat, s.lon, airport)
  const etaMin = matchApproachRunway(s, airport, approaches)?.etaMin ?? null
  const rangeFromAirport = `${distNm.toFixed(1)} NM @ ${String(Math.round(bearingDeg)).padStart(3, '0')}° ${compassDirection(bearingDeg)} of ${airport.icao}`

  const vertState =
    s.onGround
      ? { indicator: 'ON GROUND', color: '#94a3b8' }
      : s.verticalRateFpm > 180
        ? { indicator: `CLIMBING +${s.verticalRateFpm.toLocaleString()} fpm`, color: '#4ade80' }
        : s.verticalRateFpm < -180
          ? { indicator: `DESCENDING ${s.verticalRateFpm.toLocaleString()} fpm`, color: '#fbbf24' }
          : { indicator: `LEVEL ${s.verticalRateFpm} fpm`, color: '#38bdf8' }

  const altText = s.onGround
    ? 'SURFACE (GND)'
    : `${s.altFt.toLocaleString()} ft  (${s.flightLevel})`

  const routeText = etaMin !== null
    ? `${s.origin || 'N/A'}  ->  ${s.destination || 'N/A'}  (ETA ~${etaMin.toFixed(1)}m)`
    : `${s.origin || 'N/A'}  ->  ${s.destination || 'N/A'}`

  const statusColor = isEmergency
    ? '#ef4444'
    : signalLost
      ? '#f97316'
      : inspection.isFrozen
        ? '#fbbf24'
        : '#4ade80'

  const statusLabel = isEmergency
    ? `⚠ EMERGENCY SQK ${s.squawk} • ${inspection.timestampLabel}`
    : signalLost
      ? `SIGNAL LOST (OUT OF 25 NM) • LAST ${inspection.timestampLabel}`
      : inspection.isFrozen
        ? `[FROZEN @ ${inspection.timestampLabel}]`
        : `• LIVE TRACK (+60s VEC) • ${inspection.timestampLabel}`

  return (
    <group>
      <primitive object={leaderLineObj} />

      <group ref={cardGroupRef} position={[0.112, 0.122, -0.04]} scale={0.86} renderOrder={15}>
        {/* Obsidian Glass Backing Plate */}
        <mesh
          onClick={(e) => {
            e.stopPropagation()
          }}
        >
          <planeGeometry args={[cardW, cardH]} />
          <meshPhysicalMaterial
            color="#050b13"
            transparent
            opacity={0.95}
            roughness={0.18}
            metalness={0.25}
            depthWrite={true}
          />
        </mesh>

        {/* Top/Bottom Holographic Bezel */}
        <mesh position={[0, cardH * 0.5 - 0.001, 0.0003]}>
          <planeGeometry args={[cardW, 0.002]} />
          <meshBasicMaterial color={statusColor} />
        </mesh>
        <mesh position={[0, -cardH * 0.5 + 0.0007, 0.0003]}>
          <planeGeometry args={[cardW, 0.0012]} />
          <meshBasicMaterial color="#00f0ff" transparent opacity={0.7} />
        </mesh>

        {/* Live Track vs Frozen / Signal Lost Status Pill */}
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.0085, 0.0006]}
          fontSize={0.00315}
          outlineWidth={0.0002}
          outlineColor="#020810"
          color={statusColor}
          anchorX="left"
          anchorY="middle"
          maxWidth={0.106}
        >
          {statusLabel}
        </Text>

        {/* 1-Tap FREEZE / LIVE Toggle Button */}
        <group position={[cardW * 0.5 - 0.038, cardH * 0.5 - 0.0085, 0.0006]}>
          <mesh
            onClick={(e) => {
              e.stopPropagation()
              onToggleFreeze()
            }}
            onPointerOver={() => setFreezeHovered(true)}
            onPointerOut={() => setFreezeHovered(false)}
          >
            <planeGeometry args={[0.032, 0.0095]} />
            <meshBasicMaterial
              color={
                inspection.isFrozen
                  ? freezeHovered
                    ? '#14532d'
                    : '#0c3b20'
                  : freezeHovered
                    ? '#78350f'
                    : '#0a293d'
              }
            />
          </mesh>
          <Text
            sdfGlyphSize={128}
            position={[0, 0, 0.0004]}
            fontSize={0.003}
            color={inspection.isFrozen ? '#86efac' : '#fde68a'}
            anchorX="center"
            anchorY="middle"
          >
            {inspection.isFrozen ? 'GO LIVE' : 'FREEZE'}
          </Text>
        </group>

        {/* Close [X] Button */}
        <group position={[cardW * 0.5 - 0.011, cardH * 0.5 - 0.0085, 0.0006]}>
          <mesh
            onClick={(e) => {
              e.stopPropagation()
              onClose()
            }}
            onPointerOver={() => setCloseHovered(true)}
            onPointerOut={() => setCloseHovered(false)}
          >
            <planeGeometry args={[0.016, 0.0095]} />
            <meshBasicMaterial color={closeHovered ? '#7f1d1d' : '#1e293b'} />
          </mesh>
          <Text
            sdfGlyphSize={128}
            position={[0, 0, 0.0004]}
            fontSize={0.0034}
            color="#ffffff"
            anchorX="center"
            anchorY="middle"
          >
            X
          </Text>
        </group>

        {/* 1. Callsign & Operator */}
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.0205, 0.0006]}
          fontSize={0.0068}
          letterSpacing={0.02}
          outlineWidth={0.00025}
          outlineColor="#020810"
          color="#ffffff"
          anchorX="left"
          anchorY="middle"
        >
          {s.callsign}
        </Text>
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.048, cardH * 0.5 - 0.0205, 0.0006]}
          fontSize={0.0041}
          color="#38bdf8"
          anchorX="left"
          anchorY="middle"
          maxWidth={0.086}
        >
          {s.operator}
        </Text>

        {/* Airline Brand Emblem Badge (256px crisp CanvasTexture) */}
        {logoTexture && (
          <mesh position={[cardW * 0.5 - 0.0195, cardH * 0.5 - 0.0305, 0.0007]}>
            <planeGeometry args={[0.025, 0.025]} />
            <meshBasicMaterial map={logoTexture} transparent toneMapped={false} />
          </mesh>
        )}

        {/* 2. Aircraft Type, Registration & Range from EGLL */}
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.033, 0.0006]}
          fontSize={0.0039}
          color="#f1f5f9"
          anchorX="left"
          anchorY="middle"
          maxWidth={0.125}
        >
          {`${s.typeName} (${s.icaoType})`}
        </Text>
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.0415, 0.0006]}
          fontSize={0.0032}
          color="#cbd5e1"
          anchorX="left"
          anchorY="middle"
        >
          {`REG ${s.registration}  •  SQK ${s.squawk}  •  ${rangeFromAirport}`}
        </Text>

        {/* Divider Line */}
        <mesh position={[0, cardH * 0.5 - 0.0485, 0.0004]}>
          <planeGeometry args={[cardW - 0.014, 0.0005]} />
          <meshBasicMaterial color="#0ea5e9" transparent opacity={0.4} />
        </mesh>

        {/* 3. Altitude (ft / FL) & Ground Speed (kts) */}
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.056, 0.0006]}
          fontSize={0.0031}
          color="#94a3b8"
          anchorX="left"
          anchorY="middle"
        >
          ALTITUDE / FLIGHT LEVEL
        </Text>
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.064, 0.0006]}
          fontSize={0.0045}
          outlineWidth={0.0002}
          outlineColor="#020810"
          color="#00f0ff"
          anchorX="left"
          anchorY="middle"
        >
          {altText}
        </Text>

        <Text
          sdfGlyphSize={128}
          position={[0.016, cardH * 0.5 - 0.056, 0.0006]}
          fontSize={0.0031}
          color="#94a3b8"
          anchorX="left"
          anchorY="middle"
        >
          GROUND SPEED
        </Text>
        <Text
          sdfGlyphSize={128}
          position={[0.016, cardH * 0.5 - 0.064, 0.0006]}
          fontSize={0.0045}
          outlineWidth={0.0002}
          outlineColor="#020810"
          color="#00f0ff"
          anchorX="left"
          anchorY="middle"
        >
          {`${s.groundSpeedKts} kts`}
        </Text>

        {/* 4. Heading & Vertical Rate */}
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.075, 0.0006]}
          fontSize={0.0031}
          color="#94a3b8"
          anchorX="left"
          anchorY="middle"
        >
          HEADING & VERTICAL PROFILE
        </Text>
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.0835, 0.0006]}
          fontSize={0.0041}
          outlineWidth={0.0002}
          outlineColor="#020810"
          color={vertState.color}
          anchorX="left"
          anchorY="middle"
        >
          {`HDG ${String(Math.round(s.headingDeg)).padStart(3, '0')}° ${compassDirection(s.headingDeg)}   |   ${vertState.indicator}`}
        </Text>

        {/* 5. Origin / Destination */}
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.094, 0.0006]}
          fontSize={0.003}
          color="#94a3b8"
          anchorX="left"
          anchorY="middle"
        >
          {'ROUTE (ORIGIN -> DESTINATION)'}
        </Text>
        <Text
          sdfGlyphSize={128}
          position={[-cardW * 0.5 + 0.007, cardH * 0.5 - 0.1025, 0.0006]}
          fontSize={0.0037}
          color="#f0f9ff"
          anchorX="left"
          anchorY="middle"
          maxWidth={cardW - 0.014}
        >
          {routeText}
        </Text>
      </group>
    </group>
  )
}
