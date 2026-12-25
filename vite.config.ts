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

function lucideDirectImportsPlugin(): Plugin {
  const exportMap = new Map<string, string>();
  try {
    const lucideEntry = path.resolve(__dirname, 'node_modules/lucide-react/dist/esm/lucide-react.js');
    const iconsDir = path.resolve(__dirname, 'node_modules/lucide-react/dist/esm/icons').replace(/\\/g, '/');
    const content = fs.readFileSync(lucideEntry, 'utf8');
    for (const line of content.split('\n')) {
      const m = line.match(/^export \{(.+?)\} from '\.\/icons\/([^']+)';/);
      if (!m) continue;
      const target = `${iconsDir}/${m[2]}`;
      for (const part of m[1].split(',')) {
        const asMatch = part.trim().match(/^default as (\w+)$/);
        if (asMatch) exportMap.set(asMatch[1], target);
      }
    }
  } catch {}

  return {
    name: 'lucide-direct-imports',
    enforce: 'pre',
    transform(code, id) {
      if (exportMap.size === 0 || id.includes('node_modules') || !code.includes('lucide-react')) {
        return null;
      }
      let changed = false;
      const transformed = code.replace(
        /import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"];?/g,
        (fullMatch, specifiers) => {
          const lines: string[] = [];
          for (const raw of specifiers.split(',')) {
            const item = raw.trim();
            if (!item || item.startsWith('type ')) continue;
            const m = item.match(/^(\w+)(?:\s+as\s+(\w+))?$/);
            if (!m) return fullMatch;
            const iconPath = exportMap.get(m[1]);
            if (!iconPath) return fullMatch;
            lines.push(`import ${m[2] || m[1]} from ${JSON.stringify(iconPath)};`);
          }
          changed = true;
          return lines.join('\n');
        },
      );
      return changed ? { code: transformed, map: null } : null;
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const buildInfo = loadBuildReleaseInfo();
  return {
    plugins: [
      lucideDirectImportsPlugin(),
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
          'sw-fcm.js',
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
          globPatterns: ['**/*.{js,css,html,woff,woff2,ttf}'],
          globIgnores: [
            '**/version.json',
            '**/vendor-*.js',
            '**/UI logo.png',
            '**/Astra icon.png',
            '**/Adi Studios logo.png',
            '**/*.map',
          ],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          sourcemap: false,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          importScripts: ['/sw-fcm.js'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/live/, /^\/preview/, /^\/version\.json/, /^\/sw-fcm\.js/],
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
              // Only cache same-origin static app images in the Service Worker.
              // User/AI media (Supabase Storage, /api/media/, /api/image/proxy) is owned
              // exclusively by IndexedDB `media_cache` (SHA-256 deduped Blobs, 50 MB / 100 cap).
              urlPattern: ({ url, sameOrigin }) => {
                if (!sameOrigin) return false;
                if (url.pathname.startsWith('/api/')) return false;
                return /\.(?:png|jpg|jpeg|svg|webp|gif|ico)$/i.test(url.pathname);
              },
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'adi-images-cache',
                expiration: {
                  maxEntries: 60,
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
      target: 'es2020',
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        maxParallelFileOps: 2,
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            // Pin Vite's preload helper & Rollup CJS helpers before heavy vendor chunks
            // so unrelated lazy modals never pull in vendor-three or vendor-docx.
            if (
              normalized.includes('vite/preload-helper') ||
              normalized.includes('commonjsHelpers') ||
              normalized.includes('commonjs-dynamic-modules')
            ) {
              return 'core-runtime';
            }
            const nmIdx = normalized.lastIndexOf('/node_modules/');
            if (nmIdx === -1) return;
            const sub = normalized.slice(nmIdx + '/node_modules/'.length);
            const pkg = sub.startsWith('@')
              ? sub.split('/').slice(0, 2).join('/')
              : sub.split('/')[0];

            if (
              pkg === 'react' ||
              pkg === 'react-dom' ||
              pkg === 'scheduler' ||
              pkg === 'use-sync-external-store' ||
              pkg === 'tslib'
            ) {
              return 'core-react';
            }
            if (
              pkg === 'three' ||
              pkg.startsWith('@react-three/') ||
              pkg === '@google/model-viewer' ||
              pkg === 'three-stdlib' ||
              pkg === 'three-mesh-bvh'
            ) {
              return 'vendor-three';
            }
            if (pkg === 'pdfjs-dist') return 'vendor-pdf';
            if (pkg === 'exceljs') return 'vendor-excel';
            if (pkg === 'mammoth') return 'vendor-docx';
            if (pkg === 'jspdf' || pkg === 'html2pdf.js' || pkg === 'html2canvas' || pkg === 'docx') {
              return 'vendor-export';
            }
            if (pkg === 'firebase' || pkg.startsWith('@firebase/')) return 'vendor-firebase';
            if (pkg.startsWith('@supabase/')) return 'vendor-supabase';
            if (pkg.startsWith('@codesandbox/sandpack')) return 'vendor-sandpack';
            if (
              pkg === 'katex' ||
              pkg === 'react-markdown' ||
              pkg.startsWith('remark-') ||
              pkg.startsWith('rehype-') ||
              pkg === 'react-syntax-highlighter' ||
              pkg === 'refractor' ||
              pkg === 'prismjs' ||
              pkg === 'highlight.js' ||
              pkg === 'lowlight'
            ) {
              return 'vendor-markdown';
            }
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
