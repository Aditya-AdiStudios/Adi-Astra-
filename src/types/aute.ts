export type AuteTimelineStateLabel =
  | "Thinking"
  | "Planning"
  | "Selecting tools"
  | "Searching the web"
  | "Opening website"
  | "Reading files"
  | "Running command"
  | "Executing plugin"
  | "Processing results"
  | "Verifying results"
  | "Waiting for approval"
  | "Cancelled"
  | "Completed"
  | "Failed"
  // Deep Research timeline states
  | "Planning research"
  | "Searching sources"
  | "Opening websites"
  | "Reading information"
  | "Comparing sources"
  | "Verifying findings"
  | "Preparing report"
  | "Research completed";

export type AuteToolCategory =
  | "web"
  | "research"
  | "plugin"
  | "mcp"
  | "browser"
  | "computer_use"
  | "workspace"
  | "artifact"
  | "file_intelligence"
  | "data_analysis"
  | "memory"
  | "automation"
  | "reasoning"
  | "media"
  | "custom";

export type AuteToolAvailabilityStatus =
  | "available"
  | "requires_auth"
  | "requires_approval"
  | "unavailable"
  | "disabled";

export type AuteAuthRequirement =
  | "none"
  | "firebase_user"
  | "plugin_oauth"
  | "plugin_token"
  | "mcp_approval"
  | "external_service";

export type AutePermissionScope =
  | "public:read"
  | "web:search"
  | "web:fetch"
  | "workspace:read"
  | "workspace:write"
  | "workspace:execute"
  | "plugin:read"
  | "plugin:write"
  | "plugin:send"
  | "mcp:read"
  | "mcp:write"
  | "browser:navigate"
  | "browser:interact"
  | "computer:inspect"
  | "computer:control"
  | "memory:read"
  | "memory:write"
  | "automation:write";

export interface AuteJsonSchemaProperty {
  type: "string" | "number" | "integer" | "boolean" | "object" | "array" | "null";
  description?: string;
  enum?: Array<string | number | boolean>;
  items?: AuteJsonSchemaProperty | Record<string, any>;
  properties?: Record<string, AuteJsonSchemaProperty | Record<string, any>>;
  required?: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  default?: any;
}

export interface AuteJsonSchema {
  type: "object";
  properties: Record<string, AuteJsonSchemaProperty | Record<string, any>>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface AuteRetryPolicy {
  maxRetries: number;
  initialDelayMs: number;
  backoffMultiplier: number;
  retryableErrors?: string[];
}

export interface AuteErrorHandlingPolicy {
  strategy: "retry" | "fallback" | "fail_loudly" | "ask_confirmation";
  userFacingMessage?: string;
  includeRawError?: boolean;
}

export interface AuteToolAvailability {
  status: AuteToolAvailabilityStatus;
  reason?: string;
  missingRequirements?: string[];
}

export interface AuteToolContext {
  userId: string;
  isAuthenticated: boolean;
  sessionId?: string;
  conversationId?: string;
  engineType?: "adi_ai" | "gemini" | "puter" | "adi_native";
  modelId?: string;
  signal?: AbortSignal;
  grantedPermissions: string[];
  confirmationTokens?: Set<string>;
  confirmedActions?: Set<string>;
  idempotencyKey?: string;
  allowedWorkspaceRoot?: string;
  allowLocalhostTest?: boolean;
  variables?: Record<string, any>;
  onTimelineEvent?: (event: AuteExecutionTraceEvent) => void;
}

export interface AuteToolHandlerResult {
  success: boolean;
  data?: any;
  error?: string;
  errorCode?: string;
  retryable?: boolean;
  requiresConfirmation?: boolean;
  confirmationPrompt?: string;
  untrustedExternal?: boolean;
  sources?: Array<{
    title: string;
    url: string;
    snippet?: string;
    publishedDate?: string;
    publisherName?: string;
    faviconUrl?: string;
    extractedInfo?: string;
    verified?: boolean;
  }>;
  artifacts?: Array<{
    id?: string;
    filename: string;
    mimeType: string;
    content: string;
    contentBase64?: string;
    downloadUrl?: string;
  }>;
  metadata?: Record<string, any>;
}

export interface AuteToolDefinition {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: AuteToolCategory;
  inputSchema: AuteJsonSchema;
  outputSchema?: AuteJsonSchema;
  requiredPermissions: AutePermissionScope[];
  authRequirement: AuteAuthRequirement;
  timeoutMs: number;
  retryPolicy: AuteRetryPolicy;
  errorHandling: AuteErrorHandlingPolicy;
  isDestructive?: boolean;
  requiresConfirmation?: boolean;
  isReadOnly?: boolean;
  sourceType: "builtin" | "plugin" | "mcp" | "browser" | "computer_use" | "codex";
  sourceId?: string; // e.g., pluginId or mcpServerId
  keywords?: string[];
  getAvailability?: (ctx: AuteToolContext) => AuteToolAvailability | Promise<AuteToolAvailability>;
  handler: (args: Record<string, any>, ctx: AuteToolContext) => Promise<AuteToolHandlerResult>;
}

export interface PublicAuteToolDescriptor {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: AuteToolCategory;
  inputSchema: AuteJsonSchema;
  outputSchema?: AuteJsonSchema;
  requiredPermissions: AutePermissionScope[];
  authRequirement: AuteAuthRequirement;
  timeoutMs: number;
  retryPolicy: AuteRetryPolicy;
  errorHandling: AuteErrorHandlingPolicy;
  isDestructive: boolean;
  requiresConfirmation: boolean;
  isReadOnly: boolean;
  sourceType: AuteToolDefinition["sourceType"];
  sourceId?: string;
  availability: AuteToolAvailability;
}

export interface AuteToolCall {
  id: string;
  toolId: string;
  toolName: string;
  args: Record<string, any>;
  dependsOn?: string[];
  condition?: string;
  provider?: "gemini" | "puter" | "adi_native" | "aute";
}

export interface AuteToolResult {
  callId: string;
  toolId: string;
  toolName: string;
  success: boolean;
  data?: any;
  wrappedOutput?: string;
  error?: string;
  errorCode?: string;
  requiresConfirmation?: boolean;
  confirmationToken?: string;
  handlerExecuted?: boolean;
  idempotentReplay?: boolean;
  argsSummary?: Record<string, any>;
  durationMs: number;
  attempts: number;
  startedAt: number;
  completedAt: number;
  sources?: AuteToolHandlerResult["sources"];
  artifacts?: AuteToolHandlerResult["artifacts"];
}

export interface AuteExecutionTraceEvent {
  id: string;
  stepId?: string;
  agentId?: AmaiAgentId | "supervisor";
  agentName?: string;
  stage?: string;
  progress?: number;
  resultSummary?: string;
  stateLabel: AuteTimelineStateLabel;
  title: string;
  description?: string;
  toolId?: string;
  toolName?: string;
  status: "waiting" | "pending" | "running" | "completed" | "failed" | "requires_approval" | "cancelled";
  startTime: number;
  endTime?: number;
  durationMs?: number;
  attempt?: number;
  details?: Record<string, any>;
  error?: string;
}

export interface AutePlanStep {
  id: string;
  order: number;
  title: string;
  description: string;
  toolName?: string;
  args?: Record<string, any>;
  dependsOn?: string[];
  parallelGroup?: string;
  optional?: boolean;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  resultSummary?: string;
  error?: string;
}

export interface AuteAgentCheckpoint {
  runId: string;
  iteration: number;
  timestamp: number;
  completedStepIds: string[];
  variables: Record<string, any>;
}

export interface AuteModelCapabilityProfile {
  modelId: string;
  displayName: string;
  provider: "gemini" | "puter" | "adi_native";
  family: string;
  supportsNativeToolCalling: boolean;
  supportsParallelToolCalls: boolean;
  supportsAgentToolLoop: boolean;
  supportsVision: boolean;
  supportsWebSearch: boolean;
  supportsDeepThinking: boolean;
  toolCallingNote: string;
}

export interface McpResourceInfo {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpServerConfig {
  id: string;
  userId: string;
  name: string;
  description?: string;
  transport: "streamable_http" | "sse" | "stdio";
  endpointUrl?: string;
  command?: string;
  args?: string[];
  hasAuthHeaders?: boolean;
  approved: boolean;
  enabled: boolean;
  allowedTools: string[]; // ['*'] or specific tool names
  discoveredTools: McpToolInfo[];
  discoveredResources?: McpResourceInfo[];
  sessionId?: string;
  connected?: boolean;
  lastConnectedAt?: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: AuteJsonSchema | Record<string, any>;
  requiresConfirmation?: boolean;
}

export interface BrowserRuntimeStatus {
  available: boolean;
  mode: "playwright_cdp" | "http_service" | "unavailable";
  endpointConfigured: boolean;
  binaryFound: boolean;
  healthy?: boolean;
  reason?: string;
}

export interface BrowserActionRequest {
  sessionId?: string;
  action: "open" | "navigate" | "click" | "type" | "scroll" | "read" | "extract" | "screenshot" | "download" | "close";
  url?: string;
  selector?: string;
  text?: string;
  deltaY?: number;
  extractQuery?: string;
  filename?: string;
  confirmed?: boolean;
}

export interface ComputerUseRuntimeStatus {
  available: boolean;
  sandboxConfigured: boolean;
  reason?: string;
}

export interface ComputerUseAction {
  action: "screenshot" | "click" | "double_click" | "type" | "key" | "scroll" | "drag";
  x?: number;
  y?: number;
  targetX?: number;
  targetY?: number;
  text?: string;
  key?: string;
  deltaY?: number;
  verifyAfter?: boolean;
  confirmed?: boolean;
}

export interface AuteAuditEntry {
  id: string;
  timestamp: number;
  userId: string;
  toolId: string;
  toolName: string;
  sourceType: AuteToolDefinition["sourceType"];
  status: "allowed" | "denied" | "confirmation_required" | "succeeded" | "failed";
  durationMs?: number;
  argsSummary?: Record<string, any>;
  error?: string;
}

export interface UserPermissionPolicy {
  userId: string;
  allowedScopes: AutePermissionScope[];
  deniedTools: string[];
  approvedTools: string[];
  allowBrowserAgent: boolean;
  allowComputerUse: boolean;
  updatedAt: number;
}

export type AmaiAgentId =
  | "research"
  | "coding"
  | "browser"
  | "data_analyst"
  | "file"
  | "vision"
  | "planning"
  | "automation"
  | "memory"
  | "verification";

export interface AmaiAgentSpec {
  id: AmaiAgentId;
  name: string;
  role: string;
  description: string;
  capabilities: string[];
  allowedCategories: AuteToolCategory[];
  maxSteps: number;
  timeoutMs: number;
}

export interface AmaiAgentRunTask {
  taskId: string;
  agentId: AmaiAgentId;
  agentName: string;
  instruction: string;
  dependsOn?: string[];
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  startedAt?: number;
  completedAt?: number;
  summary?: string;
  conflictsDetected?: string[];
  error?: string;
}

