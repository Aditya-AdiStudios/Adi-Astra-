import crypto from "crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { IncomingMessage, ServerResponse } from "http";

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      apiKeyRecord?: any;
    }
  }
}

export function attachRequestIdMiddleware(app: Express): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = String(req.headers["x-request-id"] || "").trim();
    const requestId = incomingId || crypto.randomBytes(6).toString("hex");
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });
}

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
      req.path === "/api/voice/config" ||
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
      "Origin, X-Requested-With, Content-Type, Accept, Authorization, x-api-key, x-adi-uid, x-user-id, x-developer-code, x-puter-auth-token, x-pollinations-api-key, x-adi-webhook-secret, x-adi-confirmed, x-request-id, x-file-name, x-file-mime, x-upload-id, x-upload-final"
    );
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  });
}

export function configureBodyParsers(app: Express): void {
  // Vercel Node runtime may pre-parse req.body or pass Buffer/string; guard against body-parser stalling
  app.use((req: any, res: Response, next: NextFunction) => {
    if (req.body !== undefined) {
      const contentType = String(req.headers["content-type"] || "").toLowerCase();
      if (Buffer.isBuffer(req.body)) {
        if (contentType.includes("application/json")) {
          const rawStr = req.body.toString("utf8").trim();
          try {
            req.body = rawStr ? JSON.parse(rawStr) : {};
          } catch {
            return res.status(400).json({
              error: "Malformed JSON request body.",
              code: "INVALID_JSON",
              requestId: req.requestId,
            });
          }
          req._body = true;
        } else if (req.readableEnded) {
          req._body = true;
        }
      } else if (typeof req.body === "string") {
        if (contentType.includes("application/json")) {
          const rawStr = req.body.trim();
          try {
            req.body = rawStr ? JSON.parse(rawStr) : {};
          } catch {
            return res.status(400).json({
              error: "Malformed JSON request body.",
              code: "INVALID_JSON",
              requestId: req.requestId,
            });
          }
          req._body = true;
        } else if (req.readableEnded) {
          req._body = true;
        }
      } else if (typeof req.body === "object" || req.readableEnded) {
        req._body = true;
      }
    }
    next();
  });
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ extended: true, limit: "50mb" }));
}

export function attachJsonErrorHandler(app: Express): void {
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const requestId = req.requestId || "unknown";
    const status = Number(err?.status || err?.statusCode || 500);
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    const message = err?.message || "Internal server error";
    const code = err?.code || (err?.type === "entity.parse.failed" ? "INVALID_JSON" : "INTERNAL_ERROR");

    console.error(`[API Error] requestId=${requestId} ${req.method} ${req.path} status=${safeStatus}: ${message}`, {
      code,
      stack: err?.stack,
    });

    if (res.writableEnded || (res as any).destroyed) {
      return;
    }

    const contentType = String(res.getHeader("Content-Type") || "");
    if (res.headersSent) {
      if (contentType.includes("text/event-stream")) {
        try {
          res.write(`data: ${JSON.stringify({ type: "error", status: safeStatus, code, error: message, requestId })}\n\n`);
          res.end();
        } catch {}
      } else {
        try {
          res.end();
        } catch {}
      }
      return;
    }

    res.status(safeStatus).json({
      error: message,
      code,
      requestId,
    });
  });
}

export function createBaseExpressApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  attachRequestIdMiddleware(app);
  configureBodyParsers(app);
  configureCorsMiddleware(app);
  return app;
}

export const optionalApiKey = async (req: any, res: any, next: any) => {
  try {
    const authHeader = String(req.headers.authorization || req.headers["x-api-key"] || "");
    const apiKey = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (apiKey.startsWith("astra_") || apiKey.startsWith("adi_live_")) {
      const { isApiKeyAuthError, verifyAndAuthorizeApiKey } = await import("../apiKeyService.ts");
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

  const getApp = () => {
    if (!cachedAppPromise) {
      cachedAppPromise = (async () => {
        const app = createBaseExpressApp();
        await configureApp(app);
        app.use((req: Request, res: Response) => {
          if (!res.headersSent) {
            res.status(404).json({
              error: `API route not found: ${req.method} ${req.path}`,
              code: "API_ROUTE_NOT_FOUND",
              requestId: req.requestId,
            });
          }
        });
        attachJsonErrorHandler(app);
        return app;
      })().catch((initErr) => {
        cachedAppPromise = null;
        throw initErr;
      });
    }
    return cachedAppPromise;
  };

  return async function vercelHandler(
    req: IncomingMessage & { url?: string; originalUrl?: string; query?: Record<string, any> },
    res: ServerResponse
  ) {
    const requestId =
      String(req.headers["x-request-id"] || "").trim() || crypto.randomBytes(6).toString("hex");
    try {
      if (!res.headersSent) {
        res.setHeader("X-Request-Id", requestId);
      }
      const rawUrl = String(req.url || "/");
      const parsed = new URL(rawUrl, "http://localhost");
      const queryPathRaw = req.query?.__adi_path;
      const rewrittenPath =
        parsed.searchParams.get("__adi_path") ||
        (Array.isArray(queryPathRaw) ? queryPathRaw[0] : typeof queryPathRaw === "string" ? queryPathRaw : "");

      if (rewrittenPath) {
        parsed.searchParams.delete("__adi_path");
        const normalizedTarget = rewrittenPath.startsWith("/") ? rewrittenPath : `/${rewrittenPath}`;
        const qs = parsed.searchParams.toString();
        const finalUrl = qs ? `${normalizedTarget}?${qs}` : normalizedTarget;
        req.url = finalUrl;
        req.originalUrl = finalUrl;
      }

      const app = await getApp();
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          res.removeListener("finish", finish);
          res.removeListener("close", finish);
          resolve();
        };
        res.once("finish", finish);
        res.once("close", finish);
        try {
          (app as any)(req, res);
        } catch (dispatchErr: any) {
          console.error(`[Vercel Dispatch Error] requestId=${requestId}:`, dispatchErr?.message || dispatchErr, {
            stack: dispatchErr?.stack,
          });
          if (!res.headersSent && !res.writableEnded) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(
              JSON.stringify({
                error: dispatchErr?.message || "Internal server error",
                code: "DISPATCH_ERROR",
                requestId,
              })
            );
          }
          finish();
        }
      });
    } catch (err: any) {
      console.error(`[Vercel API Handler Error] requestId=${requestId}:`, err?.message || err, {
        stack: err?.stack,
      });
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(
          JSON.stringify({
            error: err?.message || "Internal server error",
            code: "SERVER_INIT_ERROR",
            requestId,
          })
        );
      }
    }
  };
}
