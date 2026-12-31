import * as THREE from 'three'
import type { AirlineLivery } from '../data/liveries'

const badgeTextureCache = new Map<string, THREE.CanvasTexture>()

/**
 * Extracts a 3-letter ICAO airline callsign prefix (e.g. 'BAW' from 'BAW112'),
 * ignoring aircraft registrations like 'G-XWBA' or 'N12345'.
 */
export function extractAirlineIcaoPrefix(callsign: string): string | null {
  const clean = callsign.trim().toUpperCase()
  if (clean.includes('-')) return null
  const m = clean.match(/^([A-Z]{3})[0-9A-Z]/)
  return m ? m[1] : null
}

/**
 * Returns ordered CORS-enabled real airline logo URLs (FlightAware ICAO -> RadarBox ICAO -> Aviasales IATA).
 */
export function getAirlineLogoCandidateUrls(callsign: string, livery: AirlineLivery): string[] {
  const urls: string[] = []
  const icao = extractAirlineIcaoPrefix(callsign)
  if (icao) {
    urls.push(`https://raw.githubusercontent.com/Jxck-S/airline-logos/main/flightaware_logos/${icao}.png`)
    urls.push(`https://raw.githubusercontent.com/Jxck-S/airline-logos/main/radarbox_logos/${icao}.png`)
  }
  if (/^[A-Z0-9]{2}$/.test(livery.badge)) {
    urls.push(`https://pics.avs.io/200/200/${livery.badge}.png`)
  }
  return urls
}

function drawRoundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawFallbackEmblem(ctx: CanvasRenderingContext2D, size: number, livery: AirlineLivery) {
  const r = 34
  ctx.clearRect(0, 0, size, size)
  ctx.save()
  drawRoundedRectPath(ctx, 4, 4, size - 8, size - 8, r)
  ctx.clip()

  ctx.fillStyle = livery.tail
  ctx.fillRect(0, 0, size, size)

  const gloss = ctx.createLinearGradient(0, 0, 0, size)
  gloss.addColorStop(0, 'rgba(255,255,255,0.16)')
  gloss.addColorStop(0.55, 'rgba(0,0,0,0.02)')
  gloss.addColorStop(1, 'rgba(0,0,0,0.34)')
  ctx.fillStyle = gloss
  ctx.fillRect(0, 0, size, size)

  ctx.fillStyle = livery.accent
  ctx.beginPath()
  ctx.moveTo(22, 168)
  ctx.quadraticCurveTo(132, 118, 238, 44)
  ctx.quadraticCurveTo(154, 148, 44, 198)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = 'rgba(4, 10, 18, 0.74)'
  ctx.fillRect(0, 182, size, 74)

  ctx.fillStyle = '#ffffff'
  ctx.font = '800 46px Inter, "Segoe UI", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(livery.badge, 128, 219)
  ctx.restore()

  ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)'
  ctx.lineWidth = 6
  drawRoundedRectPath(ctx, 4, 4, size - 8, size - 8, r)
  ctx.stroke()
}

function drawRealLogoBadge(
  ctx: CanvasRenderingContext2D,
  size: number,
  img: HTMLImageElement,
  livery: AirlineLivery
) {
  const r = 34
  ctx.clearRect(0, 0, size, size)
  ctx.save()
  drawRoundedRectPath(ctx, 4, 4, size - 8, size - 8, r)
  ctx.clip()

  // Crisp light-frosted card backing so dark navy/black airline logos (BA, LH, AF, DL, AC) stay ultra-legible
  const bg = ctx.createLinearGradient(0, 0, 0, size)
  bg.addColorStop(0, '#ffffff')
  bg.addColorStop(1, '#e8eff7')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, size, size)

  // Fit real logo inside padded square preserving aspect ratio
  const pad = 22
  const maxW = size - pad * 2
  const maxH = size - pad * 2
  const scale = Math.min(maxW / Math.max(1, img.naturalWidth), maxH / Math.max(1, img.naturalHeight))
  const drawW = img.naturalWidth * scale
  const drawH = img.naturalHeight * scale
  const drawX = (size - drawW) * 0.5
  const drawY = (size - drawH) * 0.5
  ctx.drawImage(img, drawX, drawY, drawW, drawH)

  // Subtle airline accent bar along bottom edge
  ctx.fillStyle = livery.tail
  ctx.fillRect(0, size - 12, size, 12)
  ctx.restore()

  ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)'
  ctx.lineWidth = 6
  drawRoundedRectPath(ctx, 4, 4, size - 8, size - 8, r)
  ctx.stroke()
}

function loadFirstAvailableImage(urls: string[]): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let idx = 0
    const tryNext = () => {
      if (idx >= urls.length) {
        resolve(null)
        return
      }
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.decoding = 'async'
      img.onload = () => {
        if (img.naturalWidth > 8 && img.naturalHeight > 8) {
          resolve(img)
        } else {
          idx++
          tryNext()
        }
      }
      img.onerror = () => {
        idx++
        tryNext()
      }
      img.src = urls[idx]
    }
    tryNext()
  })
}

/**
 * Returns a cached 256x256 CanvasTexture for the 3D TelemetryCard.
 * Renders a clean offline fallback emblem immediately, then upgrades in-place to the real
 * airline logo PNG (FlightAware / RadarBox / Aviasales, CORS-enabled) as soon as it loads.
 */
export function getAirlineLogoTexture(callsign: string, livery: AirlineLivery): THREE.CanvasTexture {
  const icao = extractAirlineIcaoPrefix(callsign) ?? livery.badge
  const key = `${icao}:${livery.badge}`
  const existing = badgeTextureCache.get(key)
  if (existing) return existing

  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')

  if (ctx) {
    drawFallbackEmblem(ctx, size, livery)
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  badgeTextureCache.set(key, tex)

  const candidates = getAirlineLogoCandidateUrls(callsign, livery)
  if (ctx && candidates.length > 0 && typeof Image !== 'undefined') {
    void loadFirstAvailableImage(candidates).then((img) => {
      if (img) {
        drawRealLogoBadge(ctx, size, img, livery)
        tex.needsUpdate = true
      }
    })
  }

  return tex
}
