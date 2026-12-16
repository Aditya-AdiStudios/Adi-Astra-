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
