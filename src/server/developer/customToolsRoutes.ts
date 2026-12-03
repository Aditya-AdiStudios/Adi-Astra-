import express from "express";
import { requireAuthenticatedCaller } from "../security/firebaseAuth.ts";
import {
  createOrUpdateDeveloperTool,
  deleteDeveloperToolAsync,
  getDeveloperToolAsync,
  invokeDeveloperCustomTool,
  listDeveloperToolsAsync,
} from "./customToolsEngine.ts";

export function createCustomToolsRoutes(deps: { authAdmin: any }): express.Router {
  const router = express.Router();

  router.get("/api/developer/tools", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const tools = await listDeveloperToolsAsync(caller.userId);
    return res.json({ tools });
  });

  router.post("/api/developer/tools", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const tool = await createOrUpdateDeveloperTool(caller.userId, req.body || {});
      return res.status(201).json({ ok: true, tool });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Invalid custom tool configuration" });
    }
  });

  router.post("/api/developer/tools/:toolId/test", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const spec = await getDeveloperToolAsync(caller.userId, req.params.toolId);
    if (!spec) {
      return res.status(404).json({ ok: false, error: "Custom tool not found" });
    }
    try {
      const out = await invokeDeveloperCustomTool(spec, req.body?.args || {});
      return res.json(out);
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Custom tool invocation failed" });
    }
  });

  router.delete("/api/developer/tools/:toolId", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const deleted = await deleteDeveloperToolAsync(caller.userId, req.params.toolId);
    return res.json({ ok: true, deleted });
  });

  return router;
}
