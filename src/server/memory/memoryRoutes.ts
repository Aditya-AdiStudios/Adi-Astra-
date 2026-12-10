import express from "express";
import { requireAuthenticatedCaller } from "../security/firebaseAuth.js";
import {
  buildRelevantMemoryContext,
  deleteMemory,
  hydrateUserMemoriesV2,
  listMemories,
  saveMemory,
  searchMemories,
  summarizeUserMemories,
  updateMemory,
  type MemoryTier,
} from "./memoryEngine.js";

export function createMemoryRoutes(deps: { authAdmin: any }): express.Router {
  const router = express.Router();

  router.get("/api/memory", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const tier = req.query.tier ? (String(req.query.tier) as MemoryTier) : undefined;
    const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const memories = listMemories(caller.userId, { tier, projectId, limit });
    return res.json({ memories, count: memories.length });
  });

  router.post("/api/memory", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const body = req.body || {};
    const out = saveMemory(
      caller.userId,
      {
        tier: body.tier,
        projectId: body.projectId,
        title: body.title,
        content: body.content,
        tags: body.tags,
        importance: body.importance,
        userApproved: body.userApproved !== false,
        allowSensitiveExplicit: Boolean(body.allowSensitiveExplicit),
        source: body.source || "user_api",
      },
      {
        memoriesEnabled: body.memoriesEnabled !== false,
        isTemporaryChat: Boolean(body.isTemporaryChat),
        isUnpersonalized: Boolean(body.isUnpersonalized),
      }
    );
    if (!out.saved) {
      return res.status(400).json({ ok: false, error: out.blockedReason || out.error });
    }
    return res.status(201).json({ ok: true, memory: out.memory });
  });

  router.patch("/api/memory/:id", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const out = updateMemory(caller.userId, req.params.id, req.body || {});
    if (!out.ok) {
      return res.status(out.error?.includes("not found") ? 404 : 400).json(out);
    }
    return res.json(out);
  });

  router.delete("/api/memory/:id", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const out = deleteMemory(caller.userId, req.params.id);
    return res.json(out);
  });

  router.post("/api/memory/search", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const body = req.body || {};
    const memories = searchMemories(caller.userId, String(body.query || ""), {
      tier: body.tier,
      projectId: body.projectId,
      limit: Number(body.limit || 10),
    });
    return res.json({ memories, count: memories.length });
  });

  router.post("/api/memory/summarize", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const body = req.body || {};
    const summary = summarizeUserMemories(caller.userId, {
      projectId: body.projectId,
      tier: body.tier,
    });
    return res.json(summary);
  });

  router.post("/api/memory/context", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    await hydrateUserMemoriesV2(caller.userId);
    const body = req.body || {};
    const ctx = buildRelevantMemoryContext(caller.userId, String(body.prompt || ""), {
      memoriesEnabled: body.memoriesEnabled !== false,
      isTemporaryChat: Boolean(body.isTemporaryChat),
      isUnpersonalized: Boolean(body.isUnpersonalized),
      projectId: body.projectId,
      limit: Number(body.limit || 8),
    });
    return res.json(ctx);
  });

  return router;
}
