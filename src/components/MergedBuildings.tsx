import { useMemo } from 'react'
import * as THREE from 'three'
import type { TerrainReliefLevel } from '../types/flight'
import { OSM_BUILDINGS } from '../data/londonOsmData'
import {
  DIORAMA_RADIUS_M,
  NM_TO_DIORAMA_M,
  buildingMetersToDioramaHeight,
  getTerrainHeightAtXZ,
  latLonToDioramaXZ,
} from '../utils/aviation'

function pushQuad(
  positions: number[],
  uvs: number[],
  faceDims: number[],
  landmarks: number[],
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  fw: number,
  fh: number,
  lmFlag: number
) {
  positions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3)
  uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1)
  for (let i = 0; i < 6; i++) {
    faceDims.push(fw, fh)
    landmarks.push(lmFlag)
  }
}

/**
 * Appends an arbitrary N-sided prism tier (e.g. octagonal Gherkin tiers, square Shard tiers, triangular ATC cab)
 * with tapered top/bottom radii into the single merged 1-draw-call BufferGeometry.
 */
function appendTaperedTier(
  positions: number[],
  uvs: number[],
  faceDims: number[],
  landmarks: number[],
  cx: number,
  cz: number,
  yBot: number,
  yTop: number,
  rBot: number,
  rTop: number,
  sides: number,
  rotRad = 0,
  capRoof = true
) {
  const h = yTop - yBot
  for (let i = 0; i < sides; i++) {
    const a0 = rotRad + (i / sides) * Math.PI * 2
    const a1 = rotRad + ((i + 1) / sides) * Math.PI * 2
    const c0 = Math.cos(a0), s0 = Math.sin(a0)
    const c1 = Math.cos(a1), s1 = Math.sin(a1)

    const b0: [number, number, number] = [cx + c0 * rBot, yBot, cz + s0 * rBot]
    const b1: [number, number, number] = [cx + c1 * rBot, yBot, cz + s1 * rBot]
    const t1: [number, number, number] = [cx + c1 * rTop, yTop, cz + s1 * rTop]
    const t0: [number, number, number] = [cx + c0 * rTop, yTop, cz + s0 * rTop]

    const segW = Math.max(0.0003, Math.hypot(b1[0] - b0[0], b1[2] - b0[2]))
    pushQuad(positions, uvs, faceDims, landmarks, b0, b1, t1, t0, segW, h, 1)

    if (capRoof && rTop > 0.00008) {
      const centerTop: [number, number, number] = [cx, yTop, cz]
      positions.push(...centerTop, ...t0, ...t1)
      uvs.push(0.5, 0.5, 0, 0, 1, 0)
      for (let k = 0; k < 3; k++) {
        faceDims.push(rTop * 2, rTop * 2)
        landmarks.push(1)
      }
    }
  }
}

/**
 * Appends all multi-tier sculpted iconic London & Heathrow architectural silhouettes
 * into the same single merged BufferGeometry (0 additional draw calls).
 */
function appendSculptedLandmarks(
  positions: number[],
  uvs: number[],
  faceDims: number[],
  landmarks: number[],
  reliefLevel: TerrainReliefLevel
) {
  // 1. The Shard (310m crystalline tapered spire at London Bridge)
  {
    const [cx, cz] = latLonToDioramaXZ(51.5045, -0.0865)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const hTotal = buildingMetersToDioramaHeight(310)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + hTotal * 0.45, 0.0011, 0.00075, 4, 0.35, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.45, gY + hTotal * 0.82, 0.00075, 0.00035, 4, 0.35, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.82, gY + hTotal, 0.00035, 0.00005, 4, 0.35, false)
  }

  // 2. 30 St Mary Axe — The Gherkin (180m curved bullet tower in City of London)
  {
    const [cx, cz] = latLonToDioramaXZ(51.5145, -0.0803)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const hTotal = buildingMetersToDioramaHeight(180)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + hTotal * 0.38, 0.00062, 0.00078, 8, 0, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.38, gY + hTotal * 0.78, 0.00078, 0.00052, 8, 0, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.78, gY + hTotal, 0.00052, 0.00012, 8, 0, true)
  }

  // 3. 122 Leadenhall — The Cheesegrater (225m tapered wedge)
  {
    const [cx, cz] = latLonToDioramaXZ(51.5138, -0.0821)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const hTotal = buildingMetersToDioramaHeight(225)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + hTotal, 0.00085, 0.00038, 4, 0.78, true)
  }

  // 4. 20 Fenchurch — Walkie-Talkie (160m upward-flaring Sky Garden crown)
  {
    const [cx, cz] = latLonToDioramaXZ(51.5114, -0.0835)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const hTotal = buildingMetersToDioramaHeight(160)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + hTotal * 0.65, 0.00062, 0.00072, 4, 0.75, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.65, gY + hTotal, 0.00072, 0.00095, 4, 0.75, true)
  }

  // 5. One Canada Square — Canary Wharf (235m obelisk + signature pyramid roof)
  {
    const [cx, cz] = latLonToDioramaXZ(51.505, -0.0196)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const hTotal = buildingMetersToDioramaHeight(235)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + hTotal * 0.84, 0.00082, 0.0008, 4, Math.PI * 0.25, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.84, gY + hTotal, 0.0008, 0.00004, 4, Math.PI * 0.25, false)
  }

  // 6. Heathrow 87m ATC Control Tower (slender mast + flared triangular cab right at EGLL CTA)
  {
    const [cx, cz] = latLonToDioramaXZ(51.4719, -0.453)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const hTotal = buildingMetersToDioramaHeight(92)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + hTotal * 0.76, 0.00028, 0.00024, 6, 0, false)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.76, gY + hTotal * 0.94, 0.00032, 0.00062, 3, 0.5, true)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY + hTotal * 0.94, gY + hTotal * 1.15, 0.0001, 0.00003, 4, 0, false)
  }

  // 7. Wembley Stadium Bowl & Tilted Arch (133m arch NW of Central London)
  {
    const [cx, cz] = latLonToDioramaXZ(51.556, -0.2796)
    const gY = getTerrainHeightAtXZ(cx, cz, reliefLevel)
    const bowlH = buildingMetersToDioramaHeight(52)
    const archH = buildingMetersToDioramaHeight(133)
    appendTaperedTier(positions, uvs, faceDims, landmarks, cx, cz, gY, gY + bowlH, 0.0018, 0.0021, 12, 0, false)

    // Iconic Wembley Arch spanning over the stadium
    const archSegs = 10
    const spanR = 0.0023
    for (let i = 0; i < archSegs; i++) {
      const t0 = (i / archSegs) * Math.PI
      const t1 = ((i + 1) / archSegs) * Math.PI
      const x0 = cx - Math.cos(t0) * spanR
      const x1 = cx - Math.cos(t1) * spanR
      const y0 = gY + Math.sin(t0) * archH
      const y1 = gY + Math.sin(t1) * archH
      const zTilt0 = cz - Math.sin(t0) * 0.0005
      const zTilt1 = cz - Math.sin(t1) * 0.0005
      const ribbonW = 0.00028
      pushQuad(
        positions,
        uvs,
        faceDims,
        landmarks,
        [x0, y0, zTilt0 - ribbonW],
        [x1, y1, zTilt1 - ribbonW],
        [x1, y1 + ribbonW, zTilt1 + ribbonW],
        [x0, y0 + ribbonW, zTilt0 + ribbonW],
        0.0008,
        0.0005,
        1
      )
    }
  }
}

export function MergedBuildings({ reliefLevel }: { reliefLevel: TerrainReliefLevel }) {
  // Extrudes all 2,636 real OpenStreetMap polygon footprints + 7 multi-tier sculpted landmarks
  // into ONE single BufferGeometry + ONE ShaderMaterial = STRICTLY 1 WEBGL DRAW CALL!
  const { mergedGeometry, buildingShader } = useMemo(() => {
    const positions: number[] = []
    const uvs: number[] = []
    const faceDims: number[] = []
    const landmarks: number[] = []

    const maxR = DIORAMA_RADIUS_M * 0.975

    for (const b of OSM_BUILDINGS) {
      if (b.pts.length < 3) continue
      const [e0, n0] = b.pts[0]
      const cx0 = e0 * NM_TO_DIORAMA_M
      const cz0 = -n0 * NM_TO_DIORAMA_M
      if (Math.hypot(cx0, cz0) > maxR) continue

      const baseY = getTerrainHeightAtXZ(cx0, cz0, reliefLevel) - 0.00015
      const h = buildingMetersToDioramaHeight(b.h)
      const topY = baseY + h
      const lm = b.lm

      const contour = b.pts.map(
        ([eNm, nNm]) => new THREE.Vector2(eNm * NM_TO_DIORAMA_M, -nNm * NM_TO_DIORAMA_M)
      )

      // Extrude vertical perimeter walls
      for (let i = 0; i < contour.length; i++) {
        const pA = contour[i]
        const pB = contour[(i + 1) % contour.length]
        const segLen = Math.hypot(pB.x - pA.x, pB.y - pA.y)
        if (segLen < 0.00004) continue

        pushQuad(
          positions,
          uvs,
          faceDims,
          landmarks,
          [pA.x, baseY, pA.y],
          [pB.x, baseY, pB.y],
          [pB.x, topY, pB.y],
          [pA.x, topY, pA.y],
          segLen,
          h,
          lm
        )
      }

      // Triangulate roof footprint (handles concave Heathrow terminals T2/T3/T4/T5 & Windsor Castle!)
      const tris = THREE.ShapeUtils.triangulateShape(contour, [])
      for (const [i0, i1, i2] of tris) {
        const v0 = contour[i0]
        const v1 = contour[i1]
        const v2 = contour[i2]
        positions.push(v0.x, topY, v0.y, v2.x, topY, v2.y, v1.x, topY, v1.y)
        // Center UVs on roof interior so outer walls provide crisp glowing edges without internal diagonal triangulation lines
        uvs.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
        for (let k = 0; k < 3; k++) {
          faceDims.push(0.01, 0.01)
          landmarks.push(lm)
        }
      }
    }

    appendSculptedLandmarks(positions, uvs, faceDims, landmarks, reliefLevel)

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geom.setAttribute('aFaceDim', new THREE.Float32BufferAttribute(faceDims, 2))
    geom.setAttribute('aLandmark', new THREE.Float32BufferAttribute(landmarks, 1))

    const shader = {
      uniforms: {
        uEdgeColor: { value: new THREE.Color('#00f0ff') },
        uLandmarkColor: { value: new THREE.Color('#bae6fd') },
        uBodyColor: { value: new THREE.Color('#072236') },
      },
      vertexShader: /* glsl */ `
        attribute vec2 aFaceDim;
        attribute float aLandmark;
        varying vec2 vUv;
        varying vec2 vFaceDim;
        varying float vLandmark;
        void main() {
          vUv = uv;
          vFaceDim = aFaceDim;
          vLandmark = aLandmark;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uEdgeColor;
        uniform vec3 uLandmarkColor;
        uniform vec3 uBodyColor;
        varying vec2 vUv;
        varying vec2 vFaceDim;
        varying float vLandmark;

        void main() {
          float distU = min(vUv.x, 1.0 - vUv.x) * vFaceDim.x;
          float distV = min(vUv.y, 1.0 - vUv.y) * vFaceDim.y;
          float edgeDistM = min(distU, distV);

          float edgeGlow = 1.0 - smoothstep(0.00010, 0.00038, edgeDistM);
          vec3 targetEdge = mix(uEdgeColor, uLandmarkColor, vLandmark * 0.65);
          vec3 col = mix(uBodyColor, targetEdge, edgeGlow);
          float baseAlpha = mix(0.20, 0.30, vLandmark);
          float edgeAlpha = mix(0.42, 0.68, vLandmark);
          float alpha = mix(baseAlpha, edgeAlpha, edgeGlow);

          gl_FragColor = vec4(col, alpha);
        }
      `,
    }

    return { mergedGeometry: geom, buildingShader: shader }
  }, [reliefLevel])

  return (
    <mesh geometry={mergedGeometry}>
      <shaderMaterial
        args={[buildingShader]}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  )
}
