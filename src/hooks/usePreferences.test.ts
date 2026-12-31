import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, loadSavedPreferences } from './usePreferences'

describe('loadSavedPreferences', () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => store.set(key, val),
        removeItem: (key: string) => store.delete(key),
      },
    })
  })

  it('returns defaults when storage is empty or malformed', () => {
    expect(loadSavedPreferences()).toEqual(DEFAULT_PREFS)
    store.set('spatial_flight_deck_prefs_v1', '{invalid json')
    expect(loadSavedPreferences()).toEqual(DEFAULT_PREFS)
  })

  it('validates and sanitizes persisted preference fields including airportIcao', () => {
    store.set(
      'spatial_flight_deck_prefs_v1',
      JSON.stringify({
        airportIcao: 'ksfo',
        reliefLevel: 8,
        trafficFilter: 'ils',
        corridorMode: '28',
        deckTiltDeg: 32,
        showTrailsAndDrops: false,
        showGroundTraffic: true,
        showSidebar: true,
        colorMode: 'cyan',
      })
    )
    expect(loadSavedPreferences()).toEqual({
      airportIcao: 'KSFO',
      reliefLevel: 8,
      trafficFilter: 'ils',
      corridorMode: '28',
      deckTiltDeg: 32,
      showTrailsAndDrops: false,
      showGroundTraffic: true,
      showSidebar: true,
      colorMode: 'cyan',
    })

    // Out-of-range values fall back safely to defaults
    store.set(
      'spatial_flight_deck_prefs_v1',
      JSON.stringify({
        airportIcao: 'INVALID_CODE!!',
        reliefLevel: 99,
        trafficFilter: 'unknown',
        corridorMode: '',
        deckTiltDeg: 45,
        colorMode: 'rainbow',
      })
    )
    expect(loadSavedPreferences()).toEqual(DEFAULT_PREFS)
  })
})
