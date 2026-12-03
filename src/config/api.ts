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

export function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const target = typeof input === "string" ? resolveApiUrl(input) : input;
  return fetch(target, init);
}
