import http from "http";
import type {
  CodexConsoleEntry,
  CodexFramework,
  CodexRuntimePhase,
  CodexRuntimeStatus,
} from "../types/codex.js";
import {
  codexExternalSandbox,
  codexSandboxManager,
  getActiveSandboxProviderStatus,
} from "./codexSandboxManager.js";
import {
  detectPackageManager,
  detectProjectFramework,
  getFrameworkAdapter,
  type AdapterCommandResult,
  type SandboxContext,
} from "./codexAdapters.js";
import { CODEX_RUNTIME_DEFAULT_TTL_MS } from "./config/limits.js";

export function getRuntimeEngineLabel(framework: CodexFramework): string {
  switch (framework) {
    case "Auto":
      return "Auto (Detecting...)";
    case "HTML":
      return "Static Web";
    case "React":
      return "Node.js (Vite)";
    case "Next.js":
      return "Node.js (Next.js)";
    case "Vue":
      return "Node.js (Vue + Vite)";
    case "Angular":
      return "Node.js (Angular)";
    case "TypeScript":
      return "Node.js (TypeScript)";
    case "Node.js":
      return "Node.js Runtime";
    case "Flutter":
      return "Flutter UI Renderer";
    case "XR Blocks":
      return "WebXR / Node.js";
    case "Android":
      return "Android UI Renderer";
    case "Python":
      return "Python 3";
    default:
      return "Node.js";
  }
}

export function phaseToStatusText(phase: CodexRuntimePhase): string {
  switch (phase) {
    case "detecting":
      return "Detecting framework...";
    case "installing":
      return "Installing dependencies...";
    case "starting":
      return "Starting runtime...";
    case "compiling":
      return "Compiling...";
    case "ready":
      return "Preview ready.";
    case "build_failed":
      return "Build failed.";
    case "unavailable":
      return "Runtime unavailable.";
    case "stopped":
    default:
      return "Stopped";
  }
}

interface ProbeOutcome {
  reachable: boolean;
  statusCode: number | null;
  errorSnippet?: string;
}

async function probeLocalHttp(port: number, reqPath: string, timeoutMs = 4000): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        timeout: timeoutMs,
      },
      (res) => {
        const statusCode = res.statusCode || 0;
        const chunks: Buffer[] = [];
        res.on("data", (c) => {
          if (chunks.length < 16) chunks.push(Buffer.from(c));
        });
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          if (statusCode >= 500) {
            const clean = body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
            resolve({
              reachable: true,
              statusCode,
              errorSnippet: clean || `Server responded HTTP ${statusCode}`,
            });
            return;
          }
          resolve({ reachable: true, statusCode });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ reachable: false, statusCode: null, errorSnippet: "HTTP health check timed out" });
    });
    req.on("error", (err) => {
      resolve({ reachable: false, statusCode: null, errorSnippet: err.message });
    });
  });
}

class CodexRuntimeManager {
  private statuses = new Map<string, CodexRuntimeStatus>();
  private consoleLogs = new Map<string, CodexConsoleEntry[]>();
  private frameworkOverrides = new Map<string, CodexFramework>();
  private reaperInterval: NodeJS.Timeout | null = null;

  constructor() {
    this.startCleanupDaemon();
  }

  private startCleanupDaemon() {
    if (this.reaperInterval) return;
    const ttlMs = Math.max(60_000, Number(process.env.CODEX_RUNTIME_TTL_MS || CODEX_RUNTIME_DEFAULT_TTL_MS));
    this.reaperInterval = setInterval(async () => {
      try {
        const stoppedIds = await codexSandboxManager.cleanupIdleProcesses(ttlMs);
        for (const id of stoppedIds) {
          const prev = this.statuses.get(id);
          if (prev) {
            this.statuses.set(id, {
              ...prev,
              state: "stopped",
              phase: "stopped",
              statusText: "Stopped (idle timeout)",
              port: null,
              updatedAt: Date.now(),
            });
          }
        }
        codexSandboxManager.cleanupStaleWorkspaces();
      } catch {}
    }, 60_000);
    if (typeof this.reaperInterval.unref === "function") {
      this.reaperInterval.unref();
    }
  }

  async shutdownAll(): Promise<void> {
    if (this.reaperInterval) {
      clearInterval(this.reaperInterval);
      this.reaperInterval = null;
    }
    await codexSandboxManager.stopAllProcesses();
  }

  setFrameworkOverride(projectId: string, framework: CodexFramework) {
    this.frameworkOverrides.set(projectId, framework);
    codexSandboxManager.touchActivity(projectId);
  }

  clearFrameworkOverride(projectId: string) {
    this.frameworkOverrides.delete(projectId);
  }

  getFrameworkOverride(projectId: string): CodexFramework | undefined {
    return this.frameworkOverrides.get(projectId);
  }

  private setPhaseStatus(
    projectId: string,
    partial: Partial<CodexRuntimeStatus> & { framework: CodexFramework; detectedFrom: string; phase: CodexRuntimePhase }
  ): CodexRuntimeStatus {
    const prev = this.statuses.get(projectId);
    const next: CodexRuntimeStatus = {
      framework: partial.framework,
      detectedFrom: partial.detectedFrom,
      runtimeEngine: partial.runtimeEngine || prev?.runtimeEngine || getRuntimeEngineLabel(partial.framework),
      buildStatus:
        partial.buildStatus ||
        (partial.phase === "ready"
          ? "passed"
          : partial.phase === "build_failed" || partial.phase === "unavailable"
          ? "failed"
          : partial.phase === "installing" || partial.phase === "starting" || partial.phase === "compiling" || partial.phase === "detecting"
          ? "building"
          : prev?.buildStatus || "idle"),
      packageManager: partial.packageManager || prev?.packageManager,
      entryPoint: partial.entryPoint || prev?.entryPoint,
      state:
        partial.state ??
        (partial.phase === "ready"
          ? "running"
          : partial.phase === "build_failed" || partial.phase === "unavailable"
          ? "error"
          : partial.phase === "stopped"
          ? "stopped"
          : "starting"),
      phase: partial.phase,
      statusText: partial.statusText || phaseToStatusText(partial.phase),
      previewUrl: partial.previewUrl !== undefined ? partial.previewUrl : prev?.previewUrl || null,
      previewMode: partial.previewMode || prev?.previewMode || "unbuilt",
      port: partial.port !== undefined ? partial.port : prev?.port ?? null,
      apkAvailable: partial.apkAvailable ?? prev?.apkAvailable ?? false,
      emulatorUrl: partial.emulatorUrl !== undefined ? partial.emulatorUrl : prev?.emulatorUrl ?? null,
      provider: getActiveSandboxProviderStatus().mode,
      logs: partial.logs || prev?.logs || [],
      errors: partial.errors || [],
      consoleEntries: this.getConsoleEntries(projectId),
      limitations: partial.limitations || prev?.limitations || [],
      updatedAt: Date.now(),
    };
    this.statuses.set(projectId, next);
    return next;
  }

  getStatus(projectId: string): CodexRuntimeStatus | null {
    const cached = this.statuses.get(projectId);
    const proc = codexSandboxManager.getProcessInfo(projectId);
    if (!cached && !proc) return null;

    const consoleEntries = this.getConsoleEntries(projectId);
    if (!cached && proc) {
      return {
        framework: (proc.framework as CodexFramework) || "React",
        detectedFrom: "active-process",
        state: proc.state,
        phase: proc.state === "running" ? "ready" : proc.state === "error" ? "build_failed" : proc.state === "stopped" ? "stopped" : "starting",
        statusText: proc.state === "running" ? "Preview ready." : proc.state === "error" ? "Build failed." : "Starting runtime...",
        previewUrl: null,
        previewMode: "dev_server",
        port: proc.port,
        provider: getActiveSandboxProviderStatus().mode,
        logs: proc.logs,
        errors: proc.errors,
        consoleEntries,
        updatedAt: Date.now(),
      };
    }

    const base = cached!;
    if (
      proc &&
      base.previewMode !== "static_server" &&
      base.previewMode !== "android_ui_renderer" &&
      base.previewMode !== "flutter_ui_renderer" &&
      base.previewMode !== "python_cli"
    ) {
      const mergedLogs = proc.logs.length > 0 ? proc.logs : base.logs;
      const mergedErrors = Array.from(new Set([...(base.errors || []), ...(proc.errors || [])]));
      const phase: CodexRuntimePhase =
        proc.state === "error" ? "build_failed" : proc.state === "stopped" ? "stopped" : base.phase || "ready";
      return {
        ...base,
        state: proc.state,
        phase,
        statusText: phaseToStatusText(phase),
        port: proc.port,
        logs: mergedLogs,
        errors: mergedErrors,
        consoleEntries,
      };
    }
    return { ...base, consoleEntries };
  }

  recordConsoleEvent(
    projectId: string,
    entry: { level?: "log" | "info" | "warn" | "error"; source?: "browser" | "server" | "build"; message: string; stack?: string }
  ): CodexConsoleEntry {
    codexSandboxManager.touchActivity(projectId);
    const list = this.consoleLogs.get(projectId) || [];
    const normalized: CodexConsoleEntry = {
      id: `con_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      level: entry.level || "log",
      source: entry.source || "browser",
      message: String(entry.message || "").slice(0, 1200),
      stack: entry.stack ? String(entry.stack).slice(0, 2000) : undefined,
      timestamp: Date.now(),
    };
    list.push(normalized);
    if (list.length > 100) list.splice(0, list.length - 100);
    this.consoleLogs.set(projectId, list);

    if (normalized.level === "error") {
      codexSandboxManager.recordDiagnostic(
        projectId,
        normalized.source === "build" ? "build" : "runtime",
        normalized.message,
        normalized.stack
      );
      const prev = this.statuses.get(projectId);
      if (prev) {
        const errs = Array.from(new Set([...prev.errors, normalized.message])).slice(-20);
        this.statuses.set(projectId, { ...prev, errors: errs, consoleEntries: list, updatedAt: Date.now() });
      }
    }
    return normalized;
  }

  getConsoleEntries(projectId: string): CodexConsoleEntry[] {
    return [...(this.consoleLogs.get(projectId) || [])];
  }

  clearConsole(projectId: string) {
    this.consoleLogs.delete(projectId);
  }

  resolveFramework(
    projectId: string,
    files: Record<string, string>,
    requestedFramework?: CodexFramework
  ): {
    framework: CodexFramework;
    reason: string;
    overridden: boolean;
    packageManager: "npm" | "pnpm" | "yarn";
    entryPoint?: string;
  } {
    const manualOverride = this.frameworkOverrides.get(projectId);
    const override =
      requestedFramework === "Auto"
        ? "Auto"
        : requestedFramework || (manualOverride && manualOverride !== "Auto" ? manualOverride : undefined);
    const packageManager = detectPackageManager(files);
    if (override) {
      const detected = detectProjectFramework(files, override);
      if (manualOverride && manualOverride !== "Auto" && override !== "Auto") {
        const fw = manualOverride;
        const val = getFrameworkAdapter(fw).validateProject(files);
        return {
          framework: fw,
          reason: `Manual framework override (${fw})`,
          overridden: true,
          packageManager,
          entryPoint: val.entryFile,
        };
      }
      return {
        framework: detected.framework,
        reason: detected.reason,
        overridden: false,
        packageManager: detected.packageManager || packageManager,
        entryPoint: detected.entryPoint,
      };
    }
    const detected = detectProjectFramework(files);
    return {
      framework: detected.framework,
      reason: detected.reason,
      overridden: false,
      packageManager: detected.packageManager || packageManager,
      entryPoint: detected.entryPoint,
    };
  }

  async syncAndStart(
    ctx: SandboxContext,
    options: { startServer?: boolean; forceRestart?: boolean; overrideFramework?: CodexFramework } = {}
  ): Promise<CodexRuntimeStatus> {
    codexSandboxManager.touchActivity(ctx.projectId);
    if (options.overrideFramework === "Auto") {
      this.frameworkOverrides.delete(ctx.projectId);
    } else if (options.overrideFramework) {
      this.setFrameworkOverride(ctx.projectId, options.overrideFramework);
    }

    const providerStatus = getActiveSandboxProviderStatus();

    // Delegate cleanly when configured for external runtime cluster (e.g., Vercel API gateway + remote sandbox worker)
    if (providerStatus.mode === "external") {
      if (!providerStatus.configured) {
        return this.setPhaseStatus(ctx.projectId, {
          framework: options.overrideFramework || "React",
          detectedFrom: "external-provider-misconfigured",
          phase: "unavailable",
          state: "error",
          previewUrl: null,
          previewMode: "unbuilt",
          logs: [],
          errors: [providerStatus.error || "External sandbox worker is not configured."],
          limitations: ["Set CODEX_SANDBOX_API_URL and CODEX_SANDBOX_API_KEY to enable remote framework runtimes."],
        });
      }
      const remoteRes = await codexExternalSandbox.syncWorkspace(ctx.projectId, {
        ...ctx,
        startServer: options.startServer !== false,
      });
      if (!remoteRes.ok || !remoteRes.data?.runtime) {
        return this.setPhaseStatus(ctx.projectId, {
          framework: options.overrideFramework || "React",
          detectedFrom: "external-provider-error",
          phase: "unavailable",
          state: "error",
          previewUrl: null,
          previewMode: "unbuilt",
          logs: [],
          errors: [remoteRes.error || "External sandbox worker failed to start runtime."],
        });
      }
      const rt = remoteRes.data.runtime as CodexRuntimeStatus;
      this.statuses.set(ctx.projectId, rt);
      return rt;
    }

    const resolved = this.resolveFramework(ctx.projectId, ctx.files, options.overrideFramework);
    const framework = resolved.framework;
    const adapter = getFrameworkAdapter(framework);
    const runtimeEngine = getRuntimeEngineLabel(framework);

    this.setPhaseStatus(ctx.projectId, {
      framework,
      detectedFrom: resolved.reason,
      runtimeEngine,
      packageManager: resolved.packageManager,
      entryPoint: resolved.entryPoint,
      phase: "detecting",
      buildStatus: "building",
      state: "starting",
      previewUrl: null,
      previewMode: "unbuilt",
      errors: [],
    });

    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, Boolean(ctx.isPublic));

    if (options.startServer === false || Object.keys(ctx.files).length === 0) {
      return this.setPhaseStatus(ctx.projectId, {
        framework,
        detectedFrom: resolved.reason,
        runtimeEngine,
        packageManager: resolved.packageManager,
        entryPoint: resolved.entryPoint,
        phase: "stopped",
        buildStatus: "idle",
        state: "stopped",
        previewUrl: adapter.getPreviewUrl(ctx),
        previewMode:
          framework === "Android"
            ? "android_ui_renderer"
            : framework === "Flutter"
            ? "flutter_ui_renderer"
            : framework === "Node.js"
            ? "node_server"
            : framework === "HTML"
            ? "static_server"
            : framework === "Python"
            ? "python_cli"
            : "unbuilt",
        port: null,
        logs: [],
        errors: [],
      });
    }

    // Serverless guard (Vercel): static HTML previews can serve cleanly, Node/Gradle/Flutter dev servers require external worker
    if (providerStatus.mode === "serverless" && framework !== "HTML") {
      return this.setPhaseStatus(ctx.projectId, {
        framework,
        detectedFrom: resolved.reason,
        runtimeEngine,
        packageManager: resolved.packageManager,
        entryPoint: resolved.entryPoint,
        phase: "unavailable",
        buildStatus: "failed",
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        logs: ["Serverless host detected; persistent dev server cannot spawn inside a lambda."],
        errors: [
          `${framework} runtime is unavailable in stateless serverless mode without an external sandbox worker.`,
        ],
        limitations: [
          "Configure CODEX_SANDBOX_PROVIDER=external, CODEX_SANDBOX_API_URL, and CODEX_SANDBOX_API_KEY in Vercel environment variables to run live Vite/Next.js/Vue/Angular/Node.js/Flutter/XR/Android/Python containers.",
        ],
      });
    }

    if (options.forceRestart) {
      await adapter.stopDevelopmentServer(ctx);
    }

    // Validate syntax/files first so broken files surface honestly before starting
    const validation = adapter.validateProject(ctx.files);
    if (!validation.valid && framework !== "Android" && framework !== "Flutter") {
      this.recordConsoleEvent(ctx.projectId, {
        level: "error",
        source: "build",
        message: validation.errors[0] || "Project validation failed",
        stack: validation.errors.join("\n"),
      });
      return this.setPhaseStatus(ctx.projectId, {
        framework,
        detectedFrom: resolved.reason,
        runtimeEngine,
        packageManager: resolved.packageManager,
        entryPoint: validation.entryFile || resolved.entryPoint,
        phase: "build_failed",
        buildStatus: "failed",
        state: "error",
        previewUrl: null,
        previewMode: "unbuilt",
        logs: validation.warnings,
        errors: validation.errors,
      });
    }

    if (
      framework === "React" ||
      framework === "Next.js" ||
      framework === "Vue" ||
      framework === "Angular" ||
      framework === "TypeScript" ||
      framework === "Node.js" ||
      framework === "XR Blocks"
    ) {
      this.setPhaseStatus(ctx.projectId, {
        framework,
        detectedFrom: resolved.reason,
        runtimeEngine,
        packageManager: resolved.packageManager,
        entryPoint: validation.entryFile || resolved.entryPoint,
        phase: "installing",
        buildStatus: "building",
        state: "starting",
      });
    }

    this.setPhaseStatus(ctx.projectId, {
      framework,
      detectedFrom: resolved.reason,
      runtimeEngine,
      packageManager: resolved.packageManager,
      entryPoint: validation.entryFile || resolved.entryPoint,
      phase: "starting",
      buildStatus: "building",
      state: "starting",
    });

    const serverRes = await adapter.startDevelopmentServer(ctx);

    // If a local HTTP port started, verify real HTTP readiness before reporting Preview ready.
    let probeErrs: string[] = [];
    if (serverRes.success && serverRes.port) {
      this.setPhaseStatus(ctx.projectId, {
        framework,
        detectedFrom: resolved.reason,
        runtimeEngine,
        packageManager: resolved.packageManager,
        entryPoint: validation.entryFile || resolved.entryPoint,
        phase: "compiling",
        buildStatus: "building",
        state: "starting",
        port: serverRes.port,
      });
      const probePath = `/api/codex/sandbox/${encodeURIComponent(ctx.projectId)}/preview/`;
      const probeTimeout = framework === "Next.js" ? 20000 : 12000;
      const probe = await probeLocalHttp(serverRes.port, probePath, probeTimeout);
      if (!probe.reachable) {
        probeErrs.push(`Dev server on port ${serverRes.port} did not accept HTTP connections (${probe.errorSnippet || "unreachable"}).`);
      } else if (probe.statusCode && probe.statusCode >= 500) {
        probeErrs.push(`Runtime responded HTTP ${probe.statusCode}: ${probe.errorSnippet || "Server compilation/SSR error"}`);
      }
    }

    const combinedErrors = Array.from(new Set([...(serverRes.errors || []), ...probeErrs]));
    if (probeErrs.length > 0) {
      this.recordConsoleEvent(ctx.projectId, {
        level: "error",
        source: "server",
        message: probeErrs[0],
      });
    }

    const finalPhase: CodexRuntimePhase =
      !serverRes.success || combinedErrors.length > 0
        ? "build_failed"
        : serverRes.state === "running"
        ? "ready"
        : serverRes.state === "stopped" && framework === "Python"
        ? "ready"
        : "stopped";

    const statusText =
      framework === "Python" && serverRes.previewMode === "python_cli"
        ? "Python CLI ready (run in terminal)"
        : phaseToStatusText(finalPhase);

    return this.setPhaseStatus(ctx.projectId, {
      framework,
      detectedFrom: resolved.reason,
      runtimeEngine,
      packageManager: resolved.packageManager,
      entryPoint: validation.entryFile || resolved.entryPoint,
      phase: finalPhase,
      buildStatus: finalPhase === "ready" ? "passed" : finalPhase === "build_failed" ? "failed" : "idle",
      statusText,
      state: finalPhase === "ready" ? (framework === "Python" ? "stopped" : "running") : finalPhase === "build_failed" ? "error" : serverRes.state,
      previewUrl: serverRes.previewUrl,
      previewMode: serverRes.previewMode,
      port: serverRes.port,
      apkAvailable: Boolean(serverRes.apkAvailable),
      emulatorUrl: serverRes.emulatorUrl || null,
      logs: serverRes.logs,
      errors: combinedErrors,
      limitations: serverRes.limitations,
    });
  }

  async stopRuntime(ctx: SandboxContext): Promise<CodexRuntimeStatus> {
    const providerStatus = getActiveSandboxProviderStatus();
    if (providerStatus.mode === "external" && providerStatus.configured) {
      await codexExternalSandbox.runAction(ctx.projectId, "stop", ctx);
    }
    const resolved = this.resolveFramework(ctx.projectId, ctx.files);
    const adapter = getFrameworkAdapter(resolved.framework);
    await adapter.stopDevelopmentServer(ctx);
    return this.setPhaseStatus(ctx.projectId, {
      framework: resolved.framework,
      detectedFrom: resolved.reason,
      phase: "stopped",
      state: "stopped",
      previewUrl: null,
      previewMode: "unbuilt",
      port: null,
      errors: [],
    });
  }

  async runAction(
    action: "install" | "lint" | "typecheck" | "test" | "build",
    ctx: SandboxContext
  ): Promise<{ framework: CodexFramework; result: AdapterCommandResult }> {
    codexSandboxManager.touchActivity(ctx.projectId);
    const providerStatus = getActiveSandboxProviderStatus();
    const resolved = this.resolveFramework(ctx.projectId, ctx.files);

    if (providerStatus.mode === "external") {
      if (!providerStatus.configured) {
        return {
          framework: resolved.framework,
          result: {
            success: false,
            exitCode: 503,
            stdout: "",
            stderr: providerStatus.error || "External sandbox worker unconfigured.",
            combinedOutput: providerStatus.error || "External sandbox worker unconfigured.",
            errors: [providerStatus.error || "External sandbox worker unconfigured."],
            durationMs: 0,
            command: action,
          },
        };
      }
      const remote = await codexExternalSandbox.runAction(ctx.projectId, action, ctx);
      return {
        framework: (remote.data?.framework as CodexFramework) || resolved.framework,
        result: remote.ok
          ? (remote.data as AdapterCommandResult)
          : {
              success: false,
              exitCode: 1,
              stdout: "",
              stderr: remote.error || "External sandbox action failed",
              combinedOutput: remote.error || "External sandbox action failed",
              errors: [remote.error || "External sandbox action failed"],
              durationMs: 0,
              command: action,
            },
      };
    }

    if (providerStatus.mode === "serverless") {
      return {
        framework: resolved.framework,
        result: {
          success: false,
          exitCode: 127,
          stdout: "",
          stderr: providerStatus.error || "Serverless environment cannot execute build commands.",
          combinedOutput: providerStatus.error || "Serverless environment cannot execute build commands.",
          errors: [providerStatus.error || "Serverless environment cannot execute build commands."],
          durationMs: 0,
          command: action,
        },
      };
    }

    const adapter = getFrameworkAdapter(resolved.framework);
    codexSandboxManager.syncFiles(ctx.projectId, ctx.ownerId, ctx.files, ctx.secrets, Boolean(ctx.isPublic));

    let res: AdapterCommandResult;
    if (action === "install") res = await adapter.installDependencies(ctx);
    else if (action === "lint") res = await adapter.runLint(ctx);
    else if (action === "typecheck") res = await adapter.runTypecheck(ctx);
    else if (action === "test") res = await adapter.runTests(ctx);
    else res = await adapter.buildProject(ctx);

    if (!res.success) {
      this.recordConsoleEvent(ctx.projectId, {
        level: "error",
        source: "build",
        message: `${action} failed (exit ${res.exitCode}): ${(res.errors && res.errors[0]) || res.stderr.slice(0, 200)}`,
        stack: res.combinedOutput.slice(0, 1500),
      });
    } else {
      this.recordConsoleEvent(ctx.projectId, {
        level: "info",
        source: "build",
        message: `${action} succeeded (${res.command})`,
      });
    }

    if (action === "build" && resolved.framework === "Android") {
      const prev = this.statuses.get(ctx.projectId);
      if (prev) {
        this.statuses.set(ctx.projectId, {
          ...prev,
          apkAvailable: Boolean(res.apkPath),
          updatedAt: Date.now(),
        });
      }
    }

    return { framework: resolved.framework, result: res };
  }
}

export const codexRuntimeManager = new CodexRuntimeManager();
