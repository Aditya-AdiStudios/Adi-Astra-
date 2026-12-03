import fs from "fs";
import path from "path";
import esbuild from "esbuild";
import { spawn, spawnSync } from "child_process";
import type { CodexFramework, CodexRuntimeStatus } from "../types/codex.ts";
import { codexSandboxManager, type SandboxCommandResult } from "./codexSandboxManager.ts";

const runtimeCacheInflight = new Map<string, Promise<{ ok: boolean; runtimeDir: string; error?: string }>>();

function runNpmInstallAsync(
  runtimeDir: string,
  checkFiles: string[],
  timeoutMs = 120000
): Promise<{ ok: boolean; runtimeDir: string; error?: string }> {
  if (checkFiles.every((f) => fs.existsSync(f))) {
    return Promise.resolve({ ok: true, runtimeDir });
  }
  const existing = runtimeCacheInflight.get(runtimeDir);
  if (existing) return existing;

  const task = new Promise<{ ok: boolean; runtimeDir: string; error?: string }>((resolve) => {
    const child = spawn("npm", ["install", "--no-audit", "--no-fund", "--legacy-peer-deps"], {
      cwd: runtimeDir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill("SIGKILL");
        } catch {}
        resolve({
          ok: false,
          runtimeDir,
          error: (stderr || stdout || `npm install timed out after ${Math.round(timeoutMs / 1000)}s`).trim(),
        });
      }
    }, timeoutMs);

    child.stdout?.on("data", (d) => {
      stdout = (stdout + d.toString()).slice(-16000);
    });
    child.stderr?.on("data", (d) => {
      stderr = (stderr + d.toString()).slice(-16000);
    });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, runtimeDir, error: err.message });
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 0 && checkFiles.every((f) => fs.existsSync(f))) {
          resolve({ ok: true, runtimeDir });
        } else {
          resolve({
            ok: false,
            runtimeDir,
            error: (stderr || stdout || `npm install exited with code ${code}`).trim(),
          });
        }
      }
    });
  }).finally(() => {
    runtimeCacheInflight.delete(runtimeDir);
  });

  runtimeCacheInflight.set(runtimeDir, task);
  return task;
}

export interface SandboxContext {
  projectId: string;
  ownerId: string;
  projectName: string;
  files: Record<string, string>;
  secrets?: Record<string, string>;
  isPublic?: boolean;
}

export interface AdapterDetectionResult {
  framework: CodexFramework;
  confidence: number;
  reason: string;
  packageManager?: "npm" | "pnpm" | "yarn";
  entryPoint?: string;
}

export interface AdapterValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  missingFiles: string[];
  entryFile?: string;
}

export interface AdapterCommandResult extends SandboxCommandResult {
  errors?: string[];
  warnings?: string[];
  limitations?: string[];
  apkPath?: string | null;
}

export interface AdapterServerResult {
  success: boolean;
  state: CodexRuntimeStatus["state"];
  previewUrl: string | null;
  previewMode: CodexRuntimeStatus["previewMode"];
  port: number | null;
  logs: string[];
  errors: string[];
  limitations: string[];
  emulatorUrl?: string | null;
  apkAvailable?: boolean;
}

export interface FrameworkAdapter {
  readonly id: CodexFramework;
  detectProject(files: Record<string, string>, hintFramework?: string): { matches: boolean; confidence: number; reason: string };
  validateProject(files: Record<string, string>): AdapterValidationResult;
  installDependencies(ctx: SandboxContext, onLog?: (msg: string) => void): Promise<AdapterCommandResult>;
  runLint(ctx: SandboxContext): Promise<AdapterCommandResult>;
  runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult>;
  runTests(ctx: SandboxContext): Promise<AdapterCommandResult>;
  startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult>;
  buildProject(ctx: SandboxContext): Promise<AdapterCommandResult>;
  stopDevelopmentServer(ctx: SandboxContext): Promise<void>;
  getPreviewUrl(ctx: SandboxContext): string | null;
  collectLogs(ctx: SandboxContext): string[];
  collectErrors(ctx: SandboxContext): string[];
}

export function detectPackageManager(files: Record<string, string>): "npm" | "pnpm" | "yarn" {
  const keys = Object.keys(files || {});
  if (keys.includes("pnpm-lock.yaml")) return "pnpm";
  if (keys.includes("yarn.lock")) return "yarn";
  return "npm";
}

function getFileKeys(files: Record<string, string>): string[] {
  return Object.keys(files || {});
}

function allCodeContains(files: Record<string, string>, regex: RegExp): boolean {
  for (const [k, v] of Object.entries(files || {})) {
    if (typeof v === "string" && /\.(tsx?|jsx?|mjs|html|kt|java|xml|kts|json|vue|py)$/i.test(k)) {
      if (regex.test(v)) return true;
    }
  }
  return false;
}

function safeParsePackageJson(files: Record<string, string>): any {
  try {
    if (files["package.json"]) {
      return JSON.parse(files["package.json"]);
    }
  } catch {}
  return null;
}

function hasDependency(pkg: any, name: string): boolean {
  return Boolean(pkg?.dependencies?.[name] || pkg?.devDependencies?.[name]);
}

function extractImportedPackages(files: Record<string, string>): string[] {
  const pkgs = new Set<string>();
  const importRe = /(?:import\s+[\s\S]*?\s+from\s+|import\s+|require\s*\()\s*["']([^"'.][^"']*)["']/g;
  for (const [fname, content] of Object.entries(files || {})) {
    if (!/\.(tsx?|jsx?|mjs|vue)$/i.test(fname) || typeof content !== "string") continue;
    let m: RegExpExecArray | null;
    importRe.lastIndex = 0;
    while ((m = importRe.exec(content)) !== null) {
      const mod = m[1];
      if (!mod || mod.startsWith("@/") || mod.startsWith("~/") || mod.startsWith("http://") || mod.startsWith("https://")) {
        continue;
      }
      const parts = mod.split("/");
      const pkgName = mod.startsWith("@") && parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
      if (
        [
          "fs",
          "path",
          "crypto",
          "http",
          "https",
          "url",
          "os",
          "stream",
          "util",
          "events",
          "buffer",
          "child_process",
          "net",
          "node:fs",
          "node:path",
          "node:http",
          "react-dom/client",
        ].includes(pkgName)
      ) {
        continue;
      }
      pkgs.add(pkgName);
    }
  }
  return Array.from(pkgs);
}

function htmlHasModuleScript(html: string): boolean {
  return /<script[^>]*type=["']module["'][^>]*src=/i.test(html || "");
}

function hasTailwindUsage(files: Record<string, string>): boolean {
  for (const [k, v] of Object.entries(files || {})) {
    if (/\.(css|scss)$/i.test(k) && typeof v === "string") {
      if (/@import\s+["']tailwindcss["']|@tailwind\s+(base|components|utilities)/.test(v)) {
        return true;
      }
    }
  }
  return false;
}

async function runNodeProjectTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
  const pkg = safeParsePackageJson(ctx.files);
  const testScript = String(pkg?.scripts?.test || "").trim();
  const keys = getFileKeys(ctx.files);
  const testFiles = keys.filter((k) => /\.(test|spec)\.(ts|tsx|js|jsx|mjs)$/i.test(k));

  if (testScript && !testScript.includes("no test specified")) {
    const cmd = /\bvitest\b/i.test(testScript) ? "npx vitest run" : "npm test";
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, cmd, { timeoutMs: 60000 });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  if (testFiles.length === 0) {
    return {
      success: false,
      exitCode: 1,
      stdout: "",
      stderr: "No test files (*.test.* / *.spec.*) or valid package.json scripts.test found in project workspace.",
      combinedOutput: "No test files (*.test.* / *.spec.*) or valid package.json scripts.test found in project workspace.",
      errors: ["No test files or test script configured."],
      durationMs: 5,
      command: "test-discovery",
    };
  }

  if (pkg?.devDependencies?.vitest || pkg?.dependencies?.vitest) {
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx vitest run", { timeoutMs: 60000 });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  const nodeTestable = testFiles.filter((f) => /\.(js|mjs|ts)$/i.test(f));
  if (nodeTestable.length > 0) {
    const res = await codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `node --test ${nodeTestable.slice(0, 10).join(" ")}`,
      { timeoutMs: 45000 }
    );
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  return {
    success: false,
    exitCode: 1,
    stdout: "",
    stderr: `Found ${testFiles.length} JSX/TSX test file(s) (${testFiles.join(", ")}), but no test runner (e.g. vitest) is installed in package.json.`,
    combinedOutput: `Found ${testFiles.length} JSX/TSX test file(s), but no test runner (e.g. vitest) is installed in package.json.`,
    errors: ["No test runner installed for JSX/TSX test files."],
    durationMs: 5,
    command: "node --test",
  };
}

function getFrameworkMarkers(files: Record<string, string>) {
  const keys = getFileKeys(files);
  const pkg = safeParsePackageJson(files);
  const hasXR =
    hasDependency(pkg, "xrblocks") ||
    allCodeContains(files, /from\s+["']xrblocks(?:\/[^"']*)?["']|\bxb\.Script\b|\bxb\.init\b|\bnew\s+xb\.Options\b/);
  const hasAndroid = keys.some(
    (k) =>
      k.endsWith("AndroidManifest.xml") ||
      k.endsWith("build.gradle.kts") ||
      k.endsWith("build.gradle") ||
      k.endsWith(".kt") ||
      k.endsWith(".java")
  );
  const hasNext =
    hasDependency(pkg, "next") ||
    keys.some(
      (k) =>
        /^next\.config\.(js|mjs|ts|cjs)$/.test(k) ||
        /^(?:src\/)?app\/(?:page|layout)\.(tsx|jsx|ts|js)$/.test(k) ||
        /^(?:src\/)?pages\/(?:index|_app)\.(tsx|jsx|ts|js)$/.test(k)
    );
  const hasVue =
    hasDependency(pkg, "vue") ||
    hasDependency(pkg, "nuxt") ||
    keys.some((k) => /\.vue$/i.test(k)) ||
    allCodeContains(files, /from\s+["']vue["']|@vitejs\/plugin-vue/);
  const hasAngular =
    hasDependency(pkg, "@angular/core") ||
    keys.some((k) => k === "angular.json" || k.endsWith(".component.ts")) ||
    allCodeContains(files, /from\s+["']@angular\/core["']/);
  const hasReact =
    !hasNext &&
    (hasDependency(pkg, "react") ||
      keys.some((k) => /\.(tsx|jsx)$/i.test(k)) ||
      allCodeContains(files, /@vitejs\/plugin-react/));
  const hasFlutter =
    keys.some((k) => k === "pubspec.yaml" || k.endsWith(".dart")) ||
    allCodeContains(files, /import\s+['"]package:flutter\//);
  const hasPython = keys.some((k) => k.endsWith(".py") || k === "requirements.txt" || k === "pyproject.toml");
  const hasNodeJs =
    !hasXR &&
    !hasAndroid &&
    !hasFlutter &&
    !hasNext &&
    !hasVue &&
    !hasAngular &&
    !hasReact &&
    !hasPython &&
    Boolean(pkg) &&
    !hasDependency(pkg, "vite") &&
    !keys.some((k) => /^vite\.config\./.test(k)) &&
    (hasDependency(pkg, "express") ||
      hasDependency(pkg, "fastify") ||
      hasDependency(pkg, "koa") ||
      keys.some((k) => /^(?:src\/)?(?:server|app|index)\.(?:ts|js|mjs)$/.test(k)));
  const hasTsVite =
    !hasXR &&
    !hasAndroid &&
    !hasFlutter &&
    !hasNext &&
    !hasVue &&
    !hasAngular &&
    !hasReact &&
    !hasPython &&
    !hasNodeJs &&
    (hasDependency(pkg, "vite") ||
      keys.some((k) => /^vite\.config\./.test(k)) ||
      keys.some((k) => k === "tsconfig.json" && keys.some((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))) ||
      (keys.some((k) => k.endsWith(".ts") && !k.endsWith(".d.ts")) && Boolean(pkg)));

  return { keys, pkg, hasXR, hasAndroid, hasFlutter, hasNext, hasVue, hasAngular, hasReact, hasPython, hasNodeJs, hasTsVite };
}

// ============================================================================
// 1. STATIC HTML / CSS / JS ADAPTER
// ============================================================================
export class StaticHtmlAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "HTML";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasXR || m.hasAndroid || m.hasNext || m.hasVue || m.hasAngular || m.hasReact || m.hasPython || m.hasTsVite) {
      return { matches: false, confidence: 0, reason: "Higher-priority multi-file framework markers present" };
    }
    const hasHtml = Boolean(files["index.html"] || m.keys.some((k) => k.endsWith(".html")));
    if (hasHtml) {
      return { matches: true, confidence: 0.95, reason: "Detected index.html without framework bundler dependencies" };
    }
    if (hintFramework === "HTML") {
      return { matches: true, confidence: 0.75, reason: "Project configured as Static HTML" };
    }
    return { matches: false, confidence: 0.1, reason: "No static HTML entry found" };
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];
    const keys = getFileKeys(files);
    const entryFile = files["index.html"] ? "index.html" : keys.find((k) => k.endsWith(".html"));

    if (!entryFile) {
      missingFiles.push("index.html");
      errors.push("Missing entry HTML file (index.html).");
    } else {
      const html = files[entryFile];
      if (!/<html|<body|<div|<script|<style|<main/i.test(html)) {
        warnings.push(`${entryFile} appears minimal or missing standard document structure.`);
      }
    }

    for (const [k, code] of Object.entries(files)) {
      if ((k.endsWith(".js") || k.endsWith(".ts")) && !k.endsWith(".d.ts")) {
        try {
          esbuild.transformSync(code, { loader: k.endsWith(".ts") ? "ts" : "js", target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings, missingFiles, entryFile };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    return {
      success: true,
      exitCode: 0,
      stdout: "Static HTML/CSS/JS project verified — no npm package installation required.",
      stderr: "",
      combinedOutput: "Static HTML/CSS/JS project verified — no npm package installation required.",
      durationMs: 12,
      command: "static-html-verify",
    };
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Validated ${Object.keys(ctx.files).length} static asset(s) with 0 syntax errors.` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid
        ? `HTML/CSS/JS syntax check passed (${val.warnings.length} warning(s)).`
        : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 25,
      command: "html-js-syntax-check",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const { workspaceDir } = codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const val = this.validateProject(ctx.files);
    if (!val.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: val.errors.join("\n"),
        combinedOutput: val.errors.join("\n"),
        errors: val.errors,
        durationMs: Date.now() - start,
        command: "static-build",
      };
    }

    for (const [k, code] of Object.entries(ctx.files)) {
      if (k.endsWith(".ts") && !k.endsWith(".d.ts")) {
        const compiled = esbuild.transformSync(code, { loader: "ts", target: "esnext" });
        const jsOut = path.join(workspaceDir, k.replace(/\.ts$/, ".js"));
        fs.writeFileSync(jsOut, compiled.code, "utf8");
      }
    }

    return {
      success: true,
      exitCode: 0,
      stdout: `Static workspace built and verified (${Object.keys(ctx.files).length} files ready).`,
      stderr: "",
      combinedOutput: `Static workspace built and verified (${Object.keys(ctx.files).length} files ready).`,
      durationMs: Date.now() - start,
      command: "static-build",
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    await codexSandboxManager.stopProcess(ctx.projectId);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      state: val.valid ? "running" : "error",
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "static_server",
      port: null,
      logs: [`Static workspace mounted at ${this.getPreviewUrl(ctx)}`],
      errors: val.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return [`Static server active for ${ctx.projectName}`];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return this.validateProject(ctx.files).errors;
  }
}

// ============================================================================
// 2. REACT / VITE ADAPTER
// ============================================================================
export class ReactViteAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "React";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasNext || m.hasXR || m.hasAndroid || m.hasVue || m.hasAngular) {
      return { matches: false, confidence: 0, reason: "Specialized framework markers take precedence" };
    }
    if (m.hasReact) {
      return { matches: true, confidence: 0.93, reason: "Detected React/JSX/TSX modules" };
    }
    if (hintFramework === "React") {
      return { matches: true, confidence: 0.7, reason: "Project configured as React" };
    }
    return { matches: false, confidence: 0.1, reason: "No React markers found" };
  }

  private resolveEntryAppFile(files: Record<string, string>): string {
    const candidates = ["src/App.tsx", "App.tsx", "src/App.jsx", "App.jsx", "src/App.js", "App.js"];
    for (const c of candidates) if (files[c]) return c;
    return getFileKeys(files).find((k) => /\.(tsx|jsx)$/.test(k)) || "src/App.tsx";
  }

  private async ensureReactRuntimeCache(): Promise<{ ok: boolean; runtimeDir: string; error?: string }> {
    const runtimeDir = path.join(codexSandboxManager.getRuntimeCacheDir(), "react");
    const reactTypesPkg = path.join(runtimeDir, "node_modules", "@types", "react", "package.json");
    const reactDomTypesPkg = path.join(runtimeDir, "node_modules", "@types", "react-dom", "package.json");
    if (fs.existsSync(reactTypesPkg) && fs.existsSync(reactDomTypesPkg)) {
      return { ok: true, runtimeDir };
    }

    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeDir, "package.json"),
      JSON.stringify({
        name: "adi-react-runtime-cache",
        private: true,
        dependencies: {
          "@types/react": "^19.0.0",
          "@types/react-dom": "^19.0.0",
        },
      }),
      "utf8"
    );
    return runNpmInstallAsync(runtimeDir, [reactTypesPkg, reactDomTypesPkg], 60000);
  }

  private materializeViteScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const mergedFiles = { ...ctx.files };

    const entryApp = this.resolveEntryAppFile(mergedFiles);
    const hasMain = Boolean(
      mergedFiles["src/main.tsx"] ||
        mergedFiles["src/main.jsx"] ||
        mergedFiles["main.tsx"] ||
        mergedFiles["main.jsx"] ||
        mergedFiles["src/index.tsx"] ||
        mergedFiles["src/index.jsx"]
    );

    if (!mergedFiles["package.json"]) {
      const imported = extractImportedPackages(mergedFiles);
      const deps: Record<string, string> = {
        react: "^19.0.0",
        "react-dom": "^19.0.0",
        "lucide-react": "^0.546.0",
      };
      for (const pkg of imported) {
        if (!deps[pkg] && !pkg.startsWith("@types/")) {
          deps[pkg] = "latest";
        }
      }
      mergedFiles["package.json"] = JSON.stringify(
        {
          name: ctx.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-codex-react-app",
          private: true,
          version: "1.0.0",
          type: "module",
          scripts: {
            dev: "vite",
            build: "vite build",
            preview: "vite preview",
            lint: "tsc --noEmit",
          },
          dependencies: deps,
          devDependencies: {
            "@vitejs/plugin-react": "^5.2.0",
            vite: "^6.4.2",
            typescript: "~5.8.2",
            "@types/react": "^19.0.0",
            "@types/react-dom": "^19.0.0",
          },
        },
        null,
        2
      );
    }

    if (!hasMain && mergedFiles[entryApp]) {
      const importRel = entryApp.startsWith("src/")
        ? `./${entryApp.replace(/^src\//, "").replace(/\.(tsx|jsx|ts|js)$/, "")}`
        : `../${entryApp.replace(/\.(tsx|jsx|ts|js)$/, "")}`;
      mergedFiles["src/main.tsx"] = `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '${importRel}';
${mergedFiles["index.css"] ? "import '../index.css';" : mergedFiles["src/index.css"] ? "import './index.css';" : ""}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`;
    }

    const usesTailwindDirectives = hasTailwindUsage(mergedFiles);

    if (!mergedFiles["index.html"] || !htmlHasModuleScript(mergedFiles["index.html"])) {
      const mainSrc = mergedFiles["src/main.tsx"]
        ? "/src/main.tsx"
        : mergedFiles["src/main.jsx"]
        ? "/src/main.jsx"
        : mergedFiles["main.tsx"]
        ? "/main.tsx"
        : mergedFiles["src/index.tsx"]
        ? "/src/index.tsx"
        : "/src/main.tsx";
      mergedFiles["index.html"] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ctx.projectName}</title>
    ${usesTailwindDirectives ? "" : '<script src="https://cdn.tailwindcss.com"></script>'}
  </head>
  <body class="bg-slate-950 text-white antialiased">
    <div id="root"></div>
    <script type="module" src="${mainSrc}"></script>
  </body>
</html>
`;
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    mergedFiles["vite.config.sandbox.mjs"] = `import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
${usesTailwindDirectives ? "import tailwindcss from '@tailwindcss/vite';" : ""}

export default defineConfig({
  base: ${JSON.stringify(previewBase)},
  plugins: [react()${usesTailwindDirectives ? ", tailwindcss()" : ""}],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    cors: true,
    allowedHosts: true,
    hmr: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
`;

    if (!mergedFiles["tsconfig.json"]) {
      mergedFiles["tsconfig.json"] = JSON.stringify(
        {
          compilerOptions: {
            target: "ES2020",
            useDefineForClassFields: true,
            lib: ["ES2020", "DOM", "DOM.Iterable"],
            module: "ESNext",
            skipLibCheck: true,
            moduleResolution: "bundler",
            allowImportingTsExtensions: true,
            isolatedModules: true,
            noEmit: true,
            jsx: "react-jsx",
            strict: false,
            baseUrl: ".",
            paths: { "@/*": ["./src/*", "./*"] },
          },
          include: ["**/*.ts", "**/*.tsx", "**/*.jsx"],
          exclude: ["node_modules", "dist"],
        },
        null,
        2
      );
    }

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, mergedFiles, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];
    const entryFile = this.resolveEntryAppFile(files);

    if (!files[entryFile] && !files["src/main.tsx"] && !files["src/main.jsx"]) {
      missingFiles.push(entryFile);
      errors.push(`Missing React entry component (${entryFile}).`);
    }

    for (const [k, code] of Object.entries(files)) {
      if (/\.(tsx?|jsx?)$/i.test(k) && !k.endsWith(".d.ts")) {
        try {
          const loader = k.endsWith(".tsx") ? "tsx" : k.endsWith(".ts") ? "ts" : "jsx";
          esbuild.transformSync(code, { loader, target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings, missingFiles, entryFile };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = this.materializeViteScaffold(ctx);
    await this.ensureReactRuntimeCache();

    const pkg = safeParsePackageJson(ctx.files);
    const declared = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });
    const imported = extractImportedPackages(ctx.files);
    const extraTw = hasTailwindUsage(ctx.files) ? ["tailwindcss", "@tailwindcss/vite"] : [];
    const required = Array.from(
      new Set([
        ...declared,
        ...imported,
        ...extraTw,
        "react",
        "react-dom",
        "@types/react",
        "@types/react-dom",
        "vite",
        "@vitejs/plugin-react",
        "typescript",
      ])
    );

    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "react");
    if (needsNpmInstall.length === 0) {
      return {
        success: true,
        exitCode: 0,
        stdout: `Resolved ${required.length} dependencies in sandbox workspace.`,
        stderr: "",
        combinedOutput: `Resolved ${required.length} dependencies in sandbox workspace (${required.slice(0, 6).join(", ")}).`,
        durationMs: Date.now() - start,
        command: "sandbox-resolve-deps",
      };
    }

    const pkgList = needsNpmInstall.filter((p) => /^[a-z0-9@/._-]+$/i.test(p)).slice(0, 16);
    if (pkgList.length === 0) {
      return {
        success: true,
        exitCode: 0,
        stdout: "All required packages available.",
        stderr: "",
        combinedOutput: "All required packages available.",
        durationMs: Date.now() - start,
        command: "npm install",
      };
    }

    return codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${pkgList.join(" ")}`,
      { timeoutMs: 240000 }
    );
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeViteScaffold(ctx);
    const syntaxCheck = this.validateProject(ctx.files);
    if (!syntaxCheck.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: syntaxCheck.errors.join("\n"),
        combinedOutput: syntaxCheck.errors.join("\n"),
        errors: syntaxCheck.errors,
        durationMs: 20,
        command: "tsc --noEmit",
      };
    }

    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;

    const pkg = safeParsePackageJson(ctx.files);
    const hasEslintConfig = Object.keys(ctx.files).some((k) => /eslint/i.test(k));
    if (pkg?.devDependencies?.eslint && hasEslintConfig) {
      const eslintRes = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx eslint .", {
        timeoutMs: 35000,
      });
      if (!eslintRes.success) {
        return {
          ...eslintRes,
          errors: eslintRes.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
        };
      }
    }

    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", {
      timeoutMs: 35000,
    });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 20),
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeViteScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", {
      timeoutMs: 35000,
    });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeViteScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeViteScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const res = await codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npx vite build --config vite.config.sandbox.mjs --base ${previewBase}`,
      {
        timeoutMs: 60000,
        envOverrides: { NODE_ENV: "production" },
      }
    );
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeViteScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [depCheck.combinedOutput],
        errors: depCheck.errors || [depCheck.stderr || "Failed to install React/Vite dependencies"],
        limitations: [],
      };
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const port = codexSandboxManager.allocatePort();
    const proc = await codexSandboxManager.startBackgroundProcess(
      ctx.projectId,
      ctx.ownerId,
      "React",
      "npx",
      ["vite", "--config", "vite.config.sandbox.mjs", "--base", previewBase, "--port", String(port), "--host", "127.0.0.1"],
      { port, readyPattern: /(ready in\s+\d|Local:\s+http)/i, timeoutMs: 25000 }
    );

    const previewUrl = this.getPreviewUrl(ctx);
    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl,
      previewMode: "dev_server",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

// ============================================================================
// 3. NEXT.JS ADAPTER (Genuine Next.js App Router / Pages Router via Node.js CLI)
// ============================================================================
export class NextJsAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Next.js";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (hasDependency(m.pkg, "next")) {
      return { matches: true, confidence: 0.98, reason: "Detected next dependency in package.json" };
    }
    if (m.keys.some((k) => /^next\.config\.(js|mjs|ts|cjs)$/.test(k))) {
      return { matches: true, confidence: 0.96, reason: "Detected next.config file" };
    }
    if (
      m.keys.some(
        (k) =>
          /^(?:src\/)?app\/(?:page|layout)\.(tsx|jsx|ts|js)$/.test(k) ||
          /^(?:src\/)?pages\/(?:index|_app)\.(tsx|jsx|ts|js)$/.test(k)
      )
    ) {
      return { matches: true, confidence: 0.95, reason: "Detected Next.js App Router or Pages Router files" };
    }
    if (hintFramework === "Next.js") {
      return { matches: true, confidence: 0.72, reason: "Project configured as Next.js" };
    }
    return { matches: false, confidence: 0, reason: "No Next.js markers found" };
  }

  private async ensureNextRuntimeCache(): Promise<{ ok: boolean; runtimeDir: string; error?: string }> {
    const runtimeDir = path.join(codexSandboxManager.getRuntimeCacheDir(), "nextjs");
    const nextPkg = path.join(runtimeDir, "node_modules", "next", "package.json");
    const tsTypesPkg = path.join(runtimeDir, "node_modules", "@types", "node", "package.json");
    const twPostcssPkg = path.join(runtimeDir, "node_modules", "@tailwindcss", "postcss", "package.json");
    if (fs.existsSync(nextPkg) && fs.existsSync(tsTypesPkg) && fs.existsSync(twPostcssPkg)) {
      return { ok: true, runtimeDir };
    }

    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeDir, "package.json"),
      JSON.stringify({
        name: "adi-nextjs-runtime",
        private: true,
        dependencies: {
          next: "^15.2.0",
          react: "^19.0.0",
          "react-dom": "^19.0.0",
          "lucide-react": "^0.546.0",
          typescript: "~5.8.2",
          "@types/node": "^22.0.0",
          "@types/react": "^19.0.0",
          "@types/react-dom": "^19.0.0",
          tailwindcss: "^4.1.0",
          "@tailwindcss/postcss": "^4.1.0",
          postcss: "^8.5.0",
        },
      }),
      "utf8"
    );

    return runNpmInstallAsync(runtimeDir, [nextPkg, tsTypesPkg, twPostcssPkg], 240000);
  }

  private materializeNextScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview`;

    const hasAppPage = Boolean(
      merged["app/page.tsx"] ||
        merged["src/app/page.tsx"] ||
        merged["app/page.jsx"] ||
        merged["src/app/page.jsx"]
    );
    const hasPagesIndex = Boolean(
      merged["pages/index.tsx"] || merged["src/pages/index.tsx"] || merged["pages/index.js"]
    );

    if (!hasAppPage && !hasPagesIndex && (merged["App.tsx"] || merged["src/App.tsx"])) {
      const target = merged["App.tsx"] ? "../App" : "../src/App";
      merged["app/page.tsx"] = `"use client";\nimport App from "${target}";\nexport default function Page() { return <App />; }\n`;
    }

    const usesSrcDir = Boolean(
      merged["src/app/page.tsx"] ||
        merged["src/app/layout.tsx"] ||
        merged["src/pages/index.tsx"] ||
        Object.keys(merged).some((k) => k.startsWith("src/app/"))
    );
    const layoutKey = usesSrcDir ? "src/app/layout.tsx" : "app/layout.tsx";
    if (hasAppPage || merged["app/page.tsx"] || merged["src/app/page.tsx"]) {
      if (!merged[layoutKey] && !merged["app/layout.jsx"] && !merged["src/app/layout.jsx"]) {
        merged[layoutKey] = `import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: ${JSON.stringify(ctx.projectName)},
  description: "Built with Adi Codex 2.0 Next.js Runtime",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-950 text-white antialiased">{children}</body>
    </html>
  );
}
`;
      }
      const globalsKey = usesSrcDir ? "src/app/globals.css" : "app/globals.css";
      if (!merged[globalsKey]) {
        merged[globalsKey] = `@import "tailwindcss";\nbody { margin: 0; font-family: system-ui, -apple-system, sans-serif; }\n`;
      }
    }

    if (hasTailwindUsage(merged) && !merged["postcss.config.mjs"] && !merged["postcss.config.js"]) {
      merged["postcss.config.mjs"] = `/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};
export default config;
`;
    }

    if (!merged["package.json"]) {
      const imported = extractImportedPackages(merged);
      const deps: Record<string, string> = {
        next: "^15.2.0",
        react: "^19.0.0",
        "react-dom": "^19.0.0",
        "lucide-react": "^0.546.0",
      };
      for (const pkg of imported) {
        if (!deps[pkg] && !pkg.startsWith("@types/")) deps[pkg] = "latest";
      }
      merged["package.json"] = JSON.stringify(
        {
          name: ctx.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-nextjs-app",
          private: true,
          version: "1.0.0",
          scripts: {
            dev: "next dev",
            build: "next build",
            start: "next start",
            lint: "tsc --noEmit",
          },
          dependencies: deps,
          devDependencies: {
            typescript: "~5.8.2",
            "@types/node": "^22.0.0",
            "@types/react": "^19.0.0",
            "@types/react-dom": "^19.0.0",
            tailwindcss: "^4.1.0",
            "@tailwindcss/postcss": "^4.1.0",
            postcss: "^8.5.0",
          },
        },
        null,
        2
      );
    }

    // Preserve user next.config.* options cleanly while guaranteeing sandbox basePath & unoptimized images
    const existingMjs = merged["next.config.mjs"];
    const existingJs = merged["next.config.js"];
    const existingTs = merged["next.config.ts"];
    if (existingTs) {
      if (!existingTs.includes(previewBase)) {
        try {
          const compiledUser = esbuild.transformSync(existingTs, { loader: "ts", format: "esm", target: "esnext" }).code;
          merged["next.config.user.mjs"] = compiledUser;
          delete merged["next.config.ts"];
          merged["next.config.mjs"] = `import userConfig from './next.config.user.mjs';
const base = typeof userConfig === 'function' ? {} : (userConfig || {});
const nextConfig = {
  ...base,
  basePath: ${JSON.stringify(previewBase)},
  images: { ...(base.images || {}), unoptimized: true },
};
export default nextConfig;
`;
        } catch {
          delete merged["next.config.ts"];
          merged["next.config.mjs"] = `/** @type {import('next').NextConfig} */
const nextConfig = {
  basePath: ${JSON.stringify(previewBase)},
  images: { unoptimized: true },
};
export default nextConfig;
`;
        }
      }
    } else if (existingMjs && existingMjs.includes(previewBase)) {
      // User config already has exact sandbox basePath
    } else if (existingMjs) {
      merged["next.config.user.mjs"] = existingMjs;
      merged["next.config.mjs"] = `import userConfig from './next.config.user.mjs';
const base = typeof userConfig === 'function' ? {} : (userConfig || {});
const nextConfig = {
  ...base,
  basePath: ${JSON.stringify(previewBase)},
  images: { ...(base.images || {}), unoptimized: true },
};
export default nextConfig;
`;
    } else if (existingJs) {
      merged["next.config.user.cjs"] = existingJs;
      delete merged["next.config.js"];
      merged["next.config.mjs"] = `import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let userConfig = {};
try { userConfig = require('./next.config.user.cjs') || {}; } catch {}
const nextConfig = {
  ...(typeof userConfig === 'object' ? userConfig : {}),
  basePath: ${JSON.stringify(previewBase)},
  images: { ...((userConfig && userConfig.images) || {}), unoptimized: true },
};
export default nextConfig;
`;
    } else {
      merged["next.config.mjs"] = `/** @type {import('next').NextConfig} */
const nextConfig = {
  basePath: ${JSON.stringify(previewBase)},
  images: { unoptimized: true },
  typescript: { ignoreBuildErrors: false },
};
export default nextConfig;
`;
    }

    if (!merged["tsconfig.json"]) {
      merged["tsconfig.json"] = JSON.stringify(
        {
          compilerOptions: {
            target: "ES2020",
            lib: ["dom", "dom.iterable", "esnext"],
            allowJs: true,
            skipLibCheck: true,
            strict: false,
            noEmit: true,
            esModuleInterop: true,
            module: "esnext",
            moduleResolution: "bundler",
            resolveJsonModule: true,
            isolatedModules: true,
            jsx: "preserve",
            incremental: true,
            plugins: [{ name: "next" }],
            paths: {
              "@/*": usesSrcDir ? ["./src/*", "./*"] : ["./*", "./src/*"],
            },
          },
          include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
          exclude: ["node_modules"],
        },
        null,
        2
      );
    }

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];
    const entryFile =
      files["app/page.tsx"]
        ? "app/page.tsx"
        : files["src/app/page.tsx"]
        ? "src/app/page.tsx"
        : files["app/page.jsx"]
        ? "app/page.jsx"
        : files["src/app/page.jsx"]
        ? "src/app/page.jsx"
        : files["pages/index.tsx"]
        ? "pages/index.tsx"
        : files["src/pages/index.tsx"]
        ? "src/pages/index.tsx"
        : files["App.tsx"]
        ? "App.tsx"
        : "";

    if (!entryFile) {
      missingFiles.push("app/page.tsx");
      errors.push("Missing Next.js entry route (app/page.tsx, src/app/page.tsx, or pages/index.tsx).");
    }

    for (const [k, code] of Object.entries(files)) {
      if (/\.(tsx?|jsx?)$/i.test(k) && !k.endsWith(".d.ts")) {
        try {
          const loader = k.endsWith(".tsx") ? "tsx" : k.endsWith(".ts") ? "ts" : "jsx";
          esbuild.transformSync(code, { loader, target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings, missingFiles, entryFile: entryFile || "app/page.tsx" };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = this.materializeNextScaffold(ctx);
    const cacheRes = await this.ensureNextRuntimeCache();
    if (!cacheRes.ok) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: cacheRes.error || "Next.js runtime unavailable",
        combinedOutput: cacheRes.error || "Next.js runtime unavailable",
        errors: [cacheRes.error || "Next.js runtime unavailable"],
        limitations: ["Genuine Next.js runtime requires downloading 'next' package via npm."],
        durationMs: Date.now() - start,
        command: "npm install next",
      };
    }

    const pkg = safeParsePackageJson(ctx.files);
    const declared = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });
    const imported = extractImportedPackages(ctx.files);
    const required = Array.from(
      new Set([
        ...declared,
        ...imported,
        "next",
        "react",
        "react-dom",
        "lucide-react",
        "typescript",
        "@types/node",
        "@types/react",
        "@types/react-dom",
        "tailwindcss",
        "@tailwindcss/postcss",
        "postcss",
      ])
    );
    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "nextjs");

    const extraPkgs = needsNpmInstall.filter((p) => p !== "next" && /^[a-z0-9@/._-]+$/i.test(p));
    if (extraPkgs.length > 0) {
      return codexSandboxManager.execCommand(
        ctx.projectId,
        ctx.ownerId,
        `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${extraPkgs.join(" ")}`,
        { timeoutMs: 240000 }
      );
    }

    return {
      success: true,
      exitCode: 0,
      stdout: `Next.js runtime linked and ready (${required.length} modules).`,
      stderr: "",
      combinedOutput: `Next.js runtime linked and ready (${required.length} modules).`,
      durationMs: Date.now() - start,
      command: "sandbox-resolve-nextjs",
    };
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeNextScaffold(ctx);
    const val = this.validateProject(ctx.files);
    if (!val.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: val.errors.join("\n"),
        combinedOutput: val.errors.join("\n"),
        errors: val.errors,
        durationMs: 20,
        command: "tsc --noEmit",
      };
    }
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;

    await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx next typegen", { timeoutMs: 25000 }).catch(() => {});
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", {
      timeoutMs: 35000,
    });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeNextScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeNextScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;

    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx next build", {
      timeoutMs: 110000,
      envOverrides: { NODE_ENV: "production" },
    });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 30),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeNextScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [depCheck.combinedOutput],
        errors: depCheck.errors || [depCheck.stderr],
        limitations: depCheck.limitations || [],
      };
    }

    const port = codexSandboxManager.allocatePort();
    const proc = await codexSandboxManager.startBackgroundProcess(
      ctx.projectId,
      ctx.ownerId,
      "Next.js",
      "npx",
      ["next", "dev", "-p", String(port), "-H", "127.0.0.1"],
      { port, readyPattern: /(✓\s*Ready|Ready in\s+\d|started server on)/i, timeoutMs: 30000 }
    );

    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "dev_server",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

// ============================================================================
// 4. VUE + VITE ADAPTER (Genuine Vue 3 SFCs + Vite + Vue Router + TypeScript)
// ============================================================================
export class VueViteAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Vue";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasXR || m.hasAndroid || m.hasNext || m.hasAngular) {
      return { matches: false, confidence: 0, reason: "Specialized framework markers take precedence" };
    }
    if (m.hasVue) {
      return { matches: true, confidence: 0.96, reason: "Detected Vue SFCs (.vue) or vue dependency" };
    }
    if (hintFramework === "Vue") {
      return { matches: true, confidence: 0.72, reason: "Project configured as Vue" };
    }
    return { matches: false, confidence: 0, reason: "No Vue markers found" };
  }

  private resolveVueEntry(files: Record<string, string>): string {
    const candidates = ["src/App.vue", "App.vue", "src/main.ts", "src/main.js"];
    for (const c of candidates) if (files[c]) return c;
    return getFileKeys(files).find((k) => k.endsWith(".vue")) || "src/App.vue";
  }

  private async ensureVueRuntimeCache(): Promise<{ ok: boolean; runtimeDir: string; error?: string }> {
    const runtimeDir = path.join(codexSandboxManager.getRuntimeCacheDir(), "vue");
    const vuePkg = path.join(runtimeDir, "node_modules", "vue", "package.json");
    const pluginPkg = path.join(runtimeDir, "node_modules", "@vitejs", "plugin-vue", "package.json");
    if (fs.existsSync(vuePkg) && fs.existsSync(pluginPkg)) {
      return { ok: true, runtimeDir };
    }

    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeDir, "package.json"),
      JSON.stringify({
        name: "adi-vue-runtime-cache",
        private: true,
        dependencies: {
          vue: "^3.5.13",
          "vue-router": "^4.5.0",
          "@vitejs/plugin-vue": "^5.2.1",
          "@vue/compiler-sfc": "^3.5.13",
          "lucide-vue-next": "^0.475.0",
          vite: "^6.4.2",
          typescript: "~5.8.2",
        },
      }),
      "utf8"
    );
    return runNpmInstallAsync(runtimeDir, [vuePkg, pluginPkg], 240000);
  }

  private materializeVueScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    const entryApp = this.resolveVueEntry(merged);
    const hasMain = Boolean(merged["src/main.ts"] || merged["src/main.js"] || merged["main.ts"] || merged["main.js"]);

    if (!merged["package.json"]) {
      const imported = extractImportedPackages(merged);
      const deps: Record<string, string> = {
        vue: "^3.5.13",
      };
      for (const pkg of imported) {
        if (!deps[pkg] && !pkg.startsWith("@types/")) deps[pkg] = "latest";
      }
      merged["package.json"] = JSON.stringify(
        {
          name: ctx.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-vue-app",
          private: true,
          version: "1.0.0",
          type: "module",
          scripts: {
            dev: "vite",
            build: "vite build",
            preview: "vite preview",
          },
          dependencies: deps,
          devDependencies: {
            "@vitejs/plugin-vue": "^5.2.1",
            vite: "^6.4.2",
            typescript: "~5.8.2",
          },
        },
        null,
        2
      );
    }

    if (!hasMain && (merged["src/App.vue"] || merged["App.vue"])) {
      const importRel = merged["src/App.vue"] ? "./App.vue" : "../App.vue";
      merged["src/main.ts"] = `import { createApp } from 'vue';\nimport App from '${importRel}';\n${
        merged["src/style.css"] ? "import './style.css';\n" : merged["src/index.css"] ? "import './index.css';\n" : ""
      }\ncreateApp(App).mount('#app');\n`;
    }

    const usesTailwindDirectives = hasTailwindUsage(merged);

    if (!merged["index.html"] || !htmlHasModuleScript(merged["index.html"])) {
      const mainSrc = merged["src/main.ts"]
        ? "/src/main.ts"
        : merged["src/main.js"]
        ? "/src/main.js"
        : merged["main.ts"]
        ? "/main.ts"
        : "/src/main.ts";
      merged["index.html"] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ctx.projectName}</title>
    ${usesTailwindDirectives ? "" : '<script src="https://cdn.tailwindcss.com"></script>'}
  </head>
  <body class="bg-slate-950 text-white antialiased">
    <div id="app"></div>
    <script type="module" src="${mainSrc}"></script>
  </body>
</html>
`;
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    merged["vite.config.sandbox.mjs"] = `import path from 'node:path';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
${usesTailwindDirectives ? "import tailwindcss from '@tailwindcss/vite';" : ""}

export default defineConfig({
  base: ${JSON.stringify(previewBase)},
  plugins: [vue()${usesTailwindDirectives ? ", tailwindcss()" : ""}],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    cors: true,
    allowedHosts: true,
    hmr: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
`;

    if (!merged["tsconfig.json"]) {
      merged["tsconfig.json"] = JSON.stringify(
        {
          compilerOptions: {
            target: "ES2020",
            module: "ESNext",
            moduleResolution: "bundler",
            lib: ["ES2020", "DOM", "DOM.Iterable"],
            skipLibCheck: true,
            noEmit: true,
            strict: false,
            baseUrl: ".",
            paths: { "@/*": ["./src/*", "./*"] },
          },
          include: ["**/*.ts", "**/*.vue"],
          exclude: ["node_modules", "dist"],
        },
        null,
        2
      );
    }

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    void entryApp;
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];
    const entryFile = this.resolveVueEntry(files);
    const keys = getFileKeys(files);

    if (!keys.some((k) => k.endsWith(".vue") || k === "src/main.ts" || k === "src/main.js")) {
      missingFiles.push("src/App.vue");
      errors.push("Missing Vue component or entry file (src/App.vue / src/main.ts).");
    }

    for (const [k, code] of Object.entries(files)) {
      if (/\.(ts|js|mjs)$/i.test(k) && !k.endsWith(".d.ts")) {
        try {
          esbuild.transformSync(code, { loader: k.endsWith(".ts") ? "ts" : "js", target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      } else if (k.endsWith(".vue")) {
        const scriptMatch = code.match(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/i);
        if (scriptMatch) {
          const isTs = /lang=["']ts["']/i.test(scriptMatch[0]);
          try {
            esbuild.transformSync(scriptMatch[1], { loader: isTs ? "ts" : "js", target: "esnext" });
          } catch (err: any) {
            errors.push(`Script syntax error in ${k}: ${err?.message || String(err)}`);
          }
        }
        if (!/<template[\s>]/i.test(code) && !/<script[\s>]/i.test(code)) {
          errors.push(`Invalid Vue SFC in ${k}: missing <template> or <script> block.`);
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings, missingFiles, entryFile };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = this.materializeVueScaffold(ctx);
    const cacheRes = await this.ensureVueRuntimeCache();
    if (!cacheRes.ok) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: cacheRes.error || "Vue runtime cache install failed",
        combinedOutput: cacheRes.error || "Vue runtime cache install failed",
        errors: [cacheRes.error || "Failed to install Vue runtime"],
        durationMs: Date.now() - start,
        command: "npm install vue @vitejs/plugin-vue",
      };
    }

    const pkg = safeParsePackageJson(ctx.files);
    const declared = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });
    const imported = extractImportedPackages(ctx.files);
    const extraTw = hasTailwindUsage(ctx.files) ? ["tailwindcss", "@tailwindcss/vite"] : [];
    const required = Array.from(
      new Set([...declared, ...imported, ...extraTw, "vue", "@vitejs/plugin-vue", "@vue/compiler-sfc", "vite", "typescript"])
    );
    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "vue");
    const extras = needsNpmInstall.filter((p) => /^[a-z0-9@/._-]+$/i.test(p)).slice(0, 16);
    if (extras.length > 0) {
      return codexSandboxManager.execCommand(
        ctx.projectId,
        ctx.ownerId,
        `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${extras.join(" ")}`,
        { timeoutMs: 240000 }
      );
    }

    return {
      success: true,
      exitCode: 0,
      stdout: `Resolved Vue 3 + @vitejs/plugin-vue runtime (${required.length} modules).`,
      stderr: "",
      combinedOutput: `Resolved Vue 3 + @vitejs/plugin-vue runtime (${required.length} modules).`,
      durationMs: Date.now() - start,
      command: "sandbox-resolve-vue",
    };
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeVueScaffold(ctx);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Vue SFC & TypeScript syntax verified (${val.entryFile}).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `Vue SFC & TypeScript syntax verified (${val.entryFile}).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 25,
      command: "vue-sfc-validate",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeVueScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    const val = this.validateProject(ctx.files);
    if (!val.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: val.errors.join("\n"),
        combinedOutput: val.errors.join("\n"),
        errors: val.errors,
        durationMs: 25,
        command: "vue-typecheck",
      };
    }
    return this.buildProject(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeVueScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeVueScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const res = await codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npx vite build --config vite.config.sandbox.mjs --base ${previewBase}`,
      {
        timeoutMs: 60000,
        envOverrides: { NODE_ENV: "production" },
      }
    );
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeVueScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [depCheck.combinedOutput],
        errors: depCheck.errors || [depCheck.stderr],
        limitations: [],
      };
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const port = codexSandboxManager.allocatePort();
    const proc = await codexSandboxManager.startBackgroundProcess(
      ctx.projectId,
      ctx.ownerId,
      "Vue",
      "npx",
      ["vite", "--config", "vite.config.sandbox.mjs", "--base", previewBase, "--port", String(port), "--host", "127.0.0.1"],
      { port, readyPattern: /(ready in\s+\d|Local:\s+http)/i, timeoutMs: 25000 }
    );

    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "dev_server",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

// ============================================================================
// 5. STANDALONE TYPESCRIPT + VITE ADAPTER
// ============================================================================
export class TypeScriptAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "TypeScript";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasXR || m.hasAndroid || m.hasNext || m.hasVue || m.hasAngular || m.hasReact || m.hasPython) {
      return { matches: false, confidence: 0, reason: "Specialized UI framework markers present" };
    }
    if (m.hasTsVite) {
      return { matches: true, confidence: 0.9, reason: "Detected TypeScript + Vite configuration / tsconfig.json" };
    }
    if (hintFramework === "TypeScript") {
      return { matches: true, confidence: 0.72, reason: "Project configured as TypeScript" };
    }
    return { matches: false, confidence: 0, reason: "No standalone TypeScript project markers found" };
  }

  private resolveEntryTs(files: Record<string, string>): string {
    const candidates = ["src/main.ts", "src/index.ts", "main.ts", "index.ts", "src/app.ts"];
    for (const c of candidates) if (files[c]) return c;
    return getFileKeys(files).find((k) => k.endsWith(".ts") && !k.endsWith(".d.ts")) || "src/main.ts";
  }

  private materializeTsScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    const entry = this.resolveEntryTs(merged);
    const usesTailwindDirectives = hasTailwindUsage(merged);

    if (!merged["package.json"]) {
      const imported = extractImportedPackages(merged);
      const deps: Record<string, string> = {};
      for (const pkg of imported) {
        if (!pkg.startsWith("@types/")) deps[pkg] = "latest";
      }
      merged["package.json"] = JSON.stringify(
        {
          name: ctx.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-ts-app",
          private: true,
          version: "1.0.0",
          type: "module",
          scripts: {
            dev: "vite",
            build: "vite build",
            lint: "tsc --noEmit",
          },
          dependencies: deps,
          devDependencies: {
            vite: "^6.4.2",
            typescript: "~5.8.2",
          },
        },
        null,
        2
      );
    }

    if (!merged["index.html"] || !htmlHasModuleScript(merged["index.html"])) {
      merged["index.html"] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ctx.projectName}</title>
    ${usesTailwindDirectives ? "" : '<script src="https://cdn.tailwindcss.com"></script>'}
  </head>
  <body class="bg-slate-950 text-white antialiased">
    <div id="app"></div>
    <script type="module" src="/${entry.replace(/^\/+/, "")}"></script>
  </body>
</html>
`;
    }

    if (!merged["tsconfig.json"]) {
      merged["tsconfig.json"] = JSON.stringify(
        {
          compilerOptions: {
            target: "ES2020",
            module: "ESNext",
            moduleResolution: "bundler",
            lib: ["ES2020", "DOM", "DOM.Iterable"],
            skipLibCheck: true,
            noEmit: true,
            strict: false,
            baseUrl: ".",
            paths: { "@/*": ["./src/*", "./*"] },
          },
          include: ["**/*.ts"],
          exclude: ["node_modules", "dist"],
        },
        null,
        2
      );
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    merged["vite.config.sandbox.mjs"] = `import path from 'node:path';
import { defineConfig } from 'vite';
${usesTailwindDirectives ? "import tailwindcss from '@tailwindcss/vite';" : ""}

export default defineConfig({
  base: ${JSON.stringify(previewBase)},
  plugins: [${usesTailwindDirectives ? "tailwindcss()" : ""}],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    cors: true,
    allowedHosts: true,
    hmr: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
`;

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];
    const entryFile = this.resolveEntryTs(files);

    if (!files[entryFile]) {
      missingFiles.push(entryFile);
      errors.push(`Missing TypeScript entry file (${entryFile}).`);
    }

    for (const [k, code] of Object.entries(files)) {
      if (/\.(ts|js|mjs)$/i.test(k) && !k.endsWith(".d.ts")) {
        try {
          esbuild.transformSync(code, { loader: k.endsWith(".ts") ? "ts" : "js", target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings, missingFiles, entryFile };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = this.materializeTsScaffold(ctx);
    const pkg = safeParsePackageJson(ctx.files);
    const declared = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });
    const imported = extractImportedPackages(ctx.files);
    const extraTw = hasTailwindUsage(ctx.files) ? ["tailwindcss", "@tailwindcss/vite"] : [];
    const required = Array.from(new Set([...declared, ...imported, ...extraTw, "vite", "typescript"]));

    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "typescript");
    const extras = needsNpmInstall.filter((p) => /^[a-z0-9@/._-]+$/i.test(p)).slice(0, 16);
    if (extras.length > 0) {
      return codexSandboxManager.execCommand(
        ctx.projectId,
        ctx.ownerId,
        `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${extras.join(" ")}`,
        { timeoutMs: 240000 }
      );
    }

    return {
      success: true,
      exitCode: 0,
      stdout: `Resolved TypeScript + Vite runtime (${required.length} modules).`,
      stderr: "",
      combinedOutput: `Resolved TypeScript + Vite runtime (${required.length} modules).`,
      durationMs: Date.now() - start,
      command: "sandbox-resolve-ts",
    };
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runTypecheck(ctx);
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeTsScaffold(ctx);
    const val = this.validateProject(ctx.files);
    if (!val.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: val.errors.join("\n"),
        combinedOutput: val.errors.join("\n"),
        errors: val.errors,
        durationMs: 20,
        command: "tsc --noEmit",
      };
    }
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", {
      timeoutMs: 35000,
    });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeTsScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeTsScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const res = await codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npx vite build --config vite.config.sandbox.mjs --base ${previewBase}`,
      { timeoutMs: 60000, envOverrides: { NODE_ENV: "production" } }
    );
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeTsScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [depCheck.combinedOutput],
        errors: depCheck.errors || [depCheck.stderr],
        limitations: [],
      };
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const port = codexSandboxManager.allocatePort();
    const proc = await codexSandboxManager.startBackgroundProcess(
      ctx.projectId,
      ctx.ownerId,
      "TypeScript",
      "npx",
      ["vite", "--config", "vite.config.sandbox.mjs", "--base", previewBase, "--port", String(port), "--host", "127.0.0.1"],
      { port, readyPattern: /(ready in\s+\d|Local:\s+http)/i, timeoutMs: 25000 }
    );

    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "dev_server",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

// ============================================================================
// 6. XR BLOCKS ADAPTER (Verified google/xrblocks v0.24.0 + Three.js API)
// ============================================================================
export class XrBlocksAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "XR Blocks";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasXR) {
      return { matches: true, confidence: 0.98, reason: "Detected xrblocks API imports and xb.Script/xb.init calls" };
    }
    if (hintFramework === "XR Blocks") {
      return { matches: true, confidence: 0.85, reason: "Project configured for XR Blocks" };
    }
    return { matches: false, confidence: 0, reason: "No XR Blocks markers found" };
  }

  private async ensureXrRuntimeCache(): Promise<{ ok: boolean; runtimeDir: string; error?: string }> {
    const runtimeDir = path.join(codexSandboxManager.getRuntimeCacheDir(), "xrblocks");
    const xrPkg = path.join(runtimeDir, "node_modules", "xrblocks", "package.json");
    const uikitPkg = path.join(runtimeDir, "node_modules", "@pmndrs", "uikit", "package.json");
    if (fs.existsSync(xrPkg) && fs.existsSync(uikitPkg)) {
      return { ok: true, runtimeDir };
    }

    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeDir, "package.json"),
      JSON.stringify({
        name: "adi-xrblocks-runtime",
        private: true,
        dependencies: {
          xrblocks: "^0.24.0",
          three: "^0.186.0",
          "@pmndrs/uikit": "1.0.64",
          "@preact/signals-core": "^1.14.0",
          lit: "^3.3.1",
          "three-pathfinding": "^1.3.0",
          vite: "^6.4.2",
        },
      }),
      "utf8"
    );

    return runNpmInstallAsync(runtimeDir, [xrPkg, uikitPkg], 240000);
  }

  private resolveXrEntry(files: Record<string, string>): string {
    const candidates = ["src/main.ts", "src/main.js", "main.ts", "main.js", "src/index.ts", "index.js"];
    for (const c of candidates) if (files[c]) return c;
    return getFileKeys(files).find((k) => /\.(ts|js|tsx|jsx)$/.test(k)) || "main.js";
  }

  private materializeXrScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    const entry = this.resolveXrEntry(merged);
    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;

    if (!merged["package.json"]) {
      merged["package.json"] = JSON.stringify(
        {
          name: ctx.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-xrblocks-scene",
          private: true,
          version: "1.0.0",
          type: "module",
          scripts: {
            dev: "vite",
            build: "vite build",
          },
          dependencies: {
            xrblocks: "^0.24.0",
            three: "^0.186.0",
            "@pmndrs/uikit": "1.0.64",
            "@preact/signals-core": "^1.14.0",
            lit: "^3.3.1",
            "three-pathfinding": "^1.3.0",
          },
          devDependencies: {
            vite: "^6.4.2",
            typescript: "~5.8.2",
          },
        },
        null,
        2
      );
    }

    if (!merged["index.html"] || !htmlHasModuleScript(merged["index.html"])) {
      merged["index.html"] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ctx.projectName} — XR Blocks</title>
    <style>
      html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #050714; color: #e2e8f0; font-family: system-ui, sans-serif; }
    </style>
  </head>
  <body>
    <script type="module" src="/${entry.replace(/^\/+/, "")}"></script>
  </body>
</html>
`;
    }

    const userImported = new Set(extractImportedPackages(merged));
    const optionalXrPeers = [
      "@pmndrs/uikit/webgpu",
      "@sparkjsdev/spark",
      "@mediapipe/tasks-vision",
      "@mediapipe/tasks-audio",
      "@litertjs/core",
      "@google/genai",
      "openai",
      "three-mesh-bvh",
    ].filter((pkg) => !userImported.has(pkg));

    merged["vite.config.sandbox.mjs"] = `import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: ${JSON.stringify(previewBase)},
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    cors: true,
    allowedHosts: true,
    hmr: true,
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'esnext',
    },
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
    sourcemap: false,
    rollupOptions: {
      external: ${JSON.stringify(optionalXrPeers)},
    },
  },
});
`;

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];
    const entryFile = this.resolveXrEntry(files);

    if (!files[entryFile]) {
      missingFiles.push(entryFile);
      errors.push(`Missing XR Blocks entry script (${entryFile}).`);
    }

    const usesVerifiedApi = allCodeContains(files, /from\s+["']xrblocks(?:\/[^"']*)?["']|\bxb\.init\b|\bxb\.Script\b/);
    if (!usesVerifiedApi) {
      warnings.push("No explicit xrblocks import / xb.Script / xb.init API detected yet.");
    }

    for (const [k, code] of Object.entries(files)) {
      if (/\.(tsx?|jsx?)$/i.test(k) && !k.endsWith(".d.ts")) {
        try {
          const loader = k.endsWith(".tsx") ? "tsx" : k.endsWith(".ts") ? "ts" : "jsx";
          esbuild.transformSync(code, { loader, target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings, missingFiles, entryFile };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = this.materializeXrScaffold(ctx);
    const cacheRes = await this.ensureXrRuntimeCache();
    if (!cacheRes.ok) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: cacheRes.error || "XR Blocks runtime install failed",
        combinedOutput: cacheRes.error || "XR Blocks runtime install failed",
        errors: [cacheRes.error || "Failed to install xrblocks"],
        durationMs: Date.now() - start,
        command: "npm install xrblocks three",
      };
    }

    const required = [
      "xrblocks",
      "three",
      "@pmndrs/uikit",
      "@preact/signals-core",
      "lit",
      "three-pathfinding",
      "vite",
      ...extractImportedPackages(ctx.files),
    ];
    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "xrblocks");
    const extras = needsNpmInstall.filter((p) => p !== "xrblocks" && /^[a-z0-9@/._-]+$/i.test(p));
    if (extras.length > 0) {
      return codexSandboxManager.execCommand(
        ctx.projectId,
        ctx.ownerId,
        `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${extras.join(" ")}`,
        { timeoutMs: 240000 }
      );
    }

    return {
      success: true,
      exitCode: 0,
      stdout: "Resolved xrblocks@0.24.0 + three + @pmndrs/uikit in isolated XR sandbox.",
      stderr: "",
      combinedOutput: "Resolved xrblocks@0.24.0 + three + @pmndrs/uikit in isolated XR sandbox.",
      durationMs: Date.now() - start,
      command: "sandbox-resolve-xrblocks",
    };
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeXrScaffold(ctx);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `XR Blocks script syntax verified (${val.entryFile}).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `XR Blocks script syntax verified (${val.entryFile}).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 25,
      command: "xrblocks-validate",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeXrScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", {
      timeoutMs: 35000,
    });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeXrScaffold(ctx);
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeXrScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) return depCheck;

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const res = await codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npx vite build --config vite.config.sandbox.mjs --base ${previewBase}`,
      {
        timeoutMs: 60000,
        envOverrides: { NODE_ENV: "production" },
      }
    );
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeXrScaffold(ctx);
    const depCheck = await this.installDependencies(ctx);
    if (!depCheck.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [depCheck.combinedOutput],
        errors: depCheck.errors || [depCheck.stderr],
        limitations: ["WebXR features run in desktop simulator mode when no WebXR headset is attached."],
      };
    }

    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const port = codexSandboxManager.allocatePort();
    const proc = await codexSandboxManager.startBackgroundProcess(
      ctx.projectId,
      ctx.ownerId,
      "XR Blocks",
      "npx",
      ["vite", "--config", "vite.config.sandbox.mjs", "--base", previewBase, "--port", String(port), "--host", "127.0.0.1"],
      { port, readyPattern: /(ready in\s+\d|Local:\s+http)/i, timeoutMs: 25000 }
    );

    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "xr_sandbox",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [
        "Desktop preview runs XR Blocks' interactive 3D simulator; full WebXR passthrough/hand-tracking requires a WebXR-capable headset or browser emulator.",
      ],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

// ============================================================================
// 7. ANDROID ADAPTER (Kotlin/Java + Jetpack Compose / XML + Real Gradle Detection)
// ============================================================================
export class AndroidAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Android";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasAndroid) {
      return { matches: true, confidence: 0.98, reason: "Detected Android Gradle/Kotlin/Java/Manifest files" };
    }
    if (hintFramework === "Android") {
      return { matches: true, confidence: 0.8, reason: "Project configured as Android" };
    }
    return { matches: false, confidence: 0, reason: "No Android project markers found" };
  }

  private hasAndroidBuildToolchain(): {
    java: boolean;
    gradle: boolean;
    sdk: boolean;
    adb: boolean;
    emulator: boolean;
    remoteEmulatorUrl: string | null;
    details: string;
  } {
    const hasJava = spawnSync("which", ["java"], { encoding: "utf8" }).status === 0;
    const hasGradle = spawnSync("which", ["gradle"], { encoding: "utf8" }).status === 0;
    const hasSdk = Boolean(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT);
    const hasAdb = spawnSync("which", ["adb"], { encoding: "utf8" }).status === 0;
    const hasEmulatorBin = spawnSync("which", ["emulator"], { encoding: "utf8" }).status === 0;
    const remoteEmulatorUrl = String(process.env.ANDROID_EMULATOR_URL || "").trim() || null;

    const missing: string[] = [];
    if (!hasJava) missing.push("Java JDK 17+");
    if (!hasGradle) missing.push("Gradle CLI");
    if (!hasSdk) missing.push("Android SDK (ANDROID_HOME)");
    return {
      java: hasJava,
      gradle: hasGradle,
      sdk: hasSdk,
      adb: hasAdb,
      emulator: hasEmulatorBin,
      remoteEmulatorUrl,
      details:
        missing.length === 0
          ? "Android toolchain detected (JDK + Gradle + Android SDK)."
          : `Missing host Android build dependencies: ${missing.join(", ")}.`,
    };
  }

  private materializeAndroidScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };

    if (!merged["settings.gradle.kts"] && !merged["settings.gradle"]) {
      merged["settings.gradle.kts"] = `rootProject.name = ${JSON.stringify(ctx.projectName.replace(/[^a-zA-Z0-9_-]/g, "") || "AdiAndroidApp")}\ninclude(":app")\n`;
    }
    if (!merged["build.gradle.kts"] && !merged["build.gradle"]) {
      merged["build.gradle.kts"] = `plugins {\n  id("com.android.application") version "8.5.0" apply false\n  id("org.jetbrains.kotlin.android") version "2.0.0" apply false\n}\n`;
    }
    if (!merged["app/src/main/res/values/strings.xml"]) {
      merged["app/src/main/res/values/strings.xml"] = `<resources>\n  <string name="app_name">${ctx.projectName}</string>\n</resources>\n`;
    }

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const keys = getFileKeys(files);
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];

    const hasMain = keys.some((k) => k.endsWith(".kt") || k.endsWith(".java"));
    const hasManifest = keys.some((k) => k.endsWith("AndroidManifest.xml"));
    const hasGradle = keys.some((k) => k.endsWith("build.gradle.kts") || k.endsWith("build.gradle"));

    if (!hasMain) {
      missingFiles.push("MainActivity.kt");
      errors.push("Missing Android Kotlin/Java source file.");
    }
    if (!hasManifest) {
      missingFiles.push("AndroidManifest.xml");
      errors.push("Missing AndroidManifest.xml.");
    }
    if (!hasGradle) {
      warnings.push("Missing Gradle build configuration (build.gradle.kts); added baseline Gradle scaffold.");
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      missingFiles,
      entryFile: keys.find((k) => k.endsWith("MainActivity.kt")) || keys.find((k) => k.endsWith(".kt") || k.endsWith(".java")),
    };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAndroidScaffold(ctx);
    const tc = this.hasAndroidBuildToolchain();
    if (!tc.java || !tc.gradle || !tc.sdk) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `${tc.details} Native Gradle dependency resolution & APK compilation require JDK 17+, Gradle, and Android SDK installed in the container.`,
        combinedOutput: `${tc.details} Native Gradle dependency resolution & APK compilation require JDK 17+, Gradle, and Android SDK installed in the container.`,
        errors: [tc.details],
        limitations: [
          "Container does not have Java JDK / Gradle / Android SDK installed for APK compilation.",
          "An interactive Android UI Design Preview is provided (clearly labelled as UI preview, not a native Android emulator).",
          "Use 'Export ZIP' to download the complete Android Studio-ready Gradle project.",
        ],
        durationMs: 15,
        command: "./gradlew --version",
      };
    }

    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "gradle --version", { timeoutMs: 25000 });
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAndroidScaffold(ctx);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Verified Android structure (${val.entryFile}, AndroidManifest.xml).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `Verified Android structure (${val.entryFile}, AndroidManifest.xml).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 20,
      command: "android-structure-check",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const workspaceDir = this.materializeAndroidScaffold(ctx);
    const tc = this.hasAndroidBuildToolchain();
    if (!tc.java || (!tc.gradle && !fs.existsSync(path.join(workspaceDir, "gradlew"))) || !tc.sdk) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot run Android Gradle tests: ${tc.details}`,
        combinedOutput: `Cannot run Android Gradle tests: ${tc.details}`,
        errors: [`Android test execution unavailable: ${tc.details}`],
        durationMs: 10,
        command: "./gradlew test",
      };
    }
    const gradlewCmd = fs.existsSync(path.join(workspaceDir, "gradlew")) ? "./gradlew test" : "gradle test";
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, gradlewCmd, { timeoutMs: 90000 });
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const workspaceDir = this.materializeAndroidScaffold(ctx);
    const tc = this.hasAndroidBuildToolchain();

    if (!tc.java || (!tc.gradle && !fs.existsSync(path.join(workspaceDir, "gradlew"))) || !tc.sdk) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot compile APK: ${tc.details}`,
        combinedOutput: `Cannot compile APK: ${tc.details}\nDownload the Android Studio project ZIP to run './gradlew assembleDebug' locally or provision JDK + Android SDK on the host runner.`,
        errors: [`APK build failed honestly: ${tc.details}`],
        limitations: [
          "Native APK build skipped cleanly because JDK/Gradle/Android SDK is not present on this host.",
        ],
        apkPath: null,
        durationMs: 25,
        command: "./gradlew assembleDebug",
      };
    }

    const gradlewCmd = fs.existsSync(path.join(workspaceDir, "gradlew")) ? "./gradlew assembleDebug" : "gradle assembleDebug";
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, gradlewCmd, { timeoutMs: 120000 });
    const apkCandidate = path.join(workspaceDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    const hasApk = res.success && fs.existsSync(apkCandidate);
    return {
      ...res,
      apkPath: hasApk ? apkCandidate : null,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 30),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    const workspaceDir = this.materializeAndroidScaffold(ctx);
    await codexSandboxManager.stopProcess(ctx.projectId);
    const tc = this.hasAndroidBuildToolchain();
    const val = this.validateProject(ctx.files);
    const apkCandidate = path.join(workspaceDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    const apkAvailable = fs.existsSync(apkCandidate);

    return {
      success: val.valid,
      state: val.valid ? "running" : "error",
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: tc.remoteEmulatorUrl ? "android_emulator" : "android_ui_renderer",
      port: null,
      emulatorUrl: tc.remoteEmulatorUrl,
      apkAvailable,
      logs: [
        tc.remoteEmulatorUrl
          ? `Remote Android Emulator configured (${tc.remoteEmulatorUrl}).`
          : "Android UI Design Preview active (Interpreted Compose/XML layout preview — NOT a native Android emulator).",
        tc.details,
      ],
      errors: val.errors,
      limitations: [
        tc.remoteEmulatorUrl
          ? `Remote Android Emulator connected via ANDROID_EMULATOR_URL (${tc.remoteEmulatorUrl}).`
          : tc.java && tc.sdk
          ? "Android SDK present; APK builds supported. Visual preview is a responsive Android UI renderer (no hardware KVM Android Emulator)."
          : `${tc.details} Visual preview is an interactive Android UI design renderer (not a native Android emulator). Configure ANDROID_EMULATOR_URL for live cloud emulation or Export ZIP for Android Studio.`,
      ],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/android-preview?token=${encodeURIComponent(token)}&name=${encodeURIComponent(ctx.projectName)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return [this.hasAndroidBuildToolchain().details];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return this.validateProject(ctx.files).errors;
  }
}

// ============================================================================
// 8. PYTHON ADAPTER (Genuine python3 syntax compile + unittest/pytest)
// ============================================================================
export class PythonAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Python";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasPython) {
      return { matches: true, confidence: 0.94, reason: "Detected Python (.py / requirements.txt / pyproject.toml) files" };
    }
    if (hintFramework === "Python") {
      return { matches: true, confidence: 0.78, reason: "Project configured as Python" };
    }
    return { matches: false, confidence: 0, reason: "No Python markers found" };
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const keys = getFileKeys(files);
    const pyFiles = keys.filter((k) => k.endsWith(".py"));
    const errors: string[] = [];
    if (pyFiles.length === 0) {
      errors.push("No Python (.py) source files found.");
    }
    return {
      valid: errors.length === 0,
      errors,
      warnings: [],
      missingFiles: pyFiles.length === 0 ? ["main.py"] : [],
      entryFile: files["main.py"] ? "main.py" : files["app.py"] ? "app.py" : pyFiles[0],
    };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const hasPy = spawnSync("which", ["python3"], { encoding: "utf8" }).status === 0;
    if (!hasPy) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: "python3 interpreter is not installed on host container.",
        combinedOutput: "python3 interpreter is not installed on host container.",
        errors: ["python3 binary missing"],
        durationMs: 10,
        command: "which python3",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "python3 --version", { timeoutMs: 10000 });
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const pyFiles = getFileKeys(ctx.files).filter((k) => k.endsWith(".py"));
    if (pyFiles.length === 0) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: "No .py files to check.",
        combinedOutput: "No .py files to check.",
        errors: ["No .py files found"],
        durationMs: 5,
        command: "python3 -m py_compile",
      };
    }
    return codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `python3 -m py_compile ${pyFiles.slice(0, 25).join(" ")}`,
      { timeoutMs: 25000 }
    );
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const testFiles = getFileKeys(ctx.files).filter((k) => /(^test_.*|_test)\.py$/i.test(path.basename(k)));
    if (testFiles.length === 0) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: "No Python test files (test_*.py or *_test.py) found in workspace.",
        combinedOutput: "No Python test files (test_*.py or *_test.py) found in workspace.",
        errors: ["No Python test files found"],
        durationMs: 5,
        command: "python3 -m unittest",
      };
    }
    const hasPytest = spawnSync("which", ["pytest"], { encoding: "utf8" }).status === 0;
    const cmd = hasPytest ? "pytest" : "python3 -m unittest discover";
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, cmd, { timeoutMs: 45000 });
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      state: val.valid ? "stopped" : "error",
      previewUrl: null,
      previewMode: "python_cli",
      port: null,
      logs: ["Python project uses CLI/Terminal execution (`python3 main.py`)."],
      errors: val.errors,
      limitations: ["Python CLI workspaces run in the sandbox terminal rather than an HTTP browser preview."],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(): string | null {
    return null;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return [`Python workspace: ${ctx.projectName}`];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return this.validateProject(ctx.files).errors;
  }
}

// ============================================================================
// 9. ANGULAR ADAPTER (Real TypeScript Decorator + templateUrl/styleUrls Vite Runtime)
// ============================================================================
export class AngularAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Angular";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasAngular) {
      return { matches: true, confidence: 0.96, reason: "Detected Angular (@angular/core / *.component.ts / angular.json)" };
    }
    if (hintFramework === "Angular") {
      return { matches: true, confidence: 0.72, reason: "Project configured as Angular" };
    }
    return { matches: false, confidence: 0, reason: "No Angular markers found" };
  }

  private async ensureAngularRuntimeCache(): Promise<{ ok: boolean; runtimeDir: string; error?: string }> {
    const runtimeDir = path.join(codexSandboxManager.getRuntimeCacheDir(), "angular");
    const corePkg = path.join(runtimeDir, "node_modules", "@angular", "core", "package.json");
    const compilerPkg = path.join(runtimeDir, "node_modules", "@angular", "compiler", "package.json");
    const browserPkg = path.join(runtimeDir, "node_modules", "@angular", "platform-browser", "package.json");
    const zonePkg = path.join(runtimeDir, "node_modules", "zone.js", "package.json");
    if (fs.existsSync(corePkg) && fs.existsSync(compilerPkg) && fs.existsSync(browserPkg) && fs.existsSync(zonePkg)) {
      return { ok: true, runtimeDir };
    }

    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeDir, "package.json"),
      JSON.stringify({
        name: "adi-angular-runtime-cache",
        private: true,
        dependencies: {
          "@angular/core": "^19.2.0",
          "@angular/common": "^19.2.0",
          "@angular/compiler": "^19.2.0",
          "@angular/platform-browser": "^19.2.0",
          "@angular/platform-browser-dynamic": "^19.2.0",
          "@angular/router": "^19.2.0",
          "@angular/forms": "^19.2.0",
          rxjs: "^7.8.1",
          "zone.js": "^0.15.0",
          vite: "^6.4.2",
          typescript: "~5.8.2",
        },
      }),
      "utf8"
    );
    return runNpmInstallAsync(runtimeDir, [corePkg, compilerPkg, browserPkg, zonePkg], 240000);
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const keys = getFileKeys(files);
    const errors: string[] = [];
    const entryFile =
      files["src/main.ts"]
        ? "src/main.ts"
        : keys.find((k) => k.endsWith(".component.ts")) || "src/app/app.component.ts";

    for (const [k, code] of Object.entries(files)) {
      if ((k.endsWith(".ts") || k.endsWith(".js")) && !k.endsWith(".d.ts")) {
        try {
          esbuild.transformSync(code, { loader: k.endsWith(".ts") ? "ts" : "js", target: "esnext" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }

    if (keys.length > 0 && !keys.some((k) => k.endsWith(".ts"))) {
      errors.push("No Angular TypeScript source files found.");
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings: [],
      missingFiles: keys.length === 0 ? ["src/app/app.component.ts"] : [],
      entryFile,
    };
  }

  private materializeAngularScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;

    if (!merged["package.json"]) {
      merged["package.json"] = JSON.stringify(
        {
          name: ctx.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-angular-app",
          private: true,
          version: "1.0.0",
          type: "module",
          scripts: {
            dev: "vite",
            build: "vite build",
            lint: "tsc --noEmit",
          },
          dependencies: {
            "@angular/core": "^19.2.0",
            "@angular/common": "^19.2.0",
            "@angular/compiler": "^19.2.0",
            "@angular/platform-browser": "^19.2.0",
            "@angular/platform-browser-dynamic": "^19.2.0",
            "@angular/router": "^19.2.0",
            "@angular/forms": "^19.2.0",
            rxjs: "^7.8.1",
            "zone.js": "^0.15.0",
          },
          devDependencies: {
            vite: "^6.4.2",
            typescript: "~5.8.2",
          },
        },
        null,
        2
      );
    }

    if (!merged["src/main.ts"] && (merged["src/app/app.component.ts"] || merged["src/app.component.ts"])) {
      const appPath = merged["src/app/app.component.ts"] ? "./app/app.component" : "./app.component";
      merged["src/main.ts"] = `import '@angular/compiler';
import 'zone.js';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from '${appPath}';

bootstrapApplication(AppComponent).catch((err) => console.error(err));
`;
    }

    const htmlKey = merged["src/index.html"] ? "src/index.html" : "index.html";
    if (!merged["index.html"] && merged["src/index.html"]) {
      let srcHtml = merged["src/index.html"];
      if (!/<script[^>]*src=[^>]*>/i.test(srcHtml)) {
        srcHtml = srcHtml.replace("</body>", `  <script type="module" src="/src/main.ts"></script>\n  </body>`);
      }
      merged["index.html"] = srcHtml;
    } else if (!merged["index.html"] && !merged["src/index.html"] && filesHaveComponent(merged)) {
      merged["index.html"] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ctx.projectName}</title>
    <script src="https://cdn.tailwindcss.com"></script>
  </head>
  <body class="bg-slate-950 text-white antialiased">
    <app-root></app-root>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`;
    } else if (merged[htmlKey] && !htmlHasModuleScript(merged[htmlKey])) {
      merged["index.html"] = merged[htmlKey].replace(
        "</body>",
        `  <script type="module" src="/src/main.ts"></script>\n  </body>`
      );
    }

    if (!merged["tsconfig.json"]) {
      merged["tsconfig.json"] = JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "bundler",
            lib: ["ES2022", "DOM"],
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
            useDefineForClassFields: false,
            skipLibCheck: true,
            noEmit: true,
            strict: false,
          },
          include: ["src/**/*.ts"],
          exclude: ["node_modules", "dist"],
        },
        null,
        2
      );
    }

    // Genuine TypeScript decorator+metadata compilation + templateUrl/styleUrls resolution plugin for Angular JIT
    merged["vite.config.sandbox.mjs"] = `import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { defineConfig } from 'vite';

function adiAngularPlugin() {
  return {
    name: 'adi-angular-jit-plugin',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0];
      if (!cleanId.endsWith('.ts') || cleanId.includes('/node_modules/') || cleanId.endsWith('.d.ts')) {
        return null;
      }

      let source = code;
      const dir = path.dirname(cleanId);

      // Ensure @angular/compiler and zone.js are loaded before bootstrapApplication
      if (cleanId.endsWith('/src/main.ts') || cleanId.endsWith('\\\\src\\\\main.ts')) {
        const prefix = [];
        if (!source.includes('@angular/compiler')) prefix.push("import '@angular/compiler';");
        if (!source.includes('zone.js')) prefix.push("import 'zone.js';");
        if (prefix.length > 0) source = prefix.join('\\n') + '\\n' + source;
      }

      // Inline templateUrl -> template
      source = source.replace(/templateUrl\\s*:\\s*['"]([^'"]+)['"]/g, (full, rel) => {
        const target = path.resolve(dir, rel);
        if (fs.existsSync(target)) {
          const tpl = fs.readFileSync(target, 'utf8');
          return 'template: ' + JSON.stringify(tpl);
        }
        return full;
      });

      // Inline styleUrl -> styles: [...]
      source = source.replace(/styleUrl\\s*:\\s*['"]([^'"]+)['"]/g, (full, rel) => {
        const target = path.resolve(dir, rel);
        if (fs.existsSync(target)) {
          const css = fs.readFileSync(target, 'utf8');
          return 'styles: [' + JSON.stringify(css) + ']';
        }
        return full;
      });

      // Inline styleUrls: [...] -> styles: [...]
      source = source.replace(/styleUrls\\s*:\\s*\\[([^\\]]*)\\]/g, (full, inner) => {
        const urls = Array.from(inner.matchAll(/['"]([^'"]+)['"]/g)).map((m) => m[1]);
        if (urls.length === 0) return full;
        const styles = urls.map((rel) => {
          const target = path.resolve(dir, rel);
          return fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
        });
        return 'styles: ' + JSON.stringify(styles);
      });

      const out = ts.transpileModule(source, {
        fileName: cleanId,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
          useDefineForClassFields: false,
          sourceMap: false,
        },
      });

      return { code: out.outputText, map: null };
    },
  };
}

export default defineConfig({
  base: ${JSON.stringify(previewBase)},
  plugins: [adiAngularPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    cors: true,
    allowedHosts: true,
    hmr: true,
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
    sourcemap: false,
  },
});
`;

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = this.materializeAngularScaffold(ctx);
    const cacheRes = await this.ensureAngularRuntimeCache();
    if (!cacheRes.ok) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: cacheRes.error || "Angular runtime cache install failed",
        combinedOutput: cacheRes.error || "Angular runtime cache install failed",
        errors: [cacheRes.error || "Failed to install Angular dependencies"],
        durationMs: Date.now() - start,
        command: "npm install @angular/core @angular/compiler",
      };
    }

    const pkg = safeParsePackageJson(ctx.files);
    const declared = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });
    const imported = extractImportedPackages(ctx.files);
    const required = Array.from(
      new Set([
        ...declared,
        ...imported,
        "@angular/core",
        "@angular/common",
        "@angular/compiler",
        "@angular/platform-browser",
        "@angular/platform-browser-dynamic",
        "@angular/router",
        "@angular/forms",
        "rxjs",
        "zone.js",
        "vite",
        "typescript",
      ])
    );
    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "angular");
    const cleanPkgs = needsNpmInstall.filter((p) => /^[a-z0-9@/._-]+$/i.test(p)).slice(0, 16);
    if (cleanPkgs.length === 0) {
      return {
        success: true,
        exitCode: 0,
        stdout: `Resolved Angular 19 runtime dependencies (${required.length} modules).`,
        stderr: "",
        combinedOutput: `Resolved Angular 19 runtime dependencies (${required.length} modules).`,
        durationMs: Date.now() - start,
        command: "sandbox-resolve-angular",
      };
    }
    return codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${cleanPkgs.join(" ")}`,
      { timeoutMs: 240000 }
    );
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAngularScaffold(ctx);
    const val = this.validateProject(ctx.files);
    if (!val.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: val.errors.join("\n"),
        combinedOutput: val.errors.join("\n"),
        errors: val.errors,
        durationMs: 20,
        command: "tsc --noEmit",
      };
    }
    const dep = await this.installDependencies(ctx);
    if (!dep.success) return dep;
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", { timeoutMs: 35000 });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAngularScaffold(ctx);
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAngularScaffold(ctx);
    const dep = await this.installDependencies(ctx);
    if (!dep.success) return dep;
    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const res = await codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npx vite build --config vite.config.sandbox.mjs --base ${previewBase}`,
      { timeoutMs: 90000, envOverrides: { NODE_ENV: "production" } }
    );
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeAngularScaffold(ctx);
    const dep = await this.installDependencies(ctx);
    if (!dep.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [dep.combinedOutput],
        errors: dep.errors || [dep.stderr],
        limitations: [],
      };
    }
    const previewBase = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
    const port = codexSandboxManager.allocatePort();
    const proc = await codexSandboxManager.startBackgroundProcess(
      ctx.projectId,
      ctx.ownerId,
      "Angular",
      "npx",
      ["vite", "--config", "vite.config.sandbox.mjs", "--base", previewBase, "--port", String(port), "--host", "127.0.0.1"],
      { port, readyPattern: /(ready in\s+\d|Local:\s+http)/i, timeoutMs: 25000 }
    );
    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "dev_server",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

function filesHaveComponent(files: Record<string, string>): boolean {
  return Object.keys(files).some((k) => k.endsWith(".component.ts") || k === "src/main.ts");
}

// ============================================================================
// 10. NODE.JS ADAPTER (Express / HTTP Server / CLI Runtime)
// ============================================================================
export class NodeJsAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Node.js";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasNodeJs) {
      return { matches: true, confidence: 0.93, reason: "Detected Node.js server/CLI project (package.json + entry module)" };
    }
    if (hintFramework === "Node.js") {
      return { matches: true, confidence: 0.75, reason: "Project configured as Node.js" };
    }
    return { matches: false, confidence: 0, reason: "No Node.js markers found" };
  }

  private resolveEntryFile(files: Record<string, string>): string {
    const pkg = safeParsePackageJson(files);
    if (pkg?.main && files[pkg.main]) return pkg.main;
    const candidates = ["server.ts", "src/server.ts", "index.ts", "src/index.ts", "server.js", "index.js", "app.js"];
    for (const c of candidates) if (files[c]) return c;
    return getFileKeys(files).find((k) => /\.(ts|js|mjs)$/i.test(k)) || "index.ts";
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const entryFile = this.resolveEntryFile(files);
    if (!files[entryFile]) {
      errors.push(`Missing Node.js entry file (${entryFile}).`);
    }
    for (const [k, code] of Object.entries(files)) {
      if (/\.(ts|js|mjs)$/i.test(k) && !k.endsWith(".d.ts")) {
        try {
          esbuild.transformSync(code, { loader: k.endsWith(".ts") ? "ts" : "js", target: "node20" });
        } catch (err: any) {
          errors.push(`Syntax error in ${k}: ${err?.message || String(err)}`);
        }
      }
    }
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      missingFiles: files[entryFile] ? [] : [entryFile],
      entryFile,
    };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const workspaceDir = codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic).workspaceDir;
    const pkg = safeParsePackageJson(ctx.files);
    const declared = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) });
    const imported = extractImportedPackages(ctx.files);
    const required = Array.from(new Set([...declared, ...imported, "tsx", "typescript", "@types/node"]));
    const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, required, "react");
    const cleanPkgs = needsNpmInstall.filter((p) => /^[a-z0-9@/._-]+$/i.test(p)).slice(0, 16);
    if (cleanPkgs.length === 0) {
      return {
        success: true,
        exitCode: 0,
        stdout: `Resolved ${required.length} Node.js package(s).`,
        stderr: "",
        combinedOutput: `Resolved ${required.length} Node.js package(s).`,
        durationMs: Date.now() - start,
        command: "sandbox-resolve-node",
      };
    }
    return codexSandboxManager.execCommand(
      ctx.projectId,
      ctx.ownerId,
      `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${cleanPkgs.join(" ")}`,
      { timeoutMs: 240000 }
    );
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Validated Node.js sources (${val.entryFile}).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `Validated Node.js sources (${val.entryFile}).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 20,
      command: "node-syntax-check",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    if (!ctx.files["tsconfig.json"] && !getFileKeys(ctx.files).some((k) => k.endsWith(".ts"))) {
      return this.runLint(ctx);
    }
    await this.installDependencies(ctx);
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "npx tsc --noEmit", { timeoutMs: 35000 });
    return {
      ...res,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 25),
    };
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    return runNodeProjectTests(ctx);
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const start = Date.now();
    const { workspaceDir } = codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, ctx.isPublic);
    const val = this.validateProject(ctx.files);
    if (!val.valid) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: val.errors.join("\n"),
        combinedOutput: val.errors.join("\n"),
        errors: val.errors,
        durationMs: Date.now() - start,
        command: "node-build",
      };
    }
    const entry = this.resolveEntryFile(ctx.files);
    const outFile = path.join(workspaceDir, "dist", "server.mjs");
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    try {
      await esbuild.build({
        entryPoints: [path.join(workspaceDir, entry)],
        bundle: false,
        platform: "node",
        format: "esm",
        outfile: outFile,
      });
      return {
        success: true,
        exitCode: 0,
        stdout: `Compiled Node.js entry ${entry} cleanly.`,
        stderr: "",
        combinedOutput: `Compiled Node.js entry ${entry} cleanly.`,
        durationMs: Date.now() - start,
        command: "esbuild node build",
      };
    } catch (err: any) {
      return {
        success: false,
        exitCode: 1,
        stdout: "",
        stderr: err?.message || String(err),
        combinedOutput: err?.message || String(err),
        errors: [err?.message || String(err)],
        durationMs: Date.now() - start,
        command: "esbuild node build",
      };
    }
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    const dep = await this.installDependencies(ctx);
    if (!dep.success) {
      return {
        success: false,
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        port: null,
        logs: [dep.combinedOutput],
        errors: dep.errors || [dep.stderr],
        limitations: [],
      };
    }
    const entry = this.resolveEntryFile(ctx.files);
    const code = ctx.files[entry] || "";
    const looksLikeHttpServer = /listen\s*\(|createServer|express\s*\(|fastify\s*\(/i.test(code);
    if (!looksLikeHttpServer) {
      const res = await codexSandboxManager.execCommand(
        ctx.projectId,
        ctx.ownerId,
        entry.endsWith(".ts") ? `npx tsx ${entry}` : `node ${entry}`,
        { timeoutMs: 25000 }
      );
      return {
        success: res.success,
        state: res.success ? "stopped" : "error",
        previewUrl: null,
        previewMode: "node_server",
        port: null,
        logs: [res.combinedOutput || `Executed ${entry}`],
        errors: res.success ? [] : [res.stderr || res.combinedOutput],
        limitations: ["CLI Node.js script executed directly in sandbox terminal (no HTTP server listener detected)."],
      };
    }

    const port = codexSandboxManager.allocatePort();
    const cmd = entry.endsWith(".ts") ? "npx" : "node";
    const args = entry.endsWith(".ts") ? ["tsx", entry] : [entry];
    const proc = await codexSandboxManager.startBackgroundProcess(ctx.projectId, ctx.ownerId, "Node.js", cmd, args, {
      port,
      readyPattern: /(listening|started|running on|ready|http:\/\/)/i,
      timeoutMs: 18000,
    });
    return {
      success: proc.state === "running",
      state: proc.state,
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "node_server",
      port: proc.port,
      logs: proc.logs,
      errors: proc.errors,
      limitations: [],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/?token=${encodeURIComponent(token)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.logs || [];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return codexSandboxManager.getProcessInfo(ctx.projectId)?.errors || [];
  }
}

// ============================================================================
// 11. FLUTTER ADAPTER (Honest Dart/Flutter toolchain check + UI Design Preview)
// ============================================================================
export class FlutterAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Flutter";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasFlutter) {
      return { matches: true, confidence: 0.97, reason: "Detected Flutter/Dart files (pubspec.yaml / *.dart)" };
    }
    if (hintFramework === "Flutter") {
      return { matches: true, confidence: 0.78, reason: "Project configured as Flutter" };
    }
    return { matches: false, confidence: 0, reason: "No Flutter markers found" };
  }

  private hasFlutterToolchain(): { flutter: boolean; dart: boolean; details: string } {
    const flutter = spawnSync("which", ["flutter"], { encoding: "utf8" }).status === 0;
    const dart = spawnSync("which", ["dart"], { encoding: "utf8" }).status === 0;
    const missing: string[] = [];
    if (!flutter) missing.push("Flutter SDK");
    if (!dart) missing.push("Dart SDK");
    return {
      flutter,
      dart,
      details:
        missing.length === 0
          ? "Flutter & Dart SDK toolchain available."
          : `Missing native Flutter toolchain: ${missing.join(", ")}.`,
    };
  }

  private materializeFlutterScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    if (!merged["pubspec.yaml"]) {
      const safeName = ctx.projectName.toLowerCase().replace(/[^a-z0-9_]/g, "_") || "adi_flutter_app";
      merged["pubspec.yaml"] = `name: ${safeName}\ndescription: Built with Adi Codex\npublish_to: 'none'\nversion: 1.0.0+1\nenvironment:\n  sdk: '>=3.2.0 <4.0.0'\ndependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n`;
    }
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const keys = getFileKeys(files);
    const dartFiles = keys.filter((k) => k.endsWith(".dart"));
    const errors: string[] = [];
    const warnings: string[] = [];
    if (dartFiles.length === 0) {
      errors.push("Missing Dart source files (lib/main.dart).");
    }
    if (!files["pubspec.yaml"]) {
      warnings.push("Missing pubspec.yaml; generated baseline Flutter manifest.");
    }
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      missingFiles: dartFiles.length === 0 ? ["lib/main.dart"] : [],
      entryFile: files["lib/main.dart"] ? "lib/main.dart" : dartFiles[0],
    };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (!tc.flutter) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `${tc.details} flutter pub get requires Flutter SDK on the host container.`,
        combinedOutput: `${tc.details} flutter pub get requires Flutter SDK on the host container.`,
        errors: [tc.details],
        limitations: [
          "Flutter SDK is not installed in this container.",
          "An interactive Flutter UI Design Preview is provided (clearly labelled as UI preview, not a native Flutter VM).",
        ],
        durationMs: 12,
        command: "flutter pub get",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "flutter pub get", { timeoutMs: 120000 });
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (tc.dart) {
      return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "dart analyze", { timeoutMs: 45000 });
    }
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Validated Flutter workspace structure (${val.entryFile}).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `Validated Flutter workspace structure (${val.entryFile}).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 15,
      command: "flutter-structure-check",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (!tc.flutter) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot run flutter test: ${tc.details}`,
        combinedOutput: `Cannot run flutter test: ${tc.details}`,
        errors: [tc.details],
        durationMs: 10,
        command: "flutter test",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "flutter test", { timeoutMs: 90000 });
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (!tc.flutter) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot compile Flutter web/native bundle: ${tc.details}`,
        combinedOutput: `Cannot compile Flutter bundle: ${tc.details}\nExport the project ZIP to compile locally with Flutter SDK.`,
        errors: [`Flutter build skipped cleanly: ${tc.details}`],
        limitations: ["Native Flutter compilation skipped because Flutter SDK is not installed on this host."],
        durationMs: 15,
        command: "flutter build web",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "flutter build web", { timeoutMs: 180000 });
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      state: val.valid ? "running" : "error",
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "flutter_ui_renderer",
      port: null,
      logs: [
        "Flutter UI Design Preview active (Interpreted Material/Widget preview — NOT a native Flutter engine).",
        tc.details,
      ],
      errors: val.errors,
      limitations: [
        `${tc.details} Visual preview renders extracted Dart Material/Cupertino widgets in a responsive mobile frame; it is NOT a native Flutter VM.`,
      ],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/flutter-preview?token=${encodeURIComponent(token)}&name=${encodeURIComponent(ctx.projectName)}`;
  }

  collectLogs(): string[] {
    return [this.hasFlutterToolchain().details];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return this.validateProject(ctx.files).errors;
  }
}

// ============================================================================
// MODULAR ADAPTER REGISTRY & UNIVERSAL PROJECT FRAMEWORK DETECTOR
// ============================================================================
export const FRAMEWORK_ADAPTERS: FrameworkAdapter[] = [
  new XrBlocksAdapter(),
  new AndroidAdapter(),
  new FlutterAdapter(),
  new NextJsAdapter(),
  new VueViteAdapter(),
  new AngularAdapter(),
  new PythonAdapter(),
  new NodeJsAdapter(),
  new ReactViteAdapter(),
  new TypeScriptAdapter(),
  new StaticHtmlAdapter(),
];

export function getFrameworkAdapter(framework: CodexFramework): FrameworkAdapter {
  const found = FRAMEWORK_ADAPTERS.find((a) => a.id === framework);
  if (found) return found;
  return new ReactViteAdapter();
}

export function detectProjectFramework(
  files: Record<string, string>,
  hintFramework?: string
): AdapterDetectionResult {
  const packageManager = detectPackageManager(files);
  const scored = FRAMEWORK_ADAPTERS.map((adapter) => {
    const res = adapter.detectProject(files, hintFramework);
    return { adapter, ...res };
  }).filter((r) => r.matches);

  scored.sort((a, b) => b.confidence - a.confidence);
  if (scored.length > 0) {
    const winner = scored[0];
    const validation = winner.adapter.validateProject(files);
    return {
      framework: winner.adapter.id,
      confidence: winner.confidence,
      reason: winner.reason,
      packageManager,
      entryPoint: validation.entryFile,
    };
  }

  const fallbackFw: CodexFramework =
    hintFramework === "Auto" ||
    hintFramework === "Next.js" ||
    hintFramework === "Android" ||
    hintFramework === "Flutter" ||
    hintFramework === "Node.js" ||
    hintFramework === "XR Blocks" ||
    hintFramework === "HTML" ||
    hintFramework === "React" ||
    hintFramework === "Vue" ||
    hintFramework === "Angular" ||
    hintFramework === "TypeScript" ||
    hintFramework === "Python"
      ? hintFramework
      : "React";

  return {
    framework: fallbackFw,
    confidence: 0.4,
    reason:
      fallbackFw === "Auto"
        ? "Auto framework mode active (framework will be detected from generated files)"
        : `Defaulted to configured framework (${fallbackFw})`,
    packageManager,
  };
}
