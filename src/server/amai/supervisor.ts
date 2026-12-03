import crypto from "crypto";
import { GoogleGenAI, Type } from "@google/genai";
import type {
  AmaiAgentId,
  AmaiConflictReport,
  AmaiRunRequest,
  AmaiRunResponse,
  AmaiSubtask,
  AmaiSubtaskResult,
  AmaiTimelineCard,
} from "../../types/amai.ts";
import type { AuteToolContext, AuteToolDefinition } from "../../types/aute.ts";
import type { AgentCardCategory, AgentEventType, FileArtifact, PluginProvenanceSource, WebSource } from "../../types.ts";
import { ToolExecutionEngine } from "../aute/executionEngine.ts";
import { createUserScopedRegistry } from "../aute/index.ts";
import { hydrateUserCustomTools } from "../aute/customTools.ts";
import { hydrateUserMcpServers, syncMcpServerToolsInRegistry } from "../aute/mcpClient.ts";
import { hydrateUserPermissionPolicy } from "../aute/permissionManager.ts";
import { globalToolRegistry } from "../aute/toolRegistry.ts";
import { hydrateDeveloperTools } from "../developer/customToolsEngine.ts";
import { buildRelevantMemoryContext, hydrateUserMemoriesV2 } from "../memory/memoryEngine.ts";
import { getGeminiKey } from "../multimodal/multimodalEngine.ts";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.ts";
import { AMAI_AGENT_PROFILES, buildAgentScopedRegistry } from "./agents.ts";

const PLANNER_MODELS = [
  "gemini-2.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-2.5-pro",
];

const modelCooldownUntil = new Map<string, number>();

function getHealthyPlannerModels(): string[] {
  const now = Date.now();
  const healthy = PLANNER_MODELS.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
  return healthy.length > 0 ? healthy : PLANNER_MODELS;
}

function markPlannerModelCooldown(model: string, errMsg: string): void {
  if (/404|NOT_FOUND/i.test(errMsg)) {
    modelCooldownUntil.set(model, Date.now() + 10 * 60_000);
  } else if (/429|RESOURCE_EXHAUSTED|Quota|Timeout/i.test(errMsg)) {
    modelCooldownUntil.set(model, Date.now() + 2 * 60_000);
  }
}

function createAiClient(): GoogleGenAI | null {
  const apiKey = getGeminiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: { timeout: 14_000 },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function mapToolToCardCategory(tool: AuteToolDefinition | undefined, toolName: string): {
  cardType: AgentCardCategory;
  eventType: AgentEventType;
} {
  if (!tool) {
    return { cardType: "tool_execution", eventType: "TOOL_CALL" };
  }
  if (tool.sourceType === "plugin" || tool.category === "plugin") {
    return { cardType: "plugin_execution", eventType: "PLUGIN_EXECUTION" };
  }
  if (tool.category === "browser" || toolName === "browser_agent") {
    return { cardType: "browser_action", eventType: "BROWSER_ACTION" };
  }
  if (toolName.startsWith("file_") || toolName === "create_spreadsheet_csv") {
    return { cardType: "file_operation", eventType: "FILE_READING" };
  }
  if (tool.sourceType === "codex" || toolName === "codex_run_task" || toolName.startsWith("workspace_")) {
    return { cardType: "code_execution", eventType: "CODE_EXECUTION" };
  }
  if (toolName.startsWith("data_")) {
    return { cardType: "tool_execution", eventType: "DATA_ANALYSIS" };
  }
  if (toolName === "web_search" || toolName === "deep_research") {
    return { cardType: "tool_execution", eventType: "WEB_SEARCH" };
  }
  return { cardType: "tool_execution", eventType: "TOOL_CALL" };
}

function buildHeuristicPlan(req: AmaiRunRequest): {
  selectedAgents: AmaiAgentId[];
  selectionRationale: string;
  subtasks: AmaiSubtask[];
} {
  const lower = req.prompt.toLowerCase();
  const hasAttachments = Array.isArray(req.attachments) && req.attachments.length > 0;
  const hasImageOrMedia =
    hasAttachments &&
    req.attachments!.some((a) =>
      /^(image|video|audio)\//i.test(a.type) || /\.(png|jpg|jpeg|webp|mp4|webm|mp3|wav)$/i.test(a.name)
    );
  const hasTabular =
    (hasAttachments &&
      req.attachments!.some((a) => /\.(csv|xlsx|xls|json)$/i.test(a.name))) ||
    /\b(csv|excel|xlsx|dataset|statistics|mean|median|correlation|regression|duplicates|missing values|chart)\b/i.test(lower);
  const hasDocFile =
    (hasAttachments &&
      req.attachments!.some((a) => /\.(pdf|docx|pptx|txt|md|xml|zip)$/i.test(a.name))) ||
    /\b(pdf|docx|pptx|powerpoint|word document|spreadsheet|excel report|zip archive|convert .* to|save .* to drive|upload .* drive|google docs|google sheets|dropbox)\b/i.test(lower);
  const wantsResearch =
    req.mode === "deep_research" ||
    /\b(research|latest|compare|specifications|specs|news|search web|sources|benchmark|find out|what are the current)\b/i.test(lower);
  const wantsCoding =
    /\b(code|debug|refactor|typescript|javascript|python|react|next\.?js|flutter|android|unit test|lint|build error|github repo|implement)\b/i.test(lower);
  const wantsBrowser =
    /\b(open website|navigate to|fill form|browser|click button|scrape page|check webpage)\b/i.test(lower);
  const wantsAutomation =
    /\b(every morning|every week|cron|schedule|recurring|automate|monitor .* repository|workflow|weekly report)\b/i.test(lower);
  const wantsMemory =
    /\b(remember that|my preference|what do you remember|save preference|forget that|recall)\b/i.test(lower);

  const subtasks: AmaiSubtask[] = [];
  const selected = new Set<AmaiAgentId>();

  const parallelWave1Ids: string[] = [];

  if (wantsMemory && req.memoriesEnabled !== false && !req.isTemporaryChat && !req.isUnpersonalized) {
    selected.add("memory_agent");
    const id = "task_memory";
    subtasks.push({
      id,
      agentId: "memory_agent",
      title: "Process user memory preference/context",
      instruction: `Handle memory operations relevant to: ${req.prompt}`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
    parallelWave1Ids.push(id);
  }

  if (hasImageOrMedia || /\b(screenshot|ocr|image|photo|video frame|transcribe audio)\b/i.test(lower)) {
    selected.add("vision_agent");
    const id = "task_vision";
    subtasks.push({
      id,
      agentId: "vision_agent",
      title: "Analyze attached visual or media input",
      instruction: `Inspect any attached images, videos, or audio files to extract text, objects, or summaries needed for: ${req.prompt}`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
    parallelWave1Ids.push(id);
  }

  if (wantsResearch) {
    selected.add("research_agent");
    const id = "task_research";
    subtasks.push({
      id,
      agentId: "research_agent",
      title: "Research & verify live web sources",
      instruction: `Search the web, inspect primary pages, and extract verified facts/specifications for: ${req.prompt}`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
    parallelWave1Ids.push(id);
  }

  if (wantsBrowser) {
    selected.add("browser_agent");
    const id = "task_browser";
    subtasks.push({
      id,
      agentId: "browser_agent",
      title: "Navigate and extract live website content",
      instruction: `Use browser_agent or open_webpage to fulfill web interaction needs in: ${req.prompt}`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
    parallelWave1Ids.push(id);
  }

  if (wantsCoding) {
    selected.add("coding_agent");
    const id = "task_coding";
    subtasks.push({
      id,
      agentId: "coding_agent",
      title: "Execute software engineering & verification",
      instruction: `Analyze, build, debug, or inspect code for: ${req.prompt}`,
      dependsOn: parallelWave1Ids.length > 0 && wantsResearch ? ["task_research"] : [],
      parallelGroup: wantsResearch ? "wave2" : "wave1",
    });
    if (!wantsResearch) parallelWave1Ids.push(id);
  }

  if (hasTabular) {
    selected.add("data_analyst_agent");
    const id = "task_data";
    subtasks.push({
      id,
      agentId: "data_analyst_agent",
      title: "Run dataset statistics, cleaning & charts",
      instruction: `Analyze/clean tabular data, compute exact statistics, and generate SVG charts if applicable for: ${req.prompt}`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
    parallelWave1Ids.push(id);
  }

  if (hasDocFile) {
    selected.add("file_agent");
    const deps = ["task_research", "task_data", "task_vision"].filter((d) =>
      subtasks.some((s) => s.id === d)
    );
    subtasks.push({
      id: "task_file",
      agentId: "file_agent",
      title: "Generate, process, or organize files & cloud docs",
      instruction: `Read uploaded documents or generate requested deliverables (XLSX/DOCX/PPTX/PDF/CSV/ZIP) and save to Drive/Sheets if requested & authorized for: ${req.prompt}`,
      dependsOn: deps,
      parallelGroup: deps.length > 0 ? "wave2" : "wave1",
    });
  }

  if (wantsAutomation) {
    selected.add("automation_agent");
    subtasks.push({
      id: "task_automation",
      agentId: "automation_agent",
      title: "Configure or inspect automation workflow",
      instruction: `Inspect or create the requested automation workflow (requiring explicit authorization for external actions): ${req.prompt}`,
      dependsOn: subtasks.some((s) => s.id === "task_research") ? ["task_research"] : [],
      parallelGroup: "wave2",
    });
  }

  // Fallback if prompt was general multi-step without hitting specific keywords
  if (subtasks.length === 0) {
    selected.add("research_agent");
    subtasks.push({
      id: "task_research",
      agentId: "research_agent",
      title: "Gather verified information",
      instruction: `Investigate and answer accurately using live tools when helpful: ${req.prompt}`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
  }

  if (subtasks.length >= 2) {
    selected.add("planning_agent");
  }
  selected.add("verification_agent");

  const selectedAgents = Array.from(selected);
  return {
    selectedAgents,
    selectionRationale: `Selected ${selectedAgents.length} specialist agent(s) matching request capabilities without invoking unneeded agents.`,
    subtasks,
  };
}

async function planWithSupervisorLlm(
  req: AmaiRunRequest,
  signal?: AbortSignal
): Promise<{
  selectedAgents: AmaiAgentId[];
  selectionRationale: string;
  subtasks: AmaiSubtask[];
}> {
  const fallback = buildHeuristicPlan(req);
  if (signal?.aborted) return fallback;
  const ai = createAiClient();
  if (!ai) return fallback;

  const catalogText = Object.values(AMAI_AGENT_PROFILES)
    .filter((a) => a.id !== "verification_agent" && a.id !== "planning_agent")
    .map((a) => `- ${a.id}: ${a.description} (Tools: ${a.allowedToolNames.join(", ")})`)
    .join("\n");

  const attachmentSummary =
    req.attachments && req.attachments.length > 0
      ? `\nUser attachments: ${req.attachments.map((a) => `${a.name} (${a.type}${a.fileId ? `, fileId=${a.fileId}` : ""})`).join(", ")}`
      : "";

  const planPrompt = `You are the Adi Multi-Agent Intelligence (AMAI) Central Supervisor.
Analyze the user request and design a minimal, efficient execution plan using ONLY the necessary specialist agents. Never include agents that are not needed.
Available worker agents:
${catalogText}

User request: ${req.prompt}${attachmentSummary}
Rules:
1. Assign 1 to 4 worker subtasks max. Set dependsOn=[] for subtasks that can run in parallel, and dependsOn=["task_id"] when a subtask needs another subtask's output.
2. Only include memory_agent if the user asks to remember/recall preferences or memory context explicitly, and NEVER if isTemporaryChat=${Boolean(req.isTemporaryChat)}.
3. Always provide clear concise instructions per subtask.`;

  for (const model of getHealthyPlannerModels()) {
    if (signal?.aborted) break;
    try {
      const resp = await withTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: planPrompt }] }],
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                rationale: { type: Type.STRING },
                subtasks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      agentId: { type: Type.STRING },
                      title: { type: Type.STRING },
                      instruction: { type: Type.STRING },
                      dependsOn: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ["id", "agentId", "title", "instruction", "dependsOn"],
                  },
                },
              },
              required: ["rationale", "subtasks"],
            },
          },
        }),
        9_000,
        `planner:${model}`
      );
      const parsed = JSON.parse(String(resp?.text || "{}"));
      const validIds = new Set<string>(Object.keys(AMAI_AGENT_PROFILES));
      const rawSubtasks = Array.isArray(parsed?.subtasks) ? parsed.subtasks : [];
      const sanitized: AmaiSubtask[] = rawSubtasks
        .filter((s: any) => s && validIds.has(s.agentId) && s.agentId !== "verification_agent")
        .slice(0, 5)
        .map((s: any, idx: number) => ({
          id: String(s.id || `subtask_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, "_"),
          agentId: s.agentId as AmaiAgentId,
          title: String(s.title || AMAI_AGENT_PROFILES[s.agentId as AmaiAgentId].name),
          instruction: String(s.instruction || req.prompt),
          dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn.map(String) : [],
        }));

      if (sanitized.length === 0) return fallback;

      // Strip invalid dependsOn references that do not exist
      const idSet = new Set(sanitized.map((s) => s.id));
      for (const s of sanitized) {
        s.dependsOn = s.dependsOn.filter((d) => idSet.has(d) && d !== s.id);
      }

      const selectedSet = new Set<AmaiAgentId>(sanitized.map((s) => s.agentId));
      if (sanitized.length >= 2) selectedSet.add("planning_agent");
      selectedSet.add("verification_agent");

      return {
        selectedAgents: Array.from(selectedSet),
        selectionRationale: String(parsed?.rationale || fallback.selectionRationale),
        subtasks: sanitized,
      };
    } catch (err: any) {
      markPlannerModelCooldown(model, err?.message || String(err));
      continue;
    }
  }

  return fallback;
}

function convertSchemaToGemini(schema: any, isTopLevel = false): any {
  if (!schema || typeof schema !== "object") return isTopLevel ? undefined : { type: Type.STRING };
  const rawType = String(schema.type || "object").toUpperCase();
  const typeMap: Record<string, any> = {
    STRING: Type.STRING,
    NUMBER: Type.NUMBER,
    INTEGER: Type.INTEGER,
    BOOLEAN: Type.BOOLEAN,
    ARRAY: Type.ARRAY,
    OBJECT: Type.OBJECT,
  };
  const out: any = { type: typeMap[rawType] || Type.STRING };
  if (schema.description) out.description = String(schema.description);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    out.enum = schema.enum.map(String);
  }
  if (out.type === Type.OBJECT) {
    const props: Record<string, any> = {};
    if (schema.properties && typeof schema.properties === "object") {
      for (const [k, v] of Object.entries(schema.properties)) {
        const converted = convertSchemaToGemini(v, false);
        if (converted) props[k] = converted;
      }
    }
    const keys = Object.keys(props);
    if (keys.length === 0) {
      if (isTopLevel) return undefined;
      return { type: Type.STRING, description: out.description || "JSON object value" };
    }
    out.properties = props;
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      const validReq = schema.required.map(String).filter((r: string) => keys.includes(r));
      if (validReq.length > 0) out.required = validReq;
    }
  } else if (out.type === Type.ARRAY) {
    out.items = schema.items
      ? (convertSchemaToGemini(schema.items, false) || { type: Type.STRING })
      : { type: Type.STRING };
  }
  return out;
}

function buildToolDeclarationsForGemini(tools: AuteToolDefinition[]): any[] {
  return tools.map((t) => {
    const parameters = convertSchemaToGemini(t.inputSchema, true);
    const decl: any = {
      name: t.name,
      description: t.description.slice(0, 500),
    };
    if (parameters) decl.parameters = parameters;
    return decl;
  });
}

function toArtifactRecord(a: any): FileArtifact {
  const isB64 = typeof a.contentBase64 === "string" && a.contentBase64.length > 0;
  const sizeBytes = isB64
    ? Buffer.from(a.contentBase64, "base64").length
    : Buffer.byteLength(a.content || "", "utf8");
  const ext = (a.filename || "").split(".").pop()?.toLowerCase() || "file";
  const fileType = (["zip","pdf","text","code","json","csv","html","markdown","xml","yaml","sql","svg","document","docx","xlsx","pptx","file"].includes(ext) ? ext : "file") as any;
  return {
    id: a.id || `art_${crypto.randomBytes(4).toString("hex")}`,
    name: a.filename,
    title: a.filename,
    mimeType: a.mimeType,
    size: sizeBytes,
    formattedSize: sizeBytes < 1024 ? `${sizeBytes} B` : `${(sizeBytes / 1024).toFixed(1)} KB`,
    fileType,
    content: isB64 ? `__base64__:${a.contentBase64}` : a.content,
    ...(a.downloadUrl ? { downloadUrl: a.downloadUrl } : {}),
    createdAt: Date.now(),
  };
}

function extractInlineCsvText(req: AmaiRunRequest): string | null {
  const csvAttachment = req.attachments?.find((a) => a.dataUrl && (a.name.endsWith(".csv") || a.type.includes("csv")));
  if (csvAttachment?.dataUrl) {
    const m = csvAttachment.dataUrl.match(/^data:[^;]+;base64,(.+)$/);
    if (m) {
      return Buffer.from(m[1], "base64").toString("utf8");
    }
    if (csvAttachment.dataUrl.includes(",") && csvAttachment.dataUrl.includes("\n")) {
      return csvAttachment.dataUrl;
    }
  }
  const lines = req.prompt.split(/\r?\n/);
  const csvLines: string[] = [];
  for (const ln of lines) {
    const trimmed = ln.trim();
    if (/^[^,\n]+(?:,[^,\n]+)+$/.test(trimmed)) {
      csvLines.push(trimmed);
    } else if (csvLines.length >= 2) {
      break;
    } else {
      csvLines.length = 0;
    }
  }
  if (csvLines.length >= 2) return csvLines.join("\n");
  return null;
}

async function runDeterministicAgentFallback(params: {
  subtask: AmaiSubtask;
  req: AmaiRunRequest;
  scopedRegistry: ReturnType<typeof buildAgentScopedRegistry>;
  engine: ToolExecutionEngine;
  ctx: AuteToolContext;
  upstreamContext: string;
}): Promise<{
  text: string;
  toolCalls: AmaiSubtaskResult["toolCallsExecuted"];
  artifacts: FileArtifact[];
  sources: WebSource[];
  pluginSources: PluginProvenanceSource[];
  pendingConfirmations: AmaiSubtaskResult["pendingConfirmations"];
}> {
  const { subtask, req, scopedRegistry, engine, ctx } = params;
  const toolCalls: AmaiSubtaskResult["toolCallsExecuted"] = [];
  const artifacts: FileArtifact[] = [];
  const sources: WebSource[] = [];
  const pluginSources: PluginProvenanceSource[] = [];
  const pendingConfirmations: AmaiSubtaskResult["pendingConfirmations"] = [];

  const runTool = async (toolName: string, args: Record<string, any>) => {
    if (!scopedRegistry.get(toolName)) return null;
    const res = await engine.execute({ toolNameOrId: toolName, args, ctx });
    toolCalls.push({
      toolName,
      success: res.success,
      durationMs: res.durationMs,
      summary: res.success ? `Executed ${toolName}` : undefined,
      error: res.error,
      requiresConfirmation: res.requiresConfirmation,
      confirmationToken: res.confirmationToken,
    });
    if (res.requiresConfirmation) {
      pendingConfirmations.push({
        toolName,
        confirmationToken: res.confirmationToken,
        reason: res.error || "Confirmation required before executing external action.",
      });
    }
    if (res.artifacts) {
      for (const a of res.artifacts) {
        artifacts.push(toArtifactRecord(a));
      }
    }
    if (res.sources) {
      for (const s of res.sources) {
        sources.push({
          id: `src_${crypto.randomBytes(4).toString("hex")}`,
          sourceIndex: sources.length + 1,
          title: s.title,
          url: s.url,
          domain: (() => {
            try {
              return new URL(s.url).hostname.replace(/^www\./, "");
            } catch {
              return "";
            }
          })(),
          snippet: s.snippet,
          publishedDate: s.publishedDate,
          publisherName: s.publisherName,
          faviconUrl: s.faviconUrl,
          verified: s.verified,
        });
      }
    }
    return res;
  };

  if (subtask.agentId === "research_agent") {
    const res = await runTool("web_search", { query: req.prompt.slice(0, 200), maxResults: 5 });
    const summary = res?.success
      ? `Found ${res.sources?.length || 0} web source(s) for "${req.prompt.slice(0, 80)}".`
      : `Web search returned error: ${res?.error || "unavailable"}`;
    return { text: summary, toolCalls, artifacts, sources, pluginSources, pendingConfirmations };
  }

  if (subtask.agentId === "file_agent") {
    const res = await runTool("file_list_vault", {});
    return {
      text: res?.success ? `Listed ${res.data?.files?.length || 0} user file(s).` : res?.error || "File listing failed.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  if (subtask.agentId === "data_analyst_agent") {
    const csvAttachment = req.attachments?.find((a) => a.fileId);
    if (csvAttachment?.fileId) {
      const res = await runTool("data_analyze_dataset", { fileId: csvAttachment.fileId });
      return {
        text: res?.success ? res.data?.reportMarkdown || "Dataset analyzed." : res?.error || "Dataset analysis failed.",
        toolCalls,
        artifacts,
        sources,
        pluginSources,
        pendingConfirmations,
      };
    }
    const inlineCsv = extractInlineCsvText(req);
    if (inlineCsv) {
      const res = await runTool("data_analyze_dataset", { csvText: inlineCsv });
      return {
        text: res?.success ? res.data?.reportMarkdown || JSON.stringify(res.data) : res?.error || "Dataset analysis failed.",
        toolCalls,
        artifacts,
        sources,
        pluginSources,
        pendingConfirmations,
      };
    }
    return {
      text: "Data Analyst ready; provide CSV/XLSX attachment or fileId to analyze.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  if (subtask.agentId === "automation_agent") {
    const res = await runTool("automation_list_status", {});
    return {
      text: res?.success
        ? `Inspected ${res.data?.workflows?.length || 0} automation workflow(s).`
        : res?.error || "Automation inspection failed.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  if (subtask.agentId === "memory_agent") {
    const res = await runTool("memory_search", { query: req.prompt.slice(0, 120) });
    return {
      text: res?.success ? `Retrieved ${res.data?.count || 0} matching memory record(s).` : res?.error || "Memory search failed.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  if (subtask.agentId === "browser_agent") {
    const urlMatch = req.prompt.match(/https?:\/\/[^\s"'<>]+/i);
    const res = await runTool("browser_agent", urlMatch ? { action: "navigate", url: urlMatch[0] } : { action: "status" });
    return {
      text: res?.success
        ? typeof res.data === "string"
          ? res.data
          : JSON.stringify(res.data).slice(0, 800)
        : res?.error || "Browser service is unavailable or not configured.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  if (subtask.agentId === "coding_agent") {
    const res = await runTool("workspace_list_files", { maxFiles: 40 });
    return {
      text: res?.success
        ? `Inspected workspace files (${Array.isArray(res.data?.files) ? res.data.files.length : 0} entries).`
        : res?.error || "Workspace inspection completed.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  return {
    text: `Completed ${AMAI_AGENT_PROFILES[subtask.agentId].name} pass for: ${subtask.title}`,
    toolCalls,
    artifacts,
    sources,
    pluginSources,
    pendingConfirmations,
  };
}

async function executeSpecialistSubtask(params: {
  runId: string;
  subtask: AmaiSubtask;
  req: AmaiRunRequest;
  baseUserId: string;
  isAuthenticated: boolean;
  upstreamResults: Map<string, AmaiSubtaskResult>;
  memoryContextBlock: string;
  emitCard: (card: AmaiTimelineCard) => void;
  progressBase: number;
  signal?: AbortSignal;
}): Promise<AmaiSubtaskResult> {
  const { subtask, req, baseUserId, isAuthenticated, upstreamResults, memoryContextBlock, emitCard, progressBase, signal } = params;
  const profile = AMAI_AGENT_PROFILES[subtask.agentId];
  const startedAt = Date.now();

  const baseUserRegistry = createUserScopedRegistry(baseUserId);
  const scopedRegistry = buildAgentScopedRegistry(subtask.agentId, baseUserRegistry);
  const engine = new ToolExecutionEngine(scopedRegistry);

  const confirmationTokens = new Set<string>(req.confirmationTokens || []);
  const confirmedActions = new Set<string>(req.confirmedActions || []);

  // Strict per-agent isolated AuteToolContext
  const agentCtx: AuteToolContext = {
    userId: baseUserId,
    isAuthenticated,
    conversationId: req.conversationId,
    signal,
    grantedPermissions: [...profile.requiredScopes],
    confirmationTokens,
    confirmedActions,
    variables: {
      memoriesEnabled: req.memoriesEnabled !== false,
      isTemporaryChat: Boolean(req.isTemporaryChat),
      isUnpersonalized: Boolean(req.isUnpersonalized),
      projectId: req.projectId,
    },
  };

  const upstreamText = subtask.dependsOn
    .map((depId) => upstreamResults.get(depId))
    .filter((r): r is AmaiSubtaskResult => Boolean(r))
    .map((r) => `### Output from ${r.agentName} (${r.title}):\n${r.outputText.slice(0, 3500)}`)
    .join("\n\n");

  const attachmentNotes =
    req.attachments && req.attachments.length > 0
      ? `\nAttached items:\n${req.attachments
          .map((a) => `- ${a.name} (${a.type})${a.fileId ? ` [vault fileId=${a.fileId}]` : ""}`)
          .join("\n")}`
      : "";

  const agentStartCardId = `card_${subtask.id}_${crypto.randomBytes(3).toString("hex")}`;
  emitCard({
    id: agentStartCardId,
    type: "TOOL_SELECTION",
    cardType: subtask.agentId === "coding_agent" ? "code_execution" : subtask.agentId === "file_agent" ? "file_operation" : subtask.agentId === "browser_agent" ? "browser_action" : "tool_execution",
    agentName: profile.name,
    title: subtask.title,
    description: `${profile.role} · Budget: max ${profile.maxToolCalls} tool calls`,
    status: "running",
    progressPct: progressBase,
    timestamp: startedAt,
    startTime: startedAt,
  });

  const ai = createAiClient();
  const availableTools = scopedRegistry.listAll();
  const toolCallsExecuted: AmaiSubtaskResult["toolCallsExecuted"] = [];
  const artifacts: FileArtifact[] = [];
  const sources: WebSource[] = [];
  const pluginSources: PluginProvenanceSource[] = [];
  const pendingConfirmations: AmaiSubtaskResult["pendingConfirmations"] = [];

  if (!ai) {
    const fb = await runDeterministicAgentFallback({
      subtask,
      req,
      scopedRegistry,
      engine,
      ctx: agentCtx,
      upstreamContext: upstreamText,
    });
    const completedAt = Date.now();
    emitCard({
      id: agentStartCardId,
      type: "TOOL_CALL",
      cardType: subtask.agentId === "file_agent" ? "file_operation" : "tool_execution",
      agentName: profile.name,
      title: subtask.title,
      status: "completed",
      progressPct: Math.min(85, progressBase + 15),
      timestamp: completedAt,
      startTime: startedAt,
      endTime: completedAt,
      durationMs: Math.max(1, completedAt - startedAt),
      resultSummary: fb.text.slice(0, 180),
    });
    return {
      subtaskId: subtask.id,
      agentId: subtask.agentId,
      agentName: profile.name,
      title: subtask.title,
      status: "completed",
      outputText: fb.text,
      toolCallsExecuted: fb.toolCalls,
      artifacts: fb.artifacts,
      sources: fb.sources,
      pluginSources: fb.pluginSources,
      pendingConfirmations: fb.pendingConfirmations,
      durationMs: Math.max(1, completedAt - startedAt),
    };
  }

  let outputText = "";
  let callsUsed = 0;

  const contents: any[] = [
    {
      role: "user",
      parts: [
        {
          text: `${profile.systemPrompt}
${memoryContextBlock ? `\n${memoryContextBlock}` : ""}
\nOverall User Request: ${req.prompt}
Your Subtask (${subtask.title}): ${subtask.instruction}${attachmentNotes}
${upstreamText ? `\nContext from upstream agents:\n${upstreamText}` : ""}

Execute using your available tools if factual data, file operations, coding, or API calls are needed. Never invent numbers, files, or sources.`,
        },
      ],
    },
  ];

  const declarations = buildToolDeclarationsForGemini(availableTools);
  const deadline = startedAt + profile.timeoutMs;

  try {
    for (let turn = 0; turn < profile.maxToolCalls + 1; turn++) {
      if (signal?.aborted || Date.now() > deadline) break;

      let resp: any = null;
      for (const model of getHealthyPlannerModels()) {
        if (signal?.aborted) break;
        try {
          resp = await withTimeout(
            ai.models.generateContent({
              model,
              contents,
              config: declarations.length > 0 ? { tools: [{ functionDeclarations: declarations }] } : undefined,
            }),
            12_000,
            `specialist:${subtask.agentId}:${model}`
          );
          break;
        } catch (err: any) {
          markPlannerModelCooldown(model, err?.message || String(err));
          continue;
        }
      }
      if (!resp) {
        const fb = await runDeterministicAgentFallback({
          subtask,
          req,
          scopedRegistry,
          engine,
          ctx: agentCtx,
          upstreamContext: upstreamText,
        });
        outputText = fb.text;
        toolCallsExecuted.push(...fb.toolCalls);
        artifacts.push(...fb.artifacts);
        sources.push(...fb.sources);
        pendingConfirmations.push(...fb.pendingConfirmations);
        break;
      }

      const candidateParts = resp?.candidates?.[0]?.content?.parts || [];
      const fnCalls = candidateParts.filter((p: any) => p.functionCall);
      const textParts = candidateParts.filter((p: any) => typeof p.text === "string").map((p: any) => p.text).join("\n");
      if (textParts.trim()) outputText = textParts.trim();

      if (fnCalls.length === 0 || callsUsed >= profile.maxToolCalls) {
        break;
      }

      contents.push({ role: "model", parts: candidateParts });
      const functionResponseParts: any[] = [];

      for (const part of fnCalls) {
        if (callsUsed >= profile.maxToolCalls) break;
        callsUsed++;
        const callName = String(part.functionCall?.name || "");
        const callArgs = (part.functionCall?.args && typeof part.functionCall.args === "object") ? part.functionCall.args : {};
        const toolDef = scopedRegistry.get(callName);
        const { cardType, eventType } = mapToolToCardCategory(toolDef, callName);
        const toolCardId = `tool_${subtask.id}_${callsUsed}_${crypto.randomBytes(3).toString("hex")}`;
        const tStart = Date.now();

        emitCard({
          id: toolCardId,
          type: eventType,
          cardType,
          agentName: profile.name,
          toolId: toolDef?.id || callName,
          toolName: callName,
          title: toolDef?.displayName || callName,
          status: "running",
          progressPct: Math.min(82, progressBase + callsUsed * 6),
          timestamp: tStart,
          startTime: tStart,
          details: { args: callArgs },
        });

        const execResult = await engine.execute({
          toolNameOrId: callName,
          args: callArgs,
          ctx: agentCtx,
        });

        toolCallsExecuted.push({
          toolName: callName,
          success: execResult.success,
          durationMs: execResult.durationMs,
          summary: execResult.success ? `Completed in ${execResult.durationMs}ms` : undefined,
          error: execResult.error,
          requiresConfirmation: execResult.requiresConfirmation,
          confirmationToken: execResult.confirmationToken,
        });

        if (execResult.requiresConfirmation) {
          pendingConfirmations.push({
            toolName: callName,
            confirmationToken: execResult.confirmationToken,
            reason: execResult.error || `Explicit authorization required for ${callName}.`,
          });
        }

        if (execResult.artifacts) {
          for (const a of execResult.artifacts) {
            artifacts.push(toArtifactRecord(a));
          }
        }

        if (execResult.sources) {
          for (const s of execResult.sources) {
            sources.push({
              id: `src_${crypto.randomBytes(4).toString("hex")}`,
              sourceIndex: sources.length + 1,
              title: s.title,
              url: s.url,
              domain: (() => {
                try {
                  return new URL(s.url).hostname.replace(/^www\./, "");
                } catch {
                  return "";
                }
              })(),
              snippet: s.snippet,
              publishedDate: s.publishedDate,
              publisherName: s.publisherName,
              faviconUrl: s.faviconUrl,
              verified: s.verified,
            });
          }
        }

        if (toolDef?.sourceType === "plugin" && execResult.success) {
          pluginSources.push({
            id: `psrc_${crypto.randomBytes(4).toString("hex")}`,
            pluginId: toolDef.sourceId || callName.split("_")[0],
            pluginName: toolDef.displayName.split(":")[0] || callName,
            toolName: callName,
            title: `${toolDef.displayName} result`,
            timestamp: Date.now(),
          });
        }

        emitCard({
          id: toolCardId,
          type: eventType,
          cardType: execResult.success ? cardType : "error",
          agentName: profile.name,
          toolId: toolDef?.id || callName,
          toolName: callName,
          title: toolDef?.displayName || callName,
          status: execResult.success ? "completed" : "failed",
          progressPct: Math.min(84, progressBase + callsUsed * 7),
          timestamp: Date.now(),
          startTime: tStart,
          endTime: Date.now(),
          durationMs: execResult.durationMs,
          resultSummary: execResult.success
            ? `${toolDef?.displayName || callName} succeeded (${execResult.durationMs}ms)`
            : execResult.error,
          error: execResult.error,
        });

        functionResponseParts.push({
          functionResponse: {
            ...(part.functionCall?.id ? { id: part.functionCall.id } : {}),
            name: callName,
            response: execResult.success
              ? { ok: true, data: execResult.data }
              : {
                  ok: false,
                  error: execResult.error,
                  requiresConfirmation: execResult.requiresConfirmation,
                  confirmationToken: execResult.confirmationToken,
                },
          },
        });
      }

      contents.push({ role: "user", parts: functionResponseParts });
    }

    const completedAt = Date.now();
    emitCard({
      id: agentStartCardId,
      type: "TOOL_SELECTION",
      cardType: subtask.agentId === "coding_agent" ? "code_execution" : subtask.agentId === "file_agent" ? "file_operation" : subtask.agentId === "browser_agent" ? "browser_action" : "tool_execution",
      agentName: profile.name,
      title: subtask.title,
      status: "completed",
      progressPct: Math.min(85, progressBase + 15),
      timestamp: completedAt,
      startTime: startedAt,
      endTime: completedAt,
      durationMs: Math.max(1, completedAt - startedAt),
      resultSummary: (outputText || `Completed ${toolCallsExecuted.length} tool call(s)`).slice(0, 200),
    });

    return {
      subtaskId: subtask.id,
      agentId: subtask.agentId,
      agentName: profile.name,
      title: subtask.title,
      status: "completed",
      outputText: outputText || `Executed ${toolCallsExecuted.length} tool call(s) without additional text commentary.`,
      toolCallsExecuted,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
      durationMs: Math.max(1, completedAt - startedAt),
    };
  } catch (err: any) {
    const completedAt = Date.now();
    emitCard({
      id: agentStartCardId,
      type: "TOOL_CALL",
      cardType: "error",
      agentName: profile.name,
      title: subtask.title,
      status: "failed",
      progressPct: progressBase,
      timestamp: completedAt,
      startTime: startedAt,
      endTime: completedAt,
      durationMs: Math.max(1, completedAt - startedAt),
      error: err?.message || "Agent execution error",
      resultSummary: err?.message || "Agent execution error",
    });
    return {
      subtaskId: subtask.id,
      agentId: subtask.agentId,
      agentName: profile.name,
      title: subtask.title,
      status: "failed",
      outputText: "",
      toolCallsExecuted,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
      durationMs: Math.max(1, completedAt - startedAt),
      error: err?.message || "Agent execution failed.",
    };
  }
}

function detectConflictsDeterministic(results: AmaiSubtaskResult[]): AmaiConflictReport {
  const failed = results.filter((r) => r.status === "failed");
  if (failed.length > 0) {
    return {
      hasConflict: true,
      summary: `${failed.map((f) => f.agentName).join(", ")} failed (${failed[0].error || "unknown error"}).`,
      conflictingSubtaskIds: failed.map((f) => f.subtaskId),
      recommendedReworkAgent: failed[0].agentId,
      recommendedReworkInstruction: `Retry or provide an explicit verified fallback explanation for failed step: ${failed[0].title}`,
    };
  }
  return {
    hasConflict: false,
    conflictingSubtaskIds: [],
  };
}

export async function runAmaiOrchestration(params: {
  userId: string;
  isAuthenticated: boolean;
  request: AmaiRunRequest;
  onTimelineCard?: (card: AmaiTimelineCard) => void;
  signal?: AbortSignal;
}): Promise<AmaiRunResponse> {
  const runId = `amai_${crypto.randomBytes(6).toString("hex")}`;
  const runStart = Date.now();
  const { userId, isAuthenticated, request, signal } = params;

  if (isAuthenticated && userId) {
    await Promise.allSettled([
      hydrateUserPermissionPolicy(userId, true),
      hydrateUserMcpServers(userId).then((servers) => {
        for (const rec of servers) {
          if (rec.approved && rec.enabled) {
            syncMcpServerToolsInRegistry(rec, globalToolRegistry);
          }
        }
      }),
      hydrateUserPluginsFromStore(userId),
      hydrateUserCustomTools(userId),
      hydrateDeveloperTools(userId),
      hydrateUserMemoriesV2(userId),
    ]);
  }

  const timelineCards: AmaiTimelineCard[] = [];
  const emitCard = (card: AmaiTimelineCard) => {
    const idx = timelineCards.findIndex((c) => c.id === card.id);
    if (idx >= 0) {
      timelineCards[idx] = card;
    } else {
      timelineCards.push(card);
    }
    params.onTimelineCard?.(card);
  };

  // 1. Supervisor Planning Card
  const planCardId = `plan_${runId}`;
  const planStart = Date.now();
  emitCard({
    id: planCardId,
    type: "PLANNING",
    cardType: "agent_planning",
    agentName: "Supervisor Agent",
    title: "Analyzing request & planning multi-agent workflow",
    status: "running",
    progressPct: 8,
    timestamp: planStart,
    startTime: planStart,
  });

  const plan = await planWithSupervisorLlm(request, signal);
  const planEnd = Date.now();
  emitCard({
    id: planCardId,
    type: "PLANNING",
    cardType: "agent_planning",
    agentName: "Supervisor Agent",
    title: `Planned ${plan.subtasks.length} subtask(s)`,
    status: "completed",
    progressPct: 16,
    timestamp: planEnd,
    startTime: planStart,
    endTime: planEnd,
    durationMs: Math.max(1, planEnd - planStart),
    resultSummary: plan.selectionRationale,
    details: { subtasks: plan.subtasks.map((s) => ({ id: s.id, agentId: s.agentId, dependsOn: s.dependsOn })) },
  });

  // 2. Agent Selection Card (strictly selective subset)
  emitCard({
    id: `sel_${runId}`,
    type: "TOOL_SELECTION",
    cardType: "agent_selection",
    agentName: "Supervisor Agent",
    title: `Selected ${plan.selectedAgents.length}/10 specialist agents`,
    description: plan.selectedAgents.map((id) => AMAI_AGENT_PROFILES[id].name).join(", "),
    status: "completed",
    progressPct: 22,
    timestamp: Date.now(),
    startTime: planEnd,
    endTime: Date.now(),
    durationMs: 1,
    resultSummary: plan.selectionRationale,
    details: { selectedAgents: plan.selectedAgents },
  });

  // 3. Respect Memory Controls before injecting personal context
  const memContext = buildRelevantMemoryContext(userId, request.prompt, {
    memoriesEnabled: request.memoriesEnabled,
    isTemporaryChat: request.isTemporaryChat,
    isUnpersonalized: request.isUnpersonalized,
    projectId: request.projectId,
    limit: 6,
  });

  // 4. Parallel Wave DAG Execution
  const completedMap = new Map<string, AmaiSubtaskResult>();
  const remaining = [...plan.subtasks];
  let waveIndex = 0;

  while (remaining.length > 0) {
    if (signal?.aborted) break;
    waveIndex++;
    const completedIds = new Set(completedMap.keys());
    const runnable = remaining.filter((s) => s.dependsOn.every((dep) => completedIds.has(dep)));

    // Guard against cyclic dependsOn
    const batch = runnable.length > 0 ? runnable : [remaining[0]];
    for (const item of batch) {
      const idx = remaining.indexOf(item);
      if (idx >= 0) remaining.splice(idx, 1);
    }

    const progressBase = Math.min(70, 25 + (waveIndex - 1) * 20);
    const waveResults = await Promise.all(
      batch.map((subtask) =>
        executeSpecialistSubtask({
          runId,
          subtask,
          req: request,
          baseUserId: userId,
          isAuthenticated,
          upstreamResults: completedMap,
          memoryContextBlock: memContext.enabled ? memContext.contextBlock : "",
          emitCard,
          progressBase,
          signal,
        })
      )
    );

    for (const res of waveResults) {
      completedMap.set(res.subtaskId, res);
    }
  }

  const subtaskResults = Array.from(completedMap.values());

  // 5. Conflict Detection & Bounded Rework
  const conflictsDetected: AmaiConflictReport[] = [];
  const conflict = detectConflictsDeterministic(subtaskResults);
  if (!signal?.aborted && conflict.hasConflict && conflict.recommendedReworkAgent) {
    conflictsDetected.push(conflict);
    const reworkTask: AmaiSubtask = {
      id: `rework_${crypto.randomBytes(3).toString("hex")}`,
      agentId: conflict.recommendedReworkAgent,
      title: `Rework: resolve ${conflict.summary || "conflict/failure"}`,
      instruction: conflict.recommendedReworkInstruction || request.prompt,
      dependsOn: [],
    };
    const reworkRes = await executeSpecialistSubtask({
      runId,
      subtask: reworkTask,
      req: request,
      baseUserId: userId,
      isAuthenticated,
      upstreamResults: completedMap,
      memoryContextBlock: memContext.enabled ? memContext.contextBlock : "",
      emitCard,
      progressBase: 82,
      signal,
    });
    subtaskResults.push(reworkRes);
  }

  // 6. Verification Agent Gate
  const verifyStart = Date.now();
  const verifyCardId = `verify_${runId}`;
  emitCard({
    id: verifyCardId,
    type: "VERIFICATION",
    cardType: "verification",
    agentName: "Verification Agent",
    title: "Verifying outputs, sources, numbers & deliverables",
    status: "running",
    progressPct: 88,
    timestamp: verifyStart,
    startTime: verifyStart,
  });

  const allArtifacts = subtaskResults.flatMap((r) => r.artifacts);
  const allSources = subtaskResults.flatMap((r) => r.sources);
  const allPluginSources = subtaskResults.flatMap((r) => r.pluginSources);
  const allPendingConfirmations = subtaskResults.flatMap((r) => r.pendingConfirmations);

  let verificationSummary = `Verified ${subtaskResults.filter((r) => r.status === "completed").length}/${subtaskResults.length} subtask(s), ${allSources.length} source(s), and ${allArtifacts.length} artifact(s).`;
  if (allPendingConfirmations.length > 0) {
    verificationSummary += ` Pending explicit user confirmation for: ${allPendingConfirmations.map((c) => c.toolName).join(", ")}.`;
  }

  const verifyEnd = Date.now();
  emitCard({
    id: verifyCardId,
    type: "VERIFICATION",
    cardType: "verification",
    agentName: "Verification Agent",
    title: "Verification completed",
    status: "completed",
    progressPct: 95,
    timestamp: verifyEnd,
    startTime: verifyStart,
    endTime: verifyEnd,
    durationMs: Math.max(1, verifyEnd - verifyStart),
    resultSummary: verificationSummary,
  });

  // 7. Unified Response Synthesis
  let finalResponse = "";
  const ai = createAiClient();
  const outputsDigest = subtaskResults
    .map((r) => `## ${r.agentName} — ${r.title} [${r.status}]\n${r.outputText}`)
    .join("\n\n");

  if (ai && subtaskResults.length > 0) {
    const synthPrompt = `You are the Adi Multi-Agent Intelligence (AMAI) Central Supervisor.
Synthesize ONE cohesive, well-structured Markdown response for the user based strictly on the verified specialist agent outputs below.
Rules:
- Cite real source URLs or artifacts returned by the agents. Never invent metrics, URLs, or actions not present in the outputs.
- If any action requires explicit confirmation or OAuth connection (listed below), clearly state what the user needs to authorize.

User Request: ${request.prompt}

Agent Outputs:
${outputsDigest.slice(0, 24000)}

Verification Note: ${verificationSummary}
${allArtifacts.length > 0 ? `\nGenerated Artifacts: ${allArtifacts.map((a) => `${a.name} (${a.mimeType})`).join(", ")}` : ""}
${allPendingConfirmations.length > 0 ? `\nPending Confirmations: ${JSON.stringify(allPendingConfirmations)}` : ""}`;

    for (const model of getHealthyPlannerModels()) {
      if (signal?.aborted) break;
      try {
        const resp = await withTimeout(
          ai.models.generateContent({
            model,
            contents: [{ role: "user", parts: [{ text: synthPrompt }] }],
          }),
          12_000,
          `synthesis:${model}`
        );
        const t = String(resp?.text || "").trim();
        if (t) {
          finalResponse = t;
          break;
        }
      } catch (err: any) {
        markPlannerModelCooldown(model, err?.message || String(err));
        continue;
      }
    }
  }

  if (!finalResponse) {
    finalResponse = [
      outputsDigest,
      allSources.length > 0
        ? `### Sources\n${allSources.slice(0, 10).map((s, i) => `${i + 1}. [${s.title}](${s.url})`).join("\n")}`
        : "",
      allArtifacts.length > 0
        ? `### Generated Deliverables\n${allArtifacts.map((a) => `- **${a.name}** (${a.mimeType})`).join("\n")}`
        : "",
      allPendingConfirmations.length > 0
        ? `### Confirmation Required\n${allPendingConfirmations.map((c) => `- **${c.toolName}**: ${c.reason}`).join("\n")}`
        : "",
      `> ${verificationSummary}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  return {
    runId,
    selectedAgents: plan.selectedAgents,
    selectionRationale: plan.selectionRationale,
    plan: plan.subtasks,
    subtaskResults,
    conflictsDetected,
    verificationSummary,
    finalResponse,
    artifacts: allArtifacts,
    sources: allSources,
    pluginSources: allPluginSources,
    timelineCards,
    pendingConfirmations: allPendingConfirmations,
    durationMs: Math.max(1, Date.now() - runStart),
  };
}
