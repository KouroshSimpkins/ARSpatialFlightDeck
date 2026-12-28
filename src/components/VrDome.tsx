import { useMemo } from 'react'
import * as THREE from 'three'

/**
 * Opaque dark star & tactical radar grid dome toggled when "FULL VR" mode is active.
 * Single draw-call procedural GLSL sky dome optimized for 90Hz on Meta Quest 3.
 */
export function VrDome({ visible }: { visible: boolean }) {
  const domeShader = useMemo(
    () => ({
      uniforms: {
        uZenith: { value: new THREE.Color('#02060d') },
        uHorizon: { value: new THREE.Color('#071524') },
        uGrid: { value: new THREE.Color('#00f0ff') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGrid;
        varying vec3 vDir;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          float elev = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 base = mix(uHorizon, uZenith, smoothstep(0.42, 0.95, elev));

          // Spherical azimuth & elevation tactical grid lines
          float az = atan(vDir.x, vDir.z);
          float el = asin(clamp(vDir.y, -1.0, 1.0));

          float azGrid = abs( fract(az / 0.5235988 + 0.5) - 0.5 ); // every 30 deg
          float elGrid = abs( fract(el / 0.2617994 + 0.5) - 0.5 ); // every 15 deg

          float lineMask = (1.0 - smoothstep(0.0, 0.008, azGrid)) + (1.0 - smoothstep(0.0, 0.012, elGrid));
          float horizonBand = exp(-abs(vDir.y) * 9.0) * 0.18;

          // Subtle crisp procedural starfield above horizon
          vec3 starCell = floor(vDir * 240.0);
          float h = hash(starCell);
          float star = step(0.9965, h) * smoothstep(0.0, 0.35, vDir.y) * 0.65;

          vec3 col = base + uGrid * (lineMask * 0.065 + horizonBand) + vec3(0.75, 0.92, 1.0) * star;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
    []
  )

  if (!visible) return null

  return (
    <group>
      <mesh>
        <sphereGeometry args={[18, 48, 32]} />
        <shaderMaterial args={[domeShader]} side={THREE.BackSide} depthWrite={false} />
      </mesh>
      {/* Subtle tactical floor reference grid at physical floor y = 0 */}
      <gridHelper args={[10, 24, '#0ea5e9', '#092235']} position={[0, 0.002, 0]} />
    </group>
  )
}
