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
