import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import ts from "typescript";
import type {
  AuteToolAvailability,
  AuteToolContext,
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../../types/aute.js";

const execFileAsync = promisify(execFile);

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

  const executeCodeSandbox: AuteToolDefinition = {
    id: "code_execute_sandbox",
    name: "code_execute_sandbox",
    displayName: "Execute & Test Code in Sandbox",
    description:
      "Execute JavaScript, TypeScript, or Python code (plus optional unit test assertions) in an isolated temporary directory with secret-free environment and timeout enforcement. Use this to run code, verify outputs, and execute real tests.",
    category: "workspace",
    inputSchema: {
      type: "object",
      properties: {
        language: {
          type: "string",
          enum: ["javascript", "typescript", "python"],
          description: "Runtime language",
        },
        code: { type: "string", description: "Main program source code", minLength: 1 },
        testCode: { type: "string", description: "Optional test assertions appended to code" },
        timeoutMs: { type: "integer", minimum: 1000, maximum: 20000, default: 10000 },
      },
      required: ["language", "code"],
    },
    requiredPermissions: ["workspace:execute"],
    authRequirement: "firebase_user",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: false,
    sourceType: "codex",
    keywords: ["execute code", "run code", "run tests", "unit test", "javascript", "typescript", "python"],
    getAvailability: (ctx: AuteToolContext): AuteToolAvailability => {
      if (!ctx.isAuthenticated) {
        return { status: "requires_auth", reason: "Sign in required for sandboxed code execution." };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const lang = String(args.language || "javascript").toLowerCase() as "javascript" | "typescript" | "python";
      const code = String(args.code || "");
      const testCode = typeof args.testCode === "string" && args.testCode.trim() ? `\n${args.testCode}` : "";
      const combined = `${code}${testCode}`;
      const timeoutMs = Math.min(20_000, Math.max(1000, Number(args.timeoutMs || 10_000)));

      if (!combined.trim()) {
        return { success: false, error: "Code payload cannot be empty.", errorCode: "INPUT_VALIDATION_FAILED" };
      }

      const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "adi-code-sandbox-"));
      const startedAt = Date.now();
      const safeEnv: Record<string, string> = {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        HOME: sandboxDir,
        TMPDIR: sandboxDir,
        NODE_NO_WARNINGS: "1",
        PYTHONDONTWRITEBYTECODE: "1",
      };

      try {
        let bin = process.execPath;
        let execArgs: string[] = [];

        if (lang === "python") {
          const entry = path.join(sandboxDir, "main.py");
          fs.writeFileSync(entry, combined, "utf8");
          bin = "python3";
          execArgs = ["-I", entry];
        } else if (lang === "typescript") {
          const transpiled = ts.transpileModule(combined, {
            reportDiagnostics: true,
            compilerOptions: {
              module: ts.ModuleKind.CommonJS,
              target: ts.ScriptTarget.ES2022,
              esModuleInterop: true,
              strict: false,
            },
          });
          const syntaxErrors = (transpiled.diagnostics || []).filter(
            (d) => d.category === ts.DiagnosticCategory.Error
          );
          if (syntaxErrors.length > 0) {
            const msg = syntaxErrors
              .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
              .join("; ");
            return {
              success: false,
              error: `TypeScript syntax error: ${msg}`,
              errorCode: "SYNTAX_ERROR",
            };
          }
          const entry = path.join(sandboxDir, "main.cjs");
          fs.writeFileSync(entry, transpiled.outputText, "utf8");
          execArgs = [entry];
        } else {
          const usesCommonJs = /\brequire\s*\(|\bmodule\.exports\b|\bexports\./.test(combined);
          const entry = path.join(sandboxDir, usesCommonJs ? "main.cjs" : "main.mjs");
          fs.writeFileSync(entry, combined, "utf8");
          execArgs = [entry];
        }

        const { stdout, stderr } = await execFileAsync(bin, execArgs, {
          cwd: sandboxDir,
          timeout: timeoutMs,
          maxBuffer: 512 * 1024,
          env: safeEnv,
          signal: ctx.signal,
        });

        const durationMs = Math.max(1, Date.now() - startedAt);
        return {
          success: true,
          data: {
            language: lang,
            passed: true,
            exitCode: 0,
            stdout: String(stdout || "").slice(0, 12_000),
            stderr: String(stderr || "").slice(0, 4_000),
            durationMs,
          },
        };
      } catch (err: any) {
        const durationMs = Math.max(1, Date.now() - startedAt);
        const stdout = String(err?.stdout || "").slice(0, 6_000);
        const stderr = String(err?.stderr || err?.message || "Execution failed").slice(0, 6_000);
        const exitCode = typeof err?.code === "number" ? err.code : 1;
        const timedOut = Boolean(err?.killed) || String(err?.message || "").includes("timed out");
        return {
          success: false,
          error: timedOut
            ? `Sandbox execution timed out after ${timeoutMs}ms.`
            : `Execution failed (exit code ${exitCode}): ${stderr}${stdout ? ` | stdout: ${stdout}` : ""}`,
          errorCode: timedOut ? "TIMEOUT" : "EXECUTION_FAILED",
          data: {
            language: lang,
            passed: false,
            exitCode,
            stdout,
            stderr,
            durationMs,
          },
        };
      } finally {
        try {
          fs.rmSync(sandboxDir, { recursive: true, force: true });
        } catch {}
      }
    },
  };

  const SAFE_COMMAND_BINARIES = new Set([
    "node",
    "npm",
    "npx",
    "python3",
    "python",
    "git",
    "ls",
    "cat",
    "grep",
    "find",
    "head",
    "tail",
    "wc",
    "mkdir",
    "touch",
    "echo",
    "pwd",
    "which",
    "date",
    "uname",
    "whoami",
    "sort",
    "uniq",
    "tr",
    "cut",
    "diff",
    "stat",
    "basename",
    "dirname",
    "cp",
    "mv",
    "rm",
    "true",
    "false",
    "cd",
    "tsc",
    "eslint",
    "vitest",
    "jest",
    "pytest",
  ]);

  const BLOCKED_BINARIES = new Set([
    "sudo",
    "su",
    "curl",
    "wget",
    "nc",
    "ncat",
    "ssh",
    "scp",
    "kill",
    "pkill",
    "chmod",
    "chown",
    "env",
    "printenv",
    "eval",
    "exec",
    "sh",
    "bash",
    "zsh",
    "dd",
    "mkfs",
    "mount",
    "umount",
  ]);

  const splitChained = (rawCmd: string): string[] => {
    const parts: string[] = [];
    let cur = "";
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < rawCmd.length; i++) {
      const ch = rawCmd[i];
      if (quote) {
        cur += ch;
        if (ch === quote && rawCmd[i - 1] !== "\\") quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === "&" && rawCmd[i + 1] === "&") {
        if (cur.trim()) parts.push(cur.trim());
        cur = "";
        i++;
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  };

  const tokenize = (segment: string): string[] => {
    const tokens: string[] = [];
    let cur = "";
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < segment.length; i++) {
      const ch = segment[i];
      if (quote) {
        if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
          cur += segment[++i];
        } else if (ch === quote) {
          quote = null;
        } else {
          cur += ch;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (/\s/.test(ch)) {
        if (cur) {
          tokens.push(cur);
          cur = "";
        }
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  };

  const ensureInsideSandbox = (sandboxRoot: string, cwd: string, candidate: string): string => {
    const resolvedRoot = path.resolve(sandboxRoot);
    const resolved = path.resolve(cwd, candidate);
    if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
      throw new Error(`Path "${candidate}" escapes the isolated /workspace sandbox.`);
    }
    const base = path.basename(resolved).toLowerCase();
    if (FORBIDDEN_WORKSPACE_NAMES.has(base) || base.startsWith(".env") || base.startsWith(".adi_")) {
      throw new Error(`Access to protected file "${base}" is forbidden.`);
    }
    return resolved;
  };

  const runCommandTool: AuteToolDefinition = {
    id: "run_command",
    name: "run_command",
    displayName: "Run Command",
    description:
      "Execute a safe CLI command inside the user's isolated /workspace sandbox and return real STDOUT, STDERR, workdir, and exitCode. Supports chaining with '&&' (e.g. 'ls -la', 'python3 -c \"print(2+2)\"', 'node -e \"console.log(1)\"', 'echo hi'). Pipes/redirections and host-level commands are blocked for security.",
    category: "workspace",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command line to execute in /workspace", minLength: 1 },
        workdir: { type: "string", description: "Optional relative subdirectory inside /workspace", default: "." },
        timeoutMs: { type: "integer", minimum: 1000, maximum: 20000, default: 15000 },
      },
      required: ["command"],
    },
    requiredPermissions: ["workspace:execute"],
    authRequirement: "firebase_user",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: false,
    sourceType: "codex",
    keywords: [
      "run command",
      "terminal",
      "shell",
      "bash",
      "stdout",
      "ls",
      "cat",
      "grep",
      "find",
      "node",
      "python",
      "git",
    ],
    getAvailability: (ctx: AuteToolContext): AuteToolAvailability => {
      if (!ctx.isAuthenticated) {
        return { status: "requires_auth", reason: "Sign in required to run commands in /workspace." };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const rawCommand = String(args.command || "").trim();
      if (!rawCommand) {
        return { success: false, error: "Command cannot be empty.", errorCode: "INPUT_VALIDATION_FAILED" };
      }
      if (rawCommand.length > 1200) {
        return { success: false, error: "Command exceeds maximum length (1200 chars).", errorCode: "INPUT_VALIDATION_FAILED" };
      }

      const userHash = crypto.createHash("sha256").update(ctx.userId || "anonymous").digest("hex").slice(0, 16);
      const sandboxRoot = path.join(os.tmpdir(), "adi-workspaces", userHash);
      fs.mkdirSync(sandboxRoot, { recursive: true });

      const timeoutMs = Math.min(20_000, Math.max(1000, Number(args.timeoutMs || 15_000)));
      const startedAt = Date.now();
      let currentCwd = sandboxRoot;

      if (typeof args.workdir === "string" && args.workdir.trim() && args.workdir.trim() !== ".") {
        try {
          currentCwd = ensureInsideSandbox(sandboxRoot, sandboxRoot, args.workdir.trim());
          if (!fs.existsSync(currentCwd) || !fs.statSync(currentCwd).isDirectory()) {
            return {
              success: false,
              error: `Working directory "${args.workdir}" does not exist in /workspace.`,
              errorCode: "INVALID_WORKDIR",
            };
          }
        } catch (err: any) {
          return { success: false, error: err?.message || "Invalid workdir.", errorCode: "PERMISSION_DENIED" };
        }
      }

      const toDisplayWorkdir = (absPath: string) => {
        const rel = path.relative(sandboxRoot, absPath).replace(/\\/g, "/");
        return rel ? `/workspace/${rel}` : "/workspace";
      };

      const segments = splitChained(rawCommand);
      if (segments.length === 0) {
        return { success: false, error: "Command cannot be empty.", errorCode: "INPUT_VALIDATION_FAILED" };
      }

      const safeEnv: Record<string, string> = {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        HOME: sandboxRoot,
        TMPDIR: sandboxRoot,
        NODE_NO_WARNINGS: "1",
        PYTHONDONTWRITEBYTECODE: "1",
      };

      const stdoutParts: string[] = [];
      const stderrParts: string[] = [];
      let lastExitCode = 0;

      const PATH_CHECK_BINS = new Set(["ls", "cat", "head", "tail", "wc", "mkdir", "touch", "rm", "cp", "mv", "stat", "find", "grep", "cd"]);

      for (const seg of segments) {
        const unquoted = seg.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
        if (/[;|`<>]|\$\(/.test(unquoted)) {
          return {
            success: false,
            error: `Blocked shell metacharacter in "${seg}". Use plain commands or chain with &&.`,
            errorCode: "PERMISSION_DENIED",
            data: { command: rawCommand, workdir: toDisplayWorkdir(currentCwd), exitCode: 126, stdout: "", stderr: "Blocked unsafe shell metacharacter." },
          };
        }

        const tokens = tokenize(seg);
        const bin = tokens[0] || "";
        const binArgs = tokens.slice(1);
        const lowerBin = bin.toLowerCase();

        if (!bin || BLOCKED_BINARIES.has(lowerBin) || !SAFE_COMMAND_BINARIES.has(bin)) {
          return {
            success: false,
            error: `Command "${bin}" is not permitted in /workspace (allowed: ${Array.from(SAFE_COMMAND_BINARIES).join(", ")}).`,
            errorCode: "PERMISSION_DENIED",
            data: {
              command: rawCommand,
              workdir: toDisplayWorkdir(currentCwd),
              exitCode: 126,
              stdout: stdoutParts.join("\n").slice(0, 16_000),
              stderr: `Command "${bin}" is not permitted in /workspace.`,
            },
          };
        }

        // Reject forbidden host paths in any argument
        for (const a of binArgs) {
          if (/\/app\/applet|\/etc\/|\/proc\/|\/root\b/i.test(a)) {
            return {
              success: false,
              error: `Access to restricted host path "${a}" is blocked.`,
              errorCode: "PERMISSION_DENIED",
              data: { command: rawCommand, workdir: toDisplayWorkdir(currentCwd), exitCode: 126, stdout: "", stderr: `Blocked path: ${a}` },
            };
          }
        }

        if (PATH_CHECK_BINS.has(bin)) {
          try {
            const nonFlagArgs = binArgs.filter((x) => !x.startsWith("-"));
            for (const a of nonFlagArgs) {
              if (bin === "grep" && nonFlagArgs[0] === a) continue; // skip search pattern
              if (a.includes("..") || path.isAbsolute(a)) {
                ensureInsideSandbox(sandboxRoot, currentCwd, a);
              } else {
                const base = path.basename(a).toLowerCase();
                if (FORBIDDEN_WORKSPACE_NAMES.has(base) || base.startsWith(".env") || base.startsWith(".adi_")) {
                  throw new Error(`Access to protected file "${base}" is forbidden.`);
                }
              }
            }
          } catch (err: any) {
            return {
              success: false,
              error: err?.message || "Blocked path outside /workspace.",
              errorCode: "PERMISSION_DENIED",
              data: { command: rawCommand, workdir: toDisplayWorkdir(currentCwd), exitCode: 126, stdout: "", stderr: err?.message || "Blocked path." },
            };
          }
        }

        if (bin === "cd") {
          const target = binArgs[0] || ".";
          try {
            const nextCwd = ensureInsideSandbox(sandboxRoot, currentCwd, target);
            if (!fs.existsSync(nextCwd) || !fs.statSync(nextCwd).isDirectory()) {
              stderrParts.push(`cd: ${target}: No such directory`);
              lastExitCode = 1;
              break;
            }
            currentCwd = nextCwd;
            continue;
          } catch (err: any) {
            stderrParts.push(err?.message || "cd failed");
            lastExitCode = 1;
            break;
          }
        }

        if (bin === "pwd") {
          stdoutParts.push(toDisplayWorkdir(currentCwd));
          continue;
        }

        try {
          const { stdout, stderr } = await execFileAsync(bin, binArgs, {
            cwd: currentCwd,
            timeout: timeoutMs,
            maxBuffer: 512 * 1024,
            env: safeEnv,
            signal: ctx.signal,
            shell: false,
          });
          if (stdout) stdoutParts.push(String(stdout).replace(/\n$/, ""));
          if (stderr) stderrParts.push(String(stderr).replace(/\n$/, ""));
          lastExitCode = 0;
        } catch (err: any) {
          if (err?.stdout) stdoutParts.push(String(err.stdout).replace(/\n$/, ""));
          if (err?.stderr) stderrParts.push(String(err.stderr).replace(/\n$/, ""));
          else if (err?.message) stderrParts.push(String(err.message));
          lastExitCode = typeof err?.code === "number" ? err.code : 1;
          break;
        }
      }

      const durationMs = Math.max(1, Date.now() - startedAt);
      const stdout = stdoutParts.join("\n").slice(0, 16_000);
      const stderr = stderrParts.join("\n").slice(0, 8_000);
      const combinedOutput = [stdout, stderr].filter(Boolean).join("\n").slice(0, 16_000);
      const workdir = toDisplayWorkdir(currentCwd);

      return {
        success: lastExitCode === 0,
        ...(lastExitCode !== 0 ? { error: stderr || `Command exited with code ${lastExitCode}`, errorCode: "EXECUTION_FAILED" } : {}),
        data: {
          command: rawCommand,
          workdir,
          exitCode: lastExitCode,
          stdout,
          stderr,
          combinedOutput,
          durationMs,
        },
      };
    },
  };

  return [createCsvTool, listWorkspaceFiles, readWorkspaceFile, executeCodeSandbox, runCommandTool];
}
