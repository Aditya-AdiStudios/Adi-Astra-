import crypto from "crypto";
import {
  detectPersistentBackendMode,
  getSupabaseAdminClient,
  isProductionRuntime,
  kvDelete,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";
import { OAUTH_STATE_TTL_MS as STATE_TTL_MS } from "../config/limits.js";

export interface PersistentOAuthStateRecord {
  nonce: string;
  userId: string;
  pluginId: string;
  redirectUri: string;
  codeVerifier?: string;
  stateHmac: string;
  expiresAt: number;
  consumedAt?: number | null;
  createdAt: number;
}

const LOCAL_DEV_STATE_FALLBACK = crypto.randomBytes(32).toString("hex");
const OAUTH_STATE_NS = "oauth_states";

export function getOAuthStateSigningSecret(): string {
  const configured = (process.env.OAUTH_STATE_SECRET || "").trim();
  if (configured.length >= 16) return configured;

  if (isProductionRuntime()) {
    throw new Error(
      "OAUTH_STATE_SECRET (>= 16 chars) is required in production for OAuth state signing."
    );
  }

  return (process.env.ADI_VAULT_SECRET || "").trim() || LOCAL_DEV_STATE_FALLBACK;
}

export function createPkceVerifierAndChallenge(): {
  verifier: string;
  challenge: string;
} {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function signStatePayload(payload: {
  userId: string;
  pluginId: string;
  nonce: string;
  redirectUri: string;
  exp: number;
}): { state: string; hmac: string } {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const hmac = crypto
    .createHmac("sha256", getOAuthStateSigningSecret())
    .update(encoded)
    .digest("base64url");
  return { state: `${encoded}.${hmac}`, hmac };
}

export async function issuePersistentOAuthState(params: {
  userId: string;
  pluginId: string;
  redirectUri: string;
  usePkce?: boolean;
}): Promise<{
  state: string;
  nonce: string;
  expiresAt: number;
  codeChallenge?: string;
}> {
  const nonce = crypto.randomBytes(18).toString("hex");
  const now = Date.now();
  const expiresAt = now + STATE_TTL_MS;
  const pkce = params.usePkce !== false ? createPkceVerifierAndChallenge() : undefined;

  const { state, hmac } = signStatePayload({
    userId: params.userId,
    pluginId: params.pluginId,
    nonce,
    redirectUri: params.redirectUri,
    exp: expiresAt,
  });

  const record: PersistentOAuthStateRecord = {
    nonce,
    userId: params.userId,
    pluginId: params.pluginId,
    redirectUri: params.redirectUri,
    codeVerifier: pkce?.verifier,
    stateHmac: hmac,
    expiresAt,
    consumedAt: null,
    createdAt: now,
  };

  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    // Cleanup expired rows opportunistically
    void sb.from("adi_oauth_states").delete().lt("expires_at", now - 60_000);
    const { error } = await sb.from("adi_oauth_states").insert({
      nonce: record.nonce,
      user_id: record.userId,
      plugin_id: record.pluginId,
      redirect_uri: record.redirectUri,
      code_verifier: record.codeVerifier || null,
      state_hmac: record.stateHmac,
      expires_at: record.expiresAt,
      consumed_at: null,
      created_at: record.createdAt,
    });
    if (error) {
      throw new Error(`Failed to persist OAuth state: ${error.message}`);
    }
  } else {
    await kvSet(OAUTH_STATE_NS, nonce, record);
  }

  return {
    state,
    nonce,
    expiresAt,
    codeChallenge: pkce?.challenge,
  };
}

export async function verifyAndConsumePersistentOAuthState(params: {
  rawState: string;
  expectedUserId: string;
  expectedPluginId: string;
  expectedRedirectUri?: string;
}): Promise<{
  valid: boolean;
  reason?: string;
  codeVerifier?: string;
  redirectUri?: string;
}> {
  if (!params.rawState || typeof params.rawState !== "string") {
    return { valid: false, reason: "Missing OAuth state token." };
  }
  const dotIdx = params.rawState.lastIndexOf(".");
  if (dotIdx <= 0) {
    return { valid: false, reason: "Malformed OAuth state token." };
  }

  const encoded = params.rawState.slice(0, dotIdx);
  const sig = params.rawState.slice(dotIdx + 1);
  let expectedSig: string;
  try {
    expectedSig = crypto
      .createHmac("sha256", getOAuthStateSigningSecret())
      .update(encoded)
      .digest("base64url");
  } catch (err: any) {
    return { valid: false, reason: err?.message || "OAuth state secret not configured." };
  }

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "OAuth state HMAC verification failed." };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "Invalid OAuth state payload." };
  }

  if (parsed.userId !== params.expectedUserId || parsed.pluginId !== params.expectedPluginId) {
    return {
      valid: false,
      reason: "OAuth state does not match authenticated user or provider.",
    };
  }
  if (
    params.expectedRedirectUri &&
    parsed.redirectUri &&
    parsed.redirectUri !== params.expectedRedirectUri
  ) {
    return {
      valid: false,
      reason: "OAuth redirect URI mismatch against issued state.",
    };
  }
  if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
    return { valid: false, reason: "OAuth state expired. Please retry connecting." };
  }
  const nonce = typeof parsed.nonce === "string" ? parsed.nonce : "";
  if (!nonce) {
    return { valid: false, reason: "OAuth state nonce missing." };
  }

  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  const now = Date.now();

  if (sb && mode === "supabase_tables") {
    // Atomic single-use claim: only update where consumed_at IS NULL and matches user/plugin/hmac
    const { data, error } = await sb
      .from("adi_oauth_states")
      .update({ consumed_at: now })
      .eq("nonce", nonce)
      .eq("user_id", params.expectedUserId)
      .eq("plugin_id", params.expectedPluginId)
      .eq("state_hmac", sig)
      .is("consumed_at", null)
      .gt("expires_at", now)
      .select("code_verifier, redirect_uri")
      .maybeSingle();

    if (error || !data) {
      return {
        valid: false,
        reason: "OAuth state nonce was already consumed, expired, or not issued for this user.",
      };
    }

    return {
      valid: true,
      codeVerifier: data.code_verifier || undefined,
      redirectUri: data.redirect_uri || parsed.redirectUri,
    };
  }

  // Supabase KV or local serialized mutex atomic claim
  return withStoreMutex(`oauth:${nonce}`, async () => {
    const rec = await kvGet<PersistentOAuthStateRecord>(OAUTH_STATE_NS, nonce);
    if (!rec) {
      return { valid: false, reason: "OAuth state nonce not found or expired." };
    }
    if (rec.consumedAt) {
      return { valid: false, reason: "OAuth state nonce has already been used." };
    }
    if (
      rec.userId !== params.expectedUserId ||
      rec.pluginId !== params.expectedPluginId ||
      rec.stateHmac !== sig ||
      now > rec.expiresAt
    ) {
      return { valid: false, reason: "OAuth state verification failed." };
    }

    await kvSet(OAUTH_STATE_NS, nonce, { ...rec, consumedAt: now });
    // Cleanup record asynchronously after consumption
    void kvDelete(OAUTH_STATE_NS, nonce);
    return {
      valid: true,
      codeVerifier: rec.codeVerifier,
      redirectUri: rec.redirectUri,
    };
  });
}
