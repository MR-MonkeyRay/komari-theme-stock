import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { geoPlugin } from './build/geo-plugin.ts'
import { mockApiPlugin } from './mock/plugin.ts'

// Komari mounts the active theme's `dist/` at the site root (`/`).
// Override `VITE_BASE_URL` (with leading and trailing slashes) only when Komari runs under a URL sub-path.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_TARGET || 'http://127.0.0.1:25774'
  const mock = mode === 'mock'

  return {
    base: env.VITE_BASE_URL || '/',
    plugins: [react(), geoPlugin(), mock && mockApiPlugin()],
    server: {
      host: env.VITE_HOST || '127.0.0.1',
      proxy: mock
        ? undefined
        : {
            '/api': {
              target: apiTarget,
              changeOrigin: true,
              ws: true,
              rewriteWsOrigin: true,
              // Strip `Origin` on dev-server POSTs so Komari's cross-origin CSRF guard treats requests like same-origin production traffic.
              configure: (proxy) => proxy.on('proxyReq', (req) => req.removeHeader('origin')),
            },
            '/themes': { target: apiTarget, changeOrigin: true },
          },
    },
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      chunkSizeWarningLimit: 800,
      // Emit flag-icons SVGs as standalone files so browsers download only the flags visible on screen.
      assetsInlineLimit: (file: string) => (file.includes('flag-icons') ? false : undefined),
    },
  }
})
