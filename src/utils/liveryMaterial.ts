import * as THREE from 'three'
import type { AirlineLivery } from '../data/liveries'

export interface LiveryMaterialUniforms {
  uUseLivery: { value: number }
  uBodyColor?: { value: THREE.Color }
  uBellyColor?: { value: THREE.Color }
  uTailColor?: { value: THREE.Color }
  uAccentColor?: { value: THREE.Color }
  uTintColor?: { value: THREE.Color }
}

export interface PatchedLiveryMaterial {
  material: THREE.MeshStandardMaterial
  uniforms: LiveryMaterialUniforms
}

/**
 * Patches Three.js MeshStandardMaterial to paint crisp, anti-aliased multi-zone airline liveries
 * per-pixel in the fragment shader using `aPartZone` (structural part) + normalized `aLocalPos`
 * (smooth belly split, razor-sharp cheatline stripe, curved flight-deck windshield, subtle cabin
 * windows, and swept vertical-tail accent — zero jagged vertex boundaries, zero extra draw calls!).
 */
export function createLiveryMaterial(
  isInstanced: boolean,
  initialLivery?: AirlineLivery
): PatchedLiveryMaterial {
  const uniforms: LiveryMaterialUniforms = {
    uUseLivery: { value: 1.0 },
    ...(isInstanced
      ? {}
      : {
          uBodyColor: { value: new THREE.Color(initialLivery?.body ?? '#f8fafc') },
          uBellyColor: { value: new THREE.Color(initialLivery?.belly ?? '#cbd5e1') },
          uTailColor: { value: new THREE.Color(initialLivery?.tail ?? '#0ea5e9') },
          uAccentColor: { value: new THREE.Color(initialLivery?.accent ?? '#00f0ff') },
          uTintColor: { value: new THREE.Color('#000000') },
        }),
  }

  const material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#0c2334',
    emissiveIntensity: 0.26,
    roughness: 0.24,
    metalness: 0.24,
  })

  material.customProgramCacheKey = () => (isInstanced ? 'sfd-livery-instanced-v2' : 'sfd-livery-single-v2')

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uUseLivery = uniforms.uUseLivery
    if (!isInstanced) {
      shader.uniforms.uBodyColor = uniforms.uBodyColor!
      shader.uniforms.uBellyColor = uniforms.uBellyColor!
      shader.uniforms.uTailColor = uniforms.uTailColor!
      shader.uniforms.uAccentColor = uniforms.uAccentColor!
      shader.uniforms.uTintColor = uniforms.uTintColor!
    }

    const vertHeader = isInstanced
      ? /* glsl */ `
        attribute float aPartZone;
        attribute vec3 aLocalPos;
        attribute vec3 aLiveryBody;
        attribute vec3 aLiveryBelly;
        attribute vec3 aLiveryTail;
        attribute vec3 aLiveryAccent;
        varying float vPartZone;
        varying vec3 vLocalPos;
        varying vec3 vLiveryBody;
        varying vec3 vLiveryBelly;
        varying vec3 vLiveryTail;
        varying vec3 vLiveryAccent;
        varying vec3 vStateTint;
      `
      : /* glsl */ `
        attribute float aPartZone;
        attribute vec3 aLocalPos;
        varying float vPartZone;
        varying vec3 vLocalPos;
      `

    const vertAssign = isInstanced
      ? /* glsl */ `
        vPartZone = aPartZone;
        vLocalPos = aLocalPos;
        vLiveryBody = aLiveryBody;
        vLiveryBelly = aLiveryBelly;
        vLiveryTail = aLiveryTail;
        vLiveryAccent = aLiveryAccent;
        #ifdef USE_INSTANCING_COLOR
          vStateTint = instanceColor;
        #else
          vStateTint = vec3(0.0);
        #endif
      `
      : /* glsl */ `
        vPartZone = aPartZone;
        vLocalPos = aLocalPos;
      `

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${vertHeader}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertAssign}`)

    if (isInstanced) {
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', '')
    }

    const fragHeader = isInstanced
      ? /* glsl */ `
        uniform float uUseLivery;
        varying float vPartZone;
        varying vec3 vLocalPos;
        varying vec3 vLiveryBody;
        varying vec3 vLiveryBelly;
        varying vec3 vLiveryTail;
        varying vec3 vLiveryAccent;
        varying vec3 vStateTint;
      `
      : /* glsl */ `
        uniform float uUseLivery;
        uniform vec3 uBodyColor;
        uniform vec3 uBellyColor;
        uniform vec3 uTailColor;
        uniform vec3 uAccentColor;
        uniform vec3 uTintColor;
        varying float vPartZone;
        varying vec3 vLocalPos;
      `

    const fragColorLogic = isInstanced
      ? /* glsl */ `
        vec3 bodyC = vLiveryBody;
        vec3 bellyC = vLiveryBelly;
        vec3 tailC = vLiveryTail;
        vec3 accentC = vLiveryAccent;
        vec3 tintC = vStateTint;
      `
      : /* glsl */ `
        vec3 bodyC = uBodyColor;
        vec3 bellyC = uBellyColor;
        vec3 tailC = uTailColor;
        vec3 accentC = uAccentColor;
        vec3 tintC = uTintColor;
      `

    const fragZoneBlend = /* glsl */ `
      #include <color_fragment>
      {
        ${fragColorLogic}
        float z = vPartZone;
        vec3 glassCol = vec3(0.025, 0.055, 0.105);
        vec3 liveryCol = bodyC;
        float isCockpitGlass = 0.0;

        if (z < 0.5) {
          // 0 = Fuselage: razor-sharp anti-aliased per-pixel painting using normalized vLocalPos
          float ly = vLocalPos.y;
          float lz = vLocalPos.z;
          float ax = abs(vLocalPos.x);

          // Smooth crown -> belly paint transition
          float bellyMask = 1.0 - smoothstep(-0.22, -0.15, ly);
          liveryCol = mix(bodyC, bellyC, bellyMask);

          // Crisp longitudinal airline cheatline stripe along cabin flanks
          float stripeY = smoothstep(-0.18, -0.13, ly) * (1.0 - smoothstep(-0.04, 0.01, ly));
          float stripeZ = smoothstep(-0.84, -0.76, lz) * (1.0 - smoothstep(0.62, 0.72, lz));
          liveryCol = mix(liveryCol, accentC, stripeY * stripeZ * 0.92);

          // Subtle anti-aliased cabin window band along sides
          float winY = smoothstep(0.08, 0.12, ly) * (1.0 - smoothstep(0.22, 0.26, ly));
          float winZ = smoothstep(-0.60, -0.55, lz) * (1.0 - smoothstep(0.45, 0.52, lz));
          float winSide = smoothstep(0.55, 0.75, ax);
          float winDots = smoothstep(0.15, 0.55, sin(lz * 92.0));
          liveryCol = mix(liveryCol, glassCol, winY * winZ * winSide * winDots * 0.78);

          // Curved wrap-around flight-deck cockpit windshield near nose (-0.82..-0.67)
          float cpZ = smoothstep(-0.84, -0.79, lz) * (1.0 - smoothstep(-0.70, -0.66, lz));
          float cpY = smoothstep(0.16, 0.22, ly) * (1.0 - smoothstep(0.52, 0.58, ly));
          float cpX = 1.0 - smoothstep(0.76, 0.88, ax);
          isCockpitGlass = cpZ * cpY * cpX;
          liveryCol = mix(liveryCol, glassCol, isCockpitGlass);
        } else if (z < 1.5) {
          // 1 = Wing-body belly fairing / skids
          liveryCol = bellyC;
        } else if (z < 2.5) {
          // 2 = Metallic silver-grey wings, pylons & horizontal stabilizer
          liveryCol = mix(vec3(0.78, 0.82, 0.88), bodyC, 0.22);
        } else if (z < 3.5) {
          // 3 = Vertical tail fin & winglets with subtle crisp diagonal accent band
          float diag = vLocalPos.x * 0.65 + vLocalPos.y * 0.75;
          float band = smoothstep(0.54, 0.60, diag) * (1.0 - smoothstep(0.72, 0.78, diag));
          liveryCol = mix(tailC, accentC, band * 0.82);
        } else if (z < 4.5) {
          // 4 = Engine nacelles
          liveryCol = accentC;
        } else {
          // 5 = Dark turbofan intakes, rotor blades, prop discs
          liveryCol = glassCol;
          isCockpitGlass = 1.0;
        }

        float tintStrength = step(0.005, dot(tintC, tintC));
        if (uUseLivery > 0.5) {
          diffuseColor.rgb = mix(liveryCol, tintC, tintStrength * 0.42);
        } else {
          vec3 tactical = tintStrength > 0.5 ? tintC : vec3(0.0, 0.94, 1.0);
          diffuseColor.rgb = mix(tactical, tactical * 0.25, isCockpitGlass);
        }
      }
    `

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragHeader}`)
      .replace('#include <color_fragment>', fragZoneBlend)

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * 0.24;
      `
    )
  }

  return { material, uniforms }
}
