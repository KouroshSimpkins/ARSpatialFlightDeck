import { useEffect, useMemo, useRef } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import * as THREE from 'three'
import { DIORAMA_RADIUS_M, NM_TO_DIORAMA_M } from '../utils/aviation'

interface RadarPlatformProps {
  onRotateDelta: (deltaYawRad: number) => void
  onScaleFactor: (factor: number) => void
  onDragStateChange?: (dragging: boolean) => void
  onBackgroundClick?: () => void
}

const RANGE_RINGS_NM = [5, 10, 20]
const BEARING_LABELS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]

export function RadarPlatform({
  onRotateDelta,
  onScaleFactor,
  onDragStateChange,
  onBackgroundClick,
}: RadarPlatformProps) {
  const sweepMatRef = useRef<THREE.ShaderMaterial>(null)
  // Native multi-pointer map: 1 active native pointer rotates turntable; 2 active native pointers pinch-scale + rotate
  const activePointersRef = useRef<Map<number, THREE.Vector3>>(new Map())
  const prevSingleAngleRef = useRef<number | null>(null)
  const prevDualStateRef = useRef<{ span: number; angle: number } | null>(null)
  const localHelperGroupRef = useRef<THREE.Group>(null)
  const tmpCenterRef = useRef(new THREE.Vector3())

  // Single merged LineSegments geometry for all 360° bearing ticks (000°-359°),
  // 5 / 10 / 20 NM range rings, outer 25 NM perimeter ring, and cardinal crosshairs (1 draw call)
  const radarLinesGeometry = useMemo(() => {
    const positions: number[] = []
    const y = 0.0006

    const pushCircle = (radiusM: number, segments: number) => {
      for (let i = 0; i < segments; i++) {
        const a0 = (i / segments) * Math.PI * 2
        const a1 = ((i + 1) / segments) * Math.PI * 2
        positions.push(
          Math.sin(a0) * radiusM,
          y,
          -Math.cos(a0) * radiusM,
          Math.sin(a1) * radiusM,
          y,
          -Math.cos(a1) * radiusM
        )
      }
    }

    // Range rings at 5, 10, 20 NM + outer 25 NM ring
    for (const nm of RANGE_RINGS_NM) {
      pushCircle(nm * NM_TO_DIORAMA_M, 96)
    }
    pushCircle(DIORAMA_RADIUS_M, 128)

    // Radial bearing ticks 000° through 359°
    for (let deg = 0; deg < 360; deg++) {
      const rad = (deg * Math.PI) / 180
      const isMajor30 = deg % 30 === 0
      const isMajor10 = deg % 10 === 0
      const isMid5 = deg % 5 === 0

      const tickLen = isMajor30 ? 0.013 : isMajor10 ? 0.0085 : isMid5 ? 0.0055 : 0.0028
      const rOuter = DIORAMA_RADIUS_M
      const rInner = DIORAMA_RADIUS_M - tickLen

      const sin = Math.sin(rad)
      const cos = Math.cos(rad)
      positions.push(
        sin * rInner,
        y,
        -cos * rInner,
        sin * rOuter,
        y,
        -cos * rOuter
      )
    }

    // Subtle cardinal axis lines (000-180, 090-270) interrupted near center airport
    const innerGap = 2.4 * NM_TO_DIORAMA_M
    const outerSpan = DIORAMA_RADIUS_M - 0.015
    positions.push(0, y, -innerGap, 0, y, -outerSpan)
    positions.push(0, y, innerGap, 0, y, outerSpan)
    positions.push(innerGap, y, 0, outerSpan, y, 0)
    positions.push(-innerGap, y, 0, -outerSpan, y, 0)

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return geom
  }, [])

  useEffect(() => {
    return () => {
      radarLinesGeometry.dispose()
    }
  }, [radarLinesGeometry])

  // Lightweight analytic radar sweep shader (capped, zero particles, locked 90Hz)
  const sweepShader = useMemo(
    () => ({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#00f0ff') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        varying vec2 vPos;

        void main() {
          float r = length(vPos) / ${DIORAMA_RADIUS_M.toFixed(4)};
          if (r > 1.0) discard;

          float angle = atan(vPos.x, vPos.y);
          float sweepAngle = mod(uTime * 0.85, 6.2831853);
          float diff = mod(sweepAngle - angle + 6.2831853, 6.2831853);

          float wedge = smoothstep(0.68, 0.0, diff) * step(diff, 0.68);
          float leadingEdge = smoothstep(0.035, 0.0, diff);

          float radialFade = smoothstep(0.03, 0.22, r) * (1.0 - smoothstep(0.94, 1.0, r));
          float alpha = (wedge * 0.11 + leadingEdge * 0.28) * radialFade;

          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    }),
    []
  )

  useFrame((_, delta) => {
    if (sweepMatRef.current) {
      sweepMatRef.current.uniforms.uTime.value += Math.min(delta, 0.05)
    }
  })

  // Native WebXR / R3F pointer drag on outer rim: 1 pointer = rotate turntable, 2 pointers = pinch-scale & rotate
  const getDioramaWorldCenter = () => {
    const center = tmpCenterRef.current.set(0, 0, 0)
    const root = localHelperGroupRef.current?.parent
    if (root) {
      root.getWorldPosition(center)
    }
    return center
  }

  const handleRimPointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    const target = e.target as unknown as { setPointerCapture?: (id: number) => void }
    target.setPointerCapture?.(e.pointerId)

    const wasEmpty = activePointersRef.current.size === 0
    activePointersRef.current.set(e.pointerId, e.point.clone())
    if (wasEmpty) {
      onDragStateChange?.(true)
    }

    if (activePointersRef.current.size === 1) {
      const center = getDioramaWorldCenter()
      prevSingleAngleRef.current = Math.atan2(e.point.x - center.x, e.point.z - center.z)
      prevDualStateRef.current = null
    } else if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values())
      const dx = pts[1].x - pts[0].x
      const dz = pts[1].z - pts[0].z
      prevDualStateRef.current = {
        span: Math.max(0.03, Math.hypot(dx, dz)),
        angle: Math.atan2(dz, dx),
      }
      prevSingleAngleRef.current = null
    }
  }

  const handleRimPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!activePointersRef.current.has(e.pointerId)) return
    e.stopPropagation()
    activePointersRef.current.set(e.pointerId, e.point.clone())

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values())
      const dx = pts[1].x - pts[0].x
      const dz = pts[1].z - pts[0].z
      const span = Math.max(0.03, Math.hypot(dx, dz))
      const angle = Math.atan2(dz, dx)

      if (prevDualStateRef.current) {
        const scaleRatio = span / prevDualStateRef.current.span
        let dAngle = -(angle - prevDualStateRef.current.angle)
        if (dAngle > Math.PI) dAngle -= Math.PI * 2
        if (dAngle < -Math.PI) dAngle += Math.PI * 2

        if (scaleRatio > 0.8 && scaleRatio < 1.25 && Math.abs(scaleRatio - 1) > 0.002) {
          onScaleFactor(scaleRatio)
        }
        if (Math.abs(dAngle) > 0.0005) {
          onRotateDelta(dAngle)
        }
      }
      prevDualStateRef.current = { span, angle }
      return
    }

    const center = getDioramaWorldCenter()
    const angle = Math.atan2(e.point.x - center.x, e.point.z - center.z)
    if (prevSingleAngleRef.current != null) {
      let dAngle = angle - prevSingleAngleRef.current
      if (dAngle > Math.PI) dAngle -= Math.PI * 2
      if (dAngle < -Math.PI) dAngle += Math.PI * 2
      if (Math.abs(dAngle) > 0.0005) {
        onRotateDelta(dAngle)
      }
    }
    prevSingleAngleRef.current = angle
  }

  const handleRimPointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!activePointersRef.current.has(e.pointerId)) return
    e.stopPropagation()
    const target = e.target as unknown as { releasePointerCapture?: (id: number) => void }
    target.releasePointerCapture?.(e.pointerId)

    activePointersRef.current.delete(e.pointerId)
    prevDualStateRef.current = null

    if (activePointersRef.current.size === 1) {
      const remaining = Array.from(activePointersRef.current.values())[0]
      const center = getDioramaWorldCenter()
      prevSingleAngleRef.current = Math.atan2(remaining.x - center.x, remaining.z - center.z)
    } else {
      prevSingleAngleRef.current = null
      onDragStateChange?.(false)
    }
  }

  return (
    <group ref={localHelperGroupRef}>
      {/* Translucent Obsidian Glass Base Platform (#060c14, opacity 0.65) */}
      <mesh
        position={[0, -0.0045, 0]}
        onClick={(e) => {
          if (e.delta <= 4) {
            onBackgroundClick?.()
          }
        }}
      >
        <cylinderGeometry args={[DIORAMA_RADIUS_M + 0.004, DIORAMA_RADIUS_M + 0.001, 0.009, 96]} />
        <meshPhysicalMaterial
          color="#060c14"
          transparent
          opacity={0.65}
          roughness={0.18}
          metalness={0.25}
          clearcoat={0.7}
          depthWrite={false}
        />
      </mesh>

      {/* Outer Tactical Rim Bezel + Pinch-and-Drag Grab Ring */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.0003, 0]}
        onPointerDown={handleRimPointerDown}
        onPointerMove={handleRimPointerMove}
        onPointerUp={handleRimPointerUp}
        onPointerCancel={handleRimPointerUp}
      >
        <ringGeometry args={[DIORAMA_RADIUS_M - 0.008, DIORAMA_RADIUS_M + 0.014, 96]} />
        <meshBasicMaterial
          color="#00f0ff"
          transparent
          opacity={0.14}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Range Rings (5, 10, 20, 25 NM) & 000°-359° Radial Bearing Ticks (#00f0ff, opacity 0.4) */}
      <lineSegments geometry={radarLinesGeometry}>
        <lineBasicMaterial color="#00f0ff" transparent opacity={0.4} depthWrite={false} />
      </lineSegments>

      {/* Analytic Capped Radar Sweep */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0004, 0]}>
        <circleGeometry args={[DIORAMA_RADIUS_M, 72]} />
        <shaderMaterial
          ref={sweepMatRef}
          args={[sweepShader]}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* SDF 3D Bearing Labels (000° - 330°) */}
      {BEARING_LABELS.map((deg) => {
        const rad = (deg * Math.PI) / 180
        const labelRadius = DIORAMA_RADIUS_M + 0.0085
        const x = Math.sin(rad) * labelRadius
        const z = -Math.cos(rad) * labelRadius
        const label = `${String(deg).padStart(3, '0')}°`
        return (
          <Text
            key={deg}
            sdfGlyphSize={128}
            position={[x, 0.0012, z]}
            rotation={[-Math.PI / 2, 0, -rad]}
            fontSize={deg % 90 === 0 ? 0.0068 : 0.0054}
            outlineWidth={0.0003}
            outlineColor="#020810"
            color={deg === 0 ? '#7dd3fc' : '#00f0ff'}
            fillOpacity={deg % 90 === 0 ? 0.98 : 0.8}
            anchorX="center"
            anchorY="middle"
          >
            {label}
          </Text>
        )
      })}

      {/* SDF 3D Range Ring Labels (5, 10, 20 NM) */}
      {RANGE_RINGS_NM.map((nm) => {
        const r = nm * NM_TO_DIORAMA_M
        const angle = (42 * Math.PI) / 180
        return (
          <Text
            key={nm}
            sdfGlyphSize={128}
            position={[Math.sin(angle) * r, 0.0015, -Math.cos(angle) * r + 0.004]}
            rotation={[-Math.PI / 2, 0, 0]}
            fontSize={0.0052}
            outlineWidth={0.00028}
            outlineColor="#020810"
            color="#38bdf8"
            fillOpacity={0.86}
            anchorX="center"
            anchorY="middle"
          >
            {`${nm} NM`}
          </Text>
        )
      })}
    </group>
  )
}
