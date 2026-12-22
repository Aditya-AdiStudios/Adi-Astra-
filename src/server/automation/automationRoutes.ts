import express from "express";
import { requireAuthenticatedCaller } from "../security/firebaseAuth.js";

let workflowEnginePromise: Promise<typeof import("./automationEngine.js")> | null = null;

async function loadWorkflowEngine() {
  if (!workflowEnginePromise) {
    workflowEnginePromise = import("./automationEngine.js").then(async (mod) => {
      try {
        await mod.migrateLegacyWorkflowStore();
      } catch {}
      const isServerless = Boolean(process.env.VERCEL === "1" || process.env.VERCEL_ENV);
      if (!isServerless) {
        mod.startAutomationScheduler();
      }
      return mod;
    }).catch((err) => {
      workflowEnginePromise = null;
      throw err;
    });
  }
  return workflowEnginePromise;
}

export function createAutomationRoutes(deps: { authAdmin: any }) {
  const router = express.Router();

  router.get("/api/automation/workflows", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const engine = await loadWorkflowEngine();
    const [workflows, logs] = await Promise.all([
      engine.listWorkflowsAsync(caller.userId),
      engine.getExecutionLogsAsync(caller.userId, undefined, 40),
    ]);
    return res.json({ workflows, logs });
  });

  router.post("/api/automation/workflows", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const engine = await loadWorkflowEngine();
      const wf = await engine.createWorkflow(caller.userId, req.body || {});
      return res.status(201).json({ workflow: wf });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Failed to create workflow." });
    }
  });

  router.post("/api/automation/workflows/:id/pause", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const engine = await loadWorkflowEngine();
      const workflow = await engine.setWorkflowStatusAsync(caller.userId, req.params.id, "pause");
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || "Workflow not found." });
    }
  });

  router.post("/api/automation/workflows/:id/resume", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const engine = await loadWorkflowEngine();
      const workflow = await engine.setWorkflowStatusAsync(caller.userId, req.params.id, "resume");
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Failed to resume workflow." });
    }
  });

  router.post("/api/automation/workflows/:id/cancel", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const engine = await loadWorkflowEngine();
      const workflow = await engine.setWorkflowStatusAsync(caller.userId, req.params.id, "cancel");
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || "Workflow not found." });
    }
  });

  router.post("/api/automation/workflows/:id/authorize", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const engine = await loadWorkflowEngine();
      const workflow = await engine.authorizeWorkflowExternalActionsAsync(
        caller.userId,
        req.params.id,
        Boolean(req.body?.authorized)
      );
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || "Workflow not found." });
    }
  });

  router.post("/api/automation/workflows/:id/run", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const engine = await loadWorkflowEngine();
      const log = await engine.executeWorkflow(caller.userId, req.params.id, "manual", req.body?.payload);
      return res.json({ log });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Workflow execution failed." });
    }
  });

  router.delete("/api/automation/workflows/:id", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const engine = await loadWorkflowEngine();
    const deleted = await engine.deleteWorkflowAsync(caller.userId, req.params.id);
    if (!deleted) return res.status(404).json({ error: "Workflow not found." });
    return res.json({ success: true });
  });

  router.post("/api/automation/events", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const eventName = String(req.body?.eventName || "").trim();
    if (!eventName) return res.status(400).json({ error: "eventName is required." });
    const engine = await loadWorkflowEngine();
    const logs = await engine.triggerAutomationEvent(caller.userId, eventName, req.body?.payload || {});
    return res.json({ triggeredCount: logs.length, logs });
  });

  return router;
}
