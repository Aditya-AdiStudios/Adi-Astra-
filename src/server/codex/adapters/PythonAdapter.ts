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
