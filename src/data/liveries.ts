export type TailMotif =
  | 'ribbon'
  | 'tricolor'
  | 'roundel'
  | 'cross'
  | 'chevron'
  | 'globe'
  | 'swoosh'
  | 'bold'

export interface AirlineLivery {
  /** Short 2-3 char brand badge code (e.g. 'BA', 'VS', 'LH', 'EK') */
  badge: string
  /** Upper fuselage crown color */
  body: string
  /** Lower fuselage belly color */
  belly: string
  /** Vertical tail fin & winglet color */
  tail: string
  /** Engine nacelles & fuselage cheatline stripe color */
  accent: string
  /** Iconic tail-fin emblem pattern for detail view badge */
  motif: TailMotif
}

export const DEFAULT_LIVERY: AirlineLivery = {
  badge: 'IFR',
  body: '#e2e8f0',
  belly: '#475569',
  tail: '#0ea5e9',
  accent: '#00f0ff',
  motif: 'swoosh',
}

const AIRLINE_LIVERIES: Record<string, AirlineLivery> = {
  // UK & Ireland
  BAW: { badge: 'BA', body: '#f8fafc', belly: '#0f2557', tail: '#1e3a8a', accent: '#dc2626', motif: 'ribbon' },
  SHT: { badge: 'BA', body: '#f8fafc', belly: '#0f2557', tail: '#1e3a8a', accent: '#dc2626', motif: 'ribbon' },
  CFE: { badge: 'BA', body: '#f8fafc', belly: '#0f2557', tail: '#1e3a8a', accent: '#dc2626', motif: 'ribbon' },
  VIR: { badge: 'VS', body: '#f1f5f9', belly: '#cbd5e1', tail: '#d90429', accent: '#e11d48', motif: 'swoosh' },
  EZY: { badge: 'U2', body: '#ffffff', belly: '#f97316', tail: '#ff6600', accent: '#ff6600', motif: 'bold' },
  EZS: { badge: 'DS', body: '#ffffff', belly: '#f97316', tail: '#ff6600', accent: '#ff6600', motif: 'bold' },
  EJU: { badge: 'EC', body: '#ffffff', belly: '#f97316', tail: '#ff6600', accent: '#ff6600', motif: 'bold' },
  EIN: { badge: 'EI', body: '#f8fafc', belly: '#006272', tail: '#006272', accent: '#16a34a', motif: 'roundel' },
  RYR: { badge: 'FR', body: '#f8fafc', belly: '#0c327a', tail: '#0c327a', accent: '#facc15', motif: 'swoosh' },
  RUK: { badge: 'RK', body: '#f8fafc', belly: '#0c327a', tail: '#0c327a', accent: '#facc15', motif: 'swoosh' },
  EXS: { badge: 'LS', body: '#cbd5e1', belly: '#94a3b8', tail: '#dc2626', accent: '#ef4444', motif: 'bold' },
  TOM: { badge: 'BY', body: '#38bdf8', belly: '#f8fafc', tail: '#0ea5e9', accent: '#ef4444', motif: 'ribbon' },
  LOG: { badge: 'LM', body: '#f8fafc', belly: '#e2e8f0', tail: '#b91c1c', accent: '#1e293b', motif: 'tricolor' },
  AUR: { badge: 'GR', body: '#facc15', belly: '#f8fafc', tail: '#eab308', accent: '#dc2626', motif: 'bold' },

  // Continental Europe
  DLH: { badge: 'LH', body: '#f8fafc', belly: '#e2e8f0', tail: '#0a1d4e', accent: '#facc15', motif: 'roundel' },
  AFR: { badge: 'AF', body: '#ffffff', belly: '#e2e8f0', tail: '#1e3a8a', accent: '#e11d48', motif: 'tricolor' },
  KLM: { badge: 'KL', body: '#00a1de', belly: '#f8fafc', tail: '#00a1de', accent: '#0b3c6f', motif: 'bold' },
  SWR: { badge: 'LX', body: '#ffffff', belly: '#e2e8f0', tail: '#dc2626', accent: '#ffffff', motif: 'cross' },
  AUA: { badge: 'OS', body: '#ffffff', belly: '#e2e8f0', tail: '#e11d48', accent: '#ffffff', motif: 'chevron' },
  BEL: { badge: 'SN', body: '#f8fafc', belly: '#e2e8f0', tail: '#1d4ed8', accent: '#ef4444', motif: 'roundel' },
  IBE: { badge: 'IB', body: '#ffffff', belly: '#e2e8f0', tail: '#c8102e', accent: '#f59e0b', motif: 'ribbon' },
  VLG: { badge: 'VY', body: '#ffffff', belly: '#e2e8f0', tail: '#facc15', accent: '#475569', motif: 'roundel' },
  SAS: { badge: 'SK', body: '#f1f5f9', belly: '#cbd5e1', tail: '#0f296b', accent: '#dc2626', motif: 'bold' },
  FIN: { badge: 'AY', body: '#ffffff', belly: '#f1f5f9', tail: '#0b1f5b', accent: '#38bdf8', motif: 'swoosh' },
  ICE: { badge: 'FI', body: '#f8fafc', belly: '#e2e8f0', tail: '#0c2340', accent: '#38bdf8', motif: 'tricolor' },
  TAP: { badge: 'TP', body: '#ffffff', belly: '#e2e8f0', tail: '#15803d', accent: '#dc2626', motif: 'tricolor' },
  AZA: { badge: 'AZ', body: '#004b93', belly: '#003870', tail: '#004b93', accent: '#dc2626', motif: 'tricolor' },
  ITY: { badge: 'AZ', body: '#004b93', belly: '#003870', tail: '#004b93', accent: '#dc2626', motif: 'tricolor' },
  THY: { badge: 'TK', body: '#ffffff', belly: '#e2e8f0', tail: '#d71920', accent: '#ffffff', motif: 'roundel' },
  WZZ: { badge: 'W6', body: '#ffffff', belly: '#db2777', tail: '#ec4899', accent: '#3730a3', motif: 'swoosh' },
  WUK: { badge: 'W9', body: '#ffffff', belly: '#db2777', tail: '#ec4899', accent: '#3730a3', motif: 'swoosh' },
  LOT: { badge: 'LO', body: '#ffffff', belly: '#e2e8f0', tail: '#1e3a8a', accent: '#38bdf8', motif: 'roundel' },

  // Middle East & Africa
  UAE: { badge: 'EK', body: '#f8fafc', belly: '#e2e8f0', tail: '#c8102e', accent: '#eab308', motif: 'tricolor' },
  QTR: { badge: 'QR', body: '#e5e7eb', belly: '#9ca3af', tail: '#6b0f3b', accent: '#e2e8f0', motif: 'swoosh' },
  ETD: { badge: 'EY', body: '#f5f0e6', belly: '#5c4a32', tail: '#b48a3e', accent: '#fde047', motif: 'chevron' },
  SVA: { badge: 'SV', body: '#f5f0e6', belly: '#d6ccb8', tail: '#14532d', accent: '#eab308', motif: 'roundel' },
  ETH: { badge: 'ET', body: '#ffffff', belly: '#e2e8f0', tail: '#15803d', accent: '#eab308', motif: 'tricolor' },
  RAM: { badge: 'AT', body: '#ffffff', belly: '#e2e8f0', tail: '#b91c1c', accent: '#15803d', motif: 'ribbon' },

  // Asia-Pacific
  SIA: { badge: 'SQ', body: '#ffffff', belly: '#cbd5e1', tail: '#11224e', accent: '#eab308', motif: 'swoosh' },
  CPA: { badge: 'CX', body: '#f8fafc', belly: '#cbd5e1', tail: '#006564', accent: '#f8fafc', motif: 'ribbon' },
  QFA: { badge: 'QF', body: '#ffffff', belly: '#e2e8f0', tail: '#e40000', accent: '#ffffff', motif: 'chevron' },
  JAL: { badge: 'JL', body: '#ffffff', belly: '#f1f5f9', tail: '#dc2626', accent: '#ffffff', motif: 'roundel' },
  ANA: { badge: 'NH', body: '#ffffff', belly: '#cbd5e1', tail: '#0b3d91', accent: '#38bdf8', motif: 'tricolor' },
  KAL: { badge: 'KE', body: '#4ba3d4', belly: '#f1f5f9', tail: '#38bdf8', accent: '#ef4444', motif: 'roundel' },
  EVA: { badge: 'BR', body: '#ffffff', belly: '#15803d', tail: '#15803d', accent: '#f97316', motif: 'globe' },
  CCA: { badge: 'CA', body: '#ffffff', belly: '#e2e8f0', tail: '#dc2626', accent: '#1d4ed8', motif: 'ribbon' },
  CSN: { badge: 'CZ', body: '#ffffff', belly: '#0284c7', tail: '#0284c7', accent: '#ef4444', motif: 'roundel' },
  CES: { badge: 'MU', body: '#ffffff', belly: '#e2e8f0', tail: '#dc2626', accent: '#1d4ed8', motif: 'swoosh' },
  MAS: { badge: 'MH', body: '#ffffff', belly: '#e2e8f0', tail: '#1d4ed8', accent: '#dc2626', motif: 'ribbon' },
  THA: { badge: 'TG', body: '#ffffff', belly: '#e2e8f0', tail: '#6d28d9', accent: '#ec4899', motif: 'swoosh' },
  AIC: { badge: 'AI', body: '#f8fafc', belly: '#991b1b', tail: '#dc2626', accent: '#eab308', motif: 'roundel' },
  ANZ: { badge: 'NZ', body: '#f8fafc', belly: '#18181b', tail: '#18181b', accent: '#14b8a6', motif: 'ribbon' },

  // North America
  AAL: { badge: 'AA', body: '#d1d5db', belly: '#9ca3af', tail: '#dc2626', accent: '#1d4ed8', motif: 'tricolor' },
  UAL: { badge: 'UA', body: '#ffffff', belly: '#cbd5e1', tail: '#005daa', accent: '#38bdf8', motif: 'globe' },
  DAL: { badge: 'DL', body: '#ffffff', belly: '#0c1f4a', tail: '#1e3a8a', accent: '#dc2626', motif: 'chevron' },
  JBU: { badge: 'B6', body: '#ffffff', belly: '#0c2340', tail: '#003876', accent: '#38bdf8', motif: 'globe' },
  SWA: { badge: 'WN', body: '#2546a8', belly: '#1e3a8a', tail: '#e11d48', accent: '#facc15', motif: 'tricolor' },
  ASA: { badge: 'AS', body: '#ffffff', belly: '#0b2545', tail: '#0b3b5c', accent: '#14b8a6', motif: 'swoosh' },
  ACA: { badge: 'AC', body: '#f8fafc', belly: '#18181b', tail: '#18181b', accent: '#dc2626', motif: 'roundel' },
  WJA: { badge: 'WS', body: '#ffffff', belly: '#0f2942', tail: '#0d9488', accent: '#38bdf8', motif: 'ribbon' },

  // Cargo & Business Aviation
  CLX: { badge: 'CV', body: '#ffffff', belly: '#e2e8f0', tail: '#dc2626', accent: '#ef4444', motif: 'tricolor' },
  FDX: { badge: 'FX', body: '#ffffff', belly: '#e2e8f0', tail: '#4c1d95', accent: '#f97316', motif: 'bold' },
  UPS: { badge: '5X', body: '#ffffff', belly: '#451a03', tail: '#451a03', accent: '#eab308', motif: 'bold' },
  DHK: { badge: 'D0', body: '#facc15', belly: '#eab308', tail: '#facc15', accent: '#dc2626', motif: 'tricolor' },
  BCS: { badge: 'QY', body: '#facc15', belly: '#eab308', tail: '#facc15', accent: '#dc2626', motif: 'tricolor' },
  GTI: { badge: '5Y', body: '#ffffff', belly: '#e2e8f0', tail: '#1d4ed8', accent: '#eab308', motif: 'globe' },
  NJE: { badge: 'NJ', body: '#f8fafc', belly: '#334155', tail: '#1e293b', accent: '#f59e0b', motif: 'chevron' },
  VJT: { badge: 'VJ', body: '#cbd5e1', belly: '#94a3b8', tail: '#334155', accent: '#dc2626', motif: 'swoosh' },
}

export function resolveAirlineLivery(callsign: string): AirlineLivery {
  const clean = callsign.trim().toUpperCase()
  if (clean.length >= 3) {
    const prefix = clean.slice(0, 3)
    if (AIRLINE_LIVERIES[prefix]) {
      return AIRLINE_LIVERIES[prefix]
    }
    return {
      ...DEFAULT_LIVERY,
      badge: prefix,
    }
  }
  return DEFAULT_LIVERY
}
