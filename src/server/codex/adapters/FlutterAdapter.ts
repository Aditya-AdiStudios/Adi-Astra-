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
// 11. FLUTTER ADAPTER (Honest Dart/Flutter toolchain check + UI Design Preview)
// ============================================================================
export class FlutterAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Flutter";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasFlutter) {
      return { matches: true, confidence: 0.97, reason: "Detected Flutter/Dart files (pubspec.yaml / *.dart)" };
    }
    if (hintFramework === "Flutter") {
      return { matches: true, confidence: 0.78, reason: "Project configured as Flutter" };
    }
    return { matches: false, confidence: 0, reason: "No Flutter markers found" };
  }

  private hasFlutterToolchain(): { flutter: boolean; dart: boolean; details: string } {
    const flutter = spawnSync("which", ["flutter"], { encoding: "utf8" }).status === 0;
    const dart = spawnSync("which", ["dart"], { encoding: "utf8" }).status === 0;
    const missing: string[] = [];
    if (!flutter) missing.push("Flutter SDK");
    if (!dart) missing.push("Dart SDK");
    return {
      flutter,
      dart,
      details:
        missing.length === 0
          ? "Flutter & Dart SDK toolchain available."
          : `Missing native Flutter toolchain: ${missing.join(", ")}.`,
    };
  }

  private materializeFlutterScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };
    if (!merged["pubspec.yaml"]) {
      const safeName = ctx.projectName.toLowerCase().replace(/[^a-z0-9_]/g, "_") || "adi_flutter_app";
      merged["pubspec.yaml"] = `name: ${safeName}\ndescription: Built with Adi Codex\npublish_to: 'none'\nversion: 1.0.0+1\nenvironment:\n  sdk: '>=3.2.0 <4.0.0'\ndependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n`;
    }
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const keys = getFileKeys(files);
    const dartFiles = keys.filter((k) => k.endsWith(".dart"));
    const errors: string[] = [];
    const warnings: string[] = [];
    if (dartFiles.length === 0) {
      errors.push("Missing Dart source files (lib/main.dart).");
    }
    if (!files["pubspec.yaml"]) {
      warnings.push("Missing pubspec.yaml; generated baseline Flutter manifest.");
    }
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      missingFiles: dartFiles.length === 0 ? ["lib/main.dart"] : [],
      entryFile: files["lib/main.dart"] ? "lib/main.dart" : dartFiles[0],
    };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (!tc.flutter) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `${tc.details} flutter pub get requires Flutter SDK on the host container.`,
        combinedOutput: `${tc.details} flutter pub get requires Flutter SDK on the host container.`,
        errors: [tc.details],
        limitations: [
          "Flutter SDK is not installed in this container.",
          "An interactive Flutter UI Design Preview is provided (clearly labelled as UI preview, not a native Flutter VM).",
        ],
        durationMs: 12,
        command: "flutter pub get",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "flutter pub get", { timeoutMs: 120000 });
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (tc.dart) {
      return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "dart analyze", { timeoutMs: 45000 });
    }
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Validated Flutter workspace structure (${val.entryFile}).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `Validated Flutter workspace structure (${val.entryFile}).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 15,
      command: "flutter-structure-check",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (!tc.flutter) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot run flutter test: ${tc.details}`,
        combinedOutput: `Cannot run flutter test: ${tc.details}`,
        errors: [tc.details],
        durationMs: 10,
        command: "flutter test",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "flutter test", { timeoutMs: 90000 });
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    if (!tc.flutter) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot compile Flutter web/native bundle: ${tc.details}`,
        combinedOutput: `Cannot compile Flutter bundle: ${tc.details}\nExport the project ZIP to compile locally with Flutter SDK.`,
        errors: [`Flutter build skipped cleanly: ${tc.details}`],
        limitations: ["Native Flutter compilation skipped because Flutter SDK is not installed on this host."],
        durationMs: 15,
        command: "flutter build web",
      };
    }
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "flutter build web", { timeoutMs: 180000 });
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    this.materializeFlutterScaffold(ctx);
    const tc = this.hasFlutterToolchain();
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      state: val.valid ? "running" : "error",
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: "flutter_ui_renderer",
      port: null,
      logs: [
        "Flutter UI Design Preview active (Interpreted Material/Widget preview — NOT a native Flutter engine).",
        tc.details,
      ],
      errors: val.errors,
      limitations: [
        `${tc.details} Visual preview renders extracted Dart Material/Cupertino widgets in a responsive mobile frame; it is NOT a native Flutter VM.`,
      ],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/flutter-preview?token=${encodeURIComponent(token)}&name=${encodeURIComponent(ctx.projectName)}`;
  }

  collectLogs(): string[] {
    return [this.hasFlutterToolchain().details];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return this.validateProject(ctx.files).errors;
  }
}
