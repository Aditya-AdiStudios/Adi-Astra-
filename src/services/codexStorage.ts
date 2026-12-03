import {
  CodexAttachment,
  CodexProject,
  CodexVersion,
  CodexFramework,
  CodexModelName,
  CodexTheme,
  normalizeCodexModelName,
} from "../types/codex";
import { db, isFirestoreQuotaExceeded } from "./firebase";
import { doc, setDoc, getDoc, getDocs, collection, deleteDoc } from "firebase/firestore";

const LEGACY_PROJECTS_KEY = "adi_codex_projects_v2";
const LEGACY_ACTIVE_ID_KEY = "adi_codex_active_id_v2";
const LEGACY_SETTINGS_KEY = "adi_codex_settings_v2";

function getProjectsKey(userId?: string): string {
  return userId ? `adi_codex_projects_v2_${userId}` : LEGACY_PROJECTS_KEY;
}

function getActiveIdKey(userId?: string): string {
  return userId ? `adi_codex_active_id_v2_${userId}` : LEGACY_ACTIVE_ID_KEY;
}

function getSettingsKey(userId?: string): string {
  return userId ? `adi_codex_settings_v2_${userId}` : LEGACY_SETTINGS_KEY;
}

export interface CodexUserSettings {
  theme: CodexTheme;
  model: CodexModelName;
  defaultFramework: CodexFramework;
}

export const DEFAULT_CODEX_SETTINGS: CodexUserSettings = {
  theme: "dark",
  model: "Adi Codex 2.0",
  defaultFramework: "React",
};

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, val: string) {
  try {
    localStorage.setItem(key, val);
  } catch (err) {
    console.warn("[CodexStorage] Storage write failed", err);
  }
}

export function cleanForFirestore(data: any): any {
  if (data === undefined) return null;
  if (data === null || typeof data !== "object") return data;

  if (Array.isArray(data)) {
    return data
      .map((item) => (item === undefined ? null : cleanForFirestore(item)))
      .filter((item) => item !== undefined);
  }

  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) {
      cleaned[key] = cleanForFirestore(value);
    }
  }
  return cleaned;
}

export function loadCodexSettings(userId?: string): CodexUserSettings {
  const raw = safeGet(getSettingsKey(userId)) || (userId ? safeGet(LEGACY_SETTINGS_KEY) : null);
  if (!raw) return DEFAULT_CODEX_SETTINGS;
  try {
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CODEX_SETTINGS,
      ...parsed,
      model: normalizeCodexModelName(parsed?.model),
    };
  } catch {
    return DEFAULT_CODEX_SETTINGS;
  }
}

export function saveCodexSettings(settings: CodexUserSettings, userId?: string) {
  const normalized: CodexUserSettings = {
    ...settings,
    model: normalizeCodexModelName(settings.model),
  };
  safeSet(getSettingsKey(userId), JSON.stringify(normalized));
  if (userId && !isFirestoreQuotaExceeded()) {
    try {
      const sanitized = cleanForFirestore(normalized);
      setDoc(doc(db, "users", userId, "settings", "codex"), sanitized, { merge: true }).catch((err) =>
        console.warn("[CodexStorage] Cloud settings sync skipped:", err?.message || err)
      );
    } catch (err) {
      console.warn("[CodexStorage] Cloud settings sync error", err);
    }
  }
}

export async function loadCloudCodexSettings(userId: string): Promise<CodexUserSettings | null> {
  if (!userId || isFirestoreQuotaExceeded()) return null;
  try {
    const snap = await getDoc(doc(db, "users", userId, "settings", "codex"));
    if (!snap.exists()) return null;
    const data = snap.data() as any;
    const merged: CodexUserSettings = {
      ...DEFAULT_CODEX_SETTINGS,
      ...data,
      model: normalizeCodexModelName(data?.model),
    };
    safeSet(getSettingsKey(userId), JSON.stringify(merged));
    return merged;
  } catch (err: any) {
    console.warn("[CodexStorage] Failed loading cloud settings:", err?.message || err);
    return null;
  }
}

export function loadLocalProjects(userId?: string): CodexProject[] {
  const scoped = safeGet(getProjectsKey(userId));
  const raw = scoped || (userId ? safeGet(LEGACY_PROJECTS_KEY) : null);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p: CodexProject) => ({
      ...p,
      model: p.model ? normalizeCodexModelName(p.model) : undefined,
    }));
  } catch {
    return [];
  }
}

const MAX_PERSISTED_VERSIONS = 5;
const lastCloudSyncedAt = new Map<string, number>();
let pendingLocalTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCloudTimer: ReturnType<typeof setTimeout> | null = null;
let pendingFlushState: { projects: CodexProject[]; userId?: string } | null = null;

function sanitizeAttachmentsForStorage(attachments?: CodexAttachment[]): CodexAttachment[] | undefined {
  if (!Array.isArray(attachments) || attachments.length === 0) return attachments;
  return attachments.map((att) => {
    const type = String(att.type || "");
    const next: CodexAttachment = {
      id: att.id,
      name: att.name,
      type: att.type,
      size: att.size,
    };
    if (att.dataUrl) {
      // Preserve lightweight image thumbnails (< 48 KB); strip large videos/images/PDFs so storage quotas stay healthy
      if (type.startsWith("image/") && att.dataUrl.length <= 48000) {
        next.dataUrl = att.dataUrl;
      }
    }
    if (typeof att.textContent === "string" && att.textContent.length > 0) {
      next.textContent =
        att.textContent.length > 4000 ? `${att.textContent.slice(0, 4000)}\n... [truncated in history]` : att.textContent;
    }
    return next;
  });
}

function compactProjectForStorage(p: CodexProject): CodexProject {
  const compactedVersions =
    Array.isArray(p.versions) && p.versions.length > MAX_PERSISTED_VERSIONS
      ? p.versions.slice(0, MAX_PERSISTED_VERSIONS)
      : p.versions;
  const hasHeavyAttachments = Array.isArray(p.messages) && p.messages.some((m) => m.attachments && m.attachments.length > 0);
  if (!hasHeavyAttachments && compactedVersions === p.versions) {
    return p;
  }
  return {
    ...p,
    ...(compactedVersions !== p.versions ? { versions: compactedVersions } : {}),
    ...(hasHeavyAttachments
      ? {
          messages: p.messages.map((m) =>
            m.attachments && m.attachments.length > 0
              ? { ...m, attachments: sanitizeAttachmentsForStorage(m.attachments) }
              : m
          ),
        }
      : {}),
  };
}

export function markCloudSyncedProjects(projects: CodexProject[]) {
  for (const p of projects) {
    if (p && p.id) {
      lastCloudSyncedAt.set(p.id, p.updatedAt || 0);
    }
  }
}

let _lastCodexProjectsSerialized = "";
let _pendingCodexIdleHandle: number | null = null;

export function persistProjectsLocalOnly(projects: CodexProject[], userId?: string) {
  const compacted = projects.map(compactProjectForStorage);
  const serialized = JSON.stringify(compacted);
  if (serialized === _lastCodexProjectsSerialized) return;
  _lastCodexProjectsSerialized = serialized;
  safeSet(getProjectsKey(userId), serialized);
}

export function syncDirtyProjectsToCloud(projects: CodexProject[], userId?: string) {
  if (!userId || projects.length === 0 || isFirestoreQuotaExceeded()) return;
  const recent = projects.slice(0, 8);
  for (const p of recent) {
    const stamp = p.updatedAt || 0;
    const prevStamp = lastCloudSyncedAt.get(p.id);
    if (prevStamp !== undefined && prevStamp >= stamp) {
      continue;
    }
    lastCloudSyncedAt.set(p.id, stamp);
    try {
      const compact = compactProjectForStorage({ ...p, ownerId: p.ownerId || userId });
      const sanitized = cleanForFirestore(compact);
      setDoc(doc(db, "users", userId, "codex_projects", p.id), sanitized, { merge: true }).catch((err) => {
        lastCloudSyncedAt.delete(p.id);
        console.warn("[CodexStorage] Firestore setDoc skipped:", err?.message || err);
      });
    } catch (err) {
      lastCloudSyncedAt.delete(p.id);
      console.warn("[CodexStorage] Firestore sync error:", err);
    }
  }
}

export function saveLocalProjects(projects: CodexProject[], userId?: string) {
  persistProjectsLocalOnly(projects, userId);
  syncDirtyProjectsToCloud(projects, userId);
}

export function scheduleProjectsPersistence(projects: CodexProject[], userId?: string) {
  pendingFlushState = { projects, userId };

  if (pendingLocalTimer) clearTimeout(pendingLocalTimer);
  if (_pendingCodexIdleHandle !== null && typeof window !== "undefined") {
    if (typeof (window as any).cancelIdleCallback === "function") {
      (window as any).cancelIdleCallback(_pendingCodexIdleHandle);
    } else {
      clearTimeout(_pendingCodexIdleHandle);
    }
    _pendingCodexIdleHandle = null;
  }

  pendingLocalTimer = setTimeout(() => {
    pendingLocalTimer = null;
    if (!pendingFlushState) return;
    const run = () => {
      _pendingCodexIdleHandle = null;
      if (pendingFlushState) {
        persistProjectsLocalOnly(pendingFlushState.projects, pendingFlushState.userId);
      }
    };
    if (typeof window !== "undefined" && typeof (window as any).requestIdleCallback === "function") {
      _pendingCodexIdleHandle = (window as any).requestIdleCallback(run, { timeout: 2000 });
    } else {
      run();
    }
  }, 950);

  if (userId && !isFirestoreQuotaExceeded()) {
    if (pendingCloudTimer) clearTimeout(pendingCloudTimer);
    pendingCloudTimer = setTimeout(() => {
      pendingCloudTimer = null;
      if (pendingFlushState) {
        syncDirtyProjectsToCloud(pendingFlushState.projects, pendingFlushState.userId);
      }
    }, 2000);
  }
}

export function flushProjectsPersistence() {
  if (pendingLocalTimer) {
    clearTimeout(pendingLocalTimer);
    pendingLocalTimer = null;
  }
  if (_pendingCodexIdleHandle !== null && typeof window !== "undefined") {
    if (typeof (window as any).cancelIdleCallback === "function") {
      (window as any).cancelIdleCallback(_pendingCodexIdleHandle);
    } else {
      clearTimeout(_pendingCodexIdleHandle);
    }
    _pendingCodexIdleHandle = null;
  }
  if (pendingCloudTimer) {
    clearTimeout(pendingCloudTimer);
    pendingCloudTimer = null;
  }
  if (pendingFlushState) {
    const { projects, userId } = pendingFlushState;
    pendingFlushState = null;
    persistProjectsLocalOnly(projects, userId);
    syncDirtyProjectsToCloud(projects, userId);
  }
}

export async function loadCloudProjects(userId: string): Promise<CodexProject[]> {
  const local = loadLocalProjects(userId);
  if (!userId || isFirestoreQuotaExceeded()) return local;
  try {
    const colRef = collection(db, "users", userId, "codex_projects");
    const snap = await getDocs(colRef);
    const remote: CodexProject[] = [];
    snap.forEach((d) => {
      const data = d.data() as CodexProject;
      if (data && data.id) {
        remote.push({
          ...data,
          model: data.model ? normalizeCodexModelName(data.model) : undefined,
        });
      }
    });
    if (remote.length === 0) return local;

    markCloudSyncedProjects(remote);
    const map = new Map<string, CodexProject>();
    for (const p of remote) map.set(p.id, p);
    for (const p of local) {
      const existing = map.get(p.id);
      if (!existing || (p.updatedAt || 0) >= (existing.updatedAt || 0)) {
        map.set(p.id, p);
      }
    }
    const merged = Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    persistProjectsLocalOnly(merged, userId);
    return merged;
  } catch (err: any) {
    console.warn("[CodexStorage] Failed loading cloud projects:", err?.message || err);
    return local;
  }
}

export async function deleteCloudProject(userId: string | undefined, projectId: string): Promise<void> {
  if (!userId || !projectId || isFirestoreQuotaExceeded()) return;
  try {
    await deleteDoc(doc(db, "users", userId, "codex_projects", projectId));
  } catch (err: any) {
    console.warn("[CodexStorage] Cloud delete skipped:", err?.message || err);
  }
}

export function getActiveProjectId(userId?: string): string | null {
  return safeGet(getActiveIdKey(userId)) || (userId ? safeGet(LEGACY_ACTIVE_ID_KEY) : null);
}

export function setActiveProjectId(id: string | null, userId?: string) {
  const key = getActiveIdKey(userId);
  if (id) {
    safeSet(key, id);
  } else {
    try {
      localStorage.removeItem(key);
    } catch {}
  }
}

export function createNewProject(
  name: string,
  framework: CodexFramework,
  initialPrompt?: string,
  model: CodexModelName = "Adi Codex 2.0",
  ownerId?: string,
  withStarterFiles = false,
  initialAttachments?: CodexAttachment[]
): CodexProject {
  const id = "proj_" + Math.random().toString(36).substring(2, 9) + "_" + Date.now();
  const safeModel = normalizeCodexModelName(model);

  let initialFiles: Record<string, string> = {};
  let activeFilePath = "";

  if (withStarterFiles && framework !== "Auto") {
    if (framework === "HTML") {
      activeFilePath = "index.html";
      initialFiles = {
        "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; }
  </style>
</head>
<body class="bg-slate-950 text-white min-h-screen flex items-center justify-center p-6">
  <main class="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center shadow-xl">
    <h1 class="text-2xl font-bold mb-2">${name}</h1>
    <p class="text-slate-400 text-sm mb-5">Workspace initialized for ${name}.</p>
    <button id="actionBtn" class="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 font-medium transition-all">Launch</button>
  </main>
  <script>
    document.getElementById('actionBtn')?.addEventListener('click', () => {
      console.log('${name} active');
    });
  </script>
</body>
</html>`,
      };
    } else if (framework === "Next.js") {
      activeFilePath = "app/page.tsx";
      initialFiles = {
        "package.json": JSON.stringify(
          {
            name: name.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "adi-nextjs-app",
            version: "1.0.0",
            private: true,
            scripts: {
              dev: "next dev",
              build: "next build",
              start: "next start",
            },
            dependencies: {
              next: "^15.0.0",
              react: "^19.0.0",
              "react-dom": "^19.0.0",
            },
          },
          null,
          2
        ),
        "next.config.mjs": `/** @type {import('next').NextConfig} */\nconst nextConfig = {};\nexport default nextConfig;\n`,
        "app/layout.tsx": `import React from 'react';\n\nexport const metadata = { title: ${JSON.stringify(name)} };\n\nexport default function RootLayout({ children }: { children: React.ReactNode }) {\n  return (\n    <html lang="en">\n      <body className="bg-slate-950 text-white antialiased">{children}</body>\n    </html>\n  );\n}\n`,
        "app/page.tsx": `export default function HomePage() {\n  return (\n    <main className="min-h-screen flex items-center justify-center p-8 bg-slate-950 text-white">\n      <div className="max-w-lg text-center space-y-3">\n        <h1 className="text-3xl font-bold">${name}</h1>\n        <p className="text-slate-400 text-sm">Next.js App Router workspace ready.</p>\n      </div>\n    </main>\n  );\n}\n`,
      };
    } else if (framework === "XR Blocks") {
      activeFilePath = "src/main.ts";
      initialFiles = {
        "package.json": JSON.stringify(
          {
            name: name.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "adi-xrblocks-app",
            version: "1.0.0",
            private: true,
            type: "module",
            scripts: {
              dev: "vite",
              build: "vite build",
            },
            dependencies: {
              xrblocks: "^0.24.0",
              three: "^0.186.0",
            },
          },
          null,
          2
        ),
        "index.html": `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${name} — XR Blocks</title>\n</head>\n<body style="margin:0;overflow:hidden;background:#050711;">\n  <script type="module" src="/src/main.ts"></script>\n</body>\n</html>`,
        "src/main.ts": `import * as THREE from 'three';\nimport * as xb from 'xrblocks';\n\nclass MainScene extends xb.Script {\n  private cube?: THREE.Mesh;\n\n  init() {\n    const light = new THREE.DirectionalLight(0xffffff, 1.5);\n    light.position.set(2, 4, 3);\n    this.add(light);\n    this.add(new THREE.AmbientLight(0xffffff, 0.5));\n\n    this.cube = new THREE.Mesh(\n      new THREE.BoxGeometry(0.4, 0.4, 0.4),\n      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.3, metalness: 0.4 })\n    );\n    this.cube.position.set(0, 1.4, -1.5);\n    this.add(this.cube);\n  }\n\n  update() {\n    if (this.cube) {\n      this.cube.rotation.y += 0.015;\n    }\n  }\n}\n\nconst options = new xb.Options();\nxb.add(new MainScene());\nxb.init(options);\n`,
      };
    } else if (framework === "Android") {
      activeFilePath = "app/src/main/java/com/adicodex/app/MainActivity.kt";
      initialFiles = {
        "app/src/main/java/com/adicodex/app/MainActivity.kt": `package com.adicodex.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    MainScreen()
                }
            }
        }
    }
}

@Composable
fun MainScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            text = "${name}",
            style = MaterialTheme.typography.headlineLarge
        )
        Spacer(modifier = Modifier.height(16.dp))
        Button(onClick = { /* Action */ }) {
            Text("Launch App")
        }
    }
}`,
        "app/src/main/AndroidManifest.xml": `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:allowBackup="true"
        android:label="${name}"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>`,
        "app/build.gradle.kts": `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.adicodex.app"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.adicodex.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
    }
}`,
        "settings.gradle.kts": `rootProject.name = "${name.replace(/"/g, "")}"\ninclude(":app")\n`,
        "gradle.properties": `org.gradle.jvmargs=-Xmx2048m\nandroid.useAndroidX=true\n`,
      };
    } else if (framework === "Vue") {
      activeFilePath = "src/App.vue";
      initialFiles = {
        "package.json": JSON.stringify(
          {
            name: name.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "adi-vue-app",
            version: "1.0.0",
            private: true,
            type: "module",
            scripts: { dev: "vite", build: "vite build" },
            dependencies: { vue: "^3.5.13" },
            devDependencies: { "@vitejs/plugin-vue": "^5.2.1", vite: "^6.4.2", typescript: "~5.8.2" },
          },
          null,
          2
        ),
        "index.html": `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${name}</title>\n  <script src="https://cdn.tailwindcss.com"></script>\n</head>\n<body class="bg-slate-950 text-white">\n  <div id="app"></div>\n  <script type="module" src="/src/main.ts"></script>\n</body>\n</html>`,
        "src/main.ts": `import { createApp } from 'vue';\nimport App from './App.vue';\ncreateApp(App).mount('#app');\n`,
        "src/App.vue": `<script setup lang="ts">\nimport { ref } from 'vue';\nconst count = ref(0);\n</script>\n\n<template>\n  <div class="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">\n    <div class="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center shadow-2xl">\n      <h1 class="text-2xl font-bold mb-2">${name}</h1>\n      <p class="text-slate-400 text-sm mb-6">Vue 3 + Vite workspace ready for Adi Codex.</p>\n      <button @click="count++" class="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold transition-all">\n        Count: {{ count }}\n      </button>\n    </div>\n  </div>\n</template>\n`,
      };
    } else if (framework === "TypeScript") {
      activeFilePath = "src/main.ts";
      initialFiles = {
        "package.json": JSON.stringify(
          {
            name: name.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "adi-ts-app",
            version: "1.0.0",
            private: true,
            type: "module",
            scripts: { dev: "vite", build: "vite build", lint: "tsc --noEmit" },
            devDependencies: { vite: "^6.4.2", typescript: "~5.8.2" },
          },
          null,
          2
        ),
        "index.html": `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${name}</title>\n  <script src="https://cdn.tailwindcss.com"></script>\n</head>\n<body class="bg-slate-950 text-white">\n  <div id="app"></div>\n  <script type="module" src="/src/main.ts"></script>\n</body>\n</html>`,
        "src/main.ts": `const root = document.getElementById('app');\nif (root) {\n  root.innerHTML = '<main class="min-h-screen flex items-center justify-center p-6"><div class="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center"><h1 class="text-2xl font-bold mb-2">${name}</h1><p class="text-slate-400 text-sm">TypeScript + Vite workspace ready.</p></div></main>';\n}\n`,
      };
    } else {
      activeFilePath = "src/App.tsx";
      initialFiles = {
        "package.json": JSON.stringify(
          {
            name: name.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "adi-react-app",
            version: "1.0.0",
            private: true,
            type: "module",
            scripts: {
              dev: "vite",
              build: "vite build",
            },
            dependencies: {
              react: "^19.0.0",
              "react-dom": "^19.0.0",
              "lucide-react": "^0.500.0",
            },
          },
          null,
          2
        ),
        "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name}</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-slate-950 text-white">
  <div id="root"></div>
  <script type="module" src="/src/main.tsx"></script>
</body>
</html>`,
        "src/main.tsx": `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);`,
        "src/App.tsx": `import React, { useState } from 'react';

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 font-sans">
      <div className="max-w-md w-full bg-slate-900/90 border border-slate-800 rounded-3xl p-8 text-center shadow-2xl">
        <h1 className="text-3xl font-extrabold tracking-tight mb-2">${name}</h1>
        <p className="text-slate-400 text-sm mb-6">React + Vite workspace ready for Adi Codex.</p>
        <button
          onClick={() => setCount((c) => c + 1)}
          className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 font-semibold transition-all"
        >
          Count: {count}
        </button>
      </div>
    </div>
  );
}`,
        "metadata.json": JSON.stringify(
          {
            name,
            framework,
            version: "1.0.0",
            createdAt: new Date().toISOString(),
            description: initialPrompt || "Created with Adi Codex",
          },
          null,
          2
        ),
      };
    }
  }

  const initialVersions: CodexVersion[] =
    Object.keys(initialFiles).length > 0
      ? [
          {
            id: "v1_" + Date.now(),
            timestamp: Date.now(),
            summary: "Initial project setup (" + framework + ")",
            files: { ...initialFiles },
          },
        ]
      : [];

  return {
    id,
    ownerId,
    name,
    description: initialPrompt || `Interactive ${framework} app`,
    framework,
    detectedFramework: framework,
    files: initialFiles,
    directories: [],
    activeFilePath,
    messages: initialPrompt || (initialAttachments && initialAttachments.length > 0)
      ? [
          {
            id: "msg_user_1",
            role: "user",
            content: initialPrompt || "Analyze the attached files/media and build the project.",
            timestamp: Date.now(),
            attachments: initialAttachments && initialAttachments.length > 0 ? initialAttachments : undefined,
          },
        ]
      : [],
    actions: [],
    versions: initialVersions,
    secrets: {},
    isPublic: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    model: safeModel,
    mode: "default",
  };
}
