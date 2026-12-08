import fs from "fs";
import path from "path";
import type {
  AuteToolAvailability,
  AuteToolContext,
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../../types/aute.js";

const FORBIDDEN_WORKSPACE_NAMES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  ".adi_plugin_vault.json",
  ".adi_aute_policies.json",
  ".adi_aute_audit.json",
  ".adi_mcp_servers.json",
  ".adi_user_vaults.json",
]);

function resolveSafeWorkspacePath(rootDir: string, relativePath: string): string {
  const cleanRel = String(relativePath || ".").trim() || ".";
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, cleanRel);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error("Path traversal outside allowed workspace root is forbidden.");
  }
  const baseName = path.basename(resolvedTarget).toLowerCase();
  if (FORBIDDEN_WORKSPACE_NAMES.has(baseName) || baseName.startsWith(".env") || baseName.startsWith(".adi_")) {
    throw new Error(`Access to protected file "${baseName}" is forbidden.`);
  }
  return resolvedTarget;
}

function escapeCsvCell(value: any): string {
  const s = value == null ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function createArtifactAndWorkspaceTools(): AuteToolDefinition[] {
  const createCsvTool: AuteToolDefinition = {
    id: "create_spreadsheet_csv",
    name: "create_spreadsheet_csv",
    displayName: "Create CSV Spreadsheet Artifact",
    description:
      "Create a clean, downloadable RFC-4180 CSV spreadsheet from headers and 2D row arrays. Outputs downloadable artifact content and spreadsheet payload ready for Google Sheets or Drive.",
    category: "artifact",
    inputSchema: {
      type: "object",
      properties: {
        filename: { type: "string", description: "Output filename ending in .csv", default: "dataset.csv" },
        headers: {
          type: "array",
          items: { type: "string" },
          description: "Column headers row",
        },
        rows: {
          type: "array",
          items: { type: "array", items: { type: "string" } },
          description: "2D array of table rows",
        },
      },
      required: ["headers", "rows"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 10_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["csv", "spreadsheet", "excel", "table", "dataset", "rows"],
    handler: async (args): Promise<AuteToolHandlerResult> => {
      const headers = Array.isArray(args.headers) ? args.headers : [];
      const rows = Array.isArray(args.rows) ? args.rows : [];
      let filename = String(args.filename || "adi_dataset.csv").trim();
      if (!filename.toLowerCase().endsWith(".csv")) {
        filename += ".csv";
      }

      const allRows = [headers, ...rows];
      const csvText = allRows
        .map((row) => (Array.isArray(row) ? row.map(escapeCsvCell).join(",") : escapeCsvCell(row)))
        .join("\r\n");

      return {
        success: true,
        data: {
          filename,
          mimeType: "text/csv",
          rowCount: rows.length,
          columnCount: headers.length,
          headers,
          rows: allRows,
          csvContent: csvText,
        },
        artifacts: [
          {
            filename,
            mimeType: "text/csv",
            content: csvText,
          },
        ],
      };
    },
  };

  const listWorkspaceFiles: AuteToolDefinition = {
    id: "workspace_list_files",
    name: "workspace_list_files",
    displayName: "List Workspace Files",
    description: "List non-secret files inside a permitted directory relative to the active workspace.",
    category: "workspace",
    inputSchema: {
      type: "object",
      properties: {
        directory: { type: "string", description: "Relative subdirectory path (default '.')", default: "." },
      },
    },
    requiredPermissions: ["workspace:read"],
    authRequirement: "firebase_user",
    timeoutMs: 8_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "codex",
    keywords: ["list files", "workspace", "directory"],
    getAvailability: (ctx: AuteToolContext): AuteToolAvailability => {
      if (!ctx.isAuthenticated) {
        return { status: "requires_auth", reason: "Sign in required for workspace inspection." };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const root = ctx.allowedWorkspaceRoot || process.cwd();
      const targetDir = resolveSafeWorkspacePath(root, args.directory || ".");
      if (!fs.existsSync(targetDir)) {
        return { success: false, error: `Directory "${args.directory}" does not exist.` };
      }
      const stat = fs.statSync(targetDir);
      if (!stat.isDirectory()) {
        return { success: false, error: `"${args.directory}" is not a directory.` };
      }
      const entries = fs
        .readdirSync(targetDir, { withFileTypes: true })
        .filter((e) => !FORBIDDEN_WORKSPACE_NAMES.has(e.name.toLowerCase()) && !e.name.startsWith(".env") && e.name !== "node_modules" && e.name !== ".git")
        .slice(0, 100)
        .map((e) => ({ name: e.name, type: e.isDirectory() ? "directory" : "file" }));

      return {
        success: true,
        data: { directory: args.directory || ".", entries },
      };
    },
  };

  const readWorkspaceFile: AuteToolDefinition = {
    id: "workspace_read_file",
    name: "workspace_read_file",
    displayName: "Read Workspace File",
    description: "Read a text file inside the permitted workspace root with path-traversal and secret-file protection.",
    category: "workspace",
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string", description: "Relative file path within workspace", minLength: 1 },
        maxChars: { type: "integer", minimum: 100, maximum: 24000, default: 12000 },
      },
      required: ["filePath"],
    },
    requiredPermissions: ["workspace:read"],
    authRequirement: "firebase_user",
    timeoutMs: 8_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "codex",
    keywords: ["read file", "inspect file", "workspace file"],
    getAvailability: (ctx: AuteToolContext): AuteToolAvailability => {
      if (!ctx.isAuthenticated) {
        return { status: "requires_auth", reason: "Sign in required for workspace inspection." };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const root = ctx.allowedWorkspaceRoot || process.cwd();
      const targetFile = resolveSafeWorkspacePath(root, String(args.filePath));
      if (!fs.existsSync(targetFile)) {
        return { success: false, error: `File "${args.filePath}" was not found.` };
      }
      const stat = fs.statSync(targetFile);
      if (!stat.isFile()) {
        return { success: false, error: `"${args.filePath}" is not a file.` };
      }
      const maxChars = Math.min(24000, Math.max(100, Number(args.maxChars || 12000)));
      const content = fs.readFileSync(targetFile, "utf8");
      return {
        success: true,
        data: {
          filePath: args.filePath,
          sizeBytes: stat.size,
          truncated: content.length > maxChars,
          content: content.slice(0, maxChars),
        },
      };
    },
  };

  return [createCsvTool, listWorkspaceFiles, readWorkspaceFile];
}
