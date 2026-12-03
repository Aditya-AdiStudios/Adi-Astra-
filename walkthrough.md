# Security Summary

This engineering audit and hardening pass strengthened authentication, secret storage, external request safety, and workspace isolation across the Adi AI backend and client integrations:

1. **OAuth State, PKCE & Replay Protection (`src/server/plugins/persistentOAuthState.ts`, `src/server/plugins/pluginBackend.ts`, `src/server/plugins/pluginRoutes.ts`)**
   - Replaced instance-local state tracking with persistent, single-use nonce records (`adi_oauth_states` in Supabase or serialized KV/local fallback) with 10-minute expiration, HMAC-SHA256 signature verification, PKCE (`S256`) verifier storage, and strict binding to the authenticated user ID, provider ID, and redirect URI.
   - `OAUTH_STATE_SECRET` (>= 16 characters) is strictly enforced in `NODE_ENV=production` with no process-random fallback.

2. **Persistent Encrypted Credential & Workflow Vault (`src/server/storage/persistentStore.ts`, `supabase_schema.sql`)**
   - Plugin credentials and MCP server headers/auth secrets are encrypted at rest using AES-256-GCM (`ADI_VAULT_SECRET` required in production) and migrated from legacy local JSON files into the persistent store (supporting Supabase Postgres tables with Row-Level Security, Supabase KV, or mode-restricted `0o600` local disk in development).
   - Distributed workflow lease locks (`acquireWorkflowLease` / `releaseWorkflowLease`) prevent duplicate or multi-instance execution of scheduled automations.

3. **Verified Identity & Cross-User Access Protection (`src/server/codexRoutes.ts`, `src/services/codexAgent.ts`, `src/components/CodexMode.tsx`, `server.ts`)**
   - Codex sandbox and agent routes now resolve the caller's identity strictly from verified Firebase ID tokens or signed `adi_sess` bearer tokens (`resolveCallerIdentity`), blocking spoofed `x-adi-uid` headers, request body `ownerId` overrides, or query parameters from accessing another user's sandbox workspace (`403 Forbidden`).
   - `/api/media/upload` derives the target user namespace from the verified caller identity rather than trusting client-supplied `storagePath` prefixes.

4. **Developer Endpoint Hardening (`server.ts`)**
   - Removed hardcoded plaintext developer passcodes from `/api/developer/users`. Access requires an allowlisted developer email on a verified Firebase/session token or a constant-time (`crypto.timingSafeEqual`) match against `process.env.ADI_DEVELOPER_PASSCODE`.

5. **Signing Secret Enforcement (`src/server/codexSandboxManager.ts`)**
   - Removed the static default signing secret fallback for Codex preview URL tokens. In production, `TOKEN_SECRET` (or `ADI_VAULT_SECRET` / `ADI_SESSION_SIGNING_SECRET`) must be explicitly configured; local development persists an isolated `0o600` key file rather than using a hardcoded string.

6. **MCP SSRF Guard & Isolated Stdio Execution (`src/server/security/ssrfGuard.ts`, `src/server/aute/mcpClient.ts`)**
   - Outbound MCP Streamable HTTP and SSE URLs are validated before every request and redirect hop against loopback, private RFC1918, link-local, cloud metadata (`169.254.169.254`), and non-HTTP(S) schemes via DNS resolution checks (`assertSafePublicUrl`).
   - Stdio MCP server spawning is disabled by default unless commands are explicitly allowlisted in `MCP_ALLOWED_STDIO_COMMANDS`, and child processes receive a stripped minimal environment (`PATH`, `LANG`, `LC_ALL`, plus server-specific env).

7. **Dependency & Lockfile Hygiene (`package-lock.json`)**
   - Synchronized `package-lock.json` cleanly (`npm ci --dry-run --ignore-scripts` passes). `npm audit` currently reports 48 advisories (3 critical, 17 high, 22 moderate, 6 low) stemming from pre-existing workspace dependencies (`@heyputer/puter.js`, `pdfjs-dist`, `vite`, `ws`, and transitive packages), which were preserved without breaking major upgrades.

---

## Verification

- **Build & Type Checking:** `npm run build` (`vite build`) and `npm run lint` (`tsc --noEmit`) passed with zero errors; `npm ci --dry-run --ignore-scripts` exited cleanly with code `0`.
- **Health & Registry Endpoints:** `GET /api/health` (`200 OK`), `GET /api/deployment/health` (`93` AUTE tools, `10` AMAI agents, AUTE & workflow schedulers active), `GET /api/plugins/config-status`, and `GET /api/aute/tools` verified against the live Express server.
- **Model Adapters, AMAI & Tool Execution:** Verified Gemini schema sanitization (empty `properties` objects stripped), `/api/puter/chat` (`200 OK`, Gemini fallback + tool declarations), `/api/aute/execute` (`file_list_vault` & `data_analyze_dataset`), `/api/amai/run`, and `/api/amai/run/stream` SSE completion (`event: timeline_card` + `event: done`).
- **OAuth PKCE, Automations, File Intelligence & MCP:** Verified `issuePersistentOAuthState` / `verifyAndConsumePersistentOAuthState` (binding + single-use replay rejection), `POST /api/automations` + `POST /api/automations/:id/run` (`succeeded`), atomic `acquireWorkflowLease` / `releaseWorkflowLease`, CSV generation + paginated reading + ZIP archive creation, SSRF URL rejection, default stdio allowlist blocking, and live stdio JSON-RPC `initialize`, `tools/list`, and `tools/call`.
- **Security Controls Verified Live:** Cross-user Codex sandbox sync spoofing via `x-adi-uid` returned `403`, `/api/developer/users` with the removed legacy passcode returned `401`, and `/api/media/upload` refused cross-user path writes.
- **Unconfigured External Services (Honest Runtime Status):** In the current workspace `.env`, Supabase persistence (`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`), `BROWSER_SERVICE_URL` / `PLAYWRIGHT_WS_ENDPOINT`, `COMPUTER_USE_SERVICE_URL`, `OAUTH_STATE_SECRET`, `ADI_VAULT_SECRET`, and 15 of 16 plugin OAuth client credentials are not configured (`local_disk` persistence active; Browser Agent and Computer Use accurately report `{ available: false }`).
