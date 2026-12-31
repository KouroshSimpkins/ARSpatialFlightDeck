import { useEffect, useState } from 'react'
import type { AirportMapData, AirportProfile } from '../types/airport'
import {
  createPlaceholderMapData,
  getBundledLondonMapData,
  loadAirportMapData,
} from '../services/geoDataService'

export function useAirportMapData(airport: AirportProfile): {
  mapData: AirportMapData
  isLoadingMap: boolean
} {
  const [mapData, setMapData] = useState<AirportMapData>(() =>
    airport.hasBundledLondonPack ? getBundledLondonMapData() : createPlaceholderMapData(airport)
  )
  const [isLoadingMap, setIsLoadingMap] = useState<boolean>(!airport.hasBundledLondonPack)

  useEffect(() => {
    if (airport.hasBundledLondonPack) {
      setMapData(getBundledLondonMapData())
      setIsLoadingMap(false)
      return
    }

    const controller = new AbortController()
    setMapData(createPlaceholderMapData(airport))
    setIsLoadingMap(true)

    void loadAirportMapData(airport, controller.signal, (partial) => {
      if (!controller.signal.aborted) {
        setMapData(partial)
      }
    }).then((finalData) => {
      if (!controller.signal.aborted) {
        setMapData(finalData)
        setIsLoadingMap(false)
      }
    })

    return () => {
      controller.abort()
    }
  }, [airport])

  return { mapData, isLoadingMap }
}
