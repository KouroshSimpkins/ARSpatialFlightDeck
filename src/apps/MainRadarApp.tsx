import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { XR, useXR } from '@react-three/xr'
import { configureTextBuilder } from 'troika-three-text'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import type { AirportProfile } from '../types/airport'
import type { AircraftRecord, InspectionState, SpatialViewMode } from '../types/flight'
import { BUILTIN_AIRPORTS, EGLL_AIRPORT, findBuiltinAirport } from '../data/airports'
import { lookupCustomAirportByIcao } from '../services/geoDataService'
import { useAirportMapData } from '../hooks/useAirportMapData'
import { useFlightTraffic } from '../hooks/useFlightTraffic'
import { usePreferences } from '../hooks/usePreferences'
import {
  DEFAULT_DIORAMA_POS,
  DIORAMA_RADIUS_M,
  matchesTrafficFilter,
} from '../utils/aviation'
import {
  buildRunwayFlowGroups,
  detectActiveRunwayFlow,
  expandAirportRunways,
  matchApproachRunway,
} from '../utils/runwayMath'
import { createCompanionChannel, type CompanionMessage } from '../utils/companionSync'
import { enableDesktopEmulator, xrStore } from '../xr/xrStore'
import { RadarPlatform } from '../components/RadarPlatform'
import { TerrainAndThames } from '../components/TerrainAndThames'
import { MergedBuildings } from '../components/MergedBuildings'
import { ApproachCorridors } from '../components/ApproachCorridors'
import { AircraftAirspace, type AircraftWorldTarget } from '../components/AircraftAirspace'
import { CurvedSpatialHud } from '../components/CurvedSpatialHud'
import { DeckGrabBar } from '../components/DeckGrabBar'
import { TelemetryCard } from '../components/TelemetryCard'
import { VrDome } from '../components/VrDome'
import { FlightBoardPanel } from '../components/FlightBoardPanel'
import { CanvasErrorBoundary } from '../components/CanvasErrorBoundary'
import { AirportPicker } from '../components/AirportPicker'

// Configure high-density 4096px / 128px-per-glyph SDF font atlas only when 3D radar app loads
configureTextBuilder({
  defaultFontURL: '/fonts/inter-600.woff',
  sdfGlyphSize: 128,
  sdfExponent: 9,
  textureWidth: 4096,
})

const DEFAULT_DESKTOP_CAMERA_POS: [number, number, number] = [0, 1.33, 0.14]
// Curated quick-cycle airports for the 3D XR HUD button
const XR_HUD_AIRPORT_CYCLE = ['EGLL', 'KJFK', 'KSFO', 'LOWI', 'VHHH', 'RJTT', 'KLAX', 'EHAM']

function RendererAlphaSync({ viewMode }: { viewMode: SpatialViewMode }) {
  const { gl, scene } = useThree()

  useEffect(() => {
    scene.background = null
    if (viewMode === 'passthrough') {
      gl.setClearColor(new THREE.Color('#000000'), 0)
    } else {
      gl.setClearColor(new THREE.Color('#02060d'), 1)
    }
  }, [gl, scene, viewMode])

  return null
}

function WebGLContextWatcher({ onStatusNotice }: { onStatusNotice: (msg: string | null) => void }) {
  const { gl } = useThree()

  useEffect(() => {
    const canvas = gl.domElement
    const handleLost = (e: Event) => {
      e.preventDefault()
      onStatusNotice('WebGL context interrupted — attempting automatic recovery...')
    }
    const handleRestored = () => {
      onStatusNotice(null)
    }
    canvas.addEventListener('webglcontextlost', handleLost)
    canvas.addEventListener('webglcontextrestored', handleRestored)
    return () => {
      canvas.removeEventListener('webglcontextlost', handleLost)
      canvas.removeEventListener('webglcontextrestored', handleRestored)
    }
  }, [gl, onStatusNotice])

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

function NonXrOrbitControls({
  target,
  enabled,
  resetCounter,
}: {
  target: [number, number, number]
  enabled: boolean
  resetCounter: number
}) {
  const inSession = useXR((s) => s.session != null)
  const controlsRef = useRef<OrbitControlsImpl | null>(null)
  const { camera } = useThree()

  useEffect(() => {
    if (resetCounter === 0 || inSession) return
    camera.position.set(...DEFAULT_DESKTOP_CAMERA_POS)
    if (controlsRef.current) {
      controlsRef.current.target.set(...DEFAULT_DIORAMA_POS)
      controlsRef.current.update()
    }
  }, [camera, inSession, resetCounter])

  if (inSession) return null
  return (
    <OrbitControls
      ref={controlsRef}
      target={target}
      enabled={enabled}
      enableDamping
      dampingFactor={0.07}
      minDistance={0.14}
      maxDistance={2.2}
      maxPolarAngle={Math.PI * 0.52}
    />
  )
}

export default function MainRadarApp() {
  const [prefs, setPrefs] = usePreferences()
  const {
    airportIcao,
    reliefLevel,
    trafficFilter,
    corridorMode,
    deckTiltDeg,
    showTrailsAndDrops,
    showGroundTraffic,
    showSidebar,
    colorMode,
  } = prefs

  // Resolve initial airport from ?airport= URL param or saved preference (async OSM lookup if custom ICAO)
  const [airport, setAirport] = useState<AirportProfile>(() => {
    const urlCode =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('airport')
        : null
    const desired = urlCode || airportIcao
    return findBuiltinAirport(desired) ?? EGLL_AIRPORT
  })

  useEffect(() => {
    const urlCode =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('airport')
        : null
    const desired = (urlCode || airportIcao || 'EGLL').trim().toUpperCase()
    if (desired === airport.icao || findBuiltinAirport(desired)) return

    let cancelled = false
    void lookupCustomAirportByIcao(desired).then((resolved) => {
      if (!cancelled && resolved) {
        setAirport(resolved)
      }
    })
    return () => {
      cancelled = true
    }
  }, [airport.icao, airportIcao])

  const { mapData, isLoadingMap } = useAirportMapData(airport)
  const approaches = useMemo(() => expandAirportRunways(airport), [airport])
  const flowGroups = useMemo(() => buildRunwayFlowGroups(approaches), [approaches])

  const [viewMode, setViewMode] = useState<SpatialViewMode>('passthrough')
  const [forceSimulated, setForceSimulated] = useState(false)

  // Committed spatial transform state; active drags mutate Three.js group refs directly (0 React re-renders/frame)
  const [dioramaYaw, setDioramaYaw] = useState(0)
  const [dioramaScale, setDioramaScale] = useState(1.0)
  const [dioramaPos, setDioramaPos] = useState<[number, number, number]>(DEFAULT_DIORAMA_POS)
  const [deckBaseYaw, setDeckBaseYaw] = useState(0)
  const [cameraResetCounter, setCameraResetCounter] = useState(0)
  const [isDraggingDeck, setIsDraggingDeck] = useState(false)

  const dioramaRootRef = useRef<THREE.Group>(null)
  const dioramaYawGroupRef = useRef<THREE.Group>(null)
  const livePosRef = useRef<[number, number, number]>(DEFAULT_DIORAMA_POS)
  const liveYawRef = useRef(0)
  const liveScaleRef = useRef(1.0)

  const [inspection, setInspection] = useState<InspectionState | null>(null)
  const [xrActive, setXrActive] = useState(false)
  const [xrNotice, setXrNotice] = useState<string | null>(null)

  useEffect(() => {
    document.title = `Spatial Flight Deck — ${airport.icao} ${airport.name}`
  }, [airport.icao, airport.name])

  useEffect(() => {
    livePosRef.current = dioramaPos
    liveYawRef.current = dioramaYaw
    liveScaleRef.current = dioramaScale
  }, [dioramaPos, dioramaScale, dioramaYaw])

  const { aircraft, sourceStatus, lastUpdatedLabel, fallbackReason } = useFlightTraffic(
    forceSimulated,
    true,
    airport
  )
  const detectedFlowId = useMemo(
    () => detectActiveRunwayFlow(aircraft, airport, flowGroups),
    [aircraft, airport, flowGroups]
  )
  const isAlignedApproach = useCallback(
    (ac: AircraftRecord) => matchApproachRunway(ac, airport, approaches) !== null,
    [airport, approaches]
  )
  const visibleCount = useMemo(
    () =>
      aircraft.filter(
        (ac) =>
          ac.hex === inspection?.hex ||
          matchesTrafficFilter(ac, trafficFilter, airport, isAlignedApproach, showGroundTraffic)
      ).length,
    [aircraft, airport, inspection?.hex, isAlignedApproach, showGroundTraffic, trafficFilter]
  )
  const isInspectedInRange = useMemo(
    () => (inspection ? aircraft.some((a) => a.hex === inspection.hex) : false),
    [aircraft, inspection]
  )

  const worldTargetsRef = useRef<Map<string, AircraftWorldTarget>>(new Map())
  const channelRef = useRef<BroadcastChannel | null>(null)
  const latestTrafficRef = useRef({ airport, aircraft, sourceStatus, lastUpdatedLabel, fallbackReason, inspection })
  latestTrafficRef.current = { airport, aircraft, sourceStatus, lastUpdatedLabel, fallbackReason, inspection }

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
          airport: cur.airport,
          aircraft: cur.aircraft,
          sourceStatus: cur.sourceStatus,
          lastUpdatedLabel: cur.lastUpdatedLabel,
          fallbackReason: cur.fallbackReason,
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

  const handleSelectAirport = useCallback(
    (next: AirportProfile) => {
      if (next.icao === airport.icao) return
      setAirport(next)
      setPrefs((p) => ({ ...p, airportIcao: next.icao, corridorMode: 'auto' }))
      updateInspectionAndSync(null)
      worldTargetsRef.current.clear()

      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href)
        if (next.icao === 'EGLL') {
          url.searchParams.delete('airport')
        } else {
          url.searchParams.set('airport', next.icao)
        }
        window.history.replaceState({}, '', url.toString())
      }
    },
    [airport.icao, setPrefs, updateInspectionAndSync]
  )

  const handleCycleAirport = useCallback(() => {
    const idx = XR_HUD_AIRPORT_CYCLE.indexOf(airport.icao)
    const nextCode = XR_HUD_AIRPORT_CYCLE[(idx + 1) % XR_HUD_AIRPORT_CYCLE.length]
    const nextApt = findBuiltinAirport(nextCode) ?? BUILTIN_AIRPORTS[0]
    handleSelectAirport(nextApt)
  }, [airport.icao, handleSelectAirport])

  // Auto-update telemetry every 2.5s when in LIVE TRACK mode (isFrozen === false)
  useEffect(() => {
    channelRef.current?.postMessage({
      type: 'TRAFFIC_STATE',
      airport,
      aircraft,
      sourceStatus,
      lastUpdatedLabel,
      fallbackReason,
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
  }, [aircraft, airport, fallbackReason, inspection, lastUpdatedLabel, sourceStatus, updateInspectionAndSync])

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
    liveYawRef.current += deltaYawRad
    if (dioramaYawGroupRef.current) {
      dioramaYawGroupRef.current.rotation.y = liveYawRef.current
    } else {
      setDioramaYaw(liveYawRef.current)
    }
  }, [])

  const handleScaleFactor = useCallback((factor: number) => {
    const clamped = THREE.MathUtils.clamp(liveScaleRef.current * factor, 0.55, 2.85)
    liveScaleRef.current = clamped
    if (dioramaRootRef.current) {
      dioramaRootRef.current.scale.setScalar(clamped)
    }
    setDioramaScale(clamped)
  }, [])

  const handleRimScaleFactor = useCallback((factor: number) => {
    const clamped = THREE.MathUtils.clamp(liveScaleRef.current * factor, 0.55, 2.85)
    liveScaleRef.current = clamped
    if (dioramaRootRef.current) {
      dioramaRootRef.current.scale.setScalar(clamped)
    }
  }, [])

  const handleDragStateChange = useCallback((dragging: boolean) => {
    setIsDraggingDeck(dragging)
    if (!dragging) {
      setDioramaYaw(liveYawRef.current)
      setDioramaScale(liveScaleRef.current)
    }
  }, [])

  const getCurrentDioramaPos = useCallback(() => livePosRef.current, [])

  const handleMoveDiorama = useCallback((nextPos: [number, number, number], isFinal: boolean) => {
    livePosRef.current = nextPos
    if (dioramaRootRef.current) {
      dioramaRootRef.current.position.set(nextPos[0], nextPos[1], nextPos[2])
    }
    if (isFinal) {
      setDioramaPos(nextPos)
    }
  }, [])

  const handleSummonInFrontOfCamera = useCallback(
    (camPos: THREE.Vector3, camQuat: THREE.Quaternion) => {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camQuat)
      forward.y = 0
      if (forward.lengthSq() < 0.001) forward.set(0, 0, -1)
      forward.normalize()

      const dist = 0.48 * Math.max(0.85, Math.min(liveScaleRef.current, 1.6))
      const targetX = camPos.x + forward.x * dist
      const targetZ = camPos.z + forward.z * dist
      const targetY = THREE.MathUtils.clamp(camPos.y - 0.28, 0.45, 1.45)

      const nextPos: [number, number, number] = [targetX, targetY, targetZ]
      livePosRef.current = nextPos
      setDioramaPos(nextPos)
      setDeckBaseYaw(Math.atan2(-forward.x, -forward.z))
    },
    []
  )

  const handleResetTransform = useCallback(() => {
    liveYawRef.current = 0
    liveScaleRef.current = 1.0
    livePosRef.current = DEFAULT_DIORAMA_POS
    setDioramaYaw(0)
    setDeckBaseYaw(0)
    setDioramaScale(1.0)
    setPrefs((p) => ({ ...p, deckTiltDeg: 0 }))
    setDioramaPos(DEFAULT_DIORAMA_POS)
    setCameraResetCounter((c) => c + 1)
  }, [setPrefs])

  const handleExitXrToWindow = useCallback(() => {
    void xrStore.getState().session?.end()
  }, [])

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key === 'Escape' && inspection) {
        updateInspectionAndSync(null)
      } else if (e.key === ' ' && inspection) {
        e.preventDefault()
        handleToggleFreeze()
      } else if (e.key === 's' || e.key === 'S') {
        setPrefs((p) => ({ ...p, showSidebar: !p.showSidebar }))
      } else if (e.key === 'r' || e.key === 'R') {
        handleResetTransform()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleResetTransform, handleToggleFreeze, inspection, setPrefs, updateInspectionAndSync])

  const cycleCorridorMode = useCallback(() => {
    const options = ['auto', ...flowGroups.map((g) => g.id), 'off']
    setPrefs((p) => {
      const curIdx = options.indexOf(p.corridorMode)
      const nextMode = options[(curIdx + 1) % options.length]
      return { ...p, corridorMode: nextMode }
    })
  }, [flowGroups, setPrefs])

  const cycleTrafficFilter = useCallback(() => {
    setPrefs((p) => ({
      ...p,
      trafficFilter:
        p.trafficFilter === 'all'
          ? 'terminal'
          : p.trafficFilter === 'terminal'
            ? 'ils'
            : p.trafficFilter === 'ils'
              ? 'heavies'
              : 'all',
    }))
  }, [setPrefs])

  const cycleReliefLevel = useCallback(() => {
    setPrefs((p) => ({
      ...p,
      reliefLevel: p.reliefLevel === 4 ? 8 : p.reliefLevel === 8 ? 0 : 4,
    }))
  }, [setPrefs])

  const cycleDeckTilt = useCallback(() => {
    setPrefs((p) => ({
      ...p,
      deckTiltDeg: p.deckTiltDeg === 0 ? 18 : p.deckTiltDeg === 18 ? 32 : 0,
    }))
  }, [setPrefs])

  const toggleTrailsAndDrops = useCallback(() => {
    setPrefs((p) => ({ ...p, showTrailsAndDrops: !p.showTrailsAndDrops }))
  }, [setPrefs])

  const toggleGroundTraffic = useCallback(() => {
    setPrefs((p) => ({ ...p, showGroundTraffic: !p.showGroundTraffic }))
  }, [setPrefs])

  const cycleColorMode = useCallback(() => {
    setPrefs((p) => ({
      ...p,
      colorMode: p.colorMode === 'livery' ? 'phase' : p.colorMode === 'phase' ? 'cyan' : 'livery',
    }))
  }, [setPrefs])

  const handleOpenPopOutCompanion = useCallback(() => {
    const url = new URL(window.location.href)
    url.searchParams.set('view', 'companion')
    url.searchParams.set('airport', airport.icao)
    window.open(url.toString(), 'sfd_companion_board', 'width=500,height=860')
  }, [airport.icao])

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
  const buildingCountLabel =
    mapData.buildings.length > 0
      ? `${mapData.buildings.length.toLocaleString()} OSM BUILDINGS`
      : isLoadingMap
        ? 'LOADING OSM…'
        : 'LIVE TERRARIUM DEM'

  return (
    <div
      className={`app-shell ${viewMode === 'passthrough' ? 'mode-passthrough' : 'mode-vr'} ${showSidebar && !xrActive ? 'with-sidebar' : ''}`}
    >
      <div className="radar-stage">
        {!xrActive && (
          <header className="top-bar">
            <div className="brand-block">
              <div className="brand-kicker">{`SPATIAL RADAR • DEM + ${buildingCountLabel}`}</div>
              <h1 className="brand-title">{`SPATIAL FLIGHT DECK — ${airport.icao}`}</h1>
            </div>

            <div className="status-pills">
              <AirportPicker
                airport={airport}
                isLoadingMap={isLoadingMap}
                onSelectAirport={handleSelectAirport}
              />
              <span
                className={`feed-pill ${sourceStatus === 'live' ? 'is-live' : 'is-sim'}`}
                title={fallbackReason ? `Live feed unavailable: ${fallbackReason}` : undefined}
              >
                {sourceStatus === 'live'
                  ? '● LIVE ADSB.FI'
                  : fallbackReason && !forceSimulated
                    ? `● SIM FALLBACK (${fallbackReason})`
                    : `● SIMULATED ${airport.icao}`}
              </span>
              <span className="meta-pill">
                {`${visibleCount}/${aircraft.length} ACFT • RWY ${detectedFlowId} • 25 NM`}
              </span>
            </div>

            <div className="xr-actions">
              <button
                type="button"
                className={`xr-btn ${showSidebar ? 'active-ar' : ''}`}
                onClick={() => setPrefs((p) => ({ ...p, showSidebar: !p.showSidebar }))}
                title="Toggle side-by-side 2D Telemetry & Flight Board (shortcut: S)"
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
              <strong>Pointer / XR:</strong> Tap tags for <strong>Live Track (+60s vec)</strong> •{' '}
              <strong>Space</strong> Freeze • <strong>Esc</strong> Clear • <strong>S</strong> Split •{' '}
              <strong>R</strong> Reset
            </span>
            <span>
              <strong>Global Airports:</strong> Pick any hub or ICAO in the top bar (or <strong>APT</strong> on HUD) •
              Drag <strong>Grab Bar</strong> to move • Drag outer rim to spin/scale
            </span>
          </footer>
        )}

        <CanvasErrorBoundary>
          <Canvas
            gl={{
              alpha: true,
              antialias: true,
              powerPreference: 'high-performance',
            }}
            dpr={[1.25, 2.25]}
            camera={{
              position: DEFAULT_DESKTOP_CAMERA_POS,
              fov: 46,
              near: 0.01,
              far: 80,
            }}
          >
            <XR store={xrStore}>
              <RendererAlphaSync viewMode={viewMode} />
              <WebGLContextWatcher onStatusNotice={setXrNotice} />
              <ResponsiveViewportSync />
              <NonXrOrbitControls
                target={dioramaPos}
                enabled={!isDraggingDeck}
                resetCounter={cameraResetCounter}
              />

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
                <group
                  ref={dioramaRootRef}
                  position={dioramaPos}
                  rotation={[0, deckBaseYaw, 0]}
                  scale={dioramaScale}
                >
                  {/* Tiltable & Rotatable Holographic Radar Board (0° Flat / 18° Desk / 32° Command Tilt) */}
                  <group
                    position={[0, Math.sin(deckTiltRad) * 0.09, 0]}
                    rotation={[deckTiltRad, 0, 0]}
                  >
                    <group ref={dioramaYawGroupRef} rotation={[0, dioramaYaw, 0]}>
                      <RadarPlatform
                        onRotateDelta={handleRotateDelta}
                        onScaleFactor={handleRimScaleFactor}
                        onDragStateChange={handleDragStateChange}
                        onBackgroundClick={() => {
                          if (inspection) updateInspectionAndSync(null)
                        }}
                      />
                      <TerrainAndThames
                        airport={airport}
                        mapData={mapData}
                        reliefLevel={reliefLevel}
                      />
                      <MergedBuildings mapData={mapData} reliefLevel={reliefLevel} />
                      <ApproachCorridors
                        airport={airport}
                        flowGroups={flowGroups}
                        mode={corridorMode}
                        detectedFlowId={detectedFlowId}
                        dem={mapData.dem}
                        reliefLevel={reliefLevel}
                      />
                      <AircraftAirspace
                        airport={airport}
                        approaches={approaches}
                        dem={mapData.dem}
                        aircraft={aircraft}
                        selectedHex={inspection?.hex ?? null}
                        trafficFilter={trafficFilter}
                        reliefLevel={reliefLevel}
                        showTrailsAndDrops={showTrailsAndDrops}
                        showGroundTraffic={showGroundTraffic}
                        colorMode={colorMode}
                        onSelectAircraft={selectAircraftLive}
                        worldTargetsRef={worldTargetsRef}
                      />
                    </group>
                  </group>

                  {/* User-Facing Floating Curved HUD Glass */}
                  <CurvedSpatialHud
                    airport={airport}
                    isLoadingMap={isLoadingMap}
                    viewMode={viewMode}
                    xrActive={xrActive}
                    sourceStatus={sourceStatus}
                    forceSimulated={forceSimulated}
                    aircraftCount={aircraft.length}
                    visibleCount={visibleCount}
                    lastUpdatedLabel={lastUpdatedLabel}
                    corridorMode={corridorMode}
                    detectedFlowId={detectedFlowId}
                    trafficFilter={trafficFilter}
                    reliefLevel={reliefLevel}
                    deckTiltDeg={deckTiltDeg}
                    showTrailsAndDrops={showTrailsAndDrops}
                    showGroundTraffic={showGroundTraffic}
                    colorMode={colorMode}
                    dioramaScale={dioramaScale}
                    frontOffsetZ={localFrontOffsetZ}
                    onSelectViewMode={(mode) => void requestSpatialMode(mode, false)}
                    onExitXrToWindow={handleExitXrToWindow}
                    onSummonInFrontOfCamera={handleSummonInFrontOfCamera}
                    onCycleAirport={handleCycleAirport}
                    onCycleCorridorMode={cycleCorridorMode}
                    onCycleTrafficFilter={cycleTrafficFilter}
                    onCycleReliefLevel={cycleReliefLevel}
                    onCycleDeckTilt={cycleDeckTilt}
                    onToggleTrailsAndDrops={toggleTrailsAndDrops}
                    onToggleGroundTraffic={toggleGroundTraffic}
                    onCycleColorMode={cycleColorMode}
                    onToggleForceSimulated={() => setForceSimulated((v) => !v)}
                    onScaleStep={handleScaleFactor}
                    onResetTransform={handleResetTransform}
                  />

                  {/* Native Pointer Grab Handle Bar */}
                  <DeckGrabBar
                    getCurrentDioramaPos={getCurrentDioramaPos}
                    frontOffsetZ={localFrontOffsetZ}
                    onMoveDiorama={handleMoveDiorama}
                    onDragStateChange={handleDragStateChange}
                  />

                  {/* Floating 3D Live/Frozen Inspection & Telemetry Info Display */}
                  {(!showSidebar || xrActive) && (
                    <TelemetryCard
                      airport={airport}
                      approaches={approaches}
                      inspection={inspection}
                      isTargetInRange={isInspectedInRange}
                      worldTargetsRef={worldTargetsRef}
                      onToggleFreeze={handleToggleFreeze}
                      onClose={() => updateInspectionAndSync(null)}
                    />
                  )}
                </group>
              </Suspense>
            </XR>
          </Canvas>
        </CanvasErrorBoundary>
      </div>

      {/* Inline Side-by-Side 2D High-DPI Telemetry & Flight Board Sidebar */}
      {!xrActive && showSidebar && (
        <FlightBoardPanel
          airport={airport}
          approaches={approaches}
          aircraft={aircraft}
          sourceStatus={sourceStatus}
          lastUpdatedLabel={lastUpdatedLabel}
          fallbackReason={fallbackReason}
          inspection={inspection}
          onSelectAircraft={selectAircraftLive}
          onToggleFreeze={handleToggleFreeze}
          onClearInspection={() => updateInspectionAndSync(null)}
          onPopOutWindow={handleOpenPopOutCompanion}
          onCloseSidebar={() => setPrefs((p) => ({ ...p, showSidebar: false }))}
        />
      )}
    </div>
  )
}
