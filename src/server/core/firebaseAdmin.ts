import fs from "fs";
import path from "path";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

export interface FirebaseRuntimeConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  hasPlaceholder: boolean;
  configSource: "file" | "env" | "none";
}

let cachedConfig: FirebaseRuntimeConfig | null = null;
let dbAdminInstance: any = null;
let authAdminInstance: any = null;
let messagingAdminInstance: any = null;
let lastAdminInitError: string | null = null;

export function getFirebaseRuntimeConfig(): FirebaseRuntimeConfig {
  if (cachedConfig) return cachedConfig;

  let projectId = String(
    process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ""
  ).trim();
  let apiKey = String(
    process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || ""
  ).trim();
  let authDomain = String(
    process.env.FIREBASE_AUTH_DOMAIN || process.env.VITE_FIREBASE_AUTH_DOMAIN || ""
  ).trim();
  let firestoreDatabaseId = String(
    process.env.FIREBASE_DATABASE_ID || "(default)"
  ).trim();
  let configSource: "file" | "env" | "none" = projectId ? "env" : "none";

  try {
    const configPath = path.join(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(configPath)) {
      const configRaw = fs.readFileSync(configPath, "utf8");
      const config = JSON.parse(configRaw);
      if (config.projectId) {
        projectId = String(config.projectId).trim();
        configSource = "file";
      }
      if (config.apiKey) apiKey = String(config.apiKey).trim();
      if (config.authDomain) authDomain = String(config.authDomain).trim();
      if (config.firestoreDatabaseId) {
        firestoreDatabaseId = String(config.firestoreDatabaseId).trim();
      }
    }
  } catch {}

  const hasPlaceholder =
    !projectId ||
    projectId === "remixed-project-id" ||
    firestoreDatabaseId === "remixed-firestore-database-id";

  cachedConfig = {
    projectId,
    apiKey,
    authDomain,
    firestoreDatabaseId: firestoreDatabaseId || "(default)",
    hasPlaceholder,
    configSource,
  };
  return cachedConfig;
}

export function getFirebaseAdminInitError(): string | null {
  return lastAdminInitError;
}

export function ensureFirebaseAdminInitialized(): void {
  if (getApps().length) return;
  const cfg = getFirebaseRuntimeConfig();
  if (cfg.hasPlaceholder) {
    lastAdminInitError = "Firebase project config is missing or holds placeholder values.";
    return;
  }

  try {
    lastAdminInitError = null;
    let initialized = false;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
      try {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
        if (cfg.projectId && serviceAccount.project_id && serviceAccount.project_id !== cfg.projectId) {
          console.warn(
            `\n[WARNING] Project ID Mismatch!\nYour service account is for "${serviceAccount.project_id}", but your client app uses "${cfg.projectId}". Ignoring service account and using Application Default Credentials for ${cfg.projectId}.\n`
          );
          initializeApp({ projectId: cfg.projectId });
          initialized = true;
        } else {
          initializeApp({
            credential: cert(serviceAccount),
            projectId: serviceAccount.project_id || cfg.projectId,
          });
          initialized = true;
        }
      } catch (e: any) {
        lastAdminInitError = `Invalid FIREBASE_SERVICE_ACCOUNT_KEY: ${e?.message || "parse error"}`;
        console.error("Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY, falling back to default.", e);
      }
    }

    if (!initialized) {
      if (cfg.projectId) {
        initializeApp({ projectId: cfg.projectId });
      } else {
        initializeApp();
      }
    }
  } catch (err: any) {
    lastAdminInitError = err?.message || "Firebase Admin initialization error";
    console.error("Firebase Admin initialization error (handled):", err);
  }
}

export function hasServiceAccountKeyConfigured(): boolean {
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_KEY || "").trim();
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return Boolean(parsed && parsed.client_email && parsed.private_key);
  } catch {
    return false;
  }
}

export function getDbAdmin(): any {
  if (!dbAdminInstance) {
    ensureFirebaseAdminInitialized();
    const cfg = getFirebaseRuntimeConfig();
    if (cfg.hasPlaceholder) return null;
    try {
      const apps = getApps();
      const app = apps.length ? apps[0] : undefined;
      if (!app) return null;
      dbAdminInstance =
        cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== "(default)"
          ? getFirestore(app, cfg.firestoreDatabaseId)
          : getFirestore(app);
    } catch (e: any) {
      lastAdminInitError = e?.message || "Firestore initialization error";
      console.error("Firestore getDbAdmin error (handled):", e);
    }
  }
  return dbAdminInstance;
}

export function getAuthAdmin(): any {
  if (!authAdminInstance) {
    ensureFirebaseAdminInitialized();
    const cfg = getFirebaseRuntimeConfig();
    if (cfg.hasPlaceholder) return null;
    try {
      const apps = getApps();
      if (!apps.length) return null;
      authAdminInstance = getAuth(apps[0]);
    } catch (e: any) {
      lastAdminInitError = e?.message || "Firebase Auth Admin initialization error";
      console.error("Firebase getAuthAdmin error (handled):", e);
    }
  }
  return authAdminInstance;
}

export function getMessagingAdmin(): any {
  if (!messagingAdminInstance) {
    ensureFirebaseAdminInitialized();
    const cfg = getFirebaseRuntimeConfig();
    if (cfg.hasPlaceholder) return null;
    try {
      const apps = getApps();
      if (!apps.length) return null;
      messagingAdminInstance = getMessaging(apps[0]);
    } catch (e: any) {
      lastAdminInitError = e?.message || "Firebase Messaging Admin initialization error";
      console.error("Firebase getMessagingAdmin error (handled):", e);
    }
  }
  return messagingAdminInstance;
}

export const dbAdmin: any = new Proxy(
  {},
  {
    get: (_, prop) => {
      const db = getDbAdmin();
      if (!db) return undefined;
      const val = db[prop];
      return typeof val === "function" ? val.bind(db) : val;
    },
  }
);

export const authAdmin: any = new Proxy(
  {},
  {
    get: (_, prop) => {
      const auth = getAuthAdmin();
      if (!auth) return undefined;
      const val = auth[prop];
      return typeof val === "function" ? val.bind(auth) : val;
    },
  }
);
