import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        // Product Hub is an internal operational PWA. Reliability after deploys
        // is more important than splitting a few screens into lazy chunks.
        // A single JS bundle prevents an old PWA shell from requesting a chunk
        // filename that disappeared in a newer deployment.
        inlineDynamicImports: true,
      },
    },
  },
  plugins: [
    {
      name: 'amphon-required-backend-build-gate',
      configResolved(config) {
        if (config.command !== 'build') return
        const approved = 'https://amphon-product-images.noteroru2.workers.dev'
        const endpoint = config.env.VITE_R2_UPLOAD_API
        if (endpoint !== approved && endpoint !== approved + '/') {
          throw new Error('HUB_BUILD_BLOCKED: VITE_R2_UPLOAD_API missing or unapproved')
        }
      },
      generateBundle(_options, bundle) {
        const approved = 'https://amphon-product-images.noteroru2.workers.dev'
        if (!Object.values(bundle).some(item => item.type === 'chunk' && item.isEntry && item.code.includes(approved))) {
          throw new Error('HUB_BUILD_BLOCKED: approved backend URL missing from entry bundle')
        }
      },
    },
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false, // explicit registration in pwaRecovery.ts; never auto-reload
      includeAssets: ['icon-192.png', 'icon-512.png'],
      manifest: {
        id: '/',
        name: 'AMPHON Product Hub',
        short_name: 'AMPHON Hub',
        description: 'Mobile-first product and inventory hub for AMPHON TRADING',
        lang: 'th',
        dir: 'ltr',
        theme_color: '#111827',
        background_color: '#f8fafc',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        start_url: '/',
        scope: '/',
        orientation: 'portrait-primary',
        categories: ['business', 'productivity'],
        prefer_related_applications: false,
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }
        ]
      },
      workbox: {
        navigateFallback: '/index.html',
        // OAuth and MCP discovery are server routes, never the offline Hub shell.
        navigateFallbackDenylist: [/^\/seo-connector(?:\/|$)/, /^\/\.well-known\/oauth-/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        globIgnores: ['**/release.json'], // version checks must reach the network
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'product-images',
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 7 }
            }
          }
        ]
      }
    })
  ]
})
