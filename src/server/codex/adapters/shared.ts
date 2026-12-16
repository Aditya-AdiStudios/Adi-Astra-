import fs from "fs";
import path from "path";
import esbuild from "esbuild";
import { spawn, spawnSync } from "child_process";
import type { CodexFramework, CodexRuntimeStatus } from "../../../types/codex.js";
import { codexSandboxManager, type SandboxCommandResult } from "../../codexSandboxManager.js";

const runtimeCacheInflight = new Map<string, Promise<{ ok: boolean; runtimeDir: string; error?: string }>>();

export function runNpmInstallAsync(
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

export function getFileKeys(files: Record<string, string>): string[] {
  return Object.keys(files || {});
}

export function allCodeContains(files: Record<string, string>, regex: RegExp): boolean {
  for (const [k, v] of Object.entries(files || {})) {
    if (typeof v === "string" && /\.(tsx?|jsx?|mjs|html|kt|java|xml|kts|json|vue|py)$/i.test(k)) {
      if (regex.test(v)) return true;
    }
  }
  return false;
}

export function safeParsePackageJson(files: Record<string, string>): any {
  try {
    if (files["package.json"]) {
      return JSON.parse(files["package.json"]);
    }
  } catch {}
  return null;
}

export function hasDependency(pkg: any, name: string): boolean {
  return Boolean(pkg?.dependencies?.[name] || pkg?.devDependencies?.[name]);
}

export function extractImportedPackages(files: Record<string, string>): string[] {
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

export function htmlHasModuleScript(html: string): boolean {
  return /<script[^>]*type=["']module["'][^>]*src=/i.test(html || "");
}

export function hasTailwindUsage(files: Record<string, string>): boolean {
  for (const [k, v] of Object.entries(files || {})) {
    if (/\.(css|scss)$/i.test(k) && typeof v === "string") {
      if (/@import\s+["']tailwindcss["']|@tailwind\s+(base|components|utilities)/.test(v)) {
        return true;
      }
    }
  }
  return false;
}

export async function runNodeProjectTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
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

export function getFrameworkMarkers(files: Record<string, string>) {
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
