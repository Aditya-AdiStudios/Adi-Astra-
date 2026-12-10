import type { ThreeDGenerationMode, ThreeDQualityLevel } from "./types.ts";

const TRIPO_API_BASE = "https://openapi.tripo3d.ai/v3";
export const TRIPO_DEFAULT_MODEL_VERSION = "v3.1-20260211";

export function getTripoApiKey(): string {
  let val = String(process.env.TRIPO_API_KEY || "").trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  if (
    !val ||
    val.length < 12 ||
    /^(?:MY_|YOUR_|PLACEHOLDER|REPLACE|EXAMPLE|TEST_KEY|NONE|NULL|UNDEFINED)/i.test(val)
  ) {
    return "";
  }
  return val;
}

export function isTripoConfigured(): boolean {
  return Boolean(getTripoApiKey());
}

export interface TripoSubmitOptions {
  mode: ThreeDGenerationMode;
  prompt?: string;
  imageBase64?: string;
  imageExtension?: string;
  multiViewImages?: Partial<
    Record<"front" | "back" | "left" | "right", { base64: string; extension: string }>
  >;
  quality?: ThreeDQualityLevel;
  originalTaskId?: string;
}

export interface TripoSubmitResult {
  taskId: string;
  modelVersion: string;
  endpoint: string;
}

export interface TripoTaskStatusResult {
  taskId: string;
  status: "queued" | "running" | "success" | "failed";
  progress: number;
  primaryModelUrl?: string;
  renderedImageUrl?: string;
  error?: string;
}

export async function submitTripoTask(options: TripoSubmitOptions): Promise<TripoSubmitResult> {
  const apiKey = getTripoApiKey();
  if (!apiKey) {
    const err: any = new Error("Tripo V3.1 requires TRIPO_API_KEY to be configured on the server.");
    err.statusCode = 503;
    throw err;
  }

  const quality = options.quality || "high";
  const textureQuality = quality === "ultra" ? "HD" : "standard";
  const faceLimit = quality === "ultra" ? 120000 : quality === "high" ? 60000 : 30000;

  let endpoint = `${TRIPO_API_BASE}/generation/text-to-model`;
  let body: Record<string, unknown>;

  if (options.mode === "enhance-3d" && options.originalTaskId) {
    endpoint = `${TRIPO_API_BASE}/generation/texture-model`;
    body = {
      original_model_task_id: options.originalTaskId,
      texture: true,
      pbr: true,
      texture_quality: textureQuality,
    };
  } else if (options.multiViewImages && Object.keys(options.multiViewImages).length >= 2) {
    endpoint = `${TRIPO_API_BASE}/generation/multiview-to-model`;
    const files: Array<Record<string, string>> = [];
    for (const viewKey of ["front", "left", "back", "right"] as const) {
      const entry = options.multiViewImages[viewKey];
      if (entry) {
        files.push({ type: entry.extension || "png", data: entry.base64 });
      }
    }
    body = {
      files,
      model: TRIPO_DEFAULT_MODEL_VERSION,
      pbr: true,
      texture: true,
      texture_quality: textureQuality,
      face_limit: faceLimit,
      output_format: "glb",
    };
  } else if (options.imageBase64) {
    endpoint = `${TRIPO_API_BASE}/generation/image-to-model`;
    body = {
      file: {
        type: options.imageExtension || "png",
        data: options.imageBase64,
      },
      model: TRIPO_DEFAULT_MODEL_VERSION,
      pbr: true,
      texture: true,
      texture_quality: textureQuality,
      face_limit: faceLimit,
      output_format: "glb",
    };
  } else {
    const basePrompt = String(options.prompt || "").trim();
    const enhanced = basePrompt
      ? basePrompt.slice(0, 950)
      : "Detailed realistic 3D mechanical object with PBR textures";
    body = {
      prompt: enhanced,
      model: TRIPO_DEFAULT_MODEL_VERSION,
      pbr: true,
      texture: true,
      texture_quality: textureQuality,
      face_limit: faceLimit,
      output_format: "glb",
    };
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const err: any = new Error(`Tripo V3.1 error (${response.status}): ${errText.slice(0, 260)}`);
    err.statusCode = response.status;
    throw err;
  }

  const data: any = await response.json();
  const taskId = data?.data?.task_id || data?.task_id;
  if (!taskId) {
    throw new Error("Tripo V3.1 did not return a valid task_id.");
  }

  return {
    taskId: String(taskId),
    modelVersion: TRIPO_DEFAULT_MODEL_VERSION,
    endpoint,
  };
}

export async function pollTripoTask(taskId: string): Promise<TripoTaskStatusResult> {
  const apiKey = getTripoApiKey();
  if (!apiKey) {
    throw new Error("Missing TRIPO_API_KEY on server.");
  }

  const response = await fetch(`${TRIPO_API_BASE}/tasks/${encodeURIComponent(taskId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const err: any = new Error(`Tripo V3.1 status error (${response.status}): ${errText.slice(0, 200)}`);
    err.statusCode = response.status;
    throw err;
  }

  const tripoData: any = await response.json();
  const rawStatus = String(tripoData?.data?.status || "").toLowerCase();
  const rawProgress = Number(tripoData?.data?.progress) || 0;
  const output = tripoData?.data?.output || {};

  if (rawStatus === "failed" || rawStatus === "cancelled" || rawStatus === "unknown") {
    return {
      taskId,
      status: "failed",
      progress: rawProgress,
      error: tripoData?.data?.error || "Tripo V3.1 task failed.",
    };
  }

  if (rawStatus === "success") {
    const primaryModelUrl = output.pbr_model || output.model || output.base_model;
    return {
      taskId,
      status: primaryModelUrl ? "success" : "failed",
      progress: 100,
      primaryModelUrl,
      renderedImageUrl: output.rendered_image,
      error: primaryModelUrl ? undefined : "Tripo V3.1 succeeded but returned no model URL.",
    };
  }

  return {
    taskId,
    status: rawStatus === "queued" ? "queued" : "running",
    progress: rawProgress,
  };
}
