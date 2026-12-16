import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function loadBuildReleaseInfo(): {
  appName: string;
  publisher: string;
  company: string;
  version: string;
  fullVersion: string;
  buildNumber: number;
  releaseId: string;
  releaseChannel: string;
  releaseDate: string;
  builtAt: string;
} {
  let manifest: any = {
    appName: 'Astra • Adi AI',
    publisher: 'Adi Studios',
    company: 'Universal Intelligence',
    version: '1.2.0',
    buildNumber: 1020001,
    fullVersion: '1.2.0+1020001',
    releaseId: '9f4e2c7a-6b81-4d3e-9a15-2c7b4f8e1020',
    releaseChannel: 'Stable',
    releaseDate: '2026-12-16',
  };
  try {
    manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'release-manifest.json'), 'utf8'));
  } catch {}

  let generated: any = null;
  try {
    const genRaw = fs.readFileSync(path.resolve(__dirname, 'src/shared/generatedBuildInfo.ts'), 'utf8');
    const match = genRaw.match(/GENERATED_BUILD_INFO\s*=\s*(\{[\s\S]*?\})\s*as const;/);
    if (match) {
      generated = JSON.parse(match[1]);
    }
  } catch {}

  const source = generated || manifest;
  const version = String(source.version || manifest.version || '1.2.0');
  const buildNumber = Number(source.buildNumber || manifest.buildNumber || 1020001);
  const fullVersion = String(source.fullVersion || `${version}+${buildNumber}`);

  return {
    appName: String(source.appName || manifest.appName || 'Astra • Adi AI'),
    publisher: String(source.publisher || manifest.publisher || 'Adi Studios'),
    company: String(source.company || manifest.company || 'Universal Intelligence'),
    version,
    fullVersion,
    buildNumber,
    releaseId: String(source.releaseId || manifest.releaseId),
    releaseChannel: String(source.releaseChannel || manifest.releaseChannel || 'Stable'),
    releaseDate: String(source.releaseDate || manifest.releaseDate),
    builtAt: String(source.generatedAt || new Date().toISOString()),
  };
}

function adiVersionManifestPlugin(buildInfo: ReturnType<typeof loadBuildReleaseInfo>): Plugin {
  return {
    name: 'adi-version-manifest',
    transformIndexHtml(html) {
      const metaTag = `<meta name="adi-app-version" content="${buildInfo.fullVersion}" />\n    <script>window.__ADI_BUILD_VERSION__ = ${JSON.stringify(buildInfo.fullVersion)}; window.__ADI_RELEASE_ID__ = ${JSON.stringify(buildInfo.releaseId)};</script>`;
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
            appName: buildInfo.appName,
            publisher: buildInfo.publisher,
            company: buildInfo.company,
            version: buildInfo.version,
            fullVersion: buildInfo.fullVersion,
            buildNumber: buildInfo.buildNumber,
            releaseId: buildInfo.releaseId,
            releaseChannel: buildInfo.releaseChannel,
            releaseDate: buildInfo.releaseDate,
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
  const buildInfo = loadBuildReleaseInfo();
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
          'astra-icon-192.png',
          'astra-icon-512.png',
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
              src: '/astra-icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/astra-icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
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
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,woff,woff2}'],
          globIgnores: ['**/version.json', '**/vendor-*.js'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          sourcemap: false,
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
          enabled: false,
        },
      }),
    ],
    define: {
      __ADI_APP_VERSION__: JSON.stringify(buildInfo.version),
      __ADI_FULL_VERSION__: JSON.stringify(buildInfo.fullVersion),
      __ADI_BUILD_NUMBER__: JSON.stringify(buildInfo.buildNumber),
      __ADI_RELEASE_ID__: JSON.stringify(buildInfo.releaseId),
      __ADI_RELEASE_CHANNEL__: JSON.stringify(buildInfo.releaseChannel),
      __ADI_RELEASE_DATE__: JSON.stringify(buildInfo.releaseDate),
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
      reportCompressedSize: false,
      minify: 'esbuild',
      target: 'esnext',
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        maxParallelFileOps: 2,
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
