# Deploying Adi AI Astra to Vercel

## Architecture Overview

Adi AI Astra deploys as a Vite static SPA (`dist/`) paired with Node.js 22 ESM serverless functions (`api/*.ts`) on Vercel:

- **Source entrypoints:** `api/*.ts`
- **Build bundling:** During `npm run build` (`vite build && node scripts/bundle-api.mjs`), `esbuild` verifies all `api/*.ts` entrypoints locally and, inside Vercel builds (`VERCEL=1`), pre-bundles all `src/server/*` imports in-place into `api/*.ts` for `@vercel/node`.
- **Routing:** `vercel.json` rewrites `/api/*` and `/v1/*` requests to the corresponding `api/<function>` handler with `__adi_path` preserving the original Express route path, and falls back non-API paths to `/index.html`.
- **Local development & stateful single-host mode:** `npm run dev` / `npm start` continue to run `tsx server.ts` directly.

---

## Required & Recommended Environment Variables

Configure these in **Vercel Project → Settings → Environment Variables** for both **Production** and **Preview**:

### Required
- `GEMINI_API_KEY` *(or `ADI_GEMINI_API_KEY`)* — Required for Gemini chat, streaming (`/api/gemini/chat/stream`), generation (`/api/gemini/generate`), TTS, and multimodal routes. Without it, routes emit an explicit JSON/SSE configuration error instead of failing silently.
- `APP_URL` — Your deployed production origin (e.g. `https://adi-ai-astra.vercel.app`), used for OAuth callbacks and CORS.

### Recommended for Persistence (Vercel `/tmp` is ephemeral)
Serverless function instances have no persistent local disk across invocations or cold starts. Configure Supabase so chat history, settings, plugin vaults, MCP servers, and API keys persist across deployments:
- `SUPABASE_URL` *(or `VITE_SUPABASE_URL`)*
- `SUPABASE_SERVICE_ROLE_KEY` — Required for server-side persistence and Firebase-to-Supabase bridges.
- `ADI_VAULT_SECRET` — Random 32+ character secret used to encrypt plugin & MCP tokens at rest in production.
- `OAUTH_STATE_SECRET` — Random 32+ character secret used to sign OAuth state tokens in production.

### Optional Integrations
- `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` — Client-side Supabase configuration.
- `FIREBASE_SERVICE_ACCOUNT_KEY` — JSON service account for Firebase Admin SDK routes (`/api/supabase/bridge/*`, token verification).
- `PUTER_AUTH_TOKEN` *(or `PUTER_API_KEY`)* — Optional server-side Puter fallback token.
- `CORS_ORIGINS` — Comma-separated list of additional allowed origins (if serving from a custom domain).
- `FAL_KEY`, `TRIPO_API_KEY`, `POLLINATIONS_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` — Optional creative/3D/media providers.

> **Important (`VITE_*` build-time variables):** Any environment variable prefixed with `VITE_` is baked into the client bundle (`dist/`) at build time by Vite. After adding or changing any `VITE_*` variable in Vercel, trigger a **Redeploy** (do not rely solely on runtime reload).

---

## Vercel Platform Limits & Runtime Behavior

1. **Function Execution Timeout:**
   - **Vercel Hobby plan:** Hard cap of **60 seconds** per invocation (`maxDuration: 60` in `vercel.json`).
   - **Vercel Pro plan:** Supports up to **300 seconds**.
   - SSE endpoints (`/api/gemini/chat/stream`, `/api/tts/stream`) omit hop-by-hop `Connection: keep-alive` headers, set `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`, and emit periodic `heartbeat` events so upstream proxies keep active streams open within the platform execution window.
2. **Serverless Request Body Size Cap (4.5 MB):**
   - Vercel serverless functions enforce a **4.5 MB** hard limit on incoming request payloads (`POST` JSON / base64 attachments). Requests exceeding 4.5 MB fail with HTTP `413` before or at function parsing; compress large attachments or upload media via signed cloud storage first.
3. **Health Diagnostics:**
   - `GET /api/health` and `GET /api/deployment/health` return HTTP `200` with live diagnostic status (`geminiConfigured`, `runtime`, `checks.supabase`, `checks.firebase`) so you can verify missing variables or connectivity immediately after deploy.

---

## Alternative: Split Deployment (Full WebSockets + Long-Running Agents)

Vercel Serverless Functions do not host persistent WebSockets (`/live` Gemini Live audio/video, Codex sandbox WebSockets) or stateful local containers. If you need full WebSocket Live sessions and long-running background jobs without the 60s Hobby cap:
1. Deploy the full Node server (`npm start` → `tsx server.ts`) to **Render** or **Railway**.
2. Set `VITE_API_BASE_URL=https://your-backend-host.example.com` in Vercel Environment Variables and `CORS_ORIGINS=https://adi-ai-astra.vercel.app` on the backend host, then redeploy Vercel.
