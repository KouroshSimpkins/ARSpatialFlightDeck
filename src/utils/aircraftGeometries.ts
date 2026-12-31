import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AircraftCategory } from '../types/flight'

/**
 * Helper to create a swept wing pair (left & right) in XZ plane, nose pointing -Z.
 */
function createSweptWings(
  halfSpan: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  thickness: number,
  dihedralY = 0,
  yOffset = 0,
  zOffset = 0
): THREE.BufferGeometry {
  const positions: number[] = []

  const addSide = (sign: 1 | -1) => {
    // Root leading & trailing (-Z is forward)
    const rl: [number, number, number] = [0, yOffset, zOffset - rootChord * 0.5]
    const rt: [number, number, number] = [0, yOffset, zOffset + rootChord * 0.5]
    // Tip leading & trailing
    const tl: [number, number, number] = [
      sign * halfSpan,
      yOffset + dihedralY,
      zOffset - tipChord * 0.5 + sweepZ,
    ]
    const tt: [number, number, number] = [
      sign * halfSpan,
      yOffset + dihedralY,
      zOffset + tipChord * 0.5 + sweepZ,
    ]

    const ht = thickness * 0.5
    const up = (p: [number, number, number]): [number, number, number] => [p[0], p[1] + ht, p[2]]
    const dn = (p: [number, number, number]): [number, number, number] => [p[0], p[1] - ht, p[2]]

    const rlU = up(rl), rtU = up(rt), tlU = up(tl), ttU = up(tt)
    const rlD = dn(rl), rtD = dn(rt), tlD = dn(tl), ttD = dn(tt)

    const quad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number]
    ) => {
      if (sign === 1) {
        positions.push(...a, ...b, ...c, ...a, ...c, ...d)
      } else {
        positions.push(...a, ...c, ...b, ...a, ...d, ...c)
      }
    }

    // Top, bottom, leading edge, trailing edge, tip cap
    quad(rlU, rtU, ttU, tlU)
    quad(tlD, ttD, rtD, rlD)
    quad(rlD, rlU, tlU, tlD)
    quad(ttD, ttU, rtU, rtD)
    quad(tlD, tlU, ttU, ttD)
  }

  addSide(1)
  addSide(-1)

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.computeVertexNormals()
  return geom
}

function createVerticalFin(
  height: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  thickness: number,
  yBase: number,
  zBase: number
): THREE.BufferGeometry {
  const ht = thickness * 0.5
  const rlL: [number, number, number] = [-ht, yBase, zBase - rootChord * 0.5]
  const rtL: [number, number, number] = [-ht, yBase, zBase + rootChord * 0.5]
  const tlL: [number, number, number] = [-ht * 0.6, yBase + height, zBase - tipChord * 0.5 + sweepZ]
  const ttL: [number, number, number] = [-ht * 0.6, yBase + height, zBase + tipChord * 0.5 + sweepZ]

  const rlR: [number, number, number] = [ht, yBase, rlL[2]]
  const rtR: [number, number, number] = [ht, yBase, rtL[2]]
  const tlR: [number, number, number] = [ht * 0.6, yBase + height, tlL[2]]
  const ttR: [number, number, number] = [ht * 0.6, yBase + height, ttL[2]]

  const positions: number[] = []
  const quad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number]
  ) => {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d)
  }

  quad(rlR, rtR, ttR, tlR)
  quad(tlL, ttL, rtL, rlL)
  quad(rlL, rlR, tlR, tlL)
  quad(ttL, ttR, rtR, rtL)
  quad(tlL, tlR, ttR, ttL)

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.computeVertexNormals()
  return geom
}

function stripExtraAttributes(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = geom.index ? geom.toNonIndexed() : geom
  for (const key of Object.keys(nonIndexed.attributes)) {
    if (key !== 'position' && key !== 'normal') {
      nonIndexed.deleteAttribute(key)
    }
  }
  if (!nonIndexed.attributes.normal) {
    nonIndexed.computeVertexNormals()
  }
  return nonIndexed
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const cleaned = parts.map(stripExtraAttributes)
  const merged = mergeGeometries(cleaned, false)
  // Dispose intermediate geometries to avoid leaking temporary GPU buffers
  for (let i = 0; i < parts.length; i++) {
    if (cleaned[i] !== parts[i]) {
      cleaned[i].dispose()
    }
    parts[i].dispose()
  }
  if (!merged) {
    throw new Error('Failed to merge aircraft geometry parts')
  }
  merged.computeVertexNormals()
  return merged
}

function createFuselage(radiusX: number, radiusY: number, length: number, zOffset = 0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []

  const bodyLen = length * 0.62
  const noseLen = length * 0.18
  const tailLen = length * 0.2

  const body = new THREE.CylinderGeometry(1, 1, bodyLen, 10, 1, false)
  body.rotateX(Math.PI / 2)
  body.scale(radiusX, radiusY, 1)
  body.translate(0, 0, zOffset)
  parts.push(body)

  const nose = new THREE.ConeGeometry(1, noseLen, 10)
  nose.rotateX(-Math.PI / 2)
  nose.scale(radiusX, radiusY, 1)
  nose.translate(0, 0, zOffset - bodyLen * 0.5 - noseLen * 0.5)
  parts.push(nose)

  const tail = new THREE.ConeGeometry(1, tailLen, 10)
  tail.rotateX(Math.PI / 2)
  tail.scale(radiusX, radiusY, 1)
  tail.translate(0, radiusY * 0.18, zOffset + bodyLen * 0.5 + tailLen * 0.5)
  parts.push(tail)

  return mergeParts(parts)
}

function createEnginePod(radius: number, length: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const pod = new THREE.CylinderGeometry(radius * 0.88, radius, length, 8)
  pod.rotateX(Math.PI / 2)
  pod.translate(x, y, z)
  return stripExtraAttributes(pod)
}

/**
 * 1. Super / Heavy Quad (A388, B744, B748) — double-deck hump + 4 underwing engines
 */
function buildSuperQuadGeometry(): THREE.BufferGeometry {
  const s = 0.0145 // ~14.5 mm physical length on 40cm diorama
  const parts: THREE.BufferGeometry[] = [
    createFuselage(s * 0.075, s * 0.092, s),
    // Distinct upper-deck forward/full hump
    createFuselage(s * 0.058, s * 0.055, s * 0.62, -s * 0.12).translate(0, s * 0.058, 0),
    // Broad swept wings
    createSweptWings(s * 0.56, s * 0.28, s * 0.08, s * 0.24, s * 0.024, s * 0.035, -s * 0.02, s * 0.02),
    // 4 distinct underwing turbofan nacelles (inner & outer pairs)
    createEnginePod(s * 0.034, s * 0.14, s * 0.19, -s * 0.052, -s * 0.03),
    createEnginePod(s * 0.034, s * 0.14, -s * 0.19, -s * 0.052, -s * 0.03),
    createEnginePod(s * 0.03, s * 0.13, s * 0.36, -s * 0.038, s * 0.06),
    createEnginePod(s * 0.03, s * 0.13, -s * 0.36, -s * 0.038, s * 0.06),
    // Tall vertical tail & horizontal stabilizer
    createVerticalFin(s * 0.22, s * 0.18, s * 0.07, s * 0.1, s * 0.02, s * 0.04, s * 0.39),
    createSweptWings(s * 0.21, s * 0.13, s * 0.05, s * 0.09, s * 0.016, s * 0.01, s * 0.025, s * 0.42),
  ]
  return mergeParts(parts)
}

/**
 * 2. Widebody Twin (B788/9/X, A359, A35K, B772/W, A332/3/9) — long fuselage, raked wings, 2 large engines
 */
function buildWidebodyTwinGeometry(): THREE.BufferGeometry {
  const s = 0.0128
  const parts: THREE.BufferGeometry[] = [
    createFuselage(s * 0.065, s * 0.068, s),
    // High-aspect main wings + raked swept wingtips
    createSweptWings(s * 0.46, s * 0.24, s * 0.08, s * 0.2, s * 0.022, s * 0.035, -s * 0.015, s * 0.01),
    // Swept raked outer tips
    createVerticalFin(s * 0.04, s * 0.07, s * 0.025, s * 0.06, s * 0.012, s * 0.018, s * 0.21)
      .rotateZ(-0.95)
      .translate(s * 0.45, 0, 0),
    createVerticalFin(s * 0.04, s * 0.07, s * 0.025, s * 0.06, s * 0.012, s * 0.018, s * 0.21)
      .rotateZ(0.95)
      .translate(-s * 0.45, 0, 0),
    // Twin large high-bypass engine nacelles
    createEnginePod(s * 0.042, s * 0.16, s * 0.18, -s * 0.052, -s * 0.04),
    createEnginePod(s * 0.042, s * 0.16, -s * 0.18, -s * 0.052, -s * 0.04),
    // Tailplane
    createVerticalFin(s * 0.19, s * 0.16, s * 0.06, s * 0.09, s * 0.018, s * 0.03, s * 0.4),
    createSweptWings(s * 0.19, s * 0.12, s * 0.045, s * 0.08, s * 0.015, s * 0.01, s * 0.02, s * 0.43),
  ]
  return mergeParts(parts)
}

/**
 * 3. Narrowbody Jet (A320/1, A20N/21N, B737/8/9, B38M, BCS1/3) — twin engines + prominent vertical winglets
 */
function buildNarrowbodyGeometry(): THREE.BufferGeometry {
  const s = 0.0102
  const parts: THREE.BufferGeometry[] = [
    createFuselage(s * 0.062, s * 0.065, s),
    createSweptWings(s * 0.44, s * 0.22, s * 0.075, s * 0.16, s * 0.022, s * 0.025, -s * 0.015, s * 0.01),
    // Upturned sharklets / winglets at wingtips
    createVerticalFin(s * 0.085, s * 0.075, s * 0.03, s * 0.04, s * 0.014, s * 0.01, s * 0.17)
      .rotateZ(-0.22)
      .translate(s * 0.44, 0, 0),
    createVerticalFin(s * 0.085, s * 0.075, s * 0.03, s * 0.04, s * 0.014, s * 0.01, s * 0.17)
      .rotateZ(0.22)
      .translate(-s * 0.44, 0, 0),
    // Twin underwing engines
    createEnginePod(s * 0.036, s * 0.14, s * 0.17, -s * 0.048, -s * 0.03),
    createEnginePod(s * 0.036, s * 0.14, -s * 0.17, -s * 0.048, -s * 0.03),
    // Tailplane
    createVerticalFin(s * 0.19, s * 0.16, s * 0.065, s * 0.08, s * 0.018, s * 0.03, s * 0.39),
    createSweptWings(s * 0.18, s * 0.12, s * 0.045, s * 0.07, s * 0.015, s * 0.01, s * 0.02, s * 0.42),
  ]
  return mergeParts(parts)
}

/**
 * 4. Regional Jet (E190, E195, CRJ2, CRJ7, CRJ9) — rear-mounted twin engines + T-tail
 */
function buildRegionalJetGeometry(): THREE.BufferGeometry {
  const s = 0.0092
  const parts: THREE.BufferGeometry[] = [
    createFuselage(s * 0.056, s * 0.058, s),
    // Clean low swept wing (no underwing pods)
    createSweptWings(s * 0.41, s * 0.21, s * 0.07, s * 0.15, s * 0.02, s * 0.02, -s * 0.02, s * 0.03),
    // Rear-mounted twin fuselage engine nacelles
    createEnginePod(s * 0.034, s * 0.15, s * 0.088, s * 0.035, s * 0.26),
    createEnginePod(s * 0.034, s * 0.15, -s * 0.088, s * 0.035, s * 0.26),
    // Vertical fin + High-mounted T-Tail horizontal stabilizer
    createVerticalFin(s * 0.19, s * 0.17, s * 0.09, s * 0.09, s * 0.02, s * 0.03, s * 0.38),
    createSweptWings(s * 0.17, s * 0.11, s * 0.05, s * 0.06, s * 0.016, -s * 0.005, s * 0.215, s * 0.46),
  ]
  return mergeParts(parts)
}

/**
 * 5. Turboprop (DH8D, AT72, AT45) — straight high-wing + twin propeller nacelles + T-tail
 */
function buildTurbopropGeometry(): THREE.BufferGeometry {
  const s = 0.009
  const propDiscL = new THREE.CylinderGeometry(s * 0.075, s * 0.075, s * 0.008, 10)
  propDiscL.rotateX(Math.PI / 2)
  propDiscL.translate(-s * 0.18, s * 0.045, -s * 0.14)

  const propDiscR = new THREE.CylinderGeometry(s * 0.075, s * 0.075, s * 0.008, 10)
  propDiscR.rotateX(Math.PI / 2)
  propDiscR.translate(s * 0.18, s * 0.045, -s * 0.14)

  const parts: THREE.BufferGeometry[] = [
    createFuselage(s * 0.058, s * 0.062, s),
    // Straight unswept high-wing across top of fuselage
    createSweptWings(s * 0.48, s * 0.16, s * 0.1, s * 0.02, s * 0.022, 0, s * 0.055, -s * 0.02),
    // Twin forward-extending turboprop nacelles + propeller discs
    createEnginePod(s * 0.03, s * 0.2, s * 0.18, s * 0.045, -s * 0.04),
    createEnginePod(s * 0.03, s * 0.2, -s * 0.18, s * 0.045, -s * 0.04),
    propDiscL.toNonIndexed(),
    propDiscR.toNonIndexed(),
    // T-Tail
    createVerticalFin(s * 0.19, s * 0.16, s * 0.09, s * 0.07, s * 0.02, s * 0.03, s * 0.39),
    createSweptWings(s * 0.16, s * 0.1, s * 0.06, s * 0.02, s * 0.016, 0, s * 0.215, s * 0.45),
  ]
  return mergeParts(parts)
}

/**
 * 6. Standard Tactical Jet Delta (Default fallback silhouette)
 */
function buildStandardDeltaGeometry(): THREE.BufferGeometry {
  const s = 0.0095
  const parts: THREE.BufferGeometry[] = [
    createFuselage(s * 0.052, s * 0.05, s),
    // Crisp delta wing
    createSweptWings(s * 0.38, s * 0.44, s * 0.05, s * 0.22, s * 0.02, 0, -s * 0.005, s * 0.1),
    createVerticalFin(s * 0.17, s * 0.2, s * 0.05, s * 0.1, s * 0.018, s * 0.025, s * 0.34),
  ]
  return mergeParts(parts)
}

export function createAircraftGeometryMap(): Record<AircraftCategory, THREE.BufferGeometry> {
  return {
    super_quad: buildSuperQuadGeometry(),
    widebody_twin: buildWidebodyTwinGeometry(),
    narrowbody_jet: buildNarrowbodyGeometry(),
    regional_jet: buildRegionalJetGeometry(),
    turboprop: buildTurbopropGeometry(),
    standard_delta: buildStandardDeltaGeometry(),
  }
}

let sharedGeometryMap: Record<AircraftCategory, THREE.BufferGeometry> | null = null

/**
 * Shared singleton map of procedural aircraft silhouettes so AircraftAirspace
 * and TelemetryCard reuse the exact same GPU geometries.
 */
export function getSharedAircraftGeometryMap(): Record<AircraftCategory, THREE.BufferGeometry> {
  if (!sharedGeometryMap) {
    sharedGeometryMap = createAircraftGeometryMap()
  }
  return sharedGeometryMap
}
