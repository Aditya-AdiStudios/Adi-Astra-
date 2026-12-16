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
