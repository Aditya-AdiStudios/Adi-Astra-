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
// 7. ANDROID ADAPTER (Kotlin/Java + Jetpack Compose / XML + Real Gradle Detection)
// ============================================================================
export class AndroidAdapter implements FrameworkAdapter {
  readonly id: CodexFramework = "Android";

  detectProject(files: Record<string, string>, hintFramework?: string) {
    const m = getFrameworkMarkers(files);
    if (m.hasAndroid) {
      return { matches: true, confidence: 0.98, reason: "Detected Android Gradle/Kotlin/Java/Manifest files" };
    }
    if (hintFramework === "Android") {
      return { matches: true, confidence: 0.8, reason: "Project configured as Android" };
    }
    return { matches: false, confidence: 0, reason: "No Android project markers found" };
  }

  private hasAndroidBuildToolchain(): {
    java: boolean;
    gradle: boolean;
    sdk: boolean;
    adb: boolean;
    emulator: boolean;
    remoteEmulatorUrl: string | null;
    details: string;
  } {
    const hasJava = spawnSync("which", ["java"], { encoding: "utf8" }).status === 0;
    const hasGradle = spawnSync("which", ["gradle"], { encoding: "utf8" }).status === 0;
    const hasSdk = Boolean(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT);
    const hasAdb = spawnSync("which", ["adb"], { encoding: "utf8" }).status === 0;
    const hasEmulatorBin = spawnSync("which", ["emulator"], { encoding: "utf8" }).status === 0;
    const remoteEmulatorUrl = String(process.env.ANDROID_EMULATOR_URL || "").trim() || null;

    const missing: string[] = [];
    if (!hasJava) missing.push("Java JDK 17+");
    if (!hasGradle) missing.push("Gradle CLI");
    if (!hasSdk) missing.push("Android SDK (ANDROID_HOME)");
    return {
      java: hasJava,
      gradle: hasGradle,
      sdk: hasSdk,
      adb: hasAdb,
      emulator: hasEmulatorBin,
      remoteEmulatorUrl,
      details:
        missing.length === 0
          ? "Android toolchain detected (JDK + Gradle + Android SDK)."
          : `Missing host Android build dependencies: ${missing.join(", ")}.`,
    };
  }

  private materializeAndroidScaffold(ctx: SandboxContext): string {
    const workspaceDir = codexSandboxManager.ensureWorkspace(ctx.projectId, ctx.ownerId, ctx.isPublic);
    const merged = { ...ctx.files };

    if (!merged["settings.gradle.kts"] && !merged["settings.gradle"]) {
      merged["settings.gradle.kts"] = `rootProject.name = ${JSON.stringify(ctx.projectName.replace(/[^a-zA-Z0-9_-]/g, "") || "AdiAndroidApp")}\ninclude(":app")\n`;
    }
    if (!merged["build.gradle.kts"] && !merged["build.gradle"]) {
      merged["build.gradle.kts"] = `plugins {\n  id("com.android.application") version "8.5.0" apply false\n  id("org.jetbrains.kotlin.android") version "2.0.0" apply false\n}\n`;
    }
    if (!merged["app/src/main/res/values/strings.xml"]) {
      merged["app/src/main/res/values/strings.xml"] = `<resources>\n  <string name="app_name">${ctx.projectName}</string>\n</resources>\n`;
    }

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, merged, ctx.secrets, ctx.isPublic);
    return workspaceDir;
  }

  validateProject(files: Record<string, string>): AdapterValidationResult {
    const keys = getFileKeys(files);
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingFiles: string[] = [];

    const hasMain = keys.some((k) => k.endsWith(".kt") || k.endsWith(".java"));
    const hasManifest = keys.some((k) => k.endsWith("AndroidManifest.xml"));
    const hasGradle = keys.some((k) => k.endsWith("build.gradle.kts") || k.endsWith("build.gradle"));

    if (!hasMain) {
      missingFiles.push("MainActivity.kt");
      errors.push("Missing Android Kotlin/Java source file.");
    }
    if (!hasManifest) {
      missingFiles.push("AndroidManifest.xml");
      errors.push("Missing AndroidManifest.xml.");
    }
    if (!hasGradle) {
      warnings.push("Missing Gradle build configuration (build.gradle.kts); added baseline Gradle scaffold.");
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      missingFiles,
      entryFile: keys.find((k) => k.endsWith("MainActivity.kt")) || keys.find((k) => k.endsWith(".kt") || k.endsWith(".java")),
    };
  }

  async installDependencies(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAndroidScaffold(ctx);
    const tc = this.hasAndroidBuildToolchain();
    if (!tc.java || !tc.gradle || !tc.sdk) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `${tc.details} Native Gradle dependency resolution & APK compilation require JDK 17+, Gradle, and Android SDK installed in the container.`,
        combinedOutput: `${tc.details} Native Gradle dependency resolution & APK compilation require JDK 17+, Gradle, and Android SDK installed in the container.`,
        errors: [tc.details],
        limitations: [
          "Container does not have Java JDK / Gradle / Android SDK installed for APK compilation.",
          "An interactive Android UI Design Preview is provided (clearly labelled as UI preview, not a native Android emulator).",
          "Use 'Export ZIP' to download the complete Android Studio-ready Gradle project.",
        ],
        durationMs: 15,
        command: "./gradlew --version",
      };
    }

    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, "gradle --version", { timeoutMs: 25000 });
  }

  async runLint(ctx: SandboxContext): Promise<AdapterCommandResult> {
    this.materializeAndroidScaffold(ctx);
    const val = this.validateProject(ctx.files);
    return {
      success: val.valid,
      exitCode: val.valid ? 0 : 1,
      stdout: val.valid ? `Verified Android structure (${val.entryFile}, AndroidManifest.xml).` : "",
      stderr: val.errors.join("\n"),
      combinedOutput: val.valid ? `Verified Android structure (${val.entryFile}, AndroidManifest.xml).` : val.errors.join("\n"),
      errors: val.errors,
      warnings: val.warnings,
      durationMs: 20,
      command: "android-structure-check",
    };
  }

  async runTypecheck(ctx: SandboxContext): Promise<AdapterCommandResult> {
    return this.runLint(ctx);
  }

  async runTests(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const workspaceDir = this.materializeAndroidScaffold(ctx);
    const tc = this.hasAndroidBuildToolchain();
    if (!tc.java || (!tc.gradle && !fs.existsSync(path.join(workspaceDir, "gradlew"))) || !tc.sdk) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot run Android Gradle tests: ${tc.details}`,
        combinedOutput: `Cannot run Android Gradle tests: ${tc.details}`,
        errors: [`Android test execution unavailable: ${tc.details}`],
        durationMs: 10,
        command: "./gradlew test",
      };
    }
    const gradlewCmd = fs.existsSync(path.join(workspaceDir, "gradlew")) ? "./gradlew test" : "gradle test";
    return codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, gradlewCmd, { timeoutMs: 90000 });
  }

  async buildProject(ctx: SandboxContext): Promise<AdapterCommandResult> {
    const workspaceDir = this.materializeAndroidScaffold(ctx);
    const tc = this.hasAndroidBuildToolchain();

    if (!tc.java || (!tc.gradle && !fs.existsSync(path.join(workspaceDir, "gradlew"))) || !tc.sdk) {
      return {
        success: false,
        exitCode: 127,
        stdout: "",
        stderr: `Cannot compile APK: ${tc.details}`,
        combinedOutput: `Cannot compile APK: ${tc.details}\nDownload the Android Studio project ZIP to run './gradlew assembleDebug' locally or provision JDK + Android SDK on the host runner.`,
        errors: [`APK build failed honestly: ${tc.details}`],
        limitations: [
          "Native APK build skipped cleanly because JDK/Gradle/Android SDK is not present on this host.",
        ],
        apkPath: null,
        durationMs: 25,
        command: "./gradlew assembleDebug",
      };
    }

    const gradlewCmd = fs.existsSync(path.join(workspaceDir, "gradlew")) ? "./gradlew assembleDebug" : "gradle assembleDebug";
    const res = await codexSandboxManager.execCommand(ctx.projectId, ctx.ownerId, gradlewCmd, { timeoutMs: 120000 });
    const apkCandidate = path.join(workspaceDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    const hasApk = res.success && fs.existsSync(apkCandidate);
    return {
      ...res,
      apkPath: hasApk ? apkCandidate : null,
      errors: res.success ? [] : res.combinedOutput.split("\n").filter(Boolean).slice(0, 30),
    };
  }

  async startDevelopmentServer(ctx: SandboxContext): Promise<AdapterServerResult> {
    const workspaceDir = this.materializeAndroidScaffold(ctx);
    await codexSandboxManager.stopProcess(ctx.projectId);
    const tc = this.hasAndroidBuildToolchain();
    const val = this.validateProject(ctx.files);
    const apkCandidate = path.join(workspaceDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    const apkAvailable = fs.existsSync(apkCandidate);

    return {
      success: val.valid,
      state: val.valid ? "running" : "error",
      previewUrl: this.getPreviewUrl(ctx),
      previewMode: tc.remoteEmulatorUrl ? "android_emulator" : "android_ui_renderer",
      port: null,
      emulatorUrl: tc.remoteEmulatorUrl,
      apkAvailable,
      logs: [
        tc.remoteEmulatorUrl
          ? `Remote Android Emulator configured (${tc.remoteEmulatorUrl}).`
          : "Android UI Design Preview active (Interpreted Compose/XML layout preview — NOT a native Android emulator).",
        tc.details,
      ],
      errors: val.errors,
      limitations: [
        tc.remoteEmulatorUrl
          ? `Remote Android Emulator connected via ANDROID_EMULATOR_URL (${tc.remoteEmulatorUrl}).`
          : tc.java && tc.sdk
          ? "Android SDK present; APK builds supported. Visual preview is a responsive Android UI renderer (no hardware KVM Android Emulator)."
          : `${tc.details} Visual preview is an interactive Android UI design renderer (not a native Android emulator). Configure ANDROID_EMULATOR_URL for live cloud emulation or Export ZIP for Android Studio.`,
      ],
    };
  }

  async stopDevelopmentServer(ctx: SandboxContext): Promise<void> {
    await codexSandboxManager.stopProcess(ctx.projectId);
  }

  getPreviewUrl(ctx: SandboxContext): string | null {
    const token = codexSandboxManager.signPreviewToken(ctx.projectId, ctx.ownerId);
    return `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/android-preview?token=${encodeURIComponent(token)}&name=${encodeURIComponent(ctx.projectName)}`;
  }

  collectLogs(ctx: SandboxContext): string[] {
    return [this.hasAndroidBuildToolchain().details];
  }

  collectErrors(ctx: SandboxContext): string[] {
    return this.validateProject(ctx.files).errors;
  }
}
