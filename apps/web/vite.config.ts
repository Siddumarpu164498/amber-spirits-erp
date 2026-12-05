import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // Dev-server settings only; never shipped to the browser (no VITE_ prefix).
  const env = loadEnv(mode, import.meta.dirname, '')
  const devPort = Number(env.WEB_DEV_PORT || 5173)
  const apiTarget = env.API_PROXY_TARGET || 'http://localhost:4000'

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, 'src') },
    },
    optimizeDeps: {
      include: [
        'marked',
        'lodash',
        'react-responsive-carousel',
        '@glideapps/glide-data-grid',
      ],
    },
    server: {
      port: devPort,
      strictPort: true,
      // Same-origin API in development so the HTTP-only session cookie just works.
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          timeout: 600_000,
          proxyTimeout: 600_000,
        },
      },
    },
  }
})
