import {
  ImageGenerationRequest,
  ImageEditRequest,
  VideoGenerationRequest,
  AudioGenerationRequest,
  MediaResult,
  CreativeProviderId
} from "./types";
import { Flux2Provider } from "./Flux2Provider";
import { Flux3VideoProvider } from "./Flux3VideoProvider";
import { Flux3AudioProvider } from "./Flux3AudioProvider";
import { GeminiImageProvider } from "./GeminiImageProvider";

export class CreativeRouter {
  private flux2 = new Flux2Provider();
  private flux3Video = new Flux3VideoProvider();
  private flux3Audio = new Flux3AudioProvider();
  private geminiImage = new GeminiImageProvider();

  constructor(aiClient?: any) {
    if (aiClient) {
      this.geminiImage.setAIClient(aiClient);
    }
  }

  setAIClient(aiClient: any) {
    this.geminiImage.setAIClient(aiClient);
  }

  /**
   * Route Image Generation:
   * Auto mode -> FLUX.2 -> Fallback to Gemini Image
   */
  async routeImageGeneration(
    req: ImageGenerationRequest,
    providerPref: CreativeProviderId = "auto"
  ): Promise<MediaResult> {
    if (providerPref === "gemini-image") {
      return await this.geminiImage.generateImage(req);
    }

    if (providerPref === "flux-2") {
      return await this.flux2.generateImage(req);
    }

    // Auto routing: Try FLUX.2 first, fallback to Gemini
    try {
      const isFlux2Available = await this.flux2.isAvailable();
      if (isFlux2Available) {
        return await this.flux2.generateImage(req);
      }
    } catch (err: any) {
      console.warn("[CreativeRouter] FLUX.2 failed, falling back to Gemini:", err.message);
    }

    // Fallback to Gemini Image
    return await this.geminiImage.generateImage(req);
  }

  /**
   * Route Image Editing:
   * Auto mode -> FLUX.2 -> Fallback to Gemini Image
   */
  async routeImageEditing(
    req: ImageEditRequest,
    providerPref: CreativeProviderId = "auto"
  ): Promise<MediaResult> {
    if (providerPref === "gemini-image") {
      return await this.geminiImage.editImage(req);
    }

    if (providerPref === "flux-2") {
      return await this.flux2.editImage(req);
    }

    // Auto routing: Try FLUX.2 first, fallback to Gemini
    try {
      const isFlux2Available = await this.flux2.isAvailable();
      if (isFlux2Available) {
        return await this.flux2.editImage(req);
      }
    } catch (err: any) {
      console.warn("[CreativeRouter] FLUX.2 editing failed, falling back to Gemini:", err.message);
    }

    // Fallback to Gemini Image
    return await this.geminiImage.editImage(req);
  }

  /**
   * Route Video Generation:
   * Auto / FLUX 3 -> FLUX 3 Video. If unavailable, return a clear, scannable error (never substitute image).
   */
  async routeVideoGeneration(req: VideoGenerationRequest): Promise<MediaResult> {
    const isAvailable = await this.flux3Video.isAvailable();
    if (!isAvailable) {
      throw new Error("Video generation is currently unavailable.");
    }
    return await this.flux3Video.generateVideo(req);
  }

  /**
   * Route Audio / Music Generation:
   * Auto / FLUX 3 -> FLUX 3 Audio. If unavailable, return a clear error (never substitute text or image).
   */
  async routeAudioGeneration(req: AudioGenerationRequest): Promise<MediaResult> {
    const isAvailable = await this.flux3Audio.isAvailable();
    if (!isAvailable) {
      throw new Error("Audio generation is currently unavailable.");
    }
    return await this.flux3Audio.generateAudio(req);
  }
}

export const creativeRouter = new CreativeRouter();
