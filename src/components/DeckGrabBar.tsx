import { useRef, useState } from 'react'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import * as THREE from 'three'

interface DeckGrabBarProps {
  getCurrentDioramaPos: () => [number, number, number]
  frontOffsetZ: number
  onMoveDiorama: (nextPos: [number, number, number], isFinal: boolean) => void
  onDragStateChange?: (dragging: boolean) => void
}

/**
 * Native WebXR pointer / hand-ray / controller / mouse Grab Bar positioned beneath the Curved HUD.
 * Uses camera-relative room-scale bounds and notifies parent to pause OrbitControls during drag.
 */
export function DeckGrabBar({
  getCurrentDioramaPos,
  frontOffsetZ,
  onMoveDiorama,
  onDragStateChange,
}: DeckGrabBarProps) {
  const { camera } = useThree()
  const [hovered, setHovered] = useState(false)
  const [dragging, setDragging] = useState(false)

  const tmpProjectedRef = useRef(new THREE.Vector3())
  const tmpCamPosRef = useRef(new THREE.Vector3())
  const lastPosRef = useRef<[number, number, number]>([0, 0.9, -0.48])

  const dragSessionRef = useRef<{
    pointerId: number
    rayDistance: number
    offsetFromHit: THREE.Vector3
  } | null>(null)

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    const target = e.target as unknown as { setPointerCapture?: (id: number) => void }
    target.setPointerCapture?.(e.pointerId)

    const rayDistance = Math.max(0.15, e.ray.origin.distanceTo(e.point))
    const cur = getCurrentDioramaPos()
    lastPosRef.current = cur
    const currentDioramaVec = new THREE.Vector3(cur[0], cur[1], cur[2])
    const offsetFromHit = currentDioramaVec.sub(e.point)

    dragSessionRef.current = {
      pointerId: e.pointerId,
      rayDistance,
      offsetFromHit,
    }
    setDragging(true)
    onDragStateChange?.(true)
  }

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const sess = dragSessionRef.current
    if (!sess || sess.pointerId !== e.pointerId) return
    e.stopPropagation()

    const projected = tmpProjectedRef.current
      .copy(e.ray.origin)
      .addScaledVector(e.ray.direction, sess.rayDistance)
      .add(sess.offsetFromHit)

    camera.getWorldPosition(tmpCamPosRef.current)
    const camX = tmpCamPosRef.current.x
    const camZ = tmpCamPosRef.current.z

    // Clamp relative to the user's current position so room-scale Quest 3 walking works anywhere
    const nextPos: [number, number, number] = [
      THREE.MathUtils.clamp(projected.x, camX - 3.5, camX + 3.5),
      THREE.MathUtils.clamp(projected.y, 0.25, 2.0),
      THREE.MathUtils.clamp(projected.z, camZ - 3.5, camZ + 3.5),
    ]
    lastPosRef.current = nextPos
    onMoveDiorama(nextPos, false)
  }

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (dragSessionRef.current?.pointerId === e.pointerId) {
      e.stopPropagation()
      const target = e.target as unknown as { releasePointerCapture?: (id: number) => void }
      target.releasePointerCapture?.(e.pointerId)

      dragSessionRef.current = null
      setDragging(false)
      onDragStateChange?.(false)
      onMoveDiorama(lastPosRef.current, true)
    }
  }

  const active = hovered || dragging

  return (
    <group position={[0, -0.044, frontOffsetZ + 0.036]}>
      {/* Outer Soft Glow Halo */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <capsuleGeometry args={[0.0068, 0.165, 8, 16]} />
        <meshBasicMaterial
          color="#00f0ff"
          transparent
          opacity={dragging ? 0.45 : hovered ? 0.28 : 0.14}
          depthWrite={false}
        />
      </mesh>

      {/* Core Tactile Pill Handle */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <capsuleGeometry args={[0.0038, 0.158, 8, 16]} />
        <meshBasicMaterial color={dragging ? '#ffffff' : hovered ? '#bae6fd' : '#38bdf8'} />
      </mesh>

      {/* Subtle Label Cue */}
      <Text
        sdfGlyphSize={128}
        position={[0, -0.012, 0]}
        rotation={[-0.45, 0, 0]}
        fontSize={0.0033}
        letterSpacing={0.06}
        outlineWidth={0.00022}
        outlineColor="#020810"
        color={active ? '#ffffff' : '#7dd3fc'}
        fillOpacity={active ? 0.95 : 0.62}
        anchorX="center"
        anchorY="middle"
      >
        {dragging ? 'MOVING DECK...' : 'GRAB BAR TO MOVE DECK'}
      </Text>

      {/* Ergonomic Native Pointer / Ray / Touch Grab Collider */}
      <mesh
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerOver={(e) => {
          e.stopPropagation()
          setHovered(true)
        }}
        onPointerOut={() => setHovered(false)}
      >
        <boxGeometry args={[0.22, 0.036, 0.042]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  )
}
