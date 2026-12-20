import crypto from "crypto";
import { Router } from "express";
import { sanitizeGeminiFunctionDeclarations } from "../aute/adapters/providerAdapters.js";
import {
  getAI,
  getServerPuterCreditsExhaustedUntil,
  initPuter,
  markServerPuterCreditsExhausted,
  recordModelRuntimeOutcome,
  resolveGeminiKeyPool,
  sanitizePromptForImage,
  sortModelsByHealthAndCooldown,
} from "../core/aiClients.js";
import { flushSseResponse, initSseResponse } from "../core/streamHelpers.js";

let puterModelsCache: any[] | null = null;
let puterModelsCacheTime = 0;

export function createPuterRoutes(): Router {
  const router = Router();

  router.get("/api/puter/models", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "true";
      if (!forceRefresh && puterModelsCache && Date.now() - puterModelsCacheTime < 10 * 60 * 1000) {
        return res.json({ success: true, models: puterModelsCache, cached: true });
      }

      const token = req.headers["x-puter-auth-token"] || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      const puter = initPuter(typeof token === "string" ? token : "");
      if (puter?.ai?.listModels) {
        const rawModels = await puter.ai.listModels();
        if (Array.isArray(rawModels) && rawModels.length > 0) {
          puterModelsCache = rawModels;
          puterModelsCacheTime = Date.now();
          return res.json({ success: true, models: rawModels, count: rawModels.length });
        }
      }
      return res.json({ success: true, models: puterModelsCache || [], count: (puterModelsCache || []).length });
    } catch (err: any) {
      console.warn("[Server Puter] listModels notice:", err.message);
      return res.json({ success: true, models: puterModelsCache || [], error: err.message });
    }
  });

  router.post("/api/puter/models/refresh", async (req, res) => {
    try {
      const token =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      const puter = initPuter(typeof token === "string" ? token : "");
      if (puter?.ai?.listModels) {
        const rawModels = await puter.ai.listModels();
        if (Array.isArray(rawModels)) {
          puterModelsCache = rawModels;
          puterModelsCacheTime = Date.now();
          return res.json({ success: true, models: rawModels, count: rawModels.length });
        }
      }
      return res.json({ success: true, models: puterModelsCache || [] });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Failed to refresh models" });
    }
  });

  router.post("/api/puter/test", async (req, res) => {
    try {
      const token =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      if (!token) {
        return res
          .status(400)
          .json({ success: false, error: "No Puter auth token provided. You can obtain your token from puter.com/dashboard" });
      }
      const puter = initPuter(typeof token === "string" ? token : "");
      const response = await puter.ai.chat("Hello from Node.js!");
      return res.json({ success: true, message: response ? response.toString() : "Connected successfully to Puter.js" });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Failed to connect to Puter.js" });
    }
  });

  router.post("/api/puter/chat", async (req, res) => {
    try {
      const clientHeaderToken = req.headers["x-puter-auth-token"] || req.body.token || req.body.puterAuthToken;
      const envToken = process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      const token = clientHeaderToken || envToken;
      const usingServerEnvToken = !clientHeaderToken && Boolean(envToken);
      const { prompt, messages, model, stream, temperature, tools, tool_choice } = req.body;
      const inputContent = messages || prompt || "Hello from Node.js!";

      let puter = null;
      const skipServerPuterForCredits = usingServerEnvToken && Date.now() < getServerPuterCreditsExhaustedUntil();
      if (!skipServerPuterForCredits && token && typeof token === "string" && token.trim().length > 0) {
        try {
          puter = initPuter(token.trim());
        } catch (initErr: any) {
          console.warn("[Server Puter Init notice]:", initErr?.message);
        }
      }

      const chatOptions: any = {};
      if (model && model !== "auto") chatOptions.model = model;
      if (temperature !== undefined) chatOptions.temperature = temperature;
      if (Array.isArray(tools) && tools.length > 0) chatOptions.tools = tools;
      if (tool_choice) chatOptions.tool_choice = tool_choice;

      const hasVisionContent =
        Array.isArray(messages) &&
        messages.some(
          (m: any) =>
            Array.isArray(m?.content) && m.content.some((p: any) => p?.type === "image_url" || p?.type === "file")
        );

      const convertToGeminiFallbackPayload = (rawMsgsInput: any[]) => {
        let geminiSystemInstruction: string | undefined = undefined;
        const geminiContents: Array<{ role: "user" | "model"; parts: Array<any> }> = [];

        for (const m of rawMsgsInput) {
          if (m?.role === "system") {
            const sysText =
              typeof m.content === "string"
                ? m.content.trim()
                : Array.isArray(m.content)
                ? m.content.map((p: any) => p?.text || "").join("\n").trim()
                : "";
            if (sysText) {
              geminiSystemInstruction = geminiSystemInstruction
                ? `${geminiSystemInstruction}\n\n${sysText}`
                : sysText;
            }
            continue;
          }

          const parts: Array<any> = [];
          if (typeof m?.content === "string") {
            if (m.content.trim()) parts.push({ text: m.content });
          } else if (Array.isArray(m?.content)) {
            for (const part of m.content) {
              if (part?.type === "text" && part?.text) {
                parts.push({ text: String(part.text) });
              } else if (part?.type === "image_url" && part?.image_url?.url) {
                const url: string = String(part.image_url.url);
                if (url.startsWith("data:")) {
                  const commaIdx = url.indexOf(",");
                  if (commaIdx !== -1) {
                    const mimeMatch = url.slice(0, commaIdx).match(/data:([^;]+)/i);
                    let mimeType = (mimeMatch ? mimeMatch[1] : "image/jpeg").trim();
                    if (mimeType === "image/jpg") mimeType = "image/jpeg";
                    const data = url.slice(commaIdx + 1);
                    if (data) parts.push({ inlineData: { mimeType, data } });
                  }
                }
              }
            }
          } else if (typeof m === "string" && m.trim()) {
            parts.push({ text: m });
          }

          if (parts.length === 0) continue;

          const role: "user" | "model" = m?.role === "assistant" || m?.role === "model" ? "model" : "user";
          const lastTurn = geminiContents[geminiContents.length - 1];
          if (lastTurn && lastTurn.role === role) {
            lastTurn.parts.push(...parts);
          } else {
            geminiContents.push({ role, parts });
          }
        }

        if (geminiContents.length > 0 && geminiContents[0].role === "model") {
          geminiContents.unshift({ role: "user", parts: [{ text: "Hello" }] });
        }
        if (geminiContents.length === 0) {
          const fallbackPrompt = typeof inputContent === "string" ? inputContent : "Hello";
          geminiContents.push({ role: "user", parts: [{ text: fallbackPrompt }] });
        }

        return { geminiSystemInstruction, geminiContents };
      };

      const convertOpenAiToolsToGeminiDeclarations = (openAiTools: any): any[] => {
        if (!Array.isArray(openAiTools)) return [];
        const rawDecls = openAiTools
          .map((t: any) => {
            const fn = t?.function || t;
            if (!fn?.name) return null;
            return {
              name: String(fn.name),
              description: String(fn.description || fn.name),
              ...(fn.parameters ? { parameters: fn.parameters } : {}),
            };
          })
          .filter(Boolean);
        return sanitizeGeminiFunctionDeclarations(rawDecls);
      };

      const extractNativeToolCalls = (obj: any): any[] => {
        if (!obj || typeof obj !== "object") return [];
        const cands = [
          obj?.tool_calls,
          obj?.message?.tool_calls,
          obj?.result?.message?.tool_calls,
          obj?.choices?.[0]?.message?.tool_calls,
          obj?.choices?.[0]?.delta?.tool_calls,
        ];
        for (const c of cands) {
          if (Array.isArray(c) && c.length > 0) return c;
        }
        return [];
      };

      const geminiFnCallsToOpenAi = (calls: any[]): any[] =>
        (Array.isArray(calls) ? calls : [])
          .filter((fc) => fc && fc.name)
          .map((fc, idx) => ({
            id: fc.id || `call_${crypto.randomBytes(4).toString("hex")}_${idx}`,
            type: "function",
            function: {
              name: fc.name,
              arguments: JSON.stringify(fc.args || {}),
            },
          }));

      const geminiFallbackDecls = convertOpenAiToolsToGeminiDeclarations(tools);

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

        const baseStreamCandidates = hasVisionContent
          ? [
              chatOptions.model && !chatOptions.model.includes("deepseek") && !chatOptions.model.includes("llama")
                ? chatOptions.model
                : "gpt-4o-mini",
              "gpt-4o-mini",
              "gpt-4o",
            ]
          : [
              chatOptions.model || "gpt-4o-mini",
              "gpt-4o-mini",
              "deepseek-chat",
              "meta-llama/llama-3.3-70b-instruct",
              "mistralai/mistral-large-2407",
            ];
        const candidateModels = baseStreamCandidates.filter((m, idx, arr) => m && arr.indexOf(m) === idx);

        let streamSucceeded = false;
        let lastStreamError = "";
        const primaryRequestedPuterModel = candidateModels[0] || "gpt-4o-mini";

        if (puter && puter.ai && typeof puter.ai.chat === "function") {
          for (const candidateModel of candidateModels) {
            if (clientAborted || res.writableEnded) break;
            const currentOptions = { ...chatOptions, stream: true, model: candidateModel };

            try {
              const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error("Puter stream timeout")), hasVisionContent ? 20000 : 7000)
              );
              const streamPromise = puter.ai.chat(inputContent, currentOptions);
              const streamResponse: any = await Promise.race([streamPromise, timeoutPromise]);
              let metaEmitted = false;
              const emitPuterMeta = () => {
                if (metaEmitted || clientAborted || res.writableEnded) return;
                metaEmitted = true;
                const switched = candidateModel !== primaryRequestedPuterModel;
                res.write(
                  `data: ${JSON.stringify({
                    meta: {
                      actualModelUsed: candidateModel,
                      actualEngine: "puter",
                      fallbackTriggered: switched,
                      switchNotice: switched
                        ? `Primary Puter model ${primaryRequestedPuterModel} was unavailable; switched to ${candidateModel}.`
                        : undefined,
                    },
                  })}\n\n`
                );
                flushSseResponse(res);
              };

              if (streamResponse && typeof streamResponse[Symbol.asyncIterator] === "function") {
                for await (const chunk of streamResponse) {
                  if (clientAborted || res.writableEnded) break;
                  const text = chunk?.text || chunk?.message?.content || (typeof chunk === "string" ? chunk : "");
                  const toolCallsChunk = extractNativeToolCalls(chunk);
                  if (toolCallsChunk.length > 0) {
                    emitPuterMeta();
                    res.write(`data: ${JSON.stringify({ tool_calls: toolCallsChunk })}\n\n`);
                    flushSseResponse(res);
                    streamSucceeded = true;
                  }
                  if (text) {
                    emitPuterMeta();
                    res.write(`data: ${JSON.stringify({ text })}\n\n`);
                    flushSseResponse(res);
                    streamSucceeded = true;
                  }
                }
              } else {
                const toolCallsSingle = extractNativeToolCalls(streamResponse);
                if (toolCallsSingle.length > 0) {
                  emitPuterMeta();
                  res.write(`data: ${JSON.stringify({ tool_calls: toolCallsSingle })}\n\n`);
                  flushSseResponse(res);
                  streamSucceeded = true;
                }
                const fallbackText =
                  typeof streamResponse === "string"
                    ? streamResponse
                    : streamResponse?.message?.content || (streamResponse ? streamResponse.toString() : "");
                if (fallbackText && fallbackText !== "[object Object]") {
                  emitPuterMeta();
                  res.write(`data: ${JSON.stringify({ text: fallbackText })}\n\n`);
                  flushSseResponse(res);
                  streamSucceeded = true;
                }
              }

              if (streamSucceeded) {
                if (!clientAborted && !res.writableEnded) {
                  res.write("data: [DONE]\n\n");
                  flushSseResponse(res);
                  return res.end();
                }
                return;
              }
            } catch (modelErr: any) {
              lastStreamError = modelErr.message || "Puter model error";
              if (/credit|billing|enough credits|insufficient|unauthorized|authentication|401|402|403/i.test(lastStreamError)) {
                if (usingServerEnvToken) markServerPuterCreditsExhausted();
                break;
              }
            }
          }
        } else if (skipServerPuterForCredits) {
          lastStreamError = "Puter account credits exhausted; routed immediately to Gemini fallback.";
        }

        if (!streamSucceeded && !clientAborted && !res.writableEnded) {
          try {
            const ai = getAI(req);
            const rawMsgs = Array.isArray(messages)
              ? messages
              : inputContent
              ? [{ role: "user", content: String(inputContent) }]
              : [];
            const { geminiSystemInstruction, geminiContents } = convertToGeminiFallbackPayload(rawMsgs);

            const geminiFallbackModels = sortModelsByHealthAndCooldown(
              ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"],
              resolveGeminiKeyPool(req)
            );
            for (const gModel of geminiFallbackModels) {
              if (clientAborted || res.writableEnded) break;
              const startMs = Date.now();
              try {
                const effectiveFallbackSys = geminiSystemInstruction
                  ? `${geminiSystemInstruction}\n\n[RUNTIME ENGINE OVERRIDE]: Puter Cloud AI was unavailable (${
                      lastStreamError || "no active token"
                    }); this turn was routed to Google Gemini (${gModel}). Disclose Google Gemini (${gModel}) truthfully if asked which underlying engine/model answered.`
                  : undefined;
                const geminiConfig: any = { abortSignal: streamAbortCtrl.signal };
                if (effectiveFallbackSys) geminiConfig.systemInstruction = effectiveFallbackSys;
                if (geminiFallbackDecls.length > 0) {
                  geminiConfig.tools = [{ functionDeclarations: geminiFallbackDecls }];
                }
                const geminiStream = await ai.models.generateContentStream({
                  model: gModel,
                  contents: geminiContents,
                  config: geminiConfig,
                });
                let fallbackMetaSent = false;
                const ensureFallbackMeta = () => {
                  if (fallbackMetaSent || clientAborted || res.writableEnded) return;
                  fallbackMetaSent = true;
                  res.write(
                    `data: ${JSON.stringify({
                      meta: {
                        actualModelUsed: gModel,
                        actualEngine: "gemini",
                        fallbackTriggered: true,
                        switchNotice: `Puter engine was unavailable (${
                          lastStreamError || "no active token"
                        }); seamlessly switched to Gemini fallback (${gModel}).`,
                      },
                    })}\n\n`
                  );
                  flushSseResponse(res);
                };
                for await (const chunk of geminiStream) {
                  if (clientAborted || res.writableEnded) break;
                  const text = chunk.text || "";
                  const parts = chunk?.candidates?.[0]?.content?.parts || [];
                  const fns = Array.isArray(parts)
                    ? parts.filter((p: any) => p?.functionCall).map((p: any) => p.functionCall)
                    : [];
                  if (fns.length > 0) {
                    ensureFallbackMeta();
                    res.write(`data: ${JSON.stringify({ tool_calls: geminiFnCallsToOpenAi(fns) })}\n\n`);
                    flushSseResponse(res);
                    streamSucceeded = true;
                  }
                  if (text) {
                    ensureFallbackMeta();
                    res.write(`data: ${JSON.stringify({ text })}\n\n`);
                    flushSseResponse(res);
                    streamSucceeded = true;
                  }
                }
                if (streamSucceeded) {
                  recordModelRuntimeOutcome(gModel, { ok: true, latencyMs: Date.now() - startMs, statusCode: 200 });
                  if (!clientAborted && !res.writableEnded) {
                    res.write("data: [DONE]\n\n");
                    flushSseResponse(res);
                    return res.end();
                  }
                  return;
                }
              } catch (gErr: any) {
                recordModelRuntimeOutcome(gModel, { ok: false, latencyMs: Date.now() - startMs, errorCategory: "puter_gemini_fallback" });
                console.warn(`[Puter Server Stream] Gemini fallback (${gModel}) notice:`, gErr?.message);
              }
            }
          } catch {}

          if (!streamSucceeded && !clientAborted && !res.writableEnded) {
            const fallbackMsg =
              "Puter Cloud AI and Gemini fallback are temporarily unavailable right now. Please try again in a moment.";
            res.write(
              `data: ${JSON.stringify({
                meta: {
                  actualModelUsed: primaryRequestedPuterModel,
                  actualEngine: "puter",
                  fallbackTriggered: true,
                  switchNotice: "Both Puter and Gemini fallback engines were unavailable.",
                },
              })}\n\n`
            );
            res.write(`data: ${JSON.stringify({ text: fallbackMsg })}\n\n`);
            res.write("data: [DONE]\n\n");
            flushSseResponse(res);
            return res.end();
          }
        }
        return;
      }

      let response: any = null;
      let nonStreamErr = "";
      let resolvedNonStreamModel = chatOptions.model || "gpt-4o-mini";
      let resolvedNonStreamEngine: "puter" | "gemini" = "puter";
      let nonStreamFallbackTriggered = false;
      const nonStreamModels = (hasVisionContent
        ? [
            chatOptions.model && !chatOptions.model.includes("deepseek") && !chatOptions.model.includes("llama")
              ? chatOptions.model
              : "gpt-4o-mini",
            "gpt-4o-mini",
            "gpt-4o",
          ]
        : [
            chatOptions.model || "gpt-4o-mini",
            "gpt-4o-mini",
            "deepseek-chat",
            "meta-llama/llama-3.3-70b-instruct",
            "mistralai/mistral-large-2407",
          ]
      ).filter((m, idx, arr) => m && arr.indexOf(m) === idx);

      if (puter && puter.ai && typeof puter.ai.chat === "function") {
        for (const m of nonStreamModels) {
          const opts = { ...chatOptions, model: m };
          try {
            const timeoutPromise = new Promise((_, reject) =>
              setTimeout(() => reject(new Error("Puter timeout")), hasVisionContent ? 24000 : 8000)
            );
            response = await Promise.race([puter.ai.chat(inputContent, opts), timeoutPromise]);
            if (response) {
              resolvedNonStreamModel = m;
              nonStreamFallbackTriggered = m !== (nonStreamModels[0] || "gpt-4o-mini");
              break;
            }
          } catch (e: any) {
            nonStreamErr = e.message || "Puter model error";
            if (/credit|billing|enough credits|insufficient|unauthorized|authentication|401|402|403/i.test(nonStreamErr)) {
              if (usingServerEnvToken) markServerPuterCreditsExhausted();
              break;
            }
          }
        }
      } else if (skipServerPuterForCredits) {
        nonStreamErr = "Puter account credits exhausted; routed immediately to Gemini fallback.";
      }
      let replyText = "";
      let nativeToolCalls = extractNativeToolCalls(response);
      if (typeof response === "string") replyText = response;
      else if (response?.message?.content)
        replyText =
          typeof response.message.content === "string" ? response.message.content : JSON.stringify(response.message.content);
      else if (response?.result?.message?.content)
        replyText =
          typeof response.result.message.content === "string"
            ? response.result.message.content
            : JSON.stringify(response.result.message.content);
      else if (response?.choices?.[0]?.message?.content) replyText = String(response.choices[0].message.content);
      else if (response?.text) replyText = typeof response.text === "string" ? response.text : String(response.text);
      else if (response && typeof response.toString === "function") {
        const str = response.toString();
        if (str && str !== "[object Object]") replyText = str;
      }

      if (!replyText && nativeToolCalls.length === 0) {
        try {
          const ai = getAI();
          const rawMsgs = Array.isArray(messages)
            ? messages
            : inputContent
            ? [{ role: "user", content: String(inputContent) }]
            : [];
          const { geminiSystemInstruction, geminiContents } = convertToGeminiFallbackPayload(rawMsgs);
          const geminiFallbackModels = [
            "gemini-3.5-flash-lite",
            "gemini-3-flash-preview",
            "gemini-3.1-flash-lite",
            "gemini-4-hydrogen",
          ];
          for (const gModel of geminiFallbackModels) {
            try {
              const effectiveFallbackSys = geminiSystemInstruction
                ? `${geminiSystemInstruction}\n\n[RUNTIME ENGINE OVERRIDE]: Puter Cloud AI was unavailable (${
                    nonStreamErr || "no active token"
                  }); this turn was routed to Google Gemini (${gModel}). Disclose Google Gemini (${gModel}) truthfully if asked which underlying engine/model answered.`
                : undefined;
              const geminiConfig: any = {};
              if (effectiveFallbackSys) geminiConfig.systemInstruction = effectiveFallbackSys;
              if (geminiFallbackDecls.length > 0) {
                geminiConfig.tools = [{ functionDeclarations: geminiFallbackDecls }];
              }
              const fallbackRes = await ai.models.generateContent({
                model: gModel,
                contents: geminiContents,
                config: Object.keys(geminiConfig).length > 0 ? geminiConfig : undefined,
              });
              replyText = fallbackRes.text || "";
              const fParts = fallbackRes?.candidates?.[0]?.content?.parts || [];
              const fns = Array.isArray(fParts)
                ? fParts.filter((p: any) => p?.functionCall).map((p: any) => p.functionCall)
                : [];
              if (fns.length > 0) {
                nativeToolCalls = geminiFnCallsToOpenAi(fns);
              }
              if (replyText || nativeToolCalls.length > 0) {
                resolvedNonStreamModel = gModel;
                resolvedNonStreamEngine = "gemini";
                nonStreamFallbackTriggered = true;
                break;
              }
            } catch (gErr: any) {
              nonStreamErr = gErr?.message || nonStreamErr;
            }
          }
        } catch (e: any) {
          nonStreamErr = e?.message || nonStreamErr;
        }
      }

      if (!replyText && nativeToolCalls.length === 0) {
        return res.status(503).json({
          success: false,
          error: nonStreamErr || "Both Puter Cloud AI and Gemini fallback are temporarily unavailable.",
          actualModelUsed: resolvedNonStreamModel,
          actualEngine: resolvedNonStreamEngine,
          fallbackTriggered: true,
        });
      }

      return res.json({
        success: true,
        reply: replyText,
        text: replyText,
        ...(nativeToolCalls.length > 0 ? { tool_calls: nativeToolCalls } : {}),
        model: resolvedNonStreamModel,
        actualModelUsed: resolvedNonStreamModel,
        actualEngine: resolvedNonStreamEngine,
        fallbackTriggered: nonStreamFallbackTriggered,
        switchNotice: nonStreamFallbackTriggered
          ? resolvedNonStreamEngine === "gemini"
            ? `Puter engine was unavailable; seamlessly switched to Gemini fallback (${resolvedNonStreamModel}).`
            : `Primary Puter model was unavailable; switched to ${resolvedNonStreamModel}.`
          : undefined,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter chat error" });
    }
  });

  router.post("/api/puter/video", async (req, res) => {
    try {
      const rawToken =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      const token = typeof rawToken === "string" ? rawToken.trim() : "";
      const { prompt, model, aspectRatio, duration, referenceImage } = req.body;
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ success: false, error: "Missing prompt" });
      }
      if (!token) {
        return res.status(401).json({
          success: false,
          error:
            "Puter account not signed in. Please sign in with your Puter account or add a Puter token in Settings → Video Generation.",
        });
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 900) || prompt.trim();
      const safeDuration = Math.min(8, Math.max(5, Number(duration) || 8));
      const ratio = typeof aspectRatio === "string" ? aspectRatio.trim() : "16:9";
      let width = 1280;
      let height = 720;
      if (ratio === "9:16") {
        width = 720;
        height = 1280;
      } else if (ratio === "1:1") {
        width = 1024;
        height = 1024;
      } else if (ratio === "4:5") {
        width = 768;
        height = 960;
      }
      const sizeStr = `${width}x${height}`;

      const refImg = typeof referenceImage === "string" ? referenceImage.trim() : "";
      const hasRef = Boolean(
        refImg && (refImg.startsWith("data:") || refImg.startsWith("http://") || refImg.startsWith("https://"))
      );

      const puter = initPuter(token);
      if (typeof puter?.ai?.txt2vid !== "function") {
        return res.status(400).json({ success: false, error: "Puter txt2vid is unavailable in server SDK" });
      }

      const timeoutPromise = (ms: number) =>
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Puter video generation timed out")), ms));

      const candidates: Record<string, any>[] = [];
      if (model && typeof model === "string") {
        const isGeminiOmni = model.includes("gemini-omni");
        candidates.push({
          prompt: cleanPrompt,
          model,
          ...(!isGeminiOmni ? { seconds: safeDuration, duration: safeDuration, size: sizeStr, width, height } : {}),
          ...(hasRef ? { input_reference: refImg } : {}),
        });
      }
      candidates.push(
        {
          prompt: cleanPrompt,
          model: "togetherai:wan-ai/wan2.7-t2v",
          seconds: safeDuration,
          duration: safeDuration,
          size: sizeStr,
          width,
          height,
          ...(hasRef ? { input_reference: refImg } : {}),
        },
        {
          prompt: cleanPrompt,
          seconds: safeDuration,
          duration: safeDuration,
          size: sizeStr,
          width,
          height,
          ...(hasRef ? { input_reference: refImg } : {}),
        },
        {
          prompt: cleanPrompt,
          model: "bytedance/seedance-2.0",
          seconds: safeDuration,
          duration: safeDuration,
          size: sizeStr,
          ...(hasRef ? { input_reference: refImg } : {}),
        },
        {
          prompt: cleanPrompt,
          model: "gemini-omni-1.1-flash",
          ...(hasRef ? { input_reference: refImg } : {}),
        }
      );

      let lastErr = "";
      for (const callOpts of candidates) {
        try {
          const vidResult: any = await Promise.race([puter.ai.txt2vid(callOpts), timeoutPromise(120000)]);
          let videoUrl = "";
          if (typeof vidResult === "string") videoUrl = vidResult;
          else if (vidResult?.src) videoUrl = vidResult.src;
          else if (vidResult?.url) videoUrl = vidResult.url;
          else if (vidResult?.asset_url) videoUrl = vidResult.asset_url;
          else if (vidResult && typeof vidResult.arrayBuffer === "function") {
            const ab = await vidResult.arrayBuffer();
            const mime = vidResult.type || "video/mp4";
            videoUrl = `data:${mime};base64,${Buffer.from(ab).toString("base64")}`;
          } else if (typeof vidResult?.toString === "function") {
            const s = vidResult.toString();
            if (s && s !== "[object Object]") videoUrl = s;
          }

          if (videoUrl && (videoUrl.startsWith("data:") || videoUrl.startsWith("http://") || videoUrl.startsWith("https://"))) {
            return res.json({
              success: true,
              videoUrl,
              isBase64: videoUrl.startsWith("data:"),
              duration: safeDuration,
              provider: "Puter.js (Official SDK)",
            });
          }
        } catch (candErr: any) {
          lastErr = candErr?.message || (typeof candErr === "string" ? candErr : "Puter video request failed");
        }
      }

      const isAuthErr = /unauth|401|token|sign\s*in/i.test(lastErr);
      return res.status(isAuthErr ? 401 : 502).json({
        success: false,
        error: lastErr || "Puter video generation is not available for this account right now.",
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter video generation failed" });
    }
  });

  router.post("/api/puter/music", async (req, res) => {
    try {
      const rawToken =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      const token = typeof rawToken === "string" ? rawToken.trim() : "";
      const { prompt, length = "short_clip" } = req.body;

      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ success: false, error: "Missing prompt" });
      }
      if (!token) {
        return res.status(401).json({
          success: false,
          error: "Puter account not signed in. Please sign in with your Puter account in Settings → Video API.",
        });
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 700) || prompt.trim();
      const isFullLength = length === "full_length";
      const puter = initPuter(token);
      const timeoutPromise = (ms: number) =>
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Puter music generation timed out")), ms));

      const extractAudioFromResult = async (resObj: any): Promise<{ url: string; mimeType: string } | null> => {
        if (!resObj) return null;
        if (typeof resObj === "string" && (resObj.startsWith("data:") || resObj.startsWith("http"))) {
          return { url: resObj, mimeType: resObj.includes("wav") ? "audio/wav" : "audio/mpeg" };
        }
        const directUrl = resObj?.src || resObj?.url || resObj?.audio_url || resObj?.asset_url;
        if (typeof directUrl === "string" && (directUrl.startsWith("data:") || directUrl.startsWith("http"))) {
          return { url: directUrl, mimeType: directUrl.includes("wav") ? "audio/wav" : "audio/mpeg" };
        }
        if (typeof resObj?.arrayBuffer === "function") {
          const ab = await resObj.arrayBuffer();
          const mimeType = resObj.type || "audio/mpeg";
          return { url: `data:${mimeType};base64,${Buffer.from(ab).toString("base64")}`, mimeType };
        }
        const audioObj = resObj?.message?.audio || resObj?.choices?.[0]?.message?.audio || resObj?.audio;
        if (audioObj?.data) {
          const fmt = String(audioObj.format || "mp3").toLowerCase();
          const mimeType = fmt.includes("wav") ? "audio/wav" : fmt.includes("ogg") ? "audio/ogg" : "audio/mpeg";
          return { url: `data:${mimeType};base64,${audioObj.data}`, mimeType };
        }
        if (audioObj?.url && typeof audioObj.url === "string") {
          return { url: audioObj.url, mimeType: "audio/mpeg" };
        }
        const contentArr = Array.isArray(resObj?.message?.content)
          ? resObj.message.content
          : Array.isArray(resObj?.choices?.[0]?.message?.content)
          ? resObj.choices[0].message.content
          : [];
        for (const part of contentArr) {
          if (!part || typeof part !== "object") continue;
          const b64 = part?.audio?.data || part?.input_audio?.data || part?.data;
          if (typeof b64 === "string" && b64.length > 64) {
            const mimeType = part?.mime_type || part?.mimeType || "audio/mpeg";
            return { url: `data:${mimeType};base64,${b64}`, mimeType };
          }
          const partUrl = part?.audio?.url || part?.audio_url?.url || part?.url;
          if (typeof partUrl === "string" && (partUrl.startsWith("data:") || partUrl.startsWith("http"))) {
            return { url: partUrl, mimeType: "audio/mpeg" };
          }
        }
        return null;
      };

      let lastErr = "";
      const puterAiAny = puter?.ai as any;
      if (typeof puterAiAny?.txt2audio === "function") {
        try {
          const audioOut = await Promise.race([puterAiAny.txt2audio({ prompt: cleanPrompt }), timeoutPromise(90000)]);
          const parsed = await extractAudioFromResult(audioOut);
          if (parsed?.url) {
            const base64 = parsed.url.startsWith("data:") ? parsed.url.split(",")[1] || "" : undefined;
            return res.json({
              success: true,
              audioUrl: parsed.url,
              audioBase64: base64,
              mimeType: parsed.mimeType,
              provider: "Puter.js Music",
            });
          }
        } catch (e: any) {
          lastErr = e?.message || "Puter txt2audio failed";
        }
      }

      if (typeof puter?.ai?.chat === "function") {
        const musicModels = isFullLength
          ? ["openrouter:google/lyria-3-pro-preview", "openrouter:google/lyria-3-clip-preview"]
          : ["openrouter:google/lyria-3-clip-preview", "openrouter:google/lyria-3-pro-preview"];

        for (const musicModel of musicModels) {
          try {
            const chatOut = await Promise.race([
              puter.ai.chat(cleanPrompt, { model: musicModel, stream: false }),
              timeoutPromise(90000),
            ]);
            const parsed = await extractAudioFromResult(chatOut);
            if (parsed?.url) {
              const base64 = parsed.url.startsWith("data:") ? parsed.url.split(",")[1] || "" : undefined;
              return res.json({
                success: true,
                audioUrl: parsed.url,
                audioBase64: base64,
                mimeType: parsed.mimeType,
                provider: `Puter.js (${musicModel.includes("pro") ? "Lyria 3 Pro" : "Lyria 3 Clip"})`,
              });
            }
          } catch (e: any) {
            lastErr = e?.message || `Puter music model ${musicModel} failed`;
          }
        }
      }

      const isAuthErr = /unauth|401|token|sign\s*in/i.test(lastErr);
      return res.status(isAuthErr ? 401 : 502).json({
        success: false,
        error: lastErr || "Puter music generation is not available for this account right now.",
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter music generation failed" });
    }
  });

  router.post("/api/puter/image", async (req, res) => {
    try {
      const token =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      const { prompt, aspectRatio, width, height, input_image, input_image_mime_type, model } = req.body;
      if (!prompt) return res.status(400).json({ error: "Missing prompt" });

      const cleanPrompt = sanitizePromptForImage(prompt, 900);
      let generatedUrl = "";
      const hasToken = typeof token === "string" && token.trim().length > 0;
      if (hasToken) {
        try {
          const puter = initPuter(token.trim());
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Puter image generation timed out")), 20000)
          );
          const callOpts: any = { prompt: cleanPrompt, quality: "high" };
          if (model) callOpts.model = model;
          if (aspectRatio) callOpts.aspect_ratio = aspectRatio;
          if (!input_image && width && height) {
            callOpts.width = width;
            callOpts.height = height;
          }
          if (input_image) {
            callOpts.input_image = input_image;
            if (input_image_mime_type) callOpts.input_image_mime_type = input_image_mime_type;
            if (!callOpts.model) callOpts.model = "gpt-image-2";
          }
          const result: any = await Promise.race([puter.ai.txt2img(callOpts), timeoutPromise]);
          const imgData: any = result;
          if (typeof imgData === "string") generatedUrl = imgData;
          else if (imgData?.src) generatedUrl = imgData.src;
          else if (typeof imgData?.toString === "function" && imgData.toString() !== "[object Object]")
            generatedUrl = imgData.toString();
          else if (imgData?.url) generatedUrl = imgData.url;
        } catch (puterErr: any) {
          console.warn("[Puter API Image Notice]:", puterErr?.message);
        }
      }

      if (generatedUrl) {
        return res.json({ success: true, imageUrl: generatedUrl, provider: "Puter.js (Official SDK)" });
      }

      const seed = Math.floor(Math.random() * 9999999);
      const urlPrompt = sanitizePromptForImage(prompt, 450);
      const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
        urlPrompt || "masterpiece image"
      )}?width=${width || 1024}&height=${height || 1024}&nologo=true&seed=${seed}`;
      return res.json({ success: true, imageUrl: fallbackUrl, provider: "Puter.js" });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter image generation failed" });
    }
  });

  return router;
}
