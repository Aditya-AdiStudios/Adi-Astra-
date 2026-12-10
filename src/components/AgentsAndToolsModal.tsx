import React, { useState, useEffect, useCallback } from "react";
import {
  X,
  Bot,
  Clock,
  FileSpreadsheet,
  Brain,
  Wrench,
  Film,
  Play,
  Pause,
  Trash2,
  Plus,
  RefreshCw,
  Upload,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Loader2,
  Download,
  BarChart2,
  Code2,
  Sparkles,
} from "lucide-react";
import { apiFetch } from "../config/api";
import { auth, ensureFirebaseAuth } from "../services/firebase";
import { ToolExecutionTimeline } from "./ToolExecutionTimeline";
import type { AgentEvent } from "../types";
import type { AmaiAgentProfile, AmaiTimelineCard } from "../types/amai";

interface AgentsAndToolsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDarkMode: boolean;
  initialTab?: HubTab;
}

export type HubTab = "agents" | "automation" | "files" | "memory" | "developer" | "multimodal";

const LOCAL_SESSION_STORAGE_KEY = "adi_api_keys_local_session";

async function resolveAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra || {}) };
  try {
    let token = "";
    const fbUser = auth.currentUser || (await ensureFirebaseAuth().catch(() => null));
    if (fbUser) {
      token = await fbUser.getIdToken();
    }
    if (!token && typeof localStorage !== "undefined") {
      token = localStorage.getItem("firebaseToken") || localStorage.getItem("firebase_token") || "";
    }
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
      return headers;
    }
    let sessionToken = typeof localStorage !== "undefined" ? localStorage.getItem(LOCAL_SESSION_STORAGE_KEY) || "" : "";
    if (!sessionToken) {
      const sRes = await apiFetch("/api/v1/keys/session", { method: "POST" });
      if (sRes.ok) {
        const sData = await sRes.json();
        const tok = sData?.token || sData?.sessionToken || "";
        if (tok) {
          sessionToken = tok;
          try {
            localStorage.setItem(LOCAL_SESSION_STORAGE_KEY, sessionToken);
          } catch {}
        }
      }
    }
    if (sessionToken) {
      headers["Authorization"] = `Bearer ${sessionToken}`;
    }
  } catch {}
  return headers;
}

function getReadableError(err: any): string {
  return err?.message || "Operation failed";
}

export const AgentsAndToolsModal: React.FC<AgentsAndToolsModalProps> = ({
  isOpen,
  onClose,
  isDarkMode,
  initialTab = "agents",
}) => {
  const [activeTab, setActiveTab] = useState<HubTab>(initialTab);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);

  useEffect(() => {
    if (isOpen && initialTab) setActiveTab(initialTab);
  }, [isOpen, initialTab]);

  const showNotice = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    setTimeout(() => setToast(null), 4000);
  }, []);

  // =========================================================================
  // 1. AMAI MULTI-AGENT STATE
  // =========================================================================
  const [agents, setAgents] = useState<AmaiAgentProfile[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [amaiPrompt, setAmaiPrompt] = useState("");
  const [amaiMode, setAmaiMode] = useState<"auto" | "agent" | "deep_research">("agent");
  const [amaiRunning, setAmaiRunning] = useState(false);
  const [amaiTimeline, setAmaiTimeline] = useState<AgentEvent[]>([]);
  const [amaiOutput, setAmaiOutput] = useState<string>("");
  const [amaiMeta, setAmaiMeta] = useState<{
    selectedAgents?: string[];
    verificationSummary?: string;
    artifacts?: any[];
    sources?: any[];
  } | null>(null);

  const loadAgents = useCallback(async () => {
    setLoadingAgents(true);
    try {
      const headers = await resolveAuthHeaders();
      const res = await apiFetch("/api/amai/agents", { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.agents)) setAgents(data.agents);
    } catch {} finally {
      setLoadingAgents(false);
    }
  }, []);

  const handleRunAmai = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amaiPrompt.trim() || amaiRunning) return;
    setAmaiRunning(true);
    setAmaiTimeline([]);
    setAmaiOutput("");
    setAmaiMeta(null);

    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/amai/run/stream", {
        method: "POST",
        headers,
        body: JSON.stringify({ prompt: amaiPrompt.trim(), mode: amaiMode, memoriesEnabled: true }),
      });
      if (!res.ok || !res.body) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson?.error || `AMAI stream failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";
        for (const chunk of chunks) {
          const lines = chunk.split("\n");
          let eventType = "";
          let dataRaw = "";
          for (const line of lines) {
            if (line.startsWith("event:")) eventType = line.slice(6).trim();
            if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          try {
            const parsed = JSON.parse(dataRaw);
            if (eventType === "timeline_card") {
              const card = parsed as AmaiTimelineCard;
              setAmaiTimeline((prev) => {
                const idx = prev.findIndex((p) => p.id === card.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = card;
                  return next;
                }
                return [...prev, card];
              });
            } else if (eventType === "text_delta") {
              if (typeof parsed?.fullText === "string") {
                setAmaiOutput(parsed.fullText);
              }
            } else if (eventType === "done") {
              setAmaiOutput(parsed.finalResponse || "");
              setAmaiMeta({
                selectedAgents: parsed.selectedAgents,
                verificationSummary: parsed.verificationSummary,
                artifacts: parsed.artifacts,
                sources: parsed.sources,
              });
            } else if (eventType === "error") {
              throw new Error(parsed.error || "Orchestration failed");
            }
          } catch {}
        }
      }
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setAmaiRunning(false);
    }
  };

  // =========================================================================
  // 2. AUTOMATION ENGINE STATE
  // =========================================================================
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);
  const [wfName, setWfName] = useState("");
  const [wfScheduleType, setWfScheduleType] = useState<"one_time" | "recurring" | "scheduled" | "event" | "conditional">("recurring");
  const [wfCron, setWfCron] = useState("0 9 * * *");
  const [wfEventName, setWfEventName] = useState("file_uploaded");
  const [wfToolName, setWfToolName] = useState("web_search");
  const [wfToolArgs, setWfToolArgs] = useState('{"query":"latest AI engineering news"}');
  const [wfAuthorizeExternal, setWfAuthorizeExternal] = useState(false);
  const [creatingWf, setCreatingWf] = useState(false);

  const loadWorkflows = useCallback(async () => {
    setLoadingWorkflows(true);
    try {
      const headers = await resolveAuthHeaders();
      const res = await apiFetch("/api/automation/workflows", { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.workflows)) setWorkflows(data.workflows);
    } catch {} finally {
      setLoadingWorkflows(false);
    }
  }, []);

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    setCreatingWf(true);
    try {
      let parsedArgs: Record<string, any> = {};
      try {
        parsedArgs = JSON.parse(wfToolArgs || "{}");
      } catch {
        throw new Error("Step arguments must be valid JSON");
      }
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/automation/workflows", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: wfName.trim(),
          scheduleType: wfScheduleType,
          cronExpression: wfScheduleType === "recurring" ? wfCron : undefined,
          eventName: wfScheduleType === "event" ? wfEventName : undefined,
          externalActionsAuthorized: wfAuthorizeExternal,
          steps: [
            {
              id: "step_1",
              type: "aute_tool",
              name: wfToolName,
              toolName: wfToolName,
              args: parsedArgs,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create workflow");
      setWfName("");
      showNotice("Workflow created", "ok");
      loadWorkflows();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setCreatingWf(false);
    }
  };

  const handleWorkflowAction = async (id: string, action: "run" | "pause" | "resume" | "cancel" | "authorize" | "delete") => {
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const url = action === "delete" ? `/api/automation/workflows/${id}` : `/api/automation/workflows/${id}/${action}`;
      const res = await apiFetch(url, {
        method: action === "delete" ? "DELETE" : "POST",
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Workflow ${action} failed`);
      showNotice(`Workflow ${action} succeeded`, "ok");
      loadWorkflows();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    }
  };

  // =========================================================================
  // 3. FILE INTELLIGENCE & DATA ANALYST STATE
  // =========================================================================
  const [userFiles, setUserFiles] = useState<any[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string>("");
  const [compareFileId, setCompareFileId] = useState<string>("");
  const [filePageData, setFilePageData] = useState<any>(null);
  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const [fileSearchResults, setFileSearchResults] = useState<any>(null);
  const [genFormat, setGenFormat] = useState<"pdf" | "docx" | "xlsx" | "pptx" | "csv" | "md" | "json" | "xml">("xlsx");
  const [genTitle, setGenTitle] = useState("Quarterly Analysis Report");
  const [genContent, setGenContent] = useState("Product,Revenue,Growth\nAstra Flux,42000,18%\nAdi Codex,38500,24%");
  const [dataAnalysisResult, setDataAnalysisResult] = useState<any>(null);
  const [pythonCode, setPythonCode] = useState("import statistics\nprint({'mean_sample': statistics.mean([10, 20, 30])})");
  const [pythonOutput, setPythonOutput] = useState<any>(null);
  const [busyFileOp, setBusyFileOp] = useState(false);

  const loadFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const headers = await resolveAuthHeaders();
      const res = await apiFetch("/api/files", { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.files)) {
        setUserFiles(data.files);
        if (!selectedFileId && data.files.length > 0) setSelectedFileId(data.files[0].fileId);
      }
    } catch {} finally {
      setLoadingFiles(false);
    }
  }, [selectedFileId]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || "");
          resolve(result.includes(",") ? result.split(",")[1] : result);
        };
        reader.onerror = () => reject(new Error("File read failed"));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch("/api/files/upload", {
        method: "POST",
        headers,
        body: JSON.stringify({ fileName: file.name, mimeType: file.type, base64 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      showNotice(`Uploaded ${file.name}`, "ok");
      if (data.file?.fileId) setSelectedFileId(data.file.fileId);
      loadFiles();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
      e.target.value = "";
    }
  };

  const handleReadFilePage = async (fileId: string, page = 1) => {
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders();
      const res = await apiFetch(`/api/files/${encodeURIComponent(fileId)}/read?page=${page}&pageSize=6000`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Read failed");
      setFilePageData(data);
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleSearchFile = async () => {
    if (!selectedFileId || !fileSearchQuery.trim()) return;
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch(`/api/files/${encodeURIComponent(selectedFileId)}/search`, {
        method: "POST",
        headers,
        body: JSON.stringify({ query: fileSearchQuery.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      setFileSearchResults(data);
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleGenerateDocument = async () => {
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      let rows: any[] | undefined;
      if (genFormat === "xlsx" || genFormat === "csv") {
        rows = genContent
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => line.split(",").map((c) => c.trim()));
      }
      const res = await apiFetch("/api/files/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          format: genFormat,
          title: genTitle || "Adi Document",
          content: genContent,
          rows,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Document generation failed");
      showNotice(`Generated ${data.file?.fileName || genFormat.toUpperCase()}`, "ok");
      if (data.file?.fileId) setSelectedFileId(data.file.fileId);
      loadFiles();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleAnalyzeDataset = async () => {
    if (!selectedFileId) return;
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/data/analyze", {
        method: "POST",
        headers,
        body: JSON.stringify({ fileId: selectedFileId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Data analysis failed");
      setDataAnalysisResult(data.report);
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleCleanDataset = async () => {
    if (!selectedFileId) return;
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/data/clean", {
        method: "POST",
        headers,
        body: JSON.stringify({ fileId: selectedFileId, deduplicate: true, fillMissingStrategy: "median" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cleaning failed");
      showNotice(`Cleaned dataset: ${data.cleaned?.removedDuplicates ?? 0} duplicates removed`, "ok");
      loadFiles();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleRunPython = async () => {
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/data/python", {
        method: "POST",
        headers,
        body: JSON.stringify({ code: pythonCode, fileId: selectedFileId || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Python execution failed");
      setPythonOutput(data);
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleCompareFiles = async () => {
    if (!selectedFileId || !compareFileId) return;
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/files/compare", {
        method: "POST",
        headers,
        body: JSON.stringify({ fileIdA: selectedFileId, fileIdB: compareFileId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Comparison failed");
      setFilePageData({ content: data.comparison?.summary || JSON.stringify(data.comparison, null, 2), page: 1, totalPages: 1 });
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  const handleCreateZip = async () => {
    if (userFiles.length === 0) return;
    setBusyFileOp(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const ids = selectedFileId ? [selectedFileId] : userFiles.slice(0, 5).map((f) => f.fileId);
      const res = await apiFetch("/api/files/zip", {
        method: "POST",
        headers,
        body: JSON.stringify({ fileIds: ids, archiveName: "adi-bundle.zip" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ZIP creation failed");
      showNotice(`Created ${data.file?.fileName || "ZIP archive"}`, "ok");
      loadFiles();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setBusyFileOp(false);
    }
  };

  // =========================================================================
  // 4. MEMORY INTELLIGENCE STATE
  // =========================================================================
  const [memories, setMemories] = useState<any[]>([]);
  const [memoryTier, setMemoryTier] = useState<string>("all");
  const [memorySearch, setMemorySearch] = useState("");
  const [newMemContent, setNewMemContent] = useState("");
  const [newMemTier, setNewMemTier] = useState<"preference" | "long_term" | "project">("preference");
  const [loadingMem, setLoadingMem] = useState(false);

  const loadMemories = useCallback(async () => {
    setLoadingMem(true);
    try {
      const headers = await resolveAuthHeaders();
      const qs = memoryTier !== "all" ? `?tier=${encodeURIComponent(memoryTier)}` : "";
      const res = await apiFetch(`/api/memory${qs}`, { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.memories)) setMemories(data.memories);
    } catch {} finally {
      setLoadingMem(false);
    }
  }, [memoryTier]);

  const handleSearchMemory = async () => {
    if (!memorySearch.trim()) {
      loadMemories();
      return;
    }
    setLoadingMem(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/memory/search", {
        method: "POST",
        headers,
        body: JSON.stringify({ query: memorySearch.trim(), tier: memoryTier !== "all" ? memoryTier : undefined }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.results)) setMemories(data.results);
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setLoadingMem(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemContent.trim()) return;
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/memory", {
        method: "POST",
        headers,
        body: JSON.stringify({
          content: newMemContent.trim(),
          tier: newMemTier,
          userApproved: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save memory");
      setNewMemContent("");
      showNotice("Memory saved", "ok");
      loadMemories();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      const headers = await resolveAuthHeaders();
      const res = await apiFetch(`/api/memory/${encodeURIComponent(id)}`, { method: "DELETE", headers });
      if (!res.ok) throw new Error("Delete failed");
      loadMemories();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    }
  };

  // =========================================================================
  // 5. DEVELOPER CUSTOM TOOLS STATE
  // =========================================================================
  const [customTools, setCustomTools] = useState<any[]>([]);
  const [loadingCustomTools, setLoadingCustomTools] = useState(false);
  const [ctName, setCtName] = useState("");
  const [ctDesc, setCtDesc] = useState("");
  const [ctEndpoint, setCtEndpoint] = useState("");
  const [ctMethod, setCtMethod] = useState<"GET" | "POST" | "PUT" | "PATCH">("POST");
  const [ctAuthType, setCtAuthType] = useState<"none" | "bearer" | "api_key_header" | "basic">("none");
  const [ctAuthHeader, setCtAuthHeader] = useState("X-API-Key");
  const [ctAuthSecret, setCtAuthSecret] = useState("");
  const [ctSchemaJson, setCtSchemaJson] = useState('{"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}');
  const [ctTestOutput, setCtTestOutput] = useState<any>(null);

  const loadCustomTools = useCallback(async () => {
    setLoadingCustomTools(true);
    try {
      const headers = await resolveAuthHeaders();
      const res = await apiFetch("/api/developer/tools", { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.tools)) setCustomTools(data.tools);
    } catch {} finally {
      setLoadingCustomTools(false);
    }
  }, []);

  const handleCreateCustomTool = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      let inputSchema: any;
      try {
        inputSchema = JSON.parse(ctSchemaJson);
      } catch {
        throw new Error("Input schema must be valid JSON");
      }
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/developer/tools", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: ctName.trim(),
          description: ctDesc.trim(),
          endpoint: ctEndpoint.trim(),
          method: ctMethod,
          authType: ctAuthType,
          authHeaderName: ctAuthType === "api_key_header" ? ctAuthHeader : undefined,
          authSecret: ctAuthType !== "none" ? ctAuthSecret : undefined,
          inputSchema,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to register custom tool");
      setCtName("");
      setCtDesc("");
      setCtEndpoint("");
      setCtAuthSecret("");
      showNotice(`Registered ${data.tool?.name || "custom tool"}`, "ok");
      loadCustomTools();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    }
  };

  const handleTestCustomTool = async (id: string) => {
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch(`/api/developer/tools/${encodeURIComponent(id)}/test`, {
        method: "POST",
        headers,
        body: JSON.stringify({ args: { query: "health check" } }),
      });
      const data = await res.json();
      setCtTestOutput(data);
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    }
  };

  const handleDeleteCustomTool = async (id: string) => {
    try {
      const headers = await resolveAuthHeaders();
      await apiFetch(`/api/developer/tools/${encodeURIComponent(id)}`, { method: "DELETE", headers });
      loadCustomTools();
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    }
  };

  // =========================================================================
  // 6. MULTIMODAL CAPABILITIES & PERSISTENT MEDIA VAULT
  // =========================================================================
  const [capabilities, setCapabilities] = useState<any>(null);
  const [mediaVault, setMediaVault] = useState<any[]>([]);
  const [visionPrompt, setVisionPrompt] = useState("Extract key objects, text, and layout details.");
  const [visionFileDataUrl, setVisionFileDataUrl] = useState("");
  const [visionMime, setVisionMime] = useState("image/png");
  const [visionResult, setVisionResult] = useState<string>("");
  const [loadingMm, setLoadingMm] = useState(false);

  const loadMultimodal = useCallback(async () => {
    setLoadingMm(true);
    try {
      const headers = await resolveAuthHeaders();
      const [capRes, medRes] = await Promise.all([
        apiFetch("/api/multimodal/capabilities", { headers }),
        apiFetch("/api/media", { headers }),
      ]);
      if (capRes.ok) setCapabilities(await capRes.json());
      if (medRes.ok) {
        const medJson = await medRes.json();
        if (Array.isArray(medJson.items)) setMediaVault(medJson.items);
      }
    } catch {} finally {
      setLoadingMm(false);
    }
  }, []);

  const handleAnalyzeVisionUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      setVisionFileDataUrl(res);
      setVisionMime(file.type || "image/png");
    };
    reader.readAsDataURL(file);
  };

  const handleRunVisionAnalysis = async () => {
    if (!visionFileDataUrl) return;
    setLoadingMm(true);
    try {
      const headers = await resolveAuthHeaders({ "Content-Type": "application/json" });
      const base64 = visionFileDataUrl.includes(",") ? visionFileDataUrl.split(",")[1] : visionFileDataUrl;
      const res = await apiFetch("/api/multimodal/vision/analyze", {
        method: "POST",
        headers,
        body: JSON.stringify({ prompt: visionPrompt, mimeType: visionMime, base64 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Vision analysis failed");
      setVisionResult(data.analysis || JSON.stringify(data, null, 2));
    } catch (err: any) {
      showNotice(getReadableError(err), "err");
    } finally {
      setLoadingMm(false);
    }
  };

  // Load active tab data on open/tab switch
  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === "agents" && agents.length === 0) loadAgents();
    if (activeTab === "automation") loadWorkflows();
    if (activeTab === "files") loadFiles();
    if (activeTab === "memory") loadMemories();
    if (activeTab === "developer") loadCustomTools();
    if (activeTab === "multimodal") loadMultimodal();
  }, [isOpen, activeTab, agents.length, loadAgents, loadWorkflows, loadFiles, loadMemories, loadCustomTools, loadMultimodal]);

  if (!isOpen) return null;

  const surfaceBg = isDarkMode ? "bg-[#090d1a] text-slate-100 border-slate-800" : "bg-white text-slate-900 border-slate-200";
  const cardBg = isDarkMode ? "bg-[#0f162b] border-slate-800" : "bg-slate-50 border-slate-200";
  const inputCls = isDarkMode
    ? "bg-[#070b16] border-slate-700 text-slate-100 placeholder-slate-500"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400";
  const muted = isDarkMode ? "text-slate-400" : "text-slate-600";

  const tabs: Array<{ id: HubTab; label: string; icon: React.ReactNode }> = [
    { id: "agents", label: "AMAI Agents", icon: <Bot className="w-4 h-4" /> },
    { id: "automation", label: "Automation", icon: <Clock className="w-4 h-4" /> },
    { id: "files", label: "File & Data Lab", icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: "memory", label: "Memory", icon: <Brain className="w-4 h-4" /> },
    { id: "developer", label: "Developer Tools", icon: <Wrench className="w-4 h-4" /> },
    { id: "multimodal", label: "Multimodal Vault", icon: <Film className="w-4 h-4" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/65 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-6xl h-[92dvh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${surfaceBg}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Adi AI signature gradient accent line */}
        <div
          className="h-1 w-full shrink-0"
          style={{ backgroundImage: "linear-gradient(90deg, #1e3a8a, #3b82f6, #ec4899, #fde047)" }}
        />
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-500/20 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold tracking-tight flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-500 shrink-0" />
              <span>Adi Multi-Agent &amp; Intelligence Hub</span>
            </h2>
            <p className={`text-xs truncate ${muted}`}>
              Orchestrate specialist agents, scheduled workflows, file/data pipelines, memory, custom tools &amp; persistent media
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Agents & Tools Hub"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center hover:bg-slate-500/15 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 py-2 border-b border-slate-500/15 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? "bg-blue-600 text-white shadow-sm"
                    : isDarkMode
                    ? "text-slate-300 hover:bg-slate-800/70"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Toast */}
        {toast && (
          <div
            className={`mx-4 sm:mx-6 mt-3 px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 shrink-0 ${
              toast.tone === "err"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
            }`}
          >
            {toast.tone === "err" ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{toast.text}</span>
          </div>
        )}

        {/* Content Scroll Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 custom-scrollbar">
          {/* TAB 1: AMAI AGENTS */}
          {activeTab === "agents" && (
            <div className="space-y-5">
              <form onSubmit={handleRunAmai} className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-sm font-semibold">Supervisor Multi-Agent Task Runner</div>
                  <select
                    value={amaiMode}
                    onChange={(e) => setAmaiMode(e.target.value as any)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${inputCls}`}
                  >
                    <option value="agent">Agent Mode (Selective AMAI)</option>
                    <option value="deep_research">Deep Research Pipeline</option>
                    <option value="auto">Auto Routing</option>
                  </select>
                </div>
                <textarea
                  value={amaiPrompt}
                  onChange={(e) => setAmaiPrompt(e.target.value)}
                  rows={3}
                  placeholder="Describe a multi-step goal (e.g., Research current WebAssembly runtimes, compare benchmarks in a table, and generate an XLSX summary)..."
                  className={`w-full px-3 py-2.5 rounded-xl border text-xs outline-none resize-y ${inputCls}`}
                />
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className={`text-[11px] ${muted}`}>
                    Only required specialist agents are dispatched with isolated budgets and Verification Agent audit.
                  </span>
                  <button
                    type="submit"
                    disabled={amaiRunning || !amaiPrompt.trim()}
                    className="min-h-[44px] sm:min-h-[36px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {amaiRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                    <span>{amaiRunning ? "Orchestrating..." : "Run Multi-Agent Task"}</span>
                  </button>
                </div>
              </form>

              {amaiTimeline.length > 0 && (
                <div>
                  <ToolExecutionTimeline events={amaiTimeline} isGenerating={amaiRunning} isDarkMode={isDarkMode} />
                </div>
              )}

              {amaiOutput && (
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-semibold">Unified Verified Result</div>
                    {amaiMeta?.selectedAgents && (
                      <span className={`text-[11px] font-mono ${muted}`}>
                        Agents: {amaiMeta.selectedAgents.join(" · ")}
                      </span>
                    )}
                  </div>
                  <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{amaiOutput}</div>
                  {amaiMeta?.verificationSummary && (
                    <div className={`pt-2 border-t border-slate-500/20 text-[11px] ${muted}`}>
                      Verification: {amaiMeta.verificationSummary}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Specialist Agent Roster ({agents.length})</h3>
                  <button
                    type="button"
                    onClick={loadAgents}
                    className={`text-xs flex items-center gap-1 cursor-pointer ${muted} hover:text-blue-500`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingAgents ? "animate-spin" : ""}`} />
                    <span>Refresh</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {agents.map((ag) => (
                    <div key={ag.id} className={`rounded-xl border p-3.5 space-y-1.5 ${cardBg}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold">{ag.name}</span>
                        <span className={`text-[11px] font-mono tabular-nums ${muted}`}>
                          Max {ag.maxToolCalls} calls · {Math.round(ag.timeoutMs / 1000)}s
                        </span>
                      </div>
                      <p className={`text-[11px] leading-snug ${muted}`}>{ag.description}</p>
                      <div className={`text-[11px] pt-1 ${muted}`}>
                        {ag.capabilities.slice(0, 4).join(" · ")}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: AUTOMATION ENGINE */}
          {activeTab === "automation" && (
            <div className="space-y-5">
              <form onSubmit={handleCreateWorkflow} className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="text-sm font-semibold">Create Persistent Automation Workflow</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={wfName}
                    onChange={(e) => setWfName(e.target.value)}
                    placeholder="Workflow name (e.g., Morning AI Digest)"
                    className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                    required
                  />
                  <select
                    value={wfScheduleType}
                    onChange={(e) => setWfScheduleType(e.target.value as any)}
                    className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  >
                    <option value="recurring">Recurring (Cron)</option>
                    <option value="one_time">One-Time</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="event">Event-Triggered</option>
                    <option value="conditional">Conditional</option>
                  </select>
                  {wfScheduleType === "recurring" ? (
                    <input
                      type="text"
                      value={wfCron}
                      onChange={(e) => setWfCron(e.target.value)}
                      placeholder="Cron (e.g., 0 9 * * *)"
                      className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                    />
                  ) : wfScheduleType === "event" ? (
                    <input
                      type="text"
                      value={wfEventName}
                      onChange={(e) => setWfEventName(e.target.value)}
                      placeholder="Event name (e.g., file_uploaded)"
                      className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                    />
                  ) : (
                    <input
                      type="text"
                      value={wfToolName}
                      onChange={(e) => setWfToolName(e.target.value)}
                      placeholder="Tool name"
                      className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                    />
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={wfToolName}
                    onChange={(e) => setWfToolName(e.target.value)}
                    placeholder="AUTE tool (e.g., web_search, fetch_url, create_spreadsheet_csv)"
                    className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                  />
                  <input
                    type="text"
                    value={wfToolArgs}
                    onChange={(e) => setWfToolArgs(e.target.value)}
                    placeholder='JSON args e.g. {"query":"AI news"}'
                    className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wfAuthorizeExternal}
                      onChange={(e) => setWfAuthorizeExternal(e.target.checked)}
                    />
                    <span>Explicitly authorize external actions (sending emails, deleting/publishing content)</span>
                  </label>
                  <button
                    type="submit"
                    disabled={creatingWf || !wfName.trim()}
                    className="min-h-[44px] sm:min-h-[36px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Save Workflow</span>
                  </button>
                </div>
              </form>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Saved Workflows ({workflows.length})</h3>
                  <button type="button" onClick={loadWorkflows} className={`text-xs flex items-center gap-1 cursor-pointer ${muted}`}>
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingWorkflows ? "animate-spin" : ""}`} />
                    <span>Refresh</span>
                  </button>
                </div>
                {workflows.length === 0 ? (
                  <div className={`rounded-xl border p-6 text-center text-xs ${cardBg} ${muted}`}>
                    No automation workflows created yet.
                  </div>
                ) : (
                  workflows.map((wf) => (
                    <div key={wf.id} className={`rounded-xl border p-4 space-y-2.5 ${cardBg}`}>
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div>
                          <div className="text-xs font-bold">{wf.name}</div>
                          <div className={`text-[11px] font-mono tabular-nums ${muted}`}>
                            {wf.scheduleType} · status: {wf.status} · runs: {wf.runCount || 0}
                            {wf.cronExpression ? ` · cron: ${wf.cronExpression}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleWorkflowAction(wf.id, "run")}
                            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3 h-3" /> Run
                          </button>
                          {wf.status === "paused" ? (
                            <button
                              type="button"
                              onClick={() => handleWorkflowAction(wf.id, "resume")}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Resume
                            </button>
                          ) : wf.status !== "cancelled" && (
                            <button
                              type="button"
                              onClick={() => handleWorkflowAction(wf.id, "pause")}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Pause className="w-3 h-3" /> Pause
                            </button>
                          )}
                          {!wf.externalActionsAuthorized && (
                            <button
                              type="button"
                              onClick={() => handleWorkflowAction(wf.id, "authorize")}
                              className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-400 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <ShieldAlert className="w-3 h-3" /> Authorize External
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleWorkflowAction(wf.id, "delete")}
                            className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 text-[11px] font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      {Array.isArray(wf.logs) && wf.logs.length > 0 && (
                        <div className="pt-2 border-t border-slate-500/15 space-y-1">
                          {wf.logs.slice(0, 3).map((lg: any) => (
                            <div key={lg.runId} className={`text-[11px] font-mono tabular-nums ${muted}`}>
                              {new Date(lg.startedAt).toLocaleString()} · {lg.status} · {lg.summary}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: FILE & DATA LAB */}
          {activeTab === "files" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Upload & Select File */}
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold">Workspace Files ({userFiles.length})</div>
                    <label className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload</span>
                      <input type="file" onChange={handleUploadFile} className="hidden" />
                    </label>
                  </div>
                  <select
                    value={selectedFileId}
                    onChange={(e) => setSelectedFileId(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  >
                    <option value="">Select a file...</option>
                    {userFiles.map((f) => (
                      <option key={f.fileId} value={f.fileId}>
                        {f.fileName} ({Math.round((f.size || 0) / 1024)} KB)
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={!selectedFileId || busyFileOp}
                      onClick={() => handleReadFilePage(selectedFileId, 1)}
                      className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Read Paginated
                    </button>
                    <button
                      type="button"
                      disabled={!selectedFileId || busyFileOp}
                      onClick={handleAnalyzeDataset}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    >
                      <BarChart2 className="w-3.5 h-3.5" /> Analyze Data
                    </button>
                    <button
                      type="button"
                      disabled={!selectedFileId || busyFileOp}
                      onClick={handleCleanDataset}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Clean Dataset
                    </button>
                    <button
                      type="button"
                      disabled={userFiles.length === 0 || busyFileOp}
                      onClick={handleCreateZip}
                      className="px-3 py-1.5 rounded-lg border border-slate-500/30 text-xs font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Bundle ZIP
                    </button>
                  </div>

                  {/* Search & Compare */}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={fileSearchQuery}
                      onChange={(e) => setFileSearchQuery(e.target.value)}
                      placeholder="Search inside selected file..."
                      className={`flex-1 px-3 py-1.5 rounded-lg border text-xs outline-none ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={handleSearchFile}
                      disabled={!selectedFileId || !fileSearchQuery.trim()}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
                    >
                      <Search className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {userFiles.length >= 2 && (
                    <div className="flex gap-2">
                      <select
                        value={compareFileId}
                        onChange={(e) => setCompareFileId(e.target.value)}
                        className={`flex-1 px-3 py-1.5 rounded-lg border text-xs outline-none ${inputCls}`}
                      >
                        <option value="">Compare with second file...</option>
                        {userFiles
                          .filter((f) => f.fileId !== selectedFileId)
                          .map((f) => (
                            <option key={f.fileId} value={f.fileId}>
                              {f.fileName}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedFileId || !compareFileId || busyFileOp}
                        onClick={handleCompareFiles}
                        className="px-3 py-1.5 rounded-lg border border-slate-500/30 text-xs font-semibold cursor-pointer disabled:opacity-40"
                      >
                        Compare
                      </button>
                    </div>
                  )}
                </div>

                {/* Generate Real Documents */}
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <div className="text-sm font-semibold">Generate Document / Archive</div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={genFormat}
                      onChange={(e) => setGenFormat(e.target.value as any)}
                      className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                    >
                      <option value="xlsx">Excel (.xlsx)</option>
                      <option value="docx">Word (.docx)</option>
                      <option value="pdf">PDF (.pdf)</option>
                      <option value="pptx">PowerPoint (.pptx)</option>
                      <option value="csv">CSV (.csv)</option>
                      <option value="md">Markdown (.md)</option>
                      <option value="json">JSON (.json)</option>
                      <option value="xml">XML (.xml)</option>
                    </select>
                    <input
                      type="text"
                      value={genTitle}
                      onChange={(e) => setGenTitle(e.target.value)}
                      placeholder="Document title"
                      className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                    />
                  </div>
                  <textarea
                    value={genContent}
                    onChange={(e) => setGenContent(e.target.value)}
                    rows={4}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                  />
                  <button
                    type="button"
                    disabled={busyFileOp}
                    onClick={handleGenerateDocument}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Generate {genFormat.toUpperCase()}
                  </button>
                </div>
              </div>

              {/* Paginated File Output / Search Matches */}
              {filePageData && (
                <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>
                      Page {filePageData.page} of {filePageData.totalPages}
                    </span>
                    {filePageData.totalPages > 1 && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={filePageData.page <= 1}
                          onClick={() => handleReadFilePage(selectedFileId, filePageData.page - 1)}
                          className="px-2 py-1 rounded border border-slate-500/30 disabled:opacity-40 cursor-pointer"
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={filePageData.page >= filePageData.totalPages}
                          onClick={() => handleReadFilePage(selectedFileId, filePageData.page + 1)}
                          className="px-2 py-1 rounded border border-slate-500/30 disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </div>
                  <pre className="text-[11px] font-mono whitespace-pre-wrap max-h-56 overflow-y-auto p-3 rounded-xl bg-black/35 text-slate-200">
                    {filePageData.content}
                  </pre>
                </div>
              )}

              {fileSearchResults && (
                <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                  <div className="text-xs font-semibold">Search Matches ({fileSearchResults.totalMatches || 0})</div>
                  <div className="space-y-1 max-h-40 overflow-y-auto text-[11px] font-mono">
                    {(fileSearchResults.matches || []).map((m: any, i: number) => (
                      <div key={i} className="p-1.5 rounded bg-black/25">
                        Line {m.line}: {m.snippet}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Data Analysis Statistics + SVG Chart */}
              {dataAnalysisResult && (
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold">Dataset Analysis Report</div>
                    <span className={`text-xs font-mono tabular-nums ${muted}`}>
                      {dataAnalysisResult.rowCount} rows · {dataAnalysisResult.columnCount} columns · {dataAnalysisResult.duplicateRows} duplicates
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed">{dataAnalysisResult.naturalLanguageSummary}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] border-collapse tabular-nums">
                      <thead>
                        <tr className="border-b border-slate-500/20">
                          <th className="py-1.5 pr-3">Column</th>
                          <th className="py-1.5 pr-3">Type</th>
                          <th className="py-1.5 pr-3">Missing</th>
                          <th className="py-1.5 pr-3">Mean</th>
                          <th className="py-1.5 pr-3">Median</th>
                          <th className="py-1.5">Min / Max</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-500/10 font-mono">
                        {(dataAnalysisResult.columns || []).map((c: any) => (
                          <tr key={c.name}>
                            <td className="py-1.5 pr-3 font-sans font-semibold">{c.name}</td>
                            <td className="py-1.5 pr-3">{c.type}</td>
                            <td className="py-1.5 pr-3">{c.missingCount}</td>
                            <td className="py-1.5 pr-3">{c.mean ?? "-"}</td>
                            <td className="py-1.5 pr-3">{c.median ?? "-"}</td>
                            <td className="py-1.5">{c.min !== undefined ? `${c.min} / ${c.max}` : "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {dataAnalysisResult.charts?.[0]?.svgMarkup && (
                    <div
                      className="rounded-xl overflow-hidden border border-slate-500/20 bg-[#0b1020] p-2"
                      dangerouslySetInnerHTML={{ __html: dataAnalysisResult.charts[0].svgMarkup }}
                    />
                  )}
                </div>
              )}

              {/* Sandboxed Python Data Runner */}
              <div className={`rounded-2xl border p-4 space-y-2.5 ${cardBg}`}>
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <Code2 className="w-4 h-4 text-emerald-500" />
                    <span>Isolated Python Analysis Sandbox (python3 -I)</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunPython}
                    disabled={busyFileOp}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
                  >
                    Run Python
                  </button>
                </div>
                <textarea
                  value={pythonCode}
                  onChange={(e) => setPythonCode(e.target.value)}
                  rows={3}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                />
                {pythonOutput && (
                  <pre className="p-2.5 rounded-lg bg-black/40 text-emerald-300 text-[11px] font-mono overflow-x-auto">
                    {pythonOutput.stdout || pythonOutput.stderr || JSON.stringify(pythonOutput, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: MEMORY INTELLIGENCE */}
          {activeTab === "memory" && (
            <div className="space-y-4">
              <form onSubmit={handleAddMemory} className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="text-sm font-semibold">Save User-Approved Memory</div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={newMemTier}
                    onChange={(e) => setNewMemTier(e.target.value as any)}
                    className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  >
                    <option value="preference">Preference</option>
                    <option value="long_term">Long-Term</option>
                    <option value="project">Project-Specific</option>
                  </select>
                  <input
                    type="text"
                    value={newMemContent}
                    onChange={(e) => setNewMemContent(e.target.value)}
                    placeholder="e.g., Prefer TypeScript strict mode and tabular numerals in analytics tables"
                    className={`flex-1 px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
                <p className={`text-[11px] ${muted}`}>
                  Secrets/API keys are automatically blocked; temporary/unpersonalized chats never read or mutate memory.
                </p>
              </form>

              <div className="flex flex-wrap items-center gap-2">
                {["all", "preference", "long_term", "project", "conversation_summary"].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setMemoryTier(t)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      memoryTier === t ? "bg-blue-600 text-white" : isDarkMode ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {t.replace("_", " ")}
                  </button>
                ))}
                <div className="flex-1 flex gap-2 min-w-[200px]">
                  <input
                    type="text"
                    value={memorySearch}
                    onChange={(e) => setMemorySearch(e.target.value)}
                    placeholder="Search memories..."
                    className={`flex-1 px-3 py-1.5 rounded-lg border text-xs outline-none ${inputCls}`}
                  />
                  <button
                    type="button"
                    onClick={handleSearchMemory}
                    className="px-3 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Search
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {loadingMem ? (
                  <div className="text-xs text-center py-6">Loading memories...</div>
                ) : memories.length === 0 ? (
                  <div className={`rounded-xl border p-6 text-center text-xs ${cardBg} ${muted}`}>
                    No memories stored for this filter.
                  </div>
                ) : (
                  memories.map((mem) => (
                    <div key={mem.id} className={`rounded-xl border p-3 flex items-start justify-between gap-3 ${cardBg}`}>
                      <div className="space-y-0.5 min-w-0">
                        <div className={`text-[11px] font-mono ${muted}`}>
                          {mem.tier} · {new Date(mem.updatedAt || mem.createdAt).toLocaleDateString()}
                        </div>
                        <div className="text-xs break-words">{mem.content}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteMemory(mem.id)}
                        className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        title="Delete memory"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 5: DEVELOPER CUSTOM TOOLS */}
          {activeTab === "developer" && (
            <div className="space-y-5">
              <form onSubmit={handleCreateCustomTool} className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="text-sm font-semibold">Register Custom Developer Tool (AUTE Compatible)</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={ctName}
                    onChange={(e) => setCtName(e.target.value)}
                    placeholder="Tool ID (e.g., stock_quote)"
                    className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                    required
                  />
                  <input
                    type="url"
                    value={ctEndpoint}
                    onChange={(e) => setCtEndpoint(e.target.value)}
                    placeholder="https://api.example.com/v1/lookup"
                    className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                    required
                  />
                  <select
                    value={ctMethod}
                    onChange={(e) => setCtMethod(e.target.value as any)}
                    className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  >
                    <option value="POST">POST</option>
                    <option value="GET">GET</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={ctDesc}
                  onChange={(e) => setCtDesc(e.target.value)}
                  placeholder="Clear description for AI tool routing..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  required
                />
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <select
                    value={ctAuthType}
                    onChange={(e) => setCtAuthType(e.target.value as any)}
                    className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  >
                    <option value="none">No Authentication</option>
                    <option value="bearer">Bearer Token (Encrypted Server-Side)</option>
                    <option value="api_key_header">API Key Header</option>
                    <option value="basic">Basic Auth</option>
                  </select>
                  {ctAuthType === "api_key_header" && (
                    <input
                      type="text"
                      value={ctAuthHeader}
                      onChange={(e) => setCtAuthHeader(e.target.value)}
                      placeholder="Header name (e.g., X-API-Key)"
                      className={`px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                    />
                  )}
                  {ctAuthType !== "none" && (
                    <input
                      type="password"
                      value={ctAuthSecret}
                      onChange={(e) => setCtAuthSecret(e.target.value)}
                      placeholder="Credential secret (stored AES-256-GCM)"
                      className={`px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                    />
                  )}
                </div>
                <textarea
                  value={ctSchemaJson}
                  onChange={(e) => setCtSchemaJson(e.target.value)}
                  rows={2}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                />
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className={`text-[11px] ${muted}`}>
                    Private IPs, localhost, and cloud metadata endpoints are blocked by SSRF policy.
                  </span>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Register Tool
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold">Registered Custom Tools ({customTools.length})</h3>
                {loadingCustomTools ? (
                  <div className="text-xs py-4">Loading custom tools...</div>
                ) : customTools.length === 0 ? (
                  <div className={`rounded-xl border p-6 text-center text-xs ${cardBg} ${muted}`}>
                    No custom tools registered yet.
                  </div>
                ) : (
                  customTools.map((t) => (
                    <div key={t.id} className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 flex-wrap ${cardBg}`}>
                      <div className="min-w-0">
                        <div className="text-xs font-bold font-mono">{t.toolName || t.name}</div>
                        <div className={`text-[11px] truncate ${muted}`}>
                          {t.method} {t.endpoint} · auth: {t.authType}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleTestCustomTool(t.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Test Call
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCustomTool(t.id)}
                          className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
                {ctTestOutput && (
                  <pre className="p-3 rounded-xl bg-black/45 text-xs font-mono text-slate-200 overflow-x-auto">
                    {JSON.stringify(ctTestOutput, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: MULTIMODAL CAPABILITIES & VAULT */}
          {activeTab === "multimodal" && (
            <div className="space-y-5">
              {capabilities && (
                <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                  <div className="text-sm font-semibold">Live Provider Capability Matrix</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className={muted}>Image</div>
                      <div className="font-semibold">
                        {capabilities.image?.supported ? "Available" : "Unavailable"}
                      </div>
                    </div>
                    <div>
                      <div className={muted}>Video Understanding</div>
                      <div className="font-semibold">
                        {capabilities.video?.frameExtraction ? "FFmpeg + Vision Ready" : "Summary Only"}
                      </div>
                    </div>
                    <div>
                      <div className={muted}>Audio / Speech</div>
                      <div className="font-semibold">
                        {capabilities.audio?.supported ? "Available" : "Unavailable"}
                      </div>
                    </div>
                    <div>
                      <div className={muted}>Vision Analysis</div>
                      <div className="font-semibold">
                        {capabilities.vision?.supported ? "Available" : "Unavailable"}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="text-sm font-semibold">Screenshot / Document Vision Analyzer</div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer">
                    Select Image
                    <input type="file" accept="image/*" onChange={handleAnalyzeVisionUpload} className="hidden" />
                  </label>
                  <input
                    type="text"
                    value={visionPrompt}
                    onChange={(e) => setVisionPrompt(e.target.value)}
                    className={`flex-1 min-w-[200px] px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                  />
                  <button
                    type="button"
                    disabled={!visionFileDataUrl || loadingMm}
                    onClick={handleRunVisionAnalysis}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
                  >
                    Analyze
                  </button>
                </div>
                {visionResult && (
                  <div className="p-3 rounded-xl bg-black/30 text-xs whitespace-pre-wrap">{visionResult}</div>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Persistent Server Media Vault ({mediaVault.length})</h3>
                  <button type="button" onClick={loadMultimodal} className={`text-xs flex items-center gap-1 cursor-pointer ${muted}`}>
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingMm ? "animate-spin" : ""}`} />
                    <span>Refresh</span>
                  </button>
                </div>
                {mediaVault.length === 0 ? (
                  <div className={`rounded-xl border p-6 text-center text-xs ${cardBg} ${muted}`}>
                    Generated images, videos, and audio persisted in your chats appear here across refreshes.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {mediaVault.map((item) => (
                      <div key={item.id} className={`rounded-xl border p-3 space-y-2 ${cardBg}`}>
                        <div className="text-xs font-semibold truncate">{item.prompt || item.kind}</div>
                        <div className={`text-[11px] font-mono ${muted}`}>
                          {item.kind} · {new Date(item.createdAt).toLocaleString()}
                        </div>
                        {item.kind === "image" && item.signedUrl && (
                          <img src={item.signedUrl} alt={item.prompt || "Saved media"} className="w-full h-36 object-cover rounded-lg" />
                        )}
                        {item.signedUrl && (
                          <a
                            href={item.signedUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-blue-500 hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" /> Open Signed Media
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AgentsAndToolsModal;
