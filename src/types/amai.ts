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

export interface AmaiSubtaskResult {
  subtaskId: string;
  agentId: AmaiAgentId;
  agentName: string;
  title: string;
  status: "completed" | "failed" | "skipped";
  outputText: string;
  toolCallsExecuted: Array<{
    toolName: string;
    success: boolean;
    durationMs: number;
    summary?: string;
    error?: string;
    requiresConfirmation?: boolean;
    confirmationToken?: string;
  }>;
  artifacts: FileArtifact[];
  sources: WebSource[];
  pluginSources: PluginProvenanceSource[];
  pendingConfirmations: Array<{
    toolName: string;
    confirmationToken?: string;
    reason: string;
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
  progressPct: number;
  resultSummary?: string;
}

export interface AmaiRunRequest {
  prompt: string;
  mode?: "auto" | "agent" | "deep_research" | "thinking" | "deep_thinking" | "fast";
  conversationId?: string;
  projectId?: string;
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
  selectedAgents: AmaiAgentId[];
  selectionRationale: string;
  plan: AmaiSubtask[];
  subtaskResults: AmaiSubtaskResult[];
  conflictsDetected: AmaiConflictReport[];
  verificationSummary: string;
  finalResponse: string;
  artifacts: FileArtifact[];
  sources: WebSource[];
  pluginSources: PluginProvenanceSource[];
  timelineCards: AmaiTimelineCard[];
  pendingConfirmations: Array<{
    toolName: string;
    confirmationToken?: string;
    reason: string;
  }>;
  durationMs: number;
}
