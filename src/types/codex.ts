export type CodexFramework =
  | "Auto"
  | "HTML"
  | "React"
  | "Next.js"
  | "Vue"
  | "Angular"
  | "TypeScript"
  | "Node.js"
  | "Flutter"
  | "XR Blocks"
  | "Android"
  | "Python";

export type CodexModelName =
  | "Adi Codex 2.0"
  | "Adi Astra 1.5 Lite"
  | "Adi Astra 1.8 Lite"
  | "Adi Astra 2.2 Flux"
  | "Adi Astra 2.5 Flux"
  | "Adi Astra 2.8 Flux"
  | "Adi Astra 3.1 Pro"
  | "Adi Astra 3.5 Pro";

export type CodexModeType = "plan" | "default" | "advanced" | "max";

export type CodexTheme = "light" | "dark" | "system";

export type CodexActionStatus =
  | "pending"
  | "running"
  | "in_progress"
  | "completed"
  | "failed"
  | "cancelled";

export type CodexActionLabel =
  | "Analyzing Request"
  | "Planning Implementation"
  | "Reading Files"
  | "Inspecting Project"
  | "Searching Files"
  | "Creating Files"
  | "Editing Files"
  | "Renaming Files"
  | "Deleting Files"
  | "Installing Packages"
  | "Configuring Dependencies"
  | "Running Command"
  | "Running Lint"
  | "Running Typecheck"
  | "Running Tests"
  | "Running Build"
  | "Inspecting Errors"
  | "Fixing Errors"
  | "Starting Dev Server"
  | "Stopping Dev Server"
  | "Restarting Dev Server"
  | "Updating Preview"
  | "Completed";

export type StructuredActionType =
  | "THOUGHT"
  | "FILE_ACTION"
  | "COMMAND_EXECUTION"
  | "LINT_ACTION"
  | "TYPECHECK_ACTION"
  | "TEST_ACTION"
  | "BUILD_ACTION"
  | "ERROR_FIX"
  | "PROJECT_INSPECTION";

export type CodexActionKind =
  | "thought"
  | "read_file"
  | "write_file"
  | "edit_file"
  | "create_file"
  | "delete_file"
  | "rename_file"
  | "list_files"
  | "search_files"
  | "command"
  | "install"
  | "lint"
  | "typecheck"
  | "test"
  | "build"
  | "inspect_errors"
  | "inspect_project"
  | "fix_error"
  | "restart_server";

export interface CodexAgentAction {
  id: string;
  type?: StructuredActionType;
  kind?: CodexActionKind;
  operation?:
    | "read"
    | "create"
    | "edit"
    | "delete"
    | "rename"
    | "search"
    | "install"
    | "exec"
    | "lint"
    | "typecheck"
    | "test"
    | "build"
    | "preview"
    | "inspect"
    | "fix"
    | "think";
  label: CodexActionLabel | string;
  toolName?: string;
  toolArgs?: Record<string, any>;
  details?: string;
  affectedFile?: string;
  command?: string;
  commandOutput?: string;
  exitCode?: number;
  errorDetails?: string;
  status: CodexActionStatus;
  timestamp: number;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  durationSec?: number;
}

export interface CodexExecutionPlanStep {
  title: string;
  description: string;
  files?: string[];
}

export interface CodexExecutionPlan {
  id: string;
  summary: string;
  steps: CodexExecutionPlanStep[];
  filesToCreate: string[];
  filesToEdit: string[];
  filesToDelete: string[];
  dependenciesToInstall: string[];
  verificationPlan: string[];
  risks?: string[];
  requiresApproval: boolean;
  approved?: boolean;
}

export type CodexRuntimePhase =
  | "detecting"
  | "installing"
  | "starting"
  | "compiling"
  | "ready"
  | "build_failed"
  | "unavailable"
  | "stopped";

export interface CodexConsoleEntry {
  id: string;
  level: "log" | "info" | "warn" | "error";
  source: "browser" | "server" | "build";
  message: string;
  stack?: string;
  timestamp: number;
}

export interface CodexRuntimeStatus {
  framework: CodexFramework;
  detectedFrom: string;
  runtimeEngine?: string;
  buildStatus?: "idle" | "building" | "passed" | "failed";
  packageManager?: "npm" | "pnpm" | "yarn";
  entryPoint?: string;
  state: "stopped" | "starting" | "running" | "error";
  phase?: CodexRuntimePhase;
  statusText?: string;
  previewUrl: string | null;
  previewMode:
    | "dev_server"
    | "static_server"
    | "node_server"
    | "xr_sandbox"
    | "android_ui_renderer"
    | "android_emulator"
    | "flutter_ui_renderer"
    | "python_cli"
    | "unbuilt";
  port?: number | null;
  apkAvailable?: boolean;
  emulatorUrl?: string | null;
  webxrSupported?: boolean;
  provider?: "local" | "external" | "serverless";
  logs: string[];
  errors: string[];
  consoleEntries?: CodexConsoleEntry[];
  limitations?: string[];
  updatedAt: number;
}

export interface CodexBuildLog {
  success: boolean;
  exitCode: number;
  command: string;
  stdout: string;
  stderr: string;
  errors: string[];
  warnings?: string[];
  apkAvailable?: boolean;
  apkPath?: string | null;
  timestamp: number;
}

export interface CodexTerminalEntry {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timestamp: number;
  status?: "running" | "completed" | "failed" | "cancelled";
}

export type CodexAgentStatusText =
  | "Analysing..."
  | "Analyzing..."
  | "Thinking..."
  | "Planning..."
  | "Reading Files..."
  | "Creating Files..."
  | "Editing Files..."
  | "Renaming Files..."
  | "Deleting Files..."
  | "Installing Packages..."
  | "Linting..."
  | "Typechecking..."
  | "Testing..."
  | "Running Build..."
  | "Starting Dev Server..."
  | "Stopping Dev Server..."
  | "Updating Preview..."
  | "Running Command..."
  | "Repairing..."
  | "Working..."
  | "Building..."
  | null;

export type CodexStreamChunk =
  | { type: "action"; action: CodexAgentAction }
  | { type: "text"; text: string; fullText?: string }
  | { type: "status"; status: CodexAgentStatusText }
  | { type: "files"; files: Record<string, string>; activeFile: string; detectedFramework?: CodexFramework }
  | { type: "terminal"; output: string; stream: "stdout" | "stderr"; command?: string; exitCode?: number }
  | { type: "runtime"; runtime: CodexRuntimeStatus }
  | { type: "build"; build: CodexBuildLog }
  | { type: "plan"; plan: CodexExecutionPlan }
  | { type: "error"; error: string }
  | { type: "done"; result: CodexAgentRunResult };

export interface CodexAgentRunResult {
  files: Record<string, string>;
  activeFile: string;
  summary: string;
  projectName: string;
  detectedFramework: CodexFramework;
  actions: CodexAgentAction[];
  durationText: string;
  modelUsed: string;
  modeUsed?: CodexModeType;
  requiresApproval?: boolean;
  pendingPlan?: CodexExecutionPlan;
  cancelled?: boolean;
  runtime?: CodexRuntimeStatus;
  buildLog?: CodexBuildLog;
}

export interface CodexVersion {
  id: string;
  timestamp: number;
  summary: string;
  files: Record<string, string>;
}

export interface CodexAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl?: string;
  textContent?: string;
}

export interface CodexMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  attachments?: CodexAttachment[];
  actions?: CodexAgentAction[];
  plan?: CodexExecutionPlan;
  durationText?: string;
  modelUsed?: string;
}

export interface CodexProject {
  id: string;
  ownerId?: string;
  name: string;
  description?: string;
  framework: CodexFramework;
  detectedFramework?: CodexFramework;
  files: Record<string, string>;
  directories?: string[];
  activeFilePath: string;
  messages: CodexMessage[];
  actions: CodexAgentAction[];
  versions: CodexVersion[];
  secrets: Record<string, string>;
  isPublic?: boolean;
  shareId?: string;
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
  mode?: CodexModeType;
  model?: CodexModelName;
  runtimeStatus?: CodexRuntimeStatus;
  lastBuild?: CodexBuildLog;
}

export interface ModelMappingInfo {
  publicId: string;
  family: "codex" | "lite" | "flux" | "pro";
  displayName: CodexModelName;
  primaryModel: string;
  fallbackModel: string;
  thinkingMode: "none" | "low" | "medium" | "high" | "very_high";
  fallbackThinkingMode?: "none" | "low" | "medium" | "high" | "very_high";
  description: string;
}

export const CODEX_MODEL_MAPPINGS: Record<CodexModelName, ModelMappingInfo> = {
  "Adi Codex 2.0": {
    publicId: "adi-astra-2.0-codex",
    family: "codex",
    displayName: "Adi Codex 2.0",
    primaryModel: "gemini-3-flash-preview",
    fallbackModel: "gemini-3.5-flash-lite",
    thinkingMode: "medium",
    fallbackThinkingMode: "low",
    description:
      "Flagship software engineering engine powered by many combined Codex LLMs with fast architectural reasoning.",
  },
  "Adi Astra 1.5 Lite": {
    publicId: "adi-astra-1.5-lite",
    family: "lite",
    displayName: "Adi Astra 1.5 Lite",
    primaryModel: "gemini-3.5-flash-lite",
    fallbackModel: "gemini-3.1-flash-lite",
    thinkingMode: "low",
    fallbackThinkingMode: "low",
    description:
      "Very fast and efficient Adi Astra Lite coding tier for instant edits and rapid prototyping.",
  },
  "Adi Astra 1.8 Lite": {
    publicId: "adi-astra-1.8-lite",
    family: "lite",
    displayName: "Adi Astra 1.8 Lite",
    primaryModel: "gemini-3.5-flash-lite",
    fallbackModel: "gemini-3-flash-preview",
    thinkingMode: "low",
    fallbackThinkingMode: "low",
    description:
      "High-efficiency Adi Astra Lite tier built for rapid code iterations, UI tweaks, and snappy fixes.",
  },
  "Adi Astra 2.2 Flux": {
    publicId: "adi-astra-2.2-flux",
    family: "flux",
    displayName: "Adi Astra 2.2 Flux",
    primaryModel: "gemini-3.1-flash-lite",
    fallbackModel: "gemini-3.5-flash-lite",
    thinkingMode: "low",
    fallbackThinkingMode: "low",
    description:
      "Fast, dependable Adi Astra Flux continuity tier for modular web apps, component logic, and debugging.",
  },
  "Adi Astra 2.5 Flux": {
    publicId: "adi-astra-2.5-flux",
    family: "flux",
    displayName: "Adi Astra 2.5 Flux",
    primaryModel: "gemini-3-flash-preview",
    fallbackModel: "gemini-3.5-flash-lite",
    thinkingMode: "low",
    fallbackThinkingMode: "low",
    description:
      "Balanced Adi Astra Flux reasoning & code synthesis engine built for full-stack applications.",
  },
  "Adi Astra 2.8 Flux": {
    publicId: "adi-astra-2.8-flux",
    family: "flux",
    displayName: "Adi Astra 2.8 Flux",
    primaryModel: "gemini-3-flash-preview",
    fallbackModel: "gemini-3.5-flash-lite",
    thinkingMode: "medium",
    fallbackThinkingMode: "low",
    description:
      "Flagship Adi Astra Flux coding engine combining fast synthesis with smart multi-step debugging.",
  },
  "Adi Astra 3.1 Pro": {
    publicId: "adi-astra-3.1-pro",
    family: "pro",
    displayName: "Adi Astra 3.1 Pro",
    primaryModel: "gemini-3-flash-preview",
    fallbackModel: "gemini-4-hydrogen",
    thinkingMode: "medium",
    fallbackThinkingMode: "low",
    description:
      "High-capacity Adi Astra Pro engineering model with crisp, fast deep reasoning for intricate systems.",
  },
  "Adi Astra 3.5 Pro": {
    publicId: "adi-astra-3.5-pro",
    family: "pro",
    displayName: "Adi Astra 3.5 Pro",
    primaryModel: "gemini-4-hydrogen",
    fallbackModel: "gemini-3-flash-preview",
    thinkingMode: "low",
    fallbackThinkingMode: "medium",
    description:
      "Flagship Adi Astra Pro reasoning engine for complex software architecture and fast verification.",
  },
};

export function normalizeCodexModelName(raw?: string): CodexModelName {
  if (!raw) return "Adi Codex 2.0";
  if (raw in CODEX_MODEL_MAPPINGS) return raw as CodexModelName;
  const key = raw.toLowerCase().trim();
  const aliasMap: Record<string, CodexModelName> = {
    // Public IDs & Display names
    "adi codex 2.0": "Adi Codex 2.0",
    "adi-astra-2.0-codex": "Adi Codex 2.0",
    "adi astra 1.5 lite": "Adi Astra 1.5 Lite",
    "adi-astra-1.5-lite": "Adi Astra 1.5 Lite",
    "adi astra 1.8 lite": "Adi Astra 1.8 Lite",
    "adi-astra-1.8-lite": "Adi Astra 1.8 Lite",
    "adi astra 2.2 flux": "Adi Astra 2.2 Flux",
    "adi-astra-2.2-flux": "Adi Astra 2.2 Flux",
    "adi astra 2.5 flux": "Adi Astra 2.5 Flux",
    "adi-astra-2.5-flux": "Adi Astra 2.5 Flux",
    "adi astra 2.8 flux": "Adi Astra 2.8 Flux",
    "adi-astra-2.8-flux": "Adi Astra 2.8 Flux",
    "adi astra 3.1 pro": "Adi Astra 3.1 Pro",
    "adi-astra-3.1-pro": "Adi Astra 3.1 Pro",
    "adi astra 3.5 pro": "Adi Astra 3.5 Pro",
    "adi-astra-3.5-pro": "Adi Astra 3.5 Pro",
    // Legacy migration aliases for existing saved projects/settings
    "adi 3.2 lite": "Adi Astra 1.5 Lite",
    "adi 3.1 flux lite": "Adi Astra 1.5 Lite",
    "adi 3.2 flux lite": "Adi Astra 1.8 Lite",
    "adi 3.5 flux": "Adi Astra 2.5 Flux",
    "adi 3.6 flux": "Adi Astra 2.2 Flux",
    "adi 3.6 plus": "Adi Astra 2.2 Flux",
    "adi 3.8 flux": "Adi Astra 2.8 Flux",
    "adi 3.8 plus": "Adi Astra 2.8 Flux",
    "adi 3.3 pro preview": "Adi Astra 3.1 Pro",
    "adi 3.5 pro": "Adi Astra 3.5 Pro",
  };
  return aliasMap[key] || "Adi Codex 2.0";
}
