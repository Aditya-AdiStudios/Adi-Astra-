// Singleton cached loaders so idle prefetch, hover/pointerdown prefetch, and React.lazy
// all share the exact same in-flight promise (zero duplicate network requests), with
// bounded retry protection against transient dynamic import fetch failures.

let imageStudioPromise: Promise<typeof import("../components/ImageStudioModal")> | null = null;
let threeDStudioPromise: Promise<typeof import("../components/ThreeDStudioModal")> | null = null;
let idleScheduled = false;

export function isDynamicImportError(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message || err || "");
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk [\d]+ failed/i.test(
    msg
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function importWithRetry<T>(
  importer: () => Promise<T>,
  retries = 2,
  baseDelayMs = 400
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await importer();
    } catch (err) {
      lastErr = err;
      if (attempt < retries && isDynamicImportError(err)) {
        await wait(baseDelayMs * (attempt + 1) + 100);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// SettingsModal, ProfileMenu, and CodexMode are statically imported in App.tsx so they open
// in 0ms with zero spinner or chunk-fetch latency. These helpers remain exported as instant
// resolved promises to keep existing hover/pointerdown prefetch hooks clean.
export function loadSettingsModal(): Promise<void> {
  return Promise.resolve();
}

export function loadProfileMenu(): Promise<void> {
  return Promise.resolve();
}

export function loadCodexMode(): Promise<void> {
  return Promise.resolve();
}

export function loadImageStudioModal() {
  if (!imageStudioPromise) {
    imageStudioPromise = importWithRetry(() => import("../components/ImageStudioModal")).catch((err) => {
      imageStudioPromise = null;
      throw err;
    });
  }
  return imageStudioPromise;
}

export function loadThreeDStudioModal() {
  if (!threeDStudioPromise) {
    threeDStudioPromise = importWithRetry(() => import("../components/ThreeDStudioModal")).catch((err) => {
      threeDStudioPromise = null;
      throw err;
    });
  }
  return threeDStudioPromise;
}

/**
 * Quietly warms the remaining lazy studio shells (Image Studio & 3D Studio shell without Three.js)
 * in parallel during browser idle time right after initial paint.
 */
export function preloadCorePanelsWhenIdle(): () => void {
  if (typeof window === "undefined" || idleScheduled) return () => {};
  idleScheduled = true;

  let cancelled = false;
  const timers: number[] = [];

  // Respect Save-Data and very slow connections to keep mobile startup responsive.
  const conn = (navigator as unknown as {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") {
    return () => {};
  }

  const warm = () => {
    if (cancelled) return;
    void loadImageStudioModal().catch(() => {});
    void loadThreeDStudioModal().catch(() => {});
  };

  const isMobile = typeof window.innerWidth === "number" && window.innerWidth < 768;
  const delayMs = isMobile ? 1800 : 900;
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  const startTimer = window.setTimeout(() => {
    if (cancelled) return;
    if (typeof ric === "function") {
      ric(warm, { timeout: isMobile ? 2500 : 1200 });
    } else {
      warm();
    }
  }, delayMs);
  timers.push(startTimer);

  return () => {
    cancelled = true;
    timers.forEach((id) => window.clearTimeout(id));
  };
}
