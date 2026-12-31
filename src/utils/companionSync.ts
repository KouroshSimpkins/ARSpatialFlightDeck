import type { AirportProfile } from '../types/airport'
import type { AircraftRecord, DataSourceStatus, InspectionState } from '../types/flight'

export const COMPANION_CHANNEL_NAME = 'spatial-flight-deck-sync-v1'

export type CompanionMessage =
  | {
      type: 'HELLO_COMPANION'
    }
  | {
      type: 'TRAFFIC_STATE'
      airport?: AirportProfile
      aircraft: AircraftRecord[]
      sourceStatus: DataSourceStatus
      lastUpdatedLabel: string
      fallbackReason?: string | null
    }
  | {
      type: 'INSPECTION_SELECT'
      inspection: InspectionState | null
    }

export function createCompanionChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null
  }
  return new BroadcastChannel(COMPANION_CHANNEL_NAME)
}
