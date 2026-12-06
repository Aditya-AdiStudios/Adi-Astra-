import { Router } from "express";
import { runFullHealthCheck } from "./healthService.ts";

export function createHealthRoutes(): Router {
  const router = Router();

  router.get("/api/health", async (_req, res) => {
    try {
      const report = await runFullHealthCheck();
      return res.status(200).json(report);
    } catch (err: any) {
      console.error("[Health] /api/health error:", err?.message || err, { stack: err?.stack });
      return res.status(500).json({
        status: "error",
        ok: false,
        apiStatus: "error",
        timestamp: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        error: err?.message || "Health check failed",
      });
    }
  });

  router.get("/api/deployment/health", async (_req, res) => {
    try {
      const [
        backendChecks,
        persistence,
        browser,
        computerUse,
        oauth,
        auteStats,
        amaiStats,
        codexStatus,
      ] = await Promise.all([
        runFullHealthCheck(),
        import("../storage/persistentStore.ts")
          .then((m) => m.getPersistenceStatus())
          .catch((e) => ({ status: "unavailable", error: e?.message })),
        import("../aute/tools/browserAgent.ts")
          .then((m) => m.probeBrowserRuntimeHealth())
          .catch((e) => ({ available: false, error: e?.message })),
        import("../aute/tools/computerUse.ts")
          .then((m) => m.probeComputerUseHealth())
          .catch((e) => ({ available: false, error: e?.message })),
        import("../plugins/oauthConfig.ts")
          .then((m) => m.getAllOAuthConfigurationReport())
          .catch(() => null),
        Promise.all([
          import("../aute/index.ts").then((m) => m.initializeAuteRegistry()).catch(() => null),
          import("../aute/toolRegistry.ts").catch(() => null),
          import("../aute/automationEngine.ts").catch(() => null),
          import("../automation/automationEngine.ts").catch(() => null),
        ]).then(([, reg, auteEng, wfEng]) => ({
          toolCount: reg?.globalToolRegistry?.listAll?.()?.length ?? 0,
          automationExecutorRegistered: auteEng?.isAutomationExecutorRegistered?.() ?? false,
          auteSchedulerRunning: auteEng?.isAuteAutomationSchedulerRunning?.() ?? false,
          workflowSchedulerRunning: wfEng?.isWorkflowSchedulerRunning?.() ?? false,
        })),
        import("../amai/agents.ts")
          .then((m) => ({ agentCount: Object.keys(m.AMAI_AGENT_PROFILES || {}).length }))
          .catch(() => ({ agentCount: 0 })),
        import("../codexSandboxManager.ts")
          .then((m) => m.getActiveSandboxProviderStatus())
          .catch(() => ({ activeProvider: "unavailable" })),
      ]);

      const isVercel = Boolean(process.env.VERCEL === "1" || process.env.VERCEL_ENV);

      res.json({
        status: backendChecks.status,
        ok: backendChecks.ok,
        timestamp: backendChecks.timestamp,
        uptimeSec: backendChecks.uptimeSec,
        runtime: backendChecks.runtime,
        availability: backendChecks.availability,
        checks: backendChecks.checks,
        persistence,
        aute: auteStats,
        amai: amaiStats,
        browser,
        computerUse,
        oauth: oauth
          ? {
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
            }
          : { configuredCount: 0, totalCount: 0 },
        codex: codexStatus,
        geminiConfigured: backendChecks.availability.gemini,
        deployment: {
          nodeEnv: process.env.NODE_ENV || "development",
          runtimePlatform: backendChecks.runtime.platform,
          vercelServerlessApiEnabled: true,
          requiresNodeServerForWebSockets: !isVercel,
        },
      });
    } catch (err: any) {
      console.error("[Health] /api/deployment/health error:", err?.message || err, { stack: err?.stack });
      res.status(500).json({ status: "error", error: err?.message || "Health probe failed" });
    }
  });

  return router;
}
