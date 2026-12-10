import { Type, type FunctionDeclaration } from "@google/genai";
import type {
  CodexAgentAction,
  CodexAgentStatusText,
  CodexBuildLog,
  CodexFramework,
  CodexRuntimeStatus,
  CodexStreamChunk,
} from "../types/codex.js";
import {
  codexSandboxManager,
  getActiveSandboxProviderStatus,
} from "./codexSandboxManager.js";
import {
  detectProjectFramework,
  getFrameworkAdapter,
  type AdapterCommandResult,
  type SandboxContext,
} from "./codexAdapters.js";
import {
  buildProjectIndex,
  formatProjectIndexSummary,
} from "./codexProjectIndex.js";
import { codexRuntimeManager } from "./codexRuntimeManager.js";

export interface CodexAgentState {
  projectId: string;
  ownerId: string;
  projectName: string;
  files: Record<string, string>;
  activeFile: string;
  detectedFramework: CodexFramework;
  secrets: Record<string, string>;
  isPublic: boolean;
  readOnlyPlanMode: boolean;
  signal?: AbortSignal;
  actions: CodexAgentAction[];
  lastBuild: CodexBuildLog | null;
  lastLint: AdapterCommandResult | null;
  lastTypecheck: AdapterCommandResult | null;
  lastTests: AdapterCommandResult | null;
  runtimeStatus: CodexRuntimeStatus | null;
  mutatedSinceLastBuild: boolean;
  multiFileHtmlRequested?: boolean;
  initialFramework?: CodexFramework;
  emit: (chunk: CodexStreamChunk) => void;
}

const READ_ONLY_TOOLS = new Set([
  "read_file",
  "read_files",
  "list_files",
  "glob_files",
  "search_files",
  "inspect_errors",
  "inspect_dependencies",
  "inspect_project",
  "detect_framework",
  "inspect_package_json",
  "read_runtime_logs",
  "test_preview_route",
  "git_status",
  "git_diff",
  "git_log",
]);

const ALL_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  // ---- FILE TOOLS (12) ----
  {
    name: "read_file",
    description:
      "Read the contents of an existing file inside the isolated project workspace with optional 1-indexed line range. Always read files before editing.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative file path (e.g., src/App.tsx)" },
        start_line: { type: Type.INTEGER, description: "Optional 1-indexed start line for large files" },
        end_line: { type: Type.INTEGER, description: "Optional 1-indexed end line for large files" },
      },
      required: ["path"],
    },
  },
  {
    name: "read_files",
    description:
      "Batch-read multiple workspace files in a single tool call to inspect related modules, layouts, and configs together.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        paths: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Array of workspace-relative file paths (up to 12 files per call)",
        },
      },
      required: ["paths"],
    },
  },
  {
    name: "write_file",
    description:
      "Create or overwrite a file in the project workspace with complete contents.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative file path" },
        content: { type: Type.STRING, description: "Full text content to write to the file" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description:
      "Perform a targeted exact text replacement inside an existing file without rewriting unrelated code.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative file path" },
        old_text: {
          type: Type.STRING,
          description: "Exact existing substring to replace (include surrounding lines so it is unique)",
        },
        new_text: { type: Type.STRING, description: "Replacement text" },
        replace_all: { type: Type.BOOLEAN, description: "Replace all occurrences if true (default false)" },
      },
      required: ["path", "old_text", "new_text"],
    },
  },
  {
    name: "multi_edit",
    description:
      "Apply multiple sequential text replacements inside a single workspace file atomically.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative file path" },
        edits: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              old_text: { type: Type.STRING, description: "Exact substring to find" },
              new_text: { type: Type.STRING, description: "Replacement text" },
              replace_all: { type: Type.BOOLEAN, description: "Replace all matches for this hunk if true" },
            },
            required: ["old_text", "new_text"],
          },
          description: "Ordered list of text replacements to apply",
        },
      },
      required: ["path", "edits"],
    },
  },
  {
    name: "replace_lines",
    description:
      "Replace a specific 1-indexed inclusive line range (start_line..end_line) in an existing file with new content.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative file path" },
        start_line: { type: Type.INTEGER, description: "1-indexed first line to replace" },
        end_line: { type: Type.INTEGER, description: "1-indexed last line to replace (inclusive)" },
        new_content: { type: Type.STRING, description: "New content to insert in place of those lines" },
      },
      required: ["path", "start_line", "end_line", "new_content"],
    },
  },
  {
    name: "create_file",
    description: "Create a brand new file inside the project workspace (or overwrite if overwrite=true).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative path of the new file" },
        content: { type: Type.STRING, description: "Complete content of the new file" },
        overwrite: { type: Type.BOOLEAN, description: "Optional: if true, allows overwriting an existing file" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "delete_file",
    description: "Delete a file from the project workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Workspace-relative file path to delete" },
      },
      required: ["path"],
    },
  },
  {
    name: "rename_file",
    description: "Move or rename a file within the isolated project workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        old_path: { type: Type.STRING, description: "Current workspace-relative file path" },
        new_path: { type: Type.STRING, description: "New workspace-relative file path" },
      },
      required: ["old_path", "new_path"],
    },
  },
  {
    name: "list_files",
    description: "List all files in the isolated project workspace with sizes and line counts.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        prefix: { type: Type.STRING, description: "Optional directory prefix filter (e.g., src/components)" },
      },
    },
  },
  {
    name: "glob_files",
    description: "Find workspace file paths matching a glob pattern (e.g. 'src/**/*.tsx', 'app/**/page.tsx').",
    parameters: {
      type: Type.OBJECT,
      properties: {
        pattern: { type: Type.STRING, description: "Glob pattern supporting * and **" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "search_files",
    description: "Search across workspace source files for a string or regular expression, optionally with surrounding context.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Text or regex pattern to search for" },
        is_regex: { type: Type.BOOLEAN, description: "Interpret query as regex if true" },
        file_pattern: { type: Type.STRING, description: "Optional substring or glob filter on file paths" },
        context_lines: { type: Type.INTEGER, description: "Optional number of context lines before/after each match (0-5)" },
      },
      required: ["query"],
    },
  },

  // ---- TERMINAL & PACKAGE TOOLS (7) ----
  {
    name: "execute_command",
    description:
      "Execute allowlisted commands (supports && chaining and workspace cd/mkdir/touch/npm/npx/node/tsx/tsc/vite/next/ng/python3/pytest) inside the isolated project sandbox.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: { type: Type.STRING, description: "Safe command string (supports && chaining across allowlisted commands)" },
        timeout_ms: { type: Type.INTEGER, description: "Optional timeout in ms (up to 300000)" },
      },
      required: ["command"],
    },
  },
  {
    name: "install_package",
    description:
      "Install npm packages into the project workspace (links cached framework/shared packages like next, react, @google/genai, lucide-react instantly and npm-installs any missing packages) and updates package.json.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        packages: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "List of npm package names (e.g. ['@google/genai', 'recharts', 'zod'])",
        },
        dev: { type: Type.BOOLEAN, description: "Install as devDependencies if true" },
      },
      required: ["packages"],
    },
  },
  {
    name: "uninstall_package",
    description: "Uninstall one or more npm packages from the project workspace and update package.json.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        packages: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "List of npm package names to remove",
        },
      },
      required: ["packages"],
    },
  },
  {
    name: "run_dev_server",
    description: "Start the framework development server or preview runtime and return its live preview URL and logs.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        force_restart: { type: Type.BOOLEAN, description: "Restart server even if already running" },
      },
    },
  },
  {
    name: "stop_dev_server",
    description: "Stop the currently running development server for this project workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: "Optional reason for stopping the server" },
      },
    },
  },
  {
    name: "restart_dev_server",
    description: "Stop and restart the development server for this project workspace so latest files take effect.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: "Optional reason for restarting the server" },
      },
    },
  },
  {
    name: "test_preview_route",
    description:
      "Send a real HTTP GET/POST request to the running sandbox preview server (e.g. '/', '/about', '/api/health') to verify SSR HTML, API endpoints, and status codes.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        route_path: { type: Type.STRING, description: "Path relative to preview root (e.g. '/' or '/api/chat')" },
        method: { type: Type.STRING, description: "HTTP method: GET, POST, PUT, DELETE (default GET)" },
        body_json: { type: Type.STRING, description: "Optional JSON string request body for POST/PUT" },
      },
      required: ["route_path"],
    },
  },

  // ---- DEVELOPMENT & DIAGNOSTIC TOOLS (8) ----
  {
    name: "run_build",
    description: "Execute the real framework production build (e.g. vite build, next build, py_compile, ./gradlew assembleDebug).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: { type: Type.STRING, description: "Optional build target note (e.g. 'production')" },
      },
    },
  },
  {
    name: "run_lint",
    description: "Execute real syntax/eslint checks for the workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: { type: Type.STRING, description: "Optional path or scope filter" },
      },
    },
  },
  {
    name: "run_typecheck",
    description: "Execute TypeScript compiler typecheck (tsc --noEmit) or language syntax type validation.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        scope: { type: Type.STRING, description: "Optional scope note" },
      },
    },
  },
  {
    name: "run_tests",
    description: "Execute real project tests (npm test, vitest run, node --test, or pytest/unittest).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        filter: { type: Type.STRING, description: "Optional test file/name note" },
      },
    },
  },
  {
    name: "inspect_errors",
    description: "Inspect recent compiler, lint, test, build, and runtime server diagnostics recorded in the sandbox.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        source: { type: Type.STRING, description: "Optional filter: lint, typecheck, build, test, runtime, browser, or all" },
      },
    },
  },
  {
    name: "clear_errors",
    description: "Clear stale sandbox diagnostics and browser console errors before re-running verification.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        source: { type: Type.STRING, description: "Optional diagnostic source to clear (default all)" },
      },
    },
  },
  {
    name: "read_runtime_logs",
    description: "Read live dev server stdout/stderr logs, runtime phase, bound port, and browser console logs/errors.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        tail: { type: Type.INTEGER, description: "Number of recent log lines to return (default 40)" },
      },
    },
  },
  {
    name: "inspect_dependencies",
    description: "Inspect declared dependencies, installed sandbox modules, and external package imports found in source code.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        include_installed: { type: Type.BOOLEAN, description: "Also check which packages exist in workspace node_modules" },
      },
    },
  },

  // ---- PROJECT TOOLS (4) ----
  {
    name: "inspect_project",
    description: "Build and return full workspace structural index: framework, entry points, components, imports, tests, and file tree.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        focus: { type: Type.STRING, description: "Optional focus area (e.g. 'routes', 'components', 'all')" },
      },
    },
  },
  {
    name: "detect_framework",
    description: "Detect the project's framework and runtime mode from workspace files.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        hint: { type: Type.STRING, description: "Optional framework hint" },
      },
    },
  },
  {
    name: "inspect_package_json",
    description: "Read and parse package.json (or requirements.txt) in the workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        section: { type: Type.STRING, description: "Optional section: dependencies, devDependencies, scripts, or all" },
      },
    },
  },
  {
    name: "update_dependencies",
    description: "Add or update dependencies/devDependencies in package.json and resolve/install them in the sandbox.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        packages: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: "npm package name" },
              version: { type: Type.STRING, description: "Semver range (default 'latest')" },
              dev: { type: Type.BOOLEAN, description: "True to add under devDependencies" },
            },
            required: ["name"],
          },
          description: "List of package specs to add or update in package.json",
        },
        install_now: {
          type: Type.BOOLEAN,
          description: "If true (default), run dependency resolution/npm install immediately",
        },
      },
      required: ["packages"],
    },
  },

  // ---- GIT, GITHUB & ENVIRONMENT TOOLS (7) ----
  {
    name: "git_status",
    description: "Inspect Git repository status (branch, staged/modified/untracked files) inside the sandbox workspace (initializes repo if needed).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        short: { type: Type.BOOLEAN, description: "Use short format (-s)" },
      },
    },
  },
  {
    name: "git_diff",
    description: "Show unified git diff of unstaged or staged changes in the project workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: "Optional workspace-relative file path to diff" },
        staged: { type: Type.BOOLEAN, description: "Show staged diff (--cached)" },
      },
    },
  },
  {
    name: "git_log",
    description: "Inspect recent git commit history inside the project workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.INTEGER, description: "Number of commits to return (default 10)" },
      },
    },
  },
  {
    name: "git_commit",
    description: "Stage workspace changes and create a local git commit.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        message: { type: Type.STRING, description: "Commit message" },
        files: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Optional list of workspace files to stage (defaults to all changes)",
        },
      },
      required: ["message"],
    },
  },
  {
    name: "git_branch",
    description: "List branches or create/switch to a git branch inside the workspace.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, enum: ["list", "create", "checkout"] },
        branch_name: { type: Type.STRING },
      },
      required: ["action"],
    },
  },
  {
    name: "github_repo_operation",
    description: "Interact with GitHub repositories using the user's connected GitHub plugin integration (listRepos, searchCode, getFile, createIssue, createPullRequest).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        operation: {
          type: Type.STRING,
          enum: ["listRepos", "searchCode", "getFile", "createIssue", "createPullRequest"],
        },
        owner: { type: Type.STRING },
        repo: { type: Type.STRING },
        path: { type: Type.STRING },
        query: { type: Type.STRING },
        title: { type: Type.STRING },
        body: { type: Type.STRING },
        head: { type: Type.STRING },
        base: { type: Type.STRING },
        confirmed: { type: Type.BOOLEAN, description: "Required true for write actions (createIssue/createPullRequest)" },
      },
      required: ["operation"],
    },
  },
  {
    name: "manage_env_vars",
    description: "List (masked), set, or delete workspace .env.local environment variables safely for this Codex project.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, enum: ["list", "set", "delete"] },
        key: { type: Type.STRING, description: "Env variable name (UPPER_SNAKE_CASE)" },
        value: { type: Type.STRING, description: "Value to store when action='set'" },
      },
      required: ["action"],
    },
  },
];

export function getCodexToolDeclarations(readOnly: boolean): FunctionDeclaration[] {
  if (readOnly) {
    return ALL_TOOL_DECLARATIONS.filter((t) => READ_ONLY_TOOLS.has(t.name));
  }
  return ALL_TOOL_DECLARATIONS;
}

function normalizePath(p: string): string {
  return String(p || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
}

function makeCtx(state: CodexAgentState): SandboxContext {
  return {
    projectId: state.projectId,
    ownerId: state.ownerId,
    projectName: state.projectName,
    files: state.files,
    secrets: state.secrets,
    isPublic: state.isPublic,
  };
}

function emitActionUpsert(state: CodexAgentState, action: CodexAgentAction) {
  const idx = state.actions.findIndex((a) => a.id === action.id);
  if (idx >= 0) {
    state.actions[idx] = action;
  } else {
    state.actions.push(action);
  }
  state.emit({ type: "action", action });
}

function mapToolMeta(name: string, args: Record<string, any>): {
  type: CodexAgentAction["type"];
  kind: CodexAgentAction["kind"];
  operation: CodexAgentAction["operation"];
  label: string;
  affectedFile?: string;
} {
  const p = args.path ? normalizePath(args.path) : undefined;
  switch (name) {
    case "read_file":
      return { type: "FILE_ACTION", kind: "read_file", operation: "read", label: `Read ${p || "file"}`, affectedFile: p };
    case "read_files":
      return {
        type: "FILE_ACTION",
        kind: "read_file",
        operation: "read",
        label: `Read ${Array.isArray(args.paths) ? args.paths.length : 0} file(s)`,
      };
    case "write_file":
      return {
        type: "FILE_ACTION",
        kind: "edit_file",
        operation: "edit",
        label: `Write ${p || "file"}`,
        affectedFile: p,
      };
    case "edit_file":
    case "multi_edit":
    case "replace_lines":
      return { type: "FILE_ACTION", kind: "edit_file", operation: "edit", label: `Edit ${p || "file"}`, affectedFile: p };
    case "create_file":
      return { type: "FILE_ACTION", kind: "create_file", operation: "create", label: `Create ${p || "file"}`, affectedFile: p };
    case "delete_file":
      return { type: "FILE_ACTION", kind: "delete_file", operation: "delete", label: `Delete ${p || "file"}`, affectedFile: p };
    case "rename_file":
      return {
        type: "FILE_ACTION",
        kind: "rename_file",
        operation: "rename",
        label: `Rename ${normalizePath(args.old_path || "")} -> ${normalizePath(args.new_path || "")}`,
        affectedFile: normalizePath(args.new_path || ""),
      };
    case "list_files":
      return { type: "PROJECT_INSPECTION", kind: "list_files", operation: "inspect", label: "List workspace files" };
    case "glob_files":
      return {
        type: "PROJECT_INSPECTION",
        kind: "list_files",
        operation: "search",
        label: `Find files: ${String(args.pattern || "*")}`,
      };
    case "search_files":
      return {
        type: "PROJECT_INSPECTION",
        kind: "search_files",
        operation: "search",
        label: `Search workspace for "${String(args.query || "").slice(0, 40)}"`,
      };
    case "execute_command":
      return {
        type: "COMMAND_EXECUTION",
        kind: "command",
        operation: "exec",
        label: `Run command: ${String(args.command || "").slice(0, 48)}`,
      };
    case "install_package":
    case "update_dependencies":
      return {
        type: "COMMAND_EXECUTION",
        kind: "install",
        operation: "install",
        label: name === "install_package" ? "Installing packages" : "Updating dependencies",
      };
    case "uninstall_package":
      return {
        type: "COMMAND_EXECUTION",
        kind: "install",
        operation: "install",
        label: "Uninstalling packages",
      };
    case "run_dev_server":
      return { type: "COMMAND_EXECUTION", kind: "restart_server", operation: "preview", label: "Starting dev server" };
    case "stop_dev_server":
      return { type: "COMMAND_EXECUTION", kind: "restart_server", operation: "preview", label: "Stopping dev server" };
    case "restart_dev_server":
      return { type: "COMMAND_EXECUTION", kind: "restart_server", operation: "preview", label: "Restarting dev server" };
    case "test_preview_route":
      return {
        type: "TEST_ACTION",
        kind: "test",
        operation: "preview",
        label: `Probe preview ${String(args.method || "GET")} ${String(args.route_path || "/")}`,
      };
    case "run_build":
      return { type: "BUILD_ACTION", kind: "build", operation: "build", label: "Running build" };
    case "run_lint":
      return { type: "LINT_ACTION", kind: "lint", operation: "lint", label: "Running lint" };
    case "run_typecheck":
      return { type: "TYPECHECK_ACTION", kind: "typecheck", operation: "typecheck", label: "Running typecheck" };
    case "run_tests":
      return { type: "TEST_ACTION", kind: "test", operation: "test", label: "Running tests" };
    case "inspect_errors":
      return { type: "PROJECT_INSPECTION", kind: "inspect_errors", operation: "inspect", label: "Inspecting errors" };
    case "clear_errors":
      return { type: "PROJECT_INSPECTION", kind: "inspect_errors", operation: "inspect", label: "Clearing stale errors" };
    case "read_runtime_logs":
      return { type: "PROJECT_INSPECTION", kind: "inspect_project", operation: "inspect", label: "Reading runtime logs" };
    case "inspect_dependencies":
      return { type: "PROJECT_INSPECTION", kind: "inspect_dependencies" as any, operation: "inspect", label: "Inspecting dependencies" };
    case "inspect_project":
      return { type: "PROJECT_INSPECTION", kind: "inspect_project", operation: "inspect", label: "Analyzing project structure" };
    case "detect_framework":
      return { type: "PROJECT_INSPECTION", kind: "inspect_project", operation: "inspect", label: "Detecting framework" };
    case "inspect_package_json":
      return {
        type: "FILE_ACTION",
        kind: "read_file",
        operation: "read",
        label: "Inspect package.json",
        affectedFile: "package.json",
      };
    case "git_status":
    case "git_diff":
    case "git_log":
      return { type: "PROJECT_INSPECTION", kind: "inspect_project", operation: "inspect", label: `Git ${name.replace("git_", "")}` };
    case "git_commit":
    case "git_branch":
      return { type: "COMMAND_EXECUTION", kind: "command", operation: "exec", label: `Git ${name.replace("git_", "")}` };
    case "github_repo_operation":
      return { type: "COMMAND_EXECUTION", kind: "command", operation: "exec", label: `GitHub: ${String(args.operation || "repo")}` };
    case "manage_env_vars":
      return { type: "FILE_ACTION", kind: "edit_file", operation: "edit", label: `Env vars (${String(args.action || "list")})`, affectedFile: ".env.local" };
    default:
      return { type: "COMMAND_EXECUTION", kind: "command", operation: "exec", label: name };
  }
}

export function resolveCodexToolStatus(
  name: string,
  args?: Record<string, any>,
  existingFiles?: Record<string, string>
): Exclude<CodexAgentStatusText, null> {
  const p = args?.path ? normalizePath(args.path) : "";
  switch (name) {
    case "read_file":
    case "read_files":
    case "list_files":
    case "glob_files":
    case "search_files":
    case "inspect_project":
    case "detect_framework":
    case "inspect_package_json":
    case "inspect_dependencies":
    case "inspect_errors":
    case "clear_errors":
    case "read_runtime_logs":
      return "Reading Files...";
    case "create_file":
      if (args?.overwrite && p && existingFiles && existingFiles[p] !== undefined) {
        return "Editing Files...";
      }
      return "Creating Files...";
    case "write_file":
      if (p && existingFiles && existingFiles[p] !== undefined) {
        return "Editing Files...";
      }
      return "Creating Files...";
    case "edit_file":
    case "multi_edit":
    case "replace_lines":
      return "Editing Files...";
    case "rename_file":
      return "Renaming Files...";
    case "delete_file":
      return "Deleting Files...";
    case "install_package":
    case "update_dependencies":
    case "uninstall_package":
      return "Installing Packages...";
    case "run_lint":
      return "Linting...";
    case "run_typecheck":
      return "Typechecking...";
    case "run_tests":
      return "Testing...";
    case "run_build":
      return "Running Build...";
    case "run_dev_server":
    case "restart_dev_server":
      return "Starting Dev Server...";
    case "stop_dev_server":
      return "Stopping Dev Server...";
    case "test_preview_route":
      return "Updating Preview...";
    case "execute_command":
    case "git_status":
    case "git_diff":
    case "git_log":
    case "git_commit":
    case "git_branch":
    case "github_repo_operation":
    case "manage_env_vars":
      return "Running Command...";
    default:
      return "Working...";
  }
}

export async function executeCodexTool(
  rawName: string,
  rawArgs: Record<string, any> | undefined,
  state: CodexAgentState
): Promise<Record<string, any>> {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const meta = mapToolMeta(rawName, args);
  const startedAt = Date.now();
  const actionId = `tool_${rawName}_${startedAt}_${Math.random().toString(36).slice(2, 6)}`;

  const finalize = (
    status: "completed" | "failed" | "cancelled",
    payload: Record<string, any>,
    extras: Partial<CodexAgentAction> = {}
  ) => {
    const completedAt = Date.now();
    const durationMs = Math.max(1, completedAt - startedAt);
    emitActionUpsert(state, {
      id: actionId,
      type: meta.type,
      kind: meta.kind,
      operation: meta.operation,
      label: extras.label || meta.label,
      toolName: rawName,
      toolArgs: args,
      affectedFile: extras.affectedFile ?? meta.affectedFile,
      command: extras.command,
      commandOutput: extras.commandOutput,
      exitCode: extras.exitCode,
      errorDetails: extras.errorDetails,
      details: extras.details,
      status,
      timestamp: completedAt,
      startedAt,
      completedAt,
      durationMs,
      durationSec: Number((durationMs / 1000).toFixed(2)),
    });
    return payload;
  };

  if (state.signal?.aborted) {
    return finalize("cancelled", { ok: false, cancelled: true, error: "Cancelled by user." }, {
      details: "Execution aborted",
    });
  }

  if (state.readOnlyPlanMode && !READ_ONLY_TOOLS.has(rawName)) {
    return finalize(
      "failed",
      {
        ok: false,
        error: `Tool "${rawName}" is blocked in Plan mode. Plan mode only allows read-only inspection tools until the user approves the plan.`,
      },
      { errorDetails: "Blocked in read-only Plan mode" }
    );
  }

  state.emit({
    type: "status",
    status: resolveCodexToolStatus(rawName, args, state.files),
  });

  emitActionUpsert(state, {
    id: actionId,
    type: meta.type,
    kind: meta.kind,
    operation: meta.operation,
    label: meta.label,
    toolName: rawName,
    toolArgs: args,
    affectedFile: meta.affectedFile,
    status: "running",
    timestamp: startedAt,
    startedAt,
  });

  try {
    switch (rawName) {
      // ---------------- FILE TOOLS ----------------
      case "read_file": {
        const rel = normalizePath(args.path);
        const diskRes = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
        if (!diskRes.exists && typeof state.files[rel] === "string") {
          codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, state.files[rel]);
        }
        const finalRes = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
        if (!finalRes.exists) {
          return finalize("failed", { ok: false, path: rel, error: `File does not exist: ${rel}` }, { errorDetails: `Not found: ${rel}` });
        }
        const lines = finalRes.content.split("\n");
        const startLine = Math.max(1, Number(args.start_line || 1));
        const endLine = Math.min(lines.length, Number(args.end_line || lines.length));
        const sliced = lines.slice(startLine - 1, endLine).join("\n");
        return finalize(
          "completed",
          {
            ok: true,
            path: rel,
            totalLines: finalRes.lineCount,
            startLine,
            endLine,
            content: sliced.slice(0, 32000),
            truncated: sliced.length > 32000,
          },
          { details: `Read ${endLine - startLine + 1} lines (${finalRes.lineCount} total)` }
        );
      }

      case "read_files": {
        const reqPaths = Array.isArray(args.paths) ? args.paths.slice(0, 12).map((p: any) => normalizePath(p)) : [];
        if (reqPaths.length === 0) {
          return finalize("failed", { ok: false, error: "No file paths provided." }, { errorDetails: "No paths" });
        }
        const results: Array<{ path: string; exists: boolean; lineCount?: number; content?: string }> = [];
        for (const rel of reqPaths) {
          let diskRes = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
          if (!diskRes.exists && typeof state.files[rel] === "string") {
            codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, state.files[rel]);
            diskRes = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
          }
          results.push(
            diskRes.exists
              ? { path: rel, exists: true, lineCount: diskRes.lineCount, content: diskRes.content.slice(0, 16000) }
              : { path: rel, exists: false }
          );
        }
        return finalize(
          "completed",
          { ok: true, count: results.length, files: results },
          { details: `Read ${results.filter((r) => r.exists).length}/${results.length} file(s)` }
        );
      }

      case "create_file": {
        const rel = normalizePath(args.path);
        const content = String(args.content ?? "");
        const isExplicitHtmlSingleFile =
          state.initialFramework !== "Auto" &&
          state.detectedFramework === "HTML" &&
          !state.multiFileHtmlRequested;
        if (isExplicitHtmlSingleFile && rel !== "index.html") {
          return finalize(
            "failed",
            {
              ok: false,
              path: rel,
              error:
                "Single-file HTML mode is active: keep ALL HTML, CSS (<style>), and JavaScript (<script>) inside `index.html` ONLY. Do not create separate CSS, JS, or extra HTML files unless the user explicitly requested multiple files.",
            },
            { errorDetails: `Blocked extra file in single-file HTML mode: ${rel}` }
          );
        }
        const allowOverwrite = Boolean(args.overwrite);
        const existing = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
        if (!allowOverwrite && (existing.exists || state.files[rel] !== undefined)) {
          return finalize(
            "failed",
            { ok: false, path: rel, error: `File already exists: ${rel}. Use edit_file, replace_lines, or write_file instead.` },
            { errorDetails: `Already exists: ${rel}` }
          );
        }
        const written = codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, content);
        state.files[written.path] = content;
        state.activeFile = written.path;
        state.mutatedSinceLastBuild = true;
        if (!isExplicitHtmlSingleFile) {
          state.detectedFramework = detectProjectFramework(
            state.files,
            state.detectedFramework === "Auto" ? undefined : state.detectedFramework
          ).framework;
        }
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize("completed", { ok: true, path: written.path, lineCount: written.lineCount }, { details: `Created ${written.lineCount} lines` });
      }

      case "write_file": {
        const rel = normalizePath(args.path);
        const content = String(args.content ?? "");
        const isExplicitHtmlSingleFile =
          state.initialFramework !== "Auto" &&
          state.detectedFramework === "HTML" &&
          !state.multiFileHtmlRequested;
        if (isExplicitHtmlSingleFile && rel !== "index.html") {
          return finalize(
            "failed",
            {
              ok: false,
              path: rel,
              error:
                "Single-file HTML mode is active: keep ALL HTML, CSS (<style>), and JavaScript (<script>) inside `index.html` ONLY. Do not create separate CSS, JS, or extra HTML files unless the user explicitly requested multiple files.",
            },
            { errorDetails: `Blocked extra file in single-file HTML mode: ${rel}` }
          );
        }
        const existed = state.files[rel] !== undefined;
        const written = codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, content);
        state.files[written.path] = content;
        state.activeFile = written.path;
        state.mutatedSinceLastBuild = true;
        if (!isExplicitHtmlSingleFile) {
          state.detectedFramework = detectProjectFramework(
            state.files,
            state.detectedFramework === "Auto" ? undefined : state.detectedFramework
          ).framework;
        }
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize(
          "completed",
          { ok: true, path: written.path, lineCount: written.lineCount, overwritten: existed },
          {
            label: existed ? `Updated ${written.path}` : `Created ${written.path}`,
            details: `${written.lineCount} lines written`,
          }
        );
      }

      case "edit_file": {
        const rel = normalizePath(args.path);
        const oldText = String(args.old_text ?? "");
        const newText = String(args.new_text ?? "");
        const replaceAll = Boolean(args.replace_all);
        if (typeof state.files[rel] === "string" && !codexSandboxManager.readFile(state.projectId, state.ownerId, rel).exists) {
          codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, state.files[rel]);
        }
        const res = codexSandboxManager.editFile(state.projectId, state.ownerId, rel, oldText, newText, replaceAll);
        if (!res.ok) {
          return finalize("failed", { ok: false, path: rel, error: res.error }, { errorDetails: res.error });
        }
        const updated = codexSandboxManager.readFile(state.projectId, state.ownerId, res.path);
        state.files[res.path] = updated.content;
        state.activeFile = res.path;
        state.mutatedSinceLastBuild = true;
        state.detectedFramework = detectProjectFramework(state.files, state.detectedFramework).framework;
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize(
          "completed",
          { ok: true, path: res.path, replacements: res.replacements, lineCount: res.lineCount },
          { details: `Applied ${res.replacements} replacement(s) (${res.lineCount} lines)` }
        );
      }

      case "multi_edit": {
        const rel = normalizePath(args.path);
        const edits = Array.isArray(args.edits) ? args.edits : [];
        if (edits.length === 0) {
          return finalize("failed", { ok: false, path: rel, error: "No edits array supplied." }, { errorDetails: "Empty edits" });
        }
        if (typeof state.files[rel] === "string" && !codexSandboxManager.readFile(state.projectId, state.ownerId, rel).exists) {
          codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, state.files[rel]);
        }
        const before = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
        if (!before.exists) {
          return finalize("failed", { ok: false, path: rel, error: `File not found: ${rel}` }, { errorDetails: `Not found: ${rel}` });
        }
        let totalReplacements = 0;
        for (let idx = 0; idx < edits.length; idx++) {
          const e = edits[idx];
          const res = codexSandboxManager.editFile(
            state.projectId,
            state.ownerId,
            rel,
            String(e?.old_text ?? ""),
            String(e?.new_text ?? ""),
            Boolean(e?.replace_all)
          );
          if (!res.ok) {
            codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, before.content);
            return finalize(
              "failed",
              { ok: false, path: rel, failedAtIndex: idx, error: res.error },
              { errorDetails: `Edit #${idx + 1} failed: ${res.error}` }
            );
          }
          totalReplacements += res.replacements;
        }
        const updated = codexSandboxManager.readFile(state.projectId, state.ownerId, rel);
        state.files[rel] = updated.content;
        state.activeFile = rel;
        state.mutatedSinceLastBuild = true;
        state.detectedFramework = detectProjectFramework(state.files, state.detectedFramework).framework;
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize(
          "completed",
          { ok: true, path: rel, editsApplied: edits.length, replacements: totalReplacements, lineCount: updated.lineCount },
          { details: `Applied ${edits.length} edits (${totalReplacements} replacements)` }
        );
      }

      case "replace_lines": {
        const rel = normalizePath(args.path);
        const startLine = Number(args.start_line || 1);
        const endLine = Number(args.end_line || startLine);
        const newContent = String(args.new_content ?? "");
        if (typeof state.files[rel] === "string" && !codexSandboxManager.readFile(state.projectId, state.ownerId, rel).exists) {
          codexSandboxManager.writeFile(state.projectId, state.ownerId, rel, state.files[rel]);
        }
        const res = codexSandboxManager.replaceLines(state.projectId, state.ownerId, rel, startLine, endLine, newContent);
        if (!res.ok) {
          return finalize("failed", { ok: false, path: rel, error: res.error }, { errorDetails: res.error });
        }
        const updated = codexSandboxManager.readFile(state.projectId, state.ownerId, res.path);
        state.files[res.path] = updated.content;
        state.activeFile = res.path;
        state.mutatedSinceLastBuild = true;
        state.detectedFramework = detectProjectFramework(state.files, state.detectedFramework).framework;
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize(
          "completed",
          { ok: true, path: res.path, replacedLines: res.replacedLines, lineCount: res.lineCount },
          { details: `Replaced lines ${startLine}-${endLine} (${res.lineCount} total lines)` }
        );
      }

      case "delete_file": {
        const rel = normalizePath(args.path);
        const deleted = codexSandboxManager.deleteFile(state.projectId, state.ownerId, rel);
        const hadInState = state.files[rel] !== undefined;
        delete state.files[rel];
        if (!deleted && !hadInState) {
          return finalize("failed", { ok: false, path: rel, error: `File not found: ${rel}` }, { errorDetails: `Not found: ${rel}` });
        }
        state.mutatedSinceLastBuild = true;
        if (state.activeFile === rel) {
          state.activeFile = Object.keys(state.files)[0] || "";
        }
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize("completed", { ok: true, deleted: rel }, { details: `Removed ${rel} from workspace` });
      }

      case "rename_file": {
        const oldPath = normalizePath(args.old_path);
        const newPath = normalizePath(args.new_path);
        if (state.detectedFramework === "HTML" && !state.multiFileHtmlRequested && newPath !== "index.html") {
          return finalize(
            "failed",
            {
              ok: false,
              error: "Single-file HTML mode is active: keep all code in `index.html` only.",
            },
            { errorDetails: `Blocked rename to ${newPath} in single-file HTML mode` }
          );
        }
        const res = codexSandboxManager.renameFile(state.projectId, state.ownerId, oldPath, newPath);
        if (!res.ok) {
          return finalize("failed", { ok: false, error: res.error }, { errorDetails: res.error });
        }
        if (state.files[oldPath] !== undefined) {
          state.files[newPath] = state.files[oldPath];
          delete state.files[oldPath];
        } else {
          const readNew = codexSandboxManager.readFile(state.projectId, state.ownerId, newPath);
          if (readNew.exists) state.files[newPath] = readNew.content;
        }
        if (state.activeFile === oldPath) state.activeFile = newPath;
        state.mutatedSinceLastBuild = true;
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        return finalize("completed", { ok: true, oldPath, newPath }, { details: `Moved ${oldPath} -> ${newPath}` });
      }

      case "list_files": {
        const tree = codexSandboxManager.listFileTree(state.projectId, state.ownerId);
        const prefix = args.prefix ? normalizePath(args.prefix) : "";
        const filtered = prefix ? tree.filter((f) => f.path.startsWith(prefix)) : tree;
        return finalize(
          "completed",
          {
            ok: true,
            count: filtered.length,
            files: filtered.map((f) => ({ path: f.path, lineCount: f.lineCount, sizeBytes: f.sizeBytes })),
          },
          { details: `Listed ${filtered.length} workspace file(s)` }
        );
      }

      case "glob_files": {
        const pattern = String(args.pattern || "*").trim().replace(/^\/+/, "");
        const tree = codexSandboxManager.listFileTree(state.projectId, state.ownerId);
        const regexSrc = pattern
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*\*/g, "__GLOBSTAR__")
          .replace(/\*/g, "[^/]*")
          .replace(/__GLOBSTAR__/g, ".*");
        const re = new RegExp(`^${regexSrc}$`, "i");
        const matched = tree.filter((f) => re.test(f.path));
        return finalize(
          "completed",
          {
            ok: true,
            pattern,
            count: matched.length,
            files: matched.map((f) => ({ path: f.path, lineCount: f.lineCount, sizeBytes: f.sizeBytes })),
          },
          { details: `Matched ${matched.length} file(s) for ${pattern}` }
        );
      }

      case "search_files": {
        const query = String(args.query || "");
        const res = codexSandboxManager.searchFiles(state.projectId, state.ownerId, query, {
          isRegex: Boolean(args.is_regex),
          filePattern: args.file_pattern ? String(args.file_pattern) : undefined,
        });
        if (res.error) {
          return finalize("failed", { ok: false, error: res.error }, { errorDetails: res.error });
        }
        const ctxLines = Math.max(0, Math.min(Number(args.context_lines || 0), 5));
        const enrichedMatches =
          ctxLines > 0
            ? res.matches.map((m) => {
                const fileText = state.files[m.file] || codexSandboxManager.readFile(state.projectId, state.ownerId, m.file).content || "";
                const allLines = fileText.split("\n");
                const startIdx = Math.max(0, m.line - 1 - ctxLines);
                const endIdx = Math.min(allLines.length, m.line + ctxLines);
                return {
                  ...m,
                  context: allLines.slice(startIdx, endIdx).map((l, idx) => `${startIdx + idx + 1}: ${l}`).join("\n"),
                };
              })
            : res.matches;
        return finalize(
          "completed",
          { ok: true, searchedFiles: res.searchedFiles, truncated: res.truncated, matches: enrichedMatches },
          { details: `${res.matches.length} match(es) across ${res.searchedFiles} file(s)` }
        );
      }

      // ---------------- TERMINAL TOOLS ----------------
      case "execute_command": {
        const cmd = String(args.command || "").trim();
        const timeoutMs = args.timeout_ms ? Math.min(Number(args.timeout_ms), 300000) : 120000;
        const result = await codexSandboxManager.execCommand(state.projectId, state.ownerId, cmd, {
          timeoutMs,
          signal: state.signal,
          onOutput: (stream, chunk) => {
            state.emit({ type: "terminal", stream, output: chunk, command: cmd });
          },
        });
        if (result.cancelled) {
          return finalize(
            "cancelled",
            { ok: false, cancelled: true, exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr },
            { command: cmd, commandOutput: result.combinedOutput.slice(0, 3000), exitCode: result.exitCode }
          );
        }
        if (!result.success) {
          codexSandboxManager.recordDiagnostic(state.projectId, "command", `${cmd} failed (exit ${result.exitCode})`, result.combinedOutput);
        }
        return finalize(
          result.success ? "completed" : "failed",
          {
            ok: result.success,
            command: cmd,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            stdout: result.stdout.slice(0, 6000),
            stderr: result.stderr.slice(0, 4000),
          },
          {
            command: cmd,
            commandOutput: result.combinedOutput.slice(0, 3000),
            exitCode: result.exitCode,
            errorDetails: result.success ? undefined : result.combinedOutput.slice(0, 2000),
          }
        );
      }

      case "install_package": {
        const packages = Array.isArray(args.packages) ? args.packages.map((p: any) => String(p).trim()).filter(Boolean) : [];
        const safePkgs = packages.filter((p) => /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(@[a-z0-9-._^~>=<]+)?$/i.test(p));
        if (safePkgs.length === 0) {
          return finalize("failed", { ok: false, error: "No valid npm package names supplied." }, { errorDetails: "Invalid package name(s)" });
        }

        // Parse base package names without version tags so cached/runtime symlinks avoid slow redundant downloads
        const stripPkgVersion = (spec: string) => {
          if (spec.startsWith("@")) {
            const idx = spec.indexOf("@", 1);
            return idx > 0 ? spec.slice(0, idx) : spec;
          }
          const idx = spec.indexOf("@");
          return idx > 0 ? spec.slice(0, idx) : spec;
        };

        // 1. Update package.json first so adapter runtime detection sees requested deps cleanly
        let pkgObj: any = {
          name: state.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-codex-app",
          private: true,
          version: "1.0.0",
          dependencies: {},
          devDependencies: {},
        };
        const existingPkgRaw = state.files["package.json"] || codexSandboxManager.readFile(state.projectId, state.ownerId, "package.json").content;
        if (existingPkgRaw) {
          try {
            pkgObj = JSON.parse(existingPkgRaw);
          } catch {}
        }
        const targetBucket = args.dev ? "devDependencies" : "dependencies";
        pkgObj[targetBucket] = pkgObj[targetBucket] || {};
        for (const spec of safePkgs) {
          const cleanName = stripPkgVersion(spec);
          if (!pkgObj[targetBucket][cleanName]) {
            pkgObj[targetBucket][cleanName] = "latest";
          }
        }
        const serializedPkg = JSON.stringify(pkgObj, null, 2);
        codexSandboxManager.writeFile(state.projectId, state.ownerId, "package.json", serializedPkg);
        state.files["package.json"] = serializedPkg;
        state.detectedFramework = detectProjectFramework(state.files, state.detectedFramework).framework;

        // 2. Link cached runtime + host shared modules before touching npm network!
        const adapter = getFrameworkAdapter(state.detectedFramework);
        const preInstall = await adapter.installDependencies(makeCtx(state));
        const workspaceDir = codexSandboxManager.getWorkspacePath(state.projectId, state.ownerId);
        const cleanNames = safePkgs.map(stripPkgVersion);
        const fwTag =
          state.detectedFramework === "Next.js"
            ? "nextjs"
            : state.detectedFramework === "Vue"
            ? "vue"
            : state.detectedFramework === "Angular"
            ? "angular"
            : state.detectedFramework === "XR Blocks"
            ? "xrblocks"
            : "react";
        const { needsNpmInstall } = codexSandboxManager.linkOrCacheModules(workspaceDir, cleanNames, fwTag);

        const missingSpecs = safePkgs.filter((spec) => needsNpmInstall.includes(stripPkgVersion(spec)));
        if (missingSpecs.length === 0 && preInstall.success) {
          state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
          return finalize(
            "completed",
            {
              ok: true,
              installed: safePkgs,
              exitCode: 0,
              stdout: `Linked and resolved ${safePkgs.join(", ")} from sandbox cache.`,
              stderr: "",
            },
            {
              label: `Resolved ${safePkgs.join(", ")}`,
              command: "sandbox-resolve-deps",
              commandOutput: `Instant cache link succeeded for: ${safePkgs.join(", ")}`,
              exitCode: 0,
            }
          );
        }

        // 3. Only npm-install packages not already present in cache/host!
        const toInstall = missingSpecs.length > 0 ? missingSpecs : safePkgs;
        const devFlag = args.dev ? "--save-dev " : "";
        const cmd = `npm install --no-audit --no-fund --prefer-offline --legacy-peer-deps ${devFlag}${toInstall.join(" ")}`;
        const res = await codexSandboxManager.execCommand(state.projectId, state.ownerId, cmd, {
          timeoutMs: 240000,
          signal: state.signal,
          onOutput: (stream, chunk) => state.emit({ type: "terminal", stream, output: chunk, command: cmd }),
        });

        const pkgDisk = codexSandboxManager.readFile(state.projectId, state.ownerId, "package.json");
        if (pkgDisk.exists) {
          state.files["package.json"] = pkgDisk.content;
          state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        }

        return finalize(
          res.success ? "completed" : "failed",
          {
            ok: res.success,
            installed: safePkgs,
            exitCode: res.exitCode,
            stdout: res.stdout.slice(0, 4000),
            stderr: res.stderr.slice(0, 4000),
          },
          {
            label: res.success ? `Installed ${safePkgs.join(", ")}` : `Failed installing ${safePkgs.join(", ")}`,
            command: cmd,
            commandOutput: res.combinedOutput.slice(0, 2500),
            exitCode: res.exitCode,
            errorDetails: res.success ? undefined : res.combinedOutput.slice(0, 2000),
          }
        );
      }

      case "uninstall_package": {
        const packages = Array.isArray(args.packages) ? args.packages.map((p: any) => String(p).trim()).filter(Boolean) : [];
        const safePkgs = packages.filter((p) => /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i.test(p));
        if (safePkgs.length === 0) {
          return finalize("failed", { ok: false, error: "No valid npm package names supplied." }, { errorDetails: "Invalid package name(s)" });
        }
        const cmd = `npm uninstall --no-audit --no-fund ${safePkgs.join(" ")}`;
        const res = await codexSandboxManager.execCommand(state.projectId, state.ownerId, cmd, {
          timeoutMs: 90000,
          signal: state.signal,
          onOutput: (stream, chunk) => state.emit({ type: "terminal", stream, output: chunk, command: cmd }),
        });
        const pkgDisk = codexSandboxManager.readFile(state.projectId, state.ownerId, "package.json");
        if (pkgDisk.exists) {
          state.files["package.json"] = pkgDisk.content;
          state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });
        }
        return finalize(
          res.success ? "completed" : "failed",
          { ok: res.success, uninstalled: safePkgs, exitCode: res.exitCode, output: res.combinedOutput.slice(0, 3000) },
          { command: cmd, commandOutput: res.combinedOutput.slice(0, 2000), exitCode: res.exitCode }
        );
      }

      case "run_dev_server":
      case "restart_dev_server": {
        const overrideFw = codexRuntimeManager.getFrameworkOverride(state.projectId) || state.detectedFramework;
        const runtimeStatus = await codexRuntimeManager.syncAndStart(makeCtx(state), {
          startServer: true,
          forceRestart: rawName === "restart_dev_server" || Boolean(args.force_restart),
          overrideFramework: overrideFw,
        });
        state.runtimeStatus = runtimeStatus;
        state.emit({ type: "runtime", runtime: runtimeStatus });
        const ok = runtimeStatus.state === "running" && runtimeStatus.phase !== "build_failed" && runtimeStatus.phase !== "unavailable";
        return finalize(
          ok ? "completed" : "failed",
          {
            ok,
            state: runtimeStatus.state,
            phase: runtimeStatus.phase,
            statusText: runtimeStatus.statusText,
            previewMode: runtimeStatus.previewMode,
            port: runtimeStatus.port,
            previewUrl: runtimeStatus.previewUrl,
            apkAvailable: runtimeStatus.apkAvailable,
            emulatorUrl: runtimeStatus.emulatorUrl,
            logs: runtimeStatus.logs.slice(-12),
            errors: runtimeStatus.errors,
            limitations: runtimeStatus.limitations || [],
          },
          {
            details:
              runtimeStatus.statusText ||
              runtimeStatus.logs.slice(-2).join(" | ") ||
              runtimeStatus.limitations?.[0],
            errorDetails: runtimeStatus.errors.length > 0 ? runtimeStatus.errors.join("\n") : undefined,
          }
        );
      }

      case "test_preview_route": {
        const proc = codexSandboxManager.getProcessInfo(state.projectId);
        const routePath = String(args.route_path || "/").startsWith("/")
          ? String(args.route_path || "/")
          : `/${String(args.route_path)}`;
        const method = String(args.method || "GET").toUpperCase();
        let targetUrl = "";
        if (proc && proc.port && proc.state === "running") {
          const prefix =
            state.detectedFramework === "HTML"
              ? ""
              : `/api/codex/sandbox/${encodeURIComponent(state.projectId)}/preview`;
          targetUrl = `http://127.0.0.1:${proc.port}${prefix}${routePath === "/" ? "/" : routePath}`;
        } else if (state.detectedFramework === "HTML" || codexSandboxManager.readFile(state.projectId, state.ownerId, "index.html").exists) {
          const appPort = process.env.PORT || 3000;
          const token = codexSandboxManager.signPreviewToken(state.projectId, state.ownerId);
          targetUrl = `http://127.0.0.1:${appPort}/api/codex/sandbox/${encodeURIComponent(state.projectId)}/preview${routePath}?token=${encodeURIComponent(token)}`;
        } else {
          return finalize(
            "failed",
            { ok: false, error: "Preview server is not currently running. Call run_dev_server first." },
            { errorDetails: "Server not running" }
          );
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const resp = await fetch(targetUrl, {
            method,
            headers: args.body_json ? { "Content-Type": "application/json" } : undefined,
            body: method !== "GET" && method !== "HEAD" && args.body_json ? String(args.body_json) : undefined,
            signal: controller.signal,
          });
          const bodyText = await resp.text();
          return finalize(
            resp.ok ? "completed" : "failed",
            {
              ok: resp.ok,
              url: targetUrl,
              status: resp.status,
              contentType: resp.headers.get("content-type") || "",
              bodyPreview: bodyText.slice(0, 6000),
            },
            {
              details: `HTTP ${resp.status} (${resp.headers.get("content-type") || "unknown"})`,
              errorDetails: resp.ok ? undefined : `HTTP ${resp.status}: ${bodyText.slice(0, 500)}`,
            }
          );
        } catch (err: any) {
          return finalize(
            "failed",
            { ok: false, url: targetUrl, error: err?.message || "HTTP probe failed" },
            { errorDetails: err?.message || "Probe error" }
          );
        } finally {
          clearTimeout(timer);
        }
      }

      case "stop_dev_server": {
        const runtimeStatus = await codexRuntimeManager.stopRuntime(makeCtx(state));
        state.runtimeStatus = runtimeStatus;
        state.emit({ type: "runtime", runtime: runtimeStatus });
        return finalize("completed", { ok: true, state: "stopped", phase: "stopped" }, { details: "Development server stopped" });
      }

      // ---------------- DEVELOPMENT TOOLS ----------------
      case "run_lint": {
        const adapter = getFrameworkAdapter(state.detectedFramework);
        const res = await adapter.runLint(makeCtx(state));
        state.lastLint = res;
        codexSandboxManager.clearDiagnostics(state.projectId, "lint");
        if (!res.success) {
          codexSandboxManager.recordDiagnostic(state.projectId, "lint", "Lint check failed", res.combinedOutput);
        }
        state.emit({ type: "terminal", stream: res.success ? "stdout" : "stderr", output: res.combinedOutput, command: res.command, exitCode: res.exitCode });
        return finalize(
          res.success ? "completed" : "failed",
          {
            ok: res.success,
            exitCode: res.exitCode,
            command: res.command,
            errors: res.errors || [],
            warnings: res.warnings || [],
            output: res.combinedOutput.slice(0, 6000),
          },
          {
            label: res.success ? `Lint passed (${res.command})` : `Lint failed (${res.command})`,
            command: res.command,
            commandOutput: res.combinedOutput.slice(0, 2500),
            exitCode: res.exitCode,
            errorDetails: res.success ? undefined : (res.errors || [res.stderr]).join("\n").slice(0, 2000),
          }
        );
      }

      case "run_typecheck": {
        const adapter = getFrameworkAdapter(state.detectedFramework);
        const res = await adapter.runTypecheck(makeCtx(state));
        state.lastTypecheck = res;
        codexSandboxManager.clearDiagnostics(state.projectId, "typecheck");
        if (!res.success) {
          codexSandboxManager.recordDiagnostic(state.projectId, "typecheck", "Typecheck failed", res.combinedOutput);
        }
        state.emit({ type: "terminal", stream: res.success ? "stdout" : "stderr", output: res.combinedOutput, command: res.command, exitCode: res.exitCode });
        return finalize(
          res.success ? "completed" : "failed",
          {
            ok: res.success,
            exitCode: res.exitCode,
            command: res.command,
            errors: res.errors || [],
            output: res.combinedOutput.slice(0, 6000),
          },
          {
            label: res.success ? `Typecheck passed (${res.command})` : `Typecheck failed (${res.command})`,
            command: res.command,
            commandOutput: res.combinedOutput.slice(0, 2500),
            exitCode: res.exitCode,
            errorDetails: res.success ? undefined : (res.errors || [res.stderr]).join("\n").slice(0, 2000),
          }
        );
      }

      case "run_tests": {
        const adapter = getFrameworkAdapter(state.detectedFramework);
        const res = await adapter.runTests(makeCtx(state));
        state.lastTests = res;
        codexSandboxManager.clearDiagnostics(state.projectId, "test");
        if (!res.success) {
          codexSandboxManager.recordDiagnostic(state.projectId, "test", "Tests failed", res.combinedOutput);
        }
        state.emit({ type: "terminal", stream: res.success ? "stdout" : "stderr", output: res.combinedOutput, command: res.command, exitCode: res.exitCode });
        return finalize(
          res.success ? "completed" : "failed",
          {
            ok: res.success,
            exitCode: res.exitCode,
            command: res.command,
            errors: res.errors || [],
            output: res.combinedOutput.slice(0, 6000),
          },
          {
            label: res.success ? `Tests passed (${res.command})` : `Tests failed (${res.command})`,
            command: res.command,
            commandOutput: res.combinedOutput.slice(0, 2500),
            exitCode: res.exitCode,
            errorDetails: res.success ? undefined : (res.errors || [res.stderr]).join("\n").slice(0, 2000),
          }
        );
      }

      case "run_build": {
        const adapter = getFrameworkAdapter(state.detectedFramework);
        const res = await adapter.buildProject(makeCtx(state));
        const buildLog: CodexBuildLog = {
          success: res.success,
          exitCode: res.exitCode,
          command: res.command,
          stdout: res.stdout,
          stderr: res.stderr,
          errors: res.errors || [],
          warnings: res.warnings,
          apkAvailable: Boolean(res.apkPath),
          apkPath: res.apkPath || null,
          timestamp: Date.now(),
        };
        state.lastBuild = buildLog;
        if (res.success) {
          state.mutatedSinceLastBuild = false;
          codexSandboxManager.clearDiagnostics(state.projectId, "build");
        } else {
          codexSandboxManager.recordDiagnostic(state.projectId, "build", `Build failed (${res.command})`, res.combinedOutput);
        }
        state.emit({ type: "build", build: buildLog });
        state.emit({ type: "terminal", stream: res.success ? "stdout" : "stderr", output: res.combinedOutput, command: res.command, exitCode: res.exitCode });
        return finalize(
          res.success ? "completed" : "failed",
          {
            ok: res.success,
            exitCode: res.exitCode,
            command: res.command,
            errors: buildLog.errors,
            limitations: res.limitations,
            output: res.combinedOutput.slice(0, 6000),
          },
          {
            label: res.success ? `Build succeeded (${res.command})` : `Build failed (${res.command})`,
            command: res.command,
            commandOutput: res.combinedOutput.slice(0, 2500),
            exitCode: res.exitCode,
            errorDetails: res.success ? undefined : buildLog.errors.join("\n") || res.stderr.slice(0, 2000),
          }
        );
      }

      case "inspect_errors": {
        const diags = codexSandboxManager.getDiagnostics(state.projectId);
        const procErrors = codexSandboxManager.getProcessInfo(state.projectId)?.errors || [];
        const runtime = codexRuntimeManager.getStatus(state.projectId);
        const consoleErrors = codexRuntimeManager
          .getConsoleEntries(state.projectId)
          .filter((e) => e.level === "error")
          .slice(-15);
        const adapter = getFrameworkAdapter(state.detectedFramework);
        const validation = adapter.validateProject(state.files);
        return finalize(
          "completed",
          {
            ok: true,
            diagnostics: diags,
            runtimePhase: runtime?.phase || null,
            runtimeErrors: Array.from(new Set([...procErrors, ...(runtime?.errors || [])])),
            browserConsoleErrors: consoleErrors,
            syntaxValidationErrors: validation.errors,
            lastBuildErrors: state.lastBuild && !state.lastBuild.success ? state.lastBuild.errors : [],
          },
          {
            details: `${diags.length} diagnostic(s), ${consoleErrors.length} browser error(s), ${validation.errors.length} validation error(s)`,
          }
        );
      }

      case "clear_errors": {
        const source = args.source && args.source !== "all" ? (String(args.source) as any) : undefined;
        codexSandboxManager.clearDiagnostics(state.projectId, source);
        if (!source || source === "browser") {
          codexRuntimeManager.clearConsole(state.projectId);
        }
        return finalize("completed", { ok: true, cleared: source || "all" }, { details: `Cleared ${source || "all"} diagnostics` });
      }

      case "read_runtime_logs": {
        const tail = Math.max(5, Math.min(Number(args.tail || 40), 150));
        const proc = codexSandboxManager.getProcessInfo(state.projectId);
        const runtime = codexRuntimeManager.getStatus(state.projectId);
        const consoleEntries = codexRuntimeManager.getConsoleEntries(state.projectId).slice(-tail);
        return finalize(
          "completed",
          {
            ok: true,
            state: proc?.state || runtime?.state || "stopped",
            phase: runtime?.phase || "stopped",
            port: proc?.port || runtime?.port || null,
            previewUrl: runtime?.previewUrl || null,
            serverLogs: (proc?.logs || []).slice(-tail),
            serverErrors: (proc?.errors || []).slice(-tail),
            browserConsole: consoleEntries,
          },
          { details: `${(proc?.logs || []).length} server logs, ${consoleEntries.length} browser entries` }
        );
      }

      case "inspect_dependencies": {
        const index = buildProjectIndex(state.files, state.detectedFramework);
        const externalImports = new Set<string>();
        for (const f of index.files) {
          for (const imp of f.imports) {
            if (!imp.startsWith(".") && !imp.startsWith("@/")) {
              const parts = imp.split("/");
              externalImports.add(imp.startsWith("@") && parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0]);
            }
          }
        }
        return finalize(
          "completed",
          {
            ok: true,
            framework: index.framework,
            packageJson: index.packageJson,
            requirementsTxt: state.files["requirements.txt"] || null,
            importedPackages: Array.from(externalImports).sort(),
          },
          { details: `Found ${externalImports.size} imported package(s)` }
        );
      }

      // ---------------- PROJECT TOOLS ----------------
      case "inspect_project": {
        const index = buildProjectIndex(state.files, state.detectedFramework);
        state.detectedFramework = index.framework;
        return finalize(
          "completed",
          {
            ok: true,
            sandboxProvider: getActiveSandboxProviderStatus(),
            summary: formatProjectIndexSummary(index),
            index,
          },
          { details: `Indexed ${index.totalFiles} files (${index.framework})` }
        );
      }

      case "detect_framework": {
        const detected = detectProjectFramework(state.files, state.detectedFramework);
        state.detectedFramework = detected.framework;
        return finalize("completed", { ok: true, ...detected }, { details: `${detected.framework} (${detected.reason})` });
      }

      case "inspect_package_json": {
        const raw = state.files["package.json"] || codexSandboxManager.readFile(state.projectId, state.ownerId, "package.json").content;
        if (!raw) {
          return finalize(
            "completed",
            {
              ok: true,
              exists: false,
              requirementsTxt: state.files["requirements.txt"] || null,
            },
            { details: "No package.json present in workspace" }
          );
        }
        let parsed: any = null;
        try {
          parsed = JSON.parse(raw);
        } catch {}
        return finalize("completed", { ok: true, exists: true, parsed, raw }, { details: "Read package.json" });
      }

      case "update_dependencies": {
        let pkg: any = {
          name: state.projectName.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "adi-codex-app",
          private: true,
          version: "1.0.0",
          dependencies: {},
          devDependencies: {},
        };
        if (state.files["package.json"]) {
          try {
            pkg = JSON.parse(state.files["package.json"]);
          } catch {}
        }
        pkg.dependencies = pkg.dependencies || {};
        pkg.devDependencies = pkg.devDependencies || {};
        if (Array.isArray(args.packages)) {
          for (const item of args.packages) {
            const pName = String(item?.name || "").trim();
            if (!pName) continue;
            const pVer = String(item?.version || "latest").trim() || "latest";
            if (item?.dev) pkg.devDependencies[pName] = pVer;
            else pkg.dependencies[pName] = pVer;
          }
        }
        // Backward-compat if object maps are ever passed directly
        if (args.dependencies && typeof args.dependencies === "object") {
          Object.assign(pkg.dependencies, args.dependencies);
        }
        if (args.dev_dependencies && typeof args.dev_dependencies === "object") {
          Object.assign(pkg.devDependencies, args.dev_dependencies);
        }

        const serialized = JSON.stringify(pkg, null, 2);
        codexSandboxManager.writeFile(state.projectId, state.ownerId, "package.json", serialized);
        state.files["package.json"] = serialized;
        state.mutatedSinceLastBuild = true;
        state.emit({ type: "files", files: { ...state.files }, activeFile: state.activeFile, detectedFramework: state.detectedFramework });

        let installResult: AdapterCommandResult | null = null;
        if (args.install_now !== false) {
          const adapter = getFrameworkAdapter(state.detectedFramework);
          installResult = await adapter.installDependencies(makeCtx(state));
        }

        const ok = installResult ? installResult.success : true;
        return finalize(
          ok ? "completed" : "failed",
          {
            ok,
            packageJson: pkg,
            installResult: installResult
              ? {
                  success: installResult.success,
                  exitCode: installResult.exitCode,
                  output: installResult.combinedOutput.slice(0, 3000),
                }
              : null,
          },
          {
            details: ok ? "Updated package.json & resolved dependencies" : installResult?.stderr,
            errorDetails: ok ? undefined : installResult?.combinedOutput.slice(0, 1500),
          }
        );
      }

      // ---------------- GIT, GITHUB & ENV TOOLS ----------------
      case "git_status":
      case "git_diff":
      case "git_log":
      case "git_commit":
      case "git_branch": {
        const fsMod = await import("fs");
        const pathMod = await import("path");
        const wsDir = codexSandboxManager.ensureWorkspace(state.projectId, state.ownerId, state.isPublic);
        if (!fsMod.existsSync(pathMod.join(wsDir, ".git"))) {
          await codexSandboxManager.execCommand(state.projectId, state.ownerId, "git init && git config user.name \"Adi Codex\" && git config user.email \"codex@adi.ai\"", {
            timeoutMs: 15000,
          });
        }
        let gitCmd = "";
        if (rawName === "git_status") {
          gitCmd = args.short ? "git status -s" : "git status";
        } else if (rawName === "git_diff") {
          const staged = args.staged ? "--cached " : "";
          const fileArg = args.path ? ` -- ${normalizePath(args.path)}` : "";
          gitCmd = `git diff ${staged}${fileArg}`.trim();
        } else if (rawName === "git_log") {
          const lim = Math.max(1, Math.min(30, Number(args.limit || 10)));
          gitCmd = `git log -n ${lim} --oneline`;
        } else if (rawName === "git_commit") {
          const msg = String(args.message || "Update workspace").replace(/"/g, "'").slice(0, 200);
          const stageFiles = Array.isArray(args.files) && args.files.length > 0
            ? args.files.map((f: any) => normalizePath(f)).join(" ")
            : ".";
          gitCmd = `git add ${stageFiles} && git commit -m "${msg}"`;
        } else if (rawName === "git_branch") {
          const action = String(args.action || "list");
          const bName = String(args.branch_name || "").replace(/[^a-zA-Z0-9._/-]/g, "");
          if (action === "list") gitCmd = "git branch -a";
          else if (action === "create") {
            if (!bName) return finalize("failed", { ok: false, error: "branch_name required" });
            gitCmd = `git checkout -b ${bName}`;
          } else {
            if (!bName) return finalize("failed", { ok: false, error: "branch_name required" });
            gitCmd = `git checkout ${bName}`;
          }
        }
        const gRes = await codexSandboxManager.execCommand(state.projectId, state.ownerId, gitCmd, { timeoutMs: 25000 });
        return finalize(
          gRes.success ? "completed" : "failed",
          {
            ok: gRes.success,
            command: gitCmd,
            exitCode: gRes.exitCode,
            output: gRes.combinedOutput.slice(0, 8000),
          },
          {
            command: gitCmd,
            commandOutput: gRes.combinedOutput.slice(0, 2500),
            exitCode: gRes.exitCode,
            errorDetails: gRes.success ? undefined : gRes.combinedOutput.slice(0, 1500),
          }
        );
      }

      case "github_repo_operation": {
        const op = String(args.operation || "");
        const isWrite = op === "createIssue" || op === "createPullRequest";
        if (isWrite && !args.confirmed) {
          return finalize("failed", {
            ok: false,
            requiresConfirmation: true,
            error: `GitHub ${op} mutates a remote repository and requires explicit confirmation (confirmed: true).`,
          });
        }
        const { executePluginToolOnBackend } = await import("./plugins/pluginBackend.js");
        const toolRes = await executePluginToolOnBackend(state.ownerId, "github", op, {
          owner: args.owner,
          repo: args.repo,
          path: args.path,
          query: args.query,
          title: args.title,
          body: args.body,
          head: args.head,
          base: args.base,
        });
        return finalize(
          toolRes.success ? "completed" : "failed",
          toolRes,
          {
            details: toolRes.success ? `GitHub ${op} succeeded` : toolRes.error,
            errorDetails: toolRes.success ? undefined : toolRes.error,
          }
        );
      }

      case "manage_env_vars": {
        const action = String(args.action || "list");
        const fsMod = await import("fs");
        const pathMod = await import("path");
        const wsDir = codexSandboxManager.ensureWorkspace(state.projectId, state.ownerId, state.isPublic);
        const envPath = pathMod.join(wsDir, ".env.local");
        const currentSecrets: Record<string, string> = { ...(state.secrets || {}) };
        if (fsMod.existsSync(envPath)) {
          const rawEnv = fsMod.readFileSync(envPath, "utf8");
          for (const line of rawEnv.split(/\r?\n/)) {
            const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
            if (m) {
              let val = m[2].trim();
              if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                try {
                  val = JSON.parse(val);
                } catch {
                  val = val.slice(1, -1);
                }
              }
              currentSecrets[m[1].toUpperCase()] = val;
            }
          }
        }
        if (action === "list") {
          const masked = Object.entries(currentSecrets).map(([k, v]) => ({
            key: k,
            maskedValue: v.length > 6 ? `${v.slice(0, 2)}***${v.slice(-2)}` : "***",
          }));
          return finalize("completed", { ok: true, count: masked.length, variables: masked });
        }
        const key = String(args.key || "").trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9_]{1,64}$/.test(key)) {
          return finalize("failed", { ok: false, error: "Invalid env var key (use UPPER_SNAKE_CASE)." });
        }
        if (action === "set") {
          currentSecrets[key] = String(args.value ?? "");
        } else if (action === "delete") {
          delete currentSecrets[key];
        } else {
          return finalize("failed", { ok: false, error: `Unsupported action: ${action}` });
        }
        state.secrets = currentSecrets;
        const envBody = Object.entries(currentSecrets)
          .map(([k, v]) => `${k}=${JSON.stringify(String(v))}`)
          .join("\n");
        fsMod.writeFileSync(envPath, envBody ? envBody + "\n" : "", { mode: 0o600 });
        return finalize("completed", {
          ok: true,
          action,
          key,
          totalVariables: Object.keys(currentSecrets).length,
        });
      }

      default:
        return finalize("failed", { ok: false, error: `Unknown tool: ${rawName}` }, { errorDetails: `Unknown tool ${rawName}` });
    }
  } catch (err: any) {
    const msg = err?.message || String(err);
    return finalize("failed", { ok: false, error: msg }, { errorDetails: msg });
  }
}
