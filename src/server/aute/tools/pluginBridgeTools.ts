import { OFFICIAL_PLUGINS } from "../../../config/pluginsCatalog.ts";
import type {
  AutePermissionScope,
  AuteToolAvailability,
  AuteToolContext,
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../../types/aute.ts";
import { executePluginToolOnBackend, getSafePluginStatus } from "../../plugins/pluginBackend.ts";

function inferPluginScopes(toolName: string, isDestructive?: boolean): AutePermissionScope[] {
  const lower = toolName.toLowerCase();
  if (lower.includes("send")) return ["plugin:send"];
  if (
    isDestructive ||
    lower.includes("create") ||
    lower.includes("write") ||
    lower.includes("append") ||
    lower.includes("upload") ||
    lower.includes("update") ||
    lower.includes("delete") ||
    lower.includes("add")
  ) {
    return ["plugin:write"];
  }
  return ["plugin:read"];
}

export function createPluginBridgeTools(): AuteToolDefinition[] {
  const tools: AuteToolDefinition[] = [];

  for (const plugin of OFFICIAL_PLUGINS) {
    for (const pTool of plugin.tools) {
      const scopes = inferPluginScopes(pTool.name, pTool.isDestructive);
      const isPublicGithub = plugin.id === "github" && scopes[0] === "plugin:read";

      tools.push({
        id: pTool.id,
        name: pTool.name,
        displayName: `${plugin.name}: ${pTool.displayName}`,
        description: `[Plugin: ${plugin.name}] ${pTool.description}`,
        category: "plugin",
        inputSchema: {
          type: "object",
          properties: pTool.parameters?.properties || {},
          required: pTool.parameters?.required || [],
        },
        requiredPermissions: scopes,
        authRequirement: isPublicGithub ? "none" : plugin.authType === "oauth" ? "plugin_oauth" : "plugin_token",
        timeoutMs: 25_000,
        retryPolicy: { maxRetries: 1, initialDelayMs: 400, backoffMultiplier: 2 },
        errorHandling: { strategy: pTool.requiresConfirmation || pTool.isDestructive ? "ask_confirmation" : "fail_loudly" },
        isDestructive: Boolean(pTool.isDestructive),
        requiresConfirmation: Boolean(pTool.requiresConfirmation),
        isReadOnly: scopes[0] === "plugin:read",
        sourceType: "plugin",
        sourceId: plugin.id,
        keywords: [
          plugin.name.toLowerCase(),
          plugin.id.replace(/_/g, " "),
          pTool.displayName.toLowerCase(),
        ],
        getAvailability: (ctx: AuteToolContext): AuteToolAvailability => {
          const targetUid = ctx.isAuthenticated ? ctx.userId : "public_anonymous";
          const status = getSafePluginStatus(targetUid, plugin.id);
          if (status.status === "connected") {
            return { status: "available" };
          }
          if (isPublicGithub) {
            return { status: "available" };
          }
          return {
            status: "requires_auth",
            reason: `${plugin.name} is not connected for this user. Connect it in Settings → Plugins.`,
            missingRequirements: [plugin.id],
          };
        },
        handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
          const targetUid = ctx.isAuthenticated ? ctx.userId : "public_anonymous";
          const res = await executePluginToolOnBackend(targetUid, plugin.id, pTool.name, args);
          if (!res.success) {
            return {
              success: false,
              error: res.error || `${plugin.name} tool execution failed.`,
              errorCode: "PLUGIN_ERROR",
            };
          }
          return {
            success: true,
            untrustedExternal: true,
            data: res.data,
          };
        },
      });
    }
  }

  return tools;
}
