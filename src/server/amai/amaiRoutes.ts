import express from "express";
import { resolveCallerIdentity } from "../security/firebaseAuth.js";
import { listPublicAgentProfiles } from "./agents.js";
import { cancelAmaiRun, getAmaiRunRecord } from "./runStore.js";
import { runAmaiOrchestration } from "./supervisor.js";

export function createAmaiRoutes(deps: { authAdmin: any }) {
  const router = express.Router();

  router.get("/api/amai/agents", (_req, res) => {
    return res.json({ agents: listPublicAgentProfiles() });
  });

  const normalizeRequestBody = (body: any, prompt: string) => {
    const attachments = Array.isArray(body?.attachments)
      ? body.attachments.slice(0, 8).map((a: any, idx: number) => ({
          fileId: typeof a?.fileId === "string" ? a.fileId : undefined,
          name: String(a?.name || a?.filename || `attachment-${idx + 1}`),
          type: String(a?.type || a?.mimeType || "application/octet-stream"),
          dataUrl: typeof a?.dataUrl === "string" ? a.dataUrl : undefined,
        }))
      : undefined;
    return {
      ...body,
      prompt,
      ...(typeof body?.idempotencyKey === "string" && body.idempotencyKey.trim()
        ? { idempotencyKey: body.idempotencyKey.trim() }
        : {}),
      ...(attachments ? { attachments } : {}),
    };
  };

  router.get("/api/amai/runs/:runId", async (req, res) => {
    const caller = await resolveCallerIdentity(req, deps.authAdmin);
    const runId = String(req.params.runId || "").trim();
    if (!runId) {
      return res.status(400).json({ error: "runId is required." });
    }
    const record = await getAmaiRunRecord(caller.userId || "anonymous", runId);
    if (!record) {
      return res.status(404).json({ error: "AMAI run not found." });
    }
    return res.json(record);
  });

  router.post("/api/amai/runs/:runId/cancel", async (req, res) => {
    const caller = await resolveCallerIdentity(req, deps.authAdmin);
    const runId = String(req.params.runId || "").trim();
    if (!runId) {
      return res.status(400).json({ error: "runId is required." });
    }
    const outcome = await cancelAmaiRun(caller.userId || "anonymous", runId);
    if (!outcome.cancelled && !outcome.record) {
      return res.status(404).json({ error: outcome.reason || "Run not found." });
    }
    return res.json(outcome);
  });

  router.post("/api/amai/run", async (req, res) => {
    const caller = await resolveCallerIdentity(req, deps.authAdmin);
    const prompt = String(req.body?.prompt || req.body?.objective || "").trim();
    if (!prompt) {
      return res.status(400).json({ error: "prompt is required." });
    }
    try {
      const result = await runAmaiOrchestration({
        userId: caller.userId || "anonymous",
        isAuthenticated: caller.isAuthenticated,
        request: normalizeRequestBody(req.body, prompt),
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "AMAI orchestration failed." });
    }
  });

  router.post("/api/amai/run/stream", async (req, res) => {
    const caller = await resolveCallerIdentity(req, deps.authAdmin);
    const prompt = String(req.body?.prompt || req.body?.objective || "").trim();
    if (!prompt) {
      return res.status(400).json({ error: "prompt is required." });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    let closed = false;
    res.on("close", () => {
      closed = true;
    });

    const keepaliveTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      try {
        res.write(": keepalive\n\n");
      } catch {}
    }, 3000);

    const sendEvent = (eventName: string, payload: any) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(`event: ${eventName}\n`);
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {}
    };

    try {
      const result = await runAmaiOrchestration({
        userId: caller.userId || "anonymous",
        isAuthenticated: caller.isAuthenticated,
        request: normalizeRequestBody(req.body, prompt),
        onRunStarted: (info) => {
          sendEvent("run_started", info);
        },
        onTimelineCard: (card) => {
          sendEvent("timeline_card", card);
        },
        onTextDelta: (delta, fullText) => {
          sendEvent("text_delta", { delta, fullText });
        },
      });
      if (!closed && !res.writableEnded) {
        sendEvent("done", result);
        return res.end();
      }
      return;
    } catch (err: any) {
      if (!closed && !res.writableEnded) {
        sendEvent("error", { error: err?.message || "AMAI stream orchestration failed." });
        return res.end();
      }
      return;
    } finally {
      clearInterval(keepaliveTimer);
    }
  });

  return router;
}
