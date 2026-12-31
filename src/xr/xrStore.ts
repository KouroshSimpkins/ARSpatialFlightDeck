import { createXRStore } from '@react-three/xr'

const searchParams =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()

export const enableDesktopEmulator = searchParams.has('emulate')

// Pure native @react-three/xr interactions + Quest 3 native supersampling
export const xrStore = createXRStore({
  emulate: enableDesktopEmulator ? 'metaQuest3' : false,
  offerSession: false,
  enterGrantedSession: false,
  frameRate: 'high',
  foveation: 0.35,
  frameBufferScaling: (max) => Math.min(max * 1.12, 2.0),
  hand: true,
  controller: true,
})
