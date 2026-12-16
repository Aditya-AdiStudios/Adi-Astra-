/**
 * Centralized server limits, timeouts, budgets, buffer caps, dedup windows, and TTLs.
 * All values match the original runtime constants identically.
 */

// Codex Agent stream & turn timeouts
export const CODEX_AGENT_STREAM_TURN_TIMEOUT_MS = 140_000;
export const CODEX_CHUNK_INACTIVITY_MS = 45_000;
export const CODEX_SSE_KEEPALIVE_INTERVAL_MS = 4_000;

// Codex Agent run duration budgets by mode
export const CODEX_RUN_BUDGET_PLAN_MS = 150_000;
export const CODEX_RUN_BUDGET_DEFAULT_MS = 420_000;
export const CODEX_RUN_BUDGET_ADVANCED_MS = 510_000;
export const CODEX_RUN_BUDGET_MAX_MS = 600_000;

// Codex Agent event buffer cap & run store TTL
export const CODEX_RUN_EVENT_BUFFER_CAP = 2_500;
export const CODEX_RUN_STORE_TTL_MS = 20 * 60 * 1000;

// Codex preview cache TTL & runtime idle TTL
export const CODEX_PREVIEW_CACHE_TTL_MS = 20 * 60 * 1000;
export const CODEX_RUNTIME_DEFAULT_TTL_MS = 15 * 60 * 1000;

// Model cooldowns & search quota windows
export const MODEL_NOT_FOUND_COOLDOWN_MS = 600_000;
export const SEARCH_QUOTA_EXHAUSTED_DURATION_MS = 600_000;
export const CODEX_HARD_QUOTA_COOLDOWN_MS = 43_200_000;
export const CODEX_DEFAULT_RETRY_DELAY_MS = 55_000;
export const CODEX_TIMEOUT_COOLDOWN_MS = 45_000;
export const CODEX_TRANSIENT_COOLDOWN_MS = 35_000;

// 3D job store TTLs, deduplication window, and preview TTLs
export const THREE_D_JOB_TTL_MS = 60 * 60 * 1000;
export const THREE_D_DEDUP_WINDOW_MS = 12 * 1000;
export const THREE_D_PREVIEW_TTL_MS = 20 * 60 * 1000;
export const THREE_D_MAX_PREVIEW_ENTRIES = 60;

// Browser agent & OAuth state TTLs
export const BROWSER_SESSION_IDLE_TTL_MS = 15 * 60 * 1000;
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
