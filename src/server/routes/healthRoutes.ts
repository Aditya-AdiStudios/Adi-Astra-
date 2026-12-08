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
import { getAllOAuthConfigurationReport } from "../plugins/oauthConfig.js";
import { getPersistenceStatus } from "../storage/persistentStore.js";
import { runFullHealthCheck } from "./healthService.js";

export function createHealthRoutes(): Router {
  const router = Router();

  router.get("/api/health", async (_req, res) => {
    try {
      const report = await runFullHealthCheck();
      return res.status(report.ok ? 200 : 503).json(report);
    } catch (err: any) {
      return res.status(503).json({
        status: "error",
        ok: false,
        timestamp: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        error: err?.message || "Health check failed",
      });
    }
  });

  router.get("/api/deployment/health", async (_req, res) => {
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
        geminiConfigured: Boolean(
          process.env.ADI_GEMINI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
        ),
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
