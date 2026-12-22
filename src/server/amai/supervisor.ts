import crypto from "crypto";
import { GoogleGenAI, Type } from "@google/genai";
import JSZip from "jszip";
import { estimateDecodedBase64Bytes } from "../core/uploadGuard.js";
import type {
  AmaiAgentId,
  AmaiConflictReport,
  AmaiRunRequest,
  AmaiRunResponse,
  AmaiSubtask,
  AmaiSubtaskResult,
  AmaiTimelineCard,
  AmaiToolExecutionRecord,
} from "../../types/amai.js";
import type { AuteToolContext, AuteToolDefinition, AuteToolResult } from "../../types/aute.js";
import type {
  AgentCardCategory,
  AgentEventStatus,
  AgentEventType,
  FileArtifact,
  PluginProvenanceSource,
  WebSource,
} from "../../types.js";
import { resolveAdiAstraPublicByProviderModel } from "../../config/adiAstraRegistry.js";
import { ToolExecutionEngine } from "../aute/executionEngine.js";
import { createUserScopedRegistry } from "../aute/index.js";
import { hydrateUserCustomTools } from "../aute/customTools.js";
import { hydrateUserMcpServers, syncMcpServerToolsInRegistry } from "../aute/mcpClient.js";
import { hydrateUserPermissionPolicy } from "../aute/permissionManager.js";
import { globalToolRegistry, AuteToolRegistry } from "../aute/toolRegistry.js";
import { hydrateDeveloperTools } from "../developer/customToolsEngine.js";
import { saveUserFileBuffer } from "../files/fileIntelligenceEngine.js";
import { buildRelevantMemoryContext, hydrateUserMemoriesV2 } from "../memory/memoryEngine.js";
import { getGeminiKey } from "../multimodal/multimodalEngine.js";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.js";
import { AMAI_AGENT_PROFILES, buildAgentScopedRegistry } from "./agents.js";
import {
  findAmaiRunByIdempotencyKey,
  registerRunController,
  saveAmaiRunRecord,
  unregisterRunController,
  type AmaiPersistedRunRecord,
} from "./runStore.js";

const PLANNER_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.8-flash",
  "gemini-3.1-pro-preview",
];

const modelCooldownUntil = new Map<string, number>();
const inFlightRuns = new Map<string, Promise<AmaiRunResponse>>();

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
    httpOptions: { timeout: 20_000 },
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

function mapToolToCardCategory(
  tool: AuteToolDefinition | undefined,
  toolName: string,
  args?: Record<string, any>
): {
  cardType: AgentCardCategory;
  eventType: AgentEventType;
} {
  if (!tool) {
    return { cardType: "tool_execution", eventType: "TOOL_CALL" };
  }
  if (tool.sourceType === "plugin" || tool.sourceType === "mcp" || tool.category === "plugin") {
    return {
      cardType: "plugin_execution",
      eventType: tool.sourceType === "mcp" ? "MCP_TOOL" : "PLUGIN_EXECUTION",
    };
  }
  if (toolName === "open_webpage" || toolName === "extract_page_info") {
    return { cardType: "browser_navigation", eventType: "WEB_READING" };
  }
  if (tool.category === "browser" || toolName === "browser_agent") {
    const act = String(args?.action || "").toLowerCase();
    const isNav = !act || act === "open" || act === "navigate" || act === "read" || act === "extract";
    return {
      cardType: isNav ? "browser_navigation" : "browser_action",
      eventType: "BROWSER_ACTION",
    };
  }
  if (
    toolName === "file_list_vault" ||
    toolName === "file_read_document" ||
    toolName === "file_search_document" ||
    toolName === "file_compare_documents" ||
    toolName === "workspace_list_files" ||
    toolName === "workspace_read_file"
  ) {
    return { cardType: "file_reading", eventType: "FILE_READING" };
  }
  if (
    toolName === "file_generate_document" ||
    toolName === "file_convert_format" ||
    toolName === "file_create_zip" ||
    toolName === "create_spreadsheet_csv"
  ) {
    return { cardType: "file_operation", eventType: "file_generation" };
  }
  if (
    tool.sourceType === "codex" ||
    toolName === "run_command" ||
    toolName === "code_execute_sandbox" ||
    toolName === "codex_run_task" ||
    toolName === "data_run_python"
  ) {
    return { cardType: "code_execution", eventType: "CODE_EXECUTION" };
  }
  if (toolName.startsWith("data_")) {
    return { cardType: "tool_execution", eventType: "DATA_ANALYSIS" };
  }
  if (toolName === "web_search" || toolName === "deep_research") {
    return { cardType: "tool_execution", eventType: "WEB_SEARCH" };
  }
  if (toolName.startsWith("vision_") || toolName.startsWith("video_") || toolName.startsWith("audio_")) {
    return { cardType: "tool_execution", eventType: "IMAGE_ANALYSIS" };
  }
  return { cardType: "tool_execution", eventType: "TOOL_CALL" };
}

function decodeDataUrlToBuffer(dataUrl: string): { buffer: Buffer; mimeType?: string } | null {
  const raw = String(dataUrl || "").trim();
  if (!raw) return null;
  const b64Match = raw.match(/^data:([^;]+);base64,(.+)$/s);
  if (b64Match) {
    return {
      mimeType: b64Match[1].trim(),
      buffer: Buffer.from(b64Match[2], "base64"),
    };
  }
  const plainMatch = raw.match(/^data:([^,;]+),(.*)$/s);
  if (plainMatch) {
    let text = plainMatch[2];
    try {
      text = decodeURIComponent(text);
    } catch {}
    return {
      mimeType: plainMatch[1].trim(),
      buffer: Buffer.from(text, "utf8"),
    };
  }
  return {
    buffer: Buffer.from(raw, "utf8"),
  };
}

async function ingestRunAttachments(
  userId: string,
  isAuthenticated: boolean,
  attachments: AmaiRunRequest["attachments"]
): Promise<NonNullable<AmaiRunRequest["attachments"]>> {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const normalized: NonNullable<AmaiRunRequest["attachments"]> = [];

  for (const att of attachments.slice(0, 8)) {
    const cleanName = String(att.name || "attachment.bin").trim();
    const cleanType = String(att.type || "application/octet-stream").trim();
    if (att.fileId) {
      normalized.push({ name: cleanName, type: cleanType, fileId: att.fileId });
      continue;
    }
    if (att.dataUrl && isAuthenticated && userId && userId !== "anonymous") {
      try {
        const decoded = decodeDataUrlToBuffer(att.dataUrl);
        if (decoded && decoded.buffer.length > 0 && decoded.buffer.length <= 25 * 1024 * 1024) {
          const saved = saveUserFileBuffer(userId, cleanName, decoded.buffer, {
            mimeType: decoded.mimeType || cleanType,
            folder: "chat_attachments",
          });
          normalized.push({
            name: saved.filename,
            type: saved.mimeType,
            fileId: saved.id,
          });
          continue;
        }
      } catch (err) {
        console.warn(`[AMAI] Attachment ingestion notice for "${cleanName}":`, (err as any)?.message || err);
      }
    }
    normalized.push({ name: cleanName, type: cleanType, fileId: att.fileId, dataUrl: att.dataUrl });
  }
  return normalized;
}

function isSimpleDirectQueryWithoutTools(req: AmaiRunRequest): boolean {
  if (req.mode === "deep_research") return false;
  if (Array.isArray(req.attachments) && req.attachments.length > 0) return false;
  if (req.confirmationTokens?.length || req.confirmedActions?.length) return false;

  const trimmed = req.prompt.trim();
  const lower = trimmed.toLowerCase();

  if (/https?:\/\//i.test(trimmed)) return false;

  const toolIntentRegex =
    /\b(search|web|latest|current|today|news|price|weather|stock|compare|sources|verify|research|open website|navigate|browser|scrape|webpage|url|file|pdf|docx|xlsx|csv|pptx|zip|convert|download|export|spreadsheet|dataset|statistics|mean|median|correlation|regression|chart|python|javascript|typescript|code|execute|run|test|debug|refactor|workspace|codex|github|gmail|slack|discord|drive|docs|sheets|dropbox|notion|calendar|jira|linear|vercel|supabase|firebase|memory|remember|recall|forget|automate|schedule|cron|workflow|image|screenshot|ocr|audio|video|plugin|mcp)\b/i;

  if (toolIntentRegex.test(lower)) return false;

  const isGreetingOrSimple =
    trimmed.length <= 160 &&
    (/^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|ok|okay|yo|how are you)[!?. ]*$/i.test(
      lower
    ) ||
      /^what is \d+\s*[+\-*/^]\s*\d+\??$/i.test(lower) ||
      /^(who are you|what can you do|explain |define |why is |what is the meaning of |write a poem|summarize this concept)/i.test(
        lower
      ));

  return isGreetingOrSimple;
}

function buildHeuristicPlan(
  req: AmaiRunRequest,
  availableToolNames: Set<string>
): {
  needsTools: boolean;
  selectedAgents: AmaiAgentId[];
  selectionRationale: string;
  subtasks: AmaiSubtask[];
} {
  if (isSimpleDirectQueryWithoutTools(req)) {
    return {
      needsTools: false,
      selectedAgents: [],
      selectionRationale: "Conversational/direct reasoning query requires no external tool invocation.",
      subtasks: [],
    };
  }

  const lower = req.prompt.toLowerCase();
  const hasAttachments = Array.isArray(req.attachments) && req.attachments.length > 0;
  const hasImageOrMedia =
    hasAttachments &&
    req.attachments!.some(
      (a) =>
        /^(image|video|audio)\//i.test(a.type) ||
        /\.(png|jpg|jpeg|webp|gif|mp4|webm|mov|mp3|wav|m4a|ogg)$/i.test(a.name)
    );
  const hasTabular =
    (hasAttachments &&
      req.attachments!.some(
        (a) =>
          /\.(csv|xlsx|xls|json|tsv)$/i.test(a.name) ||
          /(csv|spreadsheetml|excel)/i.test(a.type)
      )) ||
    /\b(csv|excel|xlsx|dataset|statistics|mean|median|correlation|regression|duplicates|missing values|chart|data_analyze_dataset)\b/i.test(
      lower
    );
  const hasDocFile =
    (hasAttachments &&
      req.attachments!.some(
        (a) =>
          /\.(pdf|docx|pptx|txt|md|xml|zip)$/i.test(a.name) ||
          /(pdf|wordprocessingml|presentationml|zip)/i.test(a.type)
      )) ||
    /\b(pdf|docx|pptx|powerpoint|word document|spreadsheet|excel report|zip archive|downloadable|generate .* (report|document|file|xlsx|pdf|docx|pptx|csv)|convert .* to|save .* to drive|upload .* drive|google docs|google sheets|dropbox|vault)\b/i.test(
      lower
    );
  const hasUrl = /https?:\/\/[^\s"'<>]+/i.test(req.prompt);
  const wantsBrowser =
    /\b(browser_agent|playwright|fill form|click button|scrape page|browser session)\b/i.test(lower) ||
    /\b(open website|navigate to|check webpage|open .*https?:\/\/|visit https?:\/\/)\b/i.test(lower);
  const wantsResearch =
    req.mode === "deep_research" ||
    hasUrl ||
    /\b(research|latest|compare|specifications|specs|news|search web|web search|sources|benchmark|find out|what are the current)\b/i.test(
      lower
    );
  const wantsCoding =
    /\b(code|debug|refactor|typescript|javascript|python|react|next\.?js|flutter|android|unit test|run test|execute|lint|build error|github|repo|repository|implement|function|algorithm|sandbox)\b/i.test(
      lower
    );
  const wantsExternalCommsOrPlugin =
    /\b(gmail|email|slack|discord|calendar|trello|jira|linear|notion)\b/i.test(lower);
  const wantsAutomation =
    wantsExternalCommsOrPlugin ||
    /\b(every morning|every week|cron|schedule|recurring|automate|monitor .* repository|workflow|weekly report)\b/i.test(
      lower
    );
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

  if (hasImageOrMedia || /\b(screenshot|ocr|analyze image|video frame|transcribe audio)\b/i.test(lower)) {
    selected.add("vision_agent");
    const id = "task_vision";
    subtasks.push({
      id,
      agentId: "vision_agent",
      title: "Analyze attached visual or media input",
      instruction: `Inspect any attached images, videos, or audio files using their vault fileId to extract text, objects, or summaries needed for: ${req.prompt}`,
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
      instruction: `Fulfill web navigation or DOM interaction in "${req.prompt}". Use browser_agent for full browser automation (if runtime available) or open_webpage for direct URL extraction.`,
      dependsOn: [],
      parallelGroup: "wave1",
    });
    parallelWave1Ids.push(id);
  } else if (wantsResearch) {
    selected.add("research_agent");
    const id = "task_research";
    subtasks.push({
      id,
      agentId: "research_agent",
      title: "Research & verify live web sources",
      instruction: `Search the web, open relevant pages, and extract verified facts/specifications and URLs for: ${req.prompt}`,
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
      instruction: `Inspect, implement, execute, and test code using code_execute_sandbox (or workspace/GitHub/Codex tools as appropriate) for: ${req.prompt}`,
      dependsOn: parallelWave1Ids.length > 0 && wantsResearch && !hasUrl ? ["task_research"] : [],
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
      instruction: `Analyze tabular data using data_analyze_dataset (with attached fileId or csvText), compute exact statistics, and report verifiable values for: ${req.prompt}`,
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
      title: "Read, process, or generate documents",
      instruction: `Read uploaded documents using file_read_document (via fileId) or generate requested deliverables (XLSX/DOCX/PPTX/PDF/CSV/ZIP) using file_generate_document for: ${req.prompt}`,
      dependsOn: deps,
      parallelGroup: deps.length > 0 ? "wave2" : "wave1",
    });
  }

  if (wantsAutomation) {
    selected.add("automation_agent");
    subtasks.push({
      id: "task_automation",
      agentId: "automation_agent",
      title: "Execute plugin action or automation workflow",
      instruction: `Execute the requested plugin action (e.g., Gmail/Slack/Calendar/Linear) or configure automation workflow cleanly for: ${req.prompt}`,
      dependsOn: subtasks.some((s) => s.id === "task_research") ? ["task_research"] : [],
      parallelGroup: "wave2",
    });
  }

  // Fallback if prompt mentions an active MCP/custom tool or genuinely needs investigation
  if (subtasks.length === 0) {
    const hasCustomOrMcp = Array.from(availableToolNames).some(
      (n) => n.startsWith("mcp_") || n.startsWith("custom_")
    );
    if (req.prompt.trim().length > 160 || hasCustomOrMcp) {
      selected.add("research_agent");
      subtasks.push({
        id: "task_research",
        agentId: "research_agent",
        title: "Investigate request using available tools",
        instruction: `Investigate and answer accurately using live tools if needed: ${req.prompt}`,
        dependsOn: [],
        parallelGroup: "wave1",
      });
    } else {
      return {
        needsTools: false,
        selectedAgents: [],
        selectionRationale: "General question answered directly without forcing unnecessary external tool calls.",
        subtasks: [],
      };
    }
  }

  if (subtasks.length >= 2) {
    selected.add("planning_agent");
  }
  selected.add("verification_agent");

  const selectedAgents = Array.from(selected);
  return {
    needsTools: true,
    selectedAgents,
    selectionRationale: `Selected ${selectedAgents.length} specialist agent(s) matching request capabilities.`,
    subtasks,
  };
}

async function planWithSupervisorLlm(
  req: AmaiRunRequest,
  userRegistry: AuteToolRegistry,
  toolCatalogSummary: string,
  signal?: AbortSignal
): Promise<{
  needsTools: boolean;
  selectedAgents: AmaiAgentId[];
  selectionRationale: string;
  subtasks: AmaiSubtask[];
}> {
  const availableToolNames = new Set(userRegistry.listAll().map((t) => t.name));
  const fallback = buildHeuristicPlan(req, availableToolNames);
  if (!fallback.needsTools && req.mode !== "deep_research") {
    return fallback;
  }
  if (signal?.aborted) return fallback;
  const ai = createAiClient();
  if (!ai) return fallback;

  const catalogText = Object.values(AMAI_AGENT_PROFILES)
    .filter((a) => a.id !== "verification_agent" && a.id !== "planning_agent")
    .map((a) => `- ${a.id}: ${a.description} (Core Tools: ${a.allowedToolNames.join(", ")})`)
    .join("\n");

  const attachmentSummary =
    req.attachments && req.attachments.length > 0
      ? `\nUser attachments (ingested into vault): ${req.attachments
          .map((a) => `${a.name} (${a.type}${a.fileId ? `, fileId=${a.fileId}` : ""})`)
          .join(", ")}`
      : "";

  const planPrompt = `You are the Adi Multi-Agent Intelligence (AMAI) Central Supervisor.
Analyze the user's objective and decide:
A) Does this request require calling tools/files/code/web/plugins (needsTools=true), OR is it a pure conversational/knowledge/reasoning request you can answer directly without running any tools (needsTools=false)?
B) If needsTools=true, create a minimal, dependency-ordered plan using ONLY the required specialist agents.

Specialist agents:
${catalogText}

Live User Tool Catalog & Availability:
${toolCatalogSummary}

User request: ${req.prompt}${attachmentSummary}
Rules:
1. Set needsTools=false and subtasks=[] for greetings, simple arithmetic, pure conceptual explanations, or creative writing that needs no files/web/code execution/memory/plugins.
2. When needsTools=true, assign 1 to 4 worker subtasks max. Put independent subtasks with dependsOn=[] so they execute in parallel.
3. Only include memory_agent if the user asks to remember/recall preferences explicitly, and NEVER if isTemporaryChat=${Boolean(req.isTemporaryChat)}.
4. Suggest exact tool names in suggestedTools when obvious from the tool catalog.`;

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
                needsTools: { type: Type.BOOLEAN },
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
                      suggestedTools: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ["id", "agentId", "title", "instruction", "dependsOn"],
                  },
                },
              },
              required: ["needsTools", "rationale", "subtasks"],
            },
          },
        }),
        10_000,
        `planner:${model}`
      );
      const parsed = JSON.parse(String(resp?.text || "{}"));
      const hasAttachments = Array.isArray(req.attachments) && req.attachments.length > 0;
      const modelSaysNoTools = parsed?.needsTools === false && !hasAttachments && req.mode !== "deep_research";

      if (modelSaysNoTools) {
        return {
          needsTools: false,
          selectedAgents: [],
          selectionRationale: String(parsed?.rationale || "No external tools needed."),
          subtasks: [],
        };
      }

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
          suggestedTools: Array.isArray(s.suggestedTools) ? s.suggestedTools.map(String) : undefined,
        }));

      if (sanitized.length === 0) return fallback;

      const idSet = new Set(sanitized.map((s) => s.id));
      for (const s of sanitized) {
        s.dependsOn = s.dependsOn.filter((d) => idSet.has(d) && d !== s.id);
      }

      const selectedSet = new Set<AmaiAgentId>(sanitized.map((s) => s.agentId));
      if (sanitized.length >= 2) selectedSet.add("planning_agent");
      selectedSet.add("verification_agent");

      return {
        needsTools: true,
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
      ? convertSchemaToGemini(schema.items, false) || { type: Type.STRING }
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
    ? estimateDecodedBase64Bytes(a.contentBase64)
    : Buffer.byteLength(a.content || "", "utf8");
  const ext = (a.filename || "").split(".").pop()?.toLowerCase() || "file";
  const fileType = ([
    "zip",
    "pdf",
    "text",
    "code",
    "json",
    "csv",
    "html",
    "markdown",
    "xml",
    "yaml",
    "sql",
    "svg",
    "document",
    "docx",
    "xlsx",
    "pptx",
    "file",
  ].includes(ext)
    ? ext
    : "file") as any;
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

function resolveStatusFromResult(res: AuteToolResult): AgentEventStatus {
  if (res.success) return "completed";
  if (res.requiresConfirmation) return "requires_approval";
  if (res.errorCode === "CANCELLED") return "cancelled";
  return "failed";
}

function summarizeToolSuccess(toolName: string, res: AuteToolResult): string {
  if (res.idempotentReplay) {
    return `${toolName}: reused idempotent result`;
  }
  if (toolName === "web_search" || toolName === "deep_research") {
    return `Retrieved ${res.sources?.length || res.data?.results?.length || 0} web source(s)`;
  }
  if (toolName === "open_webpage") {
    return `Extracted webpage content${res.data?.title ? ` ("${String(res.data.title).slice(0, 60)}")` : ""}`;
  }
  if (toolName === "run_command") {
    const code = typeof res.data?.exitCode === "number" ? res.data.exitCode : 0;
    const out = String(res.data?.stdout || "").trim();
    return out ? `exit ${code} · ${out.split("\n")[0].slice(0, 80)}` : `exit ${code}`;
  }
  if (toolName === "code_execute_sandbox") {
    return `Passed (exitCode=0, ${res.data?.language || "sandbox"})`;
  }
  if (toolName === "data_analyze_dataset") {
    return `Analyzed ${res.data?.rowCount ?? "?"} rows × ${res.data?.columnCount ?? "?"} columns`;
  }
  if (toolName === "file_generate_document" || toolName === "create_spreadsheet_csv") {
    return `Generated ${res.artifacts?.[0]?.filename || res.data?.file?.filename || "document"}`;
  }
  if (toolName === "file_read_document") {
    return `Read ${res.data?.filename || "document"} (${res.data?.format || "file"})`;
  }
  return `${toolName} succeeded (${res.durationMs}ms)`;
}

async function runDeterministicAgentFallback(params: {
  subtask: AmaiSubtask;
  req: AmaiRunRequest;
  scopedRegistry: ReturnType<typeof buildAgentScopedRegistry>;
  engine: ToolExecutionEngine;
  ctx: AuteToolContext;
  emitCard: (card: AmaiTimelineCard) => void;
  ledger: AmaiToolExecutionRecord[];
  agentName: string;
}): Promise<{
  text: string;
  toolCalls: AmaiSubtaskResult["toolCallsExecuted"];
  artifacts: FileArtifact[];
  sources: WebSource[];
  pluginSources: PluginProvenanceSource[];
  pendingConfirmations: AmaiSubtaskResult["pendingConfirmations"];
}> {
  const { subtask, req, scopedRegistry, engine, ctx, emitCard, ledger, agentName } = params;
  const toolCalls: AmaiSubtaskResult["toolCallsExecuted"] = [];
  const artifacts: FileArtifact[] = [];
  const sources: WebSource[] = [];
  const pluginSources: PluginProvenanceSource[] = [];
  const pendingConfirmations: AmaiSubtaskResult["pendingConfirmations"] = [];

  const runTool = async (toolName: string, args: Record<string, any>) => {
    const toolDef = scopedRegistry.get(toolName);
    if (!toolDef) return null;

    const callId = `fb_${subtask.id}_${toolCalls.length + 1}_${crypto.randomBytes(3).toString("hex")}`;
    const { cardType, eventType } = mapToolToCardCategory(toolDef, toolName, args);
    const tStart = Date.now();

    emitCard({
      id: callId,
      type: eventType,
      cardType,
      source: "tool",
      agentName,
      toolId: toolDef.id,
      toolName,
      title: toolDef.displayName || toolName,
      argsSummary: args,
      status: "running",
      timestamp: tStart,
      startTime: tStart,
      details: { args },
    });

    const res = await engine.execute({ toolNameOrId: toolName, args, ctx, callId });
    const status = resolveStatusFromResult(res);
    const resultSummary = res.success ? summarizeToolSuccess(toolName, res) : res.error;

    toolCalls.push({
      toolId: res.toolId,
      toolName,
      displayName: toolDef.displayName,
      success: res.success,
      handlerExecuted: res.handlerExecuted,
      idempotentReplay: res.idempotentReplay,
      argsSummary: res.argsSummary,
      startedAt: res.startedAt,
      completedAt: res.completedAt,
      durationMs: res.durationMs,
      summary: resultSummary,
      error: res.error,
      errorCode: res.errorCode,
      requiresConfirmation: res.requiresConfirmation,
      confirmationToken: res.confirmationToken,
    });

    ledger.push({
      callId: res.callId,
      toolId: res.toolId,
      toolName: res.toolName,
      displayName: toolDef.displayName,
      agentId: subtask.agentId,
      agentName,
      status: status === "requires_approval" ? "requires_approval" : status === "cancelled" ? "cancelled" : res.success ? "completed" : "failed",
      handlerExecuted: Boolean(res.handlerExecuted),
      idempotentReplay: res.idempotentReplay,
      argsSummary: res.argsSummary,
      startedAt: res.startedAt,
      completedAt: res.completedAt,
      durationMs: res.durationMs,
      resultSummary,
      error: res.error,
      errorCode: res.errorCode,
      requiresConfirmation: res.requiresConfirmation,
      confirmationToken: res.confirmationToken,
    });

    if (res.requiresConfirmation) {
      pendingConfirmations.push({
        toolId: res.toolId,
        toolName,
        displayName: toolDef.displayName,
        confirmationToken: res.confirmationToken,
        reason: res.error || `Explicit authorization required for ${toolName}.`,
        argsSummary: res.argsSummary,
      });
    }
    if (res.artifacts) {
      for (const a of res.artifacts) artifacts.push(toArtifactRecord(a));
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

    const execOutput =
      res.data?.stdout !== undefined || res.data?.stderr !== undefined || res.data?.combinedOutput !== undefined
        ? String(res.data.stdout || res.data.combinedOutput || "")
        : undefined;
    emitCard({
      id: callId,
      type: eventType,
      cardType: res.success || res.requiresConfirmation ? cardType : "error",
      source: "tool",
      hasResult: Boolean(res.handlerExecuted || res.success || res.error),
      ...(execOutput !== undefined ? { output: execOutput } : {}),
      agentName,
      toolId: res.toolId,
      toolName,
      title: toolDef.displayName || toolName,
      handlerExecuted: res.handlerExecuted,
      argsSummary: res.argsSummary,
      status,
      timestamp: res.completedAt,
      startTime: res.startedAt,
      endTime: res.completedAt,
      durationMs: res.durationMs,
      resultSummary,
      error: res.error,
      details: {
        args: res.argsSummary,
        errorCode: res.errorCode,
        handlerExecuted: res.handlerExecuted,
        ...(res.data?.command !== undefined ? { command: res.data.command } : {}),
        ...(res.data?.workdir !== undefined ? { workdir: res.data.workdir } : {}),
        ...(res.data?.exitCode !== undefined ? { exitCode: res.data.exitCode } : {}),
        ...(res.data?.stdout !== undefined ? { stdout: res.data.stdout } : {}),
        ...(res.data?.stderr !== undefined ? { stderr: res.data.stderr } : {}),
      },
    });

    return res;
  };

  if (subtask.agentId === "research_agent") {
    const urlMatch = req.prompt.match(/https?:\/\/[^\s"'<>]+/i);
    if (urlMatch) {
      const page = await runTool("open_webpage", { url: urlMatch[0] });
      return {
        text: page?.success
          ? `Extracted content from ${urlMatch[0]}: ${String(page.data?.textContent || page.data?.title || "").slice(0, 1200)}`
          : `Failed to read ${urlMatch[0]}: ${page?.error || "unavailable"}`,
        toolCalls,
        artifacts,
        sources,
        pluginSources,
        pendingConfirmations,
      };
    }
    const res = await runTool("web_search", { query: req.prompt.slice(0, 200), maxResults: 5 });
    const summary = res?.success
      ? `Found ${res.sources?.length || 0} web source(s) for "${req.prompt.slice(0, 80)}".`
      : `Web search returned error: ${res?.error || "unavailable"}`;
    return { text: summary, toolCalls, artifacts, sources, pluginSources, pendingConfirmations };
  }

  if (subtask.agentId === "file_agent") {
    const docAtt = req.attachments?.find((a) => a.fileId);
    if (docAtt?.fileId) {
      const res = await runTool("file_read_document", { fileId: docAtt.fileId, page: 1 });
      return {
        text: res?.success
          ? `Read ${docAtt.name}: ${JSON.stringify(res.data).slice(0, 1800)}`
          : res?.error || "Document read failed.",
        toolCalls,
        artifacts,
        sources,
        pluginSources,
        pendingConfirmations,
      };
    }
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
    const tabAtt = req.attachments?.find((a) => a.fileId);
    if (tabAtt?.fileId) {
      const res = await runTool("data_analyze_dataset", { fileId: tabAtt.fileId });
      return {
        text: res?.success ? res.data?.markdownReport || JSON.stringify(res.data) : res?.error || "Dataset analysis failed.",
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
        text: res?.success ? res.data?.markdownReport || JSON.stringify(res.data) : res?.error || "Dataset analysis failed.",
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
    const res = await runTool(
      "browser_agent",
      urlMatch ? { action: "navigate", url: urlMatch[0] } : { action: "read" }
    );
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
    const res = await runTool("workspace_list_files", { directory: "." });
    return {
      text: res?.success
        ? `Inspected workspace files (${Array.isArray(res.data?.entries) ? res.data.entries.length : 0} entries).`
        : res?.error || "Workspace inspection completed.",
      toolCalls,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
    };
  }

  return {
    text: `Completed ${agentName} pass for: ${subtask.title}`,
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
  ledger: AmaiToolExecutionRecord[];
  signal?: AbortSignal;
}): Promise<AmaiSubtaskResult> {
  const { subtask, req, baseUserId, isAuthenticated, upstreamResults, memoryContextBlock, emitCard, ledger, signal } =
    params;
  const profile = AMAI_AGENT_PROFILES[subtask.agentId];
  const startedAt = Date.now();

  const baseUserRegistry = createUserScopedRegistry(baseUserId);
  const scopedRegistry = buildAgentScopedRegistry(subtask.agentId, baseUserRegistry);
  const engine = new ToolExecutionEngine(scopedRegistry);

  const confirmationTokens = new Set<string>(req.confirmationTokens || []);
  const confirmedActions = new Set<string>(req.confirmedActions || []);

  const agentCtx: AuteToolContext = {
    userId: baseUserId,
    isAuthenticated,
    conversationId: req.conversationId,
    idempotencyKey: req.idempotencyKey,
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

  // Strictly emit "agent_thinking" card while specialist is planning/reasoning — NEVER emit execution cards prematurely!
  const thinkingCardId = `think_${subtask.id}_${crypto.randomBytes(3).toString("hex")}`;
  emitCard({
    id: thinkingCardId,
    type: "THINKING",
    cardType: "agent_thinking",
    source: "model",
    agentName: profile.name,
    title: subtask.title,
    description: `${profile.role} reasoning on objective`,
    status: "running",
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
      emitCard,
      ledger,
      agentName: profile.name,
    });
    const completedAt = Date.now();
    const status: AgentEventStatus = signal?.aborted
      ? "cancelled"
      : fb.pendingConfirmations.length > 0
      ? "requires_approval"
      : "completed";
    emitCard({
      id: thinkingCardId,
      type: "THINKING",
      cardType: "agent_thinking",
      source: "model",
      agentName: profile.name,
      title: subtask.title,
      status,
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
      status: status === "requires_approval" ? "requires_approval" : status === "cancelled" ? "cancelled" : "completed",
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

  const toolNamesList = availableTools.map((t) => `${t.name} (${t.isReadOnly ? "read" : "write"})`).join(", ");
  const suggestedHint =
    subtask.suggestedTools && subtask.suggestedTools.length > 0
      ? `\nSuggested tools: ${subtask.suggestedTools.join(", ")}`
      : "";

  const contents: any[] = [
    {
      role: "user",
      parts: [
        {
          text: `${profile.systemPrompt}
${memoryContextBlock ? `\n${memoryContextBlock}` : ""}
\nOverall User Request: ${req.prompt}
Your Subtask (${subtask.title}): ${subtask.instruction}${attachmentNotes}${suggestedHint}
Available scoped tools: ${toolNamesList || "none"}
${upstreamText ? `\nContext from upstream agents:\n${upstreamText}` : ""}

Strict rules:
- Use your tools directly via function calling whenever external data, file reading, data analysis, code execution, browser inspection, or plugin actions are needed.
- Never claim a tool executed, a file was read/created, or tests passed unless a real tool call in this session returned ok=true.
- If a tool fails or requires authorization/credentials, report the exact failure honestly.`,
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
            16_000,
            `specialist:${subtask.agentId}:${model}`
          );
          break;
        } catch (err: any) {
          markPlannerModelCooldown(model, err?.message || String(err));
          continue;
        }
      }
      if (!resp) {
        if (signal?.aborted) break;
        const fb = await runDeterministicAgentFallback({
          subtask,
          req,
          scopedRegistry,
          engine,
          ctx: agentCtx,
          emitCard,
          ledger,
          agentName: profile.name,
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
      const textParts = candidateParts
        .filter((p: any) => typeof p.text === "string")
        .map((p: any) => p.text)
        .join("\n");
      if (textParts.trim()) outputText = textParts.trim();

      if (fnCalls.length === 0 || callsUsed >= profile.maxToolCalls) {
        break;
      }

      contents.push({ role: "model", parts: candidateParts });

      const remainingBudget = profile.maxToolCalls - callsUsed;
      const batchCalls = fnCalls.slice(0, remainingBudget);
      callsUsed += batchCalls.length;

      // Emit concise tool_selection card BEFORE starting handler execution
      const selectedNames = batchCalls.map((p: any) => String(p.functionCall?.name || ""));
      emitCard({
        id: `tsel_${subtask.id}_turn${turn}_${crypto.randomBytes(2).toString("hex")}`,
        type: "TOOL_SELECTION",
        cardType: "tool_selection",
        source: "model",
        agentName: profile.name,
        title: `Selected ${selectedNames.length} tool(s): ${selectedNames.join(", ")}`,
        status: "completed",
        timestamp: Date.now(),
        startTime: Date.now(),
        endTime: Date.now(),
        durationMs: 1,
        details: { selectedTools: selectedNames },
      });

      const canRunInParallel =
        batchCalls.length > 1 &&
        batchCalls.every((p: any) => {
          const def = scopedRegistry.get(String(p.functionCall?.name || ""));
          return Boolean(def?.isReadOnly);
        });

      const executeSingleCall = async (part: any, batchIdx: number) => {
        const callName = String(part.functionCall?.name || "");
        const callArgs =
          part.functionCall?.args && typeof part.functionCall.args === "object" ? part.functionCall.args : {};
        const toolDef = scopedRegistry.get(callName);
        const { cardType, eventType } = mapToolToCardCategory(toolDef, callName, callArgs);
        const toolCardId = `tool_${subtask.id}_t${turn}_${batchIdx}_${crypto.randomBytes(3).toString("hex")}`;
        const tStart = Date.now();

        emitCard({
          id: toolCardId,
          type: eventType,
          cardType,
          source: "tool",
          agentName: profile.name,
          toolId: toolDef?.id || callName,
          toolName: callName,
          title: toolDef?.displayName || callName,
          argsSummary: callArgs,
          status: "running",
          timestamp: tStart,
          startTime: tStart,
          details: { args: callArgs },
        });

        const execResult = await engine.execute({
          toolNameOrId: callName,
          args: callArgs,
          ctx: agentCtx,
          callId: toolCardId,
        });

        const status = resolveStatusFromResult(execResult);
        const resultSummary = execResult.success
          ? summarizeToolSuccess(callName, execResult)
          : execResult.error;

        const callRecord = {
          toolId: execResult.toolId,
          toolName: callName,
          displayName: toolDef?.displayName,
          success: execResult.success,
          handlerExecuted: execResult.handlerExecuted,
          idempotentReplay: execResult.idempotentReplay,
          argsSummary: execResult.argsSummary,
          startedAt: execResult.startedAt,
          completedAt: execResult.completedAt,
          durationMs: execResult.durationMs,
          summary: resultSummary,
          error: execResult.error,
          errorCode: execResult.errorCode,
          requiresConfirmation: execResult.requiresConfirmation,
          confirmationToken: execResult.confirmationToken,
        };

        const ledgerRecord: AmaiToolExecutionRecord = {
          callId: execResult.callId,
          toolId: execResult.toolId,
          toolName: execResult.toolName,
          displayName: toolDef?.displayName,
          agentId: subtask.agentId,
          agentName: profile.name,
          status:
            status === "requires_approval"
              ? "requires_approval"
              : status === "cancelled"
              ? "cancelled"
              : execResult.success
              ? "completed"
              : "failed",
          handlerExecuted: Boolean(execResult.handlerExecuted),
          idempotentReplay: execResult.idempotentReplay,
          argsSummary: execResult.argsSummary,
          startedAt: execResult.startedAt,
          completedAt: execResult.completedAt,
          durationMs: execResult.durationMs,
          resultSummary,
          error: execResult.error,
          errorCode: execResult.errorCode,
          requiresConfirmation: execResult.requiresConfirmation,
          confirmationToken: execResult.confirmationToken,
        };

        const execOutput =
          execResult.data?.stdout !== undefined ||
          execResult.data?.stderr !== undefined ||
          execResult.data?.combinedOutput !== undefined
            ? String(execResult.data.stdout || execResult.data.combinedOutput || "")
            : undefined;
        emitCard({
          id: toolCardId,
          type: eventType,
          cardType: execResult.success || execResult.requiresConfirmation ? cardType : "error",
          source: "tool",
          hasResult: Boolean(execResult.handlerExecuted || execResult.success || execResult.error),
          ...(execOutput !== undefined ? { output: execOutput } : {}),
          agentName: profile.name,
          toolId: toolDef?.id || callName,
          toolName: callName,
          title: toolDef?.displayName || callName,
          handlerExecuted: execResult.handlerExecuted,
          argsSummary: execResult.argsSummary,
          status,
          timestamp: execResult.completedAt,
          startTime: execResult.startedAt,
          endTime: execResult.completedAt,
          durationMs: execResult.durationMs,
          resultSummary,
          error: execResult.error,
          details: {
            args: execResult.argsSummary,
            errorCode: execResult.errorCode,
            handlerExecuted: execResult.handlerExecuted,
            idempotentReplay: execResult.idempotentReplay,
            ...(execResult.data?.command !== undefined ? { command: execResult.data.command } : {}),
            ...(execResult.data?.workdir !== undefined ? { workdir: execResult.data.workdir } : {}),
            ...(execResult.data?.exitCode !== undefined ? { exitCode: execResult.data.exitCode } : {}),
            ...(execResult.data?.stdout !== undefined ? { stdout: execResult.data.stdout } : {}),
            ...(execResult.data?.stderr !== undefined ? { stderr: execResult.data.stderr } : {}),
          },
        });

        return { part, callName, toolDef, execResult, callRecord, ledgerRecord };
      };

      const batchOutcomes = canRunInParallel
        ? await Promise.all(batchCalls.map((p: any, i: number) => executeSingleCall(p, i)))
        : await (async () => {
            const out = [];
            for (let i = 0; i < batchCalls.length; i++) {
              if (signal?.aborted) break;
              out.push(await executeSingleCall(batchCalls[i], i));
            }
            return out;
          })();

      const functionResponseParts: any[] = [];
      for (const item of batchOutcomes) {
        const { part, callName, toolDef, execResult, callRecord, ledgerRecord } = item;
        toolCallsExecuted.push(callRecord);
        ledger.push(ledgerRecord);

        if (execResult.requiresConfirmation) {
          pendingConfirmations.push({
            toolId: execResult.toolId,
            toolName: callName,
            displayName: toolDef?.displayName,
            confirmationToken: execResult.confirmationToken,
            reason: execResult.error || `Explicit authorization required for ${callName}.`,
            argsSummary: execResult.argsSummary,
          });
        }
        if (execResult.artifacts) {
          for (const a of execResult.artifacts) artifacts.push(toArtifactRecord(a));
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
        if ((toolDef?.sourceType === "plugin" || toolDef?.sourceType === "mcp") && execResult.success) {
          pluginSources.push({
            id: `psrc_${crypto.randomBytes(4).toString("hex")}`,
            pluginId: toolDef.sourceId || callName.split("_")[0],
            pluginName: toolDef.displayName.split(":")[0] || callName,
            toolName: callName,
            title: `${toolDef.displayName} result`,
            timestamp: Date.now(),
          });
        }

        functionResponseParts.push({
          functionResponse: {
            ...(part.functionCall?.id ? { id: part.functionCall.id } : {}),
            name: callName,
            response: execResult.success
              ? { ok: true, data: execResult.data }
              : {
                  ok: false,
                  error: execResult.error,
                  errorCode: execResult.errorCode,
                  requiresConfirmation: execResult.requiresConfirmation,
                  confirmationToken: execResult.confirmationToken,
                },
          },
        });
      }

      if (functionResponseParts.length > 0) {
        contents.push({ role: "user", parts: functionResponseParts });
      }
      if (signal?.aborted) break;
    }

    const completedAt = Date.now();
    const subtaskStatus: AmaiSubtaskResult["status"] = signal?.aborted
      ? "cancelled"
      : pendingConfirmations.length > 0 && !toolCallsExecuted.some((c) => c.success)
      ? "requires_approval"
      : toolCallsExecuted.length > 0 && toolCallsExecuted.every((c) => !c.success && !c.requiresConfirmation)
      ? "failed"
      : "completed";

    emitCard({
      id: thinkingCardId,
      type: "THINKING",
      cardType: "agent_thinking",
      source: "model",
      agentName: profile.name,
      title: subtask.title,
      status:
        subtaskStatus === "requires_approval"
          ? "requires_approval"
          : subtaskStatus === "cancelled"
          ? "cancelled"
          : subtaskStatus === "failed"
          ? "failed"
          : "completed",
      timestamp: completedAt,
      startTime: startedAt,
      endTime: completedAt,
      durationMs: Math.max(1, completedAt - startedAt),
      resultSummary: (outputText || `Completed ${toolCallsExecuted.length} tool call(s)`).slice(0, 200),
      error:
        subtaskStatus === "failed"
          ? toolCallsExecuted.find((c) => c.error)?.error
          : undefined,
    });

    return {
      subtaskId: subtask.id,
      agentId: subtask.agentId,
      agentName: profile.name,
      title: subtask.title,
      status: subtaskStatus,
      outputText:
        outputText ||
        (toolCallsExecuted.length > 0
          ? toolCallsExecuted
              .map((c) =>
                c.success ? `${c.toolName}: ${c.summary || "succeeded"}` : `${c.toolName} failed: ${c.error}`
              )
              .join("\n")
          : `No tool calls executed for ${subtask.title}.`),
      toolCallsExecuted,
      artifacts,
      sources,
      pluginSources,
      pendingConfirmations,
      durationMs: Math.max(1, completedAt - startedAt),
      ...(subtaskStatus === "failed"
        ? { error: toolCallsExecuted.find((c) => c.error)?.error || "All tool calls failed." }
        : {}),
    };
  } catch (err: any) {
    const completedAt = Date.now();
    const isCancelled = Boolean(signal?.aborted) || String(err?.message || "").includes("aborted");
    emitCard({
      id: thinkingCardId,
      type: "THINKING",
      cardType: isCancelled ? "agent_thinking" : "error",
      source: "model",
      agentName: profile.name,
      title: subtask.title,
      status: isCancelled ? "cancelled" : "failed",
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
      status: isCancelled ? "cancelled" : "failed",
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
    const errText = failed[0].error || "";
    const isUnrecoverableAuthOrMissing = /AUTH_REQUIRED|is not connected|not configured|BROWSER_RUNTIME_UNAVAILABLE|Permission/i.test(
      errText
    );
    return {
      hasConflict: !isUnrecoverableAuthOrMissing,
      summary: `${failed.map((f) => f.agentName).join(", ")} reported failure: ${errText || "unknown error"}.`,
      conflictingSubtaskIds: failed.map((f) => f.subtaskId),
      recommendedReworkAgent: isUnrecoverableAuthOrMissing ? undefined : failed[0].agentId,
      recommendedReworkInstruction: isUnrecoverableAuthOrMissing
        ? undefined
        : `Retry or adjust parameters to resolve error: ${errText}`,
    };
  }
  return {
    hasConflict: false,
    conflictingSubtaskIds: [],
  };
}

async function verifyAmaiExecution(params: {
  artifacts: FileArtifact[];
  sources: WebSource[];
  ledger: AmaiToolExecutionRecord[];
  subtaskResults: AmaiSubtaskResult[];
  pendingConfirmations: AmaiRunResponse["pendingConfirmations"];
}): Promise<{
  passed: boolean;
  summary: string;
  details: Record<string, any>;
}> {
  const { artifacts, sources, ledger, subtaskResults, pendingConfirmations } = params;
  const verifiedArtifacts: string[] = [];
  const invalidArtifacts: Array<{ name: string; issue: string }> = [];

  for (const art of artifacts) {
    let buf: Buffer | null = null;
    try {
      const rawContent = String(art.content || "");
      const isBase64 = rawContent.startsWith("__base64__:");
      buf = isBase64
        ? Buffer.from(rawContent.slice("__base64__:".length), "base64")
        : Buffer.from(rawContent, "utf8");

      if (buf.length === 0) {
        invalidArtifacts.push({ name: art.name, issue: "Empty artifact buffer (0 bytes)" });
        continue;
      }

      const lowerName = art.name.toLowerCase();
      if (lowerName.endsWith(".json")) {
        JSON.parse(buf.toString("utf8"));
      } else if (lowerName.endsWith(".pdf")) {
        if (!buf.subarray(0, 5).toString("latin1").startsWith("%PDF-")) {
          invalidArtifacts.push({ name: art.name, issue: "Missing %PDF- header" });
          continue;
        }
      } else if (lowerName.endsWith(".xlsx")) {
        const excelMod: any = await import("exceljs");
        const ExcelJS = excelMod.default || excelMod;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buf as any);
        if (wb.worksheets.length === 0) {
          invalidArtifacts.push({ name: art.name, issue: "XLSX contains zero worksheets" });
          continue;
        }
      } else if (lowerName.endsWith(".docx") || lowerName.endsWith(".pptx") || lowerName.endsWith(".zip")) {
        const zip = await JSZip.loadAsync(buf);
        if (Object.keys(zip.files).length === 0) {
          invalidArtifacts.push({ name: art.name, issue: "Empty archive container" });
          continue;
        }
      }
      verifiedArtifacts.push(art.name);
    } catch (err: any) {
      invalidArtifacts.push({ name: art.name, issue: err?.message || "Corrupt artifact" });
    } finally {
      buf = null;
    }
  }

  const verifiedUrls = sources.filter((s) => /^https?:\/\//i.test(s.url)).length;
  const executedTools = ledger.filter((r) => r.handlerExecuted);
  const succeededTools = ledger.filter((r) => r.status === "completed").length;
  const failedTools = ledger.filter((r) => r.status === "failed").length;
  const completedSubtasks = subtaskResults.filter((r) => r.status === "completed").length;

  const parts: string[] = [
    `Verified ${completedSubtasks}/${subtaskResults.length} subtask(s)`,
    `${succeededTools}/${ledger.length} tool call(s) succeeded (${executedTools.length} real backend handler(s) executed)`,
  ];
  if (verifiedUrls > 0) parts.push(`${verifiedUrls} web source(s) checked`);
  if (verifiedArtifacts.length > 0) parts.push(`${verifiedArtifacts.length} artifact(s) integrity-verified`);
  if (invalidArtifacts.length > 0) parts.push(`WARNING: ${invalidArtifacts.length} corrupt artifact(s)`);
  if (failedTools > 0) parts.push(`${failedTools} tool error(s) recorded`);
  if (pendingConfirmations.length > 0) {
    parts.push(`awaiting user confirmation for: ${pendingConfirmations.map((c) => c.toolName).join(", ")}`);
  }

  return {
    passed: invalidArtifacts.length === 0 && (failedTools === 0 || succeededTools > 0),
    summary: parts.join(" · ") + ".",
    details: {
      completedSubtasks,
      totalSubtasks: subtaskResults.length,
      executedHandlers: executedTools.length,
      succeededTools,
      failedTools,
      verifiedUrls,
      verifiedArtifacts,
      invalidArtifacts,
      pendingApprovals: pendingConfirmations.map((c) => c.toolName),
    },
  };
}

async function streamSynthesisText(params: {
  ai: GoogleGenAI | null;
  promptText: string;
  fallbackText: string;
  signal?: AbortSignal;
  onTextDelta?: (delta: string, fullText: string) => void;
  onModelEvent?: (ev: {
    id: string;
    status: "running" | "completed" | "failed";
    modelId: string;
    initialModelId: string;
    fallbackUsed: boolean;
    startTime: number;
    endTime?: number;
    error?: string;
  }) => void;
}): Promise<string> {
  const { ai, promptText, fallbackText, signal, onTextDelta, onModelEvent } = params;
  if (!ai) {
    if (fallbackText) onTextDelta?.(fallbackText, fallbackText);
    return fallbackText;
  }

  const models = getHealthyPlannerModels();
  const initialModelId = models[0] || "gemini-3.1-flash-lite";
  const callId = `model_synth_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const startTime = Date.now();
  onModelEvent?.({
    id: callId,
    status: "running",
    modelId: initialModelId,
    initialModelId,
    fallbackUsed: false,
    startTime,
  });

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    if (signal?.aborted) break;
    try {
      const stream = await withTimeout(
        ai.models.generateContentStream({
          model,
          contents: [{ role: "user", parts: [{ text: promptText }] }],
        }),
        20_000,
        `synthesis_stream:${model}`
      );
      let fullText = "";
      for await (const chunk of stream) {
        if (signal?.aborted) break;
        const delta = typeof chunk?.text === "string" ? chunk.text : "";
        if (delta) {
          fullText += delta;
          onTextDelta?.(delta, fullText);
        }
      }
      if (fullText.trim()) {
        onModelEvent?.({
          id: callId,
          status: "completed",
          modelId: model,
          initialModelId,
          fallbackUsed: i > 0,
          startTime,
          endTime: Date.now(),
        });
        return fullText.trim();
      }
    } catch (err: any) {
      markPlannerModelCooldown(model, err?.message || String(err));
      if (i === models.length - 1) {
        onModelEvent?.({
          id: callId,
          status: "failed",
          modelId: model,
          initialModelId,
          fallbackUsed: i > 0,
          startTime,
          endTime: Date.now(),
          error: err?.message || String(err),
        });
      }
      continue;
    }
  }

  onModelEvent?.({
    id: callId,
    status: "failed",
    modelId: initialModelId,
    initialModelId,
    fallbackUsed: models.length > 1,
    startTime,
    endTime: Date.now(),
    error: "Model returned no text",
  });
  if (fallbackText) onTextDelta?.(fallbackText, fallbackText);
  return fallbackText;
}

export async function runAmaiOrchestration(params: {
  userId: string;
  isAuthenticated: boolean;
  request: AmaiRunRequest;
  onTimelineCard?: (card: AmaiTimelineCard) => void;
  onTextDelta?: (delta: string, fullText: string) => void;
  onRunStarted?: (info: { runId: string; idempotencyKey?: string }) => void;
  signal?: AbortSignal;
}): Promise<AmaiRunResponse> {
  const { userId, isAuthenticated, signal } = params;
  const idempotencyKey = params.request.idempotencyKey?.trim() || undefined;
  const hasApprovalResume = Boolean(
    params.request.confirmationTokens?.length || params.request.confirmedActions?.length
  );

  // Deduplicate exact repeat / disconnected retry via idempotencyKey
  if (idempotencyKey && !hasApprovalResume) {
    const existing = await findAmaiRunByIdempotencyKey(userId, idempotencyKey);
    if (existing) {
      if (existing.status === "completed" && existing.response) {
        params.onRunStarted?.({ runId: existing.runId, idempotencyKey });
        for (const card of existing.response.timelineCards) {
          params.onTimelineCard?.(card);
        }
        if (existing.response.finalResponse) {
          params.onTextDelta?.(existing.response.finalResponse, existing.response.finalResponse);
        }
        return { ...existing.response, replayed: true };
      }
      const inflight = inFlightRuns.get(existing.runId);
      if (inflight) {
        params.onRunStarted?.({ runId: existing.runId, idempotencyKey });
        const settled = await inflight;
        return { ...settled, replayed: true };
      }
    }
  }

  const runId = `amai_${crypto.randomBytes(6).toString("hex")}`;
  const runStart = Date.now();
  const runController = registerRunController(runId, userId, signal);
  const effectiveSignal = runController.signal;

  params.onRunStarted?.({ runId, idempotencyKey });

  const executeRun = async (): Promise<AmaiRunResponse> => {
    const timelineCards: AmaiTimelineCard[] = [];
    const toolExecutionLedger: AmaiToolExecutionRecord[] = [];
    let streamedText = "";

    const persistProgress = async (
      status: AmaiPersistedRunRecord["status"],
      extra?: Partial<AmaiPersistedRunRecord>
    ) => {
      await saveAmaiRunRecord({
        runId,
        userId,
        idempotencyKey,
        conversationId: params.request.conversationId,
        promptPreview: params.request.prompt.slice(0, 200),
        status,
        startedAt: runStart,
        updatedAt: Date.now(),
        timelineCards,
        toolExecutionLedger,
        streamedText,
        ...extra,
      });
    };

    const emitCard = (card: AmaiTimelineCard) => {
      const idx = timelineCards.findIndex((c) => c.id === card.id);
      if (idx >= 0) {
        timelineCards[idx] = card;
      } else {
        timelineCards.push(card);
      }
      params.onTimelineCard?.(card);
    };

    try {
      // 0. Hydrate user-scoped capabilities + ingest inline attachments into vault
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

      const attStart = Date.now();
      const rawAtts = Array.isArray(params.request.attachments) ? params.request.attachments : [];
      const ingestedAttachments = await ingestRunAttachments(userId, isAuthenticated, params.request.attachments);
      if (rawAtts.length > 0) {
        const attEnd = Date.now();
        for (let i = 0; i < ingestedAttachments.length; i++) {
          const att = ingestedAttachments[i];
          const isImg = String(att.type || "").startsWith("image/");
          const isDoc = /pdf|word|text|csv|json/i.test(String(att.type || att.name || ""));
          emitCard({
            id: `att_${runId}_${i}`,
            type: "ATTACHMENT_PROCESSING",
            cardType: "file_reading",
            source: "system",
            agentName: "Attachment Pipeline",
            title: isImg ? "Analysed image" : isDoc ? "Read document" : "Processed attachment",
            handlerExecuted: Boolean(att.fileId || att.dataUrl),
            hasResult: Boolean(att.fileId || att.dataUrl),
            argsSummary: { fileName: att.name, mimeType: att.type },
            resultSummary: att.fileId ? "Stored in workspace" : "Sent to model",
            status: "completed",
            timestamp: attEnd,
            startTime: attStart,
            endTime: attEnd,
            durationMs: Math.max(1, attEnd - attStart),
          });
        }
      }
      const request: AmaiRunRequest = {
        ...params.request,
        attachments: ingestedAttachments,
      };

      const userRegistry = createUserScopedRegistry(userId);
      const discoveryCtx: AuteToolContext = {
        userId,
        isAuthenticated,
        conversationId: request.conversationId,
        idempotencyKey,
        grantedPermissions: ["*"],
      };
      const toolDescriptors = await userRegistry.describeForContext(discoveryCtx);
      const toolCatalogSummary = toolDescriptors
        .map((t) => `- ${t.name} [${t.sourceType}:${t.availability.status}]: ${t.description.slice(0, 90)}`)
        .join("\n");

      const memStart = Date.now();
      const memContext = buildRelevantMemoryContext(userId, request.prompt, {
        memoriesEnabled: request.memoriesEnabled,
        isTemporaryChat: request.isTemporaryChat,
        isUnpersonalized: request.isUnpersonalized,
        projectId: request.projectId,
        limit: 6,
      });
      const isFirstTurnInChat =
        !Array.isArray(request.history) ||
        request.history.filter((m) => m.role === "user").length === 0;
      if (memContext.enabled && isFirstTurnInChat && !request.isUnpersonalized) {
        const memEnd = Date.now();
        const memCount = Array.isArray(memContext.memories) ? memContext.memories.length : 0;
        const memLabel = memCount > 0 ? "Recalled memories" : "Checked memories";
        emitCard({
          id: `mem_${runId}`,
          type: "MEMORY_RETRIEVAL",
          cardType: "tool_execution",
          source: "system",
          agentName: "Memory Engine",
          title: memLabel,
          handlerExecuted: true,
          hasResult: true,
          resultSummary: memLabel,
          status: "completed",
          timestamp: memEnd,
          startTime: memStart,
          endTime: memEnd,
          durationMs: Math.max(1, memEnd - memStart),
        });
      }

      const emitSynthModelEvent = (ev: {
        id: string;
        status: "running" | "completed" | "failed";
        modelId: string;
        initialModelId: string;
        fallbackUsed: boolean;
        startTime: number;
        endTime?: number;
        error?: string;
      }) => {
        const usedAstra = resolveAdiAstraPublicByProviderModel(ev.modelId);
        const initAstra = resolveAdiAstraPublicByProviderModel(ev.initialModelId);
        const displayName = usedAstra?.displayName || "Adi Astra";
        const publicId = usedAstra?.publicId || "adi-astra-flux";
        const initPublicId = initAstra?.publicId || publicId;
        emitCard({
          id: ev.id,
          type: "MODEL_CALL",
          cardType: ev.status === "failed" ? "error" : "tool_execution",
          source: "system",
          agentName: "Model Router",
          title: displayName,
          handlerExecuted: ev.status !== "running",
          hasResult: ev.status !== "running",
          argsSummary: {
            modelId: publicId,
            modelPublicId: publicId,
            displayName,
            initialModelId: initPublicId,
            engine: "adi_ai",
            fallbackUsed: ev.fallbackUsed,
            thinkingMode: request.mode === "agent" ? "deep" : "auto",
            isDeepThinking: request.mode === "agent",
          },
          details: {
            modelId: publicId,
            modelPublicId: publicId,
            displayName,
            initialModelId: initPublicId,
            engine: "adi_ai",
            fallbackUsed: ev.fallbackUsed,
            thinkingMode: request.mode === "agent" ? "deep" : "auto",
            isDeepThinking: request.mode === "agent",
          },
          resultSummary:
            ev.status === "completed"
              ? ev.fallbackUsed
                ? `${displayName} (fallback)`
                : displayName
              : ev.error,
          status: ev.status,
          timestamp: ev.endTime || ev.startTime,
          startTime: ev.startTime,
          endTime: ev.endTime,
          durationMs: ev.endTime ? Math.max(1, ev.endTime - ev.startTime) : undefined,
          error: ev.error,
        });
      };

      await persistProgress("running");

      // 1. Supervisor Planning Card (only emit/keep active planning card cleanly)
      const planCardId = `plan_${runId}`;
      const planStart = Date.now();
      emitCard({
        id: planCardId,
        type: "PLANNING",
        cardType: "agent_planning",
        source: "model",
        agentName: "Supervisor Agent",
        title: "Analyzing request & checking tool requirements",
        status: "running",
        timestamp: planStart,
        startTime: planStart,
      });

      const plan = await planWithSupervisorLlm(request, userRegistry, toolCatalogSummary, effectiveSignal);
      const planEnd = Date.now();

      if (!plan.needsTools || plan.subtasks.length === 0) {
        emitCard({
          id: planCardId,
          type: "PLANNING",
          cardType: "agent_planning",
          source: "model",
          agentName: "Supervisor Agent",
          title: "Direct response (no external tools required)",
          status: effectiveSignal.aborted ? "cancelled" : "completed",
          timestamp: planEnd,
          startTime: planStart,
          endTime: planEnd,
          durationMs: Math.max(1, planEnd - planStart),
          resultSummary: plan.selectionRationale,
        });

        const ai = createAiClient();
        const historyBlock =
          request.history && request.history.length > 0
            ? `\nRecent conversation:\n${request.history
                .slice(-6)
                .map((h) => `${h.role}: ${h.content.slice(0, 600)}`)
                .join("\n")}\n`
            : "";

        const directPrompt = `You are Adi AI. Answer the user's request clearly and accurately without claiming any external tools or files were accessed.${
          memContext.enabled && memContext.contextBlock ? `\n${memContext.contextBlock}` : ""
        }${historyBlock}\nUser: ${request.prompt}`;

        const finalResponse = await streamSynthesisText({
          ai,
          promptText: directPrompt,
          fallbackText: "I am ready to help. Please clarify or provide details for your request.",
          signal: effectiveSignal,
          onModelEvent: emitSynthModelEvent,
          onTextDelta: (delta, full) => {
            streamedText = full;
            params.onTextDelta?.(delta, full);
          },
        });

        const runStatus: AmaiRunResponse["runStatus"] = effectiveSignal.aborted ? "cancelled" : "completed";
        const responseObj: AmaiRunResponse = {
          runId,
          idempotencyKey,
          runStatus,
          needsTools: false,
          selectedAgents: [],
          selectionRationale: plan.selectionRationale,
          plan: [],
          subtaskResults: [],
          toolExecutionLedger: [],
          conflictsDetected: [],
          verificationSummary: "Direct conversational response; no tools invoked.",
          finalResponse,
          artifacts: [],
          sources: [],
          pluginSources: [],
          timelineCards,
          pendingConfirmations: [],
          durationMs: Math.max(1, Date.now() - runStart),
        };
        await persistProgress(runStatus, { completedAt: Date.now(), response: responseObj });
        return responseObj;
      }

      emitCard({
        id: planCardId,
        type: "PLANNING",
        cardType: "agent_planning",
        source: "model",
        agentName: "Supervisor Agent",
        title: `Planned ${plan.subtasks.length} subtask(s)`,
        status: effectiveSignal.aborted ? "cancelled" : "completed",
        timestamp: planEnd,
        startTime: planStart,
        endTime: planEnd,
        durationMs: Math.max(1, planEnd - planStart),
        resultSummary: plan.selectionRationale,
        details: { subtasks: plan.subtasks.map((s) => ({ id: s.id, agentId: s.agentId, dependsOn: s.dependsOn })) },
      });

      // 2. Agent Selection Card
      emitCard({
        id: `sel_${runId}`,
        type: "TOOL_SELECTION",
        cardType: "agent_selection",
        source: "model",
        agentName: "Supervisor Agent",
        title: `Selected ${plan.selectedAgents.length} specialist agent(s)`,
        description: plan.selectedAgents.map((id) => AMAI_AGENT_PROFILES[id].name).join(", "),
        status: effectiveSignal.aborted ? "cancelled" : "completed",
        timestamp: Date.now(),
        startTime: planEnd,
        endTime: Date.now(),
        durationMs: 1,
        resultSummary: plan.selectionRationale,
        details: { selectedAgents: plan.selectedAgents },
      });

      // 3. Wave DAG Execution
      const completedMap = new Map<string, AmaiSubtaskResult>();
      const remaining = [...plan.subtasks];

      while (remaining.length > 0) {
        if (effectiveSignal.aborted) break;
        const completedIds = new Set(completedMap.keys());
        const runnable = remaining.filter((s) => s.dependsOn.every((dep) => completedIds.has(dep)));
        const batch = runnable.length > 0 ? runnable : [remaining[0]];
        for (const item of batch) {
          const idx = remaining.indexOf(item);
          if (idx >= 0) remaining.splice(idx, 1);
        }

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
              ledger: toolExecutionLedger,
              signal: effectiveSignal,
            })
          )
        );

        for (const res of waveResults) {
          completedMap.set(res.subtaskId, res);
        }
        await persistProgress("running");
      }

      const subtaskResults = Array.from(completedMap.values());

      // 4. Conflict Detection & Bounded Rework
      const conflictsDetected: AmaiConflictReport[] = [];
      const conflict = detectConflictsDeterministic(subtaskResults);
      if (!effectiveSignal.aborted && conflict.hasConflict && conflict.recommendedReworkAgent) {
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
          ledger: toolExecutionLedger,
          signal: effectiveSignal,
        });
        subtaskResults.push(reworkRes);
      }

      const allArtifacts = subtaskResults.flatMap((r) => r.artifacts);
      const allSources = subtaskResults.flatMap((r) => r.sources);
      const allPluginSources = subtaskResults.flatMap((r) => r.pluginSources);
      const allPendingConfirmations = subtaskResults.flatMap((r) => r.pendingConfirmations);

      // 5. Real Programmatic Verification Gate
      const verifyStart = Date.now();
      const verifyCardId = `verify_${runId}`;
      emitCard({
        id: verifyCardId,
        type: "VERIFICATION",
        cardType: "verification",
        source: "model",
        agentName: "Verification Agent",
        title: "Auditing tool executions, artifacts & provenance",
        status: "running",
        timestamp: verifyStart,
        startTime: verifyStart,
      });

      const verifyReport = await verifyAmaiExecution({
        artifacts: allArtifacts,
        sources: allSources,
        ledger: toolExecutionLedger,
        subtaskResults,
        pendingConfirmations: allPendingConfirmations,
      });

      const verifyEnd = Date.now();
      emitCard({
        id: verifyCardId,
        type: "VERIFICATION",
        cardType: verifyReport.passed ? "verification" : "error",
        source: "model",
        agentName: "Verification Agent",
        title: verifyReport.passed ? "Verification completed" : "Verification flagged issues",
        status: effectiveSignal.aborted
          ? "cancelled"
          : allPendingConfirmations.length > 0
          ? "requires_approval"
          : verifyReport.passed
          ? "completed"
          : "failed",
        timestamp: verifyEnd,
        startTime: verifyStart,
        endTime: verifyEnd,
        durationMs: Math.max(1, verifyEnd - verifyStart),
        resultSummary: verifyReport.summary,
        details: verifyReport.details,
      });

      // 6. Unified Streamed Response Synthesis
      const outputsDigest = subtaskResults
        .map((r) => `## ${r.agentName} — ${r.title} [${r.status}]\n${r.outputText}`)
        .join("\n\n");

      const ledgerDigest =
        toolExecutionLedger.length > 0
          ? toolExecutionLedger
              .map(
                (r) =>
                  `- ${r.toolName} [${r.status}, handlerExecuted=${r.handlerExecuted}, ${r.durationMs}ms]: ${
                    r.resultSummary || r.error || ""
                  }`
              )
              .join("\n")
          : "No tool calls executed.";

      const ai = createAiClient();
      const synthPrompt = `You are the Adi Multi-Agent Intelligence (AMAI) Central Supervisor.
Synthesize ONE accurate, well-structured Markdown response based STRICTLY on the verified tool ledger and specialist outputs below.
STRICT HONESTY RULES:
- Cite real source URLs or artifacts returned by the tools. Never invent metrics, URLs, test results, or completed actions.
- Only claim an action was completed if it appears with status="completed" and handlerExecuted=true in the Tool Execution Ledger.
- If a tool failed, requires authentication/credentials, or awaits user approval, clearly and plainly state what happened and what is required.

User Request: ${request.prompt}

Tool Execution Ledger (Ground Truth):
${ledgerDigest}

Specialist Outputs:
${outputsDigest.slice(0, 22000)}

Verification Report: ${verifyReport.summary}
${allArtifacts.length > 0 ? `\nGenerated Artifacts: ${allArtifacts.map((a) => `${a.name} (${a.mimeType})`).join(", ")}` : ""}
${allPendingConfirmations.length > 0 ? `\nPending Confirmations: ${JSON.stringify(allPendingConfirmations)}` : ""}`;

      const deterministicFallback = [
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
        `> ${verifyReport.summary}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const finalResponse = await streamSynthesisText({
        ai,
        promptText: synthPrompt,
        fallbackText: deterministicFallback,
        signal: effectiveSignal,
        onModelEvent: emitSynthModelEvent,
        onTextDelta: (delta, full) => {
          streamedText = full;
          params.onTextDelta?.(delta, full);
        },
      });

      const runStatus: AmaiRunResponse["runStatus"] = effectiveSignal.aborted
        ? "cancelled"
        : allPendingConfirmations.length > 0
        ? "requires_approval"
        : subtaskResults.length > 0 && subtaskResults.every((r) => r.status === "failed")
        ? "failed"
        : "completed";

      const responseObj: AmaiRunResponse = {
        runId,
        idempotencyKey,
        runStatus,
        needsTools: true,
        selectedAgents: plan.selectedAgents,
        selectionRationale: plan.selectionRationale,
        plan: plan.subtasks,
        subtaskResults,
        toolExecutionLedger,
        conflictsDetected,
        verificationSummary: verifyReport.summary,
        finalResponse,
        artifacts: allArtifacts,
        sources: allSources,
        pluginSources: allPluginSources,
        timelineCards,
        pendingConfirmations: allPendingConfirmations,
        durationMs: Math.max(1, Date.now() - runStart),
      };

      await persistProgress(runStatus, {
        completedAt: Date.now(),
        response: responseObj,
      });

      return responseObj;
    } catch (err: any) {
      const errStatus = effectiveSignal.aborted ? "cancelled" : "failed";
      await persistProgress(errStatus, {
        completedAt: Date.now(),
        error: err?.message || "AMAI run failed.",
      }).catch(() => {});
      throw err;
    } finally {
      unregisterRunController(runId);
      inFlightRuns.delete(runId);
    }
  };

  const promise = executeRun();
  inFlightRuns.set(runId, promise);
  return await promise;
}
