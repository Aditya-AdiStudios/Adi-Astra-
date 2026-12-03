export interface DeepLinkTargets {
  sessionId: string | null;
  codexProjectId: string | null;
}

function cleanParamValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") return null;
  return trimmed;
}

export function extractDeepLinkTargets(loc?: {
  search?: string;
  pathname?: string;
  hash?: string;
}): DeepLinkTargets {
  if (typeof window === "undefined" && !loc) {
    return { sessionId: null, codexProjectId: null };
  }

  const search = loc?.search ?? window.location.search ?? "";
  const pathname = loc?.pathname ?? window.location.pathname ?? "";
  const hash = loc?.hash ?? window.location.hash ?? "";

  let sessionId: string | null = null;
  let codexProjectId: string | null = null;

  try {
    const params = new URLSearchParams(search);
    sessionId =
      cleanParamValue(params.get("session")) ||
      cleanParamValue(params.get("sessionId")) ||
      cleanParamValue(params.get("chat")) ||
      cleanParamValue(params.get("share"));

    codexProjectId = cleanParamValue(params.get("codex_project"));
  } catch {}

  if (!sessionId && pathname) {
    const match = pathname.match(/^\/(?:session|chat|share|s)\/([^/?#]+)/i);
    if (match && match[1]) {
      try {
        sessionId = cleanParamValue(decodeURIComponent(match[1]));
      } catch {
        sessionId = cleanParamValue(match[1]);
      }
    }
  }

  if (!sessionId && hash) {
    try {
      const normalizedHash = hash.replace(/^#\/?/, "");
      if (normalizedHash.includes("=")) {
        const hashParams = new URLSearchParams(normalizedHash);
        sessionId =
          cleanParamValue(hashParams.get("session")) ||
          cleanParamValue(hashParams.get("share"));
      } else {
        const hashMatch = normalizedHash.match(/^(?:session|chat|share)\/([^/?#]+)/i);
        if (hashMatch && hashMatch[1]) {
          try {
            sessionId = cleanParamValue(decodeURIComponent(hashMatch[1]));
          } catch {
            sessionId = cleanParamValue(hashMatch[1]);
          }
        }
      }
    } catch {}
  }

  return { sessionId, codexProjectId };
}

export function syncSessionUrlParam(sessionId?: string | null, options?: { replace?: boolean }): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    const current = url.searchParams.get("session");
    if (sessionId) {
      if (current === sessionId) return;
      url.searchParams.set("session", sessionId);
    } else {
      if (!url.searchParams.has("session") && !url.searchParams.has("share")) return;
      url.searchParams.delete("session");
      url.searchParams.delete("share");
      url.searchParams.delete("chat");
    }
    if (options?.replace !== false) {
      window.history.replaceState(window.history.state, "", url.toString());
    } else {
      window.history.pushState(window.history.state, "", url.toString());
    }
  } catch {}
}
