import type { AuteToolDefinition } from "../../../types/aute.js";

async function loadWorkflowEngine() {
  return await import("../../automation/automationEngine.js");
}

export function createAutomationTools(): AuteToolDefinition[] {
  return [
    {
      id: "automation_list_status",
      name: "automation_list_status",
      displayName: "List Automation Workflows & Logs",
      description: "List scheduled, recurring, event-triggered, and one-time automation workflows and recent execution logs.",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          workflowId: { type: "string" },
        },
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 8000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["automation", "schedule", "cron", "workflow", "status", "jobs"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: "Authentication required." };
        const engine = await loadWorkflowEngine();
        const workflows = engine.listWorkflows(ctx.userId);
        const logs = engine.getExecutionLogs(ctx.userId, args.workflowId ? String(args.workflowId) : undefined, 25);
        return { success: true, data: { workflows, logs } };
      },
    },
    {
      id: "automation_create_workflow",
      name: "automation_create_workflow",
      displayName: "Create Automation Workflow",
      description: "Create a scheduled, recurring (cron), one-time, or event-triggered multi-step workflow. Requires explicit authorization for external actions.",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          triggerType: { type: "string", enum: ["one_time", "scheduled", "recurring", "event", "conditional"] },
          cronExpression: { type: "string", description: "5-field cron expression for recurring workflows (e.g. '0 8 * * *')" },
          eventName: { type: "string" },
          steps: {
            type: "array",
            description: "Array of workflow steps ({ id, name, type, toolName, url, condition })",
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "Step identifier" },
                name: { type: "string", description: "Step display name" },
                type: { type: "string", description: "Step type (e.g. tool, summarize, http_check, external_email)" },
                toolName: { type: "string", description: "Optional AUTE tool name to invoke" },
                url: { type: "string", description: "Optional URL for monitoring" },
                condition: { type: "string", description: "Optional condition expression" },
              },
              required: ["name"],
            },
          },
          externalActionsAuthorized: { type: "boolean" },
        },
        required: ["name", "triggerType", "steps"],
      },
      requiredPermissions: ["workspace:write"],
      authRequirement: "firebase_user",
      timeoutMs: 12000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "ask_confirmation" },
      requiresConfirmation: true,
      sourceType: "builtin",
      keywords: ["automation", "create workflow", "schedule task", "cron", "monitor"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: "Authentication required." };
        const engine = await loadWorkflowEngine();
        const wf = await engine.createWorkflow(ctx.userId, {
          name: String(args.name),
          description: args.description ? String(args.description) : undefined,
          triggerType: args.triggerType,
          cronExpression: args.cronExpression ? String(args.cronExpression) : undefined,
          eventName: args.eventName ? String(args.eventName) : undefined,
          steps: Array.isArray(args.steps) ? args.steps : [],
          externalActionsAuthorized: Boolean(args.externalActionsAuthorized),
        });
        return { success: true, data: { workflow: wf } };
      },
    },
    {
      id: "automation_manage_workflow",
      name: "automation_manage_workflow",
      displayName: "Manage Automation Workflow",
      description: "Pause, resume, cancel, or run an existing automation workflow.",
      category: "workspace",
      inputSchema: {
        type: "object",
        properties: {
          workflowId: { type: "string" },
          action: { type: "string", enum: ["pause", "resume", "cancel", "run"] },
        },
        required: ["workflowId", "action"],
      },
      requiredPermissions: ["workspace:write"],
      authRequirement: "firebase_user",
      timeoutMs: 30000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      sourceType: "builtin",
      keywords: ["automation", "pause", "resume", "cancel", "run workflow"],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: "Authentication required." };
        const engine = await loadWorkflowEngine();
        const id = String(args.workflowId);
        const action = String(args.action);
        if (action === "run") {
          const log = await engine.executeWorkflow(ctx.userId, id, "agent");
          return { success: log.status === "succeeded", data: { log }, error: log.error };
        }
        if (action === "pause" || action === "resume" || action === "cancel") {
          const workflow = engine.setWorkflowStatus(ctx.userId, id, action);
          return { success: true, data: { workflow } };
        }
        return { success: false, error: `Unsupported action: ${action}` };
      },
    },
  ];
}
