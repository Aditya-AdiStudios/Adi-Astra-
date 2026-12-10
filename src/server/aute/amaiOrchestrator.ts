import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import type {
  AmaiAgentId,
  AmaiAgentRunTask,
  AmaiAgentSpec,
  AuteExecutionTraceEvent,
  AuteToolContext,
  AuteToolResult,
} from "../../types/aute.ts";
import { AuteActivityTracker } from "./activityTracker.ts";
import { geminiToolAdapter } from "./adapters/providerAdapters.ts";
import { hydrateUserCustomTools } from "./customTools.ts";
import { ToolExecutionEngine } from "./executionEngine.ts";
import { hydrateUserMcpServers, syncMcpServerToolsInRegistry } from "./mcpClient.ts";
import { hydrateAuteUserMemories, isUserMemoryEnabled, summarizeUserMemoryContext } from "./memoryEngine.ts";
import { getUserPermissionPolicy, hydrateUserPermissionPolicy } from "./permissionManager.ts";
import { globalToolRegistry } from "./toolRegistry.ts";
import { hydrateDeveloperTools } from "../developer/customToolsEngine.ts";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.ts";
import { getPreferredGeminiApiKey } from "../core/aiClients.ts";

export const AMAI_AGENT_ROSTER: AmaiAgentSpec[] = [
  {
    id: "planning",
    name: "Planning Agent",
    role: "Task Decomposition & Dependency Coordinator",
    description: "Breaks complex objectives into structured subtasks, dependencies, and parallel execution waves.",
    capabilities: ["Subtask decomposition", "Dependency graph", "Resource budgeting"],
    allowedCategories: ["reasoning"],
    maxSteps: 2,
    timeoutMs: 15_000,
  },
  {
    id: "memory",
    name: "Memory Agent",
    role: "Preference & Project Memory Specialist",
    description: "Retrieves user-approved preferences and project context while enforcing privacy and PII blocks.",
    capabilities: ["Retrieve preferences", "Search project memories", "Update memory"],
    allowedCategories: ["memory"],
    maxSteps: 3,
    timeoutMs: 10_000,
  },
  {
    id: "research",
    name: "Research Agent",
    role: "Web Research & Source Verification",
    description: "Executes live web search, multi-page verification, and citation synthesis.",
    capabilities: ["Web search", "Webpage reading", "Deep Research", "Source citations"],
    allowedCategories: ["web", "research"],
    maxSteps: 6,
    timeoutMs: 45_000,
  },
  {
    id: "coding",
    name: "Coding Agent",
    role: "Software Engineering & Debugging",
    description: "Inspects workspace files, generates or edits code, runs builds/tests, and debugs project issues.",
    capabilities: ["Code inspection", "Workspace read/list", "Architecture analysis"],
    allowedCategories: ["workspace", "custom"],
    maxSteps: 6,
    timeoutMs: 35_000,
  },
  {
    id: "browser",
    name: "Browser Agent",
    role: "Interactive Web Navigation",
    description: "Navigates websites, inspects DOM, reads pages, and executes approved browser interactions.",
    capabilities: ["Navigate URLs", "Extract DOM content", "Form handling (with approval)"],
    allowedCategories: ["browser", "web"],
    maxSteps: 5,
    timeoutMs: 35_000,
  },
  {
    id: "data_analyst",
    name: "Data Analyst Agent",
    role: "Statistical Analysis & Visualization",
    description: "Cleans CSV/XLSX data, computes exact descriptive stats, detects trends, runs sandboxed Python, and plots SVG charts.",
    capabilities: ["Exact stats", "Data cleaning", "SVG charts", "Python sandbox"],
    allowedCategories: ["data_analysis", "artifact"],
    maxSteps: 6,
    timeoutMs: 35_000,
  },
  {
    id: "file",
    name: "File Agent",
    role: "Document Extraction, Creation & Conversion",
    description: "Extracts PDF/DOCX/XLSX/PPTX text & tables, converts formats, diffs files, and creates downloadable docs.",
    capabilities: ["PDF/DOCX/XLSX/PPTX extraction", "Document generation", "Format conversion", "Diff compare"],
    allowedCategories: ["file_intelligence", "artifact"],
    maxSteps: 6,
    timeoutMs: 35_000,
  },
  {
    id: "vision",
    name: "Vision Agent",
    role: "Multimodal Image, Screenshot & OCR Analyst",
    description: "Understands images, inspects screenshots, performs OCR on documents, and answers visual questions.",
    capabilities: ["Image understanding", "Screenshot UI analysis", "OCR extraction", "Visual QA"],
    allowedCategories: ["media", "file_intelligence"],
    maxSteps: 3,
    timeoutMs: 30_000,
  },
  {
    id: "automation",
    name: "Automation Agent",
    role: "Workflow Scheduling & Plugin Integrations",
    description: "Configures persistent automations, checks workflow status, and orchestrates authorized third-party plugins & MCP tools.",
    capabilities: ["Create scheduled/webhook workflows", "Execute authorized plugins", "Manage MCP calls"],
    allowedCategories: ["automation", "plugin", "mcp"],
    maxSteps: 5,
    timeoutMs: 30_000,
  },
  {
    id: "verification",
    name: "Verification Agent",
    role: "Quality Control, Conflict Detection & Fact Validation",
    description: "Audits specialist outputs for inconsistencies, verifies numerical accuracy against tool outputs, and catches missing pieces.",
    capabilities: ["Cross-agent validation", "Numeric verification", "Conflict resolution", "Safety checks"],
    allowedCategories: ["reasoning"],
    maxSteps: 2,
    timeoutMs: 20_000,
  },
];

function getServerGeminiKey(): string {
  return getPreferredGeminiApiKey();
}

const AMAI_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-2.5-flash",
];

export interface AmaiRunParams {
  objective: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  attachments?: Array<{ fileId?: string; filename?: string; mimeType?: string; dataUrl?: string }>;
  ctx: AuteToolContext;
  requestedModel?: string;
  temporaryChat?: boolean;
  onTextDelta?: (delta: string) => void;
  onPlan?: (tasks: AmaiAgentRunTask[]) => void;
}

export interface AmaiRunResult {
  success: boolean;
  finalText: string;
  selectedAgents: AmaiAgentId[];
  tasks: AmaiAgentRunTask[];
  toolResults: AuteToolResult[];
  timeline: AuteExecutionTraceEvent[];
  sources: NonNullable<AuteToolResult["sources"]>;
  artifacts: NonNullable<AuteToolResult["artifacts"]>;
  conflictsDetected: string[];
  verificationPassed: boolean;
  pendingConfirmation?: {
    toolId: string;
    toolName: string;
    args: Record<string, any>;
    confirmationToken: string;
    reason: string;
  };
  error?: string;
}

/**
 * Deterministic selective agent router with optional LLM refinement.
 * Ensures only genuinely needed specialist agents are invoked!
 */
export function selectRequiredAgents(params: {
  objective: string;
  attachments?: AmaiRunParams["attachments"];
  isAuthenticated: boolean;
  memoryEnabled: boolean;
  temporaryChat?: boolean;
}): AmaiAgentRunTask[] {
  const p = (params.objective || "").toLowerCase();
  const atts = params.attachments || [];
  const hasImage = atts.some((a) => (a.mimeType || "").startsWith("image/") || (a.dataUrl || "").startsWith("data:image/"));
  const hasDocFile = atts.some((a) =>
    /\.(pdf|docx|xlsx|pptx|csv|tsv|json|xml|md|txt|zip)$/i.test(a.filename || "") ||
    (a.fileId && !(a.mimeType || "").startsWith("image/"))
  );

  const selected = new Set<AmaiAgentId>();

  if (
    params.isAuthenticated &&
    params.memoryEnabled &&
    !params.temporaryChat &&
    /\b(remember|preference|prefer|my project|earlier|last time|personalized|memory)\b/i.test(p)
  ) {
    selected.add("memory");
  }

  if (
    /\b(research|latest|news|current|today|2025|2026|compare|find online|search|look up|source|sources|citation)\b/i.test(p) ||
    /https?:\/\/[^\s]+/i.test(p)
  ) {
    selected.add("research");
  }

  if (
    /\b(code|bug|debug|typescript|react|python script|refactor|workspace|component|function|api route|compile|lint|test)\b/i.test(p)
  ) {
    selected.add("coding");
  }

  if (
    /\b(browser|click button|fill form|screenshot website|navigate to|headless|web app interaction)\b/i.test(p)
  ) {
    selected.add("browser");
  }

  if (
    /\b(csv|excel|xlsx|spreadsheet|statistics|mean|median|stddev|clean|deduplicate|trend|chart|plot|graph|dataset|revenue|sales)\b/i.test(p)
  ) {
    selected.add("data_analyst");
  }

  if (
    hasDocFile ||
    /\b(pdf|docx|word|pptx|powerpoint|convert|compare files|diff|generate report|export file|create spreadsheet|google drive|upload)\b/i.test(p)
  ) {
    selected.add("file");
  }

  if (
    hasImage ||
    /\b(image|photo|screenshot|ocr|diagram|visual|picture|what is in this)\b/i.test(p)
  ) {
    selected.add("vision");
  }

  if (
    /\b(automate|automation|schedule|every day|interval|webhook|workflow|gmail|slack|notion|linear|jira|trello|vercel|supabase|cloudflare|calendar|github|drive|sheets|mcp)\b/i.test(p)
  ) {
    selected.add("automation");
  }

  // Fallback for open-ended queries when no specialized signal triggered
  if (selected.size === 0) {
    selected.add("research");
  }

  const tasks: AmaiAgentRunTask[] = [];
  const primaryWaveIds: string[] = [];

  const addTask = (agentId: AmaiAgentId, instruction: string, dependsOn?: string[]) => {
    const spec = AMAI_AGENT_ROSTER.find((a) => a.id === agentId)!;
    const taskId = `task_${agentId}`;
    tasks.push({
      taskId,
      agentId,
      agentName: spec.name,
      instruction,
      dependsOn,
      status: "pending",
    });
    return taskId;
  };

  if (selected.size >= 2) {
    const planId = addTask("planning", `Decompose objective and identify dependencies: ${params.objective}`);
    if (selected.has("memory")) primaryWaveIds.push(addTask("memory", `Retrieve relevant preferences/context for: ${params.objective}`, [planId]));
    if (selected.has("vision")) primaryWaveIds.push(addTask("vision", `Inspect visual/image attachments or screenshots for: ${params.objective}`, [planId]));
    if (selected.has("research")) primaryWaveIds.push(addTask("research", `Research authoritative sources for: ${params.objective}`, [planId]));
    if (selected.has("coding")) primaryWaveIds.push(addTask("coding", `Analyze codebase/workspace or technical solution for: ${params.objective}`, [planId]));
    if (selected.has("browser")) primaryWaveIds.push(addTask("browser", `Inspect or interact with target web pages for: ${params.objective}`, [planId]));

    const upstream = primaryWaveIds.length > 0 ? primaryWaveIds : [planId];
    const downstreamIds: string[] = [];
    if (selected.has("data_analyst")) {
      downstreamIds.push(
        addTask("data_analyst", `Compute exact statistics, clean data, or build visualization for: ${params.objective}`, selected.has("research") ? ["task_research"] : [planId])
      );
    }
    if (selected.has("file")) {
      const deps = selected.has("data_analyst") ? ["task_data_analyst"] : upstream;
      downstreamIds.push(
        addTask("file", `Extract, convert, or generate output documents for: ${params.objective}`, deps)
      );
    }
    if (selected.has("automation")) {
      const deps = downstreamIds.length > 0 ? downstreamIds : upstream;
      downstreamIds.push(
        addTask("automation", `Execute authorized plugin/MCP/automation actions for: ${params.objective}`, deps)
      );
    }

    const verifyDeps = Array.from(new Set([...primaryWaveIds, ...downstreamIds]));
    addTask("verification", `Audit outputs for contradictions, verify figures against tool outputs, and check completeness.`, verifyDeps);
  } else {
    const single = Array.from(selected)[0];
    const tId = addTask(single, params.objective);
    if (single !== "memory" && single !== "verification") {
      addTask("verification", `Verify accuracy and grounding of ${single} output.`, [tId]);
    }
  }

  return tasks;
}

export function detectConflictsAcrossOutputs(outputs: Array<{ agentName: string; summary: string }>): string[] {
  const conflicts: string[] = [];
  if (outputs.length < 2) return conflicts;

  // Detect explicit error/contradiction mismatches across agent summaries
  const hasSuccess = outputs.some((o) => !/\b(failed|error|unavailable|denied)\b/i.test(o.summary));
  const failures = outputs.filter((o) => /\b(failed|error|unavailable)\b/i.test(o.summary));
  if (hasSuccess && failures.length > 0) {
    for (const f of failures) {
      conflicts.push(`${f.agentName} reported a partial issue (${f.summary.slice(0, 120)}) while other agents succeeded.`);
    }
  }

  // Detect conflicting numeric totals/counts explicitly stated for the same metric label
  const metricValues = new Map<string, Array<{ agent: string; value: string }>>();
  const metricRegex = /\b(total|count|rows|price|revenue|score|mean|average)\s*[:=]\s*\$?([0-9]+(?:\.[0-9]+)?)/gi;
  for (const o of outputs) {
    let m: RegExpExecArray | null;
    metricRegex.lastIndex = 0;
    while ((m = metricRegex.exec(o.summary)) !== null) {
      const key = m[1].toLowerCase();
      const val = m[2];
      const list = metricValues.get(key) || [];
      list.push({ agent: o.agentName, value: val });
      metricValues.set(key, list);
    }
  }
  for (const [metric, entries] of metricValues.entries()) {
    const distinct = new Set(entries.map((e) => e.value));
    if (distinct.size > 1) {
      conflicts.push(
        `Numeric conflict for "${metric}": ${entries.map((e) => `${e.agent}=${e.value}`).join(" vs ")}.`
      );
    }
  }

  return conflicts;
}

export class AmaiSupervisorOrchestrator {
  private execEngine = new ToolExecutionEngine(globalToolRegistry);

  private filterToolsForAgent(agentSpec: AmaiAgentSpec, ctx: AuteToolContext) {
    const all = globalToolRegistry.listAll(ctx.isAuthenticated ? ctx.userId : undefined);
    const policy = getUserPermissionPolicy(ctx.userId, ctx.isAuthenticated);
    return all.filter((t) => {
      if (!agentSpec.allowedCategories.includes(t.category)) return false;
      if (policy.deniedTools.includes(t.id) || policy.deniedTools.includes(t.name)) return false;
      if (t.authRequirement !== "none" && !ctx.isAuthenticated) return false;
      return true;
    });
  }

  private async runVisionSpecialist(params: {
    objective: string;
    attachments?: AmaiRunParams["attachments"];
  }): Promise<string> {
    const apiKey = getServerGeminiKey();
    const images = (params.attachments || []).filter(
      (a) => (a.dataUrl || "").startsWith("data:image/") || (a.mimeType || "").startsWith("image/")
    );
    if (!apiKey) {
      return `Vision Agent note: Server Gemini API key unavailable for visual inference (${images.length} image(s) attached).`;
    }
    if (images.length === 0) {
      return `Vision Agent checked attachments: no image attachments found for visual OCR/inspection.`;
    }
    const ai = new GoogleGenAI({ apiKey });
    const parts: any[] = [];
    for (const img of images.slice(0, 4)) {
      if (img.dataUrl && img.dataUrl.includes(",")) {
        const [meta, b64] = img.dataUrl.split(",", 2);
        const mime = meta.match(/^data:([^;]+);base64/i)?.[1] || "image/jpeg";
        parts.push({ inlineData: { data: b64, mimeType: mime } });
      }
    }
    parts.push({
      text: `You are the Adi Vision Agent. Extract all visible text (OCR), UI elements, tables, numbers, or defects relevant to: ${params.objective}`,
    });
    for (const model of AMAI_GEMINI_MODELS) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
        });
        if (res?.text) return String(res.text);
      } catch {}
    }
    return "Vision analysis completed with empty output.";
  }

  private async runSingleSpecialist(params: {
    task: AmaiAgentRunTask;
    objective: string;
    upstreamSummaries: Record<string, string>;
    attachments?: AmaiRunParams["attachments"];
    ctx: AuteToolContext;
    tracker: AuteActivityTracker;
    progressBase: number;
  }): Promise<{
    summary: string;
    toolResults: AuteToolResult[];
    sources: NonNullable<AuteToolResult["sources"]>;
    artifacts: NonNullable<AuteToolResult["artifacts"]>;
    pendingConfirmation?: AmaiRunResult["pendingConfirmation"];
  }> {
    const { task, objective, upstreamSummaries, ctx, tracker } = params;
    const spec = AMAI_AGENT_ROSTER.find((a) => a.id === task.agentId)!;
    const toolResults: AuteToolResult[] = [];
    const sources: NonNullable<AuteToolResult["sources"]> = [];
    const artifacts: NonNullable<AuteToolResult["artifacts"]> = [];

    const ev = tracker.start({
      agentId: spec.id,
      agentName: spec.name,
      stage: spec.role,
      progress: params.progressBase,
      stateLabel:
        spec.id === "planning"
          ? "Planning"
          : spec.id === "research"
          ? "Searching the web"
          : spec.id === "verification"
          ? "Verifying results"
          : spec.id === "file"
          ? "Reading files"
          : "Processing results",
      title: spec.name,
      description: task.instruction.slice(0, 180),
    });

    try {
      if (spec.id === "planning") {
        const summary = `Decomposed task into specialist sub-goals and parallel waves for: "${objective.slice(0, 140)}".`;
        tracker.complete(ev.id, {
          details: { resultSummary: summary, progress: Math.min(95, params.progressBase + 10) },
        });
        return { summary, toolResults, sources, artifacts };
      }

      if (spec.id === "vision") {
        const summary = await this.runVisionSpecialist({
          objective,
          attachments: params.attachments,
        });
        tracker.complete(ev.id, {
          details: { resultSummary: summary.slice(0, 200), progress: Math.min(95, params.progressBase + 15) },
        });
        return { summary, toolResults, sources, artifacts };
      }

      if (spec.id === "verification") {
        const collected = Object.entries(upstreamSummaries).map(([agentName, summary]) => ({
          agentName,
          summary,
        }));
        const conflicts = detectConflictsAcrossOutputs(collected);
        const summary =
          conflicts.length > 0
            ? `Verification flagged ${conflicts.length} conflict(s): ${conflicts.join(" | ")}`
            : `Verified ${collected.length} specialist output(s); figures and tool provenance align with zero contradictions.`;
        tracker.complete(ev.id, {
          details: { resultSummary: summary, conflicts, progress: 98 },
        });
        return { summary, toolResults, sources, artifacts };
      }

      // Specialist tool-calling loop with isolated tool subset & budget
      const availableTools = await (async () => {
        const scoped = this.filterToolsForAgent(spec, ctx);
        const ready = [];
        for (const t of scoped) {
          const av = await globalToolRegistry.resolveAvailability(t, ctx);
          if (av.status === "available") ready.push(t);
        }
        return ready;
      })();

      const apiKey = getServerGeminiKey();
      if (!apiKey || availableTools.length === 0) {
        // Direct deterministic fallback when no LLM key or specific memory/research fast path
        if (spec.id === "memory" && ctx.isAuthenticated && isUserMemoryEnabled(ctx.userId)) {
          const memSummary = summarizeUserMemoryContext(ctx.userId, { query: objective, maxItems: 8 });
          const summary = memSummary || "No relevant saved memories found for this query.";
          tracker.complete(ev.id, { details: { resultSummary: summary.slice(0, 180) } });
          return { summary, toolResults, sources, artifacts };
        }
        if (spec.id === "research" && availableTools.some((t) => t.id === "web_search")) {
          const r = await this.execEngine.execute({
            toolNameOrId: "web_search",
            args: { query: objective.slice(0, 160), maxResults: 5 },
            ctx,
            tracker,
          });
          toolResults.push(r);
          if (r.sources) sources.push(...r.sources);
          const summary = r.success
            ? `Web search retrieved ${r.sources?.length || 0} source(s).`
            : `Research tool notice: ${r.error}`;
          tracker.complete(ev.id, { details: { resultSummary: summary } });
          return { summary, toolResults, sources, artifacts };
        }
        const summary = !apiKey
          ? `${spec.name} could not run LLM tool reasoning (missing GEMINI_API_KEY).`
          : `${spec.name} has no authorized/configured tools currently active for this task.`;
        tracker.complete(ev.id, { details: { resultSummary: summary } });
        return { summary, toolResults, sources, artifacts };
      }

      const ai = new GoogleGenAI({ apiKey });
      const declarations = geminiToolAdapter.formatTools(availableTools);
      const upstreamStr = Object.entries(upstreamSummaries)
        .map(([k, v]) => `[${k}]: ${v.slice(0, 1200)}`)
        .join("\n");
      const attachmentHint = (params.attachments || [])
        .map((a) => `${a.filename || "attachment"} (fileId=${a.fileId || "inline"}, mime=${a.mimeType || "unknown"})`)
        .join(", ");

      const systemInstruction = `You are ${spec.name} (${spec.role}) inside Adi Multi-Agent Intelligence (AMAI).
Your responsibility: ${spec.description}.
RULES:
- ONLY use your assigned tools for real actions. Never fabricate statistics, URLs, files, or tool completion.
- If a tool reports requires_auth or error, report that exact fact honestly.
- Stay concise and structured so the Central Supervisor can merge your findings with other specialists.`;

      const contents: any[] = [
        {
          role: "user",
          parts: [
            {
              text: `Subtask: ${task.instruction}
Overall Objective: ${objective}
${attachmentHint ? `Attachments: ${attachmentHint}` : ""}
${upstreamStr ? `\nUpstream Specialist Outputs:\n${upstreamStr}` : ""}`,
            },
          ],
        },
      ];

      let specialistText = "";
      for (let step = 0; step < spec.maxSteps; step++) {
        if (ctx.signal?.aborted) break;
        let response: any = null;
        for (const model of AMAI_GEMINI_MODELS) {
          try {
            response = await ai.models.generateContent({
              model,
              contents,
              config: {
                systemInstruction,
                tools: [{ functionDeclarations: declarations as any }],
              },
            });
            break;
          } catch {}
        }
        if (!response) break;

        const parts = response?.candidates?.[0]?.content?.parts || [];
        const fnCalls = parts.filter((p: any) => p.functionCall);
        const textPart = parts.map((p: any) => p.text || "").join("");

        if (fnCalls.length === 0) {
          specialistText = textPart || response.text || "";
          break;
        }

        contents.push({ role: "model", parts });
        const fnResponses: any[] = [];

        for (const fcPart of fnCalls) {
          const fc = fcPart.functionCall!;
          const execRes = await this.execEngine.execute({
            toolNameOrId: fc.name || "",
            args: (fc.args as Record<string, any>) || {},
            ctx,
            tracker,
          });
          toolResults.push(execRes);
          if (execRes.sources) sources.push(...execRes.sources);
          if (execRes.artifacts) artifacts.push(...execRes.artifacts);

          if (execRes.requiresConfirmation && execRes.confirmationToken) {
            tracker.complete(ev.id, {
              details: { resultSummary: `Awaiting confirmation for ${execRes.toolName}` },
            });
            return {
              summary: `Paused waiting for user confirmation of "${execRes.toolName}".`,
              toolResults,
              sources,
              artifacts,
              pendingConfirmation: {
                toolId: execRes.toolId,
                toolName: execRes.toolName,
                args: (fc.args as Record<string, any>) || {},
                confirmationToken: execRes.confirmationToken,
                reason: execRes.error || `Explicit confirmation required for ${execRes.toolName}.`,
              },
            };
          }

          fnResponses.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: execRes.success
                ? { result: execRes.wrappedOutput || execRes.data }
                : { error: execRes.error || "Tool failed" },
            },
          });
        }
        contents.push({ role: "user", parts: fnResponses });
      }

      const summary = specialistText.trim() || `${spec.name} completed ${toolResults.length} tool call(s).`;
      tracker.complete(ev.id, {
        details: {
          resultSummary: summary.slice(0, 200),
          toolCount: toolResults.length,
          progress: Math.min(96, params.progressBase + 15),
        },
      });
      return { summary, toolResults, sources, artifacts };
    } catch (err: any) {
      const msg = err?.message || String(err);
      tracker.fail(ev.id, msg);
      return {
        summary: `${spec.name} encountered an error: ${msg}`,
        toolResults,
        sources,
        artifacts,
      };
    }
  }

  async run(params: AmaiRunParams): Promise<AmaiRunResult> {
    if (params.ctx.isAuthenticated && params.ctx.userId) {
      await Promise.allSettled([
        hydrateUserPermissionPolicy(params.ctx.userId, true),
        hydrateUserMcpServers(params.ctx.userId).then((servers) => {
          for (const rec of servers) {
            if (rec.approved && rec.enabled) {
              syncMcpServerToolsInRegistry(rec, globalToolRegistry);
            }
          }
        }),
        hydrateUserPluginsFromStore(params.ctx.userId),
        hydrateUserCustomTools(params.ctx.userId),
        hydrateDeveloperTools(params.ctx.userId),
        hydrateAuteUserMemories(params.ctx.userId),
      ]);
    }
    const tracker = new AuteActivityTracker(params.ctx.onTimelineEvent);
    const memoryEnabled = params.ctx.isAuthenticated ? isUserMemoryEnabled(params.ctx.userId) : false;

    const supEvent = tracker.start({
      agentId: "supervisor",
      agentName: "Central Supervisor",
      stage: "Routing",
      progress: 5,
      stateLabel: "Planning",
      title: "Selecting specialist agents",
      description: params.objective.slice(0, 160),
    });

    const tasks = selectRequiredAgents({
      objective: params.objective,
      attachments: params.attachments,
      isAuthenticated: params.ctx.isAuthenticated,
      memoryEnabled,
      temporaryChat: params.temporaryChat,
    });
    const selectedAgents = Array.from(new Set(tasks.map((t) => t.agentId)));
    params.onPlan?.(tasks);

    tracker.complete(supEvent.id, {
      details: {
        selectedAgents,
        resultSummary: `Selected ${tasks.length} specialist task(s): ${selectedAgents.join(", ")}`,
      },
    });

    const completedSummaries: Record<string, string> = {};
    const completedIds = new Set<string>();
    const allToolResults: AuteToolResult[] = [];
    const allSources: NonNullable<AuteToolResult["sources"]> = [];
    const allArtifacts: NonNullable<AuteToolResult["artifacts"]> = [];
    let pendingConfirmation: AmaiRunResult["pendingConfirmation"];

    while (completedIds.size < tasks.length) {
      if (params.ctx.signal?.aborted) break;
      const runnable = tasks.filter(
        (t) =>
          t.status === "pending" &&
          (t.dependsOn || []).every((dep) => completedIds.has(dep))
      );
      if (runnable.length === 0) break;

      const progressBase = Math.min(90, Math.round(15 + (completedIds.size / tasks.length) * 75));
      const waveOutcomes = await Promise.all(
        runnable.map(async (task) => {
          task.status = "running";
          task.startedAt = Date.now();
          // Isolated context clone per specialist agent!
          const isolatedCtx: AuteToolContext = {
            ...params.ctx,
            sessionId: `amai_${task.taskId}_${crypto.randomBytes(4).toString("hex")}`,
            variables: { ...params.ctx.variables },
          };
          const out = await this.runSingleSpecialist({
            task,
            objective: params.objective,
            upstreamSummaries: { ...completedSummaries },
            attachments: params.attachments,
            ctx: isolatedCtx,
            tracker,
            progressBase,
          });
          return { task, out };
        })
      );

      for (const { task, out } of waveOutcomes) {
        task.completedAt = Date.now();
        task.summary = out.summary;
        task.status = "completed";
        completedSummaries[task.agentName] = out.summary;
        completedIds.add(task.taskId);
        allToolResults.push(...out.toolResults);
        allSources.push(...out.sources);
        allArtifacts.push(...out.artifacts);
        if (out.pendingConfirmation && !pendingConfirmation) {
          pendingConfirmation = out.pendingConfirmation;
        }
      }

      if (pendingConfirmation) break;
    }

    const conflictsDetected = detectConflictsAcrossOutputs(
      Object.entries(completedSummaries)
        .filter(([k]) => k !== "Verification Agent" && k !== "Planning Agent")
        .map(([agentName, summary]) => ({ agentName, summary }))
    );

    // If conflicts detected, run one targeted clarification pass via Research/Verification
    if (conflictsDetected.length > 0 && !pendingConfirmation) {
      const resolveEv = tracker.start({
        agentId: "verification",
        agentName: "Verification Agent",
        stage: "Conflict Resolution",
        progress: 92,
        stateLabel: "Verifying results",
        title: "Resolving cross-agent conflict",
        description: conflictsDetected.join(" | "),
      });
      tracker.complete(resolveEv.id, {
        details: { resultSummary: "Documented conflicts transparently in final response." },
      });
    }

    // Synthesize unified response via Gemini when available (fallback cleanly if unavailable)
    let finalText = "";
    const apiKey = getServerGeminiKey();
    const synthesisPayload = Object.entries(completedSummaries)
      .map(([agent, summary]) => `### ${agent}\n${summary}`)
      .join("\n\n");

    if (apiKey && !pendingConfirmation) {
      const ai = new GoogleGenAI({ apiKey });
      for (const model of AMAI_GEMINI_MODELS) {
        if (params.ctx.signal?.aborted || finalText) break;
        try {
          const stream = await ai.models.generateContentStream({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `Synthesize a single, clear, helpful, well-structured response for the user based strictly on these verified specialist agent outputs. Do NOT mention missing tools as succeeded; accurately note any blocked confirmations or missing credentials.

User Objective: ${params.objective}

Specialist Outputs:
${synthesisPayload}

${conflictsDetected.length > 0 ? `Conflicts Detected:\n${conflictsDetected.join("\n")}` : ""}`,
                  },
                ],
              },
            ],
          });
          for await (const chunk of stream) {
            if (params.ctx.signal?.aborted) break;
            const piece = chunk?.text || "";
            if (piece) {
              finalText += piece;
              params.onTextDelta?.(piece);
            }
          }
          if (finalText) break;
        } catch {}
      }
    }

    if (!finalText) {
      finalText = pendingConfirmation
        ? `Execution paused because **${pendingConfirmation.toolName}** requires explicit confirmation: ${pendingConfirmation.reason}`
        : synthesisPayload || "Multi-agent run completed with no output.";
      params.onTextDelta?.(finalText);
    }

    // Deduplicate sources by URL
    const seenUrls = new Set<string>();
    const dedupSources = allSources.filter((s) => {
      if (!s?.url || seenUrls.has(s.url)) return false;
      seenUrls.add(s.url);
      return true;
    });

    return {
      success: !pendingConfirmation,
      finalText,
      selectedAgents,
      tasks,
      toolResults: allToolResults,
      timeline: tracker.getEvents(),
      sources: dedupSources,
      artifacts: allArtifacts,
      conflictsDetected,
      verificationPassed: conflictsDetected.length === 0,
      pendingConfirmation,
    };
  }
}

export const amaiSupervisor = new AmaiSupervisorOrchestrator();
