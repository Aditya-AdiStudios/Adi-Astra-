import type { AuteToolDefinition } from "../../../types/aute.js";
import {
  deleteMemory,
  saveMemory,
  searchMemories,
  summarizeUserMemories,
  updateMemory,
  type MemoryTier,
} from "../../memory/memoryEngine.js";

export function createMemoryTools(): AuteToolDefinition[] {
  return [
    {
      id: "memory_search",
      name: "memory_search",
      displayName: "Search User Memory",
      description: "Search user preferences, long-term facts, conversation summaries, and project-specific memories for the current user.",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keywords to search for in memories" },
          tier: { type: "string", enum: ["preference", "long_term", "project", "conversation_summary"] },
          projectId: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
        required: ["query"],
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 8000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["memory", "remember", "preference", "recall", "history"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated || !ctx.userId || ctx.userId === "anonymous") {
          return { success: false, error: "Authenticated user required to access memories." };
        }
        if (ctx.variables?.memoriesEnabled === false || ctx.variables?.isTemporaryChat) {
          return { success: true, data: { memories: [], skipped: "Memory disabled or temporary chat active." } };
        }
        const memories = searchMemories(ctx.userId, String(args.query || ""), {
          tier: args.tier as MemoryTier | undefined,
          projectId: args.projectId ? String(args.projectId) : undefined,
          limit: Number(args.limit || 10),
        });
        return { success: true, data: { memories, count: memories.length } };
      },
    },
    {
      id: "memory_save",
      name: "memory_save",
      displayName: "Save Memory",
      description: "Save a user-approved preference, long-term memory, or project memory (never saves secrets or temporary chats).",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          content: { type: "string" },
          tier: { type: "string", enum: ["preference", "long_term", "project", "conversation_summary"] },
          projectId: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
          importance: { type: "integer", minimum: 1, maximum: 10 },
        },
        required: ["content"],
      },
      requiredPermissions: ["workspace:write"],
      authRequirement: "firebase_user",
      timeoutMs: 8000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      sourceType: "builtin",
      keywords: ["memory", "save", "preference", "remember"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated || !ctx.userId || ctx.userId === "anonymous") {
          return { success: false, error: "Authenticated user required to save memories." };
        }
        const res = saveMemory(
          ctx.userId,
          {
            title: args.title ? String(args.title) : undefined,
            content: String(args.content || ""),
            tier: (args.tier as MemoryTier) || "long_term",
            projectId: args.projectId ? String(args.projectId) : undefined,
            tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
            importance: args.importance ? Number(args.importance) : undefined,
            userApproved: true,
            source: "memory_agent",
          },
          {
            memoriesEnabled: ctx.variables?.memoriesEnabled !== false,
            isTemporaryChat: Boolean(ctx.variables?.isTemporaryChat),
            isUnpersonalized: Boolean(ctx.variables?.isUnpersonalized),
          }
        );
        if (!res.saved) {
          return { success: false, error: res.blockedReason || res.error };
        }
        return { success: true, data: res.memory };
      },
    },
    {
      id: "memory_update",
      name: "memory_update",
      displayName: "Update Memory",
      description: "Update an existing memory entry or summarize memories.",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          memoryId: { type: "string" },
          title: { type: "string" },
          content: { type: "string" },
          summarizeOnly: { type: "boolean" },
        },
      },
      requiredPermissions: ["workspace:write"],
      authRequirement: "firebase_user",
      timeoutMs: 8000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      sourceType: "builtin",
      keywords: ["memory", "update", "summarize"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated || !ctx.userId || ctx.userId === "anonymous") {
          return { success: false, error: "Authenticated user required." };
        }
        if (args.summarizeOnly || !args.memoryId) {
          return { success: true, data: summarizeUserMemories(ctx.userId) };
        }
        const res = updateMemory(ctx.userId, String(args.memoryId), {
          title: args.title ? String(args.title) : undefined,
          content: args.content ? String(args.content) : undefined,
        });
        return res.ok ? { success: true, data: res.memory } : { success: false, error: res.error };
      },
    },
    {
      id: "memory_delete",
      name: "memory_delete",
      displayName: "Delete Memory",
      description: "Delete a specific user memory by ID.",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          memoryId: { type: "string" },
        },
        required: ["memoryId"],
      },
      requiredPermissions: ["workspace:write"],
      authRequirement: "firebase_user",
      timeoutMs: 8000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isDestructive: true,
      requiresConfirmation: true,
      sourceType: "builtin",
      keywords: ["memory", "delete", "forget"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated || !ctx.userId || ctx.userId === "anonymous") {
          return { success: false, error: "Authenticated user required." };
        }
        const res = deleteMemory(ctx.userId, String(args.memoryId || ""));
        return { success: true, data: res };
      },
    },
  ];
}
