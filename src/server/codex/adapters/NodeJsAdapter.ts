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
