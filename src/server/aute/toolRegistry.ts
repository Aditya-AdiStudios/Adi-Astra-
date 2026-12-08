import type {
  AuteToolAvailability,
  AuteToolContext,
  AuteToolDefinition,
  PublicAuteToolDescriptor,
} from "../../types/aute.js";
import { listUserCustomAuteTools, resolveUserCustomTool } from "./customTools.js";
import { toolPermissionManager } from "./permissionManager.js";

export class AuteToolRegistry {
  private tools = new Map<string, AuteToolDefinition>();
  private nameIndex = new Map<string, string>(); // tool.name -> tool.id

  register(tool: AuteToolDefinition): void {
    this.tools.set(tool.id, tool);
    this.nameIndex.set(tool.name, tool.id);
    // Also index dot/underscore alias if normalized
    this.nameIndex.set(tool.name.replace(/\./g, "_"), tool.id);
  }

  registerMany(tools: AuteToolDefinition[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  unregister(toolId: string): void {
    const existing = this.tools.get(toolId);
    if (!existing) return;
    this.tools.delete(toolId);
    if (this.nameIndex.get(existing.name) === toolId) {
      this.nameIndex.delete(existing.name);
    }
  }

  get(idOrName: string, userId?: string): AuteToolDefinition | undefined {
    const byId = this.tools.get(idOrName);
    if (byId) return byId;
    const mappedId = this.nameIndex.get(idOrName) || this.nameIndex.get(idOrName.replace(/\./g, "_"));
    if (mappedId && this.tools.has(mappedId)) {
      return this.tools.get(mappedId);
    }
    if (userId && userId !== "anonymous") {
      return resolveUserCustomTool(userId, idOrName);
    }
    return undefined;
  }

  listAll(userId?: string): AuteToolDefinition[] {
    const base = Array.from(this.tools.values());
    if (userId && userId !== "anonymous") {
      return [...base, ...listUserCustomAuteTools(userId)];
    }
    return base;
  }

  async resolveAvailability(
    tool: AuteToolDefinition,
    ctx: AuteToolContext
  ): Promise<AuteToolAvailability> {
    if (tool.authRequirement !== "none" && !ctx.isAuthenticated) {
      return {
        status: "requires_auth",
        reason: `Sign in required to use ${tool.displayName}.`,
        missingRequirements: ["firebase_user"],
      };
    }

    if (tool.getAvailability) {
      try {
        const probe = await tool.getAvailability(ctx);
        if (probe.status !== "available") {
          return probe;
        }
      } catch (err: any) {
        return {
          status: "unavailable",
          reason: err?.message || "Tool availability probe failed.",
        };
      }
    }

    const perm = toolPermissionManager.evaluate(tool, {}, ctx, undefined);
    if (!perm.allowed && !perm.requiresConfirmation) {
      // Distinguish disabled vs requires_auth vs requires_approval
      if (perm.reason?.includes("disabled") || perm.reason?.includes("opt-in")) {
        return {
          status: "disabled",
          reason: perm.reason,
        };
      }
      if (perm.reason?.includes("Missing required permission")) {
        return {
          status: "requires_approval",
          reason: perm.reason,
        };
      }
    }

    return { status: "available" };
  }

  async describeForContext(ctx: AuteToolContext): Promise<PublicAuteToolDescriptor[]> {
    const all = this.listAll(ctx.isAuthenticated ? ctx.userId : undefined);
    const descriptors: PublicAuteToolDescriptor[] = [];

    for (const tool of all) {
      const availability = await this.resolveAvailability(tool, ctx);
      descriptors.push({
        id: tool.id,
        name: tool.name,
        displayName: tool.displayName,
        description: tool.description,
        category: tool.category,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        requiredPermissions: tool.requiredPermissions,
        authRequirement: tool.authRequirement,
        timeoutMs: tool.timeoutMs,
        retryPolicy: tool.retryPolicy,
        errorHandling: tool.errorHandling,
        isDestructive: Boolean(tool.isDestructive),
        requiresConfirmation: Boolean(tool.requiresConfirmation),
        isReadOnly: Boolean(tool.isReadOnly),
        sourceType: tool.sourceType,
        sourceId: tool.sourceId,
        availability,
      });
    }

    return descriptors;
  }
}

export const globalToolRegistry = new AuteToolRegistry();
