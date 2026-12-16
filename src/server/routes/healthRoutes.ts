import { Router } from "express";
import { AMAI_AGENT_PROFILES } from "../amai/agents.js";
import {
  isAutomationExecutorRegistered,
  isAuteAutomationSchedulerRunning,
} from "../aute/automationEngine.js";
import { globalToolRegistry } from "../aute/toolRegistry.js";
import { probeBrowserRuntimeHealth } from "../aute/tools/browserAgent.js";
import { probeComputerUseHealth } from "../aute/tools/computerUse.js";
import { isWorkflowSchedulerRunning } from "../automation/automationEngine.js";
import { getActiveSandboxProviderStatus } from "../codexSandboxManager.js";
import { hasGeminiApiKey } from "../core/aiClients.js";
import { getAllOAuthConfigurationReport } from "../plugins/oauthConfig.js";
import { getPublicReleasePayload } from "../../shared/releaseInfo.js";
import { getPersistenceStatus } from "../storage/persistentStore.js";
import { runFullHealthCheck } from "./healthService.js";

export function createHealthRoutes(): Router {
  const router = Router();

  router.get("/api/version", (_req, res) => {
    const isProd =
      process.env.NODE_ENV === "production" ||
      process.env.VERCEL === "1" ||
      process.env.VERCEL_ENV === "production";
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    return res.status(200).json(getPublicReleasePayload(isProd ? "production" : "development"));
  });

  router.get("/api/health", async (_req, res) => {
    try {
      const report = await runFullHealthCheck();
      return res.status(200).json(report);
    } catch (err: any) {
      return res.status(500).json({
        status: "error",
        ok: false,
        timestamp: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        error: err?.message || "Health check failed",
      });
    }
  });

  router.get("/api/deployment/health", async (req, res) => {
    try {
      const [persistence, browser, computerUse, backendChecks] = await Promise.all([
        getPersistenceStatus(),
        probeBrowserRuntimeHealth(),
        probeComputerUseHealth(),
        runFullHealthCheck(),
      ]);
      const oauth = getAllOAuthConfigurationReport();
      const isVercel = Boolean(process.env.VERCEL === "1" || process.env.VERCEL_ENV);

      res.json({
        status: backendChecks.status,
        ok: backendChecks.ok,
        timestamp: backendChecks.timestamp,
        uptimeSec: backendChecks.uptimeSec,
        release: backendChecks.release,
        checks: backendChecks.checks,
        persistence,
        aute: {
          toolCount: globalToolRegistry.listAll().length,
          automationExecutorRegistered: isAutomationExecutorRegistered(),
          auteSchedulerRunning: isAuteAutomationSchedulerRunning(),
          workflowSchedulerRunning: isWorkflowSchedulerRunning(),
        },
        amai: {
          agentCount: Object.keys(AMAI_AGENT_PROFILES).length,
        },
        browser,
        computerUse,
        oauth: {
          oauthStateSecretConfigured: oauth.oauthStateSecretConfigured,
          configuredCount: oauth.summary.oauthConfiguredCount,
          totalCount: oauth.summary.totalProviders,
          configuredProviders: oauth.providers.filter((p) => p.oauthConfigured).map((p) => p.providerId),
          missingCredentials: oauth.providers
            .filter((p) => p.supportsOAuth && !p.oauthConfigured)
            .map((p) => ({
              provider: p.providerId,
              missingEnv: p.missingEnvVars,
            })),
        },
        codex: getActiveSandboxProviderStatus(),
        geminiConfigured: hasGeminiApiKey(req),
        deployment: {
          nodeEnv: process.env.NODE_ENV || "development",
          runtimePlatform: backendChecks.runtime.platform,
          vercelServerlessApiEnabled: true,
          requiresNodeServerForWebSockets: !isVercel,
        },
      });
    } catch (err: any) {
      res.status(500).json({ status: "error", error: err?.message || "Health probe failed" });
    }
  });

  return router;
}
