import { Router } from "express";
import {
  ADI_ASTRA_MODELS,
  getPublicAdiAstraModels,
  getUpcomingAdiAstraModels,
} from "../../config/adiAstraRegistry.js";
import {
  adiAstraRuntimeAvailability,
  getAIForKey,
  isKeyFailoverWorthyError,
  recordModelRuntimeOutcome,
  resolveGeminiKeyPool,
} from "../core/aiClients.js";

export function createModelsRoutes(): Router {
  const router = Router();

  router.get("/api/models", (_req, res) => {
    const allPublic = getPublicAdiAstraModels().map((m) => {
      const cached = adiAstraRuntimeAvailability.get(m.publicId);
      const effectiveAvailability =
        m.availability === "coming_soon"
          ? "coming_soon"
          : cached && !cached.available && cached.statusCode === 404
          ? "unavailable"
          : m.availability;
      return {
        ...m,
        availability: effectiveAvailability,
        isAvailableInApi: m.isAvailableInApi && effectiveAvailability === "available",
        statusBadge:
          effectiveAvailability === "coming_soon"
            ? "Coming Soon"
            : effectiveAvailability === "available"
            ? "Available"
            : "Unavailable",
      };
    });

    res.json({
      object: "adi_model_catalog",
      architecture:
        "Adi Studios Combined Architecture (Adi Astra orchestration, reasoning, safety, tools & UI integrated with underlying foundation infrastructure)",
      totalModels: allPublic.length,
      models: allPublic,
      apiModels: allPublic.filter((m) => m.isAvailableInApi),
      upcomingModels: getUpcomingAdiAstraModels(),
    });
  });

  router.get("/api/models/health", async (req, res) => {
    const keyPool = resolveGeminiKeyPool(req);
    if (keyPool.length === 0) {
      return res.status(503).json({
        checkedAt: new Date().toISOString(),
        availableCount: 0,
        totalProbed: 0,
        code: "GEMINI_API_KEY_MISSING",
        error: "Gemini API key is not configured on the server or user settings.",
        models: [],
      });
    }
    const coreChatSpecs = ADI_ASTRA_MODELS.filter((m) => m.category === "chat" && Boolean(m.providerModelId));

    const results = await Promise.all(
      coreChatSpecs.map(async (spec) => {
        const start = Date.now();
        let lastErr: any = null;
        for (const keyEntry of keyPool) {
          try {
            const probeRes: any = await Promise.race([
              getAIForKey(keyEntry.key).models.generateContent({
                model: spec.providerModelId!,
                contents: "Reply with OK.",
                config: { maxOutputTokens: 8 },
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Health probe timeout (10s)")), 10000)),
            ]);
            const latencyMs = Date.now() - start;
            const ok = Boolean(probeRes);
            adiAstraRuntimeAvailability.set(spec.publicId, {
              available: ok,
              latencyMs,
              statusCode: 200,
              checkedAt: Date.now(),
            });
            recordModelRuntimeOutcome(spec.providerModelId!, { ok, latencyMs, statusCode: 200 });
            return {
              publicId: spec.publicId,
              displayName: spec.displayName,
              family: spec.family,
              available: ok,
              latencyMs,
              statusCode: 200,
            };
          } catch (err: any) {
            lastErr = err;
            if (!isKeyFailoverWorthyError(err)) {
              break;
            }
          }
        }

        const latencyMs = Date.now() - start;
        const msg = typeof lastErr?.message === "string" ? lastErr.message : String(lastErr || "");
        const statusCode =
          lastErr?.status === 404 || msg.includes("404") || msg.includes("NOT_FOUND")
            ? 404
            : lastErr?.status === 503 || msg.includes("503") || msg.includes("UNAVAILABLE")
            ? 503
            : lastErr?.status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 500;
        adiAstraRuntimeAvailability.set(spec.publicId, {
          available: false,
          latencyMs,
          statusCode,
          message: msg.slice(0, 140),
          checkedAt: Date.now(),
        });
        recordModelRuntimeOutcome(spec.providerModelId!, {
          ok: false,
          latencyMs,
          statusCode,
          errorCategory: `probe_${statusCode}`,
        });
        return {
          publicId: spec.publicId,
          displayName: spec.displayName,
          family: spec.family,
          available: false,
          latencyMs,
          statusCode,
          transient: statusCode === 429 || statusCode === 503 || msg.includes("Timeout"),
        };
      })
    );

    res.json({
      checkedAt: new Date().toISOString(),
      availableCount: results.filter((r) => r.available).length,
      totalProbed: results.length,
      models: results,
    });
  });

  return router;
}
