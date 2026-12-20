import crypto from "crypto";
import express from "express";
import { GoogleGenAI } from "@google/genai";
import {
  getAdiAstraModelByPublicId,
  getGatewayCallableModels,
  getPublicApiAvailableModels,
  resolveAdiAstraApiModel,
} from "../config/adiAstraRegistry.js";
import {
  createApiKey,
  deleteApiKey,
  getUsageAnalytics,
  isApiKeyAuthError,
  issueLocalSessionToken,
  listApiKeysForUser,
  recordApiUsage,
  regenerateApiKey,
  revokeApiKey,
  type StoredApiKey,
  updateApiKey,
  type UsageGranularity,
  verifyAndAuthorizeApiKey,
  verifyLocalSessionToken,
} from "./apiKeyService.js";
import { createUserScopedRegistry, ToolExecutionEngine } from "./aute/index.js";
import type { AuteToolContext } from "../types/aute.js";
import {
  recordModelRuntimeOutcome,
  sortModelsByHealthAndCooldown,
} from "./core/aiClients.js";
import {
  classifyUpstreamError,
  flushSseResponse,
  initSseResponse,
  sendSseKeepalive,
} from "./core/streamHelpers.js";

export interface ApiGatewayDeps {
  getAI: () => GoogleGenAI;
  getLiveAI: (apiVersion?: "v1beta" | "v1alpha") => GoogleGenAI;
  authAdmin: any;
  dbAdmin: any;
  resolveCanonicalAdiVoice: (voiceInput?: string) => string;
  adiVoiceProfiles: Record<
    string,
    {
      adiName: string;
      modelName: string;
      toneHint: string;
    }
  >;
  resolveIndianLanguageMeta: (input?: string) => {
    name: string;
    native: string;
    bcp47: string;
    script: string;
  } | null;
  adiAstraRuntimeAvailability: Map<
    string,
    { available: boolean; latencyMs: number; statusCode?: number; message?: string; checkedAt: number }
  >;
}

function extractBearerToken(req: express.Request): string {
  const authHeader = String(req.headers.authorization || "");
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const xApiKey = req.headers["x-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim()) {
    return xApiKey.trim();
  }
  return "";
}

function sendGatewayError(
  res: express.Response,
  statusCode: number,
  message: string,
  code: string,
  type = "authentication_error",
  retryAfterSec?: number
) {
  if (retryAfterSec && retryAfterSec > 0) {
    res.setHeader("Retry-After", String(retryAfterSec));
  }
  return res.status(statusCode).json({
    error: {
      message,
      type,
      code,
    },
  });
}

export function createApiGatewayRouter(deps: ApiGatewayDeps) {
  const router = express.Router();

  // Verify dashboard / management user (Firebase ID token OR server-issued signed local session token)
  const verifyManagementUser = async (
    req: any,
    res: express.Response,
    next: express.NextFunction
  ) => {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Missing authorization bearer token." });
    }
    if (token.startsWith("adi_sess_")) {
      const localSess = verifyLocalSessionToken(token);
      if (!localSess) {
        return res.status(401).json({ error: "Invalid or expired local session token." });
      }
      req.user = { uid: localSess.uid, authType: "local_session" };
      return next();
    }
    try {
      const decoded = await deps.authAdmin.verifyIdToken(token);
      req.user = decoded;
      return next();
    } catch (err: any) {
      return res.status(401).json({ error: "Unauthorized user: " + (err?.message || "Invalid token") });
    }
  };

  // Enforce strict Bearer astra_ / adi_live_ API key authentication on /api/v1/* gateway endpoints
  const requireAstraApiKey = (endpointPath: string, getRequestedModel?: (req: express.Request) => string | null) => {
    return async (req: any, res: express.Response, next: express.NextFunction) => {
      try {
        const rawKey = extractBearerToken(req);
        const requestedModel = getRequestedModel ? getRequestedModel(req) : null;
        const check = await verifyAndAuthorizeApiKey({
          rawKey,
          requestedModel,
          endpoint: endpointPath,
        });

        if (isApiKeyAuthError(check)) {
          if (check.keyRecord) {
            await recordApiUsage(
              {
                apiKeyId: check.keyRecord.id,
                userId: check.keyRecord.user_id,
                modelId: requestedModel || "gateway",
                endpoint: endpointPath,
                mediaType:
                  endpointPath.includes("images")
                    ? "image"
                    : endpointPath.includes("transcriptions")
                    ? "stt"
                    : endpointPath.includes("audio")
                    ? "tts"
                    : "text",
                statusCode: check.statusCode,
                success: false,
                latencyMs: 0,
                errorCode: check.errorCode,
              },
              deps.dbAdmin
            ).catch(() => {});
          }
          const errType =
            check.statusCode === 429
              ? "rate_limit_error"
              : check.statusCode === 403
              ? "permission_error"
              : check.statusCode === 503
              ? "server_error"
              : "authentication_error";
          return sendGatewayError(
            res,
            check.statusCode,
            check.message,
            check.errorCode,
            errType,
            check.retryAfterSec
          );
        }

        req.apiKeyRecord = check.keyRecord;
        next();
      } catch (err: any) {
        return sendGatewayError(
          res,
          503,
          err?.message || "API key authentication service unavailable.",
          "auth_service_unavailable",
          "server_error"
        );
      }
    };
  };

  // Optional API key middleware for /v1/* backward compatibility (strictly validates whenever an API key is supplied)
  const optionalApiKeyGateway = (endpointPath: string, getRequestedModel?: (req: express.Request) => string | null) => {
    return async (req: any, res: express.Response, next: express.NextFunction) => {
      const rawKey = extractBearerToken(req);
      if (rawKey.startsWith("astra_") || rawKey.startsWith("adi_live_")) {
        return requireAstraApiKey(endpointPath, getRequestedModel)(req, res, next);
      }
      next();
    };
  };

  // =========================================================================
  // 1. LOCAL FALLBACK SESSION HANDSHAKE (ONLY WHEN FIREBASE AUTH UNAVAILABLE)
  // =========================================================================
  router.post("/api/v1/keys/session", (_req, res) => {
    const { token, uid } = issueLocalSessionToken();
    res.json({ token, sessionToken: token, uid });
  });

  // =========================================================================
  // 2. API KEY MANAGEMENT ENDPOINTS (/api/v1/keys* & /api/keys*)
  // =========================================================================
  const handleListKeys = async (req: any, res: express.Response) => {
    try {
      const data = await listApiKeysForUser(req.user.uid);
      const legacyCompatKeys = data.keys.map((k) => ({
        ...k,
        projectName: k.projectName || k.name,
        prefix: k.keyPrefix,
        usageCount: k.totalRequests,
      }));
      res.json({
        keys: legacyCompatKeys,
        overview: data.overview,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to list API keys" });
    }
  };

  const handleCreateKey = async (req: any, res: express.Response) => {
    try {
      const body = req.body || {};
      const name = String(body.name || body.projectName || "").trim();
      if (!name) {
        return res.status(400).json({ error: "API Key Name is required." });
      }
      const { keyRecord, rawKey } = await createApiKey(
        req.user.uid,
        {
          name,
          projectId: body.projectId || null,
          projectName: body.projectName && body.name ? body.projectName : body.selectedProjectName || null,
          allowAllModels: body.allowAllModels !== false,
          allowedModels: Array.isArray(body.allowedModels) ? body.allowedModels : [],
          allowedEndpoints: Array.isArray(body.allowedEndpoints) ? body.allowedEndpoints : [],
          requestsPerMinute: body.requestsPerMinute,
          requestsPerDay: body.requestsPerDay,
          monthlyRequestLimit: body.monthlyRequestLimit,
          expiresAt: body.expiresAt ?? null,
          expirationPreset: body.expirationPreset,
        },
        deps.dbAdmin
      );

      res.status(201).json({
        id: keyRecord.id,
        key: rawKey, // Returned ONCE only
        prefix: keyRecord.keyPrefix,
        keyRecord,
        warning: "Copy and securely store your API key. You won't be able to view the complete key again.",
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to create API key" });
    }
  };

  const handleUpdateKey = async (req: any, res: express.Response) => {
    try {
      const body = req.body || {};
      const updated = await updateApiKey(
        req.user.uid,
        req.params.id,
        {
          name: body.name,
          projectId: body.projectId,
          projectName: body.projectName,
          allowAllModels: body.allowAllModels,
          allowedModels: body.allowedModels,
          allowedEndpoints: body.allowedEndpoints,
          requestsPerMinute: body.requestsPerMinute,
          requestsPerDay: body.requestsPerDay,
          monthlyRequestLimit: body.monthlyRequestLimit,
          expiresAt: body.expiresAt,
        },
        deps.dbAdmin
      );
      res.json({ keyRecord: updated });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to update API key" });
    }
  };

  const handleRegenerateKey = async (req: any, res: express.Response) => {
    try {
      const { keyRecord, rawKey } = await regenerateApiKey(
        req.user.uid,
        req.params.id,
        deps.dbAdmin
      );
      res.json({
        id: keyRecord.id,
        key: rawKey, // Returned ONCE only
        keyRecord,
        warning: "Copy and securely store your API key. You won't be able to view the complete key again.",
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to regenerate API key" });
    }
  };

  const handleRevokeKey = async (req: any, res: express.Response) => {
    try {
      const updated = await revokeApiKey(req.user.uid, req.params.id, deps.dbAdmin);
      res.json({ success: true, keyRecord: updated, message: "API key revoked successfully." });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to revoke API key" });
    }
  };

  const handleDeleteKey = async (req: any, res: express.Response) => {
    try {
      const result = await deleteApiKey(req.user.uid, req.params.id, deps.dbAdmin);
      res.json({ success: true, ...result, message: "API key permanently deleted." });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to delete API key" });
    }
  };

  router.get("/api/v1/keys", verifyManagementUser, handleListKeys);
  router.get("/api/keys", verifyManagementUser, handleListKeys);

  router.post("/api/v1/keys", verifyManagementUser, handleCreateKey);
  router.post("/api/keys", verifyManagementUser, handleCreateKey);

  router.patch("/api/v1/keys/:id", verifyManagementUser, handleUpdateKey);
  router.patch("/api/keys/:id", verifyManagementUser, handleUpdateKey);

  router.post("/api/v1/keys/:id/regenerate", verifyManagementUser, handleRegenerateKey);
  router.post("/api/keys/:id/regenerate", verifyManagementUser, handleRegenerateKey);

  router.post("/api/v1/keys/:id/revoke", verifyManagementUser, handleRevokeKey);
  router.post("/api/keys/:id/revoke", verifyManagementUser, handleRevokeKey);

  router.delete("/api/v1/keys/:id", verifyManagementUser, handleDeleteKey);
  router.delete("/api/keys/:id", verifyManagementUser, async (req: any, res: express.Response) => {
    if (String(req.query?.permanent || "").toLowerCase() === "true") {
      return handleDeleteKey(req, res);
    }
    return handleRevokeKey(req, res);
  });

  // =========================================================================
  // 3. USAGE ANALYTICS ENDPOINT (/api/v1/usage & /api/keys/usage)
  // Supports BOTH Dashboard user token AND external Astra API key Bearer auth!
  // =========================================================================
  const parseUsageFilters = (req: any) => {
    const keyId = typeof req.query.keyId === "string" && req.query.keyId.trim() ? req.query.keyId.trim() : undefined;
    const startDate = req.query.startDate ? Number(req.query.startDate) : undefined;
    const endDate = req.query.endDate ? Number(req.query.endDate) : undefined;
    const granRaw = String(req.query.granularity || "daily").toLowerCase();
    const granularity: UsageGranularity =
      granRaw === "weekly" || granRaw === "monthly" ? granRaw : "daily";
    return { keyId, startDate, endDate, granularity };
  };

  router.get("/api/v1/usage", async (req: any, res: express.Response) => {
    const startedAt = Date.now();
    const rawToken = extractBearerToken(req);
    if (!rawToken) {
      return sendGatewayError(
        res,
        401,
        "Authorization Bearer token or Adi API key is required.",
        "missing_authorization"
      );
    }

    // External API Key Bearer path
    if (rawToken.startsWith("astra_") || rawToken.startsWith("adi_live_")) {
      try {
        const check = await verifyAndAuthorizeApiKey({
          rawKey: rawToken,
          endpoint: "/api/v1/usage",
          skipRateLimit: false,
        });
        if (isApiKeyAuthError(check)) {
          return sendGatewayError(
            res,
            check.statusCode,
            check.message,
            check.errorCode,
            check.statusCode === 429 ? "rate_limit_error" : check.statusCode === 503 ? "server_error" : "authentication_error",
            check.retryAfterSec
          );
        }
        const filters = parseUsageFilters(req);
        // External API key queries only its own key's usage (or user's scoped key if requested)
        const analytics = await getUsageAnalytics(check.keyRecord.user_id, {
          ...filters,
          keyId: check.keyRecord.id,
        });
        await recordApiUsage(
          {
            apiKeyId: check.keyRecord.id,
            userId: check.keyRecord.user_id,
            modelId: "usage-api",
            endpoint: "/api/v1/usage",
            mediaType: "text",
            statusCode: 200,
            success: true,
            latencyMs: Date.now() - startedAt,
          },
          deps.dbAdmin
        ).catch(() => {});
        return res.json({
          object: "adi_usage_report",
          keyId: check.keyRecord.id,
          keyName: check.keyRecord.name,
          ...analytics,
        });
      } catch (err: any) {
        return sendGatewayError(res, 500, err?.message || "Failed to retrieve usage analytics.", "usage_error", "server_error");
      }
    }

    // Management user auth path
    return verifyManagementUser(req, res, async () => {
      try {
        const filters = parseUsageFilters(req);
        const analytics = await getUsageAnalytics(req.user.uid, filters);
        res.json({
          object: "adi_usage_report",
          totalUsage: analytics.summary.totalRequests,
          totalTokens: analytics.summary.totalTokens,
          ...analytics,
        });
      } catch (err: any) {
        res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to fetch usage analytics" });
      }
    });
  });

  router.get("/api/keys/usage", verifyManagementUser, async (req: any, res: express.Response) => {
    try {
      const filters = parseUsageFilters(req);
      const analytics = await getUsageAnalytics(req.user.uid, filters);
      res.json({
        totalUsage: analytics.summary.totalRequests,
        totalTokens: analytics.summary.totalTokens,
        ...analytics,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || "Failed to fetch usage analytics" });
    }
  });

  // =========================================================================
  // 4. MODEL DISCOVERY GATEWAY (/api/v1/models & /v1/models)
  // =========================================================================
  const buildModelListPayload = (keyRecord?: StoredApiKey) => {
    const models = getGatewayCallableModels().filter((m) => {
      const cached = deps.adiAstraRuntimeAvailability.get(m.publicId);
      if (cached && !cached.available && cached.statusCode === 404) return false;
      return true;
    });

    return models.map((m) => {
      const permitted = keyRecord
        ? keyRecord.permissions.allowAllModels ||
          keyRecord.permissions.allowedModels.includes(m.publicId.toLowerCase())
        : true;
      return {
        id: m.publicId,
        object: "model",
        created: 1740000000,
        owned_by: "adi-studios",
        display_name: m.displayName,
        family: m.family,
        category: m.category,
        description: m.shortDescription,
        capabilities: m.capabilities,
        endpoints: m.apiEndpoints,
        supports_deep_thinking: m.supportsDeepThinking,
        permitted,
      };
    });
  };

  router.get(
    "/api/v1/models",
    requireAstraApiKey("/api/v1/models"),
    async (req: any, res: express.Response) => {
      const startedAt = Date.now();
      const data = buildModelListPayload(req.apiKeyRecord);
      await recordApiUsage(
        {
          apiKeyId: req.apiKeyRecord.id,
          userId: req.apiKeyRecord.user_id,
          modelId: "models-catalog",
          endpoint: "/api/v1/models",
          mediaType: "text",
          statusCode: 200,
          success: true,
          latencyMs: Date.now() - startedAt,
        },
        deps.dbAdmin
      ).catch(() => {});
      res.json({ object: "list", data });
    }
  );

  router.get(
    "/v1/models",
    optionalApiKeyGateway("/api/v1/models"),
    (req: any, res: express.Response) => {
      const data = getPublicApiAvailableModels()
        .filter((m) => {
          const cached = deps.adiAstraRuntimeAvailability.get(m.publicId);
          if (cached && !cached.available && cached.statusCode === 404) return false;
          return true;
        })
        .map((m) => ({
          id: m.publicId,
          object: "model",
          created: 1740000000,
          owned_by: "adi-studios",
          display_name: m.displayName,
          family: m.family,
          description: m.shortDescription,
          capabilities: m.capabilities,
          endpoints: m.apiEndpoints,
          supports_deep_thinking: m.supportsDeepThinking,
          permitted: req.apiKeyRecord
            ? req.apiKeyRecord.permissions.allowAllModels ||
              req.apiKeyRecord.permissions.allowedModels.includes(m.publicId.toLowerCase())
            : true,
        }));
      res.json({ object: "list", data });
    }
  );

  // =========================================================================
  // 5. CHAT COMPLETIONS GATEWAY (/api/v1/chat/completions & /v1/chat/completions)
  // =========================================================================
  const handleChatCompletions = async (req: any, res: express.Response) => {
    const startedAt = Date.now();
    const keyRecord: StoredApiKey | undefined = req.apiKeyRecord;
    const requestedModelStr = String(req.body?.model || "adi-astra-2.8-flux").trim();

    const logChatUsage = async (
      modelId: string,
      statusCode: number,
      success: boolean,
      inputTokens = 0,
      outputTokens = 0,
      errorCode?: string
    ) => {
      if (!keyRecord) return;
      await recordApiUsage(
        {
          apiKeyId: keyRecord.id,
          userId: keyRecord.user_id,
          modelId,
          endpoint: "/api/v1/chat/completions",
          mediaType: "text",
          inputTokens,
          outputTokens,
          statusCode,
          success,
          latencyMs: Date.now() - startedAt,
          errorCode,
        },
        deps.dbAdmin
      ).catch(() => {});
    };

    try {
      const {
        messages,
        stream = false,
        reasoning_effort,
        thinking,
        temperature,
        max_tokens,
      } = req.body || {};

      if (!Array.isArray(messages) || messages.length === 0) {
        await logChatUsage(requestedModelStr, 400, false, 0, 0, "invalid_messages");
        return res.status(400).json({
          error: {
            message: "messages array is required and must not be empty.",
            type: "invalid_request_error",
            param: "messages",
          },
        });
      }

      const reqModel = requestedModelStr.toLowerCase();
      const astraResolution = resolveAdiAstraApiModel(requestedModelStr);

      if (astraResolution.status === "coming_soon") {
        await logChatUsage(requestedModelStr, 400, false, 0, 0, "model_coming_soon");
        return res.status(400).json({
          error: {
            message: astraResolution.errorMessage,
            type: "invalid_request_error",
            param: "model",
            code: "model_coming_soon",
          },
        });
      }

      if (
        astraResolution.status === "specialized_not_chat" ||
        (reqModel.startsWith("adi-astra-") && astraResolution.status === "unknown_astra")
      ) {
        await logChatUsage(requestedModelStr, 400, false, 0, 0, "invalid_model");
        return res.status(400).json({
          error: {
            message: astraResolution.errorMessage,
            type: "invalid_request_error",
            param: "model",
            code: "invalid_model",
          },
        });
      }

      const isAstraRequest = astraResolution.status === "ok";
      let candidatePairs: Array<{ providerModel: string; publicModel: string }> = [];

      if (isAstraRequest) {
        candidatePairs = astraResolution.fallbackChain
          .filter((spec) => Boolean(spec.providerModelId))
          .map((spec) => ({
            providerModel: spec.providerModelId!,
            publicModel: spec.publicId,
          }));
      } else {
        // External API key callers must use registered Adi Astra model IDs
        if (keyRecord) {
          await logChatUsage(requestedModelStr, 400, false, 0, 0, "unsupported_model");
          return res.status(400).json({
            error: {
              message: `Model "${requestedModelStr}" is not a registered Adi Astra chat model. Query GET /api/v1/models for available models.`,
              type: "invalid_request_error",
              param: "model",
              code: "invalid_model",
            },
          });
        }
        // Internal legacy compat fallback
        let targetModel = "gemini-3.5-flash-lite";
        let fallbackChain = ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
        if (reqModel.includes("flux") || reqModel === "flash" || reqModel.includes("3.1-flash-lite")) {
          targetModel = "gemini-3.1-flash-lite";
          fallbackChain = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"];
        } else if (reqModel.includes("pro") || reqModel.includes("3.1-pro")) {
          targetModel = "gemini-3-flash-preview";
          fallbackChain = ["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
        }
        candidatePairs = Array.from(new Set([targetModel, ...fallbackChain])).map((m) => ({
          providerModel: m,
          publicModel: m,
        }));
      }

      const systemMsg = messages.find((m: any) => m.role === "system")?.content;
      const contents = messages
        .filter((m: any) => m.role !== "system")
        .map((m: any) => {
          let parts: any[] = [];
          if (typeof m.content === "string") {
            parts = [{ text: m.content }];
          } else if (Array.isArray(m.content)) {
            parts = m.content.map((c: any) => {
              if (c.type === "text") return { text: c.text };
              if (c.type === "image_url" && c.image_url?.url) {
                const rawUrl = String(c.image_url.url);
                const b64 = rawUrl.includes(",") ? rawUrl.split(",")[1] : rawUrl;
                const mime = rawUrl.includes(";") ? rawUrl.split(";")[0].split(":")[1] || "image/jpeg" : "image/jpeg";
                return { inlineData: { data: b64, mimeType: mime } };
              }
              return { text: JSON.stringify(c) };
            });
          }
          return {
            role: m.role === "assistant" ? "model" : "user",
            parts,
          };
        });

      const baseReqConfig: any = {};
      if (systemMsg) baseReqConfig.systemInstruction = systemMsg;
      if (typeof temperature === "number") baseReqConfig.temperature = temperature;
      if (typeof max_tokens === "number") baseReqConfig.maxOutputTokens = Math.min(max_tokens, 65536);

      const effortNorm = String(reasoning_effort || "").toLowerCase();
      const wantsDeepThinking =
        thinking === true ||
        thinking === "deep" ||
        effortNorm === "high" ||
        effortNorm === "xhigh" ||
        effortNorm === "deep";
      if (wantsDeepThinking) {
        baseReqConfig.thinkingConfig = { thinkingLevel: "HIGH" };
      } else if (effortNorm === "medium") {
        baseReqConfig.thinkingConfig = { thinkingLevel: "MEDIUM" };
      } else if (effortNorm === "low") {
        baseReqConfig.thinkingConfig = { thinkingLevel: "LOW" };
      }

      const buildV1ModelConfig = (providerModel: string) => {
        const cfg: any = { ...baseReqConfig };
        if (cfg.thinkingConfig) {
          cfg.thinkingConfig = { ...cfg.thinkingConfig };
        }
        const supportsThinking =
          providerModel.includes("gemini-4") ||
          providerModel.includes("pro-preview") ||
          providerModel.includes("flash");
        if (!supportsThinking) {
          delete cfg.thinkingConfig;
        } else if (wantsDeepThinking && providerModel.includes("gemini-4-hydrogen")) {
          cfg.thinkingConfig = { ...(cfg.thinkingConfig || {}), thinkingLevel: "XHIGH" };
        }
        if (providerModel.includes("gemini-4")) {
          delete cfg.temperature;
          delete cfg.topP;
          delete cfg.topK;
          delete cfg.candidateCount;
          if (cfg.thinkingConfig) {
            const { thinkingBudget: _omit, ...restThinking } = cfg.thinkingConfig;
            cfg.thinkingConfig = restThinking;
          }
        }
        return cfg;
      };

      // Rank candidates dynamically by live runtime health without altering family ordering when healthy
      const sortedProviderModels = sortModelsByHealthAndCooldown(
        candidatePairs.map((p) => p.providerModel),
        []
      );
      candidatePairs = sortedProviderModels
        .map((pm) => candidatePairs.find((p) => p.providerModel === pm)!)
        .filter(Boolean);

      const executedPublicModelStart = candidatePairs[0]?.publicModel || requestedModelStr;

      if (stream) {
        initSseResponse(res);
        let clientAborted = false;
        const streamAbortCtrl = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) {
            clientAborted = true;
            streamAbortCtrl.abort();
          }
        });

        let responseStream: any;
        let lastStreamError: any;
        let executedPublicModel = executedPublicModelStart;

        for (let idx = 0; idx < candidatePairs.length; idx++) {
          if (clientAborted || res.writableEnded) break;
          const pair = candidatePairs[idx];
          const isFinal = idx === candidatePairs.length - 1;
          const startAttemptAt = Date.now();
          let firstChunkWaitTimer: ReturnType<typeof setInterval> | null = null;
          let connectTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
          try {
            const cfg = buildV1ModelConfig(pair.providerModel);
            cfg.abortSignal = streamAbortCtrl.signal;
            const connectTimeoutMs = isFinal ? 14000 : pair.providerModel.includes("flash") ? 5500 : 8000;
            firstChunkWaitTimer = setInterval(() => {
              if (!clientAborted && !res.writableEnded) sendSseKeepalive(res, "keepalive");
            }, 2500);
            const streamAttempt = (async () => {
              const s = await deps.getAI().models.generateContentStream({
                model: pair.providerModel,
                contents,
                config: cfg,
              });
              const iter = s[Symbol.asyncIterator]();
              const first = await iter.next();
              return { iter, first };
            })();
            const resolved = await Promise.race([
              streamAttempt,
              new Promise<never>((_, reject) => {
                connectTimeoutHandle = setTimeout(
                  () => reject(new Error(`Timeout waiting for ${pair.providerModel}`)),
                  connectTimeoutMs
                );
              }),
            ]);
            responseStream = resolved;
            executedPublicModel = pair.publicModel;
            recordModelRuntimeOutcome(pair.providerModel, {
              ok: true,
              latencyMs: Date.now() - startAttemptAt,
              statusCode: 200,
            });
            break;
          } catch (e: any) {
            lastStreamError = e;
            const classified = classifyUpstreamError(e);
            recordModelRuntimeOutcome(pair.providerModel, {
              ok: false,
              latencyMs: Date.now() - startAttemptAt,
              statusCode: classified.status,
              errorCategory: classified.category,
            });
            if (classified.failFast) break;
          } finally {
            if (firstChunkWaitTimer) clearInterval(firstChunkWaitTimer);
            if (connectTimeoutHandle) clearTimeout(connectTimeoutHandle);
          }
        }
        if (clientAborted || res.writableEnded) return;
        if (!responseStream) throw lastStreamError || new Error("All same-family model candidates are unavailable");

        const chatId = "chatcmpl-" + crypto.randomBytes(10).toString("hex");
        let streamPromptTokens = 0;
        let streamOutputTokens = 0;
        let streamCharCount = 0;

        const emitGatewayDelta = (chunk: any) => {
          if (!chunk || clientAborted || res.writableEnded) return;
          const textPiece = chunk?.text || "";
          streamCharCount += textPiece.length;
          if (chunk?.usageMetadata) {
            streamPromptTokens = chunk.usageMetadata.promptTokenCount || streamPromptTokens;
            streamOutputTokens = chunk.usageMetadata.candidatesTokenCount || streamOutputTokens;
          }
          if (!textPiece) return;
          const chunkData = {
            id: chatId,
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: executedPublicModel,
            choices: [
              {
                index: 0,
                delta: { content: textPiece },
                finish_reason: null,
              },
            ],
          };
          res.write(`data: ${JSON.stringify(chunkData)}\n\n`);
          flushSseResponse(res);
        };

        if (responseStream.first?.value) emitGatewayDelta(responseStream.first.value);
        if (!responseStream.first?.done && responseStream.iter) {
          while (!clientAborted && !res.writableEnded) {
            const next = await responseStream.iter.next();
            if (next.done) break;
            emitGatewayDelta(next.value);
          }
        }
        if (clientAborted) {
          responseStream.iter?.return?.().catch(() => {});
          return;
        }

        const estOutTokens = streamOutputTokens || Math.max(1, Math.ceil(streamCharCount / 4));
        await logChatUsage(executedPublicModel, 200, true, streamPromptTokens, estOutTokens);

        res.write(
          `data: ${JSON.stringify({
            id: chatId,
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: executedPublicModel,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        flushSseResponse(res);
        return res.end();
      }

      let response: any;
      let lastExecError: any;
      let executedPublicModel = executedPublicModelStart;

      for (const pair of candidatePairs) {
        const startAttemptAt = Date.now();
        try {
          response = await deps.getAI().models.generateContent({
            model: pair.providerModel,
            contents,
            config: buildV1ModelConfig(pair.providerModel),
          });
          executedPublicModel = pair.publicModel;
          recordModelRuntimeOutcome(pair.providerModel, {
            ok: true,
            latencyMs: Date.now() - startAttemptAt,
            statusCode: 200,
          });
          break;
        } catch (e: any) {
          lastExecError = e;
          const classified = classifyUpstreamError(e);
          recordModelRuntimeOutcome(pair.providerModel, {
            ok: false,
            latencyMs: Date.now() - startAttemptAt,
            statusCode: classified.status,
            errorCategory: classified.category,
          });
          if (classified.failFast) break;
        }
      }
      if (!response) throw lastExecError || new Error("All same-family model candidates are unavailable");

      const promptTokens = response?.usageMetadata?.promptTokenCount || 0;
      const completionTokens =
        response?.usageMetadata?.candidatesTokenCount ||
        Math.max(1, Math.ceil(String(response?.text || "").length / 4));
      const totalTokens = response?.usageMetadata?.totalTokenCount || promptTokens + completionTokens;

      await logChatUsage(executedPublicModel, 200, true, promptTokens, completionTokens);

      return res.json({
        id: "chatcmpl-" + crypto.randomBytes(10).toString("hex"),
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: executedPublicModel,
        ...(isAstraRequest && executedPublicModel !== astraResolution.primary?.publicId
          ? {
              fallback_used: true,
              fallback_notice: `${astraResolution.primary?.displayName || astraResolution.primary?.publicId} was temporarily unavailable; ${executedPublicModel} handled this request.`,
            }
          : {}),
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: response.text || "",
            },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens,
        },
      });
    } catch (error: any) {
      await logChatUsage(requestedModelStr, 503, false, 0, 0, "inference_unavailable");
      if (!res.headersSent) {
        return res.status(503).json({
          error: {
            message: "The requested Adi Astra model tier is temporarily unavailable. Please retry shortly.",
            type: "server_error",
            code: "service_unavailable",
          },
        });
      }
      res.write(`data: ${JSON.stringify({ error: "Stream interrupted due to upstream model unavailability." })}\n\n`);
      return res.end();
    }
  };

  router.post(
    "/api/v1/chat/completions",
    requireAstraApiKey("/api/v1/chat/completions", (req) => String(req.body?.model || "adi-astra-2.8-flux")),
    handleChatCompletions
  );

  router.post(
    "/v1/chat/completions",
    optionalApiKeyGateway("/api/v1/chat/completions", (req) => String(req.body?.model || "adi-astra-2.8-flux")),
    handleChatCompletions
  );

  // =========================================================================
  // 6. IMAGE GENERATION GATEWAY (/api/v1/images/generations)
  // =========================================================================
  router.post(
    "/api/v1/images/generations",
    requireAstraApiKey("/api/v1/images/generations", (req) => String(req.body?.model || "adi-astra-1.0-imagen")),
    async (req: any, res: express.Response) => {
      const startedAt = Date.now();
      const keyRecord: StoredApiKey = req.apiKeyRecord;
      const requestedModel = String(req.body?.model || "adi-astra-1.0-imagen").trim();
      const spec = getAdiAstraModelByPublicId(requestedModel);

      if (!spec || spec.publicId !== "adi-astra-1.0-imagen") {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: requestedModel,
            endpoint: "/api/v1/images/generations",
            mediaType: "image",
            statusCode: 400,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "invalid_image_model",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          400,
          `Model "${requestedModel}" is not an Adi Astra image model. Use "adi-astra-1.0-imagen".`,
          "invalid_image_model",
          "invalid_request_error"
        );
      }

      const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
      if (!prompt) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/images/generations",
            mediaType: "image",
            statusCode: 400,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "missing_prompt",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(res, 400, "prompt is required.", "missing_prompt", "invalid_request_error");
      }

      const aspectRatio = String(req.body?.aspect_ratio || req.body?.aspectRatio || "1:1").trim();
      const validRatios = ["1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2"];
      const safeRatio = validRatios.includes(aspectRatio) ? aspectRatio : "1:1";

      try {
        const ai = deps.getAI();
        const candidateModels = ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"];
        let b64Image: string | null = null;
        let mimeType = "image/jpeg";

        for (const candidateModel of candidateModels) {
          try {
            const response: any = await Promise.race([
              ai.models.generateContent({
                model: candidateModel,
                contents: { parts: [{ text: prompt.slice(0, 1800) }] },
                config: { imageConfig: { aspectRatio: safeRatio } } as any,
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Image generation timeout")), 6000)),
            ]);

            const parts = response?.candidates?.[0]?.content?.parts || [];
            for (const p of parts) {
              if (p?.inlineData?.data) {
                b64Image = p.inlineData.data;
                mimeType = p.inlineData.mimeType || "image/jpeg";
                break;
              }
            }
            if (b64Image) break;
          } catch {}
        }

        if (!b64Image) {
          // Vector SVG synthesis fallback on Adi Imagen 1.0
          for (const svgModel of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"]) {
            try {
              const svgRes: any = await Promise.race([
                ai.models.generateContent({
                  model: svgModel,
                  contents: `Create a standalone high-detail <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"> illustration for: "${prompt.slice(0, 600)}". Return ONLY raw <svg>...</svg> markup.`,
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("SVG fallback timeout")), 10000)),
              ]);
              const svgText = String(svgRes?.text || "");
              const match = svgText.match(/<svg[\s\S]*?<\/svg>/i);
              if (match) {
                b64Image = Buffer.from(match[0], "utf8").toString("base64");
                mimeType = "image/svg+xml";
                break;
              }
            } catch {}
          }
        }

        if (!b64Image) {
          const fallbackSeed = Math.floor(Math.random() * 99999999);
          const [rw, rh] = safeRatio.split(":").map(Number);
          const scale = Math.sqrt((1024 * 1024) / ((rw || 1) * (rh || 1)));
          const width = Math.max(256, Math.min(2048, Math.round(((rw || 1) * scale) / 8) * 8));
          const height = Math.max(256, Math.min(2048, Math.round(((rh || 1) * scale) / 8) * 8));
          const cleanUrlPrompt = String(prompt || "")
            .replace(/\[NEGATIVE(?:\s*CONSTRAINTS)?\][\s\S]*$/i, " ")
            .replace(/\[[^\]]{1,40}\]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 450);
          const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanUrlPrompt || "masterpiece image")}?width=${width}&height=${height}&nologo=true&seed=${fallbackSeed}`;

          await recordApiUsage(
            {
              apiKeyId: keyRecord.id,
              userId: keyRecord.user_id,
              modelId: spec.publicId,
              endpoint: "/api/v1/images/generations",
              mediaType: "image",
              statusCode: 200,
              success: true,
              latencyMs: Date.now() - startedAt,
            },
            deps.dbAdmin
          ).catch(() => {});

          return res.json({
            id: "img_" + crypto.randomBytes(10).toString("hex"),
            object: "image.generation",
            created: Math.floor(Date.now() / 1000),
            model: spec.publicId,
            data: [
              {
                url,
                mime_type: "image/jpeg",
                width,
                height,
                aspect_ratio: safeRatio,
              },
            ],
          });
        }

        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/images/generations",
            mediaType: "image",
            statusCode: 200,
            success: true,
            latencyMs: Date.now() - startedAt,
          },
          deps.dbAdmin
        ).catch(() => {});

        return res.json({
          id: "img_" + crypto.randomBytes(10).toString("hex"),
          object: "image.generation",
          created: Math.floor(Date.now() / 1000),
          model: spec.publicId,
          data: [
            {
              b64_json: b64Image,
              data_url: `data:${mimeType};base64,${b64Image}`,
              mime_type: mimeType,
              aspect_ratio: safeRatio,
            },
          ],
        });
      } catch (err: any) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/images/generations",
            mediaType: "image",
            statusCode: 503,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "image_generation_failed",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          503,
          "Adi Imagen 1.0 generation failed temporarily.",
          "image_generation_failed",
          "server_error"
        );
      }
    }
  );

  // =========================================================================
  // 7. VOICE & AUDIO GENERATION GATEWAY (/api/v1/audio/generations)
  // =========================================================================
  router.post(
    "/api/v1/audio/generations",
    requireAstraApiKey("/api/v1/audio/generations", (req) => String(req.body?.model || "adi-astra-1.0-tts")),
    async (req: any, res: express.Response) => {
      const startedAt = Date.now();
      const keyRecord: StoredApiKey = req.apiKeyRecord;
      const requestedModel = String(req.body?.model || "adi-astra-1.0-tts").trim();
      const spec = getAdiAstraModelByPublicId(requestedModel);

      if (!spec || (spec.publicId !== "adi-astra-1.0-tts" && spec.publicId !== "adi-astra-1.0-voice")) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: requestedModel,
            endpoint: "/api/v1/audio/generations",
            mediaType: "tts",
            statusCode: 400,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "invalid_audio_model",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          400,
          `Model "${requestedModel}" is not an Adi Astra audio generation model. Use "adi-astra-1.0-tts" or "adi-astra-1.0-voice".`,
          "invalid_audio_model",
          "invalid_request_error"
        );
      }

      const rawText = typeof req.body?.input === "string" ? req.body.input : req.body?.text;
      const cleanText = typeof rawText === "string" ? rawText.trim() : "";
      if (!cleanText) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/audio/generations",
            mediaType: "tts",
            statusCode: 400,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "missing_input",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(res, 400, "input (or text) is required for speech synthesis.", "missing_input", "invalid_request_error");
      }

      try {
        const canonicalVoice = deps.resolveCanonicalAdiVoice(req.body?.voice);
        const profile = deps.adiVoiceProfiles[canonicalVoice] || deps.adiVoiceProfiles["Nova"];
        const language = typeof req.body?.language === "string" ? req.body.language.trim() : "English";
        const indianMeta = deps.resolveIndianLanguageMeta(language);
        const styleDirective = indianMeta
          ? `Speak fluently in ${indianMeta.name} (${indianMeta.native}, ${indianMeta.bcp47}) with ${profile.toneHint}.`
          : `Speak clearly in ${language} with ${profile.toneHint}.`;

        let base64Audio = "";
        let mimeType = "audio/wav";
        const ttsModels = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
        let lastTtsErr: any = null;
        let lastTtsModel = "";

        for (const mId of ttsModels) {
          try {
            const client = deps.getLiveAI("v1beta");
            const resp: any = await client.models.generateContent({
              model: mId,
              contents: [{ role: "user", parts: [{ text: cleanText.slice(0, 3500), speechMetadata: { style: styleDirective } } as any] }],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: profile.modelName },
                  },
                },
              } as any,
            });
            const audioPart = resp?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data);
            if (audioPart?.inlineData?.data) {
              base64Audio = audioPart.inlineData.data;
              mimeType = audioPart.inlineData.mimeType || "audio/wav";
              break;
            }
          } catch (ttsErr: any) {
            lastTtsErr = ttsErr;
            lastTtsModel = mId;
          }
        }

        if (!base64Audio) {
          const detail = lastTtsErr?.message || "TTS synthesis returned no audio data.";
          throw new Error(lastTtsModel ? `[${lastTtsModel}] ${detail}` : detail);
        }

        const estInputTokens = Math.max(1, Math.ceil(cleanText.length / 4));
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/audio/generations",
            mediaType: "tts",
            inputTokens: estInputTokens,
            statusCode: 200,
            success: true,
            latencyMs: Date.now() - startedAt,
          },
          deps.dbAdmin
        ).catch(() => {});

        return res.json({
          id: "aud_" + crypto.randomBytes(10).toString("hex"),
          object: "audio.generation",
          created: Math.floor(Date.now() / 1000),
          model: spec.publicId,
          voice: profile.adiName,
          language,
          audio_base64: base64Audio,
          mime_type: mimeType,
        });
      } catch (err: any) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/audio/generations",
            mediaType: "tts",
            statusCode: 503,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "audio_generation_failed",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          503,
          `Audio synthesis failed (${spec.publicId}): ${err?.message || "temporarily unavailable"}`,
          "audio_generation_failed",
          "server_error"
        );
      }
    }
  );

  // =========================================================================
  // 8. SPEECH-TO-TEXT TRANSCRIPTION GATEWAY (/api/v1/audio/transcriptions)
  // =========================================================================
  router.post(
    "/api/v1/audio/transcriptions",
    requireAstraApiKey("/api/v1/audio/transcriptions", (req) => String(req.body?.model || "adi-astra-1.0-stt")),
    async (req: any, res: express.Response) => {
      const startedAt = Date.now();
      const keyRecord: StoredApiKey = req.apiKeyRecord;
      const requestedModel = String(req.body?.model || "adi-astra-1.0-stt").trim();
      const spec = getAdiAstraModelByPublicId(requestedModel);

      if (!spec || (spec.publicId !== "adi-astra-1.0-stt" && spec.publicId !== "adi-astra-1.0-voice")) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: requestedModel,
            endpoint: "/api/v1/audio/transcriptions",
            mediaType: "stt",
            statusCode: 400,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "invalid_stt_model",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          400,
          `Model "${requestedModel}" is not an Adi Astra transcription model. Use "adi-astra-1.0-stt".`,
          "invalid_stt_model",
          "invalid_request_error"
        );
      }

      const rawAudio = String(req.body?.audio_base64 || req.body?.audio || "").trim();
      if (!rawAudio) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/audio/transcriptions",
            mediaType: "stt",
            statusCode: 400,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "missing_audio",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          400,
          "audio_base64 (base64 encoded audio or data URL) is required.",
          "missing_audio",
          "invalid_request_error"
        );
      }

      let cleanBase64 = rawAudio;
      let mimeType = String(req.body?.mime_type || "audio/wav").trim();
      if (rawAudio.startsWith("data:") && rawAudio.includes(",")) {
        const [meta, b64] = rawAudio.split(",", 2);
        cleanBase64 = b64;
        const m = meta.match(/^data:([^;]+);base64/i);
        if (m?.[1]) mimeType = m[1];
      }

      // If caller supplies raw L16/PCM (e.g., direct TTS output), wrap in a standard 44-byte RIFF WAV header
      const rawBuf = Buffer.from(cleanBase64, "base64");
      const isRawPcm =
        /pcm|l16/i.test(mimeType) ||
        (mimeType.toLowerCase().includes("wav") && rawBuf.slice(0, 4).toString("ascii") !== "RIFF");
      if (isRawPcm && rawBuf.length > 0) {
        const rateMatch = mimeType.match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) || 24000 : 24000;
        const wavHeader = Buffer.alloc(44);
        wavHeader.write("RIFF", 0);
        wavHeader.writeUInt32LE(36 + rawBuf.length, 4);
        wavHeader.write("WAVE", 8);
        wavHeader.write("fmt ", 12);
        wavHeader.writeUInt32LE(16, 16);
        wavHeader.writeUInt16LE(1, 20);
        wavHeader.writeUInt16LE(1, 22);
        wavHeader.writeUInt32LE(sampleRate, 24);
        wavHeader.writeUInt32LE(sampleRate * 2, 28);
        wavHeader.writeUInt16LE(2, 32);
        wavHeader.writeUInt16LE(16, 34);
        wavHeader.write("data", 36);
        wavHeader.writeUInt32LE(rawBuf.length, 40);
        cleanBase64 = Buffer.concat([wavHeader, rawBuf]).toString("base64");
        mimeType = "audio/wav";
      }

      const language = typeof req.body?.language === "string" ? req.body.language.trim() : "auto";

      try {
        const ai = deps.getAI();
        const promptText =
          language !== "auto" && language
            ? `Transcribe the spoken audio accurately in ${language}. Return only the verbatim transcript without commentary.`
            : `Transcribe the spoken audio accurately in its spoken language. Return only the verbatim transcript without commentary.`;

        let response: any = null;
        let lastSttErr: any = null;
        let lastSttModel = "";
        for (const candidateModel of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"]) {
          try {
            response = await ai.models.generateContent({
              model: candidateModel,
              contents: [
                {
                  role: "user",
                  parts: [
                    { inlineData: { data: cleanBase64, mimeType } },
                    { text: promptText },
                  ],
                },
              ],
            });
            if (response?.text !== undefined) break;
          } catch (sttErr: any) {
            lastSttErr = sttErr;
            lastSttModel = candidateModel;
          }
        }

        if (!response) {
          const detail = lastSttErr?.message || "Transcription service unavailable";
          throw new Error(lastSttModel ? `[${lastSttModel}] ${detail}` : detail);
        }

        const transcriptText = String(response.text || "").trim();
        const inputTokens = response?.usageMetadata?.promptTokenCount || 0;
        const outputTokens =
          response?.usageMetadata?.candidatesTokenCount || Math.max(1, Math.ceil(transcriptText.length / 4));

        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/audio/transcriptions",
            mediaType: "stt",
            inputTokens,
            outputTokens,
            statusCode: 200,
            success: true,
            latencyMs: Date.now() - startedAt,
          },
          deps.dbAdmin
        ).catch(() => {});

        return res.json({
          id: "stt_" + crypto.randomBytes(10).toString("hex"),
          object: "audio.transcription",
          created: Math.floor(Date.now() / 1000),
          model: spec.publicId,
          language,
          text: transcriptText,
        });
      } catch (err: any) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: spec.publicId,
            endpoint: "/api/v1/audio/transcriptions",
            mediaType: "stt",
            statusCode: 503,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "transcription_failed",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(
          res,
          503,
          `Speech transcription failed (${spec.publicId}): ${err?.message || "temporarily unavailable"}`,
          "transcription_failed",
          "server_error"
        );
      }
    }
  );

  // =========================================================================
  // 9. UNIFIED ADI TOOLS API GATEWAY (/api/v1/tools & /api/v1/tools/:toolName/invoke)
  // =========================================================================
  router.get(
    "/api/v1/tools",
    requireAstraApiKey("/api/v1/tools"),
    async (req: any, res: express.Response) => {
      const startedAt = Date.now();
      const keyRecord: StoredApiKey = req.apiKeyRecord;
      try {
        const registry = createUserScopedRegistry(keyRecord.user_id);
        const ctx: AuteToolContext = {
          userId: keyRecord.user_id,
          isAuthenticated: true,
          grantedPermissions: [
            "public:read",
            "web:search",
            "web:fetch",
            "workspace:read",
            "workspace:write",
            "plugin:read",
            "plugin:write",
            "plugin:send",
          ],
        };
        const tools = await registry.describeForContext(ctx);
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: "tools-catalog",
            endpoint: "/api/v1/tools",
            mediaType: "text",
            statusCode: 200,
            success: true,
            latencyMs: Date.now() - startedAt,
          },
          deps.dbAdmin
        ).catch(() => {});
        return res.json({
          object: "list",
          count: tools.length,
          data: tools,
        });
      } catch (err: any) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: "tools-catalog",
            endpoint: "/api/v1/tools",
            mediaType: "text",
            statusCode: 500,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "tools_list_failed",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(res, 500, err?.message || "Failed to list tools.", "tools_list_failed", "server_error");
      }
    }
  );

  router.post(
    "/api/v1/tools/:toolName/invoke",
    requireAstraApiKey("/api/v1/tools/invoke"),
    async (req: any, res: express.Response) => {
      const startedAt = Date.now();
      const keyRecord: StoredApiKey = req.apiKeyRecord;
      const toolName = String(req.params.toolName || "").trim();
      const args = (req.body?.args && typeof req.body.args === "object" ? req.body.args : req.body?.arguments) || {};
      const confirmationToken =
        typeof req.body?.confirmationToken === "string" ? req.body.confirmationToken : undefined;

      try {
        const registry = createUserScopedRegistry(keyRecord.user_id);
        const engine = new ToolExecutionEngine(registry);
        const confirmationTokens = new Set<string>();
        if (confirmationToken) confirmationTokens.add(confirmationToken);

        const ctx: AuteToolContext = {
          userId: keyRecord.user_id,
          isAuthenticated: true,
          grantedPermissions: [
            "public:read",
            "web:search",
            "web:fetch",
            "workspace:read",
            "workspace:write",
            "plugin:read",
            "plugin:write",
            "plugin:send",
          ],
          confirmationTokens,
        };

        const result = await engine.execute({
          toolNameOrId: toolName,
          args,
          ctx,
          confirmationToken,
        });

        const statusCode = result.success
          ? 200
          : result.errorCode === "TOOL_NOT_FOUND"
          ? 404
          : result.errorCode === "CONFIRMATION_REQUIRED"
          ? 409
          : result.errorCode === "PERMISSION_DENIED" || result.errorCode === "AUTH_REQUIRED"
          ? 403
          : 400;

        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: `tool:${toolName}`,
            endpoint: "/api/v1/tools/invoke",
            mediaType: "text",
            statusCode,
            success: result.success,
            latencyMs: Date.now() - startedAt,
            errorCode: result.errorCode,
          },
          deps.dbAdmin
        ).catch(() => {});

        return res.status(statusCode).json({
          object: "tool.invocation",
          tool: toolName,
          ...result,
        });
      } catch (err: any) {
        await recordApiUsage(
          {
            apiKeyId: keyRecord.id,
            userId: keyRecord.user_id,
            modelId: `tool:${toolName}`,
            endpoint: "/api/v1/tools/invoke",
            mediaType: "text",
            statusCode: 500,
            success: false,
            latencyMs: Date.now() - startedAt,
            errorCode: "tool_invocation_error",
          },
          deps.dbAdmin
        ).catch(() => {});
        return sendGatewayError(res, 500, err?.message || "Tool invocation failed.", "tool_invocation_error", "server_error");
      }
    }
  );

  return router;
}
