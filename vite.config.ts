import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

const adsbProxy = {
  '/api/adsb': {
    target: 'https://opendata.adsb.fi',
    changeOrigin: true,
    secure: true,
    rewrite: (path: string) => path.replace(/^\/api\/adsb/, '/api'),
  },
}

export default defineConfig({
  plugins: [
    react(),
    basicSsl({
      name: 'spatial-flight-deck',
      domains: ['localhost', '127.0.0.1', '*.local'],
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('src/data/londonOsmData')) {
            return 'london-osm'
          }
          if (id.includes('src/data/londonDem')) {
            return 'london-dem'
          }
          if (id.includes('node_modules/three/') || id.includes('node_modules/three-stdlib/')) {
            return 'three-core'
          }
          if (
            id.includes('node_modules/@react-three/') ||
            id.includes('node_modules/troika-')
          ) {
            return 'r3f-xr'
          }
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: adsbProxy,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
    proxy: adsbProxy,
  },
})
