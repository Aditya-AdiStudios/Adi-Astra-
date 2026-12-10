import type { AgentCardCategory, AgentEvent, FileArtifact, PluginProvenanceSource, WebSource } from "../types.js";
import type { AutePermissionScope } from "./aute.js";

export type AmaiAgentId =
  | "planning_agent"
  | "research_agent"
  | "coding_agent"
  | "browser_agent"
  | "data_analyst_agent"
  | "file_agent"
  | "vision_agent"
  | "automation_agent"
  | "memory_agent"
  | "verification_agent";

export interface AmaiAgentProfile {
  id: AmaiAgentId;
  name: string;
  role: string;
  description: string;
  capabilities: string[];
  allowedToolNames: string[];
  allowedPluginPrefixes?: string[];
  requiredScopes: AutePermissionScope[];
  maxToolCalls: number;
  timeoutMs: number;
  systemPrompt: string;
}

export interface AmaiSubtask {
  id: string;
  agentId: AmaiAgentId;
  title: string;
  instruction: string;
  dependsOn: string[];
  suggestedTools?: string[];
  parallelGroup?: string;
}

export interface AmaiToolExecutionRecord {
  callId: string;
  toolId: string;
  toolName: string;
  displayName?: string;
  agentId: AmaiAgentId | "supervisor";
  agentName: string;
  status: "completed" | "failed" | "requires_approval" | "cancelled";
  handlerExecuted: boolean;
  idempotentReplay?: boolean;
  argsSummary?: Record<string, any>;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  resultSummary?: string;
  error?: string;
  errorCode?: string;
  requiresConfirmation?: boolean;
  confirmationToken?: string;
}

export interface AmaiSubtaskResult {
  subtaskId: string;
  agentId: AmaiAgentId;
  agentName: string;
  title: string;
  status: "completed" | "failed" | "skipped" | "requires_approval" | "cancelled";
  outputText: string;
  toolCallsExecuted: Array<{
    toolId?: string;
    toolName: string;
    displayName?: string;
    success: boolean;
    handlerExecuted?: boolean;
    idempotentReplay?: boolean;
    argsSummary?: Record<string, any>;
    startedAt?: number;
    completedAt?: number;
    durationMs: number;
    summary?: string;
    error?: string;
    errorCode?: string;
    requiresConfirmation?: boolean;
    confirmationToken?: string;
  }>;
  artifacts: FileArtifact[];
  sources: WebSource[];
  pluginSources: PluginProvenanceSource[];
  pendingConfirmations: Array<{
    toolId?: string;
    toolName: string;
    displayName?: string;
    confirmationToken?: string;
    reason: string;
    argsSummary?: Record<string, any>;
  }>;
  durationMs: number;
  error?: string;
}

export interface AmaiConflictReport {
  hasConflict: boolean;
  summary?: string;
  conflictingSubtaskIds: string[];
  recommendedReworkAgent?: AmaiAgentId;
  recommendedReworkInstruction?: string;
}

export interface AmaiTimelineCard extends AgentEvent {
  cardType: AgentCardCategory;
  agentName: string;
  progressPct?: number;
  resultSummary?: string;
}

export interface AmaiRunRequest {
  prompt: string;
  mode?: "auto" | "agent" | "deep_research" | "thinking" | "deep_thinking" | "fast";
  conversationId?: string;
  projectId?: string;
  idempotencyKey?: string;
  memoriesEnabled?: boolean;
  isTemporaryChat?: boolean;
  isUnpersonalized?: boolean;
  attachments?: Array<{
    name: string;
    type: string;
    fileId?: string;
    dataUrl?: string;
  }>;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  confirmationTokens?: string[];
  confirmedActions?: string[];
  externalActionsAuthorized?: boolean;
}

export interface AmaiRunResponse {
  runId: string;
  idempotencyKey?: string;
  runStatus: "running" | "completed" | "failed" | "requires_approval" | "cancelled";
  needsTools: boolean;
  replayed?: boolean;
  selectedAgents: AmaiAgentId[];
  selectionRationale: string;
  plan: AmaiSubtask[];
  subtaskResults: AmaiSubtaskResult[];
  toolExecutionLedger?: AmaiToolExecutionRecord[];
  conflictsDetected: AmaiConflictReport[];
  verificationSummary: string;
  finalResponse: string;
  artifacts: FileArtifact[];
  sources: WebSource[];
  pluginSources: PluginProvenanceSource[];
  timelineCards: AmaiTimelineCard[];
  pendingConfirmations: Array<{
    toolId?: string;
    toolName: string;
    displayName?: string;
    confirmationToken?: string;
    reason: string;
    argsSummary?: Record<string, any>;
  }>;
  durationMs: number;
}
