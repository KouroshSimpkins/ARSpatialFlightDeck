import { useEffect, useMemo } from 'react'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import type { CorridorRunwayMode, TerrainReliefLevel } from '../types/flight'
import { NM_TO_DIORAMA_M } from '../utils/aviation'
import { altitudeToDioramaY } from '../utils/terrainDem'

interface CorridorSpec {
  label: string
  northNm: number
  thresholdEastNm: number
  eastDirSign: 1 | -1
  labelPlacement: 'above' | 'below'
}

const WESTERLY_27_CORRIDORS: CorridorSpec[] = [
  { label: 'ILS 27R • 3.0°', northNm: 0.45, thresholdEastNm: 0.8, eastDirSign: 1, labelPlacement: 'above' },
  { label: 'ILS 27L • 3.0°', northNm: -0.31, thresholdEastNm: 0.76, eastDirSign: 1, labelPlacement: 'below' },
]

const EASTERLY_09_CORRIDORS: CorridorSpec[] = [
  { label: 'ILS 09L • 3.0°', northNm: 0.45, thresholdEastNm: -1.3, eastDirSign: -1, labelPlacement: 'above' },
  { label: 'ILS 09R • 3.0°', northNm: -0.31, thresholdEastNm: -1.22, eastDirSign: -1, labelPlacement: 'below' },
]

interface ApproachCorridorsProps {
  mode: CorridorRunwayMode
  detectedDir: '27' | '09'
  reliefLevel: TerrainReliefLevel
}

/**
 * Semi-transparent volumetric green glidepath funnels (#22c55e, opacity 0.2).
 * Automatically adapts between EGLL Westerlies (27R/27L) and Easterlies (09L/09R) or manual selection.
 * Places parallel corridor labels cleanly above/below the outer funnel gate so they never overlap
 * while remaining visually distinct from aircraft tags.
 */
export function ApproachCorridors({ mode, detectedDir, reliefLevel }: ApproachCorridorsProps) {
  const activeDir: '27' | '09' | null = mode === 'off' ? null : mode === 'auto' ? detectedDir : mode
  const specs = activeDir === '09' ? EASTERLY_09_CORRIDORS : WESTERLY_27_CORRIDORS

  const { funnelMeshGeom, gateLinesGeom } = useMemo(() => {
    const meshPositions: number[] = []
    const meshIndices: number[] = []
    const linePositions: number[] = []

    if (!activeDir) {
      return {
        funnelMeshGeom: new THREE.BufferGeometry(),
        gateLinesGeom: new THREE.BufferGeometry(),
      }
    }

    const steps = 15
    const maxDistNm = 15.0

    for (const corridor of specs) {
      const zCenter = -corridor.northNm * NM_TO_DIORAMA_M
      const baseVertexOffset = meshPositions.length / 3

      for (let i = 0; i <= steps; i++) {
        const distNm = (i / steps) * maxDistNm
        const eastNm = corridor.thresholdEastNm + corridor.eastDirSign * distNm
        const x = eastNm * NM_TO_DIORAMA_M

        const centerAltFt = 83 + distNm * 318.4
        const vertHalfSpreadFt = 40 + distNm * 36
        const horizHalfWidthM = 0.0007 + distNm * NM_TO_DIORAMA_M * 0.032

        const yLow = altitudeToDioramaY(
          Math.max(85, centerAltFt - vertHalfSpreadFt),
          false,
          x,
          zCenter,
          reliefLevel
        )
        const yHigh = altitudeToDioramaY(
          centerAltFt + vertHalfSpreadFt,
          false,
          x,
          zCenter,
          reliefLevel
        )

        const zLeft = zCenter - horizHalfWidthM
        const zRight = zCenter + horizHalfWidthM

        meshPositions.push(
          x, yLow, zLeft,
          x, yLow, zRight,
          x, yHigh, zRight,
          x, yHigh, zLeft
        )

        if (i > 0 && i % 3 === 0) {
          linePositions.push(
            x, yLow, zLeft, x, yLow, zRight,
            x, yLow, zRight, x, yHigh, zRight,
            x, yHigh, zRight, x, yHigh, zLeft,
            x, yHigh, zLeft, x, yLow, zLeft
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
    }

    const fGeom = new THREE.BufferGeometry()
    fGeom.setAttribute('position', new THREE.Float32BufferAttribute(meshPositions, 3))
    fGeom.setIndex(meshIndices)
    fGeom.computeVertexNormals()

    const lGeom = new THREE.BufferGeometry()
    lGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3))

    return { funnelMeshGeom: fGeom, gateLinesGeom: lGeom }
  }, [activeDir, reliefLevel, specs])

  useEffect(() => {
    return () => {
      funnelMeshGeom.dispose()
      gateLinesGeom.dispose()
    }
  }, [funnelMeshGeom, gateLinesGeom])

  if (!activeDir) return null

  const sign = activeDir === '09' ? -1 : 1
  const outerDistNm = 15.0
  const outerCenterAltFt = 83 + outerDistNm * 318.4
  const outerVertHalfSpreadFt = 40 + outerDistNm * 36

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

      {specs.map((corridor) => {
        const labelX = (corridor.thresholdEastNm + corridor.eastDirSign * (outerDistNm + 0.2)) * NM_TO_DIORAMA_M
        const zCenter = -corridor.northNm * NM_TO_DIORAMA_M
        const isAbove = corridor.labelPlacement === 'above'
        const labelY = isAbove
          ? altitudeToDioramaY(outerCenterAltFt + outerVertHalfSpreadFt, false, labelX, zCenter, reliefLevel) + 0.0028
          : altitudeToDioramaY(Math.max(85, outerCenterAltFt - outerVertHalfSpreadFt), false, labelX, zCenter, reliefLevel) - 0.0028
        const zOffset = isAbove ? -0.004 : 0.004

        return (
          <Text
            key={corridor.label}
            sdfGlyphSize={128}
            position={[labelX, labelY, zCenter + zOffset]}
            rotation={[0, (sign * Math.PI) / 2, 0]}
            fontSize={0.0044}
            outlineWidth={0.00025}
            outlineColor="#020810"
            color="#4ade80"
            fillOpacity={0.95}
            anchorX="center"
            anchorY={isAbove ? 'bottom' : 'top'}
          >
            {corridor.label}
          </Text>
        )
      })}
    </group>
  )
}
