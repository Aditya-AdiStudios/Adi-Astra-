import { AudioGenerationRequest, MediaResult } from "./types";
import { apiFetch } from "../../config/api";

export class Flux3AudioProvider {
  id = "flux-3-audio";
  displayName = "✦ Adi AI FLUX 3 Audio";

  async isAvailable(): Promise<boolean> {
    try {
      const res = await apiFetch("/api/creative/providers/status");
      if (!res.ok) return false;
      const data = await res.json();
      return data?.flux3Audio?.available === true;
    } catch {
      return false;
    }
  }

  async generateAudio(req: AudioGenerationRequest): Promise<MediaResult> {
    const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await apiFetch("/api/creative/flux3/audio", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: req.prompt,
        durationSeconds: req.durationSeconds || 30,
        genre: req.genre,
        instrumentalOnly: req.instrumentalOnly
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(errData.error || "Audio generation is currently unavailable.");
    }

    const data = await res.json();
    if (!data.success || !data.audioUrl) {
      throw new Error(data.error || "Audio generation is currently unavailable.");
    }

    return {
      url: data.audioUrl,
      isBase64: data.isBase64 ?? data.audioUrl.startsWith("data:"),
      mediaType: "audio",
      providerId: "flux-3-audio",
      providerDisplayName: "FLUX 3 Audio",
      modelUsed: data.modelUsed || "FLUX 3 Audio",
      durationSeconds: req.durationSeconds || 30,
      mimeType: data.mimeType || "audio/mp3"
    };
  }
}
