import type {
  AirportMapData,
  AirportProfile,
  BuildingFootprint,
  DemGridData,
  RunwayPairSpec,
  WaterPolygon,
} from '../types/airport'
import { OSM_BUILDINGS, OSM_RESERVOIRS } from '../data/londonOsmData'
import { EGLL_AIRPORT, getSecondaryAirportsForOrigin } from '../data/airports'
import { latLonToNm, nmToLatLon } from '../utils/aviation'
import { createFlatDem, getBundledLondonDem } from '../utils/terrainDem'

// Real geographic waypoints tracing the River Thames across the 25 NM Heathrow radar disc
export const THAMES_LAT_LON: [number, number][] = [
  [51.523, -0.712],
  [51.486, -0.608],
  [51.456, -0.548],
  [51.432, -0.514],
  [51.404, -0.495],
  [51.388, -0.448],
  [51.391, -0.391],
  [51.403, -0.341],
  [51.412, -0.308],
  [51.434, -0.324],
  [51.455, -0.306],
  [51.474, -0.312],
  [51.487, -0.285],
  [51.473, -0.251],
  [51.489, -0.231],
  [51.467, -0.214],
  [51.466, -0.181],
  [51.483, -0.147],
  [51.487, -0.125],
  [51.501, -0.124],
  [51.508, -0.104],
  [51.506, -0.075],
  [51.505, -0.042],
  [51.488, -0.022],
  [51.485, -0.006],
  [51.504, 0.004],
  [51.498, 0.032],
  [51.497, 0.075],
  [51.511, 0.118],
  [51.491, 0.178],
]

const IDB_NAME = 'spatial-flight-deck-geo-v1'
const IDB_STORE_MAPS = 'airport-maps'
const IDB_STORE_AIRPORTS = 'custom-airports'
const DEM_GRID_SIZE = 160
const DEM_HALF_SPAN_NM = 25.5
const TERRARIUM_ZOOM = 10
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter'

interface CachedGeoPayload {
  icao: string
  savedAtMs: number
  demGridSize: number
  demHalfSpanNm: number
  demMinM: number
  demMaxM: number
  demMeters: Float32Array
  buildings: BuildingFootprint[]
  waterPolygons: WaterPolygon[]
}

function openGeoDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(IDB_STORE_MAPS)) {
          db.createObjectStore(IDB_STORE_MAPS, { keyPath: 'icao' })
        }
        if (!db.objectStoreNames.contains(IDB_STORE_AIRPORTS)) {
          db.createObjectStore(IDB_STORE_AIRPORTS, { keyPath: 'icao' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openGeoDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly')
      const req = tx.objectStore(storeName).get(key)
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openGeoDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite')
      tx.objectStore(storeName).put(value)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export function getBundledLondonMapData(): AirportMapData {
  return {
    icao: EGLL_AIRPORT.icao,
    dem: getBundledLondonDem(),
    buildings: OSM_BUILDINGS,
    waterPolygons: OSM_RESERVOIRS,
    riverLines: [THAMES_LAT_LON],
    includeLondonLandmarks: true,
    secondaryAirports: getSecondaryAirportsForOrigin(EGLL_AIRPORT),
    source: 'bundled',
  }
}

export function createPlaceholderMapData(airport: AirportProfile): AirportMapData {
  return {
    icao: airport.icao,
    dem: createFlatDem(airport.elevationFt * 0.3048),
    buildings: [],
    waterPolygons: [],
    riverLines: [],
    includeLondonLandmarks: false,
    secondaryAirports: getSecondaryAirportsForOrigin(airport),
    source: 'loading',
  }
}

// ============================================================================
// Global AWS Open Data Terrarium Elevation Tile Loader (CORS-enabled, no key)
// ============================================================================

function latLonToTileFloat(lat: number, lon: number, zoom: number): { fx: number; fy: number } {
  const n = 2 ** zoom
  const fx = ((lon + 180) / 360) * n
  const clampedLat = Math.max(-85.05, Math.min(85.05, lat))
  const rad = (clampedLat * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  return { fx, fy }
}

async function fetchTilePixels(
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal
): Promise<Uint8ClampedArray | null> {
  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`
  try {
    const res = await fetch(url, { mode: 'cors', signal })
    if (!res.ok) return null
    const blob = await res.blob()
    if (signal?.aborted) return null
    const bmp = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 256
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bmp.close()
      return null
    }
    ctx.drawImage(bmp, 0, 0, 256, 256)
    bmp.close()
    return ctx.getImageData(0, 0, 256, 256).data
  } catch {
    return null
  }
}

export async function fetchGlobalTerrariumDem(
  airport: AirportProfile,
  signal?: AbortSignal
): Promise<DemGridData> {
  const sw = nmToLatLon(-DEM_HALF_SPAN_NM, -DEM_HALF_SPAN_NM, airport)
  const ne = nmToLatLon(DEM_HALF_SPAN_NM, DEM_HALF_SPAN_NM, airport)

  const tSW = latLonToTileFloat(sw.lat, sw.lon, TERRARIUM_ZOOM)
  const tNE = latLonToTileFloat(ne.lat, ne.lon, TERRARIUM_ZOOM)

  const nTiles = 2 ** TERRARIUM_ZOOM
  const minTx = Math.floor(Math.min(tSW.fx, tNE.fx))
  const maxTx = Math.floor(Math.max(tSW.fx, tNE.fx))
  const minTy = Math.max(0, Math.floor(Math.min(tSW.fy, tNE.fy)))
  const maxTy = Math.min(nTiles - 1, Math.floor(Math.max(tSW.fy, tNE.fy)))

  const tileData = new Map<string, Uint8ClampedArray>()
  const jobs: Promise<void>[] = []

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const wrappedTx = ((tx % nTiles) + nTiles) % nTiles
      const key = `${wrappedTx}:${ty}`
      jobs.push(
        fetchTilePixels(TERRARIUM_ZOOM, wrappedTx, ty, signal).then((pixels) => {
          if (pixels) tileData.set(key, pixels)
        })
      )
    }
  }

  await Promise.all(jobs)
  if (tileData.size === 0) {
    return createFlatDem(airport.elevationFt * 0.3048)
  }

  const meters = new Float32Array(DEM_GRID_SIZE * DEM_GRID_SIZE)
  let minM = Infinity
  let maxM = -Infinity
  const fallbackElevM = airport.elevationFt * 0.3048

  for (let iy = 0; iy < DEM_GRID_SIZE; iy++) {
    const northNm = -DEM_HALF_SPAN_NM + (iy / (DEM_GRID_SIZE - 1)) * (DEM_HALF_SPAN_NM * 2)
    for (let ix = 0; ix < DEM_GRID_SIZE; ix++) {
      const eastNm = -DEM_HALF_SPAN_NM + (ix / (DEM_GRID_SIZE - 1)) * (DEM_HALF_SPAN_NM * 2)
      const { lat, lon } = nmToLatLon(eastNm, northNm, airport)
      const { fx, fy } = latLonToTileFloat(lat, lon, TERRARIUM_ZOOM)
      const tx = ((Math.floor(fx) % nTiles) + nTiles) % nTiles
      const ty = Math.max(0, Math.min(nTiles - 1, Math.floor(fy)))
      const pixels = tileData.get(`${tx}:${ty}`)

      let elev = fallbackElevM
      if (pixels) {
        const px = Math.max(0, Math.min(255, Math.floor((fx - Math.floor(fx)) * 256)))
        const py = Math.max(0, Math.min(255, Math.floor((fy - Math.floor(fy)) * 256)))
        const idx = (py * 256 + px) * 4
        const r = pixels[idx]
        const g = pixels[idx + 1]
        const b = pixels[idx + 2]
        elev = r * 256 + g + b / 256 - 32768
      }

      meters[iy * DEM_GRID_SIZE + ix] = elev
      if (elev < minM) minM = elev
      if (elev > maxM) maxM = elev
    }
  }

  if (!Number.isFinite(minM) || !Number.isFinite(maxM)) {
    minM = 0
    maxM = 280
  }

  return {
    gridSize: DEM_GRID_SIZE,
    halfSpanNm: DEM_HALF_SPAN_NM,
    minM,
    maxM,
    meters,
  }
}

// ============================================================================
// Live Global OSM Buildings & Water Loader (Overpass API with graceful fallback)
// ============================================================================

interface OverpassElement {
  type: string
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  tags?: Record<string, string>
  geometry?: { lat: number; lon: number }[]
}

interface OverpassResponse {
  elements?: OverpassElement[]
}

function simplifyRing(pts: [number, number][], maxVerts = 22): [number, number][] {
  if (pts.length <= maxVerts) return pts
  const step = pts.length / maxVerts
  const out: [number, number][] = []
  for (let i = 0; i < maxVerts; i++) {
    out.push(pts[Math.floor(i * step)])
  }
  return out
}

function parseBuildingHeightM(tags?: Record<string, string>): number {
  if (!tags) return 18
  if (tags.height) {
    const m = parseFloat(tags.height.replace(/[^\d.]/g, ''))
    if (Number.isFinite(m) && m > 3) return Math.min(m, 900)
  }
  if (tags['building:levels']) {
    const lvls = parseFloat(tags['building:levels'])
    if (Number.isFinite(lvls) && lvls > 0) return Math.min(lvls * 3.6, 600)
  }
  if (tags.aeroway === 'terminal' || tags.aeroway === 'hangar') return 18
  return 36
}

export async function fetchGlobalOsmFeatures(
  airport: AirportProfile,
  signal?: AbortSignal
): Promise<{ buildings: BuildingFootprint[]; waterPolygons: WaterPolygon[] }> {
  const latStr = airport.lat.toFixed(4)
  const lonStr = airport.lon.toFixed(4)

  // Compact query: airport terminals (5 km), tall towers >45m / 12+ floors (24 km), notable water polygons (22 km)
  const query = `
[out:json][timeout:12];
(
  way["aeroway"="terminal"](around:5500,${latStr},${lonStr});
  way["aeroway"="control_tower"](around:5500,${latStr},${lonStr});
  way["building"]["height"](around:24000,${latStr},${lonStr});
  way["building"]["building:levels"~"^(1[2-9]|[2-9][0-9]|1[0-9]{2})$"](around:24000,${latStr},${lonStr});
  way["natural"="water"](around:22000,${latStr},${lonStr});
);
out geom qt 1800;
`.trim()

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timeoutId = window.setTimeout(() => controller.abort(), 13000)

  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: controller.signal,
    })
    if (!res.ok) return { buildings: [], waterPolygons: [] }
    const json = (await res.json()) as OverpassResponse
    const elements = json.elements ?? []

    const buildings: BuildingFootprint[] = []
    const waterPolygons: WaterPolygon[] = []

    for (const el of elements) {
      if (!el.geometry || el.geometry.length < 3) continue
      const tags = el.tags ?? {}

      const ring: [number, number][] = []
      for (let i = 0; i < el.geometry.length; i++) {
        const g = el.geometry[i]
        const { eastNm, northNm } = latLonToNm(g.lat, g.lon, airport)
        ring.push([eastNm, northNm])
      }
      // Remove duplicate closing point
      if (ring.length > 3) {
        const first = ring[0]
        const last = ring[ring.length - 1]
        if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4) {
          ring.pop()
        }
      }
      if (ring.length < 3) continue

      if (tags.natural === 'water') {
        // Keep only non-trivial water polygons (> 0.04 NM span) to avoid tiny garden ponds
        let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity
        for (const [e, n] of ring) {
          if (e < minE) minE = e
          if (e > maxE) maxE = e
          if (n < minN) minN = n
          if (n > maxN) maxN = n
        }
        if (Math.hypot(maxE - minE, maxN - minN) >= 0.14) {
          waterPolygons.push({
            name: tags.name ?? 'Water',
            pts: simplifyRing(ring, 28),
          })
        }
        continue
      }

      const h = parseBuildingHeightM(tags)
      const isAirportStructure = tags.aeroway === 'terminal' || tags.aeroway === 'control_tower'
      if (!isAirportStructure && h < 32) continue

      buildings.push({
        h,
        lm: h >= 110 || tags.aeroway === 'control_tower' ? 1 : 0,
        pts: simplifyRing(ring, 18),
      })
    }

    // Prioritize tallest buildings & terminals, capping at 1,400 to stay locked at 90 Hz on Quest 3
    buildings.sort((a, b) => b.h - a.h)
    return {
      buildings: buildings.slice(0, 1400),
      waterPolygons: waterPolygons.slice(0, 48),
    }
  } catch {
    return { buildings: [], waterPolygons: [] }
  } finally {
    window.clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onAbort)
  }
}

export async function loadAirportMapData(
  airport: AirportProfile,
  signal?: AbortSignal,
  onPartialUpdate?: (data: AirportMapData) => void
): Promise<AirportMapData> {
  if (airport.hasBundledLondonPack) {
    return getBundledLondonMapData()
  }

  const secondaryAirports = getSecondaryAirportsForOrigin(airport)

  // 1. Check IndexedDB cache first
  const cached = await idbGet<CachedGeoPayload>(IDB_STORE_MAPS, airport.icao)
  if (cached && cached.demMeters && cached.demMeters.length === cached.demGridSize * cached.demGridSize) {
    return {
      icao: airport.icao,
      dem: {
        gridSize: cached.demGridSize,
        halfSpanNm: cached.demHalfSpanNm,
        minM: cached.demMinM,
        maxM: cached.demMaxM,
        meters: cached.demMeters instanceof Float32Array ? cached.demMeters : new Float32Array(cached.demMeters),
      },
      buildings: cached.buildings ?? [],
      waterPolygons: cached.waterPolygons ?? [],
      riverLines: [],
      includeLondonLandmarks: false,
      secondaryAirports,
      source: 'cached',
    }
  }

  // 2. Fetch Terrarium DEM and OSM buildings/water in parallel; emit DEM immediately once ready!
  const demPromise = fetchGlobalTerrariumDem(airport, signal)
  const osmPromise = fetchGlobalOsmFeatures(airport, signal)

  const dem = await demPromise
  if (signal?.aborted) {
    return createPlaceholderMapData(airport)
  }

  const demOnlyData: AirportMapData = {
    icao: airport.icao,
    dem,
    buildings: [],
    waterPolygons: [],
    riverLines: [],
    includeLondonLandmarks: false,
    secondaryAirports,
    source: 'live',
  }
  onPartialUpdate?.(demOnlyData)

  const osm = await osmPromise
  if (signal?.aborted) return demOnlyData

  const fullData: AirportMapData = {
    ...demOnlyData,
    buildings: osm.buildings,
    waterPolygons: osm.waterPolygons,
    source: 'live',
  }

  // Persist to IndexedDB for instant subsequent switches
  void idbPut<CachedGeoPayload>(IDB_STORE_MAPS, {
    icao: airport.icao,
    savedAtMs: Date.now(),
    demGridSize: dem.gridSize,
    demHalfSpanNm: dem.halfSpanNm,
    demMinM: dem.minM,
    demMaxM: dem.maxM,
    demMeters: dem.meters,
    buildings: osm.buildings,
    waterPolygons: osm.waterPolygons,
  })

  return fullData
}

// ============================================================================
// Arbitrary ICAO Airport Lookup (Any Airport on Earth via Overpass + Cache)
// ============================================================================

function parseRunwayIdents(ref?: string, headingDeg = 90): [string, string] {
  if (ref) {
    const parts = ref.split(/[/\- ]+/).map((p) => p.trim().toUpperCase()).filter(Boolean)
    if (parts.length >= 2) {
      return [parts[0], parts[1]]
    }
  }
  const lowNum = Math.max(1, Math.min(18, Math.round((((headingDeg % 180) + 180) % 180) / 10) || 18))
  const highNum = lowNum + 18
  return [String(lowNum).padStart(2, '0'), String(highNum).padStart(2, '0')]
}

export async function lookupCustomAirportByIcao(rawIcao: string): Promise<AirportProfile | null> {
  const icao = rawIcao.trim().toUpperCase()
  if (!/^[A-Z0-9]{3,4}$/.test(icao)) return null

  const cached = await idbGet<AirportProfile>(IDB_STORE_AIRPORTS, icao)
  if (cached) return cached

  const query = `
[out:json][timeout:12];
(
  nwr["icao"="${icao}"]["aeroway"="aerodrome"];
  nwr["iata"="${icao}"]["aeroway"="aerodrome"];
)->.apt;
.apt out center tags 1;
way["aeroway"="runway"](around.apt:5500);
out geom tags 16;
`.trim()

  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), 13000)

  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: controller.signal,
    })
    if (!res.ok) return null
    const json = (await res.json()) as OverpassResponse
    const elements = json.elements ?? []

    const aptEl = elements.find((e) => e.tags?.aeroway === 'aerodrome')
    if (!aptEl) return null

    const lat = aptEl.lat ?? aptEl.center?.lat
    const lon = aptEl.lon ?? aptEl.center?.lon
    if (typeof lat !== 'number' || typeof lon !== 'number') return null

    const tags = aptEl.tags ?? {}
    const resolvedIcao = (tags.icao ?? icao).toUpperCase()
    const resolvedIata = (tags.iata ?? '').toUpperCase()
    const eleM = tags.ele ? parseFloat(tags.ele) : 0
    const elevationFt = Number.isFinite(eleM) ? Math.round(eleM * 3.28084) : 100

    const origin = { lat, lon, elevationFt }
    const runways: RunwayPairSpec[] = []
    const seenRefs = new Set<string>()

    for (const el of elements) {
      if (el.tags?.aeroway !== 'runway' || !el.geometry || el.geometry.length < 2) continue
      const p0 = el.geometry[0]
      const p1 = el.geometry[el.geometry.length - 1]
      const a = latLonToNm(p0.lat, p0.lon, origin)
      const b = latLonToNm(p1.lat, p1.lon, origin)
      const dE = b.eastNm - a.eastNm
      const dN = b.northNm - a.northNm
      const lengthNm = Math.hypot(dE, dN)
      if (lengthNm < 0.35) continue

      let hdg = ((Math.atan2(dE, dN) * 180) / Math.PI + 360) % 360
      // Normalize heading to [0, 180) so lowIdent is the low runway number (01..18)
      if (hdg >= 180) hdg -= 180

      const [lowIdent, highIdent] = parseRunwayIdents(el.tags.ref, hdg)
      const id = `${lowIdent}/${highIdent}`
      if (seenRefs.has(id)) continue
      seenRefs.add(id)

      runways.push({
        id,
        lowIdent,
        highIdent,
        centerLat: (p0.lat + p1.lat) * 0.5,
        centerLon: (p0.lon + p1.lon) * 0.5,
        headingDeg: Math.round(hdg),
        lengthNm: Number(lengthNm.toFixed(2)),
      })
    }

    if (runways.length === 0) {
      runways.push({
        id: '09/27',
        lowIdent: '09',
        highIdent: '27',
        centerLat: lat,
        centerLon: lon,
        headingDeg: 90,
        lengthNm: 1.4,
      })
    }

    const profile: AirportProfile = {
      icao: resolvedIcao,
      iata: resolvedIata,
      name: tags.name ?? `${resolvedIcao} Airport`,
      city: tags['addr:city'] ?? tags.name?.split(' ')[0] ?? resolvedIcao,
      country: tags['addr:country'] ?? 'Global',
      lat,
      lon,
      elevationFt,
      runways: runways.slice(0, 8),
    }

    await idbPut(IDB_STORE_AIRPORTS, profile)
    return profile
  } catch {
    return null
  } finally {
    window.clearTimeout(timeoutId)
  }
}
