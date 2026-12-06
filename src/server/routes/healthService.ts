import { createClient } from "@supabase/supabase-js";
import { hasGeminiApiKey } from "../core/aiClients.ts";
import {
  ensureFirebaseAdminInitialized,
  getAuthAdmin,
  getDbAdmin,
  getFirebaseAdminInitError,
  getFirebaseRuntimeConfig,
} from "../core/firebaseAdmin.ts";

export interface SupabaseHealthReport {
  configured: boolean;
  connected: boolean;
  status: "connected" | "degraded_schema" | "not_configured" | "error";
  clientMode: "service_role" | "anon" | "none";
  host?: string;
  authReachable: boolean;
  databaseReachable: boolean;
  tablesReady: boolean;
  latencyMs: number;
  message: string;
  error?: string;
}

export interface FirebaseHealthReport {
  configured: boolean;
  connected: boolean;
  status: "connected" | "degraded" | "not_configured" | "error";
  projectId?: string;
  firestoreDatabaseId?: string;
  authReachable: boolean;
  firestoreReachable: boolean;
  adminSdk: {
    configured: boolean;
    connected: boolean;
    firestoreConnected?: boolean;
    authConnected?: boolean;
    error?: string;
    note?: string;
  };
  latencyMs: number;
  message: string;
  error?: string;
}

export interface BackendHealthSummary {
  status: "ok" | "degraded" | "error";
  ok: boolean;
  apiStatus: "ok" | "error";
  timestamp: string;
  uptimeSec: number;
  runtime: {
    platform: "vercel" | "render" | "node";
    nodeVersion: string;
    nodeEnv: string;
    region?: string;
  };
  availability: {
    gemini: boolean;
    firebase: boolean;
    supabase: boolean;
    voiceRoutes: boolean;
    serverInitialized: boolean;
  };
  checks: {
    gemini: {
      configured: boolean;
    };
    voice: {
      available: boolean;
      configEndpoint: string;
    };
    supabase: SupabaseHealthReport;
    firebase: FirebaseHealthReport;
  };
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Unknown error");
  return raw
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
    .slice(0, 220);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthReport> {
  const start = Date.now();
  const rawUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "").trim();
  const activeKey = serviceKey || anonKey;
  const clientMode: SupabaseHealthReport["clientMode"] = serviceKey
    ? "service_role"
    : anonKey
    ? "anon"
    : "none";

  if (!cleanUrl || !activeKey) {
    return {
      configured: false,
      connected: false,
      status: "not_configured",
      clientMode: "none",
      authReachable: false,
      databaseReachable: false,
      tablesReady: false,
      latencyMs: Date.now() - start,
      message: "Supabase environment variables (SUPABASE_URL / key) are not configured.",
    };
  }

  let host: string | undefined;
  try {
    host = new URL(cleanUrl).host;
  } catch {
    return {
      configured: true,
      connected: false,
      status: "error",
      clientMode,
      authReachable: false,
      databaseReachable: false,
      tablesReady: false,
      latencyMs: Date.now() - start,
      message: "Supabase URL is malformed.",
      error: "Invalid SUPABASE_URL format",
    };
  }

  try {
    const supabase = createClient(cleanUrl, activeKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const authProbe = (async () => {
      try {
        const res = await fetch(`${cleanUrl}/auth/v1/health`, {
          headers: { apikey: activeKey },
          signal: AbortSignal.timeout(3500),
        });
        return { ok: res.ok, status: res.status };
      } catch (e) {
        return { ok: false, status: 0, error: sanitizeErrorMessage(e) };
      }
    })();

    const dbProbe = (async () => {
      try {
        const result: any = await withTimeout(
          Promise.resolve(supabase.from("user_settings").select("key").limit(1)),
          3500,
          "Supabase DB probe"
        );
        const err = result?.error;
        if (!err) {
          return { reachable: true, tableExists: true };
        }
        const code = String(err.code || "");
        const msg = String(err.message || "");
        if (code === "PGRST205" || /schema cache|could not find the table/i.test(msg)) {
          return { reachable: true, tableExists: false, note: msg };
        }
        if (/invalid api key|jwt|unauthorized|apikey|permission denied for schema/i.test(msg) || result?.status === 401) {
          return { reachable: false, tableExists: false, error: sanitizeErrorMessage(msg) };
        }
        // RLS or empty error response still means PostgREST + Postgres responded if status < 500
        if (typeof result?.status === "number" && result.status >= 200 && result.status < 500 && result.status !== 401) {
          return { reachable: true, tableExists: true };
        }
        return { reachable: false, tableExists: false, error: sanitizeErrorMessage(msg) };
      } catch (e) {
        return { reachable: false, tableExists: false, error: sanitizeErrorMessage(e) };
      }
    })();

    const [authRes, dbRes] = await Promise.all([authProbe, dbProbe]);
    const latencyMs = Date.now() - start;
    const connected = Boolean(authRes.ok && dbRes.reachable);

    if (!connected) {
      const errorDetail =
        (dbRes as any).error ||
        (authRes as any).error ||
        (!authRes.ok ? `Supabase Auth health returned HTTP ${authRes.status}` : "Database probe failed");
      return {
        configured: true,
        connected: false,
        status: "error",
        clientMode,
        host,
        authReachable: authRes.ok,
        databaseReachable: dbRes.reachable,
        tablesReady: dbRes.tableExists,
        latencyMs,
        message: "Failed to verify live Supabase connectivity.",
        error: errorDetail,
      };
    }

    return {
      configured: true,
      connected: true,
      status: dbRes.tableExists ? "connected" : "degraded_schema",
      clientMode,
      host,
      authReachable: true,
      databaseReachable: true,
      tablesReady: dbRes.tableExists,
      latencyMs,
      message: dbRes.tableExists
        ? "Supabase Auth and Postgres database are connected."
        : "Supabase connected, but expected application tables (user_settings) were not found in schema cache.",
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      status: "error",
      clientMode,
      host,
      authReachable: false,
      databaseReachable: false,
      tablesReady: false,
      latencyMs: Date.now() - start,
      message: "Supabase connectivity check failed.",
      error: sanitizeErrorMessage(err),
    };
  }
}

export async function checkFirebaseHealth(): Promise<FirebaseHealthReport> {
  const start = Date.now();
  const cfg = getFirebaseRuntimeConfig();

  if (cfg.hasPlaceholder || !cfg.projectId) {
    return {
      configured: false,
      connected: false,
      status: "not_configured",
      authReachable: false,
      firestoreReachable: false,
      adminSdk: {
        configured: false,
        connected: false,
      },
      latencyMs: Date.now() - start,
      message: "Firebase project configuration is missing or still uses placeholder values.",
    };
  }

  const hasServiceAccountEnv = Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_KEY || "").trim());

  const authProbePromise = (async () => {
    if (!cfg.apiKey) {
      return { reachable: false, error: "Firebase Web apiKey is not configured" };
    }
    try {
      const res = await fetch(
        `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(cfg.apiKey)}`,
        { signal: AbortSignal.timeout(3500) }
      );
      if (res.ok) {
        return { reachable: true };
      }
      const errText = await res.text().catch(() => "");
      return {
        reachable: false,
        error: `Firebase Auth probe HTTP ${res.status}${errText ? `: ${sanitizeErrorMessage(errText)}` : ""}`,
      };
    } catch (e) {
      return { reachable: false, error: sanitizeErrorMessage(e) };
    }
  })();

  const firestoreRestProbePromise = (async () => {
    try {
      const dbId = cfg.firestoreDatabaseId || "(default)";
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        cfg.projectId
      )}/databases/${encodeURIComponent(dbId)}/documents/_health_probe/ping`;
      const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      // 200 (doc exists), 404 on doc (if body doesn't say database does not exist), or 403 PERMISSION_DENIED prove database is provisioned and reachable
      if (res.ok || res.status === 403) {
        return { reachable: true };
      }
      const bodyText = await res.text().catch(() => "");
      if (res.status === 404 && !/database.*does not exist|database.*not found/i.test(bodyText)) {
        return { reachable: true };
      }
      return {
        reachable: false,
        error: `Firestore probe HTTP ${res.status}${bodyText ? `: ${sanitizeErrorMessage(bodyText)}` : ""}`,
      };
    } catch (e) {
      return { reachable: false, error: sanitizeErrorMessage(e) };
    }
  })();

  const adminProbePromise: Promise<{
    configured: boolean;
    connected: boolean;
    firestoreConnected?: boolean;
    authConnected?: boolean;
    note?: string;
    error?: string;
  }> = (async () => {
    if (!hasServiceAccountEnv) {
      return {
        configured: false,
        connected: false,
        note: "FIREBASE_SERVICE_ACCOUNT_KEY not set; verified Firebase Auth & Firestore endpoints directly.",
      };
    }
    ensureFirebaseAdminInitialized();
    const initErr = getFirebaseAdminInitError();
    if (initErr) {
      return {
        configured: true,
        connected: false,
        firestoreConnected: false,
        authConnected: false,
        error: sanitizeErrorMessage(initErr),
      };
    }

    let firestoreConnected = false;
    let authConnected = false;
    const errors: string[] = [];

    try {
      const db = getDbAdmin();
      if (!db) throw new Error("Firestore Admin instance unavailable");
      await withTimeout(db.collection("_health_probe").limit(1).get(), 3500, "Firebase Admin Firestore probe");
      firestoreConnected = true;
    } catch (e) {
      errors.push(`Firestore Admin: ${sanitizeErrorMessage(e)}`);
    }

    try {
      const auth = getAuthAdmin();
      if (!auth) throw new Error("Firebase Auth Admin instance unavailable");
      await withTimeout(auth.listUsers(1), 3500, "Firebase Admin Auth probe");
      authConnected = true;
    } catch (e) {
      errors.push(`Auth Admin: ${sanitizeErrorMessage(e)}`);
    }

    return {
      configured: true,
      connected: firestoreConnected && authConnected,
      firestoreConnected,
      authConnected,
      ...(errors.length > 0 ? { error: errors.join(" | ") } : {}),
    };
  })();

  const [authProbe, firestoreRestProbe, adminProbe] = await Promise.all([
    authProbePromise,
    firestoreRestProbePromise,
    adminProbePromise,
  ]);

  const latencyMs = Date.now() - start;
  const authReachable = authProbe.reachable || Boolean(adminProbe.authConnected);
  const firestoreReachable = hasServiceAccountEnv
    ? Boolean(adminProbe.firestoreConnected)
    : firestoreRestProbe.reachable;

  const connected = hasServiceAccountEnv
    ? Boolean(adminProbe.connected && authReachable)
    : Boolean(authProbe.reachable && firestoreRestProbe.reachable);

  const errorReasons = [
    authProbe.error,
    !hasServiceAccountEnv ? firestoreRestProbe.error : undefined,
    adminProbe.error,
  ].filter(Boolean);

  return {
    configured: true,
    connected,
    status: connected ? "connected" : authReachable || firestoreReachable ? "degraded" : "error",
    projectId: cfg.projectId,
    firestoreDatabaseId: cfg.firestoreDatabaseId,
    authReachable,
    firestoreReachable,
    adminSdk: adminProbe,
    latencyMs,
    message: connected
      ? hasServiceAccountEnv
        ? "Firebase Admin SDK (Auth + Firestore) is connected."
        : "Firebase Auth and Firestore backend endpoints are reachable."
      : "Firebase connectivity check reported degraded or unreachable status.",
    ...(errorReasons.length > 0 ? { error: errorReasons.join(" | ") } : {}),
  };
}

export async function runFullHealthCheck(): Promise<BackendHealthSummary> {
  const [supabase, firebase] = await Promise.all([checkSupabaseHealth(), checkFirebaseHealth()]);
  const geminiConfigured = hasGeminiApiKey();

  const supabaseHealthyOrUnused = !supabase.configured || supabase.connected;
  const firebaseHealthyOrUnused = !firebase.configured || firebase.connected;
  const status: BackendHealthSummary["status"] =
    geminiConfigured && supabaseHealthyOrUnused && firebaseHealthyOrUnused ? "ok" : "degraded";

  const platform: BackendHealthSummary["runtime"]["platform"] =
    process.env.VERCEL === "1" || process.env.VERCEL_ENV
      ? "vercel"
      : process.env.RENDER === "true" || process.env.RENDER_SERVICE_ID
      ? "render"
      : "node";

  return {
    status,
    ok: true,
    apiStatus: "ok",
    timestamp: new Date().toISOString(),
    uptimeSec: Math.round(process.uptime()),
    runtime: {
      platform,
      nodeVersion: process.version,
      nodeEnv: process.env.NODE_ENV || "development",
      ...(process.env.VERCEL_REGION ? { region: process.env.VERCEL_REGION } : {}),
    },
    availability: {
      gemini: geminiConfigured,
      firebase: Boolean(firebase.configured && firebase.connected),
      supabase: Boolean(supabase.configured && supabase.connected),
      voiceRoutes: true,
      serverInitialized: true,
    },
    checks: {
      gemini: {
        configured: geminiConfigured,
      },
      voice: {
        available: true,
        configEndpoint: "/api/voice/config",
      },
      supabase,
      firebase,
    },
  };
}
