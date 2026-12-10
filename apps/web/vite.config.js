import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Dev ports are configurable so parallel checkouts/worktrees do not collide:
//   WEB_PORT (default 5173) — this dev server (fails fast when busy, no fallback)
//   API_PORT  (default 5000) — the local API server that /api is proxied to
const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifestFilename: 'manifest.json',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
      devOptions: {
        enabled: true,
        type: 'module'
      },
      manifest: {
        id: '/',
        name: 'OpenChessCoach',
        short_name: 'ChessCoach',
        description: 'Local-first tactical chess review, threat detection, and training workspace.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#090A0B',
        background_color: '#090A0B',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        globIgnores: ['**/stockfish/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//]
      }
    })
  ],
  // The workspace-linked @openchesscoach/core is CommonJS; without these
  // options Rollup treats it as ESM source and cannot resolve its exports.
  optimizeDeps: {
    include: ['@openchesscoach/core']
  },
  build: {
    commonjsOptions: {
      include: [/chess-core/, /node_modules/]
    }
  },
  server: {
    port: webPort,
    // Fail clearly when the port is busy instead of silently picking the next one.
    strictPort: true,
    // The API only accepts loopback browser origins. When the dev server is
    // opened through a LAN address the browser sends that LAN origin, so this
    // server-side proxy hop rewrites it to the loopback dev origin instead of
    // loosening the API's origin gate.
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest) => {
            proxyRequest.setHeader('origin', `http://127.0.0.1:${webPort}`);
          });
        }
      }
    }
  }
});
