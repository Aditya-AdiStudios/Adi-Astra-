import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function createBuildVersion(): {version: string; builtAt: string} {
  let pkgVersion = '1.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
    if (pkg?.version) pkgVersion = String(pkg.version);
  } catch {}
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return {
    version: process.env.ADI_BUILD_VERSION || `${pkgVersion}-${stamp}-${rand}`,
    builtAt: new Date().toISOString(),
  };
}

function adiVersionManifestPlugin(buildInfo: {version: string; builtAt: string}): Plugin {
  return {
    name: 'adi-version-manifest',
    transformIndexHtml(html) {
      const metaTag = `<meta name="adi-app-version" content="${buildInfo.version}" />\n    <script>window.__ADI_BUILD_VERSION__ = ${JSON.stringify(buildInfo.version)};</script>`;
      if (html.includes('</head>')) {
        return html.replace('</head>', `    ${metaTag}\n  </head>`);
      }
      return html;
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify(
          {
            version: buildInfo.version,
            builtAt: buildInfo.builtAt,
          },
          null,
          2,
        ),
      });
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const buildInfo = createBuildVersion();
  return {
    plugins: [
      react(),
      tailwindcss(),
      adiVersionManifestPlugin(buildInfo),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'logo.svg',
          'spark-logo.svg',
          'Codex.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'Adi AI',
          short_name: 'Adi AI',
          description:
            'Adi AI — Advanced Digital Intelligence by Adi Studios. Multimodal AI assistant, Codex studio, and offline-ready workspace.',
          theme_color: '#090d16',
          background_color: '#050505',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: '/logo.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/version.json'],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/live/, /^\/preview/, /^\/version\.json/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/js\.puter\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'puter-sdk-cache',
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/assets\/.*\.(?:js|css|woff2?|png|svg|jpg|webp)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'adi-static-assets',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\.(?:png|jpg|jpeg|svg|webp|gif|ico)$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'adi-images-cache',
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
          navigateFallback: 'index.html',
        },
      }),
    ],
    define: {
      __ADI_APP_VERSION__: JSON.stringify(buildInfo.version),
      __ADI_BUILD_TIME__: JSON.stringify(buildInfo.builtAt),
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      sourcemap: false,
      minify: 'esbuild',
      target: 'esnext',
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            if (id.includes('@codesandbox/sandpack')) return 'vendor-sandpack';
            if (id.includes('firebase')) return 'vendor-firebase';
            if (id.includes('three') || id.includes('@react-three') || id.includes('@google/model-viewer')) return 'vendor-three';
            if (id.includes('pdfjs-dist') || id.includes('jspdf') || id.includes('html2pdf') || id.includes('mammoth')) return 'vendor-docs';
            if (id.includes('katex') || id.includes('react-markdown') || id.includes('react-syntax-highlighter')) return 'vendor-markdown';
            if (id.includes('motion')) return 'vendor-motion';
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: {
        ignored: ['**/node_modules/**', '**/.aistudio/**', '**/dist/**', '**/.git/**'],
      },
    },
  };
});
