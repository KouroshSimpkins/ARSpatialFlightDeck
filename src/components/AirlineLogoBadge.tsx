import { useEffect, useMemo, useState } from 'react'
import type { AirlineLivery } from '../data/liveries'
import { getAirlineLogoCandidateUrls } from '../utils/airlineBadge'

interface AirlineLogoBadgeProps {
  callsign: string
  livery: AirlineLivery
  size?: number
}

/**
 * Displays the real airline logo PNG (FlightAware -> RadarBox -> Aviasales CDN) inside a
 * high-contrast frosted badge, automatically falling back to a crisp inline SVG emblem
 * if the operator has no logo or the user is offline.
 */
export function AirlineLogoBadge({ callsign, livery, size = 46 }: AirlineLogoBadgeProps) {
  const urls = useMemo(() => getAirlineLogoCandidateUrls(callsign, livery), [callsign, livery])
  const [urlIdx, setUrlIdx] = useState(0)

  useEffect(() => {
    setUrlIdx(0)
  }, [callsign, livery.badge])

  const activeUrl = urlIdx < urls.length ? urls[urlIdx] : null

  if (activeUrl) {
    return (
      <div
        className="airline-logo-frame"
        style={{
          width: size,
          height: size,
          borderBottomColor: livery.tail,
        }}
      >
        <img
          src={activeUrl}
          alt={`${livery.badge} airline logo`}
          className="airline-logo-img"
          crossOrigin="anonymous"
          loading="eager"
          onError={() => setUrlIdx((i) => i + 1)}
        />
      </div>
    )
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className="airline-logo-svg"
      aria-label={`${livery.badge} airline emblem`}
    >
      <defs>
        <clipPath id={`alb-${livery.badge}`}>
          <rect x="1.5" y="1.5" width="61" height="61" rx="9" />
        </clipPath>
      </defs>

      <g clipPath={`url(#alb-${livery.badge})`}>
        <rect x="0" y="0" width="64" height="64" fill={livery.tail} />
        <path d="M 6 42 Q 33 30 60 11 Q 39 37 11 49 Z" fill={livery.accent} />
        <rect x="0" y="45" width="64" height="19" fill="rgba(4, 10, 18, 0.76)" />
        <text
          x="32"
          y="55"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#ffffff"
          fontSize="11.5"
          fontWeight="800"
          letterSpacing="0.8"
          fontFamily="Inter, system-ui, sans-serif"
        >
          {livery.badge}
        </text>
      </g>

      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="9"
        fill="none"
        stroke="rgba(186, 230, 253, 0.55)"
        strokeWidth="1.5"
      />
    </svg>
  )
}
