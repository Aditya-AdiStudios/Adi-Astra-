import { GoogleGenAI } from "@google/genai";
import {
  getAdiAstraModelByPublicId,
  getAdiAstraToolCapabilities,
  getProviderModelsForFamily,
  normalizeAdiAstraFamily,
} from "../../config/adiAstraRegistry.js";
import type {
  AuteExecutionTraceEvent,
  AutePlanStep,
  AuteToolCall,
  AuteToolContext,
  AuteToolResult,
} from "../../types/aute.js";
import { AuteActivityTracker } from "./activityTracker.js";
import { geminiToolAdapter } from "./adapters/providerAdapters.js";
import { AuteContextManager } from "./contextManager.js";
import { ToolExecutionEngine } from "./executionEngine.js";
import { ToolSelectionEngine } from "./selectionEngine.js";
import { AuteToolRegistry, globalToolRegistry } from "./toolRegistry.js";

export interface AgentRunResult {
  success: boolean;
  finalText: string;
  modelUsed: string;
  planSteps: AutePlanStep[];
  toolResults: AuteToolResult[];
  timeline: AuteExecutionTraceEvent[];
  sources: NonNullable<AuteToolResult["sources"]>;
  artifacts: NonNullable<AuteToolResult["artifacts"]>;
  pendingConfirmation?: {
    toolId: string;
    toolName: string;
    args: Record<string, any>;
    confirmationToken: string;
    reason: string;
  };
  error?: string;
}

function getServerGeminiKey(): string {
  return (
    process.env.ADI_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    ""
  ).trim();
}

function selectAutoAdiModel(prompt: string, discoveryIntents: string[]): string {
  const p = (prompt || "").toLowerCase();
  if (
    discoveryIntents.includes("deep_research") ||
    /\b(prove|architect|comprehensive|derive|complex analysis|multi-step|compare thoroughly)\b/i.test(p)
  ) {
    return "adi-astra-3.5-pro";
  }
  if (
    discoveryIntents.length === 0 &&
    p.length < 90 &&
    !/\b(research|analyze|spreadsheet|plugin|mcp)\b/i.test(p)
  ) {
    return "adi-astra-1.5-lite";
  }
  return "adi-astra-2.8-flux";
}

function resolveGeminiProviderModel(requestedModel?: string, discoveryIntents: string[] = [], prompt = ""): {
  publicModel: string;
  providerModel: string;
} {
  const raw = (requestedModel || "auto").trim();
  const norm = raw.toLowerCase();
  const targetPublic =
    !norm || norm === "auto"
      ? selectAutoAdiModel(prompt, discoveryIntents)
      : norm === "plus" || norm === "adi-astra-plus" || norm === "standard"
      ? "adi-astra-2.8-flux"
      : raw;

  const spec = getAdiAstraModelByPublicId(targetPublic);
  if (spec) {
    const caps = getAdiAstraToolCapabilities(spec);
    if (caps.supportsNativeToolCalling && spec.providerModelId) {
      return {
        publicModel: spec.publicId,
        providerModel: normalizeUpstreamGeminiModel(spec.providerModelId),
      };
    }
  }

  if (norm === "lite" || norm === "flux" || norm === "pro") {
    const family = normalizeAdiAstraFamily(norm);
    const chain = getProviderModelsForFamily(family);
    if (chain[0]) {
      return {
        publicModel: `adi-${family}`,
        providerModel: normalizeUpstreamGeminiModel(chain[0]),
      };
    }
  }

  return {
    publicModel: raw.startsWith("adi-") ? raw : "adi-astra-2.8-flux",
    providerModel: normalizeUpstreamGeminiModel(raw.startsWith("gemini-") ? raw : "gemini-2.5-flash"),
  };
}

function normalizeUpstreamGeminiModel(m: string): string {
  if (!m) return "gemini-3.5-flash-lite";
  const lower = m.toLowerCase();
  if (lower.includes("gemini-3.6") || lower.includes("gemini-3.7") || lower.includes("gemini-3.8")) {
    return lower.includes("pro") ? "gemini-4-hydrogen" : "gemini-3.5-flash-lite";
  }
  return m;
}

function getAuteFallbackChain(primary: string): string[] {
  const candidates = [
    primary,
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
  ];
  return Array.from(new Set(candidates.filter(Boolean)));
}

export class AuteOrchestrator {
  private registry: AuteToolRegistry;
  private selectionEngine: ToolSelectionEngine;
  private executionEngine: ToolExecutionEngine;

  constructor(registry: AuteToolRegistry = globalToolRegistry) {
    this.registry = registry;
    this.selectionEngine = new ToolSelectionEngine(registry);
    this.executionEngine = new ToolExecutionEngine(registry);
  }

  /**
   * Executes an explicit multi-step DAG/plan with dependency resolution, parallel wave execution,
   * variable chaining ($stepId.field), checkpoints, and honest incomplete/failure reporting.
   */
  async executePlan(params: {
    steps: AutePlanStep[];
    ctx: AuteToolContext;
    maxWallClockMs?: number;
  }): Promise<{
    success: boolean;
    steps: AutePlanStep[];
    results: AuteToolResult[];
    timeline: AuteExecutionTraceEvent[];
    sources: NonNullable<AuteToolResult["sources"]>;
    artifacts: NonNullable<AuteToolResult["artifacts"]>;
    pendingConfirmation?: AgentRunResult["pendingConfirmation"];
  }> {
    const tracker = new AuteActivityTracker(params.ctx.onTimelineEvent);
    const ctxMgr = new AuteContextManager({
      maxIterations: Math.max(4, params.steps.length + 2),
      maxWallClockMs: params.maxWallClockMs ?? 120_000,
      initialVariables: params.ctx.variables,
    });

    const planSteps: AutePlanStep[] = params.steps.map((s) => ({ ...s, status: "pending" }));
    const results: AuteToolResult[] = [];
    const allSources: NonNullable<AuteToolResult["sources"]> = [];
    const allArtifacts: NonNullable<AuteToolResult["artifacts"]> = [];
    const completedSet = new Set<string>();
    const failedRequiredSet = new Set<string>();

    const planTrace = tracker.start({
      stateLabel: "Planning",
      title: "Execution plan",
      description: `Prepared ${planSteps.length} step(s)`,
      details: { steps: planSteps.map((s) => ({ id: s.id, title: s.title, toolName: s.toolName })) },
    });
    tracker.complete(planTrace.id);

    while (completedSet.size < planSteps.length) {
      const budget = ctxMgr.checkBudget(params.ctx.signal);
      if (!budget.ok) {
        break;
      }
      ctxMgr.incrementIteration();

      const runnable = planSteps.filter((step) => {
        if (step.status !== "pending") return false;
        const deps = step.dependsOn || [];
        if (deps.some((d) => failedRequiredSet.has(d))) {
          step.status = "skipped";
          step.error = "Skipped because an upstream required step failed.";
          completedSet.add(step.id);
          return false;
        }
        return deps.every((d) => completedSet.has(d));
      });

      if (runnable.length === 0) {
        break;
      }

      const settled = await Promise.all(
        runnable.map(async (step) => {
          step.status = "running";
          if (!step.toolName) {
            step.status = "completed";
            completedSet.add(step.id);
            return null;
          }

          const resolvedArgs = ctxMgr.resolveReferences(step.args || {});
          const execCtx: AuteToolContext = {
            ...params.ctx,
            variables: ctxMgr.getVariables(),
          };
          const res = await this.executionEngine.execute({
            toolNameOrId: step.toolName,
            args: resolvedArgs,
            ctx: execCtx,
            tracker,
          });
          return { step, res };
        })
      );

      for (const item of settled) {
        if (!item) continue;
        const { step, res } = item;
        results.push(res);

        if (res.sources) allSources.push(...res.sources);
        if (res.artifacts) allArtifacts.push(...res.artifacts);

        if (res.success) {
          step.status = "completed";
          step.resultSummary =
            typeof res.data === "string"
              ? res.data.slice(0, 200)
              : JSON.stringify(res.data).slice(0, 200);
          completedSet.add(step.id);
          ctxMgr.markStepCompleted(step.id, res.data);
        } else {
          step.status = "failed";
          step.error = res.error;
          completedSet.add(step.id);
          if (!step.optional) {
            failedRequiredSet.add(step.id);
          }
          if (res.requiresConfirmation && res.confirmationToken) {
            return {
              success: false,
              steps: planSteps,
              results,
              timeline: tracker.getEvents(),
              sources: allSources,
              artifacts: allArtifacts,
              pendingConfirmation: {
                toolId: res.toolId,
                toolName: res.toolName,
                args: ctxMgr.resolveReferences(step.args || {}),
                confirmationToken: res.confirmationToken,
                reason: res.error || "Confirmation required",
              },
            };
          }
        }
      }

      ctxMgr.saveCheckpoint();
    }

    const overallSuccess =
      failedRequiredSet.size === 0 &&
      planSteps.every((s) => s.status === "completed" || s.optional);

    const verifyTrace = tracker.start({
      stateLabel: overallSuccess ? "Verifying results" : "Failed",
      title: overallSuccess ? "Verified all execution steps" : "Execution incomplete",
      description: overallSuccess
        ? `${planSteps.length} step(s) completed cleanly`
        : `${failedRequiredSet.size} required step(s) failed`,
    });
    if (overallSuccess) {
      tracker.complete(verifyTrace.id);
    } else {
      tracker.fail(verifyTrace.id, "One or more required plan steps failed.");
    }

    return {
      success: overallSuccess,
      steps: planSteps,
      results,
      timeline: tracker.getEvents(),
      sources: allSources,
      artifacts: allArtifacts,
    };
  }

  /**
   * Runs a full Gemini-backed autonomous multi-step agent loop via AUTE tools,
   * preserving `thoughtSignature` across model function calls and preventing infinite loops.
   */
  async runAutonomousAgent(params: {
    objective: string;
    history?: Array<{ role: "user" | "model"; parts: any[] }>;
    ctx: AuteToolContext;
    requestedModel?: string;
    systemInstruction?: string;
    onTextDelta?: (chunk: string) => void;
    onPlan?: (steps: AutePlanStep[]) => void;
  }): Promise<AgentRunResult> {
    const tracker = new AuteActivityTracker(params.ctx.onTimelineEvent);
    const ctxMgr = new AuteContextManager({
      maxIterations: 7,
      maxWallClockMs: 110_000,
    });

    const thinkEv = tracker.start({
      stateLabel: "Thinking",
      title: "Understanding objective",
      description: params.objective.slice(0, 140),
    });

    const selection = await this.selectionEngine.selectForTask({
      prompt: params.objective,
      ctx: params.ctx,
      maxTools: 16,
    });
    tracker.complete(thinkEv.id);

    const selectEv = tracker.start({
      stateLabel: "Selecting tools",
      title: "Selected authorized tools",
      description: `${selection.selected.length} available tool(s) matched objective`,
      details: {
        selectedTools: selection.selected.map((t) => t.name),
        pipelines: selection.discovery.detectedPipelines,
      },
    });
    tracker.complete(selectEv.id);

    const modelChoice = resolveGeminiProviderModel(
      params.requestedModel,
      selection.discovery.intents,
      params.objective
    );

    const apiKey = getServerGeminiKey();
    if (!apiKey) {
      const errMsg = "Server Gemini API key is not configured for autonomous server-side orchestration.";
      tracker.fail(selectEv.id, errMsg);
      return {
        success: false,
        finalText: "",
        modelUsed: modelChoice.publicModel,
        planSteps: [],
        toolResults: [],
        timeline: tracker.getEvents(),
        sources: [],
        artifacts: [],
        error: errMsg,
      };
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const functionDeclarations = geminiToolAdapter.formatTools(selection.selected);
    const toolsConfig =
      functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined;

    const systemPrompt = [
      params.systemInstruction ||
        "You are Adi AI executing tasks via the Adi Universal Tool Engine (AUTE).",
      "NEVER simulate tool execution or fabricate URLs, dates, or results.",
      "If a tool fails or is unavailable, state clearly what failed instead of pretending completion.",
      selection.discovery.detectedPipelines.includes("research_compare_spreadsheet_drive")
        ? "Detected multi-step pipeline: verify sources -> synthesize structured rows -> create spreadsheet CSV or Google Sheet -> upload/save cleanly when authorized."
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const contents: any[] = [
      ...(params.history || []),
      { role: "user", parts: [{ text: params.objective }] },
    ];

    const planSteps: AutePlanStep[] = [];
    const allToolResults: AuteToolResult[] = [];
    const allSources: NonNullable<AuteToolResult["sources"]> = [];
    const allArtifacts: NonNullable<AuteToolResult["artifacts"]> = [];
    let finalText = "";

    while (true) {
      const budget = ctxMgr.checkBudget(params.ctx.signal);
      if (!budget.ok) {
        const stopMsg = budget.reason || "Stopped due to execution budget.";
        const failEv = tracker.start({
          stateLabel: "Failed",
          title: "Agent budget reached",
          description: stopMsg,
        });
        tracker.fail(failEv.id, stopMsg);
        return {
          success: Boolean(finalText),
          finalText: finalText || `Execution stopped: ${stopMsg}`,
          modelUsed: modelChoice.publicModel,
          planSteps,
          toolResults: allToolResults,
          timeline: tracker.getEvents(),
          sources: allSources,
          artifacts: allArtifacts,
          error: stopMsg,
        };
      }

      const iteration = ctxMgr.incrementIteration();
      const modelCandidates = getAuteFallbackChain(modelChoice.providerModel);
      let response: any = null;
      let lastModelErr: any = null;
      for (const candModel of modelCandidates) {
        if (params.ctx.signal?.aborted) break;
        try {
          response = await Promise.race([
            ai.models.generateContent({
              model: candModel,
              contents,
              config: {
                systemInstruction: systemPrompt,
                ...(toolsConfig ? { tools: toolsConfig } : {}),
              },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`AUTE model timeout (${candModel})`)), 18_000)
            ),
          ]);
          break;
        } catch (mErr: any) {
          lastModelErr = mErr;
        }
      }
      if (!response) {
        throw lastModelErr || new Error("All AUTE Gemini models failed to respond.");
      }

      const rawModelContent = geminiToolAdapter.extractRawModelContent(response);
      const calls: AuteToolCall[] = geminiToolAdapter.extractToolCalls(response);

      if (calls.length === 0) {
        finalText = response.text || "";
        if (finalText && params.onTextDelta) {
          params.onTextDelta(finalText);
        }
        break;
      }

      // Preserve raw model content (including thoughtSignature & functionCall ids)
      if (rawModelContent) {
        contents.push(rawModelContent);
      }

      // Check loop prevention
      const safeCalls: AuteToolCall[] = [];
      for (const c of calls) {
        if (ctxMgr.recordAndCheckDuplicateCall(c.toolName, c.args)) {
          return {
            success: false,
            finalText: `Aborted repeated identical tool call loop on "${c.toolName}".`,
            modelUsed: modelChoice.publicModel,
            planSteps,
            toolResults: allToolResults,
            timeline: tracker.getEvents(),
            sources: allSources,
            artifacts: allArtifacts,
            error: `Duplicate loop detected for ${c.toolName}`,
          };
        }
        safeCalls.push(c);
        planSteps.push({
          id: `step_${iteration}_${c.id}`,
          order: planSteps.length + 1,
          title: c.toolName,
          description: `Execute ${c.toolName}`,
          toolName: c.toolName,
          args: c.args,
          status: "running",
        });
      }
      params.onPlan?.([...planSteps]);

      // Execute tool calls cleanly in parallel batch
      const batchResults = await Promise.all(
        safeCalls.map((call) =>
          this.executionEngine.execute({
            toolNameOrId: call.toolName,
            args: call.args,
            ctx: params.ctx,
            callId: call.id,
            tracker,
          })
        )
      );

      const functionResponseParts: any[] = [];
      for (let i = 0; i < safeCalls.length; i++) {
        const call = safeCalls[i];
        const res = batchResults[i];
        allToolResults.push(res);
        if (res.sources) allSources.push(...res.sources);
        if (res.artifacts) allArtifacts.push(...res.artifacts);

        const stepRef = planSteps.find((s) => s.id === `step_${iteration}_${call.id}`);
        if (stepRef) {
          stepRef.status = res.success ? "completed" : "failed";
          stepRef.error = res.error;
        }

        functionResponseParts.push(geminiToolAdapter.formatToolResultMessage(call, res));

        if (res.requiresConfirmation && res.confirmationToken) {
          params.onPlan?.([...planSteps]);
          return {
            success: false,
            finalText:
              res.error ||
              `Confirmation required before executing ${call.toolName}.`,
            modelUsed: modelChoice.publicModel,
            planSteps,
            toolResults: allToolResults,
            timeline: tracker.getEvents(),
            sources: allSources,
            artifacts: allArtifacts,
            pendingConfirmation: {
              toolId: res.toolId,
              toolName: res.toolName,
              args: call.args,
              confirmationToken: res.confirmationToken,
              reason: res.error || "Confirmation required",
            },
          };
        }
      }

      params.onPlan?.([...planSteps]);
      contents.push({ role: "user", parts: functionResponseParts });
      ctxMgr.saveCheckpoint();
    }

    const doneEv = tracker.start({
      stateLabel: "Completed",
      title: "Completed",
      description: `Finished in ${ctxMgr.getIteration()} iteration(s) using ${allToolResults.length} tool execution(s)`,
    });
    tracker.complete(doneEv.id);

    return {
      success: true,
      finalText,
      modelUsed: modelChoice.publicModel,
      planSteps,
      toolResults: allToolResults,
      timeline: tracker.getEvents(),
      sources: allSources,
      artifacts: allArtifacts,
    };
  }
}

export const globalOrchestrator = new AuteOrchestrator();
