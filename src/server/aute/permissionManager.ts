import crypto from "crypto";
import fs from "fs";
import path from "path";
import type {
  AutePermissionScope,
  AuteToolContext,
  AuteToolDefinition,
  UserPermissionPolicy,
} from "../../types/aute.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvDelete,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";

const LEGACY_POLICY_STORE_PATH = path.join(process.cwd(), ".adi_aute_policies.json");

function getLocalPolicyFile(): string {
  return path.join(getPersistentDataDir(), ".adi_aute_policies.json");
}

const DEFAULT_PUBLIC_SCOPES: AutePermissionScope[] = [
  "public:read",
  "web:search",
  "web:fetch",
];

const DEFAULT_AUTHENTICATED_SCOPES: AutePermissionScope[] = [
  "public:read",
  "web:search",
  "web:fetch",
  "workspace:read",
  "workspace:write",
  "workspace:execute",
  "plugin:read",
  "plugin:write",
  "plugin:send",
  "mcp:read",
  "mcp:write",
  "browser:navigate",
  "browser:interact",
  "computer:inspect",
  "computer:control",
  "memory:read",
  "memory:write",
  "automation:write",
];

interface StoredPoliciesFile {
  policies: Record<string, UserPermissionPolicy>;
}

interface PendingConfirmationRecord {
  userId: string;
  toolId: string;
  argsHash: string;
  expiresAt: number;
}

const policyCache = new Map<string, UserPermissionPolicy>();
const confirmationTokens = new Map<string, PendingConfirmationRecord>();
let legacyMigrated = false;

function readLocalPolicyStore(): StoredPoliciesFile {
  const target = getLocalPolicyFile();
  for (const p of [target, LEGACY_POLICY_STORE_PATH]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && typeof parsed.policies === "object") {
          return parsed as StoredPoliciesFile;
        }
      }
    } catch {}
  }
  return { policies: {} };
}

function writeLocalPolicyStore(store: StoredPoliciesFile): void {
  try {
    atomicWriteFileSync(getLocalPolicyFile(), JSON.stringify(store, null, 2), 0o600);
  } catch (err) {
    console.warn("[PermissionManager] Local policy write notice:", err);
  }
}

async function persistPolicyToDb(policy: UserPermissionPolicy): Promise<void> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") {
    throw new Error("Persistent storage is not configured for production permission policies.");
  }
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_user_permissions").upsert(
      {
        user_id: policy.userId,
        policy,
        updated_at: policy.updatedAt,
      },
      { onConflict: "user_id" }
    );
    if (error) {
      throw new Error(`Supabase permission write failed: ${error.message}`);
    }
    return;
  }
  if (sb && mode === "supabase_kv") {
    await kvSet("aute_permissions", policy.userId, policy);
    return;
  }
  await withStoreMutex("aute_policies_local", async () => {
    const store = readLocalPolicyStore();
    store.policies[policy.userId] = policy;
    writeLocalPolicyStore(store);
  });
}

export async function migrateLegacyPoliciesToPersistentStore(): Promise<void> {
  if (legacyMigrated) return;
  legacyMigrated = true;
  const legacy = readLocalPolicyStore();
  for (const [uid, pol] of Object.entries(legacy.policies || {})) {
    if (!uid || uid === "anonymous" || !pol) continue;
    policyCache.set(uid, pol);
    try {
      await persistPolicyToDb(pol);
    } catch {}
  }
}

export async function hydrateUserPermissionPolicy(
  userId: string,
  isAuthenticated: boolean
): Promise<UserPermissionPolicy> {
  if (!isAuthenticated || !userId || userId === "anonymous") {
    return getUserPermissionPolicy("anonymous", false);
  }
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { data, error } = await sb
      .from("adi_user_permissions")
      .select("policy")
      .eq("user_id", userId)
      .maybeSingle();
    if (!error && data?.policy) {
      const pol = data.policy as UserPermissionPolicy;
      policyCache.set(userId, pol);
      return pol;
    }
  } else if (sb && mode === "supabase_kv") {
    const existing = await kvGet<UserPermissionPolicy>("aute_permissions", userId);
    if (existing) {
      policyCache.set(userId, existing);
      return existing;
    }
  }
  return getUserPermissionPolicy(userId, true);
}

export function getUserPermissionPolicy(userId: string, isAuthenticated: boolean): UserPermissionPolicy {
  if (!isAuthenticated || !userId || userId === "anonymous") {
    return {
      userId: "anonymous",
      allowedScopes: [...DEFAULT_PUBLIC_SCOPES],
      deniedTools: [],
      approvedTools: [],
      allowBrowserAgent: false,
      allowComputerUse: false,
      updatedAt: Date.now(),
    };
  }

  const cached = policyCache.get(userId);
  if (cached) return cached;

  const store = readLocalPolicyStore();
  const existing = store.policies[userId];
  if (existing) {
    policyCache.set(userId, existing);
    return existing;
  }

  return {
    userId,
    allowedScopes: [...DEFAULT_AUTHENTICATED_SCOPES],
    deniedTools: [],
    approvedTools: [],
    allowBrowserAgent: true,
    allowComputerUse: false, // Computer Use must be explicitly enabled by user
    updatedAt: Date.now(),
  };
}

export async function updateUserPermissionPolicyAsync(
  userId: string,
  patch: Partial<Omit<UserPermissionPolicy, "userId" | "updatedAt">>
): Promise<UserPermissionPolicy> {
  const current = await hydrateUserPermissionPolicy(userId, true);
  const next: UserPermissionPolicy = {
    ...current,
    ...patch,
    userId,
    updatedAt: Date.now(),
  };
  policyCache.set(userId, next);
  await persistPolicyToDb(next);
  return next;
}

export function updateUserPermissionPolicy(
  userId: string,
  patch: Partial<Omit<UserPermissionPolicy, "userId" | "updatedAt">>
): UserPermissionPolicy {
  const current = getUserPermissionPolicy(userId, true);
  const next: UserPermissionPolicy = {
    ...current,
    ...patch,
    userId,
    updatedAt: Date.now(),
  };
  policyCache.set(userId, next);
  const store = readLocalPolicyStore();
  store.policies[userId] = next;
  writeLocalPolicyStore(store);
  persistPolicyToDb(next).catch((err) => {
    console.warn("[PermissionManager] Async policy sync failed:", err?.message || err);
  });
  return next;
}

function hashArgs(args: Record<string, any>): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(args || {}))
    .digest("hex")
    .slice(0, 16);
}

export function issueConfirmationToken(
  userId: string,
  toolId: string,
  args: Record<string, any>
): string {
  const now = Date.now();
  for (const [token, rec] of confirmationTokens.entries()) {
    if (rec.expiresAt <= now) confirmationTokens.delete(token);
  }
  const token = crypto.randomBytes(18).toString("base64url");
  const rec: PendingConfirmationRecord = {
    userId,
    toolId,
    argsHash: hashArgs(args),
    expiresAt: now + 5 * 60 * 1000,
  };
  confirmationTokens.set(token, rec);
  kvSet("aute_confirm_tokens", token, rec).catch(() => {});
  return token;
}

export async function issueConfirmationTokenAsync(
  userId: string,
  toolId: string,
  args: Record<string, any>
): Promise<string> {
  const now = Date.now();
  for (const [token, rec] of confirmationTokens.entries()) {
    if (rec.expiresAt <= now) confirmationTokens.delete(token);
  }
  const token = crypto.randomBytes(18).toString("base64url");
  const rec: PendingConfirmationRecord = {
    userId,
    toolId,
    argsHash: hashArgs(args),
    expiresAt: now + 5 * 60 * 1000,
  };
  confirmationTokens.set(token, rec);
  await kvSet("aute_confirm_tokens", token, rec).catch(() => {});
  return token;
}

export function consumeConfirmationToken(
  token: string,
  userId: string,
  toolId: string,
  args: Record<string, any>
): boolean {
  const rec = confirmationTokens.get(token);
  if (!rec) return false;
  if (Date.now() > rec.expiresAt) {
    confirmationTokens.delete(token);
    kvDelete("aute_confirm_tokens", token).catch(() => {});
    return false;
  }
  if (rec.userId !== userId || rec.toolId !== toolId) return false;
  if (rec.argsHash !== hashArgs(args)) return false;
  confirmationTokens.delete(token);
  kvDelete("aute_confirm_tokens", token).catch(() => {});
  return true;
}

export async function consumeConfirmationTokenAsync(
  token: string,
  userId: string,
  toolId: string,
  args: Record<string, any>
): Promise<boolean> {
  let rec = confirmationTokens.get(token);
  if (!rec) {
    const stored = await kvGet<PendingConfirmationRecord>("aute_confirm_tokens", token).catch(() => null);
    if (stored) rec = stored;
  }
  if (!rec) return false;
  if (Date.now() > rec.expiresAt) {
    confirmationTokens.delete(token);
    await kvDelete("aute_confirm_tokens", token).catch(() => {});
    return false;
  }
  if (rec.userId !== userId || rec.toolId !== toolId) return false;
  if (rec.argsHash !== hashArgs(args)) return false;
  confirmationTokens.delete(token);
  await kvDelete("aute_confirm_tokens", token).catch(() => {});
  return true;
}

export interface PermissionDecision {
  allowed: boolean;
  requiresConfirmation?: boolean;
  confirmationToken?: string;
  reason?: string;
}

export class ToolPermissionManager {
  evaluate(
    tool: AuteToolDefinition,
    args: Record<string, any>,
    ctx: AuteToolContext,
    providedConfirmationToken?: string
  ): PermissionDecision {
    const policy = getUserPermissionPolicy(ctx.userId, ctx.isAuthenticated);
    return this.evaluateWithPolicy(tool, args, ctx, policy, providedConfirmationToken);
  }

  async evaluateAsync(
    tool: AuteToolDefinition,
    args: Record<string, any>,
    ctx: AuteToolContext,
    providedConfirmationToken?: string
  ): Promise<PermissionDecision> {
    if (tool.authRequirement !== "none" && !ctx.isAuthenticated) {
      return {
        allowed: false,
        reason: `Tool "${tool.displayName}" requires a signed-in user account.`,
      };
    }

    const policy = await hydrateUserPermissionPolicy(ctx.userId, ctx.isAuthenticated);
    const baseDecision = this.evaluateBaseChecks(tool, args, ctx, policy);
    if (!baseDecision.allowed) return baseDecision;

    if (this.needsConfirmationCheck(tool, args)) {
      let alreadyConfirmedInCtx = Boolean(
        ctx.confirmedActions?.has(tool.id) ||
        ctx.confirmedActions?.has(tool.name) ||
        (providedConfirmationToken &&
          (await consumeConfirmationTokenAsync(providedConfirmationToken, ctx.userId, tool.id, args)))
      );

      if (!alreadyConfirmedInCtx && ctx.confirmationTokens?.size) {
        for (const tok of ctx.confirmationTokens) {
          if (await consumeConfirmationTokenAsync(tok, ctx.userId, tool.id, args)) {
            alreadyConfirmedInCtx = true;
            break;
          }
        }
      }

      if (!alreadyConfirmedInCtx) {
        const confirmationToken = await issueConfirmationTokenAsync(ctx.userId, tool.id, args);
        return {
          allowed: false,
          requiresConfirmation: true,
          confirmationToken,
          reason: `Explicit user confirmation is required before running "${tool.displayName}".`,
        };
      }
    }

    return { allowed: true };
  }

  private evaluateBaseChecks(
    tool: AuteToolDefinition,
    _args: Record<string, any>,
    ctx: AuteToolContext,
    policy: UserPermissionPolicy
  ): PermissionDecision {
    if (tool.authRequirement !== "none" && !ctx.isAuthenticated) {
      return {
        allowed: false,
        reason: `Tool "${tool.displayName}" requires a signed-in user account.`,
      };
    }

    if (policy.deniedTools.includes(tool.id) || policy.deniedTools.includes(tool.name)) {
      return {
        allowed: false,
        reason: `Tool "${tool.displayName}" is disabled in your permission settings.`,
      };
    }

    if (tool.sourceType === "browser" && !policy.allowBrowserAgent) {
      return {
        allowed: false,
        reason: `Browser Agent is disabled in your permission settings.`,
      };
    }
    if (tool.sourceType === "computer_use" && !policy.allowComputerUse) {
      return {
        allowed: false,
        reason: `Computer Use control requires explicit opt-in in Settings → Agent Permissions.`,
      };
    }

    const grantedSet = new Set<string>([
      ...policy.allowedScopes,
      ...(ctx.grantedPermissions || []),
    ]);

    for (const scope of tool.requiredPermissions) {
      if (!grantedSet.has(scope) && !grantedSet.has("*")) {
        return {
          allowed: false,
          reason: `Missing required permission scope "${scope}" for "${tool.displayName}".`,
        };
      }
    }

    return { allowed: true };
  }

  private needsConfirmationCheck(tool: AuteToolDefinition, args: Record<string, any>): boolean {
    return (
      Boolean(tool.requiresConfirmation || tool.isDestructive) ||
      (tool.sourceType === "browser" &&
        ["click", "type"].includes(String(args?.action || "").toLowerCase()) &&
        Boolean(args?.confirmed !== true)) ||
      (tool.sourceType === "computer_use" &&
        args?.action &&
        args.action !== "screenshot")
    );
  }

  private evaluateWithPolicy(
    tool: AuteToolDefinition,
    args: Record<string, any>,
    ctx: AuteToolContext,
    policy: UserPermissionPolicy,
    providedConfirmationToken?: string
  ): PermissionDecision {
    const baseDecision = this.evaluateBaseChecks(tool, args, ctx, policy);
    if (!baseDecision.allowed) return baseDecision;

    if (this.needsConfirmationCheck(tool, args)) {
      let alreadyConfirmedInCtx = Boolean(
        ctx.confirmedActions?.has(tool.id) ||
        ctx.confirmedActions?.has(tool.name) ||
        (providedConfirmationToken &&
          consumeConfirmationToken(providedConfirmationToken, ctx.userId, tool.id, args))
      );

      if (!alreadyConfirmedInCtx && ctx.confirmationTokens?.size) {
        for (const tok of ctx.confirmationTokens) {
          if (consumeConfirmationToken(tok, ctx.userId, tool.id, args)) {
            alreadyConfirmedInCtx = true;
            break;
          }
        }
      }

      if (!alreadyConfirmedInCtx) {
        const confirmationToken = issueConfirmationToken(ctx.userId, tool.id, args);
        return {
          allowed: false,
          requiresConfirmation: true,
          confirmationToken,
          reason: `Explicit user confirmation is required before running "${tool.displayName}".`,
        };
      }
    }

    return { allowed: true };
  }
}

export const toolPermissionManager = new ToolPermissionManager();
