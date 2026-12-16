import fs from "fs";
import path from "path";
import esbuild from "esbuild";
import { spawnSync } from "child_process";
import type { CodexFramework } from "../../../types/codex.js";
import { codexSandboxManager } from "../../codexSandboxManager.js";
import {
  type AdapterCommandResult,
  type AdapterServerResult,
  type AdapterValidationResult,
  type FrameworkAdapter,
  type SandboxContext,
  allCodeContains,
  detectPackageManager,
  extractImportedPackages,
  getFileKeys,
  getFrameworkMarkers,
  hasDependency,
  hasTailwindUsage,
  htmlHasModuleScript,
  runNodeProjectTests,
  runNpmInstallAsync,
  safeParsePackageJson,
} from "./shared.js";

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
