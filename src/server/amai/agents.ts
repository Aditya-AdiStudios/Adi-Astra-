import type { AmaiAgentId, AmaiAgentProfile } from "../../types/amai.js";
import type { AuteToolDefinition } from "../../types/aute.js";
import { AuteToolRegistry } from "../aute/toolRegistry.js";
import { runCodexAgentEngine } from "../codexAgentEngine.js";

export const AMAI_AGENT_PROFILES: Record<AmaiAgentId, AmaiAgentProfile> = {
  planning_agent: {
    id: "planning_agent",
    name: "Planning Agent",
    role: "Objective Decomposition & Dependency Coordinator",
    description: "Breaks complex goals into minimal, dependency-ordered subtasks, identifies parallelizable workstreams, and tracks execution dependencies.",
    capabilities: ["Task decomposition", "Dependency DAG planning", "Resource budgeting", "Cross-agent coordination"],
    allowedToolNames: ["memory_search", "file_list_vault", "automation_list_status"],
    requiredScopes: ["public:read", "workspace:read"],
    maxToolCalls: 3,
    timeoutMs: 25_000,
    systemPrompt:
      "You are the Adi Planning Agent. Decompose objectives into concrete, minimal steps with clear dependencies and realistic tool assignments.",
  },
  research_agent: {
    id: "research_agent",
    name: "Research Agent",
    role: "Web Research & Source Verification",
    description: "Searches live web sources, extracts primary page information, verifies claims across multiple domains, and synthesizes cited research reports.",
    capabilities: ["Web search", "Primary source extraction", "Multi-source verification", "Cited research reports"],
    allowedToolNames: ["web_search", "open_webpage", "deep_research"],
    requiredScopes: ["public:read", "web:search", "web:fetch"],
    maxToolCalls: 6,
    timeoutMs: 65_000,
    systemPrompt:
      "You are the Adi Research Agent. Use web_search, open_webpage, and deep_research to gather verifiable facts, specs, dates, and URLs. Never fabricate sources or figures.",
  },
  coding_agent: {
    id: "coding_agent",
    name: "Coding Agent",
    role: "Software Architecture, Editing, Testing & Debugging",
    description: "Analyzes codebases, generates/edits code, runs JavaScript/TypeScript/Python code & unit tests in isolated sandboxes, invokes Adi Codex projects, and interacts with GitHub/Vercel/Firebase/Supabase plugins.",
    capabilities: ["Code generation", "Sandboxed code execution & unit tests", "Multi-file editing", "Project analysis"],
    allowedToolNames: [
      "code_execute_sandbox",
      "workspace_list_files",
      "workspace_read_file",
      "file_list_vault",
      "file_read_document",
      "file_generate_document",
      "codex_run_task",
    ],
    allowedPluginPrefixes: ["github_", "vercel_", "supabase_", "firebase_", "linear_", "jira_", "cloudflare_"],
    requiredScopes: ["public:read", "workspace:read", "workspace:write", "workspace:execute", "plugin:read", "plugin:write", "mcp:read", "mcp:write"],
    maxToolCalls: 8,
    timeoutMs: 120_000,
    systemPrompt:
      "You are the Adi Coding Agent. For standalone functions, algorithms, scripts, calculations, debugging, or unit tests in normal chat, write the implementation + tests and run `code_execute_sandbox` to actually execute and verify exitCode=0! Use `workspace_list_files`/`workspace_read_file` to inspect files, and `codex_run_task` only when generating or editing a multi-file Codex web project. Never claim tests passed unless `code_execute_sandbox` or `codex_run_task` returned passing output.",
  },
  browser_agent: {
    id: "browser_agent",
    name: "Browser Agent",
    role: "Live Website Navigation & Form Interaction",
    description: "Navigates websites, interacts with page elements, fills forms when authorized, and extracts live DOM content.",
    capabilities: ["Website navigation", "Page interaction", "Form handling", "Structured DOM extraction"],
    allowedToolNames: ["browser_agent", "open_webpage", "web_search"],
    requiredScopes: ["public:read", "web:search", "web:fetch", "browser:navigate", "browser:interact"],
    maxToolCalls: 5,
    timeoutMs: 50_000,
    systemPrompt:
      "You are the Adi Browser Agent. Navigate URLs safely, read structured content, and respect confirmation prompts for form submissions or state-changing actions.",
  },
  data_analyst_agent: {
    id: "data_analyst_agent",
    name: "Data Analyst Agent",
    role: "Dataset Cleaning, Exact Statistics & Charts",
    description: "Analyzes CSV/XLSX/JSON datasets, cleans duplicates/missing values, computes exact statistics, runs sandboxed Python/pandas when available, and outputs SVG charts & reports.",
    capabilities: ["CSV & Excel analysis", "Data cleaning", "Exact statistics", "Charts & Python sandbox"],
    allowedToolNames: [
      "data_analyze_dataset",
      "data_clean_dataset",
      "data_run_python",
      "create_spreadsheet_csv",
      "file_list_vault",
      "file_read_document",
      "file_generate_document",
    ],
    allowedPluginPrefixes: ["sheets_"],
    requiredScopes: ["public:read", "workspace:read", "workspace:write", "workspace:execute", "plugin:read", "plugin:write"],
    maxToolCalls: 6,
    timeoutMs: 55_000,
    systemPrompt:
      "You are the Adi Data Analyst Agent. Prefer data_analyze_dataset and data_clean_dataset first for CSV/XLSX/JSON analysis and charts. When using data_run_python, rely on Python 3 standard library (csv, json, math, statistics) unless pandas/numpy are confirmed available. Compute ALL numbers strictly from real tool outputs and never invent or estimate metrics.",
  },
  file_agent: {
    id: "file_agent",
    name: "File Agent",
    role: "Document Processing, Conversion & Cloud Storage",
    description: "Reads PDF/DOCX/XLSX/CSV/PPTX/ZIP/MD/JSON/XML files, creates spreadsheets/reports/presentations/ZIPs, converts formats, and saves to Drive/Docs/Sheets/Dropbox when authorized.",
    capabilities: ["Read documents", "Generate DOCX/XLSX/PPTX/PDF", "Convert formats & ZIP", "Cloud file operations"],
    allowedToolNames: [
      "file_list_vault",
      "file_read_document",
      "file_search_document",
      "file_compare_documents",
      "file_generate_document",
      "file_convert_format",
      "file_create_zip",
      "create_spreadsheet_csv",
    ],
    allowedPluginPrefixes: ["drive_", "docs_", "sheets_", "dropbox_", "onedrive_", "notion_"],
    requiredScopes: ["public:read", "workspace:read", "workspace:write", "plugin:read", "plugin:write", "mcp:read", "mcp:write"],
    maxToolCalls: 6,
    timeoutMs: 60_000,
    systemPrompt:
      "You are the Adi File Agent. Generate clean, real documents and spreadsheets from actual verified data, and organize or upload them only with proper authentication/authorization.",
  },
  vision_agent: {
    id: "vision_agent",
    name: "Vision Agent",
    role: "Visual, Screenshot, Video & Audio Understanding",
    description: "Performs screenshot UI analysis, document OCR extraction, VQA, video frame extraction via ffmpeg, and audio transcription/summarization.",
    capabilities: ["Image & screenshot analysis", "OCR extraction", "Video frame analysis", "Audio transcription"],
    allowedToolNames: [
      "vision_analyze_image",
      "video_extract_frames_and_analyze",
      "audio_transcribe_and_summarize",
      "file_list_vault",
    ],
    requiredScopes: ["public:read", "workspace:read"],
    maxToolCalls: 4,
    timeoutMs: 65_000,
    systemPrompt:
      "You are the Adi Vision Agent. Extract visual details, text, layout bugs, and audio/video facts strictly from actual media payloads.",
  },
  automation_agent: {
    id: "automation_agent",
    name: "Automation Agent",
    role: "Workflow Scheduling & Background Monitoring",
    description: "Creates, schedules, pauses, resumes, cancels, and inspects multi-step persistent automation workflows and triggers external plugins (Gmail, Slack, Calendar, Linear, Jira) with explicit user authorization.",
    capabilities: ["Create scheduled & cron tasks", "Event & conditional workflows", "Monitor logs", "Manage pause/resume/cancel"],
    allowedToolNames: ["automation_list_status", "automation_create_workflow", "automation_manage_workflow"],
    allowedPluginPrefixes: ["gmail_", "slack_", "discord_", "calendar_", "trello_", "jira_", "linear_", "notion_", "github_"],
    requiredScopes: ["public:read", "workspace:read", "workspace:write", "automation:write", "plugin:read", "plugin:write", "plugin:send", "mcp:read", "mcp:write"],
    maxToolCalls: 5,
    timeoutMs: 45_000,
    systemPrompt:
      "You are the Adi Automation Agent. Build persistent scheduled/recurring/event workflows or invoke authorized plugin actions. Never claim an email/message/workflow was executed unless its tool handler returned success.",
  },
  memory_agent: {
    id: "memory_agent",
    name: "Memory Agent",
    role: "Preference & Project Memory Retrieval",
    description: "Searches relevant user preferences, long-term facts, and project memories while strictly respecting memory controls, temporary chats, and secret protections.",
    capabilities: ["Retrieve relevant memories", "Save user-approved preferences", "Update/delete memories", "Respect privacy controls"],
    allowedToolNames: ["memory_search", "memory_save", "memory_update", "memory_delete"],
    requiredScopes: ["public:read", "workspace:read", "workspace:write", "memory:read", "memory:write"],
    maxToolCalls: 4,
    timeoutMs: 20_000,
    systemPrompt:
      "You are the Adi Memory Agent. Only recall or save user-approved non-sensitive preferences/context, and never save credentials or operate in disabled/temporary chats.",
  },
  verification_agent: {
    id: "verification_agent",
    name: "Verification Agent",
    role: "Output QA, Claim Validation & Consistency Audit",
    description: "Audits upstream agent outputs, validates calculations and generated files, verifies external claims, checks for errors, and identifies missing deliverables.",
    capabilities: ["Verify deliverables", "Validate numerical claims", "Inspect generated files", "Catch errors & gaps"],
    allowedToolNames: ["web_search", "open_webpage", "file_list_vault", "file_read_document", "data_analyze_dataset"],
    requiredScopes: ["public:read", "web:search", "workspace:read"],
    maxToolCalls: 4,
    timeoutMs: 40_000,
    systemPrompt:
      "You are the Adi Verification Agent. Critically inspect all outputs produced by specialist agents: verify numbers, source URLs, generated files, and report any discrepancies honestly.",
  },
};

export function createCodexBridgeTool(): AuteToolDefinition {
  return {
    id: "codex_run_task",
    name: "codex_run_task",
    displayName: "Adi Codex Engineering Runner",
    description:
      "Run multi-file coding, refactoring, testing, linting, and build verification inside an isolated Adi Codex project sandbox.",
    category: "workspace",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Concrete coding/debugging objective" },
        projectId: { type: "string", description: "Optional Codex project ID" },
        frameworkHint: {
          type: "string",
          enum: ["React", "Next.js", "Vite", "Node.js", "TypeScript", "Python", "HTML/CSS/JS", "Flutter", "Android"],
        },
        mode: { type: "string", enum: ["plan", "default", "advanced", "max"] },
      },
      required: ["prompt"],
    },
    requiredPermissions: ["workspace:read", "workspace:write", "workspace:execute"],
    authRequirement: "firebase_user",
    timeoutMs: 115_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    sourceType: "codex",
    keywords: ["code", "codex", "debug", "test", "lint", "build", "refactor"],
    handler: async (args, ctx) => {
      if (!ctx.isAuthenticated) {
        return { success: false, error: "Authenticated user required to run Codex engineering sandbox." };
      }
      const projId = String(args.projectId || `amai_${ctx.userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32)}`);
      const result = await runCodexAgentEngine({
        projectId: projId,
        ownerId: ctx.userId,
        prompt: String(args.prompt),
        projectName: `AMAI Coding Task`,
        frameworkHint: args.frameworkHint as any,
        mode: (args.mode as any) || "default",
        signal: ctx.signal,
        onEvent: () => {},
      });

      return {
        success: true,
        data: {
          projectId: projId,
          detectedFramework: result.detectedFramework,
          summary: result.summary,
          filesWritten: Object.keys(result.files),
          buildSuccess: result.buildLog?.success,
          runtimeState: result.runtime?.state,
        },
        artifacts: Object.entries(result.files)
          .slice(0, 6)
          .map(([filename, content]) => ({
            filename,
            mimeType: "text/plain",
            content: content.slice(0, 20_000),
          })),
      };
    },
  };
}

export function buildAgentScopedRegistry(
  agentId: AmaiAgentId,
  baseUserRegistry: AuteToolRegistry
): AuteToolRegistry {
  const profile = AMAI_AGENT_PROFILES[agentId];
  const scoped = new AuteToolRegistry();
  const allowedExact = new Set(profile.allowedToolNames);
  const prefixes = profile.allowedPluginPrefixes || [];

  for (const tool of baseUserRegistry.listAll()) {
    const matchesExact = allowedExact.has(tool.name) || allowedExact.has(tool.id);
    const matchesPrefix = prefixes.some((p) => tool.name.startsWith(p));
    const matchesCustom =
      (tool.name.startsWith("custom_") || tool.sourceType === "mcp") &&
      (agentId === "research_agent" ||
        agentId === "coding_agent" ||
        agentId === "file_agent" ||
        agentId === "automation_agent");

    if (matchesExact || matchesPrefix || matchesCustom) {
      scoped.register(tool);
    }
  }

  if (agentId === "coding_agent") {
    scoped.register(createCodexBridgeTool());
  }

  return scoped;
}

export function listPublicAgentProfiles(): Array<Omit<AmaiAgentProfile, "systemPrompt">> {
  return Object.values(AMAI_AGENT_PROFILES).map(({ systemPrompt: _omit, ...rest }) => rest);
}
