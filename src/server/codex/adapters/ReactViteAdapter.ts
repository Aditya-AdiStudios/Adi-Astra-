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
