# Spatial Flight Deck — Global Airports (WebXR for Meta Quest 3)

A tabletop mixed-reality radar diorama defaulting to **London Heathrow (EGLL)** and switchable to **any airport worldwide**. It shows live air traffic from [adsb.fi](https://adsb.fi) within 25 NM on real 3D terrain, with OpenStreetMap buildings, generalized ILS approach corridors and an inspectable 3D aircraft for each flight.

It runs in a normal browser window (desktop or Quest Browser panel). You can also switch it into full **Passthrough AR** or **Immersive VR** on a Meta Quest 3.

---

## Features

### Live traffic
- Polls `opendata.adsb.fi/api/v3/lat/51.4700/lon/-0.4543/dist/25` every **2.5 s**. Positions are dead-reckoned between polls for smooth 90 Hz motion.
- Switches automatically to a **simulated Heathrow traffic loop** (ILS streams, departures, holds, overflights) if the feed is unreachable or returns no aircraft. You can also force it from the HUD (`LIVE` / `SIM`).
- Each aircraft type gets one of six procedural silhouettes, rendered with GPU instancing:

  | Class | ICAO types (examples) |
  |---|---|
  | Super / Heavy Quad | `A388`, `B744`, `B748` |
  | Widebody Twin | `B788/9/X`, `A359`, `A35K`, `B772`, `B77W`, `A332/3/9` |
  | Narrowbody Jet | `A320/1`, `A20N`, `A21N`, `B737/8/9`, `B38M`, `BCS1/3` |
  | Regional Jet | `E190`, `E195`, `CRJ2/7/9` |
  | Turboprop | `DH8D`, `AT72`, `AT45` |
  | Default | Everything else (generic delta jet) |

- Every aircraft has a 3D text tag (`CALLSIGN • TYPE • FL###`), a cyan dashed drop-line to the ground and a fading 30-second trail.
- When aircraft are close together (e.g. queued on final approach), their tags stagger across three heights so they don't overlap.

### Terrain, map and buildings
- **Real elevation:** a 160×160 elevation grid baked into the repo. Relief toggles between `FLAT` / `4X` / `8X` and is shaded by height. 50 m contour lines are generated from the same data.
- **Water:** the River Thames plus 21 West London / Thames Valley reservoirs from OpenStreetMap.
- **Buildings:** 2,636 real OSM footprints (the full Heathrow campus, Windsor Castle and London buildings over about 30 m). Sculpted versions of The Shard, the Gherkin, the Cheesegrater, the Walkie-Talkie, One Canada Square, the Wembley arch and the Heathrow ATC tower are added on top. All of it renders in **one draw call**.
- **Airspace references:** Heathrow's four holding stacks (`BNN`, `LAM`, `BIG`, `OCK`) and nearby airports (`EGLC`, `EGKK`, `EGWU`, `EGLF`, `EGKB`).
- **ILS corridors:** green 3° glidepath funnels. In `AUTO` mode the app picks **27L/27R** (westerly) or **09L/09R** (easterly) based on live approach traffic. You can also select a direction manually or turn the corridors off.

### Inspection
- Tap or pinch an aircraft to open a floating 3D **telemetry card**. It shows:
  - callsign and operator
  - aircraft type and registration
  - altitude and ground speed
  - heading and vertical rate
  - range and bearing from EGLL
  - origin and destination
- The card **live-tracks** by default and draws a **60-second predicted path** ahead of the aircraft. Use `FREEZE` / `GO LIVE` to pause or resume updates.
- **Split view** docks a 2D flight board and inspector next to the 3D scene. **Pop-out board** opens the same panel in a second window (`?view=companion`), synced with the main window over `BroadcastChannel`.

### Spatial controls (native WebXR pointers)
All interaction uses `@react-three/xr`'s built-in hand rays, fingertip poke and controller pointers. A mouse works the same way on desktop.

| Action | How |
|---|---|
| Inspect aircraft | Point and pinch (or poke) its tag |
| Move the deck | Drag the cyan **grab bar** below the HUD |
| Rotate | Drag the outer degree rim with one pointer |
| Scale + rotate | Drag the rim with two pointers, or use `SCALE − / +` |
| Tilt the deck | `TILT: 0° / 18° / 32°` |
| Switch AR / VR | `PASSTHROUGH` / `FULL VR` on the HUD |
| Return to the browser window | `EXIT -> WIN` (inside XR) |

Terrain relief, tilt, traffic filter, ILS mode, trails and split view are saved in `localStorage`.

---

## Tech stack
- **React 19 + TypeScript + Vite 7**
- **Three.js**, **React Three Fiber**, **drei** (Troika SDF text)
- **@react-three/xr v6**: `immersive-ar` / `immersive-vr`, native hand and controller input
- **@vitejs/plugin-basic-ssl**: local HTTPS (WebXR requires a secure context)

---

## Getting started

### Prerequisites
- Node.js 20+ (developed on Node 24)
- A Meta Quest 3 on the same network, for AR/VR

> [!NOTE]
> On Windows PowerShell with script execution disabled, use `npm.cmd` instead of `npm`.

### Install and run
```bash
npm install
npm run dev
```

The dev server listens on all interfaces over **HTTPS**, using a self-signed certificate that is generated and cached automatically:

```
https://localhost:5173/
https://<your-LAN-IP>:5173/
```

The dev server also proxies `/api/adsb/*` to `https://opendata.adsb.fi/api/*`, which avoids browser CORS blocks.

### Open on Meta Quest 3
1. Connect the headset to the same Wi-Fi (or Tailscale network) as your PC.
2. In **Meta Quest Browser**, open `https://<your-LAN-IP>:5173/`.
3. Accept the self-signed certificate warning (**Advanced → Proceed**).
4. The app runs as a normal browser panel. Tap **ENTER AR (FULL)** or **FULL VR** for an immersive session.

> [!TIP]
> If the headset can't connect, allow inbound TCP **5173** on *Private* networks in Windows Defender Firewall.

### Other scripts
```bash
npm run build     # type-check (tsc -b) and production bundle to dist/
npm run preview   # serve the production build (HTTPS, port 4173, with the same proxy)
npm test          # run Vitest unit tests
```

### URL parameters
| Param | Effect |
|---|---|
| `?airport=KSFO` | Opens directly centered on any built-in or custom ICAO airport (e.g. `KJFK`, `LOWI`, `VHHH`, `KSEA`) |
| `?view=companion` | Opens the standalone 2D flight board / inspector window |
| `?emulate` | Enables the built-in Meta Quest 3 WebXR emulator (desktop testing) |

---

## Project structure
```
src/
├── App.tsx                     # Lazy router between 3D radar and 2D companion window
├── main.tsx                    # React root entry point
├── style.css                   # 2D overlay, split sidebar and flight board styles
├── apps/
│   ├── MainRadarApp.tsx        # Main 3D/WebXR radar app, drag/orbit sync, shortcuts
│   └── CompanionApp.tsx        # Standalone 2D companion window (zero Three.js payload)
├── xr/
│   └── xrStore.ts              # Shared @react-three/xr store config
├── components/
│   ├── AirportPicker.tsx       # Searchable global airport picker + live ICAO lookup
│   ├── CanvasErrorBoundary.tsx # WebGL / React error boundary recovery UI
│   ├── RadarPlatform.tsx       # Glass base, range rings, bearing ticks, sweep, rim drag
│   ├── TerrainAndThames.tsx    # DEM relief, adaptive contours, water, holds, runways, airports
│   ├── MergedBuildings.tsx     # Deduplicated OSM extrusions + sculpted landmarks (1 draw call)
│   ├── ApproachCorridors.tsx   # Generalized multi-runway ILS funnels with auto-detection
│   ├── AircraftAirspace.tsx    # Instanced aircraft, phase coloring, trails, tags, 60s vector
│   ├── TelemetryCard.tsx       # 3D live/frozen inspection card with camera-side anchoring
│   ├── CurvedSpatialHud.tsx    # Curved HUD control panel (+ XR airport quick-cycle)
│   ├── DeckGrabBar.tsx         # Grab bar for moving the deck (camera-relative bounds)
│   ├── FlightBoardPanel.tsx    # 2D flight strips + inspector (sidebar / pop-out)
│   └── VrDome.tsx              # Starfield / grid dome for VR mode
├── data/
│   ├── airports.ts             # 20 curated global airports + regional nearby fields
│   ├── liveries.ts             # 60+ real-world airline multi-zone livery palettes
│   ├── londonDem.ts            # Baked 160×160 elevation grid (Int16, base64)
│   └── londonOsmData.ts        # Baked OSM building + reservoir footprints
├── hooks/
│   ├── useAirportMapData.ts    # Bundled EGLL or live Terrarium DEM + OSM loader
│   ├── useFlightTraffic.ts     # Sequential polling, failure backoff, simulator fallback
│   └── usePreferences.ts       # localStorage preference persistence
├── services/
│   ├── adsbService.ts          # Global adsb.fi client, normalization, procedural simulator
│   └── geoDataService.ts       # Live Terrarium DEM tiles, Overpass OSM & ICAO lookup + IDB cache
├── utils/
│   ├── aviation.ts             # Origin-relative projection, filters, type & operator matching
│   ├── runwayMath.ts           # Generalized runway approaches, flow groups & ILS detection
│   ├── terrainDem.ts           # DEM decoding, bilinear sampling, adaptive alpine relief curve
│   ├── aircraftGeometries.ts   # Smooth LatheGeometry aircraft meshes with part-zone tags
│   ├── liveryMaterial.ts       # Instanced PBR multi-zone airline livery shader patch
│   └── companionSync.ts        # BroadcastChannel message types
└── types/                      # Shared airport, flight & Troika typings
public/fonts/inter-600.woff     # Self-hosted font for offline SDF text
```

### Coordinate system
- The diorama is **0.40 m across**, covering **25 NM** in each direction: 1 NM = 8 mm.
- `+X` is east and `−Z` is north, centered on EGLL (51.4700, −0.4543).
- Altitudes are mapped to height on a mild curve, so low terminal traffic stays clearly separated from the ground while FL400 sits about 15 cm up. Building heights use a matching curve, so landmarks stay below the aircraft passing over them.

---

## Performance notes (Quest 3 @ 90 Hz)
- **Buildings:** one merged `BufferGeometry` with a single edge-glow shader.
- **Aircraft:** six `InstancedMesh` buckets, one per class.
- **Trails:** one `InstancedMesh`. **Drop-lines:** one dynamic `LineSegments` buffer.
- **No DOM `<Html>` inside the 3D scene.** All in-world text is WebGL SDF.
- The XR session runs with `foveation: 0` and a framebuffer scale of about 1.15× native, for sharper text.
- The radar sweep is a single shader on one disc, with no particles.

---

## Known limitations
- **Origin and destination are mostly guesses.** The adsb.fi feed usually doesn't include routes, so for live traffic the app infers labels like "Inbound IFR → EGLL (RWY 27R)" from position, heading and vertical rate. Only simulated traffic has real route data.
- **The baked data can't currently be regenerated.** The terrain and building files under `src/data/` came from one-off bake scripts that aren't in the repo. Refreshing them means rewriting those scripts (Terrarium tiles at zoom 10, plus an Overpass query).
- **Not yet tested on a physical Quest 3.** Desktop browser testing is done; hand and pinch behavior on real hardware hasn't been checked.
- **`window.open` behavior on Quest:** on Quest Browser, the pop-out board may open as a new tab rather than a separate window.

---

## Data sources and attribution
- **Live traffic:** [adsb.fi Open Data API](https://github.com/adsbfi/opendata). Check their terms before any public or commercial deployment.
- **Buildings and reservoirs:** © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the Open Database License (ODbL).
- **Elevation:** [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) (Terrarium format), derived from SRTM and other public sources. See the registry page for source attributions.
- **Font:** [Inter](https://rsms.me/inter/) by Rasmus Andersson, SIL Open Font License 1.1.

> [!IMPORTANT]
> This is a visualization toy, **not** an aviation tool. ADS-B coverage is incomplete, positions are interpolated, and none of it should be used for navigation or operational decisions.
