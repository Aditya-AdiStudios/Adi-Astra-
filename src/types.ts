import { FileArtifact, FileAgentAction } from "./types/artifact";
import type { AuteTimelineStateLabel } from "./types/aute";

export * from "./types/artifact";
export * from "./types/aute";

export type Role = "user" | "assistant";

export type AgentEventStatus =
  | 'waiting'
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'requires_approval'
  | 'cancelled';

export type AgentEventType = 
  | 'ANALYSIS'
  | 'PLANNING'
  | 'THINKING'
  | 'TOOL_SELECTION'
  | 'WEB_SEARCH'
  | 'WEB_READING'
  | 'FILE_READING'
  | 'IMAGE_ANALYSIS'
  | 'PDF_ANALYSIS'
  | 'CODE_GENERATION'
  | 'CODE_EDITING'
  | 'CODE_EXECUTION'
  | 'CODE_CHECK'
  | 'CALCULATION'
  | 'DATA_ANALYSIS'
  | 'TOOL_CALL'
  | 'PLUGIN_EXECUTION'
  | 'MCP_TOOL'
  | 'BROWSER_ACTION'
  | 'DEEP_RESEARCH'
  | 'KNOWLEDGE_RETRIEVAL'
  | 'VERIFICATION'
  | 'FINALIZING'
  | 'file_generation'
  | 'ATTACHMENT_PROCESSING'
  | 'MEMORY_RETRIEVAL'
  | 'MODEL_CALL'
  | 'STORAGE_UPLOAD'
  | 'IMAGE_GENERATION'
  | 'VIDEO_GENERATION'
  | 'MUSIC_GENERATION'
  | 'THREE_D_GENERATION';

export type AgentCardCategory =
  | 'agent_planning'
  | 'agent_thinking'
  | 'agent_selection'
  | 'tool_selection'
  | 'tool_execution'
  | 'plugin_execution'
  | 'browser_navigation'
  | 'browser_action'
  | 'file_reading'
  | 'file_operation'
  | 'code_generation'
  | 'code_execution'
  | 'verification'
  | 'error';

export type AgentEventSource = "tool" | "system" | "model";

export interface AgentEvent {
  id: string;
  type: AgentEventType;
  cardType?: AgentCardCategory;
  source?: AgentEventSource;
  hasResult?: boolean;
  output?: string;
  agentName?: string;
  progressPct?: number;
  resultSummary?: string;
  stateLabel?: AuteTimelineStateLabel | string;
  title: string;
  description?: string;
  toolId?: string;
  toolName?: string;
  action?: FileAgentAction | string;
  handlerExecuted?: boolean;
  argsSummary?: Record<string, any>;
  status: AgentEventStatus;
  timestamp: number;
  startTime?: number;
  endTime?: number;
  durationMs?: number;
  attempt?: number;
  details?: Record<string, any>;
  error?: string;
  metadata?: any;
}

export interface WebSource {
  id: string;
  sourceIndex: number;
  index?: number;
  title: string;
  url: string;
  domain: string;
  rootDomain?: string;
  publisherName?: string;
  publisherLogo?: string;
  favicon?: string;
  faviconUrl?: string;
  snippet?: string;
  publishedDate?: string;
  extractedInfo?: string;
  verified?: boolean;
  relevanceScore?: number;
  isOpenable?: boolean;
}

export interface MediaMetadata {
  mediaId: string;
  type: "image" | "video" | "audio" | "file";
  mimeType: string;
  storagePath: string;
  downloadURL: string;
  fileName?: string;
  size?: number;
  width?: number;
  height?: number;
  createdAt: number;
}

export interface PendingToolConfirmation {
  toolId?: string;
  toolName: string;
  displayName?: string;
  confirmationToken?: string;
  reason: string;
  argsSummary?: Record<string, any>;
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  timestamp: Date;
  attachments?: string[]; // download URLs or references
  mediaItems?: MediaMetadata[];
  generatedImages?: string[];
  originalImageForEdit?: string;
  generatedVideos?: string[];
  generatedAudios?: string[];
  isStudyMode?: boolean;
  agentEvents?: AgentEvent[];
  isGenerating?: boolean;
  modelRequested?: string;
  actualModelUsed?: string;
  thinkingRequested?: string;
  actualThinkingUsed?: string;
  responseMode?: string;
  responseDurationMs?: number;
  webSources?: WebSource[];
  pluginSources?: PluginProvenanceSource[];
  artifacts?: FileArtifact[];
  pendingConfirmations?: PendingToolConfirmation[];
  amaiRunId?: string;
  amaiIdempotencyKey?: string;
  amaiRunStatus?: 'running' | 'completed' | 'failed' | 'requires_approval' | 'cancelled';
  isError?: boolean;
  switchNotice?: string;
  fallbackTriggered?: boolean;
  adiEngineUsed?: "adi_ai" | "gemini" | "puter";
  responseModelPublicId?: string;
  creationMode?: "canvas" | "deep-research" | "image" | "video" | "music" | string;
}

export interface AdiPersona {
  id: string;
  name: string;
  tagline: string;
  avatar: string;
  color: string;
  systemPrompt: string;
  baseTone?: string;
  defaultModel?: string;
  isDefault?: boolean;
  isCustom?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: Message[];
  createdAt: Date;
  updatedAt?: Date;
  isPinned?: boolean;
  isArchived?: boolean;
  isTemporary?: boolean;
  tempChatMode?: 'personalized' | 'unpersonalized';
}

export interface SavedAnswer {
  id: string;
  title: string;
  content: string;
  timestamp: Date;
}

export interface StudyPlan {
  id: string;
  userId: string;
  subjects: string[];
  difficulty: string;
  availableTime: number;
  examDate: number;
  planData: string;
  createdAt: number;
  updatedAt: number;
}


export interface TopicPerformance {
  topicName: string;
  correctCount: number;
  incorrectCount: number;
  lastPracticed: number;
}

export interface LearningProfile {
  id: string; // Document ID
  userId: string;
  weakAreas?: string[];
  topicPerformances: string; // JSON string of Record<string, TopicPerformance>
  createdAt: number;
  updatedAt: number;
}

export interface StudyGroup {
  id: string;
  name: string;
  description: string;
  isPublic: boolean;
  creatorId: string;
  members: string[];
  createdAt: number;
  updatedAt: number;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  content: string;
  isAI?: boolean;
  attachedChatId?: string;
  attachedAnswerId?: string;
  createdAt: number;
}

export type PluginCategory =
  | 'Productivity'
  | 'Developer Tools'
  | 'Communication'
  | 'Cloud Storage'
  | 'Design'
  | 'Calendar'
  | 'Finance'
  | 'Education'
  | 'Media'
  | 'Automation'
  | 'Custom';

export type PluginPermissionScope =
  | 'READ'
  | 'SEARCH'
  | 'CREATE'
  | 'EDIT'
  | 'DELETE'
  | 'SEND'
  | 'UPLOAD'
  | 'DOWNLOAD'
  | 'EXECUTE';

export interface PluginPermission {
  id: string;
  name: string;
  description: string;
  scope: PluginPermissionScope;
  isGranted: boolean;
  requiredFor: string[];
  requiresConfirmation?: boolean;
}

export interface PluginTool {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: PluginCategory;
  pluginId: string;
  isDestructive?: boolean;
  requiresConfirmation?: boolean;
  parameters: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
  };
}

export type PluginConnectionStatus =
  | 'connected'
  | 'not_connected'
  | 'needs_reauthorization'
  | 'not_configured'
  | 'connecting';

export interface PluginConnection {
  pluginId: string;
  status: PluginConnectionStatus;
  accountName?: string;
  accountEmail?: string;
  accountAvatar?: string;
  connectedAt?: number;
  lastTestedAt?: number;
  expiresAt?: number;
  grantedPermissions: string[];
  isConfigured: boolean;
  error?: string;
}

export interface PluginProvenanceSource {
  id: string;
  pluginId: string;
  pluginName: string;
  toolName: string;
  title: string;
  url?: string;
  snippet?: string;
  icon?: string;
  timestamp: number;
}

export interface Plugin {
  id: string;
  name: string;
  tagline: string;
  description: string;
  icon: string;
  category: PluginCategory;
  authType: 'oauth' | 'token' | 'none';
  oauthScopes?: string[];
  tokenHelp?: string;
  isPopular?: boolean;
  isOfficial?: boolean;
  isCustom?: boolean;
  permissions: PluginPermission[];
  tools: PluginTool[];
  privacyNotice?: string;
}

export interface PluginConfirmationRequest {
  id: string;
  pluginId: string;
  pluginName: string;
  pluginIcon: string;
  toolName: string;
  toolDisplayName: string;
  description: string;
  parameters: Record<string, any>;
  isDestructive: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export type AdiEngineType = 'adi_ai' | 'gemini' | 'puter';

