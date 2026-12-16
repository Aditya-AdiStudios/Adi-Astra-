import { RELEASE_METADATA } from "../shared/releaseInfo";

export const APP_VERSION: string =
  typeof __ADI_APP_VERSION__ !== "undefined"
    ? __ADI_APP_VERSION__
    : RELEASE_METADATA.version;

export const APP_BUILD_NUMBER: number =
  typeof __ADI_BUILD_NUMBER__ !== "undefined"
    ? __ADI_BUILD_NUMBER__
    : RELEASE_METADATA.buildNumber;

export const APP_FULL_VERSION: string =
  typeof __ADI_FULL_VERSION__ !== "undefined"
    ? __ADI_FULL_VERSION__
    : (typeof window !== "undefined" && window.__ADI_BUILD_VERSION__) ||
      RELEASE_METADATA.fullVersion;

export const APP_RELEASE_ID: string =
  typeof __ADI_RELEASE_ID__ !== "undefined"
    ? __ADI_RELEASE_ID__
    : (typeof window !== "undefined" && window.__ADI_RELEASE_ID__) ||
      RELEASE_METADATA.releaseId;

export const APP_RELEASE_CHANNEL: string =
  typeof __ADI_RELEASE_CHANNEL__ !== "undefined"
    ? __ADI_RELEASE_CHANNEL__
    : RELEASE_METADATA.releaseChannel;

export const APP_RELEASE_DATE: string =
  typeof __ADI_RELEASE_DATE__ !== "undefined"
    ? __ADI_RELEASE_DATE__
    : RELEASE_METADATA.releaseDate;

export const APP_BUILD_VERSION: string = APP_FULL_VERSION || RELEASE_METADATA.fullVersion;

export const APP_BUILD_TIME: string =
  typeof __ADI_BUILD_TIME__ !== "undefined" ? __ADI_BUILD_TIME__ : "";

const RELOAD_GUARD_KEY = "adi_reloaded_to_version";
const RELOAD_TS_KEY = "adi_last_version_reload_ts";

let checkInFlight: Promise<boolean> | null = null;
let installed = false;

export async function clearBrowserCachesOnly(): Promise<void> {
  if (typeof window === "undefined") return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
    }
  } catch {}
  try {
    if ("caches" in window) {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (n) =>
              !n.startsWith("workbox-precache") &&
              !n.startsWith("adi-") &&
              !n.startsWith("google-fonts")
          )
          .map((n) => caches.delete(n).catch(() => false))
      );
    }
  } catch {}
}

export async function reloadWithLatestVersion(targetVersion?: string): Promise<void> {
  if (typeof window === "undefined") return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  const nextVer = targetVersion || `r_${Date.now().toString(36)}`;
  try {
    const alreadyReloadedTo = sessionStorage.getItem(RELOAD_GUARD_KEY);
    const lastTs = Number(sessionStorage.getItem(RELOAD_TS_KEY) || "0");
    // Prevent tight reload loops (within 15s or already reloaded to this exact version)
    if (alreadyReloadedTo === nextVer || (lastTs > 0 && Date.now() - lastTs < 15_000)) {
      return;
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, nextVer);
    sessionStorage.setItem(RELOAD_TS_KEY, String(Date.now()));
  } catch {}

  await clearBrowserCachesOnly();

  try {
    const url = new URL(window.location.href);
    url.searchParams.set("_v", nextVer);
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

export async function checkForLatestBuildVersion(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (import.meta.env.DEV) return false;
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  if (checkInFlight) return checkInFlight;

  checkInFlight = (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`/version.json?_t=${Date.now()}`, {
        method: "GET",
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
        },
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const data = await res.json();
      const serverFullVersion =
        typeof data?.fullVersion === "string" ? data.fullVersion.trim() : "";
      const serverVersion =
        typeof data?.version === "string" ? data.version.trim() : "";
      const serverReleaseId =
        typeof data?.releaseId === "string" ? data.releaseId.trim() : "";

      const serverBuildSig = serverFullVersion || serverVersion;
      const clientBuildSig = APP_FULL_VERSION || APP_VERSION;

      const versionChanged =
        Boolean(serverBuildSig) &&
        Boolean(clientBuildSig) &&
        clientBuildSig !== "dev" &&
        serverBuildSig !== clientBuildSig;

      const releaseIdChanged =
        Boolean(serverReleaseId) &&
        Boolean(APP_RELEASE_ID) &&
        serverReleaseId !== APP_RELEASE_ID;

      if (versionChanged || releaseIdChanged) {
        const reloadTarget = serverReleaseId
          ? `${serverBuildSig}_${serverReleaseId.slice(0, 8)}`
          : serverBuildSig;
        await reloadWithLatestVersion(reloadTarget);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      window.clearTimeout(timer);
      checkInFlight = null;
    }
  })();

  return checkInFlight;
}

function isStaleChunkErrorMessage(msg: string): boolean {
  const lower = String(msg || "").toLowerCase();
  return (
    lower.includes("failed to fetch dynamically imported module") ||
    lower.includes("loading chunk") ||
    lower.includes("loading css chunk") ||
    lower.includes("importing a module script failed") ||
    lower.includes("error loading dynamically imported module") ||
    lower.includes("unable to preload css")
  );
}

export function installVersionAndChunkRecovery(): void {
  if (typeof window === "undefined" || installed) return;
  installed = true;

  // Recover automatically if Vite reports a preload/chunk error after a new deployment
  window.addEventListener("vite:preloadError", (event: Event) => {
    try {
      event.preventDefault();
    } catch {}
    reloadWithLatestVersion().catch(() => {});
  });

  window.addEventListener("error", (event: ErrorEvent) => {
    const msg = event?.message || event?.error?.message || "";
    if (isStaleChunkErrorMessage(msg)) {
      reloadWithLatestVersion().catch(() => {});
    }
  });

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    const reason = event?.reason;
    const msg =
      (reason && typeof reason === "object" ? reason.message : String(reason || "")) || "";
    if (isStaleChunkErrorMessage(msg)) {
      reloadWithLatestVersion().catch(() => {});
    }
  });

  if (!import.meta.env.DEV) {
    // Immediate check shortly after startup, on tab refocus, and periodically
    window.setTimeout(() => {
      checkForLatestBuildVersion().catch(() => {});
    }, 1500);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        checkForLatestBuildVersion().catch(() => {});
      }
    });

    window.addEventListener("focus", () => {
      checkForLatestBuildVersion().catch(() => {});
    });

    window.setInterval(() => {
      if (document.visibilityState === "visible") {
        checkForLatestBuildVersion().catch(() => {});
      }
    }, 60_000);
  }
}
