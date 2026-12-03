import { ImageGenerationRequest, ImageEditRequest, MediaResult } from "./types";
import { calculateDimensionsForRatio } from "../aspectRatioResolver";
import { apiFetch } from "../../config/api";

export class Flux2Provider {
  id = "flux-2";
  displayName = "✦ Adi AI FLUX.2";
  defaultModel = "@cf/black-forest-labs/flux-2-klein-4b";

  async isAvailable(): Promise<boolean> {
    try {
      const res = await apiFetch("/api/creative/providers/status");
      if (!res.ok) return false;
      const data = await res.json();
      return data?.flux2?.available === true;
    } catch {
      return false;
    }
  }

  async generateImage(req: ImageGenerationRequest): Promise<MediaResult> {
    const ratio = req.aspectRatio || "1:1";
    const { width, height } = calculateDimensionsForRatio(ratio, 1024 * 1024);

    const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await apiFetch("/api/creative/flux2/generate", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: req.prompt,
        aspectRatio: ratio,
        width: req.width || width,
        height: req.height || height,
        seed: req.seed,
        steps: req.steps
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(errData.error || `FLUX.2 image generation failed with HTTP ${res.status}`);
    }

    const data = await res.json();
    if (!data.success || !data.imageUrl) {
      throw new Error(data.error || "FLUX.2 returned an invalid response");
    }

    return {
      url: data.imageUrl,
      isBase64: data.isBase64 ?? data.imageUrl.startsWith("data:"),
      mediaType: "image",
      providerId: "flux-2",
      providerDisplayName: "FLUX.2",
      modelUsed: data.modelUsed || this.defaultModel,
      aspectRatio: ratio,
      width: data.width || width,
      height: data.height || height,
      mimeType: data.mimeType || "image/jpeg"
    };
  }

  async editImage(req: ImageEditRequest): Promise<MediaResult> {
    const ratio = req.aspectRatio || "1:1";
    const { width, height } = calculateDimensionsForRatio(ratio, 1024 * 1024);

    const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await apiFetch("/api/creative/flux2/generate", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: req.prompt,
        isEditing: true,
        sourceImageUrl: req.sourceImageUrl,
        sourceImageBase64: req.sourceImageBase64,
        sourceImageMime: req.sourceImageMime,
        aspectRatio: ratio,
        width: req.width || width,
        height: req.height || height
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(errData.error || `FLUX.2 image editing failed with HTTP ${res.status}`);
    }

    const data = await res.json();
    if (!data.success || !data.imageUrl) {
      throw new Error(data.error || "FLUX.2 image editing returned an invalid response");
    }

    return {
      url: data.imageUrl,
      isBase64: data.isBase64 ?? data.imageUrl.startsWith("data:"),
      mediaType: "image",
      providerId: "flux-2",
      providerDisplayName: "FLUX.2",
      modelUsed: data.modelUsed || this.defaultModel,
      aspectRatio: ratio,
      width: data.width || width,
      height: data.height || height,
      mimeType: data.mimeType || "image/jpeg"
    };
  }
}
