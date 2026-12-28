import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { XR, createXRStore, useXR } from '@react-three/xr'
import * as THREE from 'three'
import type {
  AircraftRecord,
  CorridorRunwayMode,
  DataSourceStatus,
  DeckTiltPreset,
  InspectionState,
  SpatialViewMode,
  TerrainReliefLevel,
  TrafficFilterMode,
} from './types/flight'
import { useFlightTraffic } from './hooks/useFlightTraffic'
import {
  DEFAULT_DIORAMA_POS,
  DIORAMA_RADIUS_M,
  detectActiveHeathrowRunwayDir,
  matchesTrafficFilter,
} from './utils/aviation'
import { createCompanionChannel, type CompanionMessage } from './utils/companionSync'
import { RadarPlatform } from './components/RadarPlatform'
import { TerrainAndThames } from './components/TerrainAndThames'
import { MergedBuildings } from './components/MergedBuildings'
import { ApproachCorridors } from './components/ApproachCorridors'
import { AircraftAirspace, type AircraftWorldTarget } from './components/AircraftAirspace'
import { CurvedSpatialHud } from './components/CurvedSpatialHud'
import { DeckGrabBar } from './components/DeckGrabBar'
import { TelemetryCard } from './components/TelemetryCard'
import { VrDome } from './components/VrDome'
import { FlightBoardPanel } from './components/FlightBoardPanel'

const PREFS_STORAGE_KEY = 'spatial_flight_deck_prefs_v1'

interface SavedPreferences {
  reliefLevel: TerrainReliefLevel
  trafficFilter: TrafficFilterMode
  corridorMode: CorridorRunwayMode
  deckTiltDeg: DeckTiltPreset
  showTrailsAndDrops: boolean
  showSidebar: boolean
}

const DEFAULT_PREFS: SavedPreferences = {
  reliefLevel: 4,
  trafficFilter: 'all',
  corridorMode: 'auto',
  deckTiltDeg: 0,
  showTrailsAndDrops: true,
  showSidebar: false,
}

function loadSavedPreferences(): SavedPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<SavedPreferences>
    return {
      reliefLevel: parsed.reliefLevel === 0 || parsed.reliefLevel === 4 || parsed.reliefLevel === 8 ? parsed.reliefLevel : 4,
      trafficFilter:
        parsed.trafficFilter === 'all' ||
        parsed.trafficFilter === 'terminal' ||
        parsed.trafficFilter === 'ils' ||
        parsed.trafficFilter === 'heavies'
          ? parsed.trafficFilter
          : 'all',
      corridorMode:
        parsed.corridorMode === 'auto' ||
        parsed.corridorMode === '27' ||
        parsed.corridorMode === '09' ||
        parsed.corridorMode === 'off'
          ? parsed.corridorMode
          : 'auto',
      deckTiltDeg:
        parsed.deckTiltDeg === 0 || parsed.deckTiltDeg === 18 || parsed.deckTiltDeg === 32
          ? parsed.deckTiltDeg
          : 0,
      showTrailsAndDrops: typeof parsed.showTrailsAndDrops === 'boolean' ? parsed.showTrailsAndDrops : true,
      showSidebar: typeof parsed.showSidebar === 'boolean' ? parsed.showSidebar : false,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

const searchParams =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()
const enableDesktopEmulator = searchParams.has('emulate')
const isCompanionView = searchParams.get('view') === 'companion'

// Pure native @react-three/xr interactions + Quest 3 native supersampling
const xrStore = createXRStore({
  emulate: enableDesktopEmulator ? 'metaQuest3' : false,
  offerSession: false,
  enterGrantedSession: false,
  frameRate: 'high',
  foveation: 0,
  frameBufferScaling: (max) => Math.min(max * 1.15, 2.0),
  hand: true,
  controller: true,
})

function RendererAlphaSync({ viewMode }: { viewMode: SpatialViewMode }) {
  const { gl, scene } = useThree()
  const xrMode = useXR((s) => s.mode)

  useEffect(() => {
    const isTransparent = viewMode === 'passthrough' || xrMode === 'immersive-ar'
    scene.background = null
    if (isTransparent && viewMode === 'passthrough') {
      gl.setClearColor(new THREE.Color('#000000'), 0)
    } else {
      gl.setClearColor(new THREE.Color('#02060d'), 1)
    }
  }, [gl, scene, viewMode, xrMode])

  return null
}

function ResponsiveViewportSync() {
  const { camera, size } = useThree()
  const inSession = useXR((s) => s.session != null)

  useEffect(() => {
    if (inSession || !(camera instanceof THREE.PerspectiveCamera)) return
    const aspect = Math.max(0.35, size.width / Math.max(1, size.height))
    const baseVerticalFov = 46
    if (aspect < 1.15) {
      const rad = THREE.MathUtils.degToRad(baseVerticalFov)
      const adaptedRad = 2 * Math.atan(Math.tan(rad * 0.5) * (1.15 / aspect))
      camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(adaptedRad), 46, 82)
    } else {
      camera.fov = baseVerticalFov
    }
    camera.updateProjectionMatrix()
  }, [camera, inSession, size.height, size.width])

  return null
}

function NonXrOrbitControls({ target }: { target: [number, number, number] }) {
  const inSession = useXR((s) => s.session != null)
  if (inSession) return null
  return (
    <OrbitControls
      target={target}
      enableDamping
      dampingFactor={0.07}
      minDistance={0.14}
      maxDistance={2.2}
      maxPolarAngle={Math.PI * 0.52}
    />
  )
}

function CompanionWindowApp() {
  const fallbackTraffic = useFlightTraffic(false)
  const [syncedState, setSyncedState] = useState<{
    aircraft: AircraftRecord[]
    sourceStatus: DataSourceStatus
    lastUpdatedLabel: string
  } | null>(null)
  const [inspection, setInspection] = useState<InspectionState | null>(null)
  const channelRef = useRef<BroadcastChannel | null>(null)

  useEffect(() => {
    document.title = 'EGLL Flight Board — Side-by-Side Companion'
    const ch = createCompanionChannel()
    channelRef.current = ch
    if (!ch) return

    ch.onmessage = (ev: MessageEvent<CompanionMessage>) => {
      const msg = ev.data
      if (msg.type === 'TRAFFIC_STATE') {
        setSyncedState({
          aircraft: msg.aircraft,
          sourceStatus: msg.sourceStatus,
          lastUpdatedLabel: msg.lastUpdatedLabel,
        })
      } else if (msg.type === 'INSPECTION_SELECT') {
        setInspection(msg.inspection)
      }
    }

    ch.postMessage({ type: 'HELLO_COMPANION' } satisfies CompanionMessage)
    return () => {
      ch.close()
      channelRef.current = null
    }
  }, [])

  const activeAircraft = syncedState?.aircraft ?? fallbackTraffic.aircraft
  const activeStatus = syncedState?.sourceStatus ?? fallbackTraffic.sourceStatus
  const activeUpdated = syncedState?.lastUpdatedLabel ?? fallbackTraffic.lastUpdatedLabel

  // Auto-update LIVE TRACK telemetry on companion if standalone
  useEffect(() => {
    if (!inspection || inspection.isFrozen) return
    const latest = activeAircraft.find((a) => a.hex === inspection.hex)
    if (latest && latest.lastSeenMonoMs !== inspection.snapshot.lastSeenMonoMs) {
      setInspection({
        hex: latest.hex,
        isFrozen: false,
        timestampLabel: activeUpdated,
        snapshot: { ...latest, trail: [...latest.trail] },
      })
    }
  }, [activeAircraft, activeUpdated, inspection])

  const publishInspection = useCallback((next: InspectionState | null) => {
    setInspection(next)
    channelRef.current?.postMessage({
      type: 'INSPECTION_SELECT',
      inspection: next,
    } satisfies CompanionMessage)
  }, [])

  const handleSelect = useCallback(
    (record: AircraftRecord) => {
      const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false })
      publishInspection({
        hex: record.hex,
        isFrozen: false,
        timestampLabel: stamp,
        snapshot: { ...record, trail: [...record.trail] },
      })
    },
    [publishInspection]
  )

  const handleToggleFreeze = useCallback(() => {
    if (!inspection) return
    const nextFrozen = !inspection.isFrozen
    const latest = !nextFrozen
      ? activeAircraft.find((a) => a.hex === inspection.hex) ?? inspection.snapshot
      : inspection.snapshot
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false })
    publishInspection({
      hex: inspection.hex,
      isFrozen: nextFrozen,
      timestampLabel: stamp,
      snapshot: { ...latest, trail: [...latest.trail] },
    })
  }, [activeAircraft, inspection, publishInspection])

  return (
    <div className="companion-root">
      <FlightBoardPanel
        aircraft={activeAircraft}
        sourceStatus={activeStatus}
        lastUpdatedLabel={activeUpdated}
        inspection={inspection}
        isStandaloneWindow
        onSelectAircraft={handleSelect}
        onToggleFreeze={handleToggleFreeze}
        onClearInspection={() => publishInspection(null)}
      />
    </div>
  )
}

function MainRadarApp() {
  const initialPrefs = useMemo(() => loadSavedPreferences(), [])

  const [viewMode, setViewMode] = useState<SpatialViewMode>('passthrough')
  const [showSidebar, setShowSidebar] = useState<boolean>(initialPrefs.showSidebar)
  const [forceSimulated, setForceSimulated] = useState(false)
  const [corridorMode, setCorridorMode] = useState<CorridorRunwayMode>(initialPrefs.corridorMode)
  const [trafficFilter, setTrafficFilter] = useState<TrafficFilterMode>(initialPrefs.trafficFilter)
  const [reliefLevel, setReliefLevel] = useState<TerrainReliefLevel>(initialPrefs.reliefLevel)
  const [deckTiltDeg, setDeckTiltDeg] = useState<DeckTiltPreset>(initialPrefs.deckTiltDeg)
  const [showTrailsAndDrops, setShowTrailsAndDrops] = useState<boolean>(initialPrefs.showTrailsAndDrops)

  const [dioramaYaw, setDioramaYaw] = useState(0)
  const [dioramaScale, setDioramaScale] = useState(1.0)
  const [dioramaPos, setDioramaPos] = useState<[number, number, number]>(DEFAULT_DIORAMA_POS)
  const [deckBaseYaw, setDeckBaseYaw] = useState(0)
  const [inspection, setInspection] = useState<InspectionState | null>(null)
  const [xrActive, setXrActive] = useState(false)
  const [xrNotice, setXrNotice] = useState<string | null>(null)

  // Persist user preferences in localStorage
  useEffect(() => {
    try {
      const prefs: SavedPreferences = {
        reliefLevel,
        trafficFilter,
        corridorMode,
        deckTiltDeg,
        showTrailsAndDrops,
        showSidebar,
      }
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
    } catch {
      // Ignore storage quota errors
    }
  }, [corridorMode, deckTiltDeg, reliefLevel, showSidebar, showTrailsAndDrops, trafficFilter])

  const { aircraft, sourceStatus, lastUpdatedLabel } = useFlightTraffic(forceSimulated)
  const detectedRunwayDir = useMemo(() => detectActiveHeathrowRunwayDir(aircraft), [aircraft])
  const visibleCount = useMemo(
    () => aircraft.filter((ac) => ac.hex === inspection?.hex || matchesTrafficFilter(ac, trafficFilter)).length,
    [aircraft, inspection?.hex, trafficFilter]
  )

  const worldTargetsRef = useRef<Map<string, AircraftWorldTarget>>(new Map())
  const channelRef = useRef<BroadcastChannel | null>(null)
  const latestTrafficRef = useRef({ aircraft, sourceStatus, lastUpdatedLabel, inspection })
  latestTrafficRef.current = { aircraft, sourceStatus, lastUpdatedLabel, inspection }

  useEffect(() => {
    const ch = createCompanionChannel()
    channelRef.current = ch
    if (!ch) return

    ch.onmessage = (ev: MessageEvent<CompanionMessage>) => {
      const msg = ev.data
      if (msg.type === 'HELLO_COMPANION') {
        const cur = latestTrafficRef.current
        ch.postMessage({
          type: 'TRAFFIC_STATE',
          aircraft: cur.aircraft,
          sourceStatus: cur.sourceStatus,
          lastUpdatedLabel: cur.lastUpdatedLabel,
        } satisfies CompanionMessage)
        ch.postMessage({
          type: 'INSPECTION_SELECT',
          inspection: cur.inspection,
        } satisfies CompanionMessage)
      } else if (msg.type === 'INSPECTION_SELECT') {
        setInspection(msg.inspection)
      }
    }

    return () => {
      ch.close()
      channelRef.current = null
    }
  }, [])

  const updateInspectionAndSync = useCallback((next: InspectionState | null) => {
    setInspection(next)
    channelRef.current?.postMessage({
      type: 'INSPECTION_SELECT',
      inspection: next,
    } satisfies CompanionMessage)
  }, [])

  // Auto-update telemetry every 2.5s when in LIVE TRACK mode (isFrozen === false)
  useEffect(() => {
    channelRef.current?.postMessage({
      type: 'TRAFFIC_STATE',
      aircraft,
      sourceStatus,
      lastUpdatedLabel,
    } satisfies CompanionMessage)

    if (!inspection || inspection.isFrozen) return
    const latest = aircraft.find((a) => a.hex === inspection.hex)
    if (latest && latest.lastSeenMonoMs !== inspection.snapshot.lastSeenMonoMs) {
      updateInspectionAndSync({
        hex: latest.hex,
        isFrozen: false,
        timestampLabel: lastUpdatedLabel,
        snapshot: { ...latest, trail: [...latest.trail] },
      })
    }
  }, [aircraft, inspection, lastUpdatedLabel, sourceStatus, updateInspectionAndSync])

  useEffect(() => {
    const unsub = xrStore.subscribe((state) => {
      const hasSession = state.session != null
      setXrActive(hasSession)
      if (state.mode === 'immersive-ar') {
        setViewMode('passthrough')
      } else if (state.mode === 'immersive-vr') {
        setViewMode('vr')
      }
    })
    return unsub
  }, [])

  const handleRotateDelta = useCallback((deltaYawRad: number) => {
    setDioramaYaw((prev) => prev + deltaYawRad)
  }, [])

  const handleScaleFactor = useCallback((factor: number) => {
    setDioramaScale((prev) => THREE.MathUtils.clamp(prev * factor, 0.55, 2.85))
  }, [])

  const handleSummonInFrontOfCamera = useCallback(
    (camPos: THREE.Vector3, camQuat: THREE.Quaternion) => {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camQuat)
      forward.y = 0
      if (forward.lengthSq() < 0.001) forward.set(0, 0, -1)
      forward.normalize()

      const dist = 0.48 * Math.max(0.85, Math.min(dioramaScale, 1.6))
      const targetX = camPos.x + forward.x * dist
      const targetZ = camPos.z + forward.z * dist
      const targetY = THREE.MathUtils.clamp(camPos.y - 0.28, 0.45, 1.45)

      setDioramaPos([targetX, targetY, targetZ])
      setDeckBaseYaw(Math.atan2(-forward.x, -forward.z))
    },
    [dioramaScale]
  )

  const handleResetTransform = useCallback(() => {
    setDioramaYaw(0)
    setDeckBaseYaw(0)
    setDioramaScale(1.0)
    setDeckTiltDeg(0)
    setDioramaPos(DEFAULT_DIORAMA_POS)
  }, [])

  const handleExitXrToWindow = useCallback(() => {
    void xrStore.getState().session?.end()
  }, [])

  // Selecting an aircraft defaults to LIVE TRACK (isFrozen: false)
  const selectAircraftLive = useCallback(
    (record: AircraftRecord) => {
      const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false })
      updateInspectionAndSync({
        hex: record.hex,
        isFrozen: false,
        timestampLabel: stamp,
        snapshot: {
          ...record,
          trail: [...record.trail],
        },
      })
    },
    [updateInspectionAndSync]
  )

  const handleToggleFreeze = useCallback(() => {
    if (!inspection) return
    const nextFrozen = !inspection.isFrozen
    const latest = !nextFrozen
      ? aircraft.find((a) => a.hex === inspection.hex) ?? inspection.snapshot
      : inspection.snapshot
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false })
    updateInspectionAndSync({
      hex: inspection.hex,
      isFrozen: nextFrozen,
      timestampLabel: stamp,
      snapshot: {
        ...latest,
        trail: [...latest.trail],
      },
    })
  }, [aircraft, inspection, updateInspectionAndSync])

  const cycleCorridorMode = useCallback(() => {
    setCorridorMode((prev) =>
      prev === 'auto' ? '27' : prev === '27' ? '09' : prev === '09' ? 'off' : 'auto'
    )
  }, [])

  const cycleTrafficFilter = useCallback(() => {
    setTrafficFilter((prev) =>
      prev === 'all'
        ? 'terminal'
        : prev === 'terminal'
          ? 'ils'
          : prev === 'ils'
            ? 'heavies'
            : 'all'
    )
  }, [])

  const cycleReliefLevel = useCallback(() => {
    setReliefLevel((prev) => (prev === 4 ? 8 : prev === 8 ? 0 : 4))
  }, [])

  const cycleDeckTilt = useCallback(() => {
    setDeckTiltDeg((prev) => (prev === 0 ? 18 : prev === 18 ? 32 : 0))
  }, [])

  const handleOpenPopOutCompanion = useCallback(() => {
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'companion')
    window.open(url.toString(), 'sfd_companion_board', 'width=500,height=860')
  }, [])

  const requestSpatialMode = useCallback(async (targetMode: SpatialViewMode, enterImmersiveXr: boolean) => {
    setViewMode(targetMode)
    setXrNotice(null)

    const currentSession = xrStore.getState().session
    const currentXrMode = xrStore.getState().mode

    if (currentSession) {
      const desiredXrMode: XRSessionMode = targetMode === 'passthrough' ? 'immersive-ar' : 'immersive-vr'
      if (enterImmersiveXr && currentXrMode && currentXrMode !== desiredXrMode && navigator.xr) {
        try {
          const supported = await navigator.xr.isSessionSupported(desiredXrMode)
          if (supported) {
            await currentSession.end()
            if (targetMode === 'passthrough') {
              await xrStore.enterAR()
            } else {
              await xrStore.enterVR()
            }
          }
        } catch {
          // Stay in active session with dome / transparency toggled
        }
      }
      return
    }

    if (!enterImmersiveXr) return

    if (!navigator.xr && !enableDesktopEmulator) {
      setXrNotice(
        targetMode === 'passthrough'
          ? 'Windowed Passthrough preview • Open https://<your-PC-LAN-IP>:5173 on Meta Quest 3 Browser for full AR'
          : 'Windowed VR Dome active • Open https://<your-PC-LAN-IP>:5173 on Meta Quest 3 Browser for full VR'
      )
      return
    }

    try {
      if (targetMode === 'passthrough') {
        const arSupported = enableDesktopEmulator
          ? true
          : (await navigator.xr?.isSessionSupported('immersive-ar')) ?? false
        if (arSupported) {
          await xrStore.enterAR()
        } else {
          setXrNotice('Full Immersive-AR unavailable • Running in side-by-side Windowed Panel mode')
        }
      } else {
        const vrSupported = enableDesktopEmulator
          ? true
          : (await navigator.xr?.isSessionSupported('immersive-vr')) ?? false
        if (vrSupported) {
          await xrStore.enterVR()
        } else {
          setXrNotice('Full Immersive-VR unavailable • Showing VR star/grid dome in Windowed Panel mode')
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebXR session declined'
      setXrNotice(`Running in Windowed Mode (${msg})`)
    }
  }, [])

  const localFrontOffsetZ = DIORAMA_RADIUS_M + 0.058
  const deckTiltRad = THREE.MathUtils.degToRad(deckTiltDeg)

  return (
    <div
      className={`app-shell ${viewMode === 'passthrough' ? 'mode-passthrough' : 'mode-vr'} ${showSidebar && !xrActive ? 'with-sidebar' : ''}`}
    >
      <div className="radar-stage">
        {!xrActive && (
          <header className="top-bar">
            <div className="brand-block">
              <div className="brand-kicker">SPATIAL RADAR • DEM + 2,636 OSM BUILDINGS</div>
              <h1 className="brand-title">SPATIAL FLIGHT DECK — EGLL</h1>
            </div>

            <div className="status-pills">
              <span className={`feed-pill ${sourceStatus === 'live' ? 'is-live' : 'is-sim'}`}>
                {sourceStatus === 'live' ? '● LIVE ADSB.FI' : '● SIMULATED EGLL'}
              </span>
              <span className="meta-pill">
                {`${visibleCount}/${aircraft.length} ACFT • RWY ${detectedRunwayDir} • 25 NM`}
              </span>
            </div>

            <div className="xr-actions">
              <button
                type="button"
                className={`xr-btn ${showSidebar ? 'active-ar' : ''}`}
                onClick={() => setShowSidebar((v) => !v)}
                title="Toggle side-by-side 2D Telemetry & Flight Board inside this window"
              >
                ◫ SPLIT VIEW
              </button>
              <button
                type="button"
                className="xr-btn"
                onClick={handleOpenPopOutCompanion}
                title="Open synced Telemetry & Flight Board in a separate side-by-side browser window"
              >
                ↗ POP-OUT BOARD
              </button>
              <button
                type="button"
                className={`xr-btn ${viewMode === 'passthrough' ? 'active-ar' : ''}`}
                onClick={() => void requestSpatialMode('passthrough', true)}
                title="Enter full Mixed-Reality Passthrough (AR) with native Quest interaction"
              >
                ENTER AR (FULL)
              </button>
              <button
                type="button"
                className={`xr-btn ${viewMode === 'vr' ? 'active-vr' : ''}`}
                onClick={() => void requestSpatialMode('vr', true)}
                title="Enter full Immersive VR Dome"
              >
                FULL VR
              </button>
            </div>
          </header>
        )}

        {!xrActive && xrNotice && (
          <div className="xr-toast" role="status">
            <span>{xrNotice}</span>
            <button type="button" onClick={() => setXrNotice(null)} aria-label="Dismiss notice">
              ✕
            </button>
          </div>
        )}

        {!xrActive && (
          <footer className="gesture-hint">
            <span>
              <strong>Native XR / Pointer:</strong> Tap tags for <strong>Live Track (+60s vector)</strong> • HUD cycles{' '}
              <strong>ILS Dir, Filter, DEM Relief (4x/8x), &amp; Deck Tilt (0°/18°/32°)</strong>
            </span>
            <span>
              <strong>Side-by-Side:</strong> Drag front <strong>Grab Bar</strong> to place • Drag outer rim to spin •
              Toggle <strong>SPLIT VIEW</strong> or <strong>POP-OUT BOARD</strong>
            </span>
          </footer>
        )}

        <Canvas
          gl={{
            alpha: true,
            antialias: true,
            powerPreference: 'high-performance',
          }}
          dpr={[1.5, 2.5]}
          camera={{
            position: [0, 1.33, 0.14],
            fov: 46,
            near: 0.01,
            far: 80,
          }}
        >
          <XR store={xrStore}>
            <RendererAlphaSync viewMode={viewMode} />
            <ResponsiveViewportSync />
            <NonXrOrbitControls target={dioramaPos} />

            <VrDome visible={viewMode === 'vr'} />

            <ambientLight intensity={1.15} color="#cceeff" />
            <directionalLight position={[0.6, 1.8, 0.5]} intensity={1.35} color="#e0f7ff" />
            <pointLight
              position={[dioramaPos[0], dioramaPos[1] + 0.25 * dioramaScale, dioramaPos[2]]}
              intensity={0.45}
              color="#00f0ff"
            />

            {/* Uniformly Scaled Diorama Root: Radar, Curved HUD, Grab Bar, and Telemetry Info Display scale together */}
            <Suspense fallback={null}>
              <group position={dioramaPos} rotation={[0, deckBaseYaw, 0]} scale={dioramaScale}>
                {/* Tiltable & Rotatable Holographic Radar Board (0° Flat / 18° Desk / 32° Command Tilt) */}
                <group
                  position={[0, Math.sin(deckTiltRad) * 0.09, 0]}
                  rotation={[deckTiltRad, 0, 0]}
                >
                  <group rotation={[0, dioramaYaw, 0]}>
                    <RadarPlatform
                      onRotateDelta={handleRotateDelta}
                      onScaleFactor={handleScaleFactor}
                    />
                    <TerrainAndThames reliefLevel={reliefLevel} />
                    <MergedBuildings reliefLevel={reliefLevel} />
                    <ApproachCorridors
                      mode={corridorMode}
                      detectedDir={detectedRunwayDir}
                      reliefLevel={reliefLevel}
                    />
                    <AircraftAirspace
                      aircraft={aircraft}
                      selectedHex={inspection?.hex ?? null}
                      trafficFilter={trafficFilter}
                      reliefLevel={reliefLevel}
                      showTrailsAndDrops={showTrailsAndDrops}
                      onSelectAircraft={selectAircraftLive}
                      worldTargetsRef={worldTargetsRef}
                    />
                  </group>
                </group>

                {/* User-Facing Floating Curved HUD Glass */}
                <CurvedSpatialHud
                  viewMode={viewMode}
                  xrActive={xrActive}
                  sourceStatus={sourceStatus}
                  forceSimulated={forceSimulated}
                  aircraftCount={aircraft.length}
                  visibleCount={visibleCount}
                  lastUpdatedLabel={lastUpdatedLabel}
                  corridorMode={corridorMode}
                  detectedRunwayDir={detectedRunwayDir}
                  trafficFilter={trafficFilter}
                  reliefLevel={reliefLevel}
                  deckTiltDeg={deckTiltDeg}
                  showTrailsAndDrops={showTrailsAndDrops}
                  dioramaScale={dioramaScale}
                  frontOffsetZ={localFrontOffsetZ}
                  onSelectViewMode={(mode) => void requestSpatialMode(mode, false)}
                  onExitXrToWindow={handleExitXrToWindow}
                  onSummonInFrontOfCamera={handleSummonInFrontOfCamera}
                  onCycleCorridorMode={cycleCorridorMode}
                  onCycleTrafficFilter={cycleTrafficFilter}
                  onCycleReliefLevel={cycleReliefLevel}
                  onCycleDeckTilt={cycleDeckTilt}
                  onToggleTrailsAndDrops={() => setShowTrailsAndDrops((v) => !v)}
                  onToggleForceSimulated={() => setForceSimulated((v) => !v)}
                  onScaleStep={handleScaleFactor}
                  onResetTransform={handleResetTransform}
                />

                {/* Native Pointer Grab Handle Bar */}
                <DeckGrabBar
                  dioramaPos={dioramaPos}
                  frontOffsetZ={localFrontOffsetZ}
                  onMoveDiorama={setDioramaPos}
                />

                {/* Floating 3D Live/Frozen Inspection & Telemetry Info Display */}
                {(!showSidebar || xrActive) && (
                  <TelemetryCard
                    inspection={inspection}
                    worldTargetsRef={worldTargetsRef}
                    onToggleFreeze={handleToggleFreeze}
                    onClose={() => updateInspectionAndSync(null)}
                  />
                )}
              </group>
            </Suspense>
          </XR>
        </Canvas>
      </div>

      {/* Inline Side-by-Side 2D High-DPI Telemetry & Flight Board Sidebar */}
      {!xrActive && showSidebar && (
        <FlightBoardPanel
          aircraft={aircraft}
          sourceStatus={sourceStatus}
          lastUpdatedLabel={lastUpdatedLabel}
          inspection={inspection}
          onSelectAircraft={selectAircraftLive}
          onToggleFreeze={handleToggleFreeze}
          onClearInspection={() => updateInspectionAndSync(null)}
          onPopOutWindow={handleOpenPopOutCompanion}
          onCloseSidebar={() => setShowSidebar(false)}
        />
      )}
    </div>
  )
}

export default function App() {
  if (isCompanionView) {
    return <CompanionWindowApp />
  }
  return <MainRadarApp />
}
