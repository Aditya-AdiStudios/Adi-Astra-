export const USER_GEMINI_KEYS_STORAGE_KEY = "adi_user_gemini_api_keys";
export const USER_GEMINI_KEYS_CHANGED_EVENT = "adi-gemini-keys-changed";
export const MAX_USER_GEMINI_KEYS = 3;

export const GEMINI_KEY_SLOT_LABELS = [
  "Primary API",
  "Fallback 1",
  "Fallback 2",
] as const;

export function normalizeUserGeminiKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || /[\s\r\n\t]/.test(trimmed) || trimmed.length < 10) continue;
    if (trimmed === "MY_GEMINI_API_KEY" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_USER_GEMINI_KEYS) break;
  }
  return out;
}

export function getUserGeminiApiKeys(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(USER_GEMINI_KEYS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeUserGeminiKeys(JSON.parse(raw));
  } catch {
    return [];
  }
}

function notifyKeysChanged(): void {
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(USER_GEMINI_KEYS_CHANGED_EVENT));
    }
  } catch {}
}

export function setUserGeminiApiKeys(keys: string[]): string[] {
  const normalized = normalizeUserGeminiKeys(keys);
  try {
    if (typeof localStorage !== "undefined") {
      if (normalized.length > 0) {
        localStorage.setItem(USER_GEMINI_KEYS_STORAGE_KEY, JSON.stringify(normalized));
      } else {
        localStorage.removeItem(USER_GEMINI_KEYS_STORAGE_KEY);
      }
    }
  } catch {}
  notifyKeysChanged();
  return normalized;
}

export function addUserGeminiApiKey(rawKey: string): {
  ok: boolean;
  keys: string[];
  error?: string;
} {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) {
    return { ok: false, keys: getUserGeminiApiKeys(), error: "Please enter a Gemini API key." };
  }
  if (/[\s\r\n\t]/.test(trimmed) || trimmed.length < 16 || trimmed.length > 256) {
    return {
      ok: false,
      keys: getUserGeminiApiKeys(),
      error: "Invalid API key format. Paste a valid Gemini API key without spaces.",
    };
  }
  const current = getUserGeminiApiKeys();
  if (current.includes(trimmed)) {
    return {
      ok: false,
      keys: current,
      error: "This Gemini API key is already added.",
    };
  }
  if (current.length >= MAX_USER_GEMINI_KEYS) {
    return {
      ok: false,
      keys: current,
      error: `Maximum ${MAX_USER_GEMINI_KEYS} Gemini API keys allowed (Primary, Fallback 1, Fallback 2).`,
    };
  }
  const updated = setUserGeminiApiKeys([...current, trimmed]);
  return { ok: true, keys: updated };
}

export function removeUserGeminiApiKey(index: number): string[] {
  const current = getUserGeminiApiKeys();
  if (index < 0 || index >= current.length) return current;
  return setUserGeminiApiKeys(current.filter((_, idx) => idx !== index));
}

export function promoteUserGeminiApiKeyToPrimary(index: number): string[] {
  const current = getUserGeminiApiKeys();
  if (index <= 0 || index >= current.length) return current;
  const target = current[index];
  const rest = current.filter((_, idx) => idx !== index);
  return setUserGeminiApiKeys([target, ...rest]);
}

export function maskGeminiApiKey(key: string): string {
  const clean = String(key || "").trim();
  if (clean.length <= 10) return "••••••••";
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}
