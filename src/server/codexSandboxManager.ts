import fs from "fs";
import path from "path";
import crypto from "crypto";
import { spawn, type ChildProcess } from "child_process";

export interface SandboxCommandResult {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  combinedOutput: string;
  durationMs: number;
  command: string;
  timedOut?: boolean;
  cancelled?: boolean;
}

export interface SandboxProcessInfo {
  projectId: string;
  ownerId: string;
  framework: string;
  command: string;
  port: number | null;
  pid: number | null;
  state: "stopped" | "starting" | "running" | "error";
  startedAt: number;
  lastActivityAt?: number;
  logs: string[];
  errors: string[];
  url?: string;
}

export interface SandboxSearchMatch {
  file: string;
  line: number;
  column: number;
  preview: string;
}

export interface SandboxDiagnosticEntry {
  id: string;
  source: "lint" | "typecheck" | "build" | "test" | "runtime" | "command";
  message: string;
  details?: string;
  timestamp: number;
}

export interface SandboxFileMeta {
  path: string;
  sizeBytes: number;
  lineCount: number;
  updatedAt: number;
}

export interface SandboxExecutionProvider {
  readonly providerName: string;
  getWorkspacePath(projectId: string, ownerId: string): string;
  ensureWorkspace(projectId: string, ownerId: string, isPublic?: boolean): string;
  verifyOwnership(projectId: string, requesterId: string, allowPublic?: boolean): boolean;
  signPreviewToken(projectId: string, ownerId: string): string;
  verifyPreviewToken(projectId: string, token: string): boolean;
  syncFiles(
    projectId: string,
    ownerId: string,
    files: Record<string, string>,
    secrets?: Record<string, string>,
    isPublic?: boolean
  ): { workspaceDir: string; syncedFiles: string[] };
  readFile(projectId: string, ownerId: string, relPath: string): { exists: boolean; content: string; lineCount: number };
  writeFile(projectId: string, ownerId: string, relPath: string, content: string): { path: string; lineCount: number };
  editFile(
    projectId: string,
    ownerId: string,
    relPath: string,
    oldText: string,
    newText: string,
    replaceAll?: boolean
  ): { ok: boolean; path: string; replacements: number; lineCount: number; error?: string };
  renameFile(
    projectId: string,
    ownerId: string,
    oldPath: string,
    newPath: string
  ): { ok: boolean; oldPath: string; newPath: string; error?: string };
  deleteFile(projectId: string, ownerId: string, relPath: string): boolean;
  listFiles(projectId: string, ownerId: string): Record<string, string>;
  listFileTree(projectId: string, ownerId: string): SandboxFileMeta[];
  searchFiles(
    projectId: string,
    ownerId: string,
    query: string,
    options?: { isRegex?: boolean; filePattern?: string; maxResults?: number }
  ): { matches: SandboxSearchMatch[]; searchedFiles: number; truncated: boolean; error?: string };
  execCommand(
    projectId: string,
    ownerId: string,
    command: string,
    options?: {
      timeoutMs?: number;
      envOverrides?: Record<string, string>;
      signal?: AbortSignal;
      onOutput?: (stream: "stdout" | "stderr", chunk: string) => void;
    }
  ): Promise<SandboxCommandResult>;
  cancelActiveCommand(projectId: string): boolean;
  startBackgroundProcess(
    projectId: string,
    ownerId: string,
    framework: string,
    command: string,
    args: string[],
    options?: {
      port?: number;
      readyPattern?: RegExp;
      timeoutMs?: number;
      envOverrides?: Record<string, string>;
    }
  ): Promise<SandboxProcessInfo>;
  stopProcess(projectId: string): Promise<void>;
  getProcessInfo(projectId: string): SandboxProcessInfo | null;
}

const SANDBOX_BASE_DIR = "/tmp/adi-codex-sandboxes";
const RUNTIME_CACHE_DIR = "/tmp/adi-codex-runtimes";
const OWNERS_FILE = path.join(SANDBOX_BASE_DIR, ".owners.json");

const MAX_FILES_PER_PROJECT = 300;
const MAX_FILE_BYTES = 1024 * 1024; // 1 MB per file
const MAX_WORKSPACE_BYTES = 30 * 1024 * 1024; // 30 MB per project workspace

function resolveCodexPreviewSecret(): string {
  const configured = (
    process.env.CODEX_PREVIEW_SECRET ||
    process.env.OAUTH_STATE_SECRET ||
    process.env.ADI_VAULT_SECRET ||
    ""
  ).trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    console.warn(
      "[CodexSandbox] CODEX_PREVIEW_SECRET (or OAUTH_STATE_SECRET/ADI_VAULT_SECRET) is not set; using ephemeral per-process preview signing secret."
    );
  }
  const keyFile = path.join(SANDBOX_BASE_DIR, ".codex_preview.key");
  try {
    fs.mkdirSync(SANDBOX_BASE_DIR, { recursive: true, mode: 0o700 });
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(keyFile, generated, { encoding: "utf8", mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}

const TOKEN_SECRET = resolveCodexPreviewSecret();

interface OwnerRecord {
  ownerId: string;
  isPublic: boolean;
  updatedAt: number;
}

function sanitizeId(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw || fallback)
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 80);
  return cleaned || fallback;
}

const SECRET_ENV_KEYS_TO_STRIP = [
  "GEMINI_API_KEY",
  "ADI_GEMINI_API_KEY",
  "CODEX_GEMINI_API_KEY",
  "GEMINI_CODEX_API_KEY",
  "GEMINI_API_KEY_CODEX",
  "GEMINI_API_KEY_BACKUP",
  "GOOGLE_API_KEY",
  "FIREBASE_SERVICE_ACCOUNT_KEY",
  "ADMIN_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "DATABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "CODEX_PREVIEW_SECRET",
  "CODEX_SANDBOX_API_KEY",
  "AWS_SECRET_ACCESS_KEY",
];

function buildSafeSandboxEnv(workspaceDir: string, extraEnv?: Record<string, string>): NodeJS.ProcessEnv {
  const safeEnv: NodeJS.ProcessEnv = {};
  const allowedHostVars = [
    "PATH",
    "HOME",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "NODE_ENV",
    "ANDROID_HOME",
    "ANDROID_SDK_ROOT",
    "JAVA_HOME",
  ];
  for (const key of allowedHostVars) {
    if (process.env[key]) safeEnv[key] = process.env[key];
  }
  for (const k of SECRET_ENV_KEYS_TO_STRIP) {
    delete safeEnv[k];
  }
  safeEnv.HOME = path.join(workspaceDir, ".home");
  fs.mkdirSync(safeEnv.HOME, { recursive: true });
  safeEnv.TMPDIR = path.join(workspaceDir, ".tmp");
  fs.mkdirSync(safeEnv.TMPDIR, { recursive: true });
  safeEnv.NODE_ENV = "development";
  safeEnv.CI = "true";
  safeEnv.NEXT_TELEMETRY_DISABLED = "1";
  safeEnv.PATH = `${path.join(workspaceDir, "node_modules", ".bin")}:/app/applet/node_modules/.bin:${process.env.PATH || "/usr/local/bin:/usr/bin:/bin"}`;

  if (extraEnv) {
    Object.assign(safeEnv, extraEnv);
  }
  return safeEnv;
}

const ALLOWED_COMMAND_BINARIES = new Set([
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "node",
  "tsx",
  "tsc",
  "vite",
  "next",
  "ng",
  "vue-tsc",
  "esbuild",
  "eslint",
  "prettier",
  "vitest",
  "jest",
  "python3",
  "python",
  "pip",
  "pip3",
  "pytest",
  "gradle",
  "./gradlew",
  "flutter",
  "dart",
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
  "cd",
]);

function splitUnquotedChainedCommands(rawCmd: string): string[] {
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
}

function validateSingleCommandSafety(segment: string): { ok: boolean; reason?: string } {
  const trimmed = (segment || "").trim();
  if (!trimmed) return { ok: false, reason: "Empty command segment" };

  // Block shell injection characters outside safe quoted strings & subshells
  const unquoted = trimmed.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
  if (/[;|`<>]|\$\(/.test(unquoted)) {
    return {
      ok: false,
      reason: `Security policy blocked unsafe shell metacharacters in command: "${trimmed}". Avoid pipes/redirections; use separate tool calls instead.`,
    };
  }

  const forbiddenPatterns = [
    /\.\.[/\\]/,
    /\/app\/applet/i,
    /\/etc\//i,
    /\/proc\//i,
    /\/root\b/i,
    /\$\([^)]*\)/,
    /`[^`]*`/,
  ];
  for (const pat of forbiddenPatterns) {
    if (pat.test(trimmed)) {
      return {
        ok: false,
        reason: `Security policy blocked restricted path or subshell syntax in command: "${trimmed}"`,
      };
    }
  }

  const firstToken = tokenizeArgs(trimmed)[0] || "";
  if (
    ["rm", "mv", "cp", "chmod", "chown", "sudo", "su", "curl", "wget", "nc", "ssh", "kill", "pkill", "env", "printenv", "eval", "exec", "sh", "bash"].includes(
      firstToken.toLowerCase()
    )
  ) {
    return {
      ok: false,
      reason: `Binary "${firstToken}" is restricted in the sandbox; use dedicated file/preview tools (write_file, delete_file, rename_file, test_preview_route) instead.`,
    };
  }

  if (!ALLOWED_COMMAND_BINARIES.has(firstToken)) {
    return {
      ok: false,
      reason: `Command "${firstToken}" is not in the sandbox allowlist (allowed: ${Array.from(ALLOWED_COMMAND_BINARIES).join(", ")}).`,
    };
  }

  return { ok: true };
}

export function validateCommandSafety(rawCmd: string): { ok: boolean; reason?: string } {
  const trimmed = (rawCmd || "").trim();
  if (!trimmed) return { ok: false, reason: "Empty command" };
  if (trimmed.length > 1200) {
    return { ok: false, reason: "Command exceeds maximum length (1200 chars)." };
  }

  const segments = splitUnquotedChainedCommands(trimmed);
  if (segments.length === 0) return { ok: false, reason: "Empty command" };
  for (const seg of segments) {
    const check = validateSingleCommandSafety(seg);
    if (!check.ok) return check;
  }
  return { ok: true };
}

function tokenizeArgs(command: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

class IsolatedLocalSandboxProvider implements SandboxExecutionProvider {
  readonly providerName = "isolated-local-container";

  private owners = new Map<string, OwnerRecord>();
  private processes = new Map<string, { info: SandboxProcessInfo; child: ChildProcess | null }>();
  private activeCommands = new Map<string, { child: ChildProcess; command: string; cancel: () => void }>();
  private diagnostics = new Map<string, SandboxDiagnosticEntry[]>();
  private activityTimestamps = new Map<string, number>();
  private nextPort = 3210;

  constructor() {
    fs.mkdirSync(SANDBOX_BASE_DIR, { recursive: true, mode: 0o700 });
    fs.mkdirSync(RUNTIME_CACHE_DIR, { recursive: true, mode: 0o755 });
    this.loadOwners();
  }

  touchActivity(projectId: string) {
    const cleanProj = sanitizeId(projectId, "default");
    const now = Date.now();
    this.activityTimestamps.set(cleanProj, now);
    const proc = this.processes.get(cleanProj);
    if (proc) {
      proc.info.lastActivityAt = now;
    }
  }

  private loadOwners() {
    try {
      if (fs.existsSync(OWNERS_FILE)) {
        const data = JSON.parse(fs.readFileSync(OWNERS_FILE, "utf8"));
        for (const [k, v] of Object.entries(data || {})) {
          this.owners.set(k, v as OwnerRecord);
        }
      }
    } catch {}
  }

  private saveOwners() {
    try {
      const obj: Record<string, OwnerRecord> = {};
      for (const [k, v] of this.owners.entries()) obj[k] = v;
      fs.writeFileSync(OWNERS_FILE, JSON.stringify(obj, null, 2), { mode: 0o600 });
    } catch {}
  }

  recordDiagnostic(
    projectId: string,
    source: SandboxDiagnosticEntry["source"],
    message: string,
    details?: string
  ) {
    const cleanProj = sanitizeId(projectId, "default");
    const list = this.diagnostics.get(cleanProj) || [];
    list.push({
      id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source,
      message: String(message || "").slice(0, 600),
      details: details ? String(details).slice(0, 2000) : undefined,
      timestamp: Date.now(),
    });
    if (list.length > 40) list.splice(0, list.length - 40);
    this.diagnostics.set(cleanProj, list);
  }

  getDiagnostics(projectId: string): SandboxDiagnosticEntry[] {
    const cleanProj = sanitizeId(projectId, "default");
    return [...(this.diagnostics.get(cleanProj) || [])];
  }

  clearDiagnostics(projectId: string, source?: SandboxDiagnosticEntry["source"]) {
    const cleanProj = sanitizeId(projectId, "default");
    if (!source) {
      this.diagnostics.delete(cleanProj);
      return;
    }
    const existing = this.diagnostics.get(cleanProj) || [];
    this.diagnostics.set(
      cleanProj,
      existing.filter((d) => d.source !== source)
    );
  }

  getWorkspacePath(projectId: string, ownerId: string): string {
    const safeOwner = sanitizeId(ownerId, "anonymous");
    const safeProj = sanitizeId(projectId, "default");
    return path.join(SANDBOX_BASE_DIR, safeOwner, safeProj);
  }

  ensureWorkspace(projectId: string, ownerId: string, isPublic = false): string {
    const cleanOwner = sanitizeId(ownerId, "anonymous");
    const cleanProj = sanitizeId(projectId, "default");

    const existing = this.owners.get(cleanProj);
    if (existing && existing.ownerId !== cleanOwner) {
      throw new Error("Access denied: project belongs to another user.");
    }

    this.owners.set(cleanProj, {
      ownerId: cleanOwner,
      isPublic: Boolean(isPublic),
      updatedAt: Date.now(),
    });
    this.saveOwners();

    const dir = this.getWorkspacePath(cleanProj, cleanOwner);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(dir, ".tmp"), { recursive: true, mode: 0o700 });
    return dir;
  }

  verifyOwnership(projectId: string, requesterId: string, allowPublic = false): boolean {
    const cleanProj = sanitizeId(projectId, "");
    if (!cleanProj) return false;
    const rec = this.owners.get(cleanProj);
    if (!rec) return false;
    if (allowPublic && rec.isPublic) return true;
    const cleanReq = sanitizeId(requesterId, "anonymous");
    return rec.ownerId === cleanReq;
  }

  signPreviewToken(projectId: string, ownerId: string): string {
    const payload = `${sanitizeId(projectId, "")}:${sanitizeId(ownerId, "anonymous")}`;
    const sig = crypto.createHmac("sha256", TOKEN_SECRET).update(payload).digest("hex").slice(0, 24);
    return `${payload}:${sig}`;
  }

  verifyPreviewToken(projectId: string, token: string): boolean {
    if (!token) return false;
    const parts = token.split(":");
    if (parts.length !== 3) return false;
    const [pid, oid, sig] = parts;
    if (pid !== sanitizeId(projectId, "")) return false;
    const rec = this.owners.get(pid);
    if (!rec || rec.ownerId !== oid) return false;
    const expected = this.signPreviewToken(pid, oid).split(":")[2];
    if (sig.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  }

  getOwnerForProject(projectId: string): OwnerRecord | null {
    return this.owners.get(sanitizeId(projectId, "")) || null;
  }

  resolveSafePath(workspaceDir: string, relPath: string): string {
    const cleaned = String(relPath || "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/\0/g, "");
    if (!cleaned || cleaned.includes("..")) {
      throw new Error(`Invalid sandbox relative path: ${relPath}`);
    }
    const segs = cleaned.split("/");
    if (segs.some((s) => s === "node_modules" || s === ".git" || s === ".tmp" || s === ".home")) {
      throw new Error(`Access to protected directory blocked: ${relPath}`);
    }
    const resolved = path.resolve(workspaceDir, cleaned);
    const rootResolved = path.resolve(workspaceDir);
    if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
      throw new Error(`Path traversal blocked: ${relPath}`);
    }
    return resolved;
  }

  private assertResourceBudget(workspaceDir: string, incomingContent: string, isNewFile = false) {
    const byteLen = Buffer.byteLength(incomingContent, "utf8");
    if (byteLen > MAX_FILE_BYTES) {
      throw new Error(`File exceeds maximum allowed size (${Math.round(MAX_FILE_BYTES / 1024)} KB).`);
    }
    const meta = this.collectWorkspaceMeta(workspaceDir);
    if (isNewFile && meta.length >= MAX_FILES_PER_PROJECT) {
      throw new Error(`Workspace file limit reached (${MAX_FILES_PER_PROJECT} files max).`);
    }
    const totalBytes = meta.reduce((acc, m) => acc + m.sizeBytes, 0) + byteLen;
    if (totalBytes > MAX_WORKSPACE_BYTES) {
      throw new Error(`Workspace storage quota exceeded (${Math.round(MAX_WORKSPACE_BYTES / (1024 * 1024))} MB max).`);
    }
  }

  syncFiles(
    projectId: string,
    ownerId: string,
    files: Record<string, string>,
    secrets?: Record<string, string>,
    isPublic = false
  ): { workspaceDir: string; syncedFiles: string[] } {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId, isPublic);
    const syncedFiles: string[] = [];

    const entries = Object.entries(files || {});
    if (entries.length > MAX_FILES_PER_PROJECT) {
      throw new Error(`Project exceeds max file count (${MAX_FILES_PER_PROJECT}).`);
    }

    let totalBytes = 0;
    const expectedFiles = new Set<string>();
    for (const [relPath, content] of entries) {
      if (typeof content !== "string") continue;
      if (relPath === ".env" || relPath === ".env.local") continue;
      const byteLen = Buffer.byteLength(content, "utf8");
      if (byteLen > MAX_FILE_BYTES) continue;
      totalBytes += byteLen;
      if (totalBytes > MAX_WORKSPACE_BYTES) {
        throw new Error(`Workspace storage limit exceeded during sync.`);
      }
      const normRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
      const abs = this.resolveSafePath(workspaceDir, normRel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const prev = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
      if (prev !== content) {
        fs.writeFileSync(abs, content, "utf8");
      }
      expectedFiles.add(normRel);
      syncedFiles.push(normRel);
    }

    // Prune deleted files from sandbox workspace (preserve generated/runtime folders & internal scaffold markers)
    const ignoredTopDirs = new Set([
      "node_modules",
      ".git",
      ".tmp",
      ".home",
      ".next",
      ".vite",
      ".angular",
      "dist",
      ".cache",
      "build",
    ]);
    const preserveFiles = new Set([
      ".env.local",
      "vite.config.sandbox.mjs",
      "next.config.user.mjs",
      "next.config.user.cjs",
      "next.config.user.ts",
      "next-env.d.ts",
      "package-lock.json",
    ]);
    const pruneDir = (curDir: string, relPrefix: string) => {
      let dirents: fs.Dirent[] = [];
      try {
        dirents = fs.readdirSync(curDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of dirents) {
        const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        const abs = path.join(curDir, ent.name);
        if (ent.isDirectory()) {
          if (ignoredTopDirs.has(ent.name) && !relPrefix) continue;
          pruneDir(abs, rel);
          try {
            if (fs.readdirSync(abs).length === 0) {
              fs.rmdirSync(abs);
            }
          } catch {}
        } else if (ent.isFile()) {
          if (preserveFiles.has(rel) || expectedFiles.has(rel)) continue;
          try {
            fs.unlinkSync(abs);
          } catch {}
        }
      }
    };
    pruneDir(workspaceDir, "");

    const envPath = path.join(workspaceDir, ".env.local");
    if (secrets && Object.keys(secrets).length > 0) {
      const envBody = Object.entries(secrets)
        .filter(([k]) => /^[A-Z0-9_]+$/i.test(k))
        .map(([k, v]) => `${k.toUpperCase()}=${JSON.stringify(String(v))}`)
        .join("\n");
      fs.writeFileSync(envPath, envBody + "\n", { mode: 0o600 });
    } else if (fs.existsSync(envPath)) {
      fs.unlinkSync(envPath);
    }

    return { workspaceDir, syncedFiles };
  }

  readFile(projectId: string, ownerId: string, relPath: string): { exists: boolean; content: string; lineCount: number } {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const abs = this.resolveSafePath(workspaceDir, relPath);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      return { exists: false, content: "", lineCount: 0 };
    }
    const content = fs.readFileSync(abs, "utf8");
    return {
      exists: true,
      content,
      lineCount: content.split("\n").length,
    };
  }

  writeFile(projectId: string, ownerId: string, relPath: string, content: string): { path: string; lineCount: number } {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const normalizedRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const abs = this.resolveSafePath(workspaceDir, normalizedRel);
    const exists = fs.existsSync(abs);
    this.assertResourceBudget(workspaceDir, content, !exists);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
    return {
      path: normalizedRel,
      lineCount: content.split("\n").length,
    };
  }

  editFile(
    projectId: string,
    ownerId: string,
    relPath: string,
    oldText: string,
    newText: string,
    replaceAll = false
  ): { ok: boolean; path: string; replacements: number; lineCount: number; error?: string } {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const normalizedRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const abs = this.resolveSafePath(workspaceDir, normalizedRel);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      return { ok: false, path: normalizedRel, replacements: 0, lineCount: 0, error: `File not found: ${normalizedRel}` };
    }
    if (!oldText) {
      return { ok: false, path: normalizedRel, replacements: 0, lineCount: 0, error: "old_text cannot be empty" };
    }

    const current = fs.readFileSync(abs, "utf8");
    const normalizedCurrent = current.replace(/\r\n/g, "\n");
    const normalizedOld = oldText.replace(/\r\n/g, "\n");
    const normalizedNew = newText.replace(/\r\n/g, "\n");

    let workingText = current;
    let targetToMatch = oldText;
    let replacement = newText;

    if (!current.includes(oldText)) {
      if (normalizedCurrent.includes(normalizedOld)) {
        workingText = normalizedCurrent;
        targetToMatch = normalizedOld;
        replacement = normalizedNew;
      } else {
        // Attempt line-trimmed whitespace-tolerant unique block match
        const fileLines = normalizedCurrent.split("\n");
        const needleLines = normalizedOld.split("\n");
        if (needleLines.length >= 1) {
          const matchedIndices: number[] = [];
          for (let i = 0; i <= fileLines.length - needleLines.length; i++) {
            let allMatch = true;
            for (let j = 0; j < needleLines.length; j++) {
              if (fileLines[i + j].trim() !== needleLines[j].trim()) {
                allMatch = false;
                break;
              }
            }
            if (allMatch) matchedIndices.push(i);
          }

          if (matchedIndices.length === 1 || (replaceAll && matchedIndices.length > 0)) {
            workingText = normalizedCurrent;
            const exactFound = fileLines
              .slice(matchedIndices[0], matchedIndices[0] + needleLines.length)
              .join("\n");
            targetToMatch = exactFound;
            replacement = normalizedNew;
          } else if (matchedIndices.length > 1) {
            return {
              ok: false,
              path: normalizedRel,
              replacements: 0,
              lineCount: fileLines.length,
              error: `Target snippet matched multiple locations (${matchedIndices.length}) in ${normalizedRel}; include more surrounding context or set replace_all=true.`,
            };
          } else {
            return {
              ok: false,
              path: normalizedRel,
              replacements: 0,
              lineCount: fileLines.length,
              error: `Target snippet not found in ${normalizedRel}. Read the file first or use replace_lines with exact line numbers.`,
            };
          }
        }
      }
    }

    let updated: string;
    let replacements = 0;
    if (replaceAll) {
      const parts = workingText.split(targetToMatch);
      replacements = parts.length - 1;
      updated = parts.join(replacement);
    } else {
      const firstIdx = workingText.indexOf(targetToMatch);
      const secondIdx = workingText.indexOf(targetToMatch, firstIdx + targetToMatch.length);
      if (secondIdx !== -1) {
        return {
          ok: false,
          path: normalizedRel,
          replacements: 0,
          lineCount: workingText.split("\n").length,
          error: `Target snippet appears multiple times in ${normalizedRel}; include more surrounding context or set replace_all=true.`,
        };
      }
      replacements = 1;
      updated = workingText.slice(0, firstIdx) + replacement + workingText.slice(firstIdx + targetToMatch.length);
    }

    this.assertResourceBudget(workspaceDir, updated, false);
    fs.writeFileSync(abs, updated, "utf8");
    return {
      ok: true,
      path: normalizedRel,
      replacements,
      lineCount: updated.split("\n").length,
    };
  }

  replaceLines(
    projectId: string,
    ownerId: string,
    relPath: string,
    startLine: number,
    endLine: number,
    newContent: string
  ): { ok: boolean; path: string; lineCount: number; replacedLines: number; error?: string } {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const normalizedRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const abs = this.resolveSafePath(workspaceDir, normalizedRel);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      return { ok: false, path: normalizedRel, lineCount: 0, replacedLines: 0, error: `File not found: ${normalizedRel}` };
    }
    const current = fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n");
    const lines = current.split("\n");
    const s = Math.max(1, Math.floor(startLine));
    const e = Math.min(lines.length, Math.floor(endLine));
    if (s > e || s > lines.length) {
      return {
        ok: false,
        path: normalizedRel,
        lineCount: lines.length,
        replacedLines: 0,
        error: `Invalid line range ${startLine}-${endLine} for file with ${lines.length} lines.`,
      };
    }
    const replacementLines = newContent === "" ? [] : newContent.replace(/\r\n/g, "\n").split("\n");
    const updatedLines = [...lines.slice(0, s - 1), ...replacementLines, ...lines.slice(e)];
    const updated = updatedLines.join("\n");
    this.assertResourceBudget(workspaceDir, updated, false);
    fs.writeFileSync(abs, updated, "utf8");
    return {
      ok: true,
      path: normalizedRel,
      lineCount: updatedLines.length,
      replacedLines: e - s + 1,
    };
  }

  renameFile(
    projectId: string,
    ownerId: string,
    oldPath: string,
    newPath: string
  ): { ok: boolean; oldPath: string; newPath: string; error?: string } {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const normOld = oldPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const normNew = newPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const absOld = this.resolveSafePath(workspaceDir, normOld);
    const absNew = this.resolveSafePath(workspaceDir, normNew);

    if (!fs.existsSync(absOld) || !fs.statSync(absOld).isFile()) {
      return { ok: false, oldPath: normOld, newPath: normNew, error: `Source file not found: ${normOld}` };
    }
    if (fs.existsSync(absNew)) {
      return { ok: false, oldPath: normOld, newPath: normNew, error: `Destination already exists: ${normNew}` };
    }
    fs.mkdirSync(path.dirname(absNew), { recursive: true });
    fs.renameSync(absOld, absNew);
    return { ok: true, oldPath: normOld, newPath: normNew };
  }

  deleteFile(projectId: string, ownerId: string, relPath: string): boolean {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const abs = this.resolveSafePath(workspaceDir, relPath);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      fs.unlinkSync(abs);
      return true;
    }
    return false;
  }

  private collectWorkspaceMeta(workspaceDir: string): SandboxFileMeta[] {
    const out: SandboxFileMeta[] = [];
    const skipDirs = new Set(["node_modules", ".next", "dist", "build", ".tmp", ".home", ".git", ".gradle"]);

    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".env")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(workspaceDir, full).replace(/\\/g, "/");
          const stat = fs.statSync(full);
          let lineCount = 0;
          if (stat.size <= MAX_FILE_BYTES) {
            try {
              lineCount = fs.readFileSync(full, "utf8").split("\n").length;
            } catch {}
          }
          out.push({
            path: rel,
            sizeBytes: stat.size,
            lineCount,
            updatedAt: stat.mtimeMs,
          });
        }
      }
    };
    walk(workspaceDir);
    return out;
  }

  listFileTree(projectId: string, ownerId: string): SandboxFileMeta[] {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    return this.collectWorkspaceMeta(workspaceDir).sort((a, b) => a.path.localeCompare(b.path));
  }

  listFiles(projectId: string, ownerId: string): Record<string, string> {
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);
    const result: Record<string, string> = {};
    const skipDirs = new Set(["node_modules", ".next", "dist", "build", ".tmp", ".home", ".git", ".gradle"]);

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".env")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(workspaceDir, full).replace(/\\/g, "/");
          const stat = fs.statSync(full);
          if (stat.size <= 512 * 1024) {
            result[rel] = fs.readFileSync(full, "utf8");
          }
        }
      }
    };
    walk(workspaceDir);
    return result;
  }

  searchFiles(
    projectId: string,
    ownerId: string,
    query: string,
    options: { isRegex?: boolean; filePattern?: string; maxResults?: number } = {}
  ): { matches: SandboxSearchMatch[]; searchedFiles: number; truncated: boolean; error?: string } {
    if (!query || !query.trim()) {
      return { matches: [], searchedFiles: 0, truncated: false, error: "Search query cannot be empty." };
    }
    const files = this.listFiles(projectId, ownerId);
    const maxResults = Math.min(Math.max(options.maxResults || 60, 1), 200);
    const matches: SandboxSearchMatch[] = [];
    let regex: RegExp | null = null;
    if (options.isRegex) {
      try {
        regex = new RegExp(query, "i");
      } catch (err: any) {
        return { matches: [], searchedFiles: 0, truncated: false, error: `Invalid regex: ${err?.message || err}` };
      }
    }
    const qLower = query.toLowerCase();
    const fpLower = (options.filePattern || "").trim().toLowerCase();

    let searchedFiles = 0;
    let truncated = false;
    for (const [fname, content] of Object.entries(files)) {
      if (fpLower && !fname.toLowerCase().includes(fpLower)) continue;
      searchedFiles++;
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        let col = -1;
        if (regex) {
          const m = regex.exec(lineText);
          if (m) col = m.index + 1;
        } else {
          const idx = lineText.toLowerCase().indexOf(qLower);
          if (idx >= 0) col = idx + 1;
        }
        if (col > 0) {
          matches.push({
            file: fname,
            line: i + 1,
            column: col,
            preview: lineText.trim().slice(0, 220),
          });
          if (matches.length >= maxResults) {
            truncated = true;
            break;
          }
        }
      }
      if (truncated) break;
    }

    return { matches, searchedFiles, truncated };
  }

  cancelActiveCommand(projectId: string): boolean {
    const cleanProj = sanitizeId(projectId, "");
    const active = this.activeCommands.get(cleanProj);
    if (!active) return false;
    try {
      active.cancel();
      return true;
    } catch {
      return false;
    }
  }

  async execCommand(
    projectId: string,
    ownerId: string,
    command: string,
    options: {
      timeoutMs?: number;
      envOverrides?: Record<string, string>;
      signal?: AbortSignal;
      onOutput?: (stream: "stdout" | "stderr", chunk: string) => void;
    } = {}
  ): Promise<SandboxCommandResult> {
    const cleanProj = sanitizeId(projectId, "default");
    const workspaceDir = this.ensureWorkspace(projectId, ownerId);

    if (options.signal?.aborted) {
      return {
        success: false,
        exitCode: 130,
        stdout: "",
        stderr: "Command cancelled before execution.",
        combinedOutput: "Command cancelled before execution.",
        durationMs: 0,
        command,
        cancelled: true,
      };
    }

    const safety = validateCommandSafety(command);
    if (!safety.ok) {
      return {
        success: false,
        exitCode: 126,
        stdout: "",
        stderr: safety.reason || "Blocked command",
        combinedOutput: safety.reason || "Blocked command",
        durationMs: 0,
        command,
      };
    }

    const segments = splitUnquotedChainedCommands(command);
    const maxBudgetMs = Math.min(options.timeoutMs || 90000, 300000);
    const startTime = Date.now();
    const env = buildSafeSandboxEnv(workspaceDir, options.envOverrides);
    let activeCwd = workspaceDir;
    let aggStdout = "";
    let aggStderr = "";

    for (const segment of segments) {
      const elapsed = Date.now() - startTime;
      const remainingMs = Math.max(2000, maxBudgetMs - elapsed);
      const tokens = tokenizeArgs(segment);
      const bin = tokens[0];
      const args = tokens.slice(1);

      // Safe built-ins confined strictly to workspaceDir
      if (bin === "cd") {
        const destArg = args[0] || ".";
        if (destArg === "." || destArg === "./") {
          activeCwd = workspaceDir;
        } else {
          try {
            const relBase = path.relative(workspaceDir, activeCwd);
            const combined = relBase ? path.posix.join(relBase.replace(/\\/g, "/"), destArg) : destArg;
            const resolved = this.resolveSafePath(workspaceDir, combined);
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
              const errMsg = `cd: no such directory in workspace: ${destArg}`;
              aggStderr += (aggStderr ? "\n" : "") + errMsg;
              options.onOutput?.("stderr", errMsg + "\n");
              return {
                success: false,
                exitCode: 1,
                stdout: aggStdout.trim(),
                stderr: aggStderr.trim(),
                combinedOutput: [aggStdout.trim(), aggStderr.trim()].filter(Boolean).join("\n").trim(),
                durationMs: Date.now() - startTime,
                command,
              };
            }
            activeCwd = resolved;
          } catch (err: any) {
            const errMsg = err?.message || `cd blocked: ${destArg}`;
            aggStderr += (aggStderr ? "\n" : "") + errMsg;
            return {
              success: false,
              exitCode: 126,
              stdout: aggStdout.trim(),
              stderr: aggStderr.trim(),
              combinedOutput: [aggStdout.trim(), aggStderr.trim()].filter(Boolean).join("\n").trim(),
              durationMs: Date.now() - startTime,
              command,
            };
          }
        }
        continue;
      }

      if (bin === "mkdir") {
        const dirs = args.filter((a) => a !== "-p");
        for (const d of dirs) {
          try {
            const relBase = path.relative(workspaceDir, activeCwd);
            const combined = relBase ? path.posix.join(relBase.replace(/\\/g, "/"), d) : d;
            const resolved = this.resolveSafePath(workspaceDir, combined);
            fs.mkdirSync(resolved, { recursive: true });
          } catch (err: any) {
            const errMsg = err?.message || `mkdir failed for ${d}`;
            aggStderr += (aggStderr ? "\n" : "") + errMsg;
            return {
              success: false,
              exitCode: 1,
              stdout: aggStdout.trim(),
              stderr: aggStderr.trim(),
              combinedOutput: [aggStdout.trim(), aggStderr.trim()].filter(Boolean).join("\n").trim(),
              durationMs: Date.now() - startTime,
              command,
            };
          }
        }
        continue;
      }

      if (bin === "touch") {
        for (const f of args) {
          try {
            const relBase = path.relative(workspaceDir, activeCwd);
            const combined = relBase ? path.posix.join(relBase.replace(/\\/g, "/"), f) : f;
            const resolved = this.resolveSafePath(workspaceDir, combined);
            fs.mkdirSync(path.dirname(resolved), { recursive: true });
            if (!fs.existsSync(resolved)) fs.writeFileSync(resolved, "", "utf8");
            else {
              const now = new Date();
              fs.utimesSync(resolved, now, now);
            }
          } catch (err: any) {
            const errMsg = err?.message || `touch failed for ${f}`;
            aggStderr += (aggStderr ? "\n" : "") + errMsg;
            return {
              success: false,
              exitCode: 1,
              stdout: aggStdout.trim(),
              stderr: aggStderr.trim(),
              combinedOutput: [aggStdout.trim(), aggStderr.trim()].filter(Boolean).join("\n").trim(),
              durationMs: Date.now() - startTime,
              command,
            };
          }
        }
        continue;
      }

      if (bin === "echo") {
        const out = args.join(" ") + "\n";
        aggStdout += out;
        options.onOutput?.("stdout", out);
        continue;
      }

      const stepRes = await new Promise<SandboxCommandResult>((resolve) => {
        let stdout = "";
        let stderr = "";
        let timedOut = false;
        let cancelled = false;
        let settled = false;

        const child = spawn(bin, args, {
          cwd: activeCwd,
          env,
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
        });

        const killChild = () => {
          try {
            if (child.exitCode === null) {
              child.kill("SIGTERM");
              setTimeout(() => {
                try {
                  if (child.exitCode === null) child.kill("SIGKILL");
                } catch {}
              }, 300);
            }
          } catch {}
        };

        const cancelFn = () => {
          cancelled = true;
          killChild();
        };

        this.activeCommands.set(cleanProj, { child, command: segment, cancel: cancelFn });

        const onAbort = () => cancelFn();
        if (options.signal) {
          options.signal.addEventListener("abort", onAbort, { once: true });
        }

        const timer = setTimeout(() => {
          timedOut = true;
          killChild();
        }, remainingMs);

        const cleanup = () => {
          clearTimeout(timer);
          if (options.signal) {
            options.signal.removeEventListener("abort", onAbort);
          }
          const cur = this.activeCommands.get(cleanProj);
          if (cur?.child === child) {
            this.activeCommands.delete(cleanProj);
          }
        };

        const cap = 65536;
        child.stdout?.on("data", (buf) => {
          const s = buf.toString();
          if (stdout.length < cap) stdout += s.slice(0, cap - stdout.length);
          options.onOutput?.("stdout", s);
        });
        child.stderr?.on("data", (buf) => {
          const s = buf.toString();
          if (stderr.length < cap) stderr += s.slice(0, cap - stderr.length);
          options.onOutput?.("stderr", s);
        });

        child.on("error", (err: any) => {
          if (settled) return;
          settled = true;
          cleanup();
          const msg = err?.code === "ENOENT" ? `${bin}: command not found on host.` : err?.message || String(err);
          stderr += (stderr ? "\n" : "") + msg;
          resolve({
            success: false,
            exitCode: 127,
            stdout: stdout.trim(),
            stderr: stderr.trim(),
            combinedOutput: [stdout.trim(), stderr.trim()].filter(Boolean).join("\n").trim(),
            durationMs: Date.now() - startTime,
            command: segment,
            cancelled,
          });
        });

        child.on("close", (code) => {
          if (settled) return;
          settled = true;
          cleanup();
          const exitCode = cancelled ? 130 : timedOut ? 124 : code ?? 1;
          if (timedOut) {
            stderr += `\nCommand timed out after ${Math.round(remainingMs / 1000)}s.`;
          } else if (cancelled) {
            stderr += `\nCommand cancelled by user.`;
          }
          resolve({
            success: !timedOut && !cancelled && exitCode === 0,
            exitCode,
            stdout: stdout.trim(),
            stderr: stderr.trim(),
            combinedOutput: [stdout.trim(), stderr.trim()].filter(Boolean).join("\n").trim(),
            durationMs: Date.now() - startTime,
            command: segment,
            timedOut,
            cancelled,
          });
        });
      });

      if (stepRes.stdout) aggStdout += (aggStdout ? "\n" : "") + stepRes.stdout;
      if (stepRes.stderr) aggStderr += (aggStderr ? "\n" : "") + stepRes.stderr;
      if (!stepRes.success) {
        return {
          ...stepRes,
          stdout: aggStdout.trim(),
          stderr: aggStderr.trim(),
          combinedOutput: [aggStdout.trim(), aggStderr.trim()].filter(Boolean).join("\n").trim(),
          durationMs: Date.now() - startTime,
          command,
        };
      }
    }

    return {
      success: true,
      exitCode: 0,
      stdout: aggStdout.trim(),
      stderr: aggStderr.trim(),
      combinedOutput: [aggStdout.trim(), aggStderr.trim()].filter(Boolean).join("\n").trim(),
      durationMs: Date.now() - startTime,
      command,
    };
  }

  allocatePort(): number {
    const port = this.nextPort;
    this.nextPort = this.nextPort >= 3399 ? 3210 : this.nextPort + 1;
    return port;
  }

  async startBackgroundProcess(
    projectId: string,
    ownerId: string,
    framework: string,
    command: string,
    args: string[],
    options: {
      port?: number;
      readyPattern?: RegExp;
      timeoutMs?: number;
      envOverrides?: Record<string, string>;
    } = {}
  ): Promise<SandboxProcessInfo> {
    const cleanProj = sanitizeId(projectId, "default");
    await this.stopProcess(cleanProj);

    const workspaceDir = this.ensureWorkspace(cleanProj, ownerId);
    const port = options.port || this.allocatePort();
    const env = buildSafeSandboxEnv(workspaceDir, {
      PORT: String(port),
      ...(options.envOverrides || {}),
    });

    const now = Date.now();
    this.touchActivity(cleanProj);
    const info: SandboxProcessInfo = {
      projectId: cleanProj,
      ownerId: sanitizeId(ownerId, "anonymous"),
      framework,
      command: `${command} ${args.join(" ")}`.trim(),
      port,
      pid: null,
      state: "starting",
      startedAt: now,
      lastActivityAt: now,
      logs: [],
      errors: [],
      url: `http://127.0.0.1:${port}`,
    };

    const child = spawn(command, args, {
      cwd: workspaceDir,
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    info.pid = child.pid || null;
    this.processes.set(cleanProj, { info, child });

    const pushLog = (line: string, isErr = false) => {
      const cleaned = line.replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (!cleaned) return;
      info.logs.push(cleaned);
      if (info.logs.length > 200) info.logs.shift();
      if (isErr && !cleaned.toLowerCase().includes("experimental")) {
        info.errors.push(cleaned);
        if (info.errors.length > 50) info.errors.shift();
        this.recordDiagnostic(cleanProj, "runtime", cleaned);
      }
    };

    return new Promise((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(waitTimer);
          resolve({ ...info });
        }
      };

      const readyRegex = options.readyPattern || /(ready in\s+\d|Local:\s+http|listening|✓\s*Ready)/i;
      const detectBoundPort = (raw: string) => {
        const cleanRaw = raw.replace(/\x1b\[[0-9;]*m/g, "");
        const m = cleanRaw.match(/https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0):(\d{2,5})/i);
        if (m) {
          const detected = Number(m[1]);
          if (detected >= 1024 && detected <= 65535 && detected !== 3000) {
            info.port = detected;
            info.url = `http://127.0.0.1:${detected}`;
          }
        }
      };

      child.stdout?.on("data", (buf) => {
        const text = buf.toString();
        text.split("\n").forEach((l: string) => pushLog(l, false));
        detectBoundPort(text);
        if (readyRegex.test(text)) {
          info.state = "running";
          done();
        }
      });

      child.stderr?.on("data", (buf) => {
        const text = buf.toString();
        text.split("\n").forEach((l: string) => pushLog(l, true));
        detectBoundPort(text);
        if (readyRegex.test(text)) {
          info.state = "running";
          done();
        }
      });

      child.on("error", (err) => {
        pushLog(err.message || String(err), true);
        info.state = "error";
        done();
      });

      child.on("close", (code) => {
        if (info.state !== "stopped") {
          info.state = code === 0 ? "stopped" : "error";
          pushLog(`Process exited with code ${code}`, code !== 0);
        }
        done();
      });

      const waitTimer = setTimeout(() => {
        if (info.state === "starting") {
          info.state = child.exitCode === null ? "running" : "error";
        }
        done();
      }, options.timeoutMs || 15000);
    });
  }

  async stopProcess(projectId: string): Promise<void> {
    const cleanProj = sanitizeId(projectId, "");
    const existing = this.processes.get(cleanProj);
    if (!existing) return;
    existing.info.state = "stopped";
    if (existing.child && existing.child.exitCode === null) {
      try {
        existing.child.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 250));
        if (existing.child.exitCode === null) {
          existing.child.kill("SIGKILL");
        }
      } catch {}
    }
    this.processes.delete(cleanProj);
  }

  getProcessInfo(projectId: string): SandboxProcessInfo | null {
    const cleanProj = sanitizeId(projectId, "");
    const rec = this.processes.get(cleanProj);
    return rec ? { ...rec.info } : null;
  }

  listActiveProcesses(): SandboxProcessInfo[] {
    return Array.from(this.processes.values()).map((r) => ({ ...r.info }));
  }

  async stopAllProcesses(): Promise<void> {
    const ids = Array.from(this.processes.keys());
    for (const id of ids) {
      await this.stopProcess(id);
    }
    for (const [, active] of this.activeCommands.entries()) {
      try {
        active.cancel();
      } catch {}
    }
    this.activeCommands.clear();
  }

  async cleanupIdleProcesses(maxIdleMs: number): Promise<string[]> {
    const now = Date.now();
    const stopped: string[] = [];
    for (const [id, rec] of Array.from(this.processes.entries())) {
      const last = this.activityTimestamps.get(id) || rec.info.lastActivityAt || rec.info.startedAt;
      if (now - last > maxIdleMs) {
        await this.stopProcess(id);
        stopped.push(id);
      }
    }
    return stopped;
  }

  cleanupStaleWorkspaces(maxAgeMs = 24 * 60 * 60 * 1000): number {
    const now = Date.now();
    let removed = 0;
    try {
      for (const [projId, rec] of Array.from(this.owners.entries())) {
        if (this.processes.has(projId)) continue;
        const last = Math.max(rec.updatedAt || 0, this.activityTimestamps.get(projId) || 0);
        if (last > 0 && now - last > maxAgeMs) {
          const dir = this.getWorkspacePath(projId, rec.ownerId);
          if (fs.existsSync(dir)) {
            fs.rmSync(dir, { recursive: true, force: true });
            removed++;
          }
          this.owners.delete(projId);
          this.diagnostics.delete(projId);
          this.activityTimestamps.delete(projId);
        }
      }
      if (removed > 0) this.saveOwners();
    } catch {}
    return removed;
  }

  getRuntimeCacheDir(): string {
    return RUNTIME_CACHE_DIR;
  }

  linkOrCacheModules(workspaceDir: string, requiredPackages: string[], frameworkTag: string): { needsNpmInstall: string[]; linkedRuntime: boolean } {
    const sandboxNodeModules = path.join(workspaceDir, "node_modules");
    const appNodeModules = path.join(process.cwd(), "node_modules");
    fs.mkdirSync(sandboxNodeModules, { recursive: true });

    const missing: string[] = [];
    const safeSharedPackages = [
      "react",
      "react-dom",
      "lucide-react",
      "three",
      "@google/genai",
      "@react-three/fiber",
      "@react-three/drei",
      "react-markdown",
      "autoprefixer",
      "eslint",
      "express",
      "@types/node",
      "@types/three",
      "@vitejs/plugin-react",
      "vite",
      "typescript",
      "tailwindcss",
      "@tailwindcss/vite",
      "esbuild",
      "clsx",
      "tailwind-merge",
      "motion",
      "scheduler",
    ];

    const fwRuntimeDir = path.join(RUNTIME_CACHE_DIR, frameworkTag, "node_modules");
    const searchRoots = [fwRuntimeDir, appNodeModules].filter((p) => fs.existsSync(p));

    if (fs.existsSync(fwRuntimeDir)) {
      for (const entry of fs.readdirSync(fwRuntimeDir)) {
        if (entry === ".bin") continue;
        const src = path.join(fwRuntimeDir, entry);
        const dest = path.join(sandboxNodeModules, entry);
        if (entry.startsWith("@")) {
          fs.mkdirSync(dest, { recursive: true });
          try {
            for (const sub of fs.readdirSync(src)) {
              const subSrc = path.join(src, sub);
              const subDest = path.join(dest, sub);
              if (!fs.existsSync(subDest)) {
                fs.symlinkSync(subSrc, subDest, "dir");
              }
            }
          } catch {}
        } else if (!fs.existsSync(dest)) {
          try {
            fs.symlinkSync(src, dest, "dir");
          } catch {}
        }
      }
    }

    const binDir = path.join(sandboxNodeModules, ".bin");
    fs.mkdirSync(binDir, { recursive: true });
    for (const root of searchRoots) {
      const srcBin = path.join(root, ".bin");
      if (fs.existsSync(srcBin)) {
        for (const b of fs.readdirSync(srcBin)) {
          const bDest = path.join(binDir, b);
          if (!fs.existsSync(bDest)) {
            try {
              fs.symlinkSync(path.join(srcBin, b), bDest);
            } catch {}
          }
        }
      }
    }

    for (const pkg of requiredPackages) {
      const target = path.join(sandboxNodeModules, ...pkg.split("/"));
      if (fs.existsSync(target)) continue;

      let found = false;
      for (const root of searchRoots) {
        const candidate = path.join(root, ...pkg.split("/"));
        if (fs.existsSync(candidate)) {
          try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.symlinkSync(candidate, target, "dir");
            found = true;
            break;
          } catch {}
        }
      }
      if (!found && safeSharedPackages.includes(pkg)) {
        const fallbackCand = path.join(appNodeModules, ...pkg.split("/"));
        if (fs.existsSync(fallbackCand)) {
          try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.symlinkSync(fallbackCand, target, "dir");
            found = true;
          } catch {}
        }
      }
      if (!found) {
        missing.push(pkg);
      }
    }

    return {
      needsNpmInstall: missing,
      linkedRuntime: searchRoots.length > 0,
    };
  }
}

// ============================================================================
// CLEAN EXTERNAL SANDBOX ADAPTER INTERFACE (env-var authenticated)
// Never fabricates results when unconfigured.
// ============================================================================
export interface ExternalSandboxAdapterConfig {
  apiUrl: string;
  apiKey: string;
  timeoutMs: number;
}

export class ExternalRemoteSandboxAdapter {
  readonly providerName = "external-remote-sandbox";
  private readonly config: ExternalSandboxAdapterConfig | null;

  constructor() {
    const apiUrl = String(process.env.CODEX_SANDBOX_API_URL || "").trim().replace(/\/+$/, "");
    const apiKey = String(process.env.CODEX_SANDBOX_API_KEY || "").trim();
    const timeoutMs = Number(process.env.CODEX_SANDBOX_TIMEOUT_MS || 45000);
    this.config = apiUrl && apiKey ? { apiUrl, apiKey, timeoutMs } : null;
  }

  isConfigured(): boolean {
    return Boolean(this.config);
  }

  async invoke(
    endpoint: string,
    payload: Record<string, any>,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
    if (!this.config) {
      return {
        ok: false,
        status: 503,
        error:
          "External sandbox provider requested (CODEX_SANDBOX_PROVIDER=external) but CODEX_SANDBOX_API_URL and CODEX_SANDBOX_API_KEY are not configured.",
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await fetch(`${this.config.apiUrl}${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          data,
          error: data?.error || `External sandbox error HTTP ${res.status}`,
        };
      }
      return { ok: true, status: res.status, data };
    } catch (err: any) {
      return {
        ok: false,
        status: 502,
        error: err?.name === "AbortError" ? "External sandbox request timed out or was cancelled." : err?.message || String(err),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  getApiUrl(): string | null {
    return this.config?.apiUrl || null;
  }

  getAuthHeaders(): Record<string, string> {
    return this.config ? { Authorization: `Bearer ${this.config.apiKey}` } : {};
  }

  async syncWorkspace(projectId: string, payload: Record<string, any>) {
    return this.invoke(`/api/codex/sandbox/${encodeURIComponent(projectId)}/sync`, payload);
  }

  async runAction(projectId: string, action: string, payload: Record<string, any>) {
    return this.invoke(`/api/codex/sandbox/${encodeURIComponent(projectId)}/${encodeURIComponent(action)}`, payload);
  }

  async execRemote(projectId: string, command: string) {
    return this.invoke(`/api/codex/sandbox/${encodeURIComponent(projectId)}/exec`, { command });
  }
}

export const codexSandboxManager = new IsolatedLocalSandboxProvider();
export const codexExternalSandbox = new ExternalRemoteSandboxAdapter();

export function getActiveSandboxProviderStatus(): {
  mode: "local" | "external" | "serverless";
  configured: boolean;
  providerName: string;
  serverless: boolean;
  error?: string;
} {
  const serverless = Boolean(process.env.VERCEL === "1" || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const requestedMode = String(process.env.CODEX_SANDBOX_PROVIDER || "local").toLowerCase();
  if (requestedMode === "external") {
    const ok = codexExternalSandbox.isConfigured();
    return {
      mode: "external",
      configured: ok,
      serverless,
      providerName: codexExternalSandbox.providerName,
      error: ok
        ? undefined
        : "CODEX_SANDBOX_PROVIDER=external requires CODEX_SANDBOX_API_URL and CODEX_SANDBOX_API_KEY.",
    };
  }
  if (serverless) {
    return {
      mode: "serverless",
      configured: false,
      serverless: true,
      providerName: "vercel-serverless-read-only",
      error:
        "Vercel serverless lambdas cannot run persistent Vite/Next.js/Gradle servers. Configure CODEX_SANDBOX_PROVIDER=external with CODEX_SANDBOX_API_URL and CODEX_SANDBOX_API_KEY.",
    };
  }
  return {
    mode: "local",
    configured: true,
    serverless: false,
    providerName: codexSandboxManager.providerName,
  };
}
