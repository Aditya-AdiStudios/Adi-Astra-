import { VideoGenerationRequest, MediaResult } from "./types";
import { apiFetch } from "../../config/api";

export class Flux3VideoProvider {
  id = "flux-3-video";
  displayName = "✦ Adi AI FLUX 3 Video";

  async isAvailable(): Promise<boolean> {
    try {
      const res = await apiFetch("/api/creative/providers/status");
      if (!res.ok) return false;
      const data = await res.json();
      return data?.flux3Video?.available === true;
    } catch {
      return false;
    }
  }

  async generateVideo(req: VideoGenerationRequest): Promise<MediaResult> {
    const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await apiFetch("/api/creative/flux3/video", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: req.prompt,
        sourceImageUrl: req.sourceImageUrl,
        sourceImageBase64: req.sourceImageBase64,
        durationSeconds: req.durationSeconds || 5,
        aspectRatio: req.aspectRatio || "16:9",
        withAudio: req.withAudio
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(errData.error || "Video generation is currently unavailable.");
    }

    const data = await res.json();
    if (!data.success || !data.videoUrl) {
      throw new Error(data.error || "Video generation is currently unavailable.");
    }

    return {
      url: data.videoUrl,
      isBase64: data.isBase64 ?? data.videoUrl.startsWith("data:"),
      mediaType: "video",
      providerId: "flux-3-video",
      providerDisplayName: "FLUX 3 Video",
      modelUsed: data.modelUsed || "FLUX 3 Video",
      aspectRatio: req.aspectRatio || "16:9",
      durationSeconds: req.durationSeconds || 5,
      mimeType: data.mimeType || "video/mp4"
    };
  }
}
