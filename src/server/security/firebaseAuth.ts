import fs from "fs";
import path from "path";
import type { Request, Response } from "express";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

import { verifyLocalSessionToken } from "../apiKeyService.js";

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  [key: string]: any;
}

export interface CallerIdentity {
  userId: string;
  isAuthenticated: boolean;
  authType: "firebase" | "local_session" | "anonymous";
  email?: string;
  name?: string;
}

function ensureAdminAppInitialized(): void {
  if (getApps().length > 0) return;

  let projectId = "";
  try {
    const configPath = path.join(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      if (typeof parsed?.projectId === "string") {
        projectId = parsed.projectId.trim();
      }
    }
  } catch {}

  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    try {
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
      if (!projectId || serviceAccount.project_id === projectId) {
        initializeApp({
          credential: cert(serviceAccount),
          projectId: serviceAccount.project_id || projectId || undefined,
        });
        return;
      }
    } catch {}
  }

  initializeApp(projectId ? { projectId } : undefined);
}

export async function verifyFirebaseIdTokenFromRequest(
  req: Request,
  authAdmin?: any
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = String(req.headers?.authorization || "");
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.startsWith("adi_sess_")) {
    return null;
  }

  try {
    if (authAdmin && typeof authAdmin.verifyIdToken === "function") {
      const decoded = await authAdmin.verifyIdToken(token);
      if (decoded?.uid) return decoded as VerifiedFirebaseUser;
      return null;
    }
    ensureAdminAppInitialized();
    const decoded = await getAuth().verifyIdToken(token);
    if (decoded?.uid) return decoded as VerifiedFirebaseUser;
    return null;
  } catch {
    return null;
  }
}

export async function resolveCallerIdentity(
  req: Request,
  authAdmin?: any
): Promise<CallerIdentity> {
  const authHeader = String(req.headers?.authorization || "");
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith("adi_sess_")) {
      const sess = verifyLocalSessionToken(token);
      if (sess?.uid) {
        return {
          userId: sess.uid,
          isAuthenticated: true,
          authType: "local_session",
        };
      }
      return {
        userId: "",
        isAuthenticated: false,
        authType: "anonymous",
      };
    }

    const fb = await verifyFirebaseIdTokenFromRequest(req, authAdmin);
    if (fb?.uid) {
      return {
        userId: fb.uid,
        isAuthenticated: true,
        authType: "firebase",
        email: fb.email,
        name: fb.name,
      };
    }
  }

  return {
    userId: "",
    isAuthenticated: false,
    authType: "anonymous",
  };
}

export async function requireAuthenticatedCaller(
  req: Request,
  res: Response,
  authAdmin?: any
): Promise<CallerIdentity | null> {
  const caller = await resolveCallerIdentity(req, authAdmin);
  if (!caller.isAuthenticated || !caller.userId) {
    res.status(401).json({
      error: "Unauthorized. Valid Firebase ID token or signed Adi session token required.",
    });
    return null;
  }
  return caller;
}

export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  authAdmin?: any
): Promise<VerifiedFirebaseUser | null> {
  const verified = await verifyFirebaseIdTokenFromRequest(req, authAdmin);
  if (!verified) {
    res.status(401).json({
      error: "Unauthorized. Valid Firebase authentication token required.",
    });
    return null;
  }
  return verified;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function checkUserRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number; retryAfterMs: number } {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [k, b] of rateBuckets.entries()) {
      if (b.resetAt <= now) rateBuckets.delete(k);
    }
  }

  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - 1),
      retryAfterMs: 0,
    };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterMs: Math.max(1000, existing.resetAt - now),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterMs: 0,
  };
}
