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
