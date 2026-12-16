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
