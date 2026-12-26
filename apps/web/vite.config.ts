/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const proxyTarget = loadEnv('', process.cwd(), 'VITE_').VITE_PROXY_TARGET || 'http://127.0.0.1:8790'

export default defineConfig({
  plugins: [react()],
  // Cesium loads workers and assets at runtime from this URL (populated by scripts/copy-cesium.mjs).
  define: { CESIUM_BASE_URL: JSON.stringify('/cesium/') },
  server: {
    port: 5180,
    strictPort: true,
    // Same-origin API and live stream: no CORS, and the session token never crosses origins.
    proxy: {
      '/api': { target: proxyTarget },
      '/ws': { target: proxyTarget.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 6000 },
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts', 'src/scene/primitivePool.ts'],
      exclude: ['src/**/*.test.ts', 'src/lib/testDrone.ts'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
})
