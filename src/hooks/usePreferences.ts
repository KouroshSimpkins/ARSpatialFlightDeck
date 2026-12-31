import { useEffect, useState } from 'react'
import type {
  AircraftColorMode,
  CorridorRunwayMode,
  DeckTiltPreset,
  TerrainReliefLevel,
  TrafficFilterMode,
} from '../types/flight'

const PREFS_STORAGE_KEY = 'spatial_flight_deck_prefs_v1'

export interface SavedPreferences {
  airportIcao: string
  reliefLevel: TerrainReliefLevel
  trafficFilter: TrafficFilterMode
  corridorMode: CorridorRunwayMode
  deckTiltDeg: DeckTiltPreset
  showTrailsAndDrops: boolean
  showGroundTraffic: boolean
  showSidebar: boolean
  colorMode: AircraftColorMode
}

export const DEFAULT_PREFS: SavedPreferences = {
  airportIcao: 'EGLL',
  reliefLevel: 4,
  trafficFilter: 'all',
  corridorMode: 'auto',
  deckTiltDeg: 0,
  showTrailsAndDrops: true,
  showGroundTraffic: false,
  showSidebar: false,
  colorMode: 'livery',
}

export function loadSavedPreferences(): SavedPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<SavedPreferences>
    return {
      airportIcao:
        typeof parsed.airportIcao === 'string' && /^[A-Z0-9]{3,4}$/i.test(parsed.airportIcao.trim())
          ? parsed.airportIcao.trim().toUpperCase()
          : DEFAULT_PREFS.airportIcao,
      reliefLevel:
        parsed.reliefLevel === 0 || parsed.reliefLevel === 4 || parsed.reliefLevel === 8
          ? parsed.reliefLevel
          : DEFAULT_PREFS.reliefLevel,
      trafficFilter:
        parsed.trafficFilter === 'all' ||
        parsed.trafficFilter === 'terminal' ||
        parsed.trafficFilter === 'ils' ||
        parsed.trafficFilter === 'heavies'
          ? parsed.trafficFilter
          : DEFAULT_PREFS.trafficFilter,
      corridorMode:
        typeof parsed.corridorMode === 'string' && parsed.corridorMode.trim().length > 0 && parsed.corridorMode.length <= 16
          ? parsed.corridorMode
          : DEFAULT_PREFS.corridorMode,
      deckTiltDeg:
        parsed.deckTiltDeg === 0 || parsed.deckTiltDeg === 18 || parsed.deckTiltDeg === 32
          ? parsed.deckTiltDeg
          : DEFAULT_PREFS.deckTiltDeg,
      showTrailsAndDrops:
        typeof parsed.showTrailsAndDrops === 'boolean'
          ? parsed.showTrailsAndDrops
          : DEFAULT_PREFS.showTrailsAndDrops,
      showGroundTraffic:
        typeof parsed.showGroundTraffic === 'boolean'
          ? parsed.showGroundTraffic
          : DEFAULT_PREFS.showGroundTraffic,
      showSidebar:
        typeof parsed.showSidebar === 'boolean'
          ? parsed.showSidebar
          : DEFAULT_PREFS.showSidebar,
      colorMode:
        parsed.colorMode === 'livery' || parsed.colorMode === 'phase' || parsed.colorMode === 'cyan'
          ? parsed.colorMode
          : DEFAULT_PREFS.colorMode,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function usePreferences() {
  const [prefs, setPrefs] = useState<SavedPreferences>(() => loadSavedPreferences())

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
    } catch {
      // Ignore storage quota errors
    }
  }, [prefs])

  return [prefs, setPrefs] as const
}
