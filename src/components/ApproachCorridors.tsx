import { useEffect, useMemo } from 'react'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type { AirportProfile, DemGridData, RunwayFlowGroup } from '../types/airport'
import type { CorridorRunwayMode, TerrainReliefLevel } from '../types/flight'
import { DIORAMA_RADIUS_M, NM_TO_DIORAMA_M } from '../utils/aviation'
import { glidepathFtPerNm } from '../utils/runwayMath'
import { altitudeToDioramaY } from '../utils/terrainDem'

interface ApproachCorridorsProps {
  airport: AirportProfile
  flowGroups: RunwayFlowGroup[]
  mode: CorridorRunwayMode
  detectedFlowId: string
  dem: DemGridData
  reliefLevel: TerrainReliefLevel
}

interface LabelRenderSpec {
  key: string
  label: string
  pos: [number, number, number]
  rotY: number
  anchorY: 'bottom' | 'top'
}

/**
 * Generalized semi-transparent volumetric green ILS glidepath funnels (#22c55e, opacity 0.2)
 * supporting arbitrary runway headings, elevations, glideslopes, and multi-runway airports.
 * Places box-free labels above/below parallel outer funnel gates (and staggers along-track for 3+ parallels),
 * oriented cleanly down the glideslope.
 */
export function ApproachCorridors({
  airport,
  flowGroups,
  mode,
  detectedFlowId,
  dem,
  reliefLevel,
}: ApproachCorridorsProps) {
  const activeGroup = useMemo(() => {
    if (mode === 'off' || flowGroups.length === 0) return null
    const targetId = mode === 'auto' ? detectedFlowId : mode
    return flowGroups.find((g) => g.id === targetId) ?? flowGroups[0] ?? null
  }, [detectedFlowId, flowGroups, mode])

  const { funnelMeshGeom, gateLinesGeom, labelSpecs } = useMemo(() => {
    const meshPositions: number[] = []
    const meshIndices: number[] = []
    const linePositions: number[] = []
    const labels: LabelRenderSpec[] = []

    if (!activeGroup || activeGroup.approaches.length === 0) {
      return {
        funnelMeshGeom: new THREE.BufferGeometry(),
        gateLinesGeom: new THREE.BufferGeometry(),
        labelSpecs: labels,
      }
    }

    const steps = 15
    const maxDistNm = 15.0
    const fieldElevFt = airport.elevationFt
    const approaches = activeGroup.approaches

    for (let idx = 0; idx < approaches.length; idx++) {
      const app = approaches[idx]
      const baseVertexOffset = meshPositions.length / 3
      const ftPerNm = glidepathFtPerNm(app.glideslopeDeg)

      // Outbound axis in Three.js diorama XZ (+X = East, -Z = North)
      const dirX = app.outboundEast
      const dirZ = -app.outboundNorth
      // Perpendicular lateral axis in XZ
      const perpX = -dirZ
      const perpZ = dirX

      const thrX = app.thresholdEastNm * NM_TO_DIORAMA_M
      const thrZ = -app.thresholdNorthNm * NM_TO_DIORAMA_M

      for (let i = 0; i <= steps; i++) {
        const distNm = (i / steps) * maxDistNm
        const distM = distNm * NM_TO_DIORAMA_M
        const x = thrX + dirX * distM
        const z = thrZ + dirZ * distM

        const centerAltFt = fieldElevFt + distNm * ftPerNm
        const vertHalfSpreadFt = 40 + distNm * 36
        const horizHalfWidthM = 0.0007 + distM * 0.032

        const yLow = altitudeToDioramaY(
          Math.max(fieldElevFt + 10, centerAltFt - vertHalfSpreadFt),
          false,
          x,
          z,
          reliefLevel,
          dem,
          fieldElevFt
        )
        const yHigh = altitudeToDioramaY(
          centerAltFt + vertHalfSpreadFt,
          false,
          x,
          z,
          reliefLevel,
          dem,
          fieldElevFt
        )

        const lx = x - perpX * horizHalfWidthM
        const lz = z - perpZ * horizHalfWidthM
        const rx = x + perpX * horizHalfWidthM
        const rz = z + perpZ * horizHalfWidthM

        meshPositions.push(
          lx, yLow, lz,
          rx, yLow, rz,
          rx, yHigh, rz,
          lx, yHigh, lz
        )

        if (i > 0 && i % 3 === 0) {
          linePositions.push(
            lx, yLow, lz, rx, yLow, rz,
            rx, yLow, rz, rx, yHigh, rz,
            rx, yHigh, rz, lx, yHigh, lz,
            lx, yHigh, lz, lx, yLow, lz
          )
        }
      }

      for (let i = 0; i < steps; i++) {
        const r0 = baseVertexOffset + i * 4
        const r1 = baseVertexOffset + (i + 1) * 4
        for (let side = 0; side < 4; side++) {
          const nextSide = (side + 1) % 4
          const a = r0 + side
          const b = r0 + nextSide
          const c = r1 + side
          const d = r1 + nextSide
          meshIndices.push(a, b, c)
          meshIndices.push(b, d, c)
        }
      }

      // Label placement:
      // - 1 runway: above at 15.2 NM
      // - 2 parallel runways: idx 0 above, idx 1 below at 15.2 NM
      // - 3+ parallel runways: alternate above/below AND stagger pairs inward (15.2, 11.4, 7.8 NM)
      const isAbove = idx % 2 === 0
      const staggerTier = Math.floor(idx / 2)
      const labelDistNm = Math.max(6.0, maxDistNm + 0.2 - staggerTier * 3.8)
      const labelDistM = labelDistNm * NM_TO_DIORAMA_M

      const rawX = thrX + dirX * labelDistM
      const rawZ = thrZ + dirZ * labelDistM
      const lateralOffset = approaches.length > 1 ? (isAbove ? -0.004 : 0.004) : 0
      const labelX = rawX + perpX * lateralOffset
      const labelZ = rawZ + perpZ * lateralOffset

      if (Math.hypot(labelX, labelZ) <= DIORAMA_RADIUS_M * 1.08) {
        const lAltFt = fieldElevFt + labelDistNm * ftPerNm
        const lSpreadFt = 40 + labelDistNm * 36
        const labelY = isAbove
          ? altitudeToDioramaY(lAltFt + lSpreadFt, false, labelX, labelZ, reliefLevel, dem, fieldElevFt) + 0.0028
          : altitudeToDioramaY(Math.max(fieldElevFt + 10, lAltFt - lSpreadFt), false, labelX, labelZ, reliefLevel, dem, fieldElevFt) - 0.0028

        // Face outbound so looking down the glideslope (in the landing direction) reads left-to-right
        const rotY = -(app.approachHeadingDeg * Math.PI) / 180

        labels.push({
          key: `${airport.icao}-${app.ident}`,
          label: app.label,
          pos: [labelX, labelY, labelZ],
          rotY,
          anchorY: isAbove ? 'bottom' : 'top',
        })
      }
    }

    const fGeom = new THREE.BufferGeometry()
    fGeom.setAttribute('position', new THREE.Float32BufferAttribute(meshPositions, 3))
    fGeom.setIndex(meshIndices)
    fGeom.computeVertexNormals()

    const lGeom = new THREE.BufferGeometry()
    lGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3))

    return { funnelMeshGeom: fGeom, gateLinesGeom: lGeom, labelSpecs: labels }
  }, [activeGroup, airport.elevationFt, airport.icao, dem, reliefLevel])

  useEffect(() => {
    return () => {
      funnelMeshGeom.dispose()
      gateLinesGeom.dispose()
    }
  }, [funnelMeshGeom, gateLinesGeom])

  if (!activeGroup) return null

  return (
    <group>
      <mesh geometry={funnelMeshGeom}>
        <meshBasicMaterial
          color="#22c55e"
          transparent
          opacity={0.2}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      <lineSegments geometry={gateLinesGeom}>
        <lineBasicMaterial color="#4ade80" transparent opacity={0.38} depthWrite={false} />
      </lineSegments>

      {labelSpecs.map((item) => (
        <Text
          key={item.key}
          sdfGlyphSize={128}
          position={item.pos}
          rotation={[0, item.rotY, 0]}
          fontSize={0.0044}
          outlineWidth={0.00025}
          outlineColor="#020810"
          color="#4ade80"
          fillOpacity={0.95}
          anchorX="center"
          anchorY={item.anchorY}
        >
          {item.label}
        </Text>
      ))}
    </group>
  )
}
