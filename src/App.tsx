import { Suspense, lazy } from 'react'

const searchParams =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()
const isCompanionView = searchParams.get('view') === 'companion'

// Code-split 2D Companion Window from 3D/WebXR Radar so ?view=companion loads without Three.js or OSM data
const CompanionApp = lazy(() => import('./apps/CompanionApp'))
const MainRadarApp = lazy(() => import('./apps/MainRadarApp'))

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="app-loading">
          <span>INITIALIZING SPATIAL FLIGHT DECK…</span>
        </div>
      }
    >
      {isCompanionView ? <CompanionApp /> : <MainRadarApp />}
    </Suspense>
  )
}
