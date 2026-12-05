import type { AuteToolContext } from "../../types/aute.ts";
import { createDeepResearchTool } from "./deepResearch.ts";
import { loadAllSavedMcpToolsIntoRegistry } from "./mcpClient.ts";
import { globalToolRegistry, AuteToolRegistry } from "./toolRegistry.ts";
import { createArtifactAndWorkspaceTools } from "./tools/artifactAndWorkspaceTools.ts";
import { createAutomationTools } from "./tools/automationTools.ts";
import { createBrowserAgentTool } from "./tools/browserAgent.ts";
import { createComputerUseTool } from "./tools/computerUse.ts";
import { createDataAnalystTools } from "./tools/dataAnalystTools.ts";
import { createFileIntelligenceTools } from "./tools/fileIntelligenceTools.ts";
import { createMemoryTools } from "./tools/memoryTools.ts";
import { createMultimodalTools } from "./tools/multimodalTools.ts";
import { createPluginBridgeTools } from "./tools/pluginBridgeTools.ts";
import { createWebSearchTools } from "./tools/webSearchTools.ts";
import {
  buildAuteToolsForDeveloperUser,
  hydrateDeveloperTools,
} from "../developer/customToolsEngine.ts";
import {
  hydrateUserCustomTools,
  listUserCustomAuteTools,
} from "./customTools.ts";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.ts";
import { hydrateUserPermissionPolicy } from "./permissionManager.ts";
import {
  registerAutomationPlanExecutor,
  startAutomationScheduler as startAuteAutomationScheduler,
} from "./automationEngine.ts";
import { AuteOrchestrator } from "./orchestrator.ts";

let initialized = false;
let automationExecutorWired = false;

export function wireAuteAutomationExecutor(): void {
  if (automationExecutorWired) return;
  automationExecutorWired = true;

  registerAutomationPlanExecutor(async ({ steps, userId, preAuthorizedMutations }) => {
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
  });
}

export function initializeAuteRegistry(registry: AuteToolRegistry = globalToolRegistry): AuteToolRegistry {
  wireAuteAutomationExecutor();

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
    const isServerless = Boolean(process.env.VERCEL === "1" || process.env.VERCEL_ENV);
    if (!isServerless) {
      startAuteAutomationScheduler();
    }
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

export * from "./activityTracker.ts";
export * from "./auditLogger.ts";
export * from "./contextManager.ts";
export * from "./deepResearch.ts";
export * from "./discoveryEngine.ts";
export * from "./errorRecovery.ts";
export * from "./executionEngine.ts";
export * from "./mcpClient.ts";
export * from "./orchestrator.ts";
export * from "./permissionManager.ts";
export * from "./resultProcessor.ts";
export * from "./schemaValidator.ts";
export * from "./selectionEngine.ts";
export * from "./toolRegistry.ts";
export * from "./adapters/providerAdapters.ts";
