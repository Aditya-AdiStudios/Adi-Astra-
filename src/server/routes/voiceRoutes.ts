import { Router } from "express";
import {
  ADI_VOICE_PROFILES,
  INDIAN_LANGUAGE_TTS_CATALOG,
  resolveCanonicalAdiVoice,
  resolveIndianLanguageMeta,
} from "../core/voiceProfiles.ts";

export function createVoiceRoutes(): Router {
  const router = Router();

  router.get("/api/voice/config", (_req, res) => {
    const profileList = Object.values(ADI_VOICE_PROFILES);
    res.json({
      available: true,
      ttsModel: "gemini-3.8-flash-lite-tts",
      ttsFallbackModel: "gemini-3.8-flash-tts",
      liveModel: "gemini-3.8-live",
      liveExtendedModel: "gemini-3.8-live-extended-thinking",
      voiceFoundationModel: "adi-astra-1.0-voice",
      prebuiltTtsVoices: profileList.map((vp) => vp.modelName),
      prebuiltLiveVoices: profileList.map((vp) => vp.modelName),
      astraLiveModels: [
        {
          id: "adi-astra-2.2-live",
          name: "Adi Astra 2.2 Live",
          supportedBy: "adi-astra-1.0-voice",
        },
        {
          id: "adi-astra-2.5-live-extended",
          name: "Adi Astra 2.5 Live Extended Thinking",
          supportedBy: "adi-astra-1.0-voice",
        },
      ],
      voices: profileList.map((vp) => ({
        id: vp.adiName,
        name: vp.adiName,
        gender: vp.gender,
        personality: vp.personality,
        desc: vp.desc,
      })),
      presetMapping: {
        Nova: { tts: "Nova", live: "Nova", personality: "Warm Companion", style: ADI_VOICE_PROFILES.Nova.desc },
        Luna: { tts: "Luna", live: "Luna", personality: "Expressive Storyteller", style: ADI_VOICE_PROFILES.Luna.desc },
        Sol: { tts: "Sol", live: "Sol", personality: "Energetic Spark", style: ADI_VOICE_PROFILES.Sol.desc },
        Zypher: { tts: "Zypher", live: "Zypher", personality: "Calm Strategist", style: ADI_VOICE_PROFILES.Zypher.desc },
        Kairo: { tts: "Kairo", live: "Kairo", personality: "Precision Specialist", style: ADI_VOICE_PROFILES.Kairo.desc },
        Iris: { tts: "Iris", live: "Iris", personality: "Bold Mentor", style: ADI_VOICE_PROFILES.Iris.desc },
      },
      indianLanguagesCount: INDIAN_LANGUAGE_TTS_CATALOG.length,
      indianLanguages: INDIAN_LANGUAGE_TTS_CATALOG,
    });
  });

  router.post("/api/tts", async (req, res) => {
    try {
      const { text, language, languageCode, script, voice, ttsModel } = req.body || {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }

      const { classifyGeminiError, getLiveAI, hasGeminiApiKey } = await import("../core/aiClients.ts");
      if (!hasGeminiApiKey()) {
        return res.status(503).json({
          error: "Voice synthesis requires a configured server Gemini API key.",
          code: "GEMINI_API_KEY_MISSING",
          requestId: req.requestId,
        });
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const resolvedLangName =
        indianMeta?.name || (typeof language === "string" && language.trim() ? language.trim() : "English");
      const resolvedBcp47 =
        indianMeta?.bcp47 || (typeof languageCode === "string" && languageCode.trim() ? languageCode.trim() : "en-US");
      const resolvedScript = indianMeta?.script || (typeof script === "string" && script.trim() ? script.trim() : "");
      const canonicalAdiVoice = resolveCanonicalAdiVoice(voice);
      const voiceProfile = ADI_VOICE_PROFILES[canonicalAdiVoice];
      const requestedVoice = voiceProfile.modelName;
      const primaryModel = ttsModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-tts" : "gemini-3.8-flash-lite-tts";

      const toneHint = voiceProfile.toneHint;

      const styleDirective = indianMeta
        ? `Speak fluently and naturally in ${indianMeta.name} (${indianMeta.native}, locale ${indianMeta.bcp47}, script ${indianMeta.script}) with authentic native regional pronunciation and ${toneHint}.`
        : resolvedLangName.toLowerCase() !== "auto detect" && resolvedLangName.toLowerCase() !== "auto"
        ? `Speak fluently and naturally in ${resolvedLangName} (locale ${resolvedBcp47}${
            resolvedScript ? `, script ${resolvedScript}` : ""
          }) with native pronunciation and ${toneHint}.`
        : `Speak clearly and naturally matching the exact language of the text with authentic native pronunciation and ${toneHint}.`;

      const invokeTts = async (
        apiVersion: "v1beta" | "v1alpha",
        modelId: string,
        voiceName: string,
        withSpeechMetadata: boolean
      ) => {
        const client = getLiveAI(apiVersion);
        const part: any = { text: cleanText.slice(0, 3500) };
        if (withSpeechMetadata) {
          part.speechMetadata = { style: styleDirective };
        }
        return await client.models.generateContent({
          model: modelId,
          contents: [{ role: "user", parts: [part] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          } as any,
        });
      };

      const candidateVoices = requestedVoice === "Aoede" ? ["Aoede", "Kore"] : [requestedVoice, "Kore"];
      const attempts: Array<{
        apiVersion: "v1beta" | "v1alpha";
        modelId: string;
        voiceName: string;
        withSpeechMetadata: boolean;
      }> = [];
      for (const vName of Array.from(new Set(candidateVoices))) {
        attempts.push({ apiVersion: "v1beta", modelId: primaryModel, voiceName: vName, withSpeechMetadata: true });
        attempts.push({ apiVersion: "v1alpha", modelId: primaryModel, voiceName: vName, withSpeechMetadata: true });
        attempts.push({ apiVersion: "v1beta", modelId: primaryModel, voiceName: vName, withSpeechMetadata: false });
      }
      attempts.push({
        apiVersion: "v1beta",
        modelId: "gemini-3.8-flash-tts",
        voiceName: requestedVoice === "Aoede" ? "Kore" : requestedVoice,
        withSpeechMetadata: true,
      });
      attempts.push({
        apiVersion: "v1beta",
        modelId: "gemini-3.8-flash-lite-tts",
        voiceName: requestedVoice === "Aoede" ? "Kore" : requestedVoice,
        withSpeechMetadata: false,
      });

      let ttsResponse: any = null;
      let usedModel = primaryModel;
      let usedVoice: string = requestedVoice;
      let lastErr: any = null;

      for (const attempt of attempts) {
        try {
          const resp = await invokeTts(
            attempt.apiVersion,
            attempt.modelId,
            attempt.voiceName,
            attempt.withSpeechMetadata
          );
          const audioData =
            resp?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ||
            resp?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data;
          if (audioData) {
            ttsResponse = resp;
            usedModel = attempt.modelId;
            usedVoice = attempt.voiceName;
            break;
          }
        } catch (err: any) {
          lastErr = err;
          const classified = classifyGeminiError(err);
          if (classified.category === "missing_key" || classified.category === "auth_invalid") {
            return res.status(classified.statusCode).json({
              error: classified.message,
              code: classified.code,
              requestId: req.requestId,
            });
          }
        }
      }

      const base64Audio =
        ttsResponse?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ||
        ttsResponse?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data;

      if (!base64Audio) {
        throw lastErr || new Error("TTS model returned no audio data.");
      }

      const mimeType =
        ttsResponse?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.mimeType ||
        "audio/wav";

      res.json({
        audioBase64: base64Audio,
        mimeType,
        model: usedModel,
        voiceName: usedVoice,
        languageName: resolvedLangName,
        languageCode: resolvedBcp47,
      });
    } catch (err: any) {
      console.error(`[Server] /api/tts error requestId=${req.requestId || "unknown"}:`, err?.message || err, {
        stack: err?.stack,
      });
      const status = Number(err?.status || err?.statusCode || 500);
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: err?.message || "Failed to synthesize speech.",
        code: err?.code || "TTS_ERROR",
        requestId: req.requestId,
      });
    }
  });

  router.post("/api/tts/stream", async (req, res) => {
    let clientClosed = false;
    res.on("close", () => {
      if (!res.writableFinished) {
        clientClosed = true;
      }
    });

    try {
      const { text, language, languageCode, script, voice, ttsModel } = req.body || {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }

      const { classifyGeminiError, getLiveAI, hasGeminiApiKey } = await import("../core/aiClients.ts");
      if (!hasGeminiApiKey()) {
        return res.status(503).json({
          error: "Voice synthesis requires a configured server Gemini API key.",
          code: "GEMINI_API_KEY_MISSING",
          requestId: req.requestId,
        });
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const resolvedLangName =
        indianMeta?.name || (typeof language === "string" && language.trim() ? language.trim() : "English");
      const resolvedBcp47 =
        indianMeta?.bcp47 || (typeof languageCode === "string" && languageCode.trim() ? languageCode.trim() : "en-US");
      const resolvedScript = indianMeta?.script || (typeof script === "string" && script.trim() ? script.trim() : "");
      const canonicalAdiVoice = resolveCanonicalAdiVoice(voice);
      const voiceProfile = ADI_VOICE_PROFILES[canonicalAdiVoice];
      const requestedVoice = voiceProfile.modelName;
      const primaryModel = ttsModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-tts" : "gemini-3.8-flash-lite-tts";

      const toneHint = voiceProfile.toneHint;

      const styleDirective = indianMeta
        ? `Speak fluently and naturally in ${indianMeta.name} (${indianMeta.native}, locale ${indianMeta.bcp47}, script ${indianMeta.script}) with authentic native regional pronunciation and ${toneHint}.`
        : resolvedLangName.toLowerCase() !== "auto detect" && resolvedLangName.toLowerCase() !== "auto"
        ? `Speak fluently and naturally in ${resolvedLangName} (locale ${resolvedBcp47}${
            resolvedScript ? `, script ${resolvedScript}` : ""
          }) with native pronunciation and ${toneHint}.`
        : `Speak clearly and naturally matching the exact language of the text with authentic native pronunciation and ${toneHint}.`;

      const fallbackVoice = requestedVoice === "Aoede" ? "Kore" : "Zephyr";
      const attempts: Array<{
        apiVersion: "v1beta" | "v1alpha";
        modelId: string;
        voiceName: string;
        withSpeechMetadata: boolean;
      }> = [
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: "gemini-3.8-flash-tts", voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: false },
        { apiVersion: "v1alpha", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: "gemini-3.8-flash-tts", voiceName: fallbackVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: "Zephyr", withSpeechMetadata: true },
      ];

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      if (typeof (res as any).flushHeaders === "function") {
        (res as any).flushHeaders();
      }

      let streamedAnyChunk = false;
      let lastErr: any = null;
      let usedModel = primaryModel;
      let usedVoice: string = requestedVoice;

      for (const attempt of attempts) {
        if (clientClosed) break;
        try {
          const client = getLiveAI(attempt.apiVersion);
          const part: any = { text: cleanText.slice(0, 3500) };
          if (attempt.withSpeechMetadata) {
            part.speechMetadata = { style: styleDirective };
          }
          const responseStream = await client.models.generateContentStream({
            model: attempt.modelId,
            contents: [{ role: "user", parts: [part] }],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: attempt.voiceName },
                },
              },
            } as any,
          });

          for await (const chunk of responseStream) {
            if (clientClosed) break;
            const parts = chunk?.candidates?.[0]?.content?.parts || [];
            for (const p of parts) {
              const b64 = p?.inlineData?.data;
              if (b64) {
                streamedAnyChunk = true;
                usedModel = attempt.modelId;
                usedVoice = attempt.voiceName;
                res.write(
                  JSON.stringify({
                    audio: b64,
                    mimeType: p?.inlineData?.mimeType || "audio/l16;rate=24000",
                  }) + "\n"
                );
                if (typeof (res as any).flush === "function") {
                  (res as any).flush();
                }
              }
            }
          }

          if (streamedAnyChunk) break;
        } catch (err: any) {
          lastErr = err;
          const classified = classifyGeminiError(err);
          if (classified.category === "missing_key" || classified.category === "auth_invalid") {
            break;
          }
          if (streamedAnyChunk) break;
        }
      }

      if (!clientClosed) {
        if (!streamedAnyChunk) {
          res.write(
            JSON.stringify({
              error: lastErr?.message || "TTS stream produced no audio.",
              code: lastErr?.code || "TTS_STREAM_FAILED",
              requestId: req.requestId,
            }) + "\n"
          );
        } else {
          res.write(
            JSON.stringify({
              done: true,
              model: usedModel,
              voiceName: usedVoice,
              languageName: resolvedLangName,
              languageCode: resolvedBcp47,
            }) + "\n"
          );
        }
        res.end();
      }
    } catch (err: any) {
      console.error(`[Server] /api/tts/stream error requestId=${req.requestId || "unknown"}:`, err?.message || err, {
        stack: err?.stack,
      });
      if (!res.headersSent) {
        const status = Number(err?.status || err?.statusCode || 500);
        res.status(status >= 400 && status < 600 ? status : 500).json({
          error: err?.message || "Failed to stream speech.",
          code: err?.code || "TTS_STREAM_ERROR",
          requestId: req.requestId,
        });
      } else if (!clientClosed) {
        res.write(JSON.stringify({ error: err?.message || "Stream failed.", requestId: req.requestId }) + "\n");
        res.end();
      }
    }
  });

  return router;
}
