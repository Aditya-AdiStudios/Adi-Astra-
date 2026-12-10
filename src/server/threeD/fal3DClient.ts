import type {
  ThreeDAssetFormats,
  ThreeDEnhanceOptions,
  ThreeDFileFormat,
  ThreeDGenerationMode,
  ThreeDMultiViewImages,
  ThreeDQualityLevel,
} from "./types.js";
import { assertSafeExternalAssetUrl, inferFormatFromUrlOrContentType } from "./meshValidation.js";

const DEFAULT_FAL_QUEUE_BASE = "https://queue.fal.run";

function getFalQueueBase(): string {
  const override = (process.env.ADI_FAL_QUEUE_BASE || "").trim();
  if (override && process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS === "true") {
    return assertSafeExternalAssetUrl(override).origin;
  }
  return DEFAULT_FAL_QUEUE_BASE;
}

export interface FalEndpointCandidate {
  endpoint: string;
  payload: Record<string, unknown>;
}

export interface FalSubmitResult {
  endpoint: string;
  requestId: string;
  statusUrl: string;
  responseUrl: string;
  cancelUrl?: string;
  queuePosition?: number | null;
}

export interface FalStatusResult {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED" | "FAILED";
  queuePosition?: number | null;
  logs?: string[];
  error?: string;
}

export interface FalOutputAsset {
  primaryUrl: string;
  primaryFormat: ThreeDFileFormat;
  thumbnailUrl?: string;
  availableFormats: ThreeDAssetFormats;
}

function sanitizeEnvSecret(raw?: string): string {
  let val = String(raw || "").trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  val = val.replace(/^(?:Key|Bearer)\s+/i, "").trim();
  if (
    !val ||
    val.length < 12 ||
    /^(?:MY_|YOUR_|PLACEHOLDER|REPLACE|EXAMPLE|TEST_KEY|NONE|NULL|UNDEFINED)/i.test(val)
  ) {
    return "";
  }
  return val;
}

export function getFalApiKey(): string {
  return (
    sanitizeEnvSecret(process.env.FAL_KEY) ||
    sanitizeEnvSecret(process.env.FAL_API_KEY) ||
    sanitizeEnvSecret(process.env.VITE_FAL_KEY)
  );
}

export function isFalConfigured(): boolean {
  return Boolean(getFalApiKey());
}

/**
 * Maps Adi AI quality levels strictly to real, documented fal.ai model parameters.
 * Never fabricates unsupported polygon counts or resolutions.
 */
function buildMeshyPolycount(quality: ThreeDQualityLevel, highDetail = false): number {
  if (highDetail || quality === "ultra") return 120000;
  if (quality === "high") return 60000;
  return 30000;
}

export function buildFalTextTo3DCandidates(
  prompt: string,
  quality: ThreeDQualityLevel,
  highDetail = false
): FalEndpointCandidate[] {
  const cleanPrompt = prompt.trim().slice(0, 750);
  const targetPolycount = buildMeshyPolycount(quality, highDetail);
  const preferHighDetail = highDetail || quality === "ultra";

  if (preferHighDetail) {
    return [
      {
        endpoint: "fal-ai/meshy/v6/text-to-3d",
        payload: {
          prompt: cleanPrompt,
          topology: "quad",
          target_polycount: targetPolycount,
          enable_pbr: true,
        },
      },
      {
        endpoint: "fal-ai/hunyuan-3d/v3.1/pro/text-to-3d",
        payload: {
          prompt: cleanPrompt,
        },
      },
      {
        endpoint: "fal-ai/hunyuan3d-v3/text-to-3d",
        payload: {
          prompt: cleanPrompt,
        },
      },
    ];
  }

  return [
    {
      endpoint: "fal-ai/meshy/v6/text-to-3d",
      payload: {
        prompt: cleanPrompt,
        topology: "triangle",
        target_polycount: targetPolycount,
        enable_pbr: quality !== "standard",
      },
    },
    {
      endpoint: "fal-ai/hunyuan-3d/v3.1/pro/text-to-3d",
      payload: {
        prompt: cleanPrompt,
      },
    },
    {
      endpoint: "fal-ai/hunyuan3d-v3/text-to-3d",
      payload: {
        prompt: cleanPrompt,
      },
    },
  ];
}

export function buildFalImageTo3DCandidates(
  imageUrlOrDataUri: string,
  quality: ThreeDQualityLevel,
  highDetail = false
): FalEndpointCandidate[] {
  const targetPolycount = buildMeshyPolycount(quality, highDetail);
  const preferHighDetail = highDetail || quality === "ultra";
  const trellisRes = preferHighDetail ? "1536" : quality === "high" ? "1024" : "512";

  if (preferHighDetail) {
    return [
      {
        endpoint: "fal-ai/hunyuan-3d/v3.1/pro/image-to-3d",
        payload: {
          input_image_url: imageUrlOrDataUri,
          enable_pbr: true,
        },
      },
      {
        endpoint: "fal-ai/meshy/v6/image-to-3d",
        payload: {
          image_url: imageUrlOrDataUri,
          topology: "quad",
          target_polycount: targetPolycount,
          should_remesh: true,
          should_texture: true,
          enable_pbr: true,
        },
      },
      {
        endpoint: "fal-ai/trellis-2",
        payload: {
          image_url: imageUrlOrDataUri,
          resolution: trellisRes,
        },
      },
    ];
  }

  return [
    {
      endpoint: "fal-ai/meshy/v6/image-to-3d",
      payload: {
        image_url: imageUrlOrDataUri,
        topology: "triangle",
        target_polycount: targetPolycount,
        should_remesh: true,
        should_texture: true,
        enable_pbr: quality !== "standard",
      },
    },
    {
      endpoint: "fal-ai/hunyuan-3d/v3.1/pro/image-to-3d",
      payload: {
        input_image_url: imageUrlOrDataUri,
        enable_pbr: quality !== "standard",
      },
    },
    {
      endpoint: "fal-ai/trellis-2",
      payload: {
        image_url: imageUrlOrDataUri,
        resolution: trellisRes,
      },
    },
  ];
}

export function buildFalMultiViewCandidates(
  views: ThreeDMultiViewImages,
  quality: ThreeDQualityLevel
): FalEndpointCandidate[] {
  const front = views.front || views.back || views.left || views.right || "";
  const imageList = [views.front, views.back, views.left, views.right].filter(
    (v): v is string => Boolean(v && v.trim())
  );

  const candidates: FalEndpointCandidate[] = [
    {
      endpoint: "fal-ai/hunyuan-3d/v3.1/pro/image-to-3d",
      payload: {
        input_image_url: front,
        ...(views.back ? { back_image_url: views.back } : {}),
        ...(views.left ? { left_image_url: views.left } : {}),
        ...(views.right ? { right_image_url: views.right } : {}),
        enable_pbr: quality !== "standard",
      },
    },
  ];

  if (views.front && views.back && views.left && views.right) {
    candidates.push({
      endpoint: "hitem3d/hi3d/v3.0/multi-view-to-3d",
      payload: {
        front_image_url: views.front,
        back_image_url: views.back,
        left_image_url: views.left,
        right_image_url: views.right,
      },
    });
  }

  if (imageList.length >= 2) {
    candidates.push(
      {
        endpoint: "meshy/v7.1/multi-image-to-3d",
        payload: {
          image_urls: imageList,
        },
      },
      {
        endpoint: "tripo3d/h3.1/multiview-to-3d",
        payload: {
          image_urls: imageList,
        },
      }
    );
  }

  return candidates;
}

export function buildFalEnhance3DCandidates(
  sourceMeshUrl: string,
  quality: ThreeDQualityLevel,
  enhanceOptions?: ThreeDEnhanceOptions
): FalEndpointCandidate[] {
  const defaultFaceLimit = quality === "ultra" ? 100000 : quality === "high" ? 60000 : 30000;
  const faceLimit =
    typeof enhanceOptions?.faceLimit === "number" && enhanceOptions.faceLimit >= 5000
      ? Math.min(200000, Math.round(enhanceOptions.faceLimit))
      : defaultFaceLimit;

  return [
    {
      endpoint: "tripo3d/remesh",
      payload: {
        mesh_url: sourceMeshUrl,
        quad: enhanceOptions?.quad ?? (quality === "ultra"),
        face_limit: faceLimit,
        bake: enhanceOptions?.bake !== false,
      },
    },
  ];
}

async function parseFalError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(text);
    const detail =
      parsed?.detail?.[0]?.msg ||
      parsed?.detail ||
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.error;
    if (typeof detail === "string" && detail.trim()) {
      return detail.trim();
    }
    if (Array.isArray(detail)) {
      return JSON.stringify(detail);
    }
  } catch {}
  return text.slice(0, 300) || `fal.ai HTTP ${response.status}`;
}

/**
 * Submits a real 3D generation or enhancement request to the official fal.ai Queue REST API.
 * Retries fallback candidate endpoints only for endpoint/404/422 compatibility issues;
 * immediately raises auth (401/403) or billing/quota (402/429) errors with truthful upstream details.
 */
export async function submitFal3DJob(options: {
  mode: ThreeDGenerationMode;
  prompt?: string;
  imageUrlOrDataUri?: string;
  multiViewImages?: ThreeDMultiViewImages;
  sourceMeshUrl?: string;
  enhanceOptions?: ThreeDEnhanceOptions;
  quality: ThreeDQualityLevel;
}): Promise<FalSubmitResult> {
  const apiKey = getFalApiKey();
  if (!apiKey) {
    const err: any = new Error(
      "fal.ai API key (FAL_KEY) is not configured or contains a placeholder value. Add a valid FAL_KEY in your environment secrets to generate AI 3D models."
    );
    err.statusCode = 503;
    throw err;
  }

  let candidates: FalEndpointCandidate[];
  if (options.mode === "enhance-3d") {
    if (!options.sourceMeshUrl) {
      const err: any = new Error("3D asset enhancement requires a valid source 3D mesh URL.");
      err.statusCode = 400;
      throw err;
    }
    candidates = buildFalEnhance3DCandidates(options.sourceMeshUrl, options.quality, options.enhanceOptions);
  } else if (options.mode === "multi-view-to-3d" && options.multiViewImages) {
    candidates = buildFalMultiViewCandidates(options.multiViewImages, options.quality);
  } else if (options.imageUrlOrDataUri) {
    candidates = buildFalImageTo3DCandidates(
      options.imageUrlOrDataUri,
      options.quality,
      options.mode === "high-detail-3d"
    );
  } else {
    candidates = buildFalTextTo3DCandidates(
      options.prompt || "",
      options.quality,
      options.mode === "high-detail-3d"
    );
  }

  let lastError = "Failed to queue 3D generation on fal.ai";
  let lastStatus = 502;

  for (const candidate of candidates) {
    try {
      const response = await fetch(`${getFalQueueBase()}/${candidate.endpoint}`, {
        method: "POST",
        headers: {
          Authorization: `Key ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(candidate.payload),
        signal: AbortSignal.timeout(25000),
      });

      if (!response.ok) {
        const msg = await parseFalError(response);
        lastStatus = response.status;
        lastError = `${candidate.endpoint}: ${msg}`;
        if (response.status === 401 || response.status === 402 || response.status === 403 || response.status === 429) {
          const isBalanceIssue =
            response.status === 402 || /exhausted|balance|credit|billing|top up|insufficient/i.test(msg);
          const friendlyMsg = isBalanceIssue
            ? `fal.ai account balance/quota error (${response.status}): ${msg}. Top up your fal.ai credits or switch to Tripo V3.1 if configured.`
            : response.status === 401 || response.status === 403
            ? `fal.ai authorization error (${response.status}): ${msg || "Invalid or unauthorized FAL_KEY"}. Verify FAL_KEY in your environment secrets.`
            : `fal.ai rate limit reached (${response.status}): ${msg}`;
          const authErr: any = new Error(friendlyMsg);
          authErr.statusCode = response.status;
          throw authErr;
        }
        continue;
      }

      const data: any = await response.json();
      if (!data?.request_id || !data?.status_url || !data?.response_url) {
        lastStatus = 502;
        lastError = `${candidate.endpoint} did not return queue tracking URLs.`;
        continue;
      }

      return {
        endpoint: candidate.endpoint,
        requestId: String(data.request_id),
        statusUrl: String(data.status_url),
        responseUrl: String(data.response_url),
        cancelUrl: data.cancel_url ? String(data.cancel_url) : undefined,
        queuePosition: typeof data.queue_position === "number" ? data.queue_position : null,
      };
    } catch (err: any) {
      if (err?.statusCode === 401 || err?.statusCode === 402 || err?.statusCode === 403 || err?.statusCode === 429) {
        throw err;
      }
      lastStatus = err?.name === "TimeoutError" ? 504 : err?.statusCode || 502;
      lastError = err?.message || lastError;
    }
  }

  const finalErr: any = new Error(lastError);
  finalErr.statusCode = lastStatus;
  throw finalErr;
}

export async function pollFal3DStatus(statusUrl: string): Promise<FalStatusResult> {
  const apiKey = getFalApiKey();
  if (!apiKey) {
    throw new Error("FAL_KEY is not configured.");
  }

  assertSafeExternalAssetUrl(statusUrl);
  const urlWithLogs = statusUrl.includes("?") ? `${statusUrl}&logs=1` : `${statusUrl}?logs=1`;
  const response = await fetch(urlWithLogs, {
    method: "GET",
    headers: {
      Authorization: `Key ${apiKey}`,
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const msg = await parseFalError(response);
    return {
      status: "FAILED",
      error: `fal.ai status check failed (${response.status}): ${msg}`,
    };
  }

  const data: any = await response.json();
  const rawStatus = String(data?.status || "").toUpperCase();
  const logs = Array.isArray(data?.logs)
    ? data.logs
        .map((l: any) => (typeof l === "string" ? l : l?.message))
        .filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(-5)
    : undefined;

  if (rawStatus === "COMPLETED") {
    return { status: "COMPLETED", logs };
  }
  if (rawStatus === "FAILED" || rawStatus === "CANCELLED" || rawStatus === "ERROR") {
    return {
      status: "FAILED",
      logs,
      error: String(data?.error || data?.detail || "3D model generation failed on fal.ai worker."),
    };
  }
  if (rawStatus === "IN_PROGRESS") {
    return { status: "IN_PROGRESS", logs };
  }
  return {
    status: "IN_QUEUE",
    queuePosition: typeof data?.queue_position === "number" ? data.queue_position : null,
    logs,
  };
}

export async function fetchFal3DOutput(responseUrl: string): Promise<FalOutputAsset> {
  const apiKey = getFalApiKey();
  if (!apiKey) {
    throw new Error("FAL_KEY is not configured.");
  }

  assertSafeExternalAssetUrl(responseUrl);
  const response = await fetch(responseUrl, {
    method: "GET",
    headers: {
      Authorization: `Key ${apiKey}`,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    const msg = await parseFalError(response);
    throw new Error(`fal.ai result retrieval failed (${response.status}): ${msg}`);
  }

  const data: any = await response.json();

  const modelUrls = data?.model_urls || {};
  const extractUrl = (val: any): string | undefined => {
    if (typeof val === "string" && val.trim().startsWith("http")) return val.trim();
    if (val && typeof val.url === "string" && val.url.trim().startsWith("http")) return val.url.trim();
    return undefined;
  };

  const glbUrl =
    extractUrl(data?.model_glb) ||
    extractUrl(modelUrls?.glb) ||
    extractUrl(data?.model_mesh) ||
    extractUrl(data?.pbr_model) ||
    extractUrl(data?.mesh);

  const gltfUrl = extractUrl(modelUrls?.gltf);
  const objUrl = extractUrl(modelUrls?.obj);
  const stlUrl = extractUrl(modelUrls?.stl);
  const fbxUrl = extractUrl(modelUrls?.fbx);
  const plyUrl = extractUrl(modelUrls?.ply);

  const availableFormats: ThreeDAssetFormats = {};
  if (glbUrl) availableFormats.glb = glbUrl;
  if (gltfUrl) availableFormats.gltf = gltfUrl;
  if (objUrl) availableFormats.obj = objUrl;
  if (stlUrl) availableFormats.stl = stlUrl;
  if (fbxUrl) availableFormats.fbx = fbxUrl;
  if (plyUrl) availableFormats.ply = plyUrl;

  const primaryUrl = glbUrl || gltfUrl || objUrl || stlUrl || fbxUrl || plyUrl;
  if (!primaryUrl) {
    throw new Error("fal.ai completed the job but returned no downloadable 3D mesh URL.");
  }

  const primaryFormat: ThreeDFileFormat = glbUrl
    ? "glb"
    : inferFormatFromUrlOrContentType(primaryUrl, undefined, "glb");

  const thumbnailUrl = extractUrl(data?.thumbnail) || extractUrl(data?.thumbnail_url) || extractUrl(data?.preview);

  return {
    primaryUrl,
    primaryFormat,
    thumbnailUrl,
    availableFormats,
  };
}
