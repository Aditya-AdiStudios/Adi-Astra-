import express from "express";
import { requireAuthenticatedCaller } from "../security/firebaseAuth.js";
import {
  authorizeWorkflowExternalActionsAsync,
  createWorkflow,
  deleteWorkflowAsync,
  executeWorkflow,
  getExecutionLogsAsync,
  listWorkflowsAsync,
  setWorkflowStatusAsync,
  triggerAutomationEvent,
} from "./automationEngine.js";

export function createAutomationRoutes(deps: { authAdmin: any }) {
  const router = express.Router();

  router.get("/api/automation/workflows", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const [workflows, logs] = await Promise.all([
      listWorkflowsAsync(caller.userId),
      getExecutionLogsAsync(caller.userId, undefined, 40),
    ]);
    return res.json({ workflows, logs });
  });

  router.post("/api/automation/workflows", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const wf = await createWorkflow(caller.userId, req.body || {});
      return res.status(201).json({ workflow: wf });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Failed to create workflow." });
    }
  });

  router.post("/api/automation/workflows/:id/pause", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const workflow = await setWorkflowStatusAsync(caller.userId, req.params.id, "pause");
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || "Workflow not found." });
    }
  });

  router.post("/api/automation/workflows/:id/resume", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const workflow = await setWorkflowStatusAsync(caller.userId, req.params.id, "resume");
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Failed to resume workflow." });
    }
  });

  router.post("/api/automation/workflows/:id/cancel", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const workflow = await setWorkflowStatusAsync(caller.userId, req.params.id, "cancel");
      return res.json({ workflow });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || "Workflow not found." });
    }
  });

  router.post("/api/automation/workflows/:id/authorize", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const workflow = await authorizeWorkflowExternalActionsAsync(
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
      const log = await executeWorkflow(caller.userId, req.params.id, "manual", req.body?.payload);
      return res.json({ log });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Workflow execution failed." });
    }
  });

  router.delete("/api/automation/workflows/:id", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const deleted = await deleteWorkflowAsync(caller.userId, req.params.id);
    if (!deleted) return res.status(404).json({ error: "Workflow not found." });
    return res.json({ success: true });
  });

  router.post("/api/automation/events", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    const eventName = String(req.body?.eventName || "").trim();
    if (!eventName) return res.status(400).json({ error: "eventName is required." });
    const logs = await triggerAutomationEvent(caller.userId, eventName, req.body?.payload || {});
    return res.json({ triggeredCount: logs.length, logs });
  });

  return router;
}
