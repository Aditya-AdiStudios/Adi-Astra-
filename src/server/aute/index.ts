import type { AuteToolContext } from "../../types/aute.js";
import { createDeepResearchTool } from "./deepResearch.js";
import { loadAllSavedMcpToolsIntoRegistry } from "./mcpClient.js";
import { globalToolRegistry, AuteToolRegistry } from "./toolRegistry.js";
import { createArtifactAndWorkspaceTools } from "./tools/artifactAndWorkspaceTools.js";
import { createAutomationTools } from "./tools/automationTools.js";
import { createBrowserAgentTool } from "./tools/browserAgent.js";
import { createComputerUseTool } from "./tools/computerUse.js";
import { createDataAnalystTools } from "./tools/dataAnalystTools.js";
import { createFileIntelligenceTools } from "./tools/fileIntelligenceTools.js";
import { createMemoryTools } from "./tools/memoryTools.js";
import { createMultimodalTools } from "./tools/multimodalTools.js";
import { createPluginBridgeTools } from "./tools/pluginBridgeTools.js";
import { createWebSearchTools } from "./tools/webSearchTools.js";
import {
  buildAuteToolsForDeveloperUser,
  hydrateDeveloperTools,
} from "../developer/customToolsEngine.js";
import {
  hydrateUserCustomTools,
  listUserCustomAuteTools,
} from "./customTools.js";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.js";
import { hydrateUserPermissionPolicy } from "./permissionManager.js";
import {
  setAuteAutomationExecutorRegistered,
} from "../core/schedulerStatus.js";
import { AuteOrchestrator } from "./orchestrator.js";

let initialized = false;
let automationExecutorWired = false;
let automationExecutorPromise: Promise<void> | null = null;

async function buildPlanExecutorCallback() {
  return async ({ steps, userId, preAuthorizedMutations }: any) => {
    const [policy] = await Promise.all([
      hydrateUserPermissionPolicy(userId, true),
      hydrateUserPluginsFromStore(userId).catch(() => []),
      hydrateUserCustomTools(userId).catch(() => []),
      hydrateDeveloperTools(userId).catch(() => []),
    ]);

    const scoped = createUserScopedRegistry(userId);
    const orchestrator = new AuteOrchestrator(scoped);

    const confirmedActions = new Set<string>();
    if (preAuthorizedMutations) {
      for (const s of steps) {
        if (!s.toolName) continue;
        const tool = scoped.get(s.toolName, userId);
        confirmedActions.add(s.toolName);
        if (tool) {
          confirmedActions.add(tool.id);
          confirmedActions.add(tool.name);
        }
      }
    }

    const ctx: AuteToolContext = {
      userId,
      isAuthenticated: Boolean(userId && userId !== "anonymous"),
      grantedPermissions: policy.allowedScopes,
      confirmedActions,
      variables: { automatedRun: true },
    };

    const planOutcome = await orchestrator.executePlan({
      steps,
      ctx,
      maxWallClockMs: 120_000,
    });

    const executedResults = planOutcome.results || [];
    const failedSteps = planOutcome.steps.filter((s) => s.status === "failed");
    const completedCount = planOutcome.steps.filter((s) => s.status === "completed").length;

    if (planOutcome.pendingConfirmation) {
      return {
        success: false,
        requiresConfirmation: true,
        summary: `Paused awaiting confirmation for "${planOutcome.pendingConfirmation.toolName}".`,
        error: planOutcome.pendingConfirmation.reason,
        stepsExecuted: executedResults.length,
        stepResults: executedResults,
      };
    }

    const ok =
      planOutcome.success &&
      failedSteps.length === 0 &&
      (steps.length === 0 || executedResults.length > 0 || completedCount === steps.length);

    return {
      success: ok,
      summary: ok
        ? `Executed ${completedCount}/${steps.length} AUTE workflow step(s) cleanly.`
        : `Completed ${completedCount}/${steps.length} step(s); ${failedSteps.length} failed.`,
      error: ok
        ? undefined
        : failedSteps.map((f) => f.error || `${f.title} failed`).join("; ") ||
          "Workflow did not execute required steps cleanly.",
      stepsExecuted: executedResults.length,
      stepResults: executedResults,
    };
  };
}

export async function ensureAuteAutomationExecutorWired(): Promise<void> {
  if (automationExecutorWired) return;
  if (!automationExecutorPromise) {
    automationExecutorPromise = (async () => {
      const autoMod = await import("./automationEngine.js");
      const executor = await buildPlanExecutorCallback();
      autoMod.registerAutomationPlanExecutor(executor);
      setAuteAutomationExecutorRegistered(true);
      automationExecutorWired = true;
      const isServerless = Boolean(process.env.VERCEL === "1" || process.env.VERCEL_ENV);
      if (!isServerless) {
        autoMod.startAutomationScheduler();
      }
    })().catch((err) => {
      automationExecutorPromise = null;
      throw err;
    });
  }
  await automationExecutorPromise;
}

export function wireAuteAutomationExecutor(): void {
  if (automationExecutorWired) return;
  void ensureAuteAutomationExecutorWired().catch((err) => {
    console.warn("[AUTE] Deferred automation executor wiring failed:", err?.message || err);
  });
}

export function initializeAuteRegistry(registry: AuteToolRegistry = globalToolRegistry): AuteToolRegistry {
  if (initialized && registry === globalToolRegistry) {
    return registry;
  }

  registry.registerMany(createWebSearchTools());
  registry.register(createDeepResearchTool());
  registry.registerMany(createArtifactAndWorkspaceTools());
  registry.registerMany(createFileIntelligenceTools());
  registry.registerMany(createDataAnalystTools());
  registry.registerMany(createMemoryTools());
  registry.registerMany(createMultimodalTools());
  registry.registerMany(createAutomationTools());
  registry.registerMany(createPluginBridgeTools());
  registry.register(createBrowserAgentTool());
  registry.register(createComputerUseTool());
  loadAllSavedMcpToolsIntoRegistry(registry);

  if (registry === globalToolRegistry) {
    initialized = true;
  }
  return registry;
}

export function createUserScopedRegistry(userId: string): AuteToolRegistry {
  initializeAuteRegistry(globalToolRegistry);
  const scoped = new AuteToolRegistry();
  scoped.registerMany(globalToolRegistry.listAll());
  if (userId && userId !== "anonymous") {
    scoped.registerMany(buildAuteToolsForDeveloperUser(userId));
    scoped.registerMany(listUserCustomAuteTools(userId));
  }
  return scoped;
}

export * from "./activityTracker.js";
export * from "./auditLogger.js";
export * from "./contextManager.js";
export * from "./deepResearch.js";
export * from "./discoveryEngine.js";
export * from "./errorRecovery.js";
export * from "./executionEngine.js";
export * from "./mcpClient.js";
export * from "./orchestrator.js";
export * from "./permissionManager.js";
export * from "./resultProcessor.js";
export * from "./schemaValidator.js";
export * from "./selectionEngine.js";
export * from "./toolRegistry.js";
export * from "./adapters/providerAdapters.js";
