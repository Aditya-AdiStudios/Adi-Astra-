import { Router } from "express";
import type { AuteToolContext } from "../../types/aute.js";
import {
  checkUserRateLimit,
  requireAuthenticatedCaller,
  resolveCallerIdentity,
} from "../security/firebaseAuth.js";
import {
  AuteActivityTracker,
  addUserMcpServer,
  approveAndToggleMcpServerAsync,
  deleteUserMcpServerAsync,
  disconnectMcpServer,
  discoverMcpServerTools,
  ensureAuteAutomationExecutorWired,
  getModelCapabilitiesCatalog,
  getUserAuteAuditLogAsync,
  getUserPermissionPolicy,
  globalToolRegistry,
  hydrateUserMcpServers,
  hydrateUserPermissionPolicy,
  initializeAuteRegistry,
  listUserMcpServersAsync,
  readMcpServerResource,
  reconnectMcpServer,
  runDeepResearch,
  syncMcpServerToolsInRegistry,
  testMcpServerConnection,
  toolExecutionEngine,
  toolSelectionEngine,
  updateUserPermissionPolicyAsync,
} from "./index.js";
import { globalOrchestrator } from "./orchestrator.js";
import {
  deleteUserMemoryRecord,
  hydrateAuteUserMemories,
  isUserMemoryEnabled,
  listUserMemories,
  saveUserMemory,
  setUserMemoryEnabled,
  updateUserMemoryRecord,
} from "./memoryEngine.js";

let auteAutomationPromise: Promise<typeof import("./automationEngine.js")> | null = null;
async function loadAuteAutomationEngine() {
  if (!auteAutomationPromise) {
    auteAutomationPromise = import("./automationEngine.js").then(async (mod) => {
      try {
        await mod.migrateLegacyAuteAutomations();
      } catch {}
      await ensureAuteAutomationExecutorWired();
      return mod;
    }).catch((err) => {
      auteAutomationPromise = null;
      throw err;
    });
  }
  return auteAutomationPromise;
}
import {
  createOrUpdateCustomTool,
  deleteUserCustomToolAsync,
  hydrateUserCustomTools,
  listUserCustomToolsAsync,
} from "./customTools.js";
import { hydrateDeveloperTools } from "../developer/customToolsEngine.js";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.js";
import { getBrowserRuntimeStatus, probeBrowserRuntimeHealth } from "./tools/browserAgent.js";
import { getComputerUseRuntimeStatus, probeComputerUseHealth } from "./tools/computerUse.js";

import { initSseResponse, flushSseResponse } from "../core/streamHelpers.js";

export interface AuteRoutesOptions {
  authAdmin?: any;
}

const TOOL_CONTEXT_CACHE_TTL_MS = 20_000;

export function createAuteRoutes(options: AuteRoutesOptions = {}): Router {
  const router = Router();
  const authAdmin = options.authAdmin;

  initializeAuteRegistry();

  const toolContextCache = new Map<string, { policy: any; mcpList: any[]; expiresAt: number }>();
  const toolContextInFlight = new Map<string, Promise<{ policy: any; mcpList: any[] }>>();

  const invalidateUserToolContextCache = (userId?: string) => {
    if (!userId) return;
    toolContextCache.delete(userId);
    toolContextInFlight.delete(userId);
  };

  async function buildToolContext(req: any, signal?: AbortSignal): Promise<AuteToolContext> {
    const caller = await resolveCallerIdentity(req, authAdmin);
    if (caller.isAuthenticated && caller.userId) {
      const uid = caller.userId;
      let hydrated = toolContextCache.get(uid);
      if (!hydrated || Date.now() >= hydrated.expiresAt) {
        let pending = toolContextInFlight.get(uid);
        if (!pending) {
          pending = (async () => {
            const [policy, mcpList] = await Promise.all([
              hydrateUserPermissionPolicy(uid, true),
              hydrateUserMcpServers(uid).catch(() => []),
              hydrateUserPluginsFromStore(uid).catch(() => []),
              hydrateUserCustomTools(uid).catch(() => []),
              hydrateDeveloperTools(uid).catch(() => []),
            ]);
            const entry = {
              policy,
              mcpList,
              expiresAt: Date.now() + TOOL_CONTEXT_CACHE_TTL_MS,
            };
            if (toolContextCache.size > 200) {
              const oldest = toolContextCache.keys().next().value;
              if (oldest) toolContextCache.delete(oldest);
            }
            toolContextCache.set(uid, entry);
            return { policy, mcpList };
          })().finally(() => {
            toolContextInFlight.delete(uid);
          });
          toolContextInFlight.set(uid, pending);
        }
        const resolved = await pending;
        hydrated = { ...resolved, expiresAt: Date.now() + TOOL_CONTEXT_CACHE_TTL_MS };
      }

      for (const m of hydrated.mcpList) {
        if (m.approved && m.enabled) syncMcpServerToolsInRegistry(m, globalToolRegistry);
      }
      return {
        userId: uid,
        isAuthenticated: true,
        grantedPermissions: hydrated.policy.allowedScopes,
        signal,
      };
    }

    const guestPolicy = getUserPermissionPolicy("anonymous", false);
    return {
      userId: "anonymous",
      isAuthenticated: false,
      grantedPermissions: guestPolicy.allowedScopes,
      signal,
    };
  }

  // 1. Discover AUTE Tools + Availability + Runtime Statuses
  router.get("/api/aute/tools", async (req, res, next) => {
    try {
      const ctx = await buildToolContext(req);
      const tools = await globalToolRegistry.describeForContext(ctx);
      res.json({
        tools,
        browserRuntime: getBrowserRuntimeStatus(),
        computerUseRuntime: getComputerUseRuntimeStatus(),
        isAuthenticated: ctx.isAuthenticated,
      });
    } catch (err) {
      next(err);
    }
  });

  // 2. Honest Model Capability Catalog (no internal providerModelId exposure)
  router.get("/api/aute/capabilities", (_req, res) => {
    res.json({
      models: getModelCapabilitiesCatalog(),
      browserRuntime: getBrowserRuntimeStatus(),
      computerUseRuntime: getComputerUseRuntimeStatus(),
    });
  });

  // 3. Tool Selection Preview
  router.post("/api/aute/select", async (req, res) => {
    const ctx = await buildToolContext(req);
    const { prompt, creationMode, maxTools } = req.body || {};
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "prompt is required" });
    }
    const selection = await toolSelectionEngine.selectForTask({
      prompt,
      ctx,
      creationMode,
      maxTools,
    });
    res.json({
      selected: selection.selected.map((t) => ({
        id: t.id,
        name: t.name,
        displayName: t.displayName,
        category: t.category,
        description: t.description,
      })),
      discovery: selection.discovery,
      excludedCount: selection.excluded.length,
    });
  });

  // 4. Execute Single AUTE Tool Safely
  router.post("/api/aute/execute", async (req, res) => {
    const ctx = await buildToolContext(req);
    const rateKey = ctx.isAuthenticated
      ? `aute:exec:${ctx.userId}`
      : `aute:exec:ip:${req.ip || "unknown"}`;
    const rate = checkUserRateLimit(rateKey, 45, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Rate limit exceeded. Retry in ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const { toolName, args, confirmationToken, confirmed } = req.body || {};
    if (!toolName || typeof toolName !== "string") {
      return res.status(400).json({ error: "toolName is required" });
    }

    if (confirmed === true && ctx.isAuthenticated) {
      ctx.confirmedActions = new Set([toolName]);
    }

    const ac = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });
    ctx.signal = ac.signal;

    const tracker = new AuteActivityTracker();
    const result = await toolExecutionEngine.execute({
      toolNameOrId: toolName,
      args: args && typeof args === "object" ? args : {},
      ctx,
      confirmationToken: typeof confirmationToken === "string" ? confirmationToken : undefined,
      tracker,
    });

    const status = result.requiresConfirmation ? 409 : result.success ? 200 : 400;
    return res.status(status).json({
      ...result,
      timeline: tracker.getEvents(),
    });
  });

  // 5. Autonomous Multi-Step Agent Stream (SSE)
  router.post("/api/aute/agent/stream", async (req, res) => {
    const ctx = await buildToolContext(req);
    const rateKey = ctx.isAuthenticated
      ? `aute:agent:${ctx.userId}`
      : `aute:agent:ip:${req.ip || "unknown"}`;
    const rate = checkUserRateLimit(rateKey, 20, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Rate limit exceeded. Retry in ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const { objective, history, model, systemInstruction, confirmedTools } = req.body || {};
    if (!objective || typeof objective !== "string") {
      return res.status(400).json({ error: "objective is required" });
    }

    if (Array.isArray(confirmedTools) && ctx.isAuthenticated) {
      ctx.confirmedActions = new Set(confirmedTools.map((s: any) => String(s)));
    }

    initSseResponse(res);

    const ac = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });

    const sendEvent = (eventType: string, data: any) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify({ type: eventType, data })}\n\n`);
      flushSseResponse(res);
    };

    ctx.signal = ac.signal;
    ctx.onTimelineEvent = (ev) => sendEvent("timeline", ev);

    try {
      const outcome = await globalOrchestrator.runAutonomousAgent({
        objective,
        history: Array.isArray(history) ? history : undefined,
        ctx,
        requestedModel: typeof model === "string" ? model : "auto",
        systemInstruction: typeof systemInstruction === "string" ? systemInstruction : undefined,
        onTextDelta: (chunk) => sendEvent("delta", { text: chunk }),
        onPlan: (steps) => sendEvent("plan", { steps }),
      });

      if (outcome.sources.length > 0) sendEvent("sources", outcome.sources);
      if (outcome.artifacts.length > 0) sendEvent("artifacts", outcome.artifacts);
      if (outcome.pendingConfirmation) sendEvent("confirmation", outcome.pendingConfirmation);
      sendEvent("done", outcome);
      res.write("data: [DONE]\n\n");
      flushSseResponse(res);
      res.end();
    } catch (err: any) {
      sendEvent("error", { error: err?.message || "Agent execution failed." });
      res.write("data: [DONE]\n\n");
      flushSseResponse(res);
      res.end();
    }
  });

  // 6. Deep Research Streaming Pipeline (SSE)
  const handleResearchStream = async (req: any, res: any) => {
    const ctx = await buildToolContext(req);
    const rateKey = ctx.isAuthenticated
      ? `aute:research:${ctx.userId}`
      : `aute:research:ip:${req.ip || "unknown"}`;
    const rate = checkUserRateLimit(rateKey, 15, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Rate limit exceeded. Retry in ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const { topic, depth, maxSourcesToRead } = req.body || {};
    if (!topic || typeof topic !== "string") {
      return res.status(400).json({ error: "topic is required" });
    }

    initSseResponse(res);

    const ac = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });

    const sendEvent = (eventType: string, data: any) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify({ type: eventType, data })}\n\n`);
      flushSseResponse(res);
    };

    try {
      const output = await runDeepResearch({
        topic,
        depth: depth === "standard" ? "standard" : "deep",
        maxSourcesToRead: typeof maxSourcesToRead === "number" ? maxSourcesToRead : undefined,
        signal: ac.signal,
        onTimelineEvent: (ev) => sendEvent("timeline", ev),
      });
      sendEvent("done", output);
      res.write("data: [DONE]\n\n");
      res.end();
    } catch (err: any) {
      sendEvent("error", { error: err?.message || "Deep Research failed." });
      res.write("data: [DONE]\n\n");
      res.end();
    }
  };

  router.post("/api/aute/research/stream", handleResearchStream);
  router.post("/api/research/stream", handleResearchStream);

  // 7. MCP Server Management (Authenticated User-Scoped)
  router.get("/api/aute/mcp/servers", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    res.json({ servers: await listUserMcpServersAsync(caller.userId) });
  });

  router.post("/api/aute/mcp/servers", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { name, description, transport, endpointUrl, command, args, authHeaders } = req.body || {};
      const created = await addUserMcpServer({
        userId: caller.userId,
        name,
        description,
        transport: transport || "streamable_http",
        endpointUrl,
        command,
        args,
        authHeaders,
      });
      res.status(201).json({ server: created });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to register MCP server." });
    }
  });

  router.post("/api/aute/mcp/servers/:serverId/approve", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { approved, enabled, allowedTools } = req.body || {};
      const updated = await approveAndToggleMcpServerAsync(caller.userId, req.params.serverId, {
        approved,
        enabled,
        allowedTools,
      });
      res.json({ server: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to update MCP approval." });
    }
  });

  router.post("/api/aute/mcp/servers/:serverId/discover", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const updated = await discoverMcpServerTools(caller.userId, req.params.serverId);
      res.json({ server: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to discover MCP tools." });
    }
  });

  router.post("/api/aute/mcp/servers/:serverId/test", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const result = await testMcpServerConnection(caller.userId, req.params.serverId);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || "MCP test failed." });
    }
  });

  router.post("/api/aute/mcp/servers/:serverId/disconnect", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await disconnectMcpServer(caller.userId, req.params.serverId);
    res.json({ success: true });
  });

  router.post("/api/aute/mcp/servers/:serverId/reconnect", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const updated = await reconnectMcpServer(caller.userId, req.params.serverId);
      res.json({ server: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to reconnect MCP server." });
    }
  });

  router.post("/api/aute/mcp/servers/:serverId/resources/read", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const uri = String(req.body?.uri || "").trim();
      if (!uri) return res.status(400).json({ error: "uri is required." });
      const data = await readMcpServerResource(caller.userId, req.params.serverId, uri);
      res.json({ success: true, data });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to read MCP resource." });
    }
  });

  router.delete("/api/aute/mcp/servers/:serverId", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await deleteUserMcpServerAsync(caller.userId, req.params.serverId);
    invalidateUserToolContextCache(caller.userId);
    res.json({ success: true });
  });

  // 8. User Permissions & Audit Logs
  router.get("/api/aute/permissions", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    res.json({ policy: await hydrateUserPermissionPolicy(caller.userId, true) });
  });

  router.post("/api/aute/permissions", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { allowedScopes, deniedTools, approvedTools, allowBrowserAgent, allowComputerUse } =
      req.body || {};
    const updated = await updateUserPermissionPolicyAsync(caller.userId, {
      ...(Array.isArray(allowedScopes) ? { allowedScopes } : {}),
      ...(Array.isArray(deniedTools) ? { deniedTools } : {}),
      ...(Array.isArray(approvedTools) ? { approvedTools } : {}),
      ...(typeof allowBrowserAgent === "boolean" ? { allowBrowserAgent } : {}),
      ...(typeof allowComputerUse === "boolean" ? { allowComputerUse } : {}),
    });
    invalidateUserToolContextCache(caller.userId);
    res.json({ policy: updated });
  });

  router.get("/api/aute/audit", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const limit = Number(req.query.limit || 50);
    res.json({ entries: await getUserAuteAuditLogAsync(caller.userId, limit) });
  });

  // 9. Browser & Computer Use Honest Runtime Status
  router.get("/api/aute/browser/status", async (req, res) => {
    if (req.query.probe === "1" || req.query.probe === "true") {
      return res.json(await probeBrowserRuntimeHealth());
    }
    res.json(getBrowserRuntimeStatus());
  });

  router.get("/api/aute/computer-use/status", async (req, res) => {
    if (req.query.probe === "1" || req.query.probe === "true") {
      return res.json(await probeComputerUseHealth());
    }
    res.json(getComputerUseRuntimeStatus());
  });

  // 13. Memory Intelligence (User-Scoped + Privacy Controls)
  router.get("/api/memories/settings", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await hydrateAuteUserMemories(caller.userId);
    res.json({ memoryEnabled: isUserMemoryEnabled(caller.userId) });
  });

  router.post("/api/memories/settings", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await hydrateAuteUserMemories(caller.userId);
    const { memoryEnabled } = req.body || {};
    if (typeof memoryEnabled !== "boolean") {
      return res.status(400).json({ error: "memoryEnabled boolean is required." });
    }
    const updated = setUserMemoryEnabled(caller.userId, memoryEnabled);
    res.json(updated);
  });

  router.get("/api/memories", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await hydrateAuteUserMemories(caller.userId);
    const memories = listUserMemories(caller.userId, {
      category: typeof req.query.category === "string" ? (req.query.category as any) : undefined,
      projectId: typeof req.query.projectId === "string" ? req.query.projectId : undefined,
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({ memoryEnabled: isUserMemoryEnabled(caller.userId), memories });
  });

  router.post("/api/memories", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await hydrateAuteUserMemories(caller.userId);
    const { content, category, projectId, key, tags, explicitlyApproved, temporaryChat } = req.body || {};
    const saved = saveUserMemory({
      userId: caller.userId,
      content: String(content || ""),
      category: category || "long_term",
      projectId: typeof projectId === "string" ? projectId : undefined,
      key: typeof key === "string" ? key : undefined,
      tags: Array.isArray(tags) ? tags : undefined,
      explicitlyApproved: Boolean(explicitlyApproved),
      temporaryChat: Boolean(temporaryChat),
    });
    if (!saved.ok) {
      return res.status(saved.blockedReason ? 403 : 400).json(saved);
    }
    res.status(201).json(saved);
  });

  router.patch("/api/memories/:memoryId", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await hydrateAuteUserMemories(caller.userId);
    try {
      const updated = updateUserMemoryRecord(caller.userId, String(req.params.memoryId || ""), req.body || {});
      if (!updated) return res.status(404).json({ error: "Memory record not found." });
      res.json({ memory: updated });
    } catch (err: any) {
      res.status(403).json({ error: err?.message || "Failed to update memory." });
    }
  });

  router.delete("/api/memories/:memoryId", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    await hydrateAuteUserMemories(caller.userId);
    const removed = deleteUserMemoryRecord(caller.userId, String(req.params.memoryId || ""));
    if (!removed) return res.status(404).json({ error: "Memory record not found." });
    res.json({ success: true });
  });

  // 14. Adi Automation Engine (Workflows, Scheduling & Webhooks)
  router.get("/api/automations", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const auto = await loadAuteAutomationEngine();
    const [workflows, runs] = await Promise.all([
      auto.listUserAutomationsAsync(caller.userId),
      auto.getUserAutomationRunHistoryAsync(caller.userId, undefined, 50),
    ]);
    res.json({ workflows, runs });
  });

  router.post("/api/automations", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const auto = await loadAuteAutomationEngine();
      const {
        name,
        description,
        triggerType,
        intervalMs,
        runAt,
        dailyUtcHour,
        condition,
        steps,
        preAuthorizedMutations,
        maxRuns,
      } = req.body || {};
      const created = await auto.createAutomationWorkflowAsync({
        userId: caller.userId,
        name,
        description,
        triggerType: triggerType || "one_time",
        intervalMs,
        runAt,
        dailyUtcHour,
        condition,
        steps,
        preAuthorizedMutations: Boolean(preAuthorizedMutations),
        maxRuns,
      });
      res.status(201).json({ workflow: created });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to create automation workflow." });
    }
  });

  router.post("/api/automations/:workflowId/run", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const auto = await loadAuteAutomationEngine();
    const workflows = await auto.listUserAutomationsAsync(caller.userId);
    const owned = workflows.find((w) => w.id === req.params.workflowId);
    if (!owned) return res.status(404).json({ error: "Automation workflow not found." });
    try {
      const runLog = await auto.executeAutomationWorkflow(
        owned.id,
        "manual",
        req.body && typeof req.body === "object" ? req.body : {}
      );
      res.json({
        success: runLog.status === "succeeded",
        requiresConfirmation: runLog.status === "awaiting_confirmation",
        runLog,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Execution failed." });
    }
  });

  router.post("/api/automations/:workflowId/pause", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const auto = await loadAuteAutomationEngine();
    const updated = await auto.updateAutomationStatusAsync(caller.userId, String(req.params.workflowId || ""), "paused");
    if (!updated) return res.status(404).json({ error: "Automation workflow not found." });
    res.json({ workflow: updated });
  });

  router.post("/api/automations/:workflowId/resume", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const auto = await loadAuteAutomationEngine();
    const preAuth =
      typeof req.body?.preAuthorizedMutations === "boolean"
        ? req.body.preAuthorizedMutations
        : undefined;
    const updated = await auto.updateAutomationStatusAsync(
      caller.userId,
      String(req.params.workflowId || ""),
      "active",
      preAuth
    );
    if (!updated) return res.status(404).json({ error: "Automation workflow not found." });
    res.json({ workflow: updated });
  });

  router.delete("/api/automations/:workflowId", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const auto = await loadAuteAutomationEngine();
    const deleted = await auto.deleteAutomationWorkflowAsync(caller.userId, String(req.params.workflowId || ""));
    if (!deleted) return res.status(404).json({ error: "Automation workflow not found." });
    res.json({ success: true });
  });

  router.post("/api/automations/webhook/:workflowId", async (req, res) => {
    const auto = await loadAuteAutomationEngine();
    const providedSecret = String(
      req.headers["x-adi-webhook-secret"] || req.query.secret || req.body?.secret || ""
    );
    const result = await auto.handleAutomationWebhook(
      String(req.params.workflowId || ""),
      providedSecret,
      req.body && typeof req.body === "object" ? req.body : {}
    );
    res.status(result.status).json(result.body);
  });

  // 15. Developer Custom Tools (User-Scoped, SSRF-Protected, Encrypted Auth)
  router.get("/api/custom-tools", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    res.json({ tools: await listUserCustomToolsAsync(caller.userId) });
  });

  router.post("/api/custom-tools", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const created = await createOrUpdateCustomTool({
        ...(req.body || {}),
        userId: caller.userId,
      });
      res.status(201).json({ tool: created });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "Failed to register custom tool." });
    }
  });

  router.delete("/api/custom-tools/:toolId", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const deleted = await deleteUserCustomToolAsync(caller.userId, String(req.params.toolId || ""));
    if (!deleted) return res.status(404).json({ error: "Custom tool not found." });
    res.json({ success: true });
  });

  return router;
}
