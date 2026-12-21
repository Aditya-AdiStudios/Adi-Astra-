import crypto from "crypto";
import { Router } from "express";
import { sanitizeGeminiFunctionDeclarations } from "../aute/adapters/providerAdapters.js";
import {
  ALL_ROBUST_FALLBACK_MODELS,
  CONTINUITY_RESCUE_MODELS,
  type GeminiKeyEntry,
  getAIForKey,
  isInvalidApiKeyError,
  isKeyFailoverWorthyError,
  isModelExhausted,
  markModelCooldownFromError,
  markModelExhausted,
  recordModelRuntimeOutcome,
  resolveGeminiKeyPool,
  sortModelsByHealthAndCooldown,
  tryServerPuterFallback,
} from "../core/aiClients.js";
import { optionalApiKey } from "../core/expressFactory.js";
import {
  buildTelemetrySummary,
  classifyUpstreamError,
  createRequestTelemetry,
  initSseResponse,
  recordTelemetryChunk,
  sendSseEvent,
  sendSseKeepalive,
} from "../core/streamHelpers.js";
import { mergeContinuationText } from "../../utils/sseParser.js";
import {
  appendSearchContextToContents,
  extractLatestUserText,
  isSearchQuotaExhausted,
  markSearchQuotaExhausted,
  performLiveWebSearch,
} from "../core/webSearch.js";
import { MODEL_NOT_FOUND_COOLDOWN_MS } from "../config/limits.js";

interface ContentsMediaInfo {
  hasVideo: boolean;
  hasImage: boolean;
  hasAudio: boolean;
  hasFile: boolean;
  hasAnyMedia: boolean;
}

function inspectContentsMedia(contents: any): ContentsMediaInfo {
  const info: ContentsMediaInfo = {
    hasVideo: false,
    hasImage: false,
    hasAudio: false,
    hasFile: false,
    hasAnyMedia: false,
  };
  if (!contents) return info;

  const visitParts = (parts: any) => {
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      const mime = String(
        part.inlineData?.mimeType || part.fileData?.mimeType || ""
      ).toLowerCase();
      if (!mime) {
        if (part.inlineData || part.fileData) {
          info.hasFile = true;
          info.hasAnyMedia = true;
        }
        continue;
      }
      if (mime.startsWith("video/")) {
        info.hasVideo = true;
        info.hasAnyMedia = true;
      } else if (mime.startsWith("image/")) {
        info.hasImage = true;
        info.hasAnyMedia = true;
      } else if (mime.startsWith("audio/")) {
        info.hasAudio = true;
        info.hasAnyMedia = true;
      } else {
        info.hasFile = true;
        info.hasAnyMedia = true;
      }
    }
  };

  if (Array.isArray(contents)) {
    for (const item of contents) {
      if (item && typeof item === "object" && Array.isArray(item.parts)) {
        visitParts(item.parts);
      } else if (item && typeof item === "object" && (item.inlineData || item.fileData)) {
        visitParts([item]);
      }
    }
  } else if (typeof contents === "object" && Array.isArray(contents.parts)) {
    visitParts(contents.parts);
  }

  return info;
}

function createLinkedAbortController(parentSignal?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  if (!parentSignal) {
    return { controller, cleanup: () => {} };
  }
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason);
    return { controller, cleanup: () => {} };
  }
  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(parentSignal.reason);
    }
  };
  parentSignal.addEventListener("abort", onParentAbort, { once: true });
  return {
    controller,
    cleanup: () => parentSignal.removeEventListener("abort", onParentAbort),
  };
}

export function createGeminiRoutes(): Router {
  const router = Router();

  router.all("/api/web-search", async (req, res) => {
    try {
      const q = String((req.body && req.body.query) || req.query.q || "").trim();
      if (!q) return res.status(400).json({ success: false, error: "Missing query" });
      const searchRes = await performLiveWebSearch(q);
      return res.json({ success: true, ...searchRes });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Web search error" });
    }
  });

  router.post(["/api/generate", "/api/gemini/generate"], optionalApiKey, async (req, res) => {
    try {
      const {
        prompt,
        contents,
        model = "gemini-3.5-flash-lite",
        candidateModels,
        systemInstruction,
        temperature,
        config,
        strictFamilyOnly = false,
      } = req.body;
      let requestContents = contents || prompt;
      if (!requestContents) return res.status(400).json({ error: "Missing contents or prompt" });

      const keyPool = resolveGeminiKeyPool(req);
      if (keyPool.length === 0) {
        const puterRescue = await tryServerPuterFallback({
          req,
          contents: requestContents,
          systemInstruction,
        });
        if (puterRescue?.text) {
          return res.json({
            success: true,
            text: puterRescue.text,
            model: `puter:${puterRescue.model}`,
            candidates: [],
          });
        }
        return res.status(500).json({
          success: false,
          error:
            "No Gemini API key is configured. Add one in Settings → Adi Engine → Gemini or configure GEMINI_API_KEY on the server.",
        });
      }
      const userKeys = keyPool.filter((k) => k.source === "user");
      const userKeyErrorsByTag = new Map<string, unknown>();
      const getCandidateKeysForModel = (modelId: string): GeminiKeyEntry[] => {
        const allUserInvalid =
          userKeys.length > 0 &&
          userKeys.every((uk) => userKeyErrorsByTag.has(uk.tag) && isInvalidApiKeyError(userKeyErrorsByTag.get(uk.tag)));
        const eligible = allUserInvalid ? userKeys : keyPool;
        return [
          ...eligible.filter((k) => !isModelExhausted(modelId, k.tag)),
          ...eligible.filter((k) => isModelExhausted(modelId, k.tag)),
        ];
      };

      const reqModel = (model || "").toLowerCase();
      let targetModel = "gemini-3.5-flash-lite";
      let fallbackChain =
        Array.isArray(candidateModels) && candidateModels.length > 0
          ? candidateModels.filter((c: string) => c !== "gemini-flash-latest")
          : strictFamilyOnly
          ? []
          : ALL_ROBUST_FALLBACK_MODELS;

      if (model && model.startsWith("gemini-") && model !== "gemini-flash-latest") {
        targetModel = model;
      } else if (reqModel.includes("3.1-pro") || reqModel.includes("pro-preview") || reqModel === "pro") {
        targetModel = "gemini-3-flash-preview";
        if (!candidateModels)
          fallbackChain = strictFamilyOnly
            ? ["gemini-4-hydrogen"]
            : ["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
      } else if (
        reqModel.includes("4-hydrogen") ||
        reqModel.includes("plus") ||
        reqModel === "standard"
      ) {
        targetModel = "gemini-4-hydrogen";
        if (!candidateModels)
          fallbackChain = strictFamilyOnly
            ? ["gemini-3-flash-preview", "gemini-3.5-flash-lite"]
            : ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
      } else if (reqModel.includes("flux")) {
        targetModel = "gemini-3.8-flash";
        if (!candidateModels)
          fallbackChain = strictFamilyOnly
            ? ["gemini-3.7-flash", "gemini-3-flash-preview"]
            : ["gemini-3.7-flash", "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
      } else if (reqModel === "flash" || reqModel.includes("3.1-flash-lite")) {
        targetModel = "gemini-3.1-flash-lite";
        if (!candidateModels)
          fallbackChain = strictFamilyOnly
            ? ["gemini-3.5-flash-lite"]
            : ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"];
      } else if (reqModel.includes("3.5-flash-lite")) {
        targetModel = "gemini-3.5-flash-lite";
        if (!candidateModels)
          fallbackChain = strictFamilyOnly
            ? ["gemini-3.1-flash-lite"]
            : ["gemini-3.1-flash-lite", "gemini-3-flash-preview"];
      } else if (reqModel.includes("codex")) {
        targetModel = "gemini-3-flash-preview";
        if (!candidateModels)
          fallbackChain = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
      }

      const reqConfig: any = { ...(config || {}) };
      if (systemInstruction) reqConfig.systemInstruction = systemInstruction;
      if (temperature !== undefined) reqConfig.temperature = temperature;
      if (Array.isArray(reqConfig.tools)) {
        reqConfig.tools = reqConfig.tools
          .map((t: any) =>
            t && Array.isArray(t.functionDeclarations)
              ? { ...t, functionDeclarations: sanitizeGeminiFunctionDeclarations(t.functionDeclarations) }
              : t
          )
          .filter((t: any) => t && (!Array.isArray(t.functionDeclarations) || t.functionDeclarations.length > 0));
        if (reqConfig.tools.length === 0) delete reqConfig.tools;
      }

      const wantsGoogleSearch = Array.isArray(reqConfig.tools) && reqConfig.tools.some((t: any) => t.googleSearch);
      let webSearchMeta: any = null;

      if (wantsGoogleSearch && isSearchQuotaExhausted()) {
        const rawUserQ = extractLatestUserText(requestContents);
        if (rawUserQ) {
          const liveSearch = await performLiveWebSearch(rawUserQ);
          if (liveSearch.groundingMetadata) {
            webSearchMeta = liveSearch.groundingMetadata;
            requestContents = appendSearchContextToContents(requestContents, liveSearch.contextPromptBlock);
          }
        }
        reqConfig.tools = reqConfig.tools.filter((t: any) => !t.googleSearch);
        if (reqConfig.tools.length === 0) delete reqConfig.tools;
      }

      const rawList = Array.from(
        new Set([targetModel, ...fallbackChain, ...(strictFamilyOnly ? [] : ALL_ROBUST_FALLBACK_MODELS)])
      ).filter((m) => m !== "gemini-flash-latest");
      const modelsToTry = sortModelsByHealthAndCooldown(rawList, keyPool);

      let response: any;
      let lastErr: any;
      const attemptErrors: Array<{ model: string; error: string }> = [];
      let switchedToLiveSearch = false;

      for (let idx = 0; idx < modelsToTry.length; idx++) {
        const m = modelsToTry[idx];
        const currentConfig: any = { ...reqConfig };
        const rescueThinking = currentConfig.rescueThinkingLevel;
        delete currentConfig.rescueThinkingLevel;
        if (m === "gemini-3.1-flash-lite" && rescueThinking) {
          currentConfig.thinkingConfig = {
            ...(currentConfig.thinkingConfig || {}),
            thinkingLevel: String(rescueThinking).toUpperCase(),
          };
        }
        const supportsThinking = m.includes("pro-preview") || m.includes("flash") || m.includes("gemini-4");
        if (!supportsThinking && currentConfig.thinkingConfig) {
          delete currentConfig.thinkingConfig;
        } else if (m.includes("gemini-4-hydrogen") && String(model || "").toLowerCase().includes("pro")) {
          currentConfig.thinkingConfig = { ...(currentConfig.thinkingConfig || {}), thinkingLevel: "XHIGH" };
        } else if (currentConfig.thinkingConfig?.thinkingLevel) {
          const lvlNorm = String(currentConfig.thinkingConfig.thinkingLevel).toUpperCase();
          if (lvlNorm === "XHIGH" && !m.includes("gemini-4-hydrogen")) {
            currentConfig.thinkingConfig = { ...currentConfig.thinkingConfig, thinkingLevel: "HIGH" };
          } else if (lvlNorm === "MINIMAL" && m.includes("gemini-4")) {
            currentConfig.thinkingConfig = { ...currentConfig.thinkingConfig, thinkingLevel: "LOW" };
          }
        }
        if (m.includes("gemini-4")) {
          delete currentConfig.temperature;
          delete currentConfig.topP;
          delete currentConfig.topK;
          delete currentConfig.candidateCount;
          if (currentConfig.thinkingConfig) {
            const { thinkingBudget: _omitBudget, ...restThinking } = currentConfig.thinkingConfig;
            currentConfig.thinkingConfig = restThinking;
          }
        }
        const hasSearch = Array.isArray(currentConfig.tools) && currentConfig.tools.some((t: any) => t.googleSearch);
        const isFastVerified =
          m === "gemini-3.5-flash-lite" ||
          m === "gemini-3.1-flash-lite" ||
          m === "gemini-3-flash-preview" ||
          m === "gemini-3.7-flash" ||
          m === "gemini-3.8-flash";
        const isLegacyFlashAlias = m.includes("3.6-flash");
        const isPlusOrPro = m.includes("gemini-4") || m.includes("pro-preview");
        const genLvl = String(currentConfig.thinkingConfig?.thinkingLevel || "").toUpperCase();
        const isGenDeep = genLvl === "XHIGH" || genLvl === "HIGH" || genLvl === "MEDIUM";
        const requestMedia = inspectContentsMedia(requestContents);
        const perModelTimeoutMs = isLegacyFlashAlias
          ? 4500
          : requestMedia.hasVideo
          ? isFastVerified
            ? 32000
            : 38000
          : requestMedia.hasImage || requestMedia.hasAudio || requestMedia.hasFile
          ? isFastVerified
            ? 20000
            : 24000
          : hasSearch
          ? isPlusOrPro
            ? 16000
            : 12000
          : isFastVerified
          ? 22000
          : isGenDeep
          ? 20000
          : isPlusOrPro
          ? 14000
          : 10000;

        let restartForLiveSearch = false;
        const keysForModel = getCandidateKeysForModel(m);
        for (let kIdx = 0; kIdx < keysForModel.length; kIdx++) {
          const keyEntry = keysForModel[kIdx];
          const attemptAbort = new AbortController();
          let attemptTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
          try {
            response = await Promise.race([
              getAIForKey(keyEntry.key).models.generateContent({
                model: m,
                contents: requestContents,
                config: { ...currentConfig, abortSignal: attemptAbort.signal },
              }),
              new Promise((_, reject) => {
                attemptTimeoutHandle = setTimeout(() => {
                  attemptAbort.abort();
                  reject(new Error(`Timeout after ${perModelTimeoutMs}ms`));
                }, perModelTimeoutMs);
              }),
            ]);
            targetModel = m;
            break;
          } catch (e: any) {
            lastErr = e;
            if (keyEntry.source === "user") {
              userKeyErrorsByTag.set(keyEntry.tag, e);
            }
            const msg = e.message || String(e || "");
            attemptErrors.push({ model: m, error: `[${keyEntry.label}] ${msg.slice(0, 190)}` });

            const hasSearchInReq = Array.isArray(reqConfig.tools) && reqConfig.tools.some((t: any) => t.googleSearch);
            const isSearchErr =
              msg.includes("429") ||
              msg.includes("403") ||
              msg.includes("RESOURCE_EXHAUSTED") ||
              msg.toLowerCase().includes("quota") ||
              msg.includes("PERMISSION_DENIED") ||
              msg.includes("Timeout");
            if (hasSearchInReq && isSearchErr && !switchedToLiveSearch) {
              markSearchQuotaExhausted();
              switchedToLiveSearch = true;
              const rawUserQ = extractLatestUserText(requestContents);
              if (rawUserQ) {
                const liveSearch = await performLiveWebSearch(rawUserQ);
                if (liveSearch.groundingMetadata) {
                  webSearchMeta = liveSearch.groundingMetadata;
                  requestContents = appendSearchContextToContents(requestContents, liveSearch.contextPromptBlock);
                }
              }
              reqConfig.tools = reqConfig.tools.filter((t: any) => !t.googleSearch);
              if (reqConfig.tools.length === 0) delete reqConfig.tools;
              restartForLiveSearch = true;
              break;
            }

            const isQuota =
              msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || /quota/i.test(msg);
            const is503 =
              msg.includes("503") || msg.includes("UNAVAILABLE") || /high demand|overloaded|spike/i.test(msg);
            const isAuth =
              isInvalidApiKeyError(e) ||
              msg.includes("403") ||
              msg.includes("PERMISSION_DENIED") ||
              msg.includes("401");
            const isNotFound = msg.includes("404") || msg.includes("NOT_FOUND");
            const isTimeout = msg.includes("Timeout");

            const reasonTag = isQuota
              ? "quota_429"
              : is503
              ? "high_demand_503"
              : isAuth
              ? "auth"
              : isNotFound
              ? "not_found_404"
              : isTimeout
              ? "timeout"
              : "upstream";

            if (isQuota) {
              markModelExhausted(m, /limit:\s*0\b/i.test(msg) ? 43200000 : 300000, keyEntry.tag);
            } else if (is503) {
              if (keyEntry.source === "env") {
                for (const k of keyPool) {
                  if (k.source === "env") markModelExhausted(m, 90000, k.tag);
                }
              } else {
                markModelExhausted(m, 90000, keyEntry.tag);
              }
            } else if (isAuth) {
              markModelExhausted(m, 300000, keyEntry.tag);
            } else if (isNotFound) {
              for (const k of keyPool) markModelExhausted(m, MODEL_NOT_FOUND_COOLDOWN_MS, k.tag);
            } else if (isTimeout) {
              markModelExhausted(
                m,
                m.includes("3.6-flash") ? 180000 : 30000,
                keyEntry.tag
              );
            }
            console.info(
              `[server.ts /api/gemini/generate] Failover from ${m} (${keyEntry.label}, ${reasonTag}) -> next candidate`
            );

            if ((isQuota || isAuth || (is503 && keyEntry.source === "user")) && kIdx + 1 < keysForModel.length) {
              continue;
            }
            break;
          } finally {
            if (attemptTimeoutHandle) clearTimeout(attemptTimeoutHandle);
          }
        }
        if (response) break;
        if (restartForLiveSearch) {
          idx = -1;
          continue;
        }
      }

      if (!response) {
        const rescuePool = strictFamilyOnly ? modelsToTry : CONTINUITY_RESCUE_MODELS;
        const rescueSet = rescuePool.filter(
          (rm) => !modelsToTry.includes(rm) || attemptErrors.some((ae) => ae.model === rm && !ae.error.includes("429"))
        );
        for (const rm of Array.from(new Set([...rescueSet, ...rescuePool]))) {
          const rescueCfg: any = { ...reqConfig };
          delete rescueCfg.rescueThinkingLevel;
          if (Array.isArray(rescueCfg.tools)) {
            rescueCfg.tools = rescueCfg.tools.filter((t: any) => !t.googleSearch && !t.functionDeclarations);
            if (rescueCfg.tools.length === 0) delete rescueCfg.tools;
          }
          if (rescueCfg.toolConfig) delete rescueCfg.toolConfig;
          if (rm.includes("gemini-4")) {
            delete rescueCfg.temperature;
            delete rescueCfg.topP;
            delete rescueCfg.topK;
            delete rescueCfg.candidateCount;
            if (rescueCfg.thinkingConfig?.thinkingLevel === "MINIMAL") {
              rescueCfg.thinkingConfig = { thinkingLevel: "LOW" };
            }
          } else if (rescueCfg.thinkingConfig?.thinkingLevel === "XHIGH") {
            rescueCfg.thinkingConfig = { ...rescueCfg.thinkingConfig, thinkingLevel: "HIGH" };
          }

          for (const keyEntry of getCandidateKeysForModel(rm)) {
            try {
              response = await Promise.race([
                getAIForKey(keyEntry.key).models.generateContent({
                  model: rm,
                  contents: requestContents,
                  config: rescueCfg,
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error(`Rescue timeout (${rm})`)), 24000)),
              ]);
              if (response?.text) {
                targetModel = rm;
                break;
              }
            } catch (rErr: any) {
              lastErr = rErr;
              if (keyEntry.source === "user") {
                userKeyErrorsByTag.set(keyEntry.tag, rErr);
              }
              attemptErrors.push({ model: rm, error: `[${keyEntry.label}] ${String(rErr?.message || "").slice(0, 140)}` });
              if (!isKeyFailoverWorthyError(rErr) || String(rErr?.message || "").includes("timeout")) {
                break;
              }
            }
          }
          if (response) break;
        }
      }

      if (!response) {
        const allUserKeysInvalid =
          userKeys.length > 0 &&
          userKeys.every((uk) => userKeyErrorsByTag.has(uk.tag) && isInvalidApiKeyError(userKeyErrorsByTag.get(uk.tag)));
        if (allUserKeysInvalid) {
          return res.status(401).json({
            success: false,
            error:
              "Your custom Gemini API key(s) appear invalid or unauthorized. Please check or remove them in Settings → Adi Engine → Gemini.",
            attemptErrors,
          });
        }
        const puterRescue = await tryServerPuterFallback({
          req,
          contents: requestContents,
          systemInstruction: reqConfig.systemInstruction,
        });
        if (puterRescue?.text) {
          return res.json({
            success: true,
            text: puterRescue.text,
            model: `puter:${puterRescue.model}`,
            candidates: [],
          });
        }
        return res.status(503).json({
          success: false,
          error: lastErr?.message || "All Gemini and fallback endpoints are currently busy. Please retry shortly.",
          attemptErrors,
        });
      }

      const finalCandidates = response.candidates || [];
      if (webSearchMeta) {
        if (finalCandidates.length > 0) {
          finalCandidates[0] = { ...finalCandidates[0], groundingMetadata: webSearchMeta };
        } else {
          finalCandidates.push({ groundingMetadata: webSearchMeta });
        }
      }

      res.json({
        success: true,
        text: response.text || "",
        model: targetModel,
        candidates: finalCandidates,
      });
    } catch (error: any) {
      console.error("[/api/gemini/generate error]", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  router.post(["/api/gemini/chat/stream", "/api/gemini/stream"], optionalApiKey, async (req, res) => {
    initSseResponse(res);

    const requestId = `stream_${crypto.randomBytes(6).toString("hex")}`;
    const streamAbortCtrl = new AbortController();
    let isClientDisconnected = false;
    let activeStreamIter: any = null;
    res.on("close", () => {
      if (!res.writableEnded) {
        isClientDisconnected = true;
        streamAbortCtrl.abort();
        try {
          activeStreamIter?.return?.().catch?.(() => {});
        } catch {}
      }
    });

    const sendSSE = (data: any) => {
      if (res.writableEnded || res.destroyed || isClientDisconnected) return;
      sendSseEvent(res, data);
    };

    try {
      const {
        model = "gemini-3.1-flash-lite",
        candidateModels = [],
        targetModels = [],
        strictFamilyOnly = false,
        contents,
        config = {},
      } = req.body;

      if (!contents) {
        sendSSE({ type: "error", status: 400, error: "Missing contents in request" });
        return res.end();
      }

      const telemetry = createRequestTelemetry(requestId, model);

      const keyPool = resolveGeminiKeyPool(req);
      if (keyPool.length === 0) {
        const puterStreamed = await tryServerPuterFallback({
          req,
          contents,
          systemInstruction: config?.systemInstruction,
          onChunk: (chunkText, puterModelName) => {
            if (!isClientDisconnected && !res.writableEnded) {
              recordTelemetryChunk(telemetry, chunkText.length);
              sendSSE({ type: "chunk", text: chunkText, model: `puter:${puterModelName}` });
            }
          },
        });
        if (puterStreamed?.text) {
          sendSSE({ type: "switched", from: model, to: `puter:${puterStreamed.model}` });
          sendSSE({
            type: "done",
            model: `puter:${puterStreamed.model}`,
            finishReason: "STOP",
            truncated: false,
            meta: buildTelemetrySummary(telemetry),
          });
          return res.end();
        }
        sendSSE({
          type: "error",
          status: 500,
          error:
            "No Gemini API key is configured. Add one in Settings → Adi Engine → Gemini or configure GEMINI_API_KEY on the server.",
        });
        return res.end();
      }
      const userKeys = keyPool.filter((k) => k.source === "user");
      const userKeyErrorsByTag = new Map<string, unknown>();
      let activeKeyEntry: GeminiKeyEntry | null = null;
      const getCandidateKeysForModel = (modelId: string, preferEntry?: GeminiKeyEntry | null): GeminiKeyEntry[] => {
        const allUserInvalid =
          userKeys.length > 0 &&
          userKeys.every((uk) => userKeyErrorsByTag.has(uk.tag) && isInvalidApiKeyError(userKeyErrorsByTag.get(uk.tag)));
        const eligible = allUserInvalid ? userKeys : keyPool;
        const ordered = [
          ...eligible.filter((k) => !isModelExhausted(modelId, k.tag)),
          ...eligible.filter((k) => isModelExhausted(modelId, k.tag)),
        ];
        if (preferEntry && eligible.some((k) => k.tag === preferEntry.tag)) {
          return [preferEntry, ...ordered.filter((k) => k.tag !== preferEntry.tag)];
        }
        return ordered;
      };

      const inputCandidates = targetModels.length > 0 ? targetModels : candidateModels;
      const rawList = Array.from(
        new Set([
          model,
          ...(Array.isArray(inputCandidates) ? inputCandidates : []),
          ...(strictFamilyOnly ? [] : ALL_ROBUST_FALLBACK_MODELS),
        ])
      ).filter((m) => m && m !== "gemini-flash-latest");
      const modelsToTry = sortModelsByHealthAndCooldown(rawList, keyPool);

      let streamIterator: any = null;
      let firstChunk: any = null;
      let isFirstChunkDone = false;
      let selectedModel = model;
      let lastError: any = null;
      let effectiveContents = contents;
      let liveSearchGroundingMeta: any = null;
      let switchedToLiveSearch = false;

      const sanitizedConfig = { ...config };
      if (sanitizedConfig.maxOutputTokens && sanitizedConfig.maxOutputTokens > 65536) {
        sanitizedConfig.maxOutputTokens = 65536;
      }
      if (Array.isArray(sanitizedConfig.tools)) {
        sanitizedConfig.tools = sanitizedConfig.tools
          .map((t: any) =>
            t && Array.isArray(t.functionDeclarations)
              ? { ...t, functionDeclarations: sanitizeGeminiFunctionDeclarations(t.functionDeclarations) }
              : t
          )
          .filter((t: any) => t && (!Array.isArray(t.functionDeclarations) || t.functionDeclarations.length > 0));
        if (sanitizedConfig.tools.length === 0) delete sanitizedConfig.tools;
      }

      const normalizeConfigForModel = (modelName: string, baseCfg: any) => {
        const cfg = { ...baseCfg };
        const rescueThinking = cfg.rescueThinkingLevel;
        delete cfg.rescueThinkingLevel;
        if (modelName === "gemini-3.1-flash-lite" && rescueThinking) {
          cfg.thinkingConfig = {
            ...(cfg.thinkingConfig || {}),
            thinkingLevel: String(rescueThinking).toUpperCase(),
          };
        }
        const supportsThinking =
          modelName.includes("gemini-4") || modelName.includes("pro-preview") || modelName.includes("flash");

        if (!supportsThinking && cfg.thinkingConfig) {
          delete cfg.thinkingConfig;
        } else if (modelName.includes("gemini-4-hydrogen") && String(model || "").toLowerCase().includes("pro")) {
          cfg.thinkingConfig = { ...(cfg.thinkingConfig || {}), thinkingLevel: "XHIGH" };
        } else if (cfg.thinkingConfig?.thinkingLevel) {
          const lvl = String(cfg.thinkingConfig.thinkingLevel).toUpperCase();
          if (lvl === "XHIGH" && !modelName.includes("gemini-4-hydrogen")) {
            cfg.thinkingConfig = {
              ...cfg.thinkingConfig,
              thinkingLevel: "HIGH",
            };
          } else if (lvl === "MINIMAL" && modelName.includes("gemini-4")) {
            cfg.thinkingConfig = { ...cfg.thinkingConfig, thinkingLevel: "LOW" };
          }
        }

        const hasBuiltInTool =
          Array.isArray(cfg.tools) && cfg.tools.some((t: any) => t?.googleSearch || t?.urlContext || t?.googleMaps);
        if (!hasBuiltInTool && cfg.toolConfig?.includeServerSideToolInvocations) {
          const { includeServerSideToolInvocations: _omitServerTool, ...restToolCfg } = cfg.toolConfig;
          if (Object.keys(restToolCfg).length > 0) {
            cfg.toolConfig = restToolCfg;
          } else {
            delete cfg.toolConfig;
          }
        }

        if (modelName.includes("gemini-4")) {
          delete cfg.temperature;
          delete cfg.topP;
          delete cfg.topK;
          delete cfg.candidateCount;
          if (cfg.thinkingConfig) {
            const { thinkingBudget: _omitBudget, ...restThinking } = cfg.thinkingConfig;
            cfg.thinkingConfig = restThinking;
          }
        }
        return cfg;
      };

      const extractChunkText = (chunkObj: any): string => {
        if (!chunkObj) return "";
        if (typeof chunkObj.text === "string" && chunkObj.text.length > 0) {
          return chunkObj.text;
        }
        const parts = chunkObj.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          return parts
            .filter((p: any) => !p?.thought && typeof p?.text === "string")
            .map((p: any) => p.text)
            .join("");
        }
        return "";
      };

      let hasGoogleSearch = Array.isArray(sanitizedConfig.tools) && sanitizedConfig.tools.some((t: any) => t.googleSearch);
      let droppedFuncDeclsForSearch = false;

      if (hasGoogleSearch && isSearchQuotaExhausted()) {
        const rawUserQ = extractLatestUserText(effectiveContents);
        if (rawUserQ) {
          const liveSearch = await performLiveWebSearch(rawUserQ);
          if (liveSearch.groundingMetadata) {
            liveSearchGroundingMeta = liveSearch.groundingMetadata;
            effectiveContents = appendSearchContextToContents(effectiveContents, liveSearch.contextPromptBlock);
            sendSSE({ type: "chunk", text: "", model: selectedModel, groundingMetadata: liveSearchGroundingMeta });
          }
        }
        sanitizedConfig.tools = sanitizedConfig.tools.filter((t: any) => !t.googleSearch);
        if (sanitizedConfig.tools.length === 0) delete sanitizedConfig.tools;
        hasGoogleSearch = false;
        switchedToLiveSearch = true;
      }

      let droppedMaxOutputTokens = false;
      const attemptFailureReasons = new Map<string, "quota" | "503" | "timeout" | "other">();
      const rescueModelsAvailable = strictFamilyOnly
        ? []
        : CONTINUITY_RESCUE_MODELS.filter((rm) => !modelsToTry.includes(rm));
      const isVerifiedFastModel = (name: string) =>
        name === "gemini-3.1-flash-lite" ||
        name === "gemini-3.5-flash-lite" ||
        name === "gemini-3-flash-preview" ||
        name === "gemini-3.7-flash" ||
        name === "gemini-3.8-flash";

      const streamMedia = inspectContentsMedia(effectiveContents);
      const STREAM_WALL_CLOCK_BUDGET_MS = streamMedia.hasVideo ? 60_000 : 48_000;
      const streamWallClockAt = telemetry.startedAt;
      let retryAfterHeaderMs: number | undefined;

      for (let i = 0; i < modelsToTry.length; i++) {
        if (isClientDisconnected || res.writableEnded || streamIterator) break;
        if (Date.now() - streamWallClockAt > STREAM_WALL_CLOCK_BUDGET_MS) break;
        const m = modelsToTry[i];
        const isFinalModel = i === modelsToTry.length - 1;
        let restartOuterForLiveSearch = false;
        const keysForModel = getCandidateKeysForModel(m);

        for (let kIdx = 0; kIdx < keysForModel.length; kIdx++) {
          if (isClientDisconnected || res.writableEnded) break;
          if (Date.now() - streamWallClockAt > STREAM_WALL_CLOCK_BUDGET_MS) break;
          const keyEntry = keysForModel[kIdx];
          const isFinalCandidate = isFinalModel && kIdx === keysForModel.length - 1;
          const hasRemainingFallback = !isFinalCandidate || rescueModelsAvailable.length > 0;
          const attemptStartAt = Date.now();
          const { controller: attemptAbortCtrl, cleanup: cleanupAttemptAbort } =
            createLinkedAbortController(streamAbortCtrl.signal);
          let firstChunkWaitHeartbeat: ReturnType<typeof setInterval> | null = null;
          let firstChunkTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
          try {
            selectedModel = m;
            const currentConfig = normalizeConfigForModel(m, sanitizedConfig);
            currentConfig.abortSignal = attemptAbortCtrl.signal;
            if (droppedMaxOutputTokens && currentConfig.maxOutputTokens !== undefined) {
              delete currentConfig.maxOutputTokens;
            }

            const lvl = String(currentConfig.thinkingConfig?.thinkingLevel || "").toUpperCase();
            const isDeepThinking = lvl === "XHIGH" || lvl === "HIGH";
            const isFlashLite = m.includes("flash-lite");
            const isFlashOrLite = m.includes("flash");
            const isVerified = isVerifiedFastModel(m);
            const firstChunkTimeoutMs = streamMedia.hasVideo
              ? !hasRemainingFallback
                ? 28000
                : 22000
              : streamMedia.hasImage || streamMedia.hasAudio || streamMedia.hasFile
              ? !hasRemainingFallback
                ? 15000
                : isDeepThinking
                ? 15000
                : 11000
              : !hasRemainingFallback
              ? isDeepThinking
                ? 20000
                : hasGoogleSearch
                ? 15000
                : 12000
              : isFlashLite
              ? isDeepThinking
                ? 9500
                : hasGoogleSearch
                ? 6500
                : 3800
              : isVerified
              ? isDeepThinking
                ? 11000
                : hasGoogleSearch
                ? 7500
                : 4500
              : isFlashOrLite
              ? isDeepThinking
                ? 6500
                : hasGoogleSearch
                ? 5500
                : 3600
              : isDeepThinking
              ? 8000
              : hasGoogleSearch
              ? 6500
              : 4800;
            firstChunkWaitHeartbeat = setInterval(() => {
              if (!isClientDisconnected && !res.writableEnded) {
                sendSSE({ type: "heartbeat", model: m });
              }
            }, 2500);
            const firstChunkTimeout = new Promise<never>((_, reject) => {
              firstChunkTimeoutHandle = setTimeout(() => {
                attemptAbortCtrl.abort();
                reject(new Error(`Timeout waiting for model ${m}`));
              }, firstChunkTimeoutMs);
            });
            let iterator: any;
            let firstResult: any;
            try {
              const streamAttempt = (async () => {
                const streamObj = await getAIForKey(keyEntry.key).models.generateContentStream({
                  model: m,
                  contents: effectiveContents,
                  config: currentConfig,
                });
                const iter = streamObj[Symbol.asyncIterator]();
                const first = await iter.next();
                return { iter, first };
              })();
              const resolved = await Promise.race([streamAttempt, firstChunkTimeout]);
              iterator = resolved.iter;
              firstResult = resolved.first;
            } finally {
              if (firstChunkWaitHeartbeat) {
                clearInterval(firstChunkWaitHeartbeat);
                firstChunkWaitHeartbeat = null;
              }
              if (firstChunkTimeoutHandle) {
                clearTimeout(firstChunkTimeoutHandle);
                firstChunkTimeoutHandle = null;
              }
            }

            if (isClientDisconnected) {
              attemptAbortCtrl.abort();
              cleanupAttemptAbort();
              iterator?.return?.().catch?.(() => {});
              break;
            }

            streamIterator = iterator;
            activeStreamIter = iterator;
            firstChunk = firstResult ? firstResult.value : null;
            isFirstChunkDone = !!(firstResult && firstResult.done);
            activeKeyEntry = keyEntry;
            recordModelRuntimeOutcome(m, {
              ok: true,
              latencyMs: Date.now() - attemptStartAt,
              statusCode: 200,
            });

            if (m !== model) {
              telemetry.failovers += 1;
              telemetry.model = m;
              sendSSE({ type: "switched", from: model, to: m });
            }
            break;
          } catch (err: any) {
            if (isClientDisconnected) break;
            lastError = err;
            if (keyEntry.source === "user") {
              userKeyErrorsByTag.set(keyEntry.tag, err);
            }
            const classified = classifyUpstreamError(err);
            if (classified.retryAfterMs) retryAfterHeaderMs = classified.retryAfterMs;
            const errMessage = classified.message;
            const isQuotaErr = classified.category === "rate_limit_429";
            const is503Err = classified.category === "unavailable_503";
            const isNotFoundErr = classified.category === "not_found_404";
            const isAuthErr =
              isInvalidApiKeyError(err) ||
              classified.category === "auth_401" ||
              classified.category === "permission_403";
            const isTimeoutErr = classified.category === "timeout_408";
            const reasonTag: "quota" | "503" | "timeout" | "other" = isQuotaErr
              ? "quota"
              : is503Err || isNotFoundErr
              ? "503"
              : isTimeoutErr
              ? "timeout"
              : "other";
            attemptFailureReasons.set(m, reasonTag);
            recordModelRuntimeOutcome(m, {
              ok: false,
              latencyMs: Date.now() - attemptStartAt,
              statusCode: classified.status,
              errorCategory: classified.category,
            });

            if (!isFinalCandidate) {
              console.info(
                `[server.ts chat/stream] Failover from ${m} (${keyEntry.label}, ${reasonTag}) -> next candidate`
              );
            } else {
              console.info(
                `[server.ts chat/stream] Final streaming candidate ${m} (${keyEntry.label}) stopped (${reasonTag})`
              );
            }

            if (!droppedMaxOutputTokens && /maxOutputTokens|max_output_tokens/i.test(errMessage)) {
              droppedMaxOutputTokens = true;
              kIdx--;
              continue;
            }

            const isQuotaOrTimeout =
              isQuotaErr || classified.category === "permission_403" || isTimeoutErr;
            if (hasGoogleSearch && isQuotaOrTimeout && !switchedToLiveSearch) {
              markSearchQuotaExhausted();
              switchedToLiveSearch = true;
              const rawUserQ = extractLatestUserText(effectiveContents);
              if (rawUserQ) {
                const liveSearch = await performLiveWebSearch(rawUserQ);
                if (liveSearch.groundingMetadata) {
                  liveSearchGroundingMeta = liveSearch.groundingMetadata;
                  effectiveContents = appendSearchContextToContents(effectiveContents, liveSearch.contextPromptBlock);
                  sendSSE({ type: "chunk", text: "", model: selectedModel, groundingMetadata: liveSearchGroundingMeta });
                }
              }
              if (Array.isArray(sanitizedConfig.tools)) {
                sanitizedConfig.tools = sanitizedConfig.tools.filter((t: any) => !t.googleSearch);
                if (sanitizedConfig.tools.length === 0) delete sanitizedConfig.tools;
              }
              hasGoogleSearch = false;
              restartOuterForLiveSearch = true;
              break;
            }

            const verifiedCooldown = isVerifiedFastModel(m) ? 20000 : 180000;
            if (isQuotaErr || is503Err || isNotFoundErr || isTimeoutErr) {
              markModelCooldownFromError(m, err, keyEntry.tag);
            } else if (isAuthErr) {
              markModelExhausted(m, 300000, keyEntry.tag);
            } else if (is503Err) {
              if (keyEntry.source === "env") {
                for (const k of keyPool) {
                  if (k.source === "env") markModelExhausted(m, Math.max(verifiedCooldown, 60000), k.tag);
                }
              }
            }

            const isToolComboErr = /400|INVALID_ARGUMENT|tool|function|Search Grounding/i.test(errMessage);
            if (
              hasGoogleSearch &&
              !droppedFuncDeclsForSearch &&
              isToolComboErr &&
              Array.isArray(sanitizedConfig.tools) &&
              sanitizedConfig.tools.length > 1
            ) {
              sanitizedConfig.tools = sanitizedConfig.tools.filter((t: any) => !t.functionDeclarations);
              droppedFuncDeclsForSearch = true;
              kIdx--;
              continue;
            }

            // Fail fast on genuine 400 INVALID_ARGUMENT client payload errors (unless recovered by stripping tools above)
            if (classified.category === "invalid_request_400") {
              sendSSE({ type: "error", status: 400, nonRetryable: true, error: `400 INVALID_ARGUMENT: ${errMessage.slice(0, 320)}` });
              return res.end();
            }

            if ((isQuotaErr || isAuthErr || (is503Err && keyEntry.source === "user")) && kIdx + 1 < keysForModel.length) {
              continue;
            }
            break;
          } finally {
            if (firstChunkWaitHeartbeat) clearInterval(firstChunkWaitHeartbeat);
            if (firstChunkTimeoutHandle) clearTimeout(firstChunkTimeoutHandle);
            cleanupAttemptAbort();
          }
        }
        if (streamIterator) break;
        if (restartOuterForLiveSearch) {
          i = -1;
          continue;
        }
      }

      if (!streamIterator && !isClientDisconnected && !res.writableEnded) {
        const timeoutCandidates = modelsToTry.filter((cand) => attemptFailureReasons.get(cand) === "timeout");
        const otherNonQuota = modelsToTry.filter((cand) => {
          const r = attemptFailureReasons.get(cand);
          return r !== "quota" && r !== "timeout" && r !== "503";
        });
        const transient503 = modelsToTry.filter((cand) => attemptFailureReasons.get(cand) === "503").slice(0, 1);
        const rescueNotYetTried = strictFamilyOnly
          ? []
          : CONTINUITY_RESCUE_MODELS.filter((rm) => !modelsToTry.includes(rm));
        const retryableHealthy = (strictFamilyOnly ? modelsToTry : CONTINUITY_RESCUE_MODELS).filter(
          (rm) => modelsToTry.includes(rm) && attemptFailureReasons.get(rm) !== "quota"
        );
        const fallbackPassModels = Array.from(
          new Set([...rescueNotYetTried, ...timeoutCandidates, ...otherNonQuota, ...retryableHealthy, ...transient503])
        );

        for (let rIdx = 0; rIdx < fallbackPassModels.length; rIdx++) {
          if (Date.now() - streamWallClockAt > STREAM_WALL_CLOCK_BUDGET_MS) break;
          const m = fallbackPassModels[rIdx];
          if (isClientDisconnected || res.writableEnded || streamIterator) break;
          const rescueKeys = getCandidateKeysForModel(m);
          for (let rkIdx = 0; rkIdx < rescueKeys.length; rkIdx++) {
            const keyEntry = rescueKeys[rkIdx];
            if (isClientDisconnected || res.writableEnded) break;
            const { controller: rescueAbortCtrl, cleanup: cleanupRescueAbort } =
              createLinkedAbortController(streamAbortCtrl.signal);
            let rescueHeartbeat: ReturnType<typeof setInterval> | null = null;
            let rescueTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
            try {
              const currentConfig = normalizeConfigForModel(m, sanitizedConfig);
              currentConfig.abortSignal = rescueAbortCtrl.signal;
              if (droppedMaxOutputTokens && currentConfig.maxOutputTokens !== undefined) {
                delete currentConfig.maxOutputTokens;
              }
              if (m.includes("flash") && currentConfig.thinkingConfig?.thinkingLevel) {
                const lvlNow = String(currentConfig.thinkingConfig.thinkingLevel).toUpperCase();
                if (lvlNow === "HIGH" || lvlNow === "XHIGH") {
                  currentConfig.thinkingConfig = {
                    ...currentConfig.thinkingConfig,
                    thinkingLevel: m === "gemini-3.1-flash-lite" ? "MEDIUM" : "LOW",
                  };
                }
              }
              if (Array.isArray(currentConfig.tools)) {
                currentConfig.tools = currentConfig.tools.filter((t: any) => !t.googleSearch);
                if (rescueNotYetTried.includes(m)) {
                  currentConfig.tools = currentConfig.tools.filter((t: any) => !t.functionDeclarations);
                }
                if (currentConfig.tools.length === 0) delete currentConfig.tools;
              }
              if (!Array.isArray(currentConfig.tools) || currentConfig.tools.length === 0) {
                delete currentConfig.toolConfig;
              }
              if (!rescueNotYetTried.includes(m)) {
                sendSSE({ type: "heartbeat", model: m });
              }
              const rescueFirstChunkMs = streamMedia.hasVideo
                ? 24000
                : streamMedia.hasImage || streamMedia.hasAudio || streamMedia.hasFile
                ? 14000
                : rIdx === fallbackPassModels.length - 1 && rkIdx === rescueKeys.length - 1
                ? 12000
                : isVerifiedFastModel(m)
                ? 7500
                : 4500;
              rescueHeartbeat = setInterval(() => {
                if (!isClientDisconnected && !res.writableEnded) {
                  sendSSE({ type: "heartbeat", model: m });
                }
              }, 2500);
              const rescueTimeoutPromise = new Promise<never>((_, reject) => {
                rescueTimeoutHandle = setTimeout(() => {
                  rescueAbortCtrl.abort();
                  reject(new Error(`Rescue stream timeout for ${m}`));
                }, rescueFirstChunkMs);
              });
              const rescueAttempt = (async () => {
                const streamObj = await getAIForKey(keyEntry.key).models.generateContentStream({
                  model: m,
                  contents: effectiveContents,
                  config: currentConfig,
                });
                const iter = streamObj[Symbol.asyncIterator]();
                const first = await iter.next();
                return { iter, first };
              })();
              const resolvedRescue = (await Promise.race([rescueAttempt, rescueTimeoutPromise])) as any;
              streamIterator = resolvedRescue.iter;
              activeStreamIter = resolvedRescue.iter;
              firstChunk = resolvedRescue.first ? resolvedRescue.first.value : null;
              isFirstChunkDone = !!(resolvedRescue.first && resolvedRescue.first.done);
              selectedModel = m;
              activeKeyEntry = keyEntry;
              if (m !== model) {
                telemetry.failovers += 1;
                telemetry.model = m;
                sendSSE({ type: "switched", from: model, to: m });
              }
              break;
            } catch (e: any) {
              lastError = e;
              if (keyEntry.source === "user") {
                userKeyErrorsByTag.set(keyEntry.tag, e);
              }
              const fallbackReason = String(e?.message || "");
              markModelCooldownFromError(m, e, keyEntry.tag);
              console.info(
                `[server.ts chat/stream] Continuity rescue skipped for ${m} (${keyEntry.label}):`,
                fallbackReason.slice(0, 100)
              );
              if (!isKeyFailoverWorthyError(e) || fallbackReason.includes("timeout")) {
                break;
              }
            } finally {
              if (rescueHeartbeat) clearInterval(rescueHeartbeat);
              if (rescueTimeoutHandle) clearTimeout(rescueTimeoutHandle);
              cleanupRescueAbort();
            }
          }
          if (streamIterator) break;
        }

        if (!streamIterator && !isClientDisconnected && !res.writableEnded) {
          const allUserKeysInvalid =
            userKeys.length > 0 &&
            userKeys.every((uk) => userKeyErrorsByTag.has(uk.tag) && isInvalidApiKeyError(userKeyErrorsByTag.get(uk.tag)));
          if (allUserKeysInvalid) {
            sendSSE({
              type: "error",
              status: 401,
              nonRetryable: true,
              error:
                "Your custom Gemini API key(s) appear invalid or unauthorized. Please check or remove them in Settings → Adi Engine → Gemini.",
            });
            return res.end();
          }

          if (!isClientDisconnected && !res.writableEnded) {
            sendSSE({ type: "heartbeat", model: "puter-rescue" });
            const puterStreamed = await tryServerPuterFallback({
              req,
              contents: effectiveContents,
              systemInstruction: sanitizedConfig.systemInstruction,
              onChunk: (chunkText, puterModelName) => {
                if (!isClientDisconnected && !res.writableEnded) {
                  recordTelemetryChunk(telemetry, chunkText.length);
                  sendSSE({ type: "chunk", text: chunkText, model: `puter:${puterModelName}` });
                }
              },
            });
            if (puterStreamed?.text) {
              sendSSE({ type: "switched", from: model, to: `puter:${puterStreamed.model}` });
              sendSSE({
                type: "done",
                model: `puter:${puterStreamed.model}`,
                finishReason: "STOP",
                truncated: false,
                meta: buildTelemetrySummary(telemetry),
              });
              return res.end();
            }
          }

          const any503OrTimeout = Array.from(attemptFailureReasons.values()).some((r) => r === "503" || r === "timeout");
          const anyQuota = Array.from(attemptFailureReasons.values()).some((r) => r === "quota");
          const rawLastMsg = typeof lastError?.message === "string" ? lastError.message : "";
          const isBadRequest =
            !any503OrTimeout && !anyQuota && /400|INVALID_ARGUMENT|Invalid JSON|schema|properties/i.test(rawLastMsg);
          const errorNotice = isBadRequest
            ? `400 INVALID_ARGUMENT: ${rawLastMsg.slice(0, 320)}`
            : any503OrTimeout && !anyQuota
            ? "503 UNAVAILABLE: All model endpoints are currently experiencing high demand."
            : anyQuota
            ? "429 RESOURCE_EXHAUSTED: Quota reached across Gemini endpoints."
            : rawLastMsg
            ? `Upstream model error: ${rawLastMsg.slice(0, 320)}`
            : "502 BAD_GATEWAY: Unable to reach an available model endpoint.";
          const errorStatus = isBadRequest ? 400 : any503OrTimeout && !anyQuota ? 503 : anyQuota ? 429 : 502;
          sendSSE({
            type: "error",
            status: errorStatus,
            ...(retryAfterHeaderMs ? { retryAfterMs: retryAfterHeaderMs } : {}),
            error: errorNotice,
          });
          return res.end();
        }
      }

      let sentAnyText = false;
      let sentFunctionCall = false;
      let accumulatedStreamText = "";
      let lastFinishReason: string | undefined = undefined;
      let streamIterError: any = null;
      let lastKeepaliveAt = Date.now();

      const nextChunkWithKeepalive = async (iter: any, activeModelName: string) => {
        const nextPromise = iter.next();
        let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
        let stallTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          heartbeatTimer = setInterval(() => {
            if (!isClientDisconnected && !res.writableEnded) {
              lastKeepaliveAt = Date.now();
              sendSSE({ type: "heartbeat", model: activeModelName });
            }
          }, 2500);
          const stallPromise = new Promise((_, reject) => {
            stallTimer = setTimeout(() => reject(new Error(`Mid-stream stall timeout for ${activeModelName}`)), 9500);
          });
          return await Promise.race([nextPromise, stallPromise]);
        } finally {
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          if (stallTimer) clearTimeout(stallTimer);
        }
      };

      const consumeStreamPass = async (
        iter: any,
        firstVal: any,
        firstDone: boolean,
        activeModelName: string,
        isContinuationPass = false
      ) => {
        let dedupPending = isContinuationPass;
        const emitChunkIfNeeded = (val: any, extraGrounding?: any) => {
          if (!val || isClientDisconnected || res.writableEnded) return;
          let text = extractChunkText(val);
          const groundingMetadata = val.candidates?.[0]?.groundingMetadata || extraGrounding || null;
          const functionCalls = val.functionCalls || null;
          const rawParts = Array.isArray(val.candidates?.[0]?.content?.parts) ? val.candidates[0].content.parts : null;
          const hasThoughtSig = Boolean(rawParts?.some((p: any) => p?.thoughtSignature));
          const finishReason = val.candidates?.[0]?.finishReason;
          if (finishReason) lastFinishReason = finishReason;
          if (text) {
            if (dedupPending) {
              text = mergeContinuationText(accumulatedStreamText, text);
              if (text.length > 0) dedupPending = false;
            }
            if (text) {
              sentAnyText = true;
              accumulatedStreamText += text;
              recordTelemetryChunk(telemetry, text.length);
            }
          }
          if (functionCalls && functionCalls.length > 0) sentFunctionCall = true;

          if (!text && !groundingMetadata && !(functionCalls && functionCalls.length > 0) && !hasThoughtSig) {
            if (Date.now() - lastKeepaliveAt >= 3000) {
              lastKeepaliveAt = Date.now();
              sendSseKeepalive(res, activeModelName);
            }
            return;
          }

          const payload: any = {
            type: "chunk",
            text,
            model: activeModelName,
          };
          if (groundingMetadata) payload.groundingMetadata = groundingMetadata;
          if (functionCalls && functionCalls.length > 0) {
            payload.functionCalls = functionCalls;
          }
          if ((functionCalls && functionCalls.length > 0) || hasThoughtSig) {
            if (rawParts) payload.modelParts = rawParts;
          }

          sendSSE(payload);
          lastKeepaliveAt = Date.now();
        };

        if (firstVal && !isClientDisconnected && !res.writableEnded) {
          emitChunkIfNeeded(firstVal, liveSearchGroundingMeta);
        }

        if (!firstDone && iter && !isClientDisconnected && !res.writableEnded) {
          try {
            while (true) {
              if (isClientDisconnected || res.writableEnded) break;
              const next = (await nextChunkWithKeepalive(iter, activeModelName)) as any;
              if (next.done) break;
              emitChunkIfNeeded(next.value);
            }
          } catch (iterErr: any) {
            streamIterError = iterErr;
            console.warn("[server.ts chat/stream] Stream iteration exception:", iterErr?.message);
          }
        }
      };

      await consumeStreamPass(streamIterator, firstChunk, isFirstChunkDone, selectedModel, false);

      let continuationAttempt = 0;
      let hadMidwayInterruption = false;
      const hasUnclosedServerCodeFence = () => (accumulatedStreamText.match(/```/g) || []).length % 2 !== 0;
      while (
        !isClientDisconnected &&
        !res.writableEnded &&
        sentAnyText &&
        !sentFunctionCall &&
        (Boolean(streamIterError) || lastFinishReason === "MAX_TOKENS" || hasUnclosedServerCodeFence()) &&
        continuationAttempt < 4 &&
        Date.now() - streamWallClockAt < STREAM_WALL_CLOCK_BUDGET_MS
      ) {
        continuationAttempt++;
        const failedMidway = Boolean(streamIterError);
        const failedModel = selectedModel;
        const unclosedCode = hasUnclosedServerCodeFence();
        if (failedMidway && activeKeyEntry) {
          markModelExhausted(failedModel, 120000, activeKeyEntry.tag);
          recordModelRuntimeOutcome(failedModel, { ok: false, statusCode: 503, errorCategory: "midstream_stall" });
        }
        streamIterError = null;
        lastFinishReason = undefined;

        const baseContentsArray = Array.isArray(effectiveContents)
          ? effectiveContents
          : [{ role: "user", parts: [{ text: String(effectiveContents || "") }] }];

        const continuationContents = [
          ...baseContentsArray,
          { role: "model", parts: [{ text: accumulatedStreamText }] },
          {
            role: "user",
            parts: [
              {
                text: unclosedCode
                  ? "Your previous code block was cut off before completion. Continue immediately from the exact character where you stopped without repeating any earlier text or reopening markdown backticks (```)."
                  : "Your previous response stopped mid-way. Continue immediately from the exact word or line where it stopped without repeating any earlier text or adding preambles.",
              },
            ],
          },
        ];

        const healthyContPool = strictFamilyOnly
          ? Array.from(new Set(modelsToTry))
          : Array.from(new Set([...modelsToTry, ...CONTINUITY_RESCUE_MODELS]));
        const hasAnyHealthyContKey = (m: string) => keyPool.some((k) => !isModelExhausted(m, k.tag));
        const contCandidates = failedMidway
          ? [
              ...healthyContPool.filter((m) => hasAnyHealthyContKey(m)),
              ...healthyContPool.filter((m) => !hasAnyHealthyContKey(m)),
              failedModel,
            ]
          : [selectedModel, ...healthyContPool.filter((m) => m !== selectedModel && hasAnyHealthyContKey(m))];

        let recoveredPass = false;
        for (const cm of Array.from(new Set(contCandidates))) {
          if (isClientDisconnected || res.writableEnded || recoveredPass) break;
          const contKeys = getCandidateKeysForModel(cm, failedMidway ? null : activeKeyEntry);
          for (const contKey of contKeys) {
            if (isClientDisconnected || res.writableEnded) break;
            let contHeartbeat: ReturnType<typeof setInterval> | null = null;
            let contTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
            try {
              const contConfig = normalizeConfigForModel(cm, sanitizedConfig);
              contConfig.abortSignal = streamAbortCtrl.signal;
              if (droppedMaxOutputTokens && contConfig.maxOutputTokens !== undefined) {
                delete contConfig.maxOutputTokens;
              }
              if (Array.isArray(contConfig.tools)) {
                contConfig.tools = contConfig.tools.filter((t: any) => !t.googleSearch);
                if (contConfig.tools.length === 0) delete contConfig.tools;
              }
              if (!Array.isArray(contConfig.tools) || contConfig.tools.length === 0) {
                delete contConfig.toolConfig;
              }
              if (cm.includes("flash") || cm.includes("gemini-4") || cm.includes("pro-preview")) {
                contConfig.thinkingConfig = { thinkingLevel: "LOW" };
              }
              contHeartbeat = setInterval(() => {
                if (!isClientDisconnected && !res.writableEnded) {
                  lastKeepaliveAt = Date.now();
                  sendSSE({ type: "heartbeat", model: cm });
                }
              }, 2500);
              const contTimeoutMs = cm.includes("flash") ? 7500 : 10000;
              const contAttempt = (async () => {
                const contStreamObj = await getAIForKey(contKey.key).models.generateContentStream({
                  model: cm,
                  contents: continuationContents,
                  config: contConfig,
                });
                const iter = contStreamObj[Symbol.asyncIterator]();
                const first = await iter.next();
                return { iter, first };
              })();
              const resolvedCont = (await Promise.race([
                contAttempt,
                new Promise<never>((_, reject) => {
                  contTimeoutHandle = setTimeout(() => reject(new Error(`Continuation timeout for ${cm}`)), contTimeoutMs);
                }),
              ])) as any;
              clearInterval(contHeartbeat);
              contHeartbeat = null;
              if (contTimeoutHandle) {
                clearTimeout(contTimeoutHandle);
                contTimeoutHandle = null;
              }
              activeStreamIter = resolvedCont.iter;
              activeKeyEntry = contKey;
              if (cm !== selectedModel) {
                selectedModel = cm;
                telemetry.failovers += 1;
                telemetry.model = cm;
                sendSSE({ type: "switched", from: failedModel, to: cm });
              }
              await consumeStreamPass(
                resolvedCont.iter,
                resolvedCont.first?.value || null,
                Boolean(resolvedCont.first?.done),
                cm,
                true
              );
              recoveredPass = true;
              break;
            } catch (contErr: any) {
              markModelExhausted(cm, 60000, contKey.tag);
              console.info(
                `[server.ts chat/stream] Continuation switching past ${cm} (${contKey.label}):`,
                contErr?.message?.slice(0, 120)
              );
              if (!isKeyFailoverWorthyError(contErr)) break;
            } finally {
              if (contHeartbeat) clearInterval(contHeartbeat);
              if (contTimeoutHandle) clearTimeout(contTimeoutHandle);
            }
          }
          if (recoveredPass) break;
        }
        if (!recoveredPass) {
          if (failedMidway) hadMidwayInterruption = true;
          break;
        }
      }

      if (!sentAnyText && !sentFunctionCall && !isClientDisconnected && !res.writableEnded) {
        console.warn(
          `[server.ts chat/stream] Stream for ${selectedModel} ended without emitting text; running generateContent recovery...`
        );
        const recoveryModels = Array.from(new Set([selectedModel, ...modelsToTry]));
        for (const rm of recoveryModels) {
          if (isClientDisconnected || res.writableEnded || sentAnyText || sentFunctionCall) break;
          for (const recKey of getCandidateKeysForModel(rm, activeKeyEntry)) {
            if (isClientDisconnected || res.writableEnded) break;
            try {
              const recoveryCfg = normalizeConfigForModel(rm, sanitizedConfig);
              recoveryCfg.abortSignal = streamAbortCtrl.signal;
              if (droppedMaxOutputTokens && recoveryCfg.maxOutputTokens !== undefined) {
                delete recoveryCfg.maxOutputTokens;
              }
              if (hasGoogleSearch && Array.isArray(recoveryCfg.tools) && recoveryCfg.tools.length > 1) {
                recoveryCfg.tools = recoveryCfg.tools.filter((t: any) => !t.functionDeclarations);
              }
              const recoveryRes = (await Promise.race([
                getAIForKey(recKey.key).models.generateContent({
                  model: rm,
                  contents: effectiveContents,
                  config: recoveryCfg,
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Recovery timeout")), 15000)),
              ])) as any;
              const recoveryText = extractChunkText(recoveryRes);
              const recoveryParts = recoveryRes.candidates?.[0]?.content?.parts;
              const recoveryFnCalls = Array.isArray(recoveryParts)
                ? recoveryParts.filter((p: any) => p?.functionCall).map((p: any) => p.functionCall)
                : [];
              const recoveryGrounding = recoveryRes.candidates?.[0]?.groundingMetadata || liveSearchGroundingMeta || null;
              if (recoveryText || recoveryFnCalls.length > 0) {
                selectedModel = rm;
                activeKeyEntry = recKey;
                lastFinishReason = recoveryRes.candidates?.[0]?.finishReason || "STOP";
                const payload: any = { type: "chunk", text: recoveryText || "", model: rm };
                if (recoveryGrounding) payload.groundingMetadata = recoveryGrounding;
                if (recoveryFnCalls.length > 0) {
                  payload.functionCalls = recoveryFnCalls;
                  payload.modelParts = recoveryParts;
                  sentFunctionCall = true;
                }
                recordTelemetryChunk(telemetry, (recoveryText || "").length);
                sendSSE(payload);
                if (recoveryText) sentAnyText = true;
                break;
              }
            } catch (recErr: any) {
              console.warn(
                `[server.ts chat/stream] Recovery failed for ${rm} (${recKey.label}):`,
                recErr?.message?.slice(0, 120)
              );
              if (!isKeyFailoverWorthyError(recErr)) break;
            }
          }
          if (sentAnyText || sentFunctionCall) break;
        }
      }

      if (!res.writableEnded && !isClientDisconnected) {
        sendSSE({
          type: "done",
          model: selectedModel,
          finishReason: lastFinishReason || "STOP",
          truncated: Boolean(streamIterError || hadMidwayInterruption || lastFinishReason === "MAX_TOKENS"),
          meta: buildTelemetrySummary(telemetry),
        });
        res.end();
      }
    } catch (err: any) {
      console.error("[server.ts chat/stream error]", err.message);
      if (!res.writableEnded && !isClientDisconnected) {
        sendSSE({ type: "error", error: err.message });
        res.end();
      }
    }
  });

  router.post("/api/gemini/music", optionalApiKey, async (req, res) => {
    try {
      const { prompt, length = "clip" } = req.body;
      if (!prompt) return res.status(400).json({ error: "Missing prompt" });
      const keyPool = resolveGeminiKeyPool(req);
      if (keyPool.length === 0) {
        return res.status(500).json({
          error:
            "No Gemini API key is configured. Add one in Settings → Adi Engine → Gemini or configure GEMINI_API_KEY on the server.",
        });
      }
      const isFullLength = length === "full_length";
      const model = isFullLength ? "lyria-3-pro-preview" : "lyria-3-clip-preview";

      let audioBase64 = "";
      let mimeType = "audio/wav";
      let lastMusicErr: any = null;

      for (const keyEntry of keyPool) {
        try {
          const musicResponse = await getAIForKey(keyEntry.key).models.generateContentStream({
            model,
            contents: prompt,
          });

          audioBase64 = "";
          for await (const chunk of musicResponse) {
            const parts = chunk.candidates?.[0]?.content?.parts;
            if (!parts) continue;
            for (const part of parts) {
              if (part.inlineData?.data) {
                if (!audioBase64 && part.inlineData.mimeType) {
                  mimeType = part.inlineData.mimeType;
                }
                audioBase64 += part.inlineData.data;
              }
            }
          }
          if (audioBase64) break;
        } catch (musicErr: any) {
          lastMusicErr = musicErr;
          if (!isKeyFailoverWorthyError(musicErr)) {
            throw musicErr;
          }
        }
      }

      if (!audioBase64) {
        if (lastMusicErr) throw lastMusicErr;
        return res.status(500).json({ error: "No music audio was generated" });
      }

      res.json({ success: true, audioBase64, mimeType });
    } catch (err: any) {
      console.error("[/api/gemini/music error]", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
