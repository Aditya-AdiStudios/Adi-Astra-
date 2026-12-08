import express from "express";
import { resolveCallerIdentity } from "../security/firebaseAuth.js";
import { listPublicAgentProfiles } from "./agents.js";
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
      ...(attachments ? { attachments } : {}),
    };
  };

  router.post("/api/amai/run", async (req, res) => {
    const caller = await resolveCallerIdentity(req, deps.authAdmin);
    const prompt = String(req.body?.prompt || req.body?.objective || "").trim();
    if (!prompt) {
      return res.status(400).json({ error: "prompt is required." });
    }
    const ac = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });
    try {
      const result = await runAmaiOrchestration({
        userId: caller.userId || "anonymous",
        isAuthenticated: caller.isAuthenticated,
        request: normalizeRequestBody(req.body, prompt),
        signal: ac.signal,
      });
      return res.json(result);
    } catch (err: any) {
      if (ac.signal.aborted) {
        return res.status(499).json({ error: "AMAI orchestration stopped by client." });
      }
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
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    let closed = false;
    const ac = new AbortController();
    req.on("close", () => {
      closed = true;
      if (!res.writableEnded) ac.abort();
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
        signal: ac.signal,
        onTimelineCard: (card) => {
          sendEvent("timeline_card", card);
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
