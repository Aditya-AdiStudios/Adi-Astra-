import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { IncomingMessage, ServerResponse } from "http";
import { extractUserGeminiApiKeysFromRequest, runWithGeminiKeyContext } from "./aiClients.js";
import { MAX_UPLOAD_LIMIT_MB, rejectOversizedAttachmentsMiddleware } from "./uploadGuard.js";

export function configureCorsMiddleware(app: Express): void {
  const configuredCorsOrigins = new Set(
    [
      "https://adi-ai-astra.vercel.app",
      process.env.APP_URL || "",
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
      process.env.RENDER_EXTERNAL_URL || "",
      ...String(process.env.CORS_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ]
      .map((u) => u.replace(/\/+$/, ""))
      .filter(Boolean)
  );

  const isAllowedCorsOrigin = (origin: string): boolean => {
    const normalized = origin.trim().replace(/\/+$/, "");
    if (!normalized) return false;
    if (configuredCorsOrigins.has(normalized)) return true;
    try {
      const parsed = new URL(normalized);
      const host = parsed.hostname.toLowerCase();
      if (host === "localhost" || host === "127.0.0.1") return true;
      if (/^adi-ai-astra(?:-[a-z0-9-]+)?\.vercel\.app$/.test(host)) return true;
      if (host === "aistudio.google.com" || host.endsWith(".run.app") || host.endsWith(".scf.usercontent.goog")) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = String(req.headers.origin || "").trim();
    const isPublicGatewayOrMedia =
      req.path.startsWith("/api/v1/") ||
      req.path.startsWith("/v1/") ||
      req.path === "/api/health" ||
      req.path === "/healthz" ||
      req.path === "/_health" ||
      req.path === "/api/image/proxy" ||
      req.path.startsWith("/api/codex/preview/");

    if (origin && isAllowedCorsOrigin(origin)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header("Access-Control-Allow-Credentials", "true");
      res.header("Vary", "Origin");
    } else if (isPublicGatewayOrMedia) {
      res.header("Access-Control-Allow-Origin", "*");
    }
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header(
      "Access-Control-Allow-Headers",
      "Origin, X-Requested-With, Content-Type, Accept, Authorization, x-api-key, x-gemini-api-keys, x-gemini-api-key, x-adi-uid, x-user-id, x-developer-code, x-puter-auth-token, x-pollinations-api-key, x-adi-webhook-secret, x-adi-confirmed, x-request-id, x-file-name, x-file-mime, x-upload-id, x-upload-final"
    );
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    const userGeminiKeys = extractUserGeminiApiKeysFromRequest(req);
    if (userGeminiKeys.length > 0) {
      return runWithGeminiKeyContext(userGeminiKeys, () => next());
    }
    next();
  });
}

export function configureBodyParsers(app: Express): void {
  // Vercel Node runtime may pre-parse req.body (as object, string, or Buffer);
  // normalize pre-parsed JSON bodies and guard against body-parser hanging on an ended stream.
  app.use((req: any, _res: Response, next: NextFunction) => {
    if (req.body !== undefined) {
      const contentType = String(req.headers["content-type"] || "").toLowerCase();
      if (Buffer.isBuffer(req.body)) {
        const rawText = req.body.toString("utf8");
        if (contentType.includes("application/json")) {
          try {
            req.body = rawText ? JSON.parse(rawText) : {};
          } catch {
            req.body = {};
          }
        } else {
          req.body = rawText;
        }
      } else if (typeof req.body === "string" && contentType.includes("application/json")) {
        try {
          req.body = req.body ? JSON.parse(req.body) : {};
        } catch {}
      }
      if (
        req._body === undefined &&
        (req.readableEnded || Buffer.isBuffer(req.body) || typeof req.body === "object" || typeof req.body === "string")
      ) {
        req._body = true;
      }
    }
    next();
  });
  app.use(express.json({ limit: "30mb" }));
  app.use(express.urlencoded({ extended: true, limit: "30mb" }));
  app.use(rejectOversizedAttachmentsMiddleware);
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (!err) return next();
    if (res.headersSent) return next(err);
    if (err?.type === "entity.too.large" || err?.status === 413 || err?.statusCode === 413) {
      return res.status(413).json({
        error: `File exceeds the ${MAX_UPLOAD_LIMIT_MB} MB limit`,
        limitMb: MAX_UPLOAD_LIMIT_MB,
      });
    }
    if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && (err as any)?.status === 400)) {
      return res.status(400).json({
        error: "INVALID_JSON_BODY",
        message: err?.message || "Malformed JSON request body.",
        code: 400,
      });
    }
    return next(err);
  });
}

export function createBaseExpressApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  configureBodyParsers(app);
  configureCorsMiddleware(app);
  return app;
}

export const optionalApiKey = async (req: any, res: any, next: any) => {
  try {
    const authHeader = String(req.headers.authorization || req.headers["x-api-key"] || "");
    const apiKey = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (apiKey.startsWith("astra_") || apiKey.startsWith("adi_live_")) {
      const { isApiKeyAuthError, verifyAndAuthorizeApiKey } = await import("../apiKeyService.js");
      const check = await verifyAndAuthorizeApiKey({
        rawKey: apiKey,
        endpoint: req.path,
      });
      if (isApiKeyAuthError(check)) {
        if (check.retryAfterSec) res.setHeader("Retry-After", String(check.retryAfterSec));
        return res.status(check.statusCode).json({
          error: { message: check.message, code: check.errorCode },
        });
      }
      req.apiKeyRecord = check.keyRecord;
    }
    next();
  } catch (err) {
    next(err);
  }
};

export function createVercelApiHandler(configureApp: (app: Express) => void | Promise<void>) {
  let cachedAppPromise: Promise<Express> | null = null;
  let cachedBootError: Error | null = null;

  const getApp = async (): Promise<Express> => {
    if (cachedBootError) {
      throw cachedBootError;
    }
    if (!cachedAppPromise) {
      cachedAppPromise = (async () => {
        const app = createBaseExpressApp();
        await configureApp(app);
        app.use((req: Request, res: Response) => {
          if (!res.headersSent) {
            res.status(404).json({ error: `API route not found: ${req.method} ${req.path}` });
          }
        });
        app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
          console.error("[Express Route Error]:", err?.stack || err?.message || err);
          if (res.headersSent) return;
          if (err?.type === "entity.too.large" || err?.status === 413 || err?.statusCode === 413) {
            return res.status(413).json({
              error: `File exceeds the ${MAX_UPLOAD_LIMIT_MB} MB limit`,
              limitMb: MAX_UPLOAD_LIMIT_MB,
              message: `Request body exceeds the maximum allowed upload size (${MAX_UPLOAD_LIMIT_MB} MB per file). Compress attachments or upload smaller media.`,
              code: 413,
            });
          }
          if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && (err as any)?.status === 400)) {
            return res.status(400).json({
              error: "INVALID_JSON_BODY",
              message: err?.message || "Malformed JSON request body.",
              code: 400,
            });
          }
          const status = Number(err?.statusCode || err?.status) || 500;
          return res.status(status).json({
            error: err?.code || "INTERNAL_SERVER_ERROR",
            message: err?.message || "Internal server error",
            code: status,
          });
        });
        return app;
      })().catch((bootErr: any) => {
        const normalizedErr = bootErr instanceof Error ? bootErr : new Error(String(bootErr || "Boot failed"));
        cachedBootError = normalizedErr;
        cachedAppPromise = null;
        throw normalizedErr;
      });
    }
    return cachedAppPromise;
  };

  return async function vercelHandler(
    req: IncomingMessage & { url?: string; originalUrl?: string; query?: any },
    res: ServerResponse
  ) {
    try {
      const rawUrl = String(req.url || "/");
      const parsed = new URL(rawUrl, "http://localhost");
      const rewrittenPath = parsed.searchParams.get("__adi_path");
      if (rewrittenPath) {
        parsed.searchParams.delete("__adi_path");
        const normalizedTarget = rewrittenPath.startsWith("/") ? rewrittenPath : `/${rewrittenPath}`;
        const qs = parsed.searchParams.toString();
        const rewrittenUrl = qs ? `${normalizedTarget}?${qs}` : normalizedTarget;
        req.url = rewrittenUrl;
        if ("originalUrl" in req || typeof req.originalUrl === "string") {
          req.originalUrl = rewrittenUrl;
        }
      }

      let app: Express;
      try {
        app = await getApp();
      } catch (bootErr: any) {
        console.error("[Vercel API Boot Error]:", bootErr?.stack || bootErr?.message || bootErr);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(
            JSON.stringify({
              error: "FUNCTION_BOOT_FAILED",
              message: bootErr?.message || "Serverless function failed to initialize.",
              hint: "Check Vercel Function Logs and environment variables.",
            })
          );
        }
        return;
      }

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          res.off("finish", finish);
          res.off("close", finish);
          resolve();
        };
        res.once("finish", finish);
        res.once("close", finish);
        try {
          (app as any)(req, res);
        } catch (dispatchErr: any) {
          console.error("[Vercel API Dispatch Error]:", dispatchErr?.stack || dispatchErr?.message || dispatchErr);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(
              JSON.stringify({
                error: "INTERNAL_SERVER_ERROR",
                message: dispatchErr?.message || "Unexpected request dispatch failure.",
              })
            );
          }
          finish();
        }
      });
    } catch (err: any) {
      console.error("[Vercel API Handler Error]:", err?.stack || err?.message || err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(
          JSON.stringify({
            error: "INTERNAL_SERVER_ERROR",
            message: err?.message || "Internal server error",
          })
        );
      }
    }
  };
}
