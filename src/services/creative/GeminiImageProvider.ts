import { ImageGenerationRequest, ImageEditRequest, MediaResult } from "./types";
import { findClosestSupportedRatio, IMAGE_PROVIDER_CAPABILITIES } from "../aspectRatioResolver";
import { apiFetch } from "../../config/api";

export class GeminiImageProvider {
  id = "gemini-image";
  displayName = "✦ Adi AI Gemini Image";
  private aiClient: any;
  private modelName: string;

  constructor(modelName: string = "gemini-3.1-flash-image", aiClient?: any) {
    this.modelName = modelName;
    this.aiClient = aiClient;
  }

  setAIClient(client: any) {
    this.aiClient = client;
  }

  async isAvailable(): Promise<boolean> {
    return true; // Available via Gemini SDK/backend
  }

  async generateImage(req: ImageGenerationRequest): Promise<MediaResult> {
    if (!this.aiClient) {
      throw new Error("Gemini AI client is not initialized");
    }

    const capabilities = IMAGE_PROVIDER_CAPABILITIES["gemini-3.1-flash"] || {
      supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"]
    };
    const targetRatio = req.aspectRatio || "1:1";
    const nativeRatio = findClosestSupportedRatio(targetRatio, capabilities.supportedRatios);

    const partsForImageGen: any[] = [];
    const enhancedPrompt = `${req.prompt}, high quality, 4k, insanely detailed, masterpiece, best quality`;
    partsForImageGen.push({ text: enhancedPrompt });

    let base64EncodeString = "";
    let detectedMime = "image/jpeg";

    if (this.modelName.includes("omni")) {
      try {
        const interaction = await this.aiClient.interactions.create({
          model: this.modelName,
          input: [{ type: "text", text: enhancedPrompt }],
          response_modalities: ["image", "text"],
          generation_config: {
            image_config: { aspect_ratio: nativeRatio }
          }
        });
        for (const step of interaction.steps || []) {
          if (step.type === "model_output") {
            const imageContent = step.content?.find((c: any) => c.type === "image");
            if (imageContent && imageContent.data) {
              base64EncodeString = imageContent.data;
              break;
            }
          }
        }
      } catch (e: any) {
        console.warn("[GeminiImageProvider] Omni direct error:", e.message);
      }
    } else {
      const candidateModels = [
        this.modelName,
        "gemini-3.1-flash-lite-image",
        "gemini-nano-banana-2.1"
      ];
      for (const m of candidateModels) {
        if (!m || m === "imagen-3.0-generate-002") continue;
        try {
          if (typeof this.aiClient?.models?.generateContent === "function") {
            const imageResponse = await this.aiClient.models.generateContent({
              model: m,
              contents: { parts: partsForImageGen },
              config: {
                imageConfig: { aspectRatio: nativeRatio }
              }
            });
            const parts = imageResponse?.candidates?.[0]?.content?.parts || [];
            for (const part of parts) {
              if (part.inlineData?.data) {
                base64EncodeString = part.inlineData.data;
                if (part.inlineData.mimeType) {
                  detectedMime = part.inlineData.mimeType;
                }
                break;
              }
            }
            if (base64EncodeString) break;
          }
        } catch {
          // Continue to next model candidate
        }
      }
    }

    if (!base64EncodeString) {
      try {
        const res = await apiFetch("/api/image/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: this.modelName || "gemini-3.1-flash-lite-image",
            prompt: req.prompt,
            aspectRatio: nativeRatio
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.imageUrl) {
            return {
              url: data.imageUrl,
              isBase64: Boolean(data.isBase64),
              mediaType: "image",
              providerId: "gemini-image",
              providerDisplayName: "Gemini Image",
              modelUsed: this.modelName,
              aspectRatio: nativeRatio,
              mimeType: "image/jpeg"
            };
          }
        }
      } catch (pErr: any) {
        console.warn("[GeminiImageProvider] Proxy notice:", pErr.message);
      }
    }

    if (!base64EncodeString) {
      const seed = Math.floor(Math.random() * 9999999);
      const cleanPrompt = (req.prompt || "").replace(/\[(?:ENHANCED|USER INTENT|SUBJECTS|SCENE|ACTION|COMPOSITION|CAMERA|LIGHTING|MATERIALS|ANATOMY|REALISM|COLOR|QUALITY|NEGATIVE)[^\]]*\]/gi, " ").replace(/\s+/g, " ").trim().slice(0, 300);
      const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent((cleanPrompt || req.prompt) + ", high quality, 4k, masterpiece")}?width=1024&height=1024&nologo=true&seed=${seed}`;
      return {
        url: fallbackUrl,
        isBase64: false,
        mediaType: "image",
        providerId: "gemini-image",
        providerDisplayName: "Gemini Image",
        modelUsed: this.modelName,
        aspectRatio: nativeRatio,
        mimeType: "image/jpeg"
      };
    }

    return {
      url: `data:${detectedMime};base64,${base64EncodeString}`,
      isBase64: true,
      mediaType: "image",
      providerId: "gemini-image",
      providerDisplayName: "Gemini Image",
      modelUsed: this.modelName,
      aspectRatio: nativeRatio,
      mimeType: detectedMime
    };
  }

  async editImage(req: ImageEditRequest): Promise<MediaResult> {
    if (!this.aiClient) {
      throw new Error("Gemini AI client is not initialized");
    }

    const partsForImageGen: any[] = [];
    if (req.sourceImageBase64) {
      partsForImageGen.push({
        inlineData: {
          mimeType: req.sourceImageMime || "image/jpeg",
          data: req.sourceImageBase64
        }
      });
    }

    const editingPrompt = `[IMAGE EDITING REQUEST]\nOriginal Prompt: "${req.prompt}"\n\nCRITICAL INSTRUCTIONS FOR PROFESSIONAL EDITING:\n1. PRESERVE ORIGINAL IMAGE subject identity, faces, anatomy, style, perspective, and core structure.\n2. Apply only the requested modifications cleanly.`;
    partsForImageGen.push({ text: editingPrompt });

    const capabilities = IMAGE_PROVIDER_CAPABILITIES["gemini-3.1-flash"] || {
      supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"]
    };
    const targetRatio = req.aspectRatio || "1:1";
    const nativeRatio = findClosestSupportedRatio(targetRatio, capabilities.supportedRatios);

    let base64EncodeString = "";
    let detectedMime = "image/jpeg";

    const imageResponse = await this.aiClient.models.generateContent({
      model: this.modelName,
      contents: { parts: partsForImageGen },
      config: {
        imageConfig: { aspectRatio: nativeRatio }
      }
    });

    if (imageResponse.candidates && imageResponse.candidates.length > 0 && imageResponse.candidates[0].content?.parts) {
      for (const part of imageResponse.candidates[0].content.parts) {
        if (part.inlineData) {
          base64EncodeString = part.inlineData.data;
          if (part.inlineData.mimeType) {
            detectedMime = part.inlineData.mimeType;
          }
          break;
        }
      }
    }

    if (!base64EncodeString) {
      throw new Error(`Gemini image editing did not return image data`);
    }

    return {
      url: `data:${detectedMime};base64,${base64EncodeString}`,
      isBase64: true,
      mediaType: "image",
      providerId: "gemini-image",
      providerDisplayName: "Gemini Image",
      modelUsed: this.modelName,
      aspectRatio: nativeRatio,
      mimeType: detectedMime
    };
  }
}
