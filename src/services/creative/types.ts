export type CreativeProviderId = "auto" | "flux-2" | "flux-3-video" | "flux-3-audio" | "gemini-image" | "pollinations";

export type CreativeType = "image" | "image-edit" | "video" | "audio";

export interface AspectRatioOptions {
  ratio: string; // "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", etc.
  width?: number;
  height?: number;
}

export interface ImageGenerationRequest {
  prompt: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  providerPreference?: string;
  seed?: number;
  steps?: number;
}

export interface ImageEditRequest {
  prompt: string;
  sourceImageUrl: string;
  sourceImageBase64?: string;
  sourceImageMime?: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  providerPreference?: string;
}

export interface VideoGenerationRequest {
  prompt: string;
  sourceImageUrl?: string;
  sourceImageBase64?: string;
  durationSeconds?: number;
  aspectRatio?: string;
  withAudio?: boolean;
}

export interface AudioGenerationRequest {
  prompt: string;
  durationSeconds?: number;
  genre?: string;
  instrumentalOnly?: boolean;
}

export interface MediaResult {
  url: string;
  isBase64: boolean;
  mediaType: "image" | "video" | "audio";
  providerId: string;
  providerDisplayName: string;
  modelUsed: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  persistentUrl?: string;
  mimeType?: string;
}

export interface ProviderQuotaInfo {
  providerId: string;
  providerName: string;
  used: number;
  limit: number;
  unit: string;
  status: "ok" | "warning" | "exhausted";
  resetTime?: string;
}

export interface ProviderHealthStatus {
  available: boolean;
  status: "online" | "offline" | "not_configured" | "rate_limited";
  message: string;
  model: string;
}
