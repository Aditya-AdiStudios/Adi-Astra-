import { resolveApiUrl } from "../config/api";

const LAST_WAKE_PING_KEY = "adi_last_wake_ping";
const WAKE_COOLDOWN_MS = 10 * 60 * 1000;

export function wakeServerInBackground(): void {
  const now = Date.now();
  let lastPing = 0;

  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(LAST_WAKE_PING_KEY);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          lastPing = parsed;
        }
      }
    }
  } catch {
    // Ignore storage access errors in private browsing or restricted contexts
  }

  if (lastPing > 0 && now - lastPing < WAKE_COOLDOWN_MS) {
    return;
  }

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LAST_WAKE_PING_KEY, String(now));
    }
  } catch {
    // Ignore storage write errors in private browsing or restricted contexts
  }

  try {
    fetch(resolveApiUrl("/api/health"), {
      method: "GET",
      cache: "no-store",
    }).catch(() => {});
  } catch {
    // Swallow synchronous fetch errors so app startup is never disrupted
  }
}
