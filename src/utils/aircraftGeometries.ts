import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AircraftCategory } from '../types/flight'

// Structural part IDs written into vertex attribute `aPartZone`:
// 0 = Fuselage (painted per-pixel in fragment shader via aLocalPos: crown, belly, cheatline, cockpit, cabin windows)
// 1 = Wing-body belly fairing / skids (belly color)
// 2 = Wings, underwing pylons & horizontal stabilizer (metallic light silver-grey)
// 3 = Vertical tail fin & winglets/sharklets (airline tail color + diagonal accent)
// 4 = Engine nacelles (airline accent color)
// 5 = Dark turbofan intakes, rotor blades & prop discs
const ZONE_FUSELAGE = 0
const ZONE_BELLY = 1
const ZONE_WING = 2
const ZONE_TAIL = 3
const ZONE_ENGINE = 4
const ZONE_DARK = 5

function setPartAttributes(
  geom: THREE.BufferGeometry,
  zone: number,
  localPosFn?: (x: number, y: number, z: number) => [number, number, number]
): THREE.BufferGeometry {
  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute
  const count = posAttr.count
  const zones = new Float32Array(count)
  zones.fill(zone)
  geom.setAttribute('aPartZone', new THREE.BufferAttribute(zones, 1))

  const localPos = new Float32Array(count * 3)
  if (localPosFn) {
    for (let i = 0; i < count; i++) {
      const [lx, ly, lz] = localPosFn(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i))
      localPos[i * 3] = lx
      localPos[i * 3 + 1] = ly
      localPos[i * 3 + 2] = lz
    }
  }
  geom.setAttribute('aLocalPos', new THREE.BufferAttribute(localPos, 3))
  return geom
}

function preparePart(geom: THREE.BufferGeometry, defaultZone?: number): THREE.BufferGeometry {
  if (!geom.attributes.normal) {
    geom.computeVertexNormals()
  }
  if (!geom.attributes.aPartZone) {
    setPartAttributes(geom, defaultZone ?? ZONE_FUSELAGE)
  } else if (!geom.attributes.aLocalPos) {
    const count = geom.getAttribute('position').count
    geom.setAttribute('aLocalPos', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  }

  const nonIndexed = geom.index ? geom.toNonIndexed() : geom
  for (const key of Object.keys(nonIndexed.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'aPartZone' && key !== 'aLocalPos') {
      nonIndexed.deleteAttribute(key)
    }
  }
  return nonIndexed
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const cleaned = parts.map((p) => preparePart(p))
  const merged = mergeGeometries(cleaned, false)
  for (let i = 0; i < parts.length; i++) {
    if (cleaned[i] !== parts[i]) {
      cleaned[i].dispose()
    }
    parts[i].dispose()
  }
  if (!merged) {
    throw new Error('Failed to merge aircraft geometry parts')
  }
  // Never call computeVertexNormals() after toNonIndexed(): preserves silky-smooth LatheGeometry normals
  return merged
}

/**
 * Slender true-proportion aerodynamic LatheGeometry fuselage (24 radial segments, 28 profile rings)
 * with smooth radome nose, subtle nose droop, upswept tailcone, and normalized `aLocalPos`
 * for razor-sharp anti-aliased fragment-shader liveries & cockpit windows.
 */
function createSlenderFuselage(
  radiusX: number,
  radiusY: number,
  length: number,
  zOffset = 0,
  zone = ZONE_FUSELAGE,
  includeCockpit = true,
  upperDeckHump = false
): THREE.BufferGeometry {
  const profilePts: THREE.Vector2[] = []
  const rings = 28

  for (let i = 0; i <= rings; i++) {
    const t = i / rings // 0 = tail tip, 1 = nose tip
    const y = (t - 0.5) * length
    let r = 1.0

    if (upperDeckHump) {
      // Iconic 747 forward upper-deck hump: sleek gentle rear slope tapering smoothly into the spine
      if (t < 0.48) {
        const u = t / 0.48
        r = 0.03 + 0.97 * Math.pow(Math.sin(u * Math.PI * 0.5), 0.95)
      } else if (t > 0.74) {
        const u = (t - 0.74) / 0.26
        r = Math.max(0.03, Math.sqrt(Math.max(0, 1 - Math.pow(u, 2.0))))
      }
    } else if (t < 0.27) {
      // Sleek parabolic airliner tailcone taper
      const u = t / 0.27
      r = 0.02 + 0.98 * Math.pow(Math.sin(u * Math.PI * 0.5), 0.78)
    } else if (t > 0.8) {
      // Smooth aerodynamic elliptical nose & radome
      const u = (t - 0.8) / 0.2
      r = Math.max(0.02, Math.sqrt(Math.max(0, 1 - Math.pow(u, 2.2))))
    }
    profilePts.push(new THREE.Vector2(r, y))
  }

  const lathe = new THREE.LatheGeometry(profilePts, 24)
  lathe.rotateX(-Math.PI / 2) // +Y (nose) -> -Z (forward)

  const posAttr = lathe.getAttribute('position') as THREE.BufferAttribute
  const localPos = new Float32Array(posAttr.count * 3)
  const halfLen = length * 0.5

  for (let i = 0; i < posAttr.count; i++) {
    const rawX = posAttr.getX(i)
    const rawY = posAttr.getY(i)
    const z = posAttr.getZ(i)

    const x = rawX * radiusX
    let y = rawY * radiusY

    if (upperDeckHump) {
      // Blend rear of hump smoothly downward into main fuselage crown
      const rearBlend = Math.max(0, z / halfLen)
      y -= rearBlend * rearBlend * radiusY * 0.65
    } else {
      // Upswept tailcone belly
      const tailFactor = Math.max(0, (z - length * 0.2) / (length * 0.3))
      y += tailFactor * tailFactor * radiusY * 0.55

      // Subtle cockpit/radome nose droop
      const noseFactor = Math.max(0, (-z - length * 0.3) / (length * 0.2))
      y -= noseFactor * noseFactor * radiusY * 0.22
    }

    posAttr.setXYZ(i, x, y, z + zOffset)

    // Store normalized fuselage coordinates for crisp fragment-shader painting
    const normZ = Math.max(-1, Math.min(1, z / halfLen))
    localPos[i * 3] = Math.max(-1, Math.min(1, rawX))
    // Keep upper-deck hump painted in crown color (ly >= 0.05) while preserving its cockpit windshield
    localPos[i * 3 + 1] = upperDeckHump ? Math.max(0.05, rawY) : Math.max(-1, Math.min(1, rawY))
    // If includeCockpit is false (e.g. 747 lower nose below the upstairs cockpit), remap nose Z past cockpit band
    localPos[i * 3 + 2] = !includeCockpit && normZ < -0.64 ? -0.62 : normZ
  }

  lathe.computeVertexNormals()
  const zones = new Float32Array(posAttr.count)
  zones.fill(zone)
  lathe.setAttribute('aPartZone', new THREE.BufferAttribute(zones, 1))
  lathe.setAttribute('aLocalPos', new THREE.BufferAttribute(localPos, 3))
  return lathe
}

/**
 * Subtle aerodynamic wing-body belly fairing under the main wing root.
 */
function createBellyFairing(widthX: number, heightY: number, lengthZ: number, yOffset: number, zOffset: number): THREE.BufferGeometry {
  const f = new THREE.SphereGeometry(1, 14, 10)
  f.scale(widthX, heightY, lengthZ * 0.5)
  f.translate(0, yOffset, zOffset)
  f.computeVertexNormals()
  setPartAttributes(f, ZONE_BELLY)
  return f
}

/**
 * Sleek 16-segment turbofan engine nacelle + dark fan intake + realistic swept underwing pylon.
 */
function createTurbofanWithPylon(
  radius: number,
  length: number,
  x: number,
  y: number,
  z: number,
  pylonTargetY: number,
  pylonTargetZ: number,
  isSideMounted = false
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(radius * 0.58, -length * 0.5),
    new THREE.Vector2(radius * 0.86, -length * 0.28),
    new THREE.Vector2(radius * 1.0, 0),
    new THREE.Vector2(radius * 0.96, length * 0.34),
    new THREE.Vector2(radius * 0.78, length * 0.48),
    new THREE.Vector2(radius * 0.62, length * 0.5),
  ]
  const cowl = new THREE.LatheGeometry(pts, 16)
  cowl.rotateX(-Math.PI / 2)
  cowl.translate(x, y, z)
  cowl.computeVertexNormals()
  setPartAttributes(cowl, ZONE_ENGINE)

  const intake = new THREE.CircleGeometry(radius * 0.7, 14)
  intake.rotateY(Math.PI)
  intake.translate(x, y, z - length * 0.485)
  intake.computeVertexNormals()
  setPartAttributes(intake, ZONE_DARK)

  // Slender structural pylon connecting nacelle to wing or aft fuselage
  let pylon: THREE.BufferGeometry
  if (isSideMounted) {
    const span = Math.abs(x) * 0.72
    pylon = new THREE.BoxGeometry(span, radius * 0.32, length * 0.62)
    pylon.translate(Math.sign(x) * (Math.abs(x) - span * 0.5), y, z + length * 0.06)
  } else {
    const pHeight = Math.max(radius * 0.55, pylonTargetY - y)
    pylon = new THREE.BoxGeometry(radius * 0.28, pHeight, length * 0.82)
    pylon.translate(x, y + pHeight * 0.55, (z + pylonTargetZ) * 0.5)
  }
  pylon.computeVertexNormals()
  setPartAttributes(pylon, ZONE_WING)

  return mergeParts([cowl, intake, pylon])
}

/**
 * Sleek airfoil-beveled swept wing pair (left & right) in XZ plane, nose pointing -Z.
 */
function createSweptWings(
  halfSpan: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  thickness: number,
  dihedralY = 0,
  yOffset = 0,
  zOffset = 0,
  zone = ZONE_WING
): THREE.BufferGeometry {
  const positions: number[] = []

  const addSide = (sign: 1 | -1) => {
    const htRoot = thickness * 0.56
    const htTip = thickness * 0.22

    const rLE: [number, number, number] = [0, yOffset, zOffset - rootChord * 0.5]
    const rTop: [number, number, number] = [0, yOffset + htRoot, zOffset - rootChord * 0.2]
    const rBot: [number, number, number] = [0, yOffset - htRoot * 0.55, zOffset - rootChord * 0.2]
    const rTE: [number, number, number] = [0, yOffset, zOffset + rootChord * 0.5]

    const tY = yOffset + dihedralY
    const tLE: [number, number, number] = [sign * halfSpan, tY, zOffset - tipChord * 0.5 + sweepZ]
    const tTop: [number, number, number] = [sign * halfSpan, tY + htTip, zOffset - tipChord * 0.2 + sweepZ]
    const tBot: [number, number, number] = [sign * halfSpan, tY - htTip * 0.55, zOffset - tipChord * 0.2 + sweepZ]
    const tTE: [number, number, number] = [sign * halfSpan, tY, zOffset + tipChord * 0.5 + sweepZ]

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

    quad(rLE, rTop, tTop, tLE)
    quad(rTop, rTE, tTE, tTop)
    quad(rTE, rBot, tBot, tTE)
    quad(rBot, rLE, tLE, tBot)

    if (sign === 1) {
      positions.push(...tLE, ...tTop, ...tTE, ...tLE, ...tTE, ...tBot)
    } else {
      positions.push(...tLE, ...tTE, ...tTop, ...tLE, ...tBot, ...tTE)
    }
  }

  addSide(1)
  addSide(-1)

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.computeVertexNormals()
  setPartAttributes(geom, zone)
  return geom
}

function createVerticalFin(
  height: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  thickness: number,
  yBase: number,
  zBase: number,
  zone = ZONE_TAIL
): THREE.BufferGeometry {
  const ht = thickness * 0.5
  const rlL: [number, number, number] = [-ht, yBase, zBase - rootChord * 0.5]
  const rtL: [number, number, number] = [-ht * 0.22, yBase, zBase + rootChord * 0.5]
  const tlL: [number, number, number] = [-ht * 0.45, yBase + height, zBase - tipChord * 0.5 + sweepZ]
  const ttL: [number, number, number] = [-ht * 0.18, yBase + height, zBase + tipChord * 0.5 + sweepZ]

  const rlR: [number, number, number] = [ht, yBase, rlL[2]]
  const rtR: [number, number, number] = [ht * 0.22, yBase, rtL[2]]
  const tlR: [number, number, number] = [ht * 0.45, yBase + height, tlL[2]]
  const ttR: [number, number, number] = [ht * 0.18, yBase + height, ttL[2]]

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
  setPartAttributes(geom, zone, (_x, y, z) => {
    const v = Math.max(0, Math.min(1, (y - yBase) / Math.max(1e-5, height)))
    const u = Math.max(0, Math.min(1, (z - (zBase - rootChord * 0.5)) / Math.max(1e-5, rootChord + sweepZ)))
    return [u, v, 0]
  })
  return geom
}

/**
 * 1. Super Heavy Quad (A388 / A380) — full-length oval double-deck, broad swept wings, 4 engines on pylons
 */
function buildSuperQuadGeometry(): THREE.BufferGeometry {
  const s = 0.0148
  const upperDeck = createSlenderFuselage(s * 0.04, s * 0.036, s * 0.72, -s * 0.02, ZONE_FUSELAGE, false, true)
  upperDeck.translate(0, s * 0.034, 0)

  const parts: THREE.BufferGeometry[] = [
    createSlenderFuselage(s * 0.052, s * 0.056, s),
    upperDeck,
    createBellyFairing(s * 0.058, s * 0.024, s * 0.34, -s * 0.032, s * 0.01),
    createSweptWings(s * 0.56, s * 0.23, s * 0.055, s * 0.22, s * 0.013, s * 0.034, -s * 0.018, s * 0.01),
    createTurbofanWithPylon(s * 0.024, s * 0.115, s * 0.18, -s * 0.038, -s * 0.03, -s * 0.008, s * 0.02),
    createTurbofanWithPylon(s * 0.024, s * 0.115, -s * 0.18, -s * 0.038, -s * 0.03, -s * 0.008, s * 0.02),
    createTurbofanWithPylon(s * 0.021, s * 0.105, s * 0.35, -s * 0.026, s * 0.055, s * 0.004, s * 0.095),
    createTurbofanWithPylon(s * 0.021, s * 0.105, -s * 0.35, -s * 0.026, s * 0.055, s * 0.004, s * 0.095),
    createVerticalFin(s * 0.2, s * 0.155, s * 0.052, s * 0.095, s * 0.011, s * 0.032, s * 0.395),
    createSweptWings(s * 0.2, s * 0.105, s * 0.036, s * 0.08, s * 0.0085, s * 0.012, s * 0.026, s * 0.425),
  ]
  return mergeParts(parts)
}

/**
 * 2. Heavy Quad 747 (B744 / B748) — Queen of the Skies: short sculpted forward upper-deck hump (~35% length)
 * with elevated upstairs cockpit, long sleek single-deck aft spine, deeply swept 37.5° wings & 4 engines
 */
function buildHeavy747Geometry(): THREE.BufferGeometry {
  const s = 0.015
  // Compact forward hump spanning ~35% of length from behind the nose to just over the wing leading edge
  const hump = createSlenderFuselage(s * 0.036, s * 0.033, s * 0.36, -s * 0.215, ZONE_FUSELAGE, true, true)
  hump.translate(0, s * 0.033, 0)

  const tipR = createVerticalFin(s * 0.036, s * 0.044, s * 0.016, s * 0.04, s * 0.0055, s * 0.016, s * 0.235)
  tipR.rotateZ(-0.68)
  tipR.translate(s * 0.505, 0, 0)

  const tipL = createVerticalFin(s * 0.036, s * 0.044, s * 0.016, s * 0.04, s * 0.0055, s * 0.016, s * 0.235)
  tipL.rotateZ(0.68)
  tipL.translate(-s * 0.505, 0, 0)

  const parts: THREE.BufferGeometry[] = [
    // Slender main fuselage with cockpit suppressed on lower nose (cockpit sits upstairs on the hump!)
    createSlenderFuselage(s * 0.046, s * 0.048, s, 0, ZONE_FUSELAGE, false, false),
    hump,
    createBellyFairing(s * 0.052, s * 0.02, s * 0.32, -s * 0.028, s * 0.02),
    // Iconic deeply swept 747 wing (37.5° sweep)
    createSweptWings(s * 0.51, s * 0.215, s * 0.048, s * 0.255, s * 0.012, s * 0.032, -s * 0.015, s * 0.015),
    tipR,
    tipL,
    // 4 slender underwing engines on swept pylons
    createTurbofanWithPylon(s * 0.022, s * 0.11, s * 0.175, -s * 0.035, -s * 0.025, -s * 0.006, s * 0.025),
    createTurbofanWithPylon(s * 0.022, s * 0.11, -s * 0.175, -s * 0.035, -s * 0.025, -s * 0.006, s * 0.025),
    createTurbofanWithPylon(s * 0.02, s * 0.1, s * 0.335, -s * 0.024, s * 0.075, s * 0.005, s * 0.115),
    createTurbofanWithPylon(s * 0.02, s * 0.1, -s * 0.335, -s * 0.024, s * 0.075, s * 0.005, s * 0.115),
    // Swept 747 vertical fin & horizontal stabilizer
    createVerticalFin(s * 0.19, s * 0.15, s * 0.048, s * 0.105, s * 0.01, s * 0.026, s * 0.405),
    createSweptWings(s * 0.185, s * 0.095, s * 0.032, s * 0.082, s * 0.008, s * 0.01, s * 0.022, s * 0.435),
  ]
  return mergeParts(parts)
}

/**
 * 2. Widebody Twin (B788/9/X, A359, A35K, B772/W, A332/3/9) — slender 11.5:1 tube, graceful swept raked wings, 2 large turbofans
 */
function buildWidebodyTwinGeometry(): THREE.BufferGeometry {
  const s = 0.0136
  const tipR = createVerticalFin(s * 0.04, s * 0.048, s * 0.018, s * 0.045, s * 0.006, s * 0.016, s * 0.2)
  tipR.rotateZ(-0.78)
  tipR.translate(s * 0.47, 0, 0)

  const tipL = createVerticalFin(s * 0.04, s * 0.048, s * 0.018, s * 0.045, s * 0.006, s * 0.016, s * 0.2)
  tipL.rotateZ(0.78)
  tipL.translate(-s * 0.47, 0, 0)

  const parts: THREE.BufferGeometry[] = [
    createSlenderFuselage(s * 0.042, s * 0.044, s),
    createBellyFairing(s * 0.047, s * 0.018, s * 0.3, -s * 0.026, s * 0.005),
    createSweptWings(s * 0.475, s * 0.19, s * 0.048, s * 0.195, s * 0.011, s * 0.034, -s * 0.014, s * 0.005),
    tipR,
    tipL,
    createTurbofanWithPylon(s * 0.027, s * 0.125, s * 0.17, -s * 0.036, -s * 0.04, -s * 0.004, s * 0.01),
    createTurbofanWithPylon(s * 0.027, s * 0.125, -s * 0.17, -s * 0.036, -s * 0.04, -s * 0.004, s * 0.01),
    createVerticalFin(s * 0.175, s * 0.135, s * 0.045, s * 0.085, s * 0.0095, s * 0.024, s * 0.405),
    createSweptWings(s * 0.18, s * 0.092, s * 0.032, s * 0.072, s * 0.0075, s * 0.01, s * 0.02, s * 0.435),
  ]
  return mergeParts(parts)
}

/**
 * 3. Narrowbody Jet (A320/1, A20N/21N, B737/8/9, B38M, BCS1/3) — slender 11:1 tube, crisp sharklets, twin underwing turbofans
 */
function buildNarrowbodyGeometry(): THREE.BufferGeometry {
  const s = 0.011
  const wlR = createVerticalFin(s * 0.068, s * 0.048, s * 0.018, s * 0.034, s * 0.006, s * 0.008, s * 0.165)
  wlR.rotateZ(-0.18)
  wlR.translate(s * 0.445, 0, 0)

  const wlL = createVerticalFin(s * 0.068, s * 0.048, s * 0.018, s * 0.034, s * 0.006, s * 0.008, s * 0.165)
  wlL.rotateZ(0.18)
  wlL.translate(-s * 0.445, 0, 0)

  const parts: THREE.BufferGeometry[] = [
    createSlenderFuselage(s * 0.043, s * 0.045, s),
    createBellyFairing(s * 0.047, s * 0.018, s * 0.28, -s * 0.026, s * 0.005),
    createSweptWings(s * 0.448, s * 0.175, s * 0.048, s * 0.16, s * 0.011, s * 0.025, -s * 0.014, s * 0.005),
    wlR,
    wlL,
    createTurbofanWithPylon(s * 0.024, s * 0.112, s * 0.16, -s * 0.034, -s * 0.035, -s * 0.005, s * 0.01),
    createTurbofanWithPylon(s * 0.024, s * 0.112, -s * 0.16, -s * 0.034, -s * 0.035, -s * 0.005, s * 0.01),
    createVerticalFin(s * 0.17, s * 0.135, s * 0.046, s * 0.075, s * 0.009, s * 0.024, s * 0.395),
    createSweptWings(s * 0.165, s * 0.088, s * 0.03, s * 0.064, s * 0.0075, s * 0.01, s * 0.02, s * 0.425),
  ]
  return mergeParts(parts)
}

/**
 * 4. Regional Jet (E190, E195, CRJ2, CRJ7, CRJ9) — slender 12:1 tube, aft twin nacelles on pylons, sleek T-tail
 */
function buildRegionalJetGeometry(): THREE.BufferGeometry {
  const s = 0.0098
  const parts: THREE.BufferGeometry[] = [
    createSlenderFuselage(s * 0.038, s * 0.04, s),
    createSweptWings(s * 0.41, s * 0.16, s * 0.045, s * 0.14, s * 0.01, s * 0.02, -s * 0.016, s * 0.02),
    createTurbofanWithPylon(s * 0.021, s * 0.115, s * 0.068, s * 0.024, s * 0.25, 0, 0, true),
    createTurbofanWithPylon(s * 0.021, s * 0.115, -s * 0.068, s * 0.024, s * 0.25, 0, 0, true),
    createVerticalFin(s * 0.17, s * 0.135, s * 0.062, s * 0.082, s * 0.009, s * 0.022, s * 0.39),
    createSweptWings(s * 0.155, s * 0.082, s * 0.032, s * 0.052, s * 0.0075, -s * 0.004, s * 0.19, s * 0.465),
  ]
  return mergeParts(parts)
}

/**
 * 5. Turboprop (DH8D, AT72, AT45) — slender fuselage, thin straight high-wing, twin forward nacelles & T-tail
 */
function buildTurbopropGeometry(): THREE.BufferGeometry {
  const s = 0.0095
  const propDiscL = new THREE.CylinderGeometry(s * 0.068, s * 0.068, s * 0.004, 18)
  propDiscL.rotateX(Math.PI / 2)
  propDiscL.translate(-s * 0.165, s * 0.032, -s * 0.145)
  propDiscL.computeVertexNormals()
  setPartAttributes(propDiscL, ZONE_DARK)

  const propDiscR = new THREE.CylinderGeometry(s * 0.068, s * 0.068, s * 0.004, 18)
  propDiscR.rotateX(Math.PI / 2)
  propDiscR.translate(s * 0.165, s * 0.032, -s * 0.145)
  propDiscR.computeVertexNormals()
  setPartAttributes(propDiscR, ZONE_DARK)

  const parts: THREE.BufferGeometry[] = [
    createSlenderFuselage(s * 0.038, s * 0.04, s),
    createSweptWings(s * 0.48, s * 0.125, s * 0.065, s * 0.018, s * 0.01, 0, s * 0.038, -s * 0.015),
    createTurbofanWithPylon(s * 0.019, s * 0.165, s * 0.165, s * 0.032, -s * 0.05, s * 0.038, -s * 0.015),
    createTurbofanWithPylon(s * 0.019, s * 0.165, -s * 0.165, s * 0.032, -s * 0.05, s * 0.038, -s * 0.015),
    propDiscL,
    propDiscR,
    createVerticalFin(s * 0.17, s * 0.13, s * 0.06, s * 0.062, s * 0.009, s * 0.022, s * 0.395),
    createSweptWings(s * 0.15, s * 0.075, s * 0.04, s * 0.018, s * 0.0075, 0, s * 0.19, s * 0.45),
  ]
  return mergeParts(parts)
}

/**
 * 6. Helicopter / Rotorcraft (H135, AW139, S92, R44, ADS-B A7) — sleek teardrop pod, thin tail boom, skids & 4-blade rotor
 */
function buildHelicopterGeometry(): THREE.BufferGeometry {
  const s = 0.0085
  const parts: THREE.BufferGeometry[] = []

  parts.push(createSlenderFuselage(s * 0.088, s * 0.092, s * 0.5, -s * 0.12, ZONE_FUSELAGE))

  const boom = new THREE.CylinderGeometry(s * 0.014, s * 0.034, s * 0.52, 12)
  boom.rotateX(Math.PI / 2)
  boom.translate(0, s * 0.032, s * 0.23)
  boom.computeVertexNormals()
  setPartAttributes(boom, ZONE_FUSELAGE)
  parts.push(boom)

  parts.push(createVerticalFin(s * 0.135, s * 0.088, s * 0.042, s * 0.042, s * 0.009, s * 0.015, s * 0.475))

  const tailRotor = new THREE.CylinderGeometry(s * 0.062, s * 0.062, s * 0.005, 16)
  tailRotor.rotateZ(Math.PI / 2)
  tailRotor.translate(s * 0.02, s * 0.08, s * 0.495)
  tailRotor.computeVertexNormals()
  setPartAttributes(tailRotor, ZONE_DARK)
  parts.push(tailRotor)

  const mast = new THREE.CylinderGeometry(s * 0.014, s * 0.02, s * 0.075, 10)
  mast.translate(0, s * 0.115, -s * 0.09)
  mast.computeVertexNormals()
  setPartAttributes(mast, ZONE_DARK)
  parts.push(mast)

  for (let i = 0; i < 2; i++) {
    const bladePair = new THREE.BoxGeometry(s * 0.94, s * 0.0045, s * 0.024)
    bladePair.rotateY((i * Math.PI) / 2 + Math.PI / 4)
    bladePair.translate(0, s * 0.152, -s * 0.09)
    bladePair.computeVertexNormals()
    setPartAttributes(bladePair, ZONE_DARK)
    parts.push(bladePair)
  }

  for (const side of [-1, 1]) {
    const skid = new THREE.CylinderGeometry(s * 0.0075, s * 0.0075, s * 0.38, 8)
    skid.rotateX(Math.PI / 2)
    skid.translate(side * s * 0.098, -s * 0.11, -s * 0.1)
    skid.computeVertexNormals()
    setPartAttributes(skid, ZONE_BELLY)
    parts.push(skid)
  }

  return mergeParts(parts)
}

/**
 * 7. Sleek Business Jet / Default Silhouette (e.g. Gulfstream G650, Global Express)
 */
function buildStandardDeltaGeometry(): THREE.BufferGeometry {
  const s = 0.0098
  const parts: THREE.BufferGeometry[] = [
    createSlenderFuselage(s * 0.036, s * 0.037, s),
    createSweptWings(s * 0.42, s * 0.21, s * 0.044, s * 0.175, s * 0.0095, s * 0.018, -s * 0.012, s * 0.04),
    createTurbofanWithPylon(s * 0.02, s * 0.105, s * 0.062, s * 0.02, s * 0.24, 0, 0, true),
    createTurbofanWithPylon(s * 0.02, s * 0.105, -s * 0.062, s * 0.02, s * 0.24, 0, 0, true),
    createVerticalFin(s * 0.16, s * 0.135, s * 0.048, s * 0.085, s * 0.0085, s * 0.02, s * 0.385),
    createSweptWings(s * 0.145, s * 0.072, s * 0.028, s * 0.048, s * 0.007, 0, s * 0.175, s * 0.455),
  ]
  return mergeParts(parts)
}

export function createAircraftGeometryMap(): Record<AircraftCategory, THREE.BufferGeometry> {
  return {
    super_quad: buildSuperQuadGeometry(),
    heavy_747: buildHeavy747Geometry(),
    widebody_twin: buildWidebodyTwinGeometry(),
    narrowbody_jet: buildNarrowbodyGeometry(),
    regional_jet: buildRegionalJetGeometry(),
    turboprop: buildTurbopropGeometry(),
    helicopter: buildHelicopterGeometry(),
    standard_delta: buildStandardDeltaGeometry(),
  }
}

let sharedGeometryMap: Record<AircraftCategory, THREE.BufferGeometry> | null = null

/**
 * Shared singleton map of slender true-proportion procedural aircraft silhouettes
 * with `aPartZone` and normalized `aLocalPos` attributes for crisp fragment-shader liveries.
 */
export function getSharedAircraftGeometryMap(): Record<AircraftCategory, THREE.BufferGeometry> {
  if (!sharedGeometryMap) {
    sharedGeometryMap = createAircraftGeometryMap()
  }
  return sharedGeometryMap
}
