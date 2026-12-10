import { getUserGeminiApiKeys } from "../utils/geminiApiKeys";

const rawBaseUrl =
  (typeof import.meta !== "undefined" &&
    (import.meta as any).env &&
    typeof (import.meta as any).env.VITE_API_BASE_URL === "string"
    ? (import.meta as any).env.VITE_API_BASE_URL
    : "") || "";

export const API_BASE_URL = rawBaseUrl.trim().replace(/\/+$/, "");

function normalizePath(pathOrUrl: string): string {
  if (!pathOrUrl) return "/";
  return pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
}

export function resolveApiUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return API_BASE_URL || "/";
  if (/^(https?:|data:|blob:)/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const normalized = normalizePath(pathOrUrl);
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export function resolveWsUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return "";
  if (/^wss?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const normalized = normalizePath(pathOrUrl);
  if (API_BASE_URL) {
    const wsBase = API_BASE_URL.replace(/^https:\/\//i, "wss://").replace(
      /^http:\/\//i,
      "ws://"
    );
    return `${wsBase}${normalized}`;
  }
  if (typeof window !== "undefined" && window.location) {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}${normalized}`;
  }
  return normalized;
}

export function getPublicApiDisplayOrigin(): string {
  if (API_BASE_URL) return API_BASE_URL;
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "";
}

function isInternalAppApiRequest(target: RequestInfo | URL): boolean {
  try {
    const raw =
      typeof target === "string"
        ? target
        : target instanceof URL
        ? target.toString()
        : target.url;
    if (!raw) return false;
    if (raw.startsWith("/api/") || raw === "/api") return true;
    if (API_BASE_URL && raw.startsWith(`${API_BASE_URL}/api/`)) return true;
    if (typeof window !== "undefined" && window.location?.origin) {
      const parsed = new URL(raw, window.location.origin);
      return parsed.origin === window.location.origin && parsed.pathname.startsWith("/api/");
    }
    return false;
  } catch {
    return false;
  }
}

export function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const target = typeof input === "string" ? resolveApiUrl(input) : input;
  const userGeminiKeys = getUserGeminiApiKeys();
  if (userGeminiKeys.length > 0 && isInternalAppApiRequest(target)) {
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    if (!headers.has("x-gemini-api-keys")) {
      headers.set("x-gemini-api-keys", JSON.stringify(userGeminiKeys));
    }
    return fetch(target, { ...init, headers });
  }
  return fetch(target, init);
}
