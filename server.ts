import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { WebSocketServer } from "ws";
import { Behavior, FunctionResponseScheduling, type LiveServerMessage, Modality, Type } from "@google/genai";

async function startServer() {
  const app = express();
  app.disable("x-powered-by");

  const cliPortIdx = process.argv.findIndex((a) => a === "--port" || a.startsWith("--port="));
  const cliPortRaw =
    cliPortIdx >= 0
      ? process.argv[cliPortIdx].includes("=")
        ? process.argv[cliPortIdx].split("=")[1]
        : process.argv[cliPortIdx + 1]
      : undefined;
  const envPortRaw =
    process.env.NGINX_PORT && process.env.PORT === process.env.NGINX_PORT
      ? process.env.DEFAULT_APP_PORT || "3000"
      : process.env.PORT;
  const parsedPort = parseInt(cliPortRaw || envPortRaw || "3000", 10);
  const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  // Instant platform liveness probes so port/health checks pass immediately on cold boot
  app.get("/healthz", (_req, res) => {
    res.status(200).send("ok");
  });
  app.get("/_health", (_req, res) => {
    res.status(200).send("ok");
  });

  let isBootstrapped = false;
  let bootstrapError: Error | null = null;
  let resolveReady!: () => void;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  app.use(async (_req, res, next) => {
    if (!isBootstrapped) {
      await readyPromise;
    }
    if (bootstrapError) {
      return res.status(503).json({
        error: "Server failed to initialize",
        details: bootstrapError.message,
      });
    }
    return next();
  });

  const server = http.createServer(app);
  // Prevent Node 22 default requestTimeout (300s) from cutting off long autonomous Codex SSE streams
  server.requestTimeout = 0;
  server.timeout = 0;
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, "0.0.0.0", () => {
      server.off("error", reject);
      console.log(`Server listening on http://localhost:${PORT}`);
      console.log(`[memory] boot rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
      resolve();
    });
  });

  const [
    { createPluginRoutes },
    { createCodexRouter, handleCodexSandboxWsUpgrade },
    { createApiGatewayRouter },
    { createAuteRoutes },
    { initializeAuteRegistry },
    { createFileRoutes },
    { createDataRoutes },
    { createMemoryRoutes },
    { createMultimodalRoutes },
    { createAmaiRoutes },
    { createAutomationRoutes },
    { createCustomToolsRoutes },
    { codexRuntimeManager },
    { markLegacyMigrationCompleted },
    { migrateLegacyPluginVaultToPersistentStore },
    { migrateLegacyPoliciesToPersistentStore },
    { hydrateAllSavedMcpToolsIntoRegistry, migrateLegacyMcpServers },
    { globalToolRegistry },
    { buildAdiSystemInstructionSync },
    { authAdmin, dbAdmin, getAuthAdmin },
    { adiAstraRuntimeAvailability, getAI, getAIForKey, getLiveAI, getLiveAIForKey, isKeyFailoverWorthyError, loadInitPuter, normalizeGeminiKeysList, resolveGeminiKeyPool },
    { ADI_VOICE_PROFILES, resolveCanonicalAdiVoice, resolveIndianLanguageMeta },
    { isSearchQuotaExhausted, markSearchQuotaExhausted, performLiveWebSearch },
    { configureBodyParsers, configureCorsMiddleware },
    { createHealthRoutes },
    { createVoiceRoutes },
    { createDeveloperUsersRoutes },
    { createModelsRoutes },
    { createGeminiRoutes },
    { createImageRoutes },
    { createSupabaseRoutes },
    { createPuterRoutes },
    { createCreativeRoutes },
    { createNotificationRoutes },
    { startNotificationScheduler },
  ] = await Promise.all([
    import("./src/server/plugins/pluginRoutes.js"),
    import("./src/server/codexRoutes.js"),
    import("./src/server/apiGatewayRoutes.js"),
    import("./src/server/aute/auteRoutes.js"),
    import("./src/server/aute/index.js"),
    import("./src/server/files/fileRoutes.js"),
    import("./src/server/data/dataRoutes.js"),
    import("./src/server/memory/memoryRoutes.js"),
    import("./src/server/multimodal/multimodalRoutes.js"),
    import("./src/server/amai/amaiRoutes.js"),
    import("./src/server/automation/automationRoutes.js"),
    import("./src/server/developer/customToolsRoutes.js"),
    import("./src/server/codexRuntimeManager.js"),
    import("./src/server/storage/persistentStore.js"),
    import("./src/server/plugins/pluginBackend.js"),
    import("./src/server/aute/permissionManager.js"),
    import("./src/server/aute/mcpClient.js"),
    import("./src/server/aute/toolRegistry.js"),
    import("./src/services/adiInstructions.js"),
    import("./src/server/core/firebaseAdmin.js"),
    import("./src/server/core/aiClients.js"),
    import("./src/server/core/voiceProfiles.js"),
    import("./src/server/core/webSearch.js"),
    import("./src/server/core/expressFactory.js"),
    import("./src/server/routes/healthRoutes.js"),
    import("./src/server/routes/voiceRoutes.js"),
    import("./src/server/routes/developerUsersRoutes.js"),
    import("./src/server/routes/modelsRoutes.js"),
    import("./src/server/routes/geminiRoutes.js"),
    import("./src/server/routes/imageRoutes.js"),
    import("./src/server/routes/supabaseRoutes.js"),
    import("./src/server/routes/puterRoutes.js"),
    import("./src/server/routes/creativeRoutes.js"),
    import("./src/server/notifications/notificationRoutes.js"),
    import("./src/server/notifications/notificationService.js"),
  ]).catch((err) => {
    bootstrapError = err instanceof Error ? err : new Error(String(err));
    isBootstrapped = true;
    resolveReady();
    throw err;
  });

  // Keep reference to loadInitPuter for module parity across runtimes
  void loadInitPuter;

  configureBodyParsers(app);
  configureCorsMiddleware(app);
  app.use(express.static(path.join(process.cwd(), "public")));

  // Core API route modules (mirrored by Vercel serverless functions in /api)
  app.use(createHealthRoutes());
  app.use(createPluginRoutes({ authAdmin }));
  app.use(createVoiceRoutes());
  app.use(createDeveloperUsersRoutes());
  app.use(createModelsRoutes());
  app.use(createGeminiRoutes());
  app.use(createImageRoutes());
  app.use(createSupabaseRoutes());
  app.use(createPuterRoutes());
  app.use(createCreativeRoutes());

  app.use(
    createApiGatewayRouter({
      getAI,
      getLiveAI,
      authAdmin,
      dbAdmin,
      resolveCanonicalAdiVoice,
      adiVoiceProfiles: ADI_VOICE_PROFILES,
      resolveIndianLanguageMeta,
      adiAstraRuntimeAvailability,
    })
  );

  // =========================================================================
  // Adi Universal Tool Engine (AUTE), AMAI & Part 2 Intelligence Routes
  // =========================================================================
  initializeAuteRegistry();
  void (async () => {
    try {
      await Promise.allSettled([
        migrateLegacyPluginVaultToPersistentStore(),
        migrateLegacyPoliciesToPersistentStore(),
        migrateLegacyMcpServers(),
      ]);
      markLegacyMigrationCompleted();
      await hydrateAllSavedMcpToolsIntoRegistry(globalToolRegistry);
    } catch (err: any) {
      console.warn("[Startup Migration] Non-fatal startup hydration warning:", err?.message || err);
    }
  })();

  const resolvedAuthAdmin = getAuthAdmin();
  app.use(createAmaiRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createFileRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createDataRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createMemoryRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createMultimodalRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createAutomationRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createCustomToolsRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createAuteRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createNotificationRoutes({ authAdmin: resolvedAuthAdmin }));
  startNotificationScheduler();

  // =========================================================================
  // Codex 2.0 Autonomous Coding Agent & Multi-Framework Sandbox Routes
  // =========================================================================
  app.use(createCodexRouter({ authAdmin: resolvedAuthAdmin }));

  const distPath = path.join(process.cwd(), "dist");
  const distIndexPath = path.join(distPath, "index.html");
  const hasDistBuild = fs.existsSync(distIndexPath);
  const runningViaTsx = process.execArgv.some((arg) => arg.includes("tsx"));
  const isDevLifecycle = process.env.npm_lifecycle_event === "dev";
  const isStartLifecycle = process.env.npm_lifecycle_event === "start";
  const isRenderPlatform =
    process.env.RENDER === "true" || Boolean(process.env.RENDER_SERVICE_ID);
  const isProduction =
    hasDistBuild &&
    !isDevLifecycle &&
    (process.env.NODE_ENV === "production" ||
      isStartLifecycle ||
      isRenderPlatform ||
      !runningViaTsx);

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const disableHmr = process.env.DISABLE_HMR === "true";
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: disableHmr ? false : { server },
        ...(disableHmr ? { watch: { ignored: ["**/*"] } } : {}),
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log(`Dev server running on http://localhost:${PORT}`);
  } else {
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith(".html") ||
            filePath.endsWith("sw.js") ||
            filePath.endsWith("registerSW.js") ||
            filePath.endsWith("version.json")
          ) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
          } else {
            res.setHeader("Cache-Control", "public, max-age=3600");
          }
        },
      })
    );
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "API route not found" });
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.sendFile(distIndexPath, (err) => {
        if (err && !res.headersSent) {
          res.status(500).send("Error rendering application");
        }
      });
    });
    console.log(`Production server running on port ${PORT}`);
  }

  isBootstrapped = true;
  resolveReady();

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    try {
      if (handleCodexSandboxWsUpgrade(request, socket, head)) {
        return;
      }
      const parsedUrl = new URL(request.url || "", `http://${request.headers.host || "localhost"}`);
      if (parsedUrl.pathname === "/live") {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit("connection", ws, request);
        });
      } else if (isProduction) {
        socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs, req) => {
    let session: any;
    let actualAudioBytesReceived = 0;
    let videoFramesReceived = 0;
    let speechDetected = false;
    let audioStartTime: number | null = null;
    let lastAudioTime: number | null = null;
    let audioState:
      | "NO_AUDIO"
      | "RECEIVING_AUDIO"
      | "AUDIO_RECEIVED"
      | "SPEECH_DETECTED"
      | "SILENCE"
      | "AUDIO_UNAVAILABLE"
      | "AUDIO_INTERRUPTED" = "NO_AUDIO";
    let currentModelId = "gemini-3.8-live";
    let isClientClosed = false;

    try {
      clientWs.on("error", (err) => {
        console.error("Client WebSocket error:", err);
      });
      clientWs.on("close", () => {
        isClientClosed = true;
        try {
          session?.close?.();
        } catch {}
      });

      const liveURL = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
      const rawAdiVoice = liveURL.searchParams.get("adiVoice") || liveURL.searchParams.get("voice") || "Nova";
      const canonicalLiveVoice = resolveCanonicalAdiVoice(rawAdiVoice);
      const liveVoiceProfile = ADI_VOICE_PROFILES[canonicalLiveVoice];
      const voiceName = liveVoiceProfile.modelName;
      const requestedModel = liveURL.searchParams.get("model") || "gemini-3.8-live";
      const requestedAdiModel = liveURL.searchParams.get("adiModel") || "";
      const requestedEngine = liveURL.searchParams.get("engine") || "adi_ai";
      const language = liveURL.searchParams.get("language") || "Auto Detect";
      const languageCode = liveURL.searchParams.get("languageCode") || "";
      const languageScript = liveURL.searchParams.get("languageScript") || "";
      const requestedThinking = liveURL.searchParams.get("thinkingLevel") || "standard";

      // Verify exact model mapping (Adi Astra 3.2 Live / 3.5 Live Deep -> verified Live API endpoints)
      if (
        requestedModel === "gemini-3.8-live-extended-thinking" ||
        requestedModel === "adi-astra-3.5-live-deep" ||
        requestedModel === "adi-astra-2.5-live-extended" ||
        requestedModel === "adi-astra-live-deep" ||
        requestedAdiModel === "adi-astra-3.5-live-deep" ||
        requestedAdiModel === "adi-astra-2.5-live-extended" ||
        requestedAdiModel === "adi-astra-live-deep" ||
        requestedThinking === "extended"
      ) {
        currentModelId = "gemini-3.8-live-extended-thinking";
      } else {
        currentModelId = "gemini-3.8-live";
      }

      // Wait briefly (up to 200ms) for client's synchronous { type: "init", memoryContext, ... } packet
      // while buffering any early audio/video messages so nothing is lost.
      const earlyQueue: any[] = [];
      let initPayload: {
        memoryContext?: string;
        customInstructions?: string;
        userName?: string;
        recentContext?: string;
        videoEnabled?: boolean;
        isTemporaryChat?: boolean;
        isUnpersonalized?: boolean;
        memoriesEnabled?: boolean;
        geminiApiKeys?: string[];
      } = {};

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clientWs.off("message", earlyListener);
          resolve();
        };
        const timer = setTimeout(finish, 200);
        const earlyListener = (raw: any) => {
          try {
            const parsed = JSON.parse(raw.toString());
            if (parsed?.type === "init") {
              initPayload = parsed;
              finish();
              return;
            }
            earlyQueue.push(parsed);
          } catch {}
        };
        clientWs.on("message", earlyListener);
      });

      if (isClientClosed) return;

      const liveUserKeys = normalizeGeminiKeysList(initPayload.geminiApiKeys);
      const liveKeyPool = resolveGeminiKeyPool(liveUserKeys);
      if (liveKeyPool.length === 0) {
        throw new Error("No Gemini API key is configured for Live Call.");
      }

      const isExtendedThinking = currentModelId === "gemini-3.8-live-extended-thinking";
      const liveEngine = requestedEngine === "gemini" ? "gemini" : "adi_ai";
      const astraLivePublicId = isExtendedThinking ? "adi-astra-3.5-live-deep" : "adi-astra-2.2-live";
      const astraLiveDisplayName = isExtendedThinking
        ? "Adi Astra 3.5 Live Deep"
        : "Adi Astra 3.2 Live";
      const liveBackendDescription =
        liveEngine === "adi_ai"
          ? `${astraLiveDisplayName} (${astraLivePublicId}, developed by Adi Studios through combined model technologies, custom engineering, and real-time voice orchestration)`
          : isExtendedThinking
            ? "Gemini 4.2 Live Extended"
            : "Gemini 4.2 Live";
      const isLiveTemp = Boolean(initPayload.isTemporaryChat);
      const isLiveUnpersonalized = Boolean(initPayload.isUnpersonalized);
      const liveMemoriesEnabled = initPayload.memoriesEnabled !== false;

      let liveSystemInstruction = buildAdiSystemInstructionSync({
        modelType: isExtendedThinking ? "live_deep" : "live",
        thinkingLevel: isExtendedThinking ? "deep" : "auto",
        engine: liveEngine,
        actualBackendModel: liveBackendDescription,
        isLiveMode: true,
        language: language || "Auto Detect",
        languageCode,
        languageScript,
        isTemporaryChat: isLiveTemp,
        isUnpersonalized: isLiveUnpersonalized,
        memoriesEnabled: liveMemoriesEnabled,
        userDisplayName: typeof initPayload.userName === "string" ? initPayload.userName : undefined,
        userMemory: typeof initPayload.memoryContext === "string" ? initPayload.memoryContext : undefined,
        customInstructions: typeof initPayload.customInstructions === "string" ? initPayload.customInstructions : undefined,
        recentContext: typeof initPayload.recentContext === "string" ? initPayload.recentContext : undefined,
      });

      liveSystemInstruction += `\n\n[ACTIVE VOICE PERSONA — ${liveVoiceProfile.adiName.toUpperCase()} (${liveVoiceProfile.personality})]:\n${liveVoiceProfile.livePersonalityPrompt}`;

      const resolvedLiveIndianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      if (resolvedLiveIndianMeta) {
        liveSystemInstruction += `\n\n[LIVE PHONETIC DELIVERY — ${resolvedLiveIndianMeta.name.toUpperCase()}]:\nPronounce all words with authentic native ${resolvedLiveIndianMeta.name} (${resolvedLiveIndianMeta.native}, ${resolvedLiveIndianMeta.bcp47}) phonetics and regional cadence; avoid defaulting to Hindi or English unless the user explicitly switches or uses technical terms.`;
      }

      const functionDeclarations: any[] = [
        {
          name: "searchWeb",
          description:
            "Search the live internet for real-time news, current events, today's weather, live sports scores, stock/crypto prices, recent launches, dates, or up-to-date facts. ALWAYS call this tool whenever the user asks about current/recent/live information or asks you to look something up online.",
          ...(isExtendedThinking ? { behavior: Behavior.NON_BLOCKING } : {}),
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: "Concise web search query in English (3 to 8 keywords)." },
            },
            required: ["query"],
          },
        },
        {
          name: "executeAction",
          description: "Perform a device action like setting an alarm, playing music, changing volume, creating a reminder, etc.",
          ...(isExtendedThinking ? { behavior: Behavior.NON_BLOCKING } : {}),
          parameters: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, description: "The action to perform (e.g. set_alarm, play_music, search, weather, etc)" },
              parameters: { type: Type.OBJECT, description: "Any parameters needed for the action" },
            },
            required: ["action", "parameters"],
          },
        },
        {
          name: "saveMemory",
          description:
            "Save an important personal fact, preference, goal, or detail that the user shares or asks Adi AI to remember for future conversations and live calls.",
          ...(isExtendedThinking ? { behavior: Behavior.NON_BLOCKING } : {}),
          parameters: {
            type: Type.OBJECT,
            properties: {
              fact: {
                type: Type.STRING,
                description: "Concise, clear fact about the user to remember long-term (e.g. 'User's favorite programming language is Python').",
              },
            },
            required: ["fact"],
          },
        },
      ];

      const configObj: any = {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName } },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: liveSystemInstruction,
        tools: [{ functionDeclarations }],
      };

      if (isExtendedThinking) {
        let levelValue: string = "HIGH";
        const paramLvl = liveURL.searchParams.get("thinking_level")?.toUpperCase();
        if (paramLvl === "LOW" || paramLvl === "MEDIUM" || paramLvl === "HIGH") {
          levelValue = paramLvl;
        }
        configObj.thinkingConfig = { thinkingLevel: levelValue };
      }

      const sendLiveToolResponse = (callId: string, callName: string, responsePayload: any) => {
        if (!session) return;
        if (typeof session.sendToolResponse === "function") {
          session.sendToolResponse({
            functionResponses: [
              {
                id: callId,
                name: callName,
                response: responsePayload,
                ...(isExtendedThinking ? { scheduling: FunctionResponseScheduling.WHEN_IDLE } : {}),
              },
            ],
          });
        } else if (typeof session.send === "function") {
          session.send({
            clientContent: {
              turns: [{ role: "user", parts: [{ functionResponse: { id: callId, name: callName, response: responsePayload } }] }],
              turnComplete: true,
            },
          });
        }
      };

      const isLiveWebSearchCall = (call: any): boolean => {
        const name = String(call?.name || "").toLowerCase();
        if (name === "searchweb" || name === "websearch" || name === "web_search") return true;
        if (name === "executeaction") {
          const act = String(call?.args?.action || call?.arguments?.action || "").toLowerCase();
          return /search|weather|news|lookup|web|forecast|score|price/.test(act);
        }
        return false;
      };

      const handleLiveWebSearchCall = async (call: any) => {
        const args = call?.args || call?.arguments || {};
        const paramsObj = args?.parameters || {};
        const rawQuery =
          (typeof args.query === "string" && args.query.trim()) ||
          (typeof args.q === "string" && args.q.trim()) ||
          (typeof paramsObj.query === "string" && paramsObj.query.trim()) ||
          (typeof paramsObj.q === "string" && paramsObj.q.trim()) ||
          (typeof paramsObj.topic === "string" && paramsObj.topic.trim()) ||
          (typeof paramsObj.location === "string" && `${args.action || "weather"} ${paramsObj.location}`.trim()) ||
          Object.values(paramsObj).filter((v) => typeof v === "string").join(" ").trim() ||
          String(args.action || "latest news");

        if (!isClientClosed && clientWs.readyState === 1) {
          clientWs.send(
            JSON.stringify({
              searchingWeb: true,
              searchQuery: rawQuery,
              model: currentModelId,
            })
          );
        }

        const todayStr = new Date().toLocaleDateString("en-US", {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        });

        let resultText = "";
        try {
          const liveSearch = await Promise.race([
            performLiveWebSearch(rawQuery),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
          ]);
          if (liveSearch && liveSearch.results.length > 0) {
            resultText =
              `Live Web Search Results (${todayStr}) for "${liveSearch.query}":\n` +
              liveSearch.results
                .slice(0, 5)
                .map((r, i) => `${i + 1}. ${r.title} (${r.domain || "web"}): ${r.snippet}`)
                .join("\n");
          }
        } catch (searchErr: any) {
          console.warn("[Live API] performLiveWebSearch warning:", searchErr?.message || searchErr);
        }

        if (!resultText && !isSearchQuotaExhausted()) {
          for (const searchKeyEntry of liveKeyPool) {
            try {
              const groundedRes: any = await Promise.race([
                getAIForKey(searchKeyEntry.key).models.generateContent({
                  model: "gemini-3.1-flash-lite",
                  contents: `Today is ${todayStr}. Provide a concise, factual summary (3-5 sentences) answering: ${rawQuery}`,
                  config: { tools: [{ googleSearch: {} }], maxOutputTokens: 280 },
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Live grounded search timeout")), 4500)),
              ]);
              if (groundedRes?.text) {
                resultText = `Live Search Summary (${todayStr}):\n${groundedRes.text}`;
                break;
              }
            } catch (gErr: any) {
              const msg = String(gErr?.message || gErr || "");
              if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
                markSearchQuotaExhausted();
              }
              if (!isKeyFailoverWorthyError(gErr)) break;
            }
          }
        }

        if (!resultText) {
          resultText = `No live search snippets were returned right now for "${rawQuery}" on ${todayStr}. Let the user know briefly that live search returned limited results at this moment.`;
        }

        if (!isClientClosed && clientWs.readyState === 1) {
          clientWs.send(
            JSON.stringify({
              searchingWeb: false,
              model: currentModelId,
            })
          );
        }

        if (!isClientClosed) {
          sendLiveToolResponse(call.id, call.name, {
            result: resultText,
            query: rawQuery,
            date: todayStr,
          });
        }
      };

      let isLiveSessionReady = false;
      const liveCallbacks = {
        onmessage: (message: LiveServerMessage) => {
          if (isClientClosed || clientWs.readyState !== 1) return;
          const sc: any = message.serverContent;

          if (sc?.inputTranscription?.text) {
            clientWs.send(
              JSON.stringify({
                inputTranscript: sc.inputTranscription.text,
                model: currentModelId,
              })
            );
          }
          if (sc?.outputTranscription?.text) {
            clientWs.send(
              JSON.stringify({
                outputTranscript: sc.outputTranscription.text,
                model: currentModelId,
              })
            );
          }

          const parts = sc?.modelTurn?.parts;
          if (parts && Array.isArray(parts)) {
            for (const part of parts) {
              if (part.inlineData?.data) {
                clientWs.send(
                  JSON.stringify({
                    audio: part.inlineData.data,
                    model: currentModelId,
                  })
                );
              }
              if (part.text && !(part as any).thought) {
                clientWs.send(
                  JSON.stringify({
                    text: part.text,
                    model: currentModelId,
                  })
                );
              }
              if (part.functionCall) {
                if (isLiveWebSearchCall(part.functionCall)) {
                  handleLiveWebSearchCall(part.functionCall).catch(() => {});
                } else {
                  clientWs.send(JSON.stringify({ functionCall: part.functionCall }));
                }
              }
            }
          }

          const toolCalls = (message as any).toolCall?.functionCalls;
          if (Array.isArray(toolCalls)) {
            for (const call of toolCalls) {
              if (isLiveWebSearchCall(call)) {
                handleLiveWebSearchCall(call).catch(() => {});
              } else {
                clientWs.send(JSON.stringify({ functionCall: call }));
              }
            }
          }

          if (sc?.interrupted) {
            audioState = "AUDIO_INTERRUPTED";
            clientWs.send(
              JSON.stringify({
                interrupted: true,
                audioState: "AUDIO_INTERRUPTED",
              })
            );
          }

          if (sc?.turnComplete || sc?.interactionStatus) {
            if (actualAudioBytesReceived > 0 && sc?.turnComplete) {
              audioState = "AUDIO_RECEIVED";
            }
            clientWs.send(
              JSON.stringify({
                turnComplete: Boolean(sc?.turnComplete),
                interactionStatus: sc?.interactionStatus || "IDLE",
                audioState,
                actualAudioBytesReceived,
                videoFramesReceived,
                model: currentModelId,
              })
            );
          }
        },
        onerror: (errEvent: any) => {
          if (!isLiveSessionReady || isClientClosed || clientWs.readyState !== 1) return;
          console.error("Gemini LIVE runtime error:", errEvent?.message || errEvent);
          try {
            clientWs.send(
              JSON.stringify({
                error: "Gemini Live session encountered a connection error.",
                model: currentModelId,
              })
            );
          } catch {}
        },
        onclose: (closeEvent: any) => {
          if (!isLiveSessionReady || isClientClosed) return;
          const code = closeEvent?.code;
          const reason = closeEvent?.reason;
          if (code && code !== 1000 && clientWs.readyState === 1) {
            console.warn(`Gemini LIVE upstream closed (code ${code}): ${reason || "Unknown reason"}`);
            try {
              clientWs.send(
                JSON.stringify({
                  error: reason || `Gemini Live session closed (code ${code}).`,
                  model: currentModelId,
                })
              );
            } catch {}
          }
          try {
            if (clientWs.readyState === 1) clientWs.close();
          } catch {}
        },
      };

      const connectLiveWithKey = (apiKey: string, apiVersion: "v1beta" | "v1alpha") =>
        Promise.race([
          getLiveAIForKey(apiKey, apiVersion).live.connect({
            model: currentModelId,
            config: configObj,
            callbacks: liveCallbacks,
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Live session handshake timed out.")), 12000)
          ),
        ]);

      let lastLiveConnectErr: any = null;
      for (const liveKeyEntry of liveKeyPool) {
        try {
          try {
            session = await connectLiveWithKey(liveKeyEntry.key, "v1beta");
          } catch (v1betaErr: any) {
            const errMsg = String(v1betaErr?.message || v1betaErr || "");
            if (/404|not found|not supported|api version/i.test(errMsg)) {
              console.warn(`[Live API] v1beta connect failed (${liveKeyEntry.label}), retrying with v1alpha...`);
              session = await connectLiveWithKey(liveKeyEntry.key, "v1alpha");
            } else {
              throw v1betaErr;
            }
          }
          if (session) break;
        } catch (liveErr: any) {
          lastLiveConnectErr = liveErr;
          console.warn(`[Live API] Connect failed for ${liveKeyEntry.label}:`, String(liveErr?.message || liveErr).slice(0, 120));
          if (!isKeyFailoverWorthyError(liveErr)) {
            throw liveErr;
          }
        }
      }
      if (!session) {
        throw lastLiveConnectErr || new Error("Unable to establish Live API session with any configured Gemini API key.");
      }
      isLiveSessionReady = true;

      const handleParsedClientMessage = (parsed: any) => {
        if (!session || !parsed) return;
        if (parsed.type === "init") {
          return;
        }
        if (parsed.audio) {
          const chunkLen = parsed.audio.length;
          actualAudioBytesReceived += chunkLen;
          if (!audioStartTime) audioStartTime = Date.now();
          lastAudioTime = Date.now();
          speechDetected = true;
          audioState = "RECEIVING_AUDIO";

          session.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (parsed.video) {
          const cleanVideoB64 = String(parsed.video).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim();
          if (cleanVideoB64) {
            try {
              session.sendRealtimeInput({
                video: { data: cleanVideoB64, mimeType: "image/jpeg" },
              });
              videoFramesReceived++;
              if (!isClientClosed && clientWs.readyState === 1) {
                clientWs.send(
                  JSON.stringify({
                    videoAck: true,
                    videoFramesReceived,
                  })
                );
              }
            } catch (videoErr: any) {
              console.warn("[Live API] Video frame send error:", videoErr?.message || videoErr);
            }
          }
        } else if (parsed.videoStopped) {
          // Camera turned off cleanly by client
        } else if (parsed.interrupt) {
          audioState = "AUDIO_INTERRUPTED";
        } else if (parsed.text || parsed.images) {
          const parts: any[] = [];
          if (parsed.text) parts.push({ text: parsed.text });
          if (parsed.images && Array.isArray(parsed.images)) {
            parsed.images.forEach((img: string) => {
              parts.push({ inlineData: { mimeType: "image/jpeg", data: img.split(",")[1] || img } });
            });
          }
          if (typeof session.sendClientContent === "function") {
            session.sendClientContent({ turns: [{ role: "user", parts }], turnComplete: true });
          } else if (typeof session.send === "function") {
            session.send({ clientContent: { turns: [{ role: "user", parts }], turnComplete: true } });
          }
        } else if (parsed.functionResult) {
          const fr = parsed.functionResult;
          if (typeof session.sendToolResponse === "function") {
            session.sendToolResponse({
              functionResponses: [
                {
                  id: fr.id,
                  name: fr.name,
                  response: fr.response || { result: "Done" },
                  ...(isExtendedThinking ? { scheduling: FunctionResponseScheduling.WHEN_IDLE } : {}),
                },
              ],
            });
          } else if (typeof session.send === "function") {
            session.send({
              clientContent: {
                turns: [{ role: "user", parts: [{ functionResponse: fr }] }],
                turnComplete: true,
              },
            });
          }
        }
      };

      while (earlyQueue.length > 0) {
        const queued = earlyQueue.shift();
        handleParsedClientMessage(queued);
      }

      clientWs.send(
        JSON.stringify({
          connected: true,
          model: currentModelId,
          astraModelId: astraLivePublicId,
          astraModelName: astraLiveDisplayName,
          voicePipeline: "adi-astra-3.1-tts",
          audioState: "NO_AUDIO",
          memoriesLoaded: Boolean(initPayload.memoryContext),
          thinking: isExtendedThinking ? "EXTENDED" : "STANDARD",
        })
      );

      clientWs.on("message", (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          handleParsedClientMessage(parsed);
        } catch (e) {
          console.error("Error parsing WS message", e);
        }
      });
    } catch (err: any) {
      console.error("Gemini LIVE connect err:", err);
      try {
        clientWs.send(
          JSON.stringify({
            error: `Could not connect to Gemini Live (${currentModelId}). Please check your API key or network.`,
            model: currentModelId,
            failedModel: currentModelId,
          })
        );
      } catch {}
      clientWs.close();
    }
  });

  const shutdownCodexRuntimes = async () => {
    try {
      await codexRuntimeManager.shutdownAll();
    } catch {}
    process.exit(0);
  };
  process.once("SIGTERM", shutdownCodexRuntimes);
  process.once("SIGINT", shutdownCodexRuntimes);
}

startServer();
