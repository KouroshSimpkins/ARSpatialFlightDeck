import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { configureTextBuilder } from 'troika-three-text'
import App from './App'
import './style.css'

// High-density 4096px / 128px-per-glyph SDF font atlas for razor-sharp WebXR text on Meta Quest 3
configureTextBuilder({
  defaultFontURL: '/fonts/inter-600.woff',
  sdfGlyphSize: 128,
  sdfExponent: 9,
  textureWidth: 4096,
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
