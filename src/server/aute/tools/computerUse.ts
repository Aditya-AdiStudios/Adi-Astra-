import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
  ComputerUseRuntimeStatus,
} from "../../../types/aute.js";

function validateSandboxUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported COMPUTER_USE_SERVICE_URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("COMPUTER_USE_SERVICE_URL must not contain embedded credentials.");
  }
  return parsed;
}

export function getComputerUseRuntimeStatus(): ComputerUseRuntimeStatus {
  const sandboxUrl = (process.env.COMPUTER_USE_SERVICE_URL || "").trim();
  if (!sandboxUrl) {
    return {
      available: false,
      sandboxConfigured: false,
      reason:
        "No authorized sandbox desktop companion (COMPUTER_USE_SERVICE_URL) is connected. OS/Android device control is strictly disabled unless an authorized sandbox is configured and approved.",
    };
  }
  try {
    validateSandboxUrl(sandboxUrl);
    return {
      available: true,
      sandboxConfigured: true,
    };
  } catch (err: any) {
    return {
      available: false,
      sandboxConfigured: false,
      reason: `Invalid COMPUTER_USE_SERVICE_URL: ${err?.message || "malformed URL"}`,
    };
  }
}

export async function probeComputerUseHealth(): Promise<ComputerUseRuntimeStatus & { healthy: boolean }> {
  const base = getComputerUseRuntimeStatus();
  if (!base.available) return { ...base, healthy: false };
  const sandboxUrl = process.env.COMPUTER_USE_SERVICE_URL!.trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${sandboxUrl}/health`, {
      method: "GET",
      headers: process.env.COMPUTER_USE_TOKEN
        ? { Authorization: `Bearer ${process.env.COMPUTER_USE_TOKEN}` }
        : undefined,
      signal: AbortSignal.timeout(4000),
    });
    return {
      ...base,
      available: res.ok,
      healthy: res.ok,
      ...(res.ok ? {} : { reason: `Computer Use sandbox health returned HTTP ${res.status}.` }),
    };
  } catch (err: any) {
    return {
      ...base,
      available: false,
      healthy: false,
      reason: `Computer Use sandbox unreachable: ${err?.message || "connection failed"}`,
    };
  }
}

async function dispatchSandboxAction(
  sandboxUrl: string,
  payload: Record<string, any>
): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  validateSandboxUrl(sandboxUrl);
  const endpoint = `${sandboxUrl.replace(/\/+$/, "")}/v1/computer/action`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(process.env.COMPUTER_USE_TOKEN
        ? { Authorization: `Bearer ${process.env.COMPUTER_USE_TOKEN}` }
        : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    return { ok: false, status: res.status, error: errText };
  }
  const data = await res.json();
  return { ok: true, status: res.status, data };
}

export function createComputerUseTool(): AuteToolDefinition {
  return {
    id: "computer_use_action",
    name: "computer_use_action",
    displayName: "Computer Use (Authorized Sandbox)",
    description:
      "Inspect screen and perform coordinate-based UI actions inside an explicitly authorized sandbox computer-use environment, with post-action screenshot verification.",
    category: "computer_use",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["screenshot", "click", "double_click", "type", "key", "scroll", "drag"],
          description: "UI action to run in authorized sandbox",
        },
        x: { type: "number", minimum: 0, description: "Horizontal screen coordinate" },
        y: { type: "number", minimum: 0, description: "Vertical screen coordinate" },
        targetX: { type: "number", minimum: 0 },
        targetY: { type: "number", minimum: 0 },
        text: { type: "string" },
        key: { type: "string" },
        deltaY: { type: "number" },
        verifyAfter: { type: "boolean", default: true },
        confirmed: { type: "boolean" },
      },
      required: ["action"],
    },
    requiredPermissions: ["computer:inspect", "computer:control"],
    authRequirement: "firebase_user",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
    errorHandling: { strategy: "ask_confirmation" },
    requiresConfirmation: true,
    sourceType: "computer_use",
    keywords: ["computer use", "desktop", "screen coordinate", "ui action", "sandbox screen"],
    getAvailability: (ctx) => {
      if (!ctx.isAuthenticated) {
        return { status: "requires_auth", reason: "Sign in required for Computer Use." };
      }
      const status = getComputerUseRuntimeStatus();
      if (!status.available) {
        return {
          status: "unavailable",
          reason: status.reason,
          missingRequirements: ["COMPUTER_USE_SERVICE_URL"],
        };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const status = getComputerUseRuntimeStatus();
      const sandboxUrl = (process.env.COMPUTER_USE_SERVICE_URL || "").trim();
      if (!status.available || !sandboxUrl) {
        return {
          success: false,
          error:
            status.reason ||
            "Computer Use sandbox runtime is unavailable. Configure COMPUTER_USE_SERVICE_URL and opt in via Agent Permissions.",
          errorCode: "COMPUTER_USE_UNAVAILABLE",
        };
      }

      const actionRes = await dispatchSandboxAction(sandboxUrl, {
        userId: ctx.userId,
        action: args.action,
        x: args.x,
        y: args.y,
        targetX: args.targetX,
        targetY: args.targetY,
        text: args.text,
        key: args.key,
        deltaY: args.deltaY,
      });

      if (!actionRes.ok) {
        return {
          success: false,
          error: `Computer Use sandbox error (${actionRes.status}): ${actionRes.error}`,
          errorCode: "COMPUTER_USE_ERROR",
        };
      }

      let verificationScreenshot: any = undefined;
      if (args.verifyAfter !== false && args.action !== "screenshot") {
        const verifyRes = await dispatchSandboxAction(sandboxUrl, {
          userId: ctx.userId,
          action: "screenshot",
        });
        if (verifyRes.ok) {
          verificationScreenshot = verifyRes.data;
        }
      }

      return {
        success: true,
        untrustedExternal: true,
        data: {
          action: args.action,
          result: actionRes.data,
          verificationScreenshot,
        },
      };
    },
  };
}
