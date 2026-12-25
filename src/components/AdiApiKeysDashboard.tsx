import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, getPublicApiDisplayOrigin } from "../config/api";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Code2,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  FileAudio,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { auth, ensureFirebaseAuth } from "../services/firebase";
import { CodexProject } from "../types/codex";
import {
  ADI_ASTRA_MODELS,
  getGatewayCallableModels,
  PublicAdiAstraModel,
} from "../config/adiAstraRegistry";

export interface AdiApiKeyItem {
  id: string;
  userId: string;
  name: string;
  projectId: string | null;
  projectName: string | null;
  keyPrefix: string;
  maskedKey: string;
  permissions: {
    allowAllModels: boolean;
    allowedModels: string[];
    allowedEndpoints: string[];
  };
  rateLimit: {
    requestsPerMinute: number;
    requestsPerDay: number;
    monthlyRequestLimit: number | null;
  };
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
  status: "active" | "revoked" | "expired";
  totalRequests: number;
  requestsThisMonth: number;
  totalTokens: number;
  avgLatencyMs: number;
}

interface UsageAnalyticsPayload {
  filters: {
    keyId: string | null;
    startDate: number;
    endDate: number;
    granularity: "daily" | "weekly" | "monthly";
  };
  summary: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    imageGenerations: number;
    audioRequests: number;
    avgLatencyMs: number;
    requestsThisMonth: number;
  };
  modelBreakdown: Array<{
    modelId: string;
    displayName: string;
    requests: number;
    successfulRequests: number;
    failedRequests: number;
    successRate: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    avgLatencyMs: number;
  }>;
  endpointBreakdown: Array<{
    endpoint: string;
    requests: number;
    failedRequests: number;
  }>;
  timeSeries: Array<{
    bucketKey: string;
    bucketLabel: string;
    bucketStart: number;
    requests: number;
    successfulRequests: number;
    failedRequests: number;
    tokens: number;
    images: number;
    audio: number;
    avgLatencyMs: number;
  }>;
  recentLogs: Array<{
    id: string;
    apiKeyId: string;
    apiKeyName: string;
    modelId: string;
    endpoint: string;
    mediaType: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    statusCode: number;
    success: boolean;
    latencyMs: number;
    errorCode: string | null;
    createdAt: number;
  }>;
}

interface AdiApiKeysDashboardProps {
  isDarkMode: boolean;
  projects?: CodexProject[];
}

const LOCAL_SESSION_STORAGE_KEY = "adi_api_keys_local_session";

async function resolveManagementToken(): Promise<string | null> {
  try {
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
    const ensured = await ensureFirebaseAuth();
    if (ensured) {
      return await ensured.getIdToken();
    }
  } catch {}

  try {
    const cached = localStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
    if (cached && cached.startsWith("adi_sess_")) {
      return cached;
    }
    const res = await apiFetch("/api/v1/keys/session", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      if (data?.token) {
        localStorage.setItem(LOCAL_SESSION_STORAGE_KEY, data.token);
        return data.token;
      }
    }
  } catch {}
  return null;
}

export const AdiApiKeysDashboard: React.FC<AdiApiKeysDashboardProps> = ({
  isDarkMode,
  projects = [],
}) => {
  const [activeTab, setActiveTab] = useState<"keys" | "usage" | "docs">("keys");
  const [keys, setKeys] = useState<AdiApiKeyItem[]>([]);
  const [overview, setOverview] = useState({
    totalKeys: 0,
    activeKeys: 0,
    totalRequests: 0,
    requestsThisMonth: 0,
  });
  const [isLoadingKeys, setIsLoadingKeys] = useState(true);
  const [keysError, setKeysError] = useState<string | null>(null);

  // Catalog models from registry
  const [catalogModels, setCatalogModels] = useState<PublicAdiAstraModel[]>(() =>
    getGatewayCallableModels()
  );
  const upcomingModels = useMemo(
    () => ADI_ASTRA_MODELS.filter((m) => m.availability === "coming_soon"),
    []
  );

  // Table search & filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "revoked" | "expired">("all");
  const [revealedKeyIds, setRevealedKeyIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ text: string; tone: "info" | "success" | "error" } | null>(
    null
  );

  const showToast = useCallback(
    (text: string, tone: "info" | "success" | "error" = "info") => {
      setToast({ text, tone });
      setTimeout(() => {
        setToast((prev) => (prev?.text === text ? null : prev));
      }, 3600);
    },
    []
  );

  // Create / Edit Modal State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<AdiApiKeyItem | null>(null);
  const [formName, setFormName] = useState("");
  const [formProjectId, setFormProjectId] = useState<string>("");
  const [formAllowAllModels, setFormAllowAllModels] = useState(true);
  const [formSelectedModels, setFormSelectedModels] = useState<string[]>([]);
  const [formShowRestrictions, setFormShowRestrictions] = useState(false);
  const [formRpm, setFormRpm] = useState("60");
  const [formRpd, setFormRpd] = useState("5000");
  const [formMonthlyCap, setFormMonthlyCap] = useState("");
  const [formExpirationPreset, setFormExpirationPreset] = useState<
    "never" | "30d" | "90d" | "custom"
  >("never");
  const [formCustomDate, setFormCustomDate] = useState("");
  const [formError, setFormError] = useState("");
  const [isSubmittingForm, setIsSubmittingForm] = useState(false);

  // One-Time Key Reveal Modal State
  const [oneTimeReveal, setOneTimeReveal] = useState<{
    rawKey: string;
    keyRecord: AdiApiKeyItem;
    isRegenerated?: boolean;
  } | null>(null);
  const [oneTimeKeyVisible, setOneTimeKeyVisible] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Action Confirmation Modals (Rename / Regenerate / Revoke / Delete)
  const [renameTarget, setRenameTarget] = useState<AdiApiKeyItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmAction, setConfirmAction] = useState<{
    type: "regenerate" | "revoke" | "delete";
    keyItem: AdiApiKeyItem;
  } | null>(null);
  const [isActionRunning, setIsActionRunning] = useState(false);

  // Usage Analytics State
  const [usageKeyFilter, setUsageKeyFilter] = useState<string>("all");
  const [usageGranularity, setUsageGranularity] = useState<"daily" | "weekly" | "monthly">(
    "daily"
  );
  const [usageRangePreset, setUsageRangePreset] = useState<"7d" | "30d" | "90d" | "custom">("30d");
  const [usageCustomStart, setUsageCustomStart] = useState("");
  const [usageCustomEnd, setUsageCustomEnd] = useState("");
  const [usageData, setUsageData] = useState<UsageAnalyticsPayload | null>(null);
  const [isLoadingUsage, setIsLoadingUsage] = useState(false);
  const [hoveredBucket, setHoveredBucket] = useState<
    UsageAnalyticsPayload["timeSeries"][number] | null
  >(null);

  // API Documentation State
  const [docLang, setDocLang] = useState<"curl" | "javascript" | "python">("curl");
  const [activeDocSection, setActiveDocSection] = useState("auth");

  const apiOrigin = useMemo(
    () => getPublicApiDisplayOrigin() || "https://your-adi-host",
    []
  );

  const authorizedFetch = useCallback(async (url: string, init?: RequestInit) => {
    let token = await resolveManagementToken();
    const doFetch = (tok: string | null) =>
      apiFetch(url, {
        ...init,
        headers: {
          ...(init?.headers || {}),
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
      });

    let res = await doFetch(token);
    if (res.status === 401 && !auth.currentUser) {
      localStorage.removeItem(LOCAL_SESSION_STORAGE_KEY);
      token = await resolveManagementToken();
      res = await doFetch(token);
    }
    return res;
  }, []);

  const fetchKeys = useCallback(async () => {
    setIsLoadingKeys(true);
    setKeysError(null);
    try {
      const res = await authorizedFetch("/api/v1/keys");
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to load API keys.");
      setKeys(Array.isArray(data.keys) ? data.keys : []);
      if (data.overview) {
        setOverview(data.overview);
      }
    } catch (err: any) {
      setKeysError(err?.message || "Could not load API keys.");
    } finally {
      setIsLoadingKeys(false);
    }
  }, [authorizedFetch]);

  const fetchCatalog = useCallback(async () => {
    try {
      const res = await apiFetch("/api/models");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.models)) {
        const callable = data.models.filter(
          (m: PublicAdiAstraModel) =>
            m.availability === "available" && (m.isAvailableInApi || m.isMediaApiAvailable)
        );
        if (callable.length > 0) setCatalogModels(callable);
      }
    } catch {}
  }, []);

  const fetchUsage = useCallback(async () => {
    setIsLoadingUsage(true);
    try {
      const now = Date.now();
      let startDate = now - 30 * 24 * 60 * 60 * 1000;
      let endDate = now;
      if (usageRangePreset === "7d") startDate = now - 7 * 24 * 60 * 60 * 1000;
      else if (usageRangePreset === "90d") startDate = now - 90 * 24 * 60 * 60 * 1000;
      else if (usageRangePreset === "custom") {
        if (usageCustomStart) startDate = new Date(usageCustomStart).getTime();
        if (usageCustomEnd) endDate = new Date(usageCustomEnd).getTime() + 86_399_999;
      }

      const params = new URLSearchParams({
        granularity: usageGranularity,
        startDate: String(startDate),
        endDate: String(endDate),
      });
      if (usageKeyFilter && usageKeyFilter !== "all") {
        params.set("keyId", usageKeyFilter);
      }

      const res = await authorizedFetch(`/api/v1/usage?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setUsageData(data);
      }
    } catch {} finally {
      setIsLoadingUsage(false);
    }
  }, [authorizedFetch, usageGranularity, usageKeyFilter, usageRangePreset, usageCustomStart, usageCustomEnd]);

  useEffect(() => {
    fetchKeys();
    fetchCatalog();
  }, [fetchKeys, fetchCatalog]);

  useEffect(() => {
    if (activeTab === "usage") {
      fetchUsage();
    }
  }, [activeTab, fetchUsage]);

  const copyText = async (text: string, id: string, message?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
      if (message) showToast(message, "success");
    } catch {
      showToast("Clipboard permission blocked.", "error");
    }
  };

  const openCreateModal = () => {
    setEditingKey(null);
    setFormName("");
    setFormProjectId("");
    setFormAllowAllModels(true);
    setFormSelectedModels(catalogModels.map((m) => m.publicId));
    setFormShowRestrictions(false);
    setFormRpm("60");
    setFormRpd("5000");
    setFormMonthlyCap("");
    setFormExpirationPreset("never");
    setFormCustomDate("");
    setFormError("");
    setIsCreateModalOpen(true);
  };

  const openEditModal = (item: AdiApiKeyItem) => {
    setEditingKey(item);
    setFormName(item.name);
    setFormProjectId(item.projectId || "");
    setFormAllowAllModels(item.permissions.allowAllModels);
    setFormSelectedModels(
      item.permissions.allowAllModels
        ? catalogModels.map((m) => m.publicId)
        : item.permissions.allowedModels
    );
    setFormShowRestrictions(true);
    setFormRpm(String(item.rateLimit.requestsPerMinute || 60));
    setFormRpd(String(item.rateLimit.requestsPerDay || 5000));
    setFormMonthlyCap(
      item.rateLimit.monthlyRequestLimit !== null ? String(item.rateLimit.monthlyRequestLimit) : ""
    );
    if (!item.expiresAt) {
      setFormExpirationPreset("never");
      setFormCustomDate("");
    } else {
      setFormExpirationPreset("custom");
      setFormCustomDate(new Date(item.expiresAt).toISOString().slice(0, 10));
    }
    setFormError("");
    setIsCreateModalOpen(true);
  };

  const handleSubmitKeyModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formName.trim();
    if (!cleanName) {
      setFormError("API Key Name is required.");
      return;
    }
    if (!formAllowAllModels && formSelectedModels.length === 0) {
      setFormError("Select at least one Adi Astra model or choose All Astra Models.");
      return;
    }

    let expiresAt: number | null = null;
    if (formExpirationPreset === "custom") {
      if (!formCustomDate) {
        setFormError("Please select a custom expiration date.");
        return;
      }
      const ts = new Date(`${formCustomDate}T23:59:59`).getTime();
      if (!Number.isFinite(ts) || ts <= Date.now()) {
        setFormError("Custom expiration date must be in the future.");
        return;
      }
      expiresAt = ts;
    } else if (formExpirationPreset === "30d") {
      expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
    } else if (formExpirationPreset === "90d") {
      expiresAt = Date.now() + 90 * 24 * 60 * 60 * 1000;
    }

    const selectedProject = projects.find((p) => p.id === formProjectId);
    const payload = {
      name: cleanName,
      projectId: formProjectId || null,
      projectName: selectedProject?.name || null,
      allowAllModels: formAllowAllModels,
      allowedModels: formAllowAllModels ? [] : formSelectedModels,
      requestsPerMinute: Number(formRpm) || 60,
      requestsPerDay: Number(formRpd) || 5000,
      monthlyRequestLimit: formMonthlyCap.trim() ? Number(formMonthlyCap) : null,
      expirationPreset: formExpirationPreset,
      expiresAt,
    };

    setIsSubmittingForm(true);
    setFormError("");
    try {
      if (editingKey) {
        const res = await authorizedFetch(`/api/v1/keys/${editingKey.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to update API key.");
        setIsCreateModalOpen(false);
        showToast(`Updated "${cleanName}".`, "success");
        fetchKeys();
      } else {
        const res = await authorizedFetch("/api/v1/keys", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to create API key.");
        setIsCreateModalOpen(false);
        setOneTimeKeyVisible(true);
        setOneTimeReveal({ rawKey: data.key, keyRecord: data.keyRecord });
        fetchKeys();
      }
    } catch (err: any) {
      setFormError(err?.message || "Operation failed.");
    } finally {
      setIsSubmittingForm(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const clean = renameValue.trim();
    if (!clean) return;
    setIsActionRunning(true);
    try {
      const res = await authorizedFetch(`/api/v1/keys/${renameTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Rename failed.");
      setRenameTarget(null);
      showToast(`Renamed key to "${clean}".`, "success");
      fetchKeys();
    } catch (err: any) {
      showToast(err?.message || "Failed to rename key.", "error");
    } finally {
      setIsActionRunning(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    const { type, keyItem } = confirmAction;
    setIsActionRunning(true);
    try {
      if (type === "regenerate") {
        const res = await authorizedFetch(`/api/v1/keys/${keyItem.id}/regenerate`, {
          method: "POST",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to regenerate key.");
        setConfirmAction(null);
        setOneTimeKeyVisible(true);
        setOneTimeReveal({
          rawKey: data.key,
          keyRecord: data.keyRecord,
          isRegenerated: true,
        });
        fetchKeys();
      } else if (type === "revoke") {
        const res = await authorizedFetch(`/api/v1/keys/${keyItem.id}/revoke`, {
          method: "POST",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to revoke key.");
        setConfirmAction(null);
        showToast(`Revoked "${keyItem.name}".`, "info");
        fetchKeys();
      } else if (type === "delete") {
        const res = await authorizedFetch(`/api/v1/keys/${keyItem.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to delete key.");
        setConfirmAction(null);
        showToast(`Permanently deleted "${keyItem.name}".`, "info");
        fetchKeys();
      }
    } catch (err: any) {
      showToast(err?.message || "Action failed.", "error");
    } finally {
      setIsActionRunning(false);
    }
  };

  const filteredKeys = useMemo(() => {
    return keys.filter((k) => {
      if (statusFilter !== "all" && k.status !== statusFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        k.name.toLowerCase().includes(q) ||
        (k.projectName && k.projectName.toLowerCase().includes(q)) ||
        k.keyPrefix.toLowerCase().includes(q)
      );
    });
  }, [keys, searchQuery, statusFilter]);

  // Theme tokens (Google AI Studio precision + Adi Studios dark-blue/blue/pink/light-yellow accents)
  const bgSurface = isDarkMode ? "bg-[#070b16]" : "bg-[#f8fafc]";
  const cardBg = isDarkMode
    ? "bg-[#0d1324] border-slate-800/90"
    : "bg-white border-slate-200/90 shadow-xs";
  const subCardBg = isDarkMode
    ? "bg-[#111930] border-slate-800"
    : "bg-slate-50 border-slate-200";
  const headingText = isDarkMode ? "text-slate-50" : "text-slate-900";
  const bodyText = isDarkMode ? "text-slate-300" : "text-slate-700";
  const mutedText = isDarkMode ? "text-slate-400" : "text-slate-500";
  const inputCls = isDarkMode
    ? "bg-[#090e1c] border-slate-700/80 text-slate-100 placeholder-slate-500 focus:border-blue-500"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-blue-600";

  const chatCatalogModels = useMemo(
    () => catalogModels.filter((m) => m.category === "chat"),
    [catalogModels]
  );
  const mediaCatalogModels = useMemo(
    () => catalogModels.filter((m) => m.category !== "chat"),
    [catalogModels]
  );

  const chartSeries = usageData?.timeSeries || [];
  const maxChartReq = useMemo(
    () => Math.max(1, ...chartSeries.map((b) => b.requests)),
    [chartSeries]
  );

  const formatShortDate = (ts: number | null) => {
    if (!ts) return "Never";
    return new Date(ts).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const docSnippets = useMemo(() => {
    const authHeader = "astra_live_YOUR_API_KEY";
    return {
      chat: {
        curl: `curl -X POST "${apiOrigin}/api/v1/chat/completions" \\
  -H "Authorization: Bearer ${authHeader}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "adi-astra-2.8-flux",
    "reasoning_effort": "medium",
    "messages": [
      {"role": "system", "content": "You are a concise engineering assistant."},
      {"role": "user", "content": "Explain how consistent hashing works."}
    ]
  }'`,
        javascript: `const response = await fetch("${apiOrigin}/api/v1/chat/completions", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${authHeader}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    model: "adi-astra-2.8-flux",
    reasoning_effort: "medium",
    messages: [
      { role: "user", content: "Explain how consistent hashing works." }
    ]
  })
});

const data = await response.json();
console.log(data.choices[0].message.content);`,
        python: `import requests

res = requests.post(
    "${apiOrigin}/api/v1/chat/completions",
    headers={
        "Authorization": "Bearer ${authHeader}",
        "Content-Type": "application/json",
    },
    json={
        "model": "adi-astra-2.8-flux",
        "reasoning_effort": "medium",
        "messages": [
            {"role": "user", "content": "Explain how consistent hashing works."}
        ],
    },
)
print(res.json()["choices"][0]["message"]["content"])`,
      },
      images: {
        curl: `curl -X POST "${apiOrigin}/api/v1/images/generations" \\
  -H "Authorization: Bearer ${authHeader}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "adi-astra-1.0-imagen",
    "prompt": "Minimalist glass studio desk at dawn with warm amber highlights",
    "aspect_ratio": "16:9"
  }'`,
        javascript: `const res = await fetch("${apiOrigin}/api/v1/images/generations", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${authHeader}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    model: "adi-astra-1.0-imagen",
    prompt: "Minimalist glass studio desk at dawn with warm amber highlights",
    aspect_ratio: "16:9"
  })
});
const { data } = await res.json();
console.log(data[0].data_url);`,
        python: `import requests

res = requests.post(
    "${apiOrigin}/api/v1/images/generations",
    headers={"Authorization": "Bearer ${authHeader}"},
    json={
        "model": "adi-astra-1.0-imagen",
        "prompt": "Minimalist glass studio desk at dawn with warm amber highlights",
        "aspect_ratio": "16:9",
    },
)
print(res.json()["data"][0]["mime_type"])`,
      },
      audio: {
        curl: `# Text-to-Speech (Adi Astra 3.1 TTS)
curl -X POST "${apiOrigin}/api/v1/audio/generations" \\
  -H "Authorization: Bearer ${authHeader}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "adi-astra-3.1-tts",
    "voice": "Nova",
    "language": "English",
    "input": "Welcome to Adi Astra API."
  }'

# Speech-to-Text (Adi Astra 3.1 STT/Transcribe)
curl -X POST "${apiOrigin}/api/v1/audio/transcriptions" \\
  -H "Authorization: Bearer ${authHeader}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "adi-astra-3.1-stt",
    "mime_type": "audio/wav",
    "audio_base64": "<BASE64_AUDIO_DATA>"
  }'`,
        javascript: `// Text-to-Speech (Adi Astra 3.1 TTS)
const ttsRes = await fetch("${apiOrigin}/api/v1/audio/generations", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${authHeader}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    model: "adi-astra-3.1-tts",
    voice: "Nova",
    language: "English",
    input: "Welcome to Adi Astra API."
  })
});
const audio = await ttsRes.json();

// Speech-to-Text (Adi Astra 3.1 STT/Transcribe)
const sttRes = await fetch("${apiOrigin}/api/v1/audio/transcriptions", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${authHeader}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    model: "adi-astra-3.1-stt",
    mime_type: "audio/wav",
    audio_base64: "<BASE64_AUDIO_DATA>"
  })
});
console.log((await sttRes.json()).text);`,
        python: `import requests

# Text-to-Speech (Adi Astra 3.1 TTS)
tts = requests.post(
    "${apiOrigin}/api/v1/audio/generations",
    headers={"Authorization": "Bearer ${authHeader}"},
    json={
        "model": "adi-astra-3.1-tts",
        "voice": "Nova",
        "language": "English",
        "input": "Welcome to Adi Astra API.",
    },
).json()

# Speech-to-Text (Adi Astra 3.1 STT/Transcribe)
stt = requests.post(
    "${apiOrigin}/api/v1/audio/transcriptions",
    headers={"Authorization": "Bearer ${authHeader}"},
    json={
        "model": "adi-astra-3.1-stt",
        "mime_type": "audio/wav",
        "audio_base64": "<BASE64_AUDIO_DATA>",
    },
).json()
print(stt["text"])`,
      },
      usage: {
        curl: `curl "${apiOrigin}/api/v1/usage?granularity=daily" \\
  -H "Authorization: Bearer ${authHeader}"`,
        javascript: `const res = await fetch("${apiOrigin}/api/v1/usage?granularity=daily", {
  headers: { "Authorization": "Bearer ${authHeader}" }
});
const usage = await res.json();
console.log(usage.summary);`,
        python: `import requests

res = requests.get(
    "${apiOrigin}/api/v1/usage",
    params={"granularity": "daily"},
    headers={"Authorization": "Bearer ${authHeader}"},
)
print(res.json()["summary"])`,
      },
      tools: {
        curl: `# List authorized AUTE & custom developer tools
curl "${apiOrigin}/api/v1/tools" \\
  -H "Authorization: Bearer ${authHeader}"

# Invoke a tool via Universal Tool Engine
curl -X POST "${apiOrigin}/api/v1/tools/create_spreadsheet_csv/invoke" \\
  -H "Authorization: Bearer ${authHeader}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "args": {
      "title": "Q1 Summary",
      "headers": ["Region", "Revenue"],
      "rows": [["North", 42000], ["South", 38500]]
    }
  }'`,
        javascript: `const listRes = await fetch("${apiOrigin}/api/v1/tools", {
  headers: { "Authorization": "Bearer ${authHeader}" }
});
const { tools } = await listRes.json();

const invokeRes = await fetch("${apiOrigin}/api/v1/tools/create_spreadsheet_csv/invoke", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${authHeader}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    args: {
      title: "Q1 Summary",
      headers: ["Region", "Revenue"],
      rows: [["North", 42000], ["South", 38500]]
    }
  })
});
console.log(await invokeRes.json());`,
        python: `import requests

tools = requests.get(
    "${apiOrigin}/api/v1/tools",
    headers={"Authorization": "Bearer ${authHeader}"},
).json()["tools"]

res = requests.post(
    "${apiOrigin}/api/v1/tools/create_spreadsheet_csv/invoke",
    headers={"Authorization": "Bearer ${authHeader}"},
    json={
        "args": {
            "title": "Q1 Summary",
            "headers": ["Region", "Revenue"],
            "rows": [["North", 42000], ["South", 38500]],
        }
    },
)
print(res.json())`,
      },
    };
  }, [apiOrigin]);

  return (
    <div className={`w-full min-h-full ${bgSurface} ${bodyText}`}>
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-[80] max-w-sm">
          <div
            className={`px-4 py-3 rounded-xl border shadow-xl text-xs font-medium flex items-center gap-2.5 ${
              toast.tone === "error"
                ? isDarkMode
                  ? "bg-red-950/95 border-red-800 text-red-200"
                  : "bg-red-50 border-red-200 text-red-800"
                : toast.tone === "success"
                ? isDarkMode
                  ? "bg-emerald-950/95 border-emerald-800 text-emerald-200"
                  : "bg-emerald-50 border-emerald-200 text-emerald-800"
                : isDarkMode
                ? "bg-slate-900/95 border-slate-700 text-slate-100"
                : "bg-white border-slate-200 text-slate-800"
            }`}
          >
            {toast.tone === "error" ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
            ) : toast.tone === "success" ? (
              <Check className="w-4 h-4 shrink-0 text-emerald-500" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0 text-blue-500" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Hero Header */}
        <div
          className={`rounded-2xl border p-5 sm:p-6 relative overflow-hidden ${cardBg}`}
        >
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#1e3a8a] via-[#3b82f6] via-[#ec4899] to-[#fef08a]"
          />
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#ec4899] p-[1.5px] shrink-0">
                  <div
                    className={`w-full h-full rounded-[10px] flex items-center justify-center ${
                      isDarkMode ? "bg-[#090d1a]" : "bg-white"
                    }`}
                  >
                    <KeyRound className="w-4 h-4 text-blue-500" />
                  </div>
                </div>
                <h1 className={`text-xl sm:text-2xl font-bold tracking-tight ${headingText}`}>
                  Adi API Keys
                </h1>
              </div>
              <p className={`text-sm max-w-2xl ${mutedText}`}>
                Create, manage, and securely access your Adi Astra AI models through a single API key.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setActiveTab("docs")}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                  isDarkMode
                    ? "border-slate-700 hover:bg-slate-800 text-slate-200"
                    : "border-slate-300 hover:bg-slate-100 text-slate-700"
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 text-pink-500" />
                <span>API Documentation</span>
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#1d4ed8] via-[#2563eb] to-[#db2777] hover:opacity-95 text-white text-xs font-bold shadow-md shadow-blue-600/20 flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>+ Create API Key</span>
              </button>
            </div>
          </div>

          {/* Sub-navigation Tabs */}
          <div
            className={`mt-5 pt-4 border-t flex flex-wrap items-center gap-1.5 ${
              isDarkMode ? "border-slate-800" : "border-slate-200"
            }`}
          >
            <button
              type="button"
              onClick={() => setActiveTab("keys")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === "keys"
                  ? isDarkMode
                    ? "bg-blue-500/15 text-blue-300 border border-blue-500/30"
                    : "bg-blue-50 text-blue-700 border border-blue-200"
                  : `${mutedText} hover:bg-slate-500/10`
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>API Keys</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("usage")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === "usage"
                  ? isDarkMode
                    ? "bg-blue-500/15 text-blue-300 border border-blue-500/30"
                    : "bg-blue-50 text-blue-700 border border-blue-200"
                  : `${mutedText} hover:bg-slate-500/10`
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Usage &amp; Analytics</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("docs")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === "docs"
                  ? isDarkMode
                    ? "bg-blue-500/15 text-blue-300 border border-blue-500/30"
                    : "bg-blue-50 text-blue-700 border border-blue-200"
                  : `${mutedText} hover:bg-slate-500/10`
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>API Documentation</span>
            </button>
          </div>
        </div>

        {/* ================================================================= */}
        {/* TAB 1: API KEYS OVERVIEW & MANAGEMENT TABLE                       */}
        {/* ================================================================= */}
        {activeTab === "keys" && (
          <div className="space-y-6">
            {/* Overview KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-xs font-medium ${mutedText}`}>Total API Keys</div>
                <div className={`text-2xl font-bold mt-1.5 tabular-nums ${headingText}`}>
                  {overview.totalKeys}
                </div>
                <div className={`text-[11px] mt-1 ${mutedText}`}>Provisioned in workspace</div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-xs font-medium ${mutedText}`}>Active Keys</div>
                <div className="text-2xl font-bold mt-1.5 tabular-nums text-emerald-500">
                  {overview.activeKeys}
                </div>
                <div className={`text-[11px] mt-1 ${mutedText}`}>Ready for gateway requests</div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-xs font-medium ${mutedText}`}>Total API Requests</div>
                <div className="text-2xl font-bold mt-1.5 tabular-nums text-blue-500">
                  {overview.totalRequests.toLocaleString()}
                </div>
                <div className={`text-[11px] mt-1 ${mutedText}`}>All-time recorded calls</div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-xs font-medium ${mutedText}`}>API Usage This Month</div>
                <div className="text-2xl font-bold mt-1.5 tabular-nums text-pink-500">
                  {overview.requestsThisMonth.toLocaleString()}
                </div>
                <div className={`text-[11px] mt-1 ${mutedText}`}>Current billing cycle</div>
              </div>
            </div>

            {/* Keys Table Card */}
            <div className={`rounded-2xl border overflow-hidden ${cardBg}`}>
              {/* Toolbar */}
              <div
                className={`px-4 sm:px-5 py-3.5 border-b flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  isDarkMode ? "border-slate-800" : "border-slate-200"
                }`}
              >
                <div className="relative flex-1 max-w-sm">
                  <Search
                    className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${mutedText}`}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by key name or project..."
                    className={`w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border outline-none transition-colors ${inputCls}`}
                  />
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    className={`px-2.5 py-1.5 text-xs rounded-lg border outline-none ${inputCls}`}
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="revoked">Revoked</option>
                    <option value="expired">Expired</option>
                  </select>
                  <button
                    type="button"
                    onClick={fetchKeys}
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      isDarkMode
                        ? "border-slate-700 hover:bg-slate-800 text-slate-300"
                        : "border-slate-300 hover:bg-slate-100 text-slate-700"
                    }`}
                    title="Refresh API keys"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingKeys ? "animate-spin" : ""}`} />
                  </button>
                </div>
              </div>

              {keysError ? (
                <div className="p-8 text-center space-y-2">
                  <AlertTriangle className="w-7 h-7 text-amber-500 mx-auto" />
                  <div className={`text-sm font-semibold ${headingText}`}>{keysError}</div>
                  <button
                    type="button"
                    onClick={fetchKeys}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : isLoadingKeys ? (
                <div className="p-10 text-center space-y-2">
                  <RefreshCw className="w-6 h-6 animate-spin text-blue-500 mx-auto" />
                  <p className={`text-xs ${mutedText}`}>Loading your Adi API Keys...</p>
                </div>
              ) : filteredKeys.length === 0 ? (
                <div className="p-12 text-center space-y-3">
                  <div
                    className={`w-12 h-12 mx-auto rounded-2xl border flex items-center justify-center ${subCardBg}`}
                  >
                    <KeyRound className="w-5 h-5 text-blue-500" />
                  </div>
                  <div className={`text-sm font-semibold ${headingText}`}>
                    {keys.length === 0 ? "No API keys yet" : "No matching API keys"}
                  </div>
                  <p className={`text-xs max-w-md mx-auto ${mutedText}`}>
                    {keys.length === 0
                      ? "Generate your first astra_live_ API key to integrate Adi Astra text, image, voice, and transcription models into your apps."
                      : "Try clearing your search or status filter."}
                  </p>
                  {keys.length === 0 && (
                    <button
                      type="button"
                      onClick={openCreateModal}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Create API Key</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[820px]">
                    <thead>
                      <tr
                        className={`border-b text-[11px] font-semibold uppercase tracking-wider ${
                          isDarkMode
                            ? "border-slate-800 bg-slate-900/50 text-slate-400"
                            : "border-slate-200 bg-slate-50/80 text-slate-500"
                        }`}
                      >
                        <th className="py-3 px-4">API Key Name</th>
                        <th className="py-3 px-4">API Key</th>
                        <th className="py-3 px-4">Created Date</th>
                        <th className="py-3 px-4">Last Used</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-500/10 text-xs">
                      {filteredKeys.map((item) => {
                        const isRevealed = Boolean(revealedKeyIds[item.id]);
                        const displayKey = isRevealed ? item.keyPrefix : item.maskedKey;
                        const statusColor =
                          item.status === "active"
                            ? "text-emerald-500"
                            : item.status === "expired"
                            ? "text-amber-500"
                            : "text-rose-500";
                        const dotColor =
                          item.status === "active"
                            ? "bg-emerald-500"
                            : item.status === "expired"
                            ? "bg-amber-500"
                            : "bg-rose-500";

                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors ${
                              isDarkMode ? "hover:bg-slate-800/35" : "hover:bg-slate-50/90"
                            }`}
                          >
                            {/* Name + Scope */}
                            <td className="py-3.5 px-4">
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-2">
                                  <span className={`font-semibold ${headingText}`}>
                                    {item.name}
                                  </span>
                                  {item.projectName && (
                                    <span className={`text-[11px] ${mutedText}`}>
                                      · {item.projectName}
                                    </span>
                                  )}
                                </div>
                                <div className={`text-[11px] tabular-nums ${mutedText}`}>
                                  {item.permissions.allowAllModels
                                    ? "All Astra Models"
                                    : `${item.permissions.allowedModels.length} model${
                                        item.permissions.allowedModels.length === 1 ? "" : "s"
                                      }`}
                                  {" · "}
                                  {item.rateLimit.requestsPerMinute} RPM
                                  {item.expiresAt
                                    ? ` · Exp ${formatShortDate(item.expiresAt)}`
                                    : ""}
                                </div>
                              </div>
                            </td>

                            {/* Masked Key */}
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-1.5">
                                <code
                                  className={`font-mono text-[11px] px-2 py-1 rounded-md border ${
                                    isDarkMode
                                      ? "bg-slate-950 border-slate-800 text-slate-200"
                                      : "bg-slate-100 border-slate-200 text-slate-800"
                                  }`}
                                >
                                  {displayKey}
                                </code>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedKeyIds((prev) => ({
                                      ...prev,
                                      [item.id]: !prev[item.id],
                                    }))
                                  }
                                  className={`p-1 rounded-md transition-colors cursor-pointer ${mutedText} hover:text-blue-500`}
                                  title={
                                    isRevealed
                                      ? "Hide masked prefix"
                                      : "Reveal safe key identifier (full secret is only shown once at creation)"
                                  }
                                >
                                  {isRevealed ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyText(
                                      item.keyPrefix,
                                      `copy-${item.id}`,
                                      "Copied key identifier. Full secret keys are only shown once at generation — regenerate if needed."
                                    )
                                  }
                                  className={`p-1 rounded-md transition-colors cursor-pointer ${mutedText} hover:text-blue-500`}
                                  title="Copy API Key identifier"
                                >
                                  {copiedId === `copy-${item.id}` ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>

                            {/* Created Date */}
                            <td className={`py-3.5 px-4 tabular-nums ${mutedText}`}>
                              {formatShortDate(item.createdAt)}
                            </td>

                            {/* Last Used */}
                            <td className={`py-3.5 px-4 tabular-nums ${mutedText}`}>
                              {item.lastUsedAt ? formatShortDate(item.lastUsedAt) : "Never"}
                            </td>

                            {/* Status */}
                            <td className="py-3.5 px-4">
                              <span
                                className={`inline-flex items-center gap-1.5 font-semibold capitalize ${statusColor}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                                {item.status}
                              </span>
                            </td>

                            {/* Actions */}
                            <td className="py-3.5 px-4">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUsageKeyFilter(item.id);
                                    setActiveTab("usage");
                                  }}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer flex items-center gap-1 ${
                                    isDarkMode
                                      ? "hover:bg-slate-800 text-slate-300"
                                      : "hover:bg-slate-100 text-slate-700"
                                  }`}
                                  title="View Usage"
                                >
                                  <BarChart3 className="w-3.5 h-3.5 text-blue-500" />
                                  <span className="hidden xl:inline">Usage</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(item)}
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${mutedText} hover:text-blue-500 hover:bg-blue-500/10`}
                                  title="Configure Permissions & Limits"
                                >
                                  <Sliders className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenameTarget(item);
                                    setRenameValue(item.name);
                                  }}
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${mutedText} hover:text-blue-500 hover:bg-blue-500/10`}
                                  title="Rename"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({ type: "regenerate", keyItem: item })
                                  }
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${mutedText} hover:text-amber-500 hover:bg-amber-500/10`}
                                  title="Regenerate API Key"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                </button>
                                {item.status === "active" && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmAction({ type: "revoke", keyItem: item })
                                    }
                                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${mutedText} hover:text-orange-500 hover:bg-orange-500/10`}
                                    title="Revoke"
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({ type: "delete", keyItem: item })
                                  }
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${mutedText} hover:text-rose-500 hover:bg-rose-500/10`}
                                  title="Delete permanently"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: REAL USAGE & ANALYTICS DASHBOARD                           */}
        {/* ================================================================= */}
        {activeTab === "usage" && (
          <div className="space-y-6">
            {/* Filters Bar */}
            <div className={`rounded-2xl border p-4 flex flex-wrap items-center gap-3 ${cardBg}`}>
              <div className="flex items-center gap-2">
                <span className={`text-xs font-semibold ${mutedText}`}>Key:</span>
                <select
                  value={usageKeyFilter}
                  onChange={(e) => setUsageKeyFilter(e.target.value)}
                  className={`px-3 py-1.5 text-xs rounded-lg border outline-none ${inputCls}`}
                >
                  <option value="all">All API Keys</option>
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name} ({k.status})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className={`text-xs font-semibold ${mutedText}`}>Range:</span>
                <select
                  value={usageRangePreset}
                  onChange={(e) => setUsageRangePreset(e.target.value as any)}
                  className={`px-3 py-1.5 text-xs rounded-lg border outline-none ${inputCls}`}
                >
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="90d">Last 90 days</option>
                  <option value="custom">Custom range</option>
                </select>
              </div>

              {usageRangePreset === "custom" && (
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={usageCustomStart}
                    onChange={(e) => setUsageCustomStart(e.target.value)}
                    className={`px-2.5 py-1.5 text-xs rounded-lg border outline-none ${inputCls}`}
                  />
                  <span className={`text-xs ${mutedText}`}>to</span>
                  <input
                    type="date"
                    value={usageCustomEnd}
                    onChange={(e) => setUsageCustomEnd(e.target.value)}
                    className={`px-2.5 py-1.5 text-xs rounded-lg border outline-none ${inputCls}`}
                  />
                </div>
              )}

              <div className="flex items-center gap-1 ml-auto">
                {(["daily", "weekly", "monthly"] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setUsageGranularity(g)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize cursor-pointer transition-colors ${
                      usageGranularity === g
                        ? "bg-blue-600 text-white"
                        : isDarkMode
                        ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {g}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={fetchUsage}
                  className={`p-1.5 rounded-lg border ml-1 cursor-pointer ${
                    isDarkMode
                      ? "border-slate-700 hover:bg-slate-800 text-slate-300"
                      : "border-slate-300 hover:bg-slate-100 text-slate-700"
                  }`}
                  title="Refresh usage"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingUsage ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            {/* Usage KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-[11px] font-medium ${mutedText}`}>Total Requests</div>
                <div className={`text-xl font-bold mt-1 tabular-nums ${headingText}`}>
                  {(usageData?.summary.totalRequests || 0).toLocaleString()}
                </div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-[11px] font-medium ${mutedText}`}>Successful</div>
                <div className="text-xl font-bold mt-1 tabular-nums text-emerald-500">
                  {(usageData?.summary.successfulRequests || 0).toLocaleString()}
                </div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-[11px] font-medium ${mutedText}`}>Failed</div>
                <div className="text-xl font-bold mt-1 tabular-nums text-rose-500">
                  {(usageData?.summary.failedRequests || 0).toLocaleString()}
                </div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-[11px] font-medium ${mutedText}`}>Token Consumption</div>
                <div className="text-xl font-bold mt-1 tabular-nums text-blue-500">
                  {(usageData?.summary.totalTokens || 0).toLocaleString()}
                </div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-[11px] font-medium ${mutedText}`}>Image Generations</div>
                <div className="text-xl font-bold mt-1 tabular-nums text-pink-500">
                  {(usageData?.summary.imageGenerations || 0).toLocaleString()}
                </div>
              </div>
              <div className={`rounded-2xl border p-4 ${cardBg}`}>
                <div className={`text-[11px] font-medium ${mutedText}`}>
                  Audio · Avg Latency
                </div>
                <div className={`text-xl font-bold mt-1 tabular-nums ${headingText}`}>
                  {usageData?.summary.audioRequests || 0}
                  <span className={`text-xs font-normal ml-1.5 ${mutedText}`}>
                    ({usageData?.summary.avgLatencyMs || 0} ms)
                  </span>
                </div>
              </div>
            </div>

            {/* Chart Card */}
            <div className={`rounded-2xl border p-5 ${cardBg}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className={`text-sm font-bold ${headingText}`}>Usage Over Time</h3>
                  <p className={`text-xs ${mutedText}`}>
                    Real server-recorded API gateway requests ({usageGranularity})
                  </p>
                </div>
                {hoveredBucket && (
                  <div className={`text-xs px-3 py-1.5 rounded-lg border tabular-nums ${subCardBg}`}>
                    <span className="font-semibold">{hoveredBucket.bucketLabel}:</span>{" "}
                    {hoveredBucket.requests} req · {hoveredBucket.tokens.toLocaleString()} tokens ·{" "}
                    {hoveredBucket.failedRequests} failed
                  </div>
                )}
              </div>

              {(usageData?.summary.totalRequests || 0) === 0 ? (
                <div className="py-12 text-center space-y-2.5">
                  <Activity className={`w-7 h-7 mx-auto ${mutedText}`} />
                  <div className={`text-sm font-semibold ${headingText}`}>
                    No API usage recorded yet
                  </div>
                  <p className={`text-xs max-w-md mx-auto ${mutedText}`}>
                    Make a request to <code className="font-mono">/api/v1/chat/completions</code>,{" "}
                    <code className="font-mono">/api/v1/images/generations</code>, or{" "}
                    <code className="font-mono">/api/v1/audio/generations</code> using an{" "}
                    <code className="font-mono">astra_live_</code> key to see live usage metrics here.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab("docs")}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Open API Documentation
                  </button>
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <div className="min-w-[520px] h-48 flex items-end gap-1.5 pt-4 pb-1 px-1">
                    {chartSeries.slice(-31).map((bucket) => {
                      const heightPct = Math.max(
                        bucket.requests > 0 ? 8 : 2,
                        Math.round((bucket.requests / maxChartReq) * 100)
                      );
                      return (
                        <div
                          key={bucket.bucketKey}
                          onMouseEnter={() => setHoveredBucket(bucket)}
                          onMouseLeave={() => setHoveredBucket(null)}
                          className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group cursor-pointer"
                        >
                          <div className="w-full flex items-end justify-center h-36">
                            <div
                              style={{ height: `${heightPct}%` }}
                              className={`w-full max-w-[26px] rounded-t-md transition-all ${
                                bucket.requests === 0
                                  ? isDarkMode
                                    ? "bg-slate-800/60"
                                    : "bg-slate-200"
                                  : bucket.failedRequests > bucket.successfulRequests
                                  ? "bg-rose-500/80 group-hover:bg-rose-400"
                                  : "bg-gradient-to-t from-blue-600 via-blue-500 to-pink-500 group-hover:opacity-90"
                              }`}
                            />
                          </div>
                          <span className={`text-[10px] truncate max-w-full ${mutedText}`}>
                            {bucket.bucketLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Model Breakdown & Recent Activity */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Most-Used Astra Models */}
              <div className={`rounded-2xl border p-5 ${cardBg}`}>
                <h3 className={`text-sm font-bold mb-3 ${headingText}`}>
                  Most-Used Astra Models
                </h3>
                {!usageData?.modelBreakdown.length ? (
                  <p className={`text-xs py-6 text-center ${mutedText}`}>
                    No model calls logged in this period.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {usageData.modelBreakdown.map((m) => (
                      <div
                        key={m.modelId}
                        className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${subCardBg}`}
                      >
                        <div className="min-w-0">
                          <div className={`text-xs font-bold truncate ${headingText}`}>
                            {m.displayName}
                          </div>
                          <div className={`text-[11px] font-mono ${mutedText}`}>{m.modelId}</div>
                        </div>
                        <div className="text-right text-xs tabular-nums shrink-0">
                          <div className={`font-bold ${headingText}`}>
                            {m.requests.toLocaleString()} req
                          </div>
                          <div className={`text-[11px] ${mutedText}`}>
                            {m.totalTokens.toLocaleString()} tok · {m.avgLatencyMs} ms ·{" "}
                            {m.successRate}% ok
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Request Log */}
              <div className={`rounded-2xl border p-5 ${cardBg}`}>
                <h3 className={`text-sm font-bold mb-3 ${headingText}`}>
                  Recent API Requests
                </h3>
                {!usageData?.recentLogs.length ? (
                  <p className={`text-xs py-6 text-center ${mutedText}`}>
                    No recent gateway requests recorded.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {usageData.recentLogs.slice(0, 15).map((log) => (
                      <div
                        key={log.id}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${subCardBg}`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono text-[11px] font-bold ${
                                log.success ? "text-emerald-500" : "text-rose-500"
                              }`}
                            >
                              {log.statusCode}
                            </span>
                            <span className={`font-medium truncate ${headingText}`}>
                              {log.endpoint}
                            </span>
                          </div>
                          <div className={`text-[11px] truncate ${mutedText}`}>
                            {log.apiKeyName} · {log.modelId}
                          </div>
                        </div>
                        <div className={`text-right text-[11px] tabular-nums shrink-0 ${mutedText}`}>
                          <div>{log.latencyMs} ms</div>
                          <div>{new Date(log.createdAt).toLocaleTimeString()}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 3: INTEGRATED API DOCUMENTATION                               */}
        {/* ================================================================= */}
        {activeTab === "docs" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Sticky Sidebar Nav */}
            <div className={`lg:col-span-3 rounded-2xl border p-3 space-y-1 ${cardBg}`}>
              {[
                { id: "auth", label: "Authentication", icon: Lock },
                { id: "quickstart", label: "Getting Started", icon: Zap },
                { id: "models", label: "Available Models", icon: Sparkles },
                { id: "text", label: "Text Generation", icon: Terminal },
                { id: "images", label: "Image Generation", icon: ImageIcon },
                { id: "audio", label: "Voice & Audio", icon: FileAudio },
                { id: "tools", label: "Tools & Agents API", icon: Code2 },
                { id: "usage", label: "Usage Monitoring", icon: BarChart3 },
                { id: "errors", label: "Error Codes & Limits", icon: ShieldAlert },
              ].map((sec) => {
                const Icon = sec.icon;
                const active = activeDocSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setActiveDocSection(sec.id)}
                    className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? isDarkMode
                          ? "bg-blue-500/15 text-blue-300"
                          : "bg-blue-50 text-blue-700"
                        : `${mutedText} hover:bg-slate-500/10`
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{sec.label}</span>
                  </button>
                );
              })}

              <div className={`pt-3 mt-3 border-t ${isDarkMode ? "border-slate-800" : "border-slate-200"}`}>
                <div className={`text-[11px] font-semibold px-2 mb-1.5 ${mutedText}`}>
                  SDK / Snippet Language
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(["curl", "javascript", "python"] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setDocLang(lang)}
                      className={`py-1.5 rounded-lg text-[11px] font-semibold capitalize cursor-pointer ${
                        docLang === lang
                          ? "bg-blue-600 text-white"
                          : isDarkMode
                          ? "bg-slate-800 text-slate-300"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {lang === "curl" ? "cURL" : lang}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Docs Content Pane */}
            <div className="lg:col-span-9 space-y-5">
              {/* Authentication & Getting Started */}
              {(activeDocSection === "auth" || activeDocSection === "quickstart") && (
                <div className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${cardBg}`}>
                  <h2 className={`text-lg font-bold ${headingText}`}>
                    {activeDocSection === "auth"
                      ? "Authentication"
                      : "Getting Started with Adi Astra API"}
                  </h2>
                  <p className={`text-sm leading-relaxed ${bodyText}`}>
                    All Adi Astra API gateway endpoints authenticate requests using a Bearer API key
                    prefixed with <code className="font-mono text-blue-500">astra_live_</code>.
                    Keys are validated on the server via SHA-256 hash lookup, model-level ACLs,
                    expiration checks, and per-key rate limits.
                  </p>

                  <div className={`p-4 rounded-xl border space-y-2 ${subCardBg}`}>
                    <div className={`text-xs font-bold ${headingText}`}>Required Request Header</div>
                    <pre className="text-xs font-mono text-blue-400 overflow-x-auto">
                      Authorization: Bearer astra_live_YOUR_API_KEY
                    </pre>
                  </div>

                  <div className="space-y-2">
                    <div className={`text-xs font-bold ${headingText}`}>Core Base Endpoints</div>
                    <ul className={`text-xs space-y-1.5 font-mono ${bodyText}`}>
                      <li>GET  {apiOrigin}/api/v1/models</li>
                      <li>POST {apiOrigin}/api/v1/chat/completions</li>
                      <li>POST {apiOrigin}/api/v1/images/generations</li>
                      <li>POST {apiOrigin}/api/v1/audio/generations</li>
                      <li>POST {apiOrigin}/api/v1/audio/transcriptions</li>
                      <li>GET  {apiOrigin}/api/v1/tools</li>
                      <li>POST {apiOrigin}/api/v1/tools/:toolName/invoke</li>
                      <li>GET  {apiOrigin}/api/v1/usage</li>
                    </ul>
                  </div>
                </div>
              )}

              {/* Available Models */}
              {activeDocSection === "models" && (
                <div className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${cardBg}`}>
                  <h2 className={`text-lg font-bold ${headingText}`}>
                    Registered Adi Astra Models
                  </h2>
                  <p className={`text-xs ${mutedText}`}>
                    Live callable models retrieved directly from the Adi Astra registry. Upcoming
                    models marked Coming Soon are excluded from API routing until release.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {catalogModels.map((m) => (
                      <div key={m.publicId} className={`p-3.5 rounded-xl border ${subCardBg}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-bold ${headingText}`}>
                            {m.displayName}
                          </span>
                          <span className="text-[11px] font-semibold text-emerald-500">
                            Available
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <code className="text-[11px] font-mono text-blue-500">{m.publicId}</code>
                          <button
                            type="button"
                            onClick={() => copyText(m.publicId, `doc-model-${m.publicId}`)}
                            className={`text-[11px] font-semibold cursor-pointer ${mutedText} hover:text-blue-500`}
                          >
                            {copiedId === `doc-model-${m.publicId}` ? "Copied" : "Copy ID"}
                          </button>
                        </div>
                        <p className={`text-[11px] mt-1.5 ${mutedText}`}>
                          Endpoints: {m.apiEndpoints.join(", ")}
                        </p>
                      </div>
                    ))}
                    {upcomingModels.map((u) => (
                      <div
                        key={u.publicId}
                        className={`p-3.5 rounded-xl border opacity-75 ${subCardBg}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-bold ${headingText}`}>
                            {u.displayName}
                          </span>
                          <span className="text-[11px] font-semibold text-pink-500">
                            Coming Soon
                          </span>
                        </div>
                        <code className={`text-[11px] font-mono ${mutedText}`}>{u.publicId}</code>
                        <p className={`text-[11px] mt-1.5 ${mutedText}`}>{u.shortDescription}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Text / Images / Audio / Tools / Usage Code Sections */}
              {(activeDocSection === "text" ||
                activeDocSection === "images" ||
                activeDocSection === "audio" ||
                activeDocSection === "tools" ||
                activeDocSection === "usage") && (
                <div className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${cardBg}`}>
                  <div className="flex items-center justify-between gap-3">
                    <h2 className={`text-lg font-bold ${headingText}`}>
                      {activeDocSection === "text" && "Text Generation (Chat Completions)"}
                      {activeDocSection === "images" && "Image Generation (Adi Imagen 1.0)"}
                      {activeDocSection === "audio" && "Voice & Audio (TTS + STT)"}
                      {activeDocSection === "tools" && "Unified Tools & Custom Agents API"}
                      {activeDocSection === "usage" && "Usage Monitoring"}
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          docSnippets[
                            activeDocSection === "text"
                              ? "chat"
                              : activeDocSection
                          ][docLang],
                          `doc-snippet-${activeDocSection}`,
                          "Code example copied."
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === `doc-snippet-${activeDocSection}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Copy {docLang.toUpperCase()}</span>
                    </button>
                  </div>

                  <pre
                    className={`p-4 rounded-xl text-xs font-mono overflow-x-auto border ${
                      isDarkMode
                        ? "bg-[#050811] border-slate-800 text-slate-200"
                        : "bg-slate-900 border-slate-800 text-slate-100"
                    }`}
                  >
                    {
                      docSnippets[
                        activeDocSection === "text" ? "chat" : activeDocSection
                      ][docLang]
                    }
                  </pre>
                </div>
              )}

              {/* Error Codes & Rate Limits */}
              {activeDocSection === "errors" && (
                <div className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${cardBg}`}>
                  <h2 className={`text-lg font-bold ${headingText}`}>
                    Error Codes &amp; Rate Limits
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className={`border-b ${isDarkMode ? "border-slate-800" : "border-slate-200"}`}>
                          <th className="py-2 pr-4 font-semibold">HTTP Status</th>
                          <th className="py-2 pr-4 font-semibold">Error Code</th>
                          <th className="py-2 font-semibold">Meaning</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-500/10">
                        <tr>
                          <td className="py-2.5 pr-4 font-mono font-bold">400</td>
                          <td className="py-2.5 pr-4 font-mono">invalid_request_error</td>
                          <td className={`py-2.5 ${mutedText}`}>Missing parameters or Coming Soon model requested.</td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-4 font-mono font-bold">401</td>
                          <td className="py-2.5 pr-4 font-mono">invalid_api_key / api_key_revoked / api_key_expired</td>
                          <td className={`py-2.5 ${mutedText}`}>Missing, malformed, revoked, or expired Bearer token.</td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-4 font-mono font-bold">403</td>
                          <td className="py-2.5 pr-4 font-mono">model_not_permitted</td>
                          <td className={`py-2.5 ${mutedText}`}>API key permissions restrict access to the requested Astra model.</td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-4 font-mono font-bold">429</td>
                          <td className="py-2.5 pr-4 font-mono">rate_limit_rpm_exceeded / monthly_limit_exceeded</td>
                          <td className={`py-2.5 ${mutedText}`}>Per-key RPM, RPD, or monthly cap exceeded (see Retry-After header).</td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-4 font-mono font-bold">503</td>
                          <td className="py-2.5 pr-4 font-mono">service_unavailable</td>
                          <td className={`py-2.5 ${mutedText}`}>Upstream Astra model tier temporarily unavailable; retry with backoff.</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* MODAL: CREATE / EDIT API KEY                                        */}
      {/* =================================================================== */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh] ${
              isDarkMode ? "bg-[#0d1324] border-slate-800" : "bg-white border-slate-200"
            }`}
          >
            <div
              className={`px-5 py-4 border-b flex items-center justify-between ${
                isDarkMode ? "border-slate-800" : "border-slate-200"
              }`}
            >
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-500" />
                <h3 className={`text-base font-bold ${headingText}`}>
                  {editingKey ? "Edit API Key Settings" : "Create New Adi API Key"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className={`p-1.5 rounded-lg cursor-pointer ${mutedText}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitKeyModal} className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Name */}
              <div>
                <label className={`block font-semibold mb-1.5 ${headingText}`}>
                  API Key Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g., My Astra Production App"
                  className={`w-full px-3 py-2 rounded-xl border outline-none ${inputCls}`}
                  autoFocus
                />
              </div>

              {/* Project Selection */}
              <div>
                <label className={`block font-semibold mb-1.5 ${headingText}`}>
                  Project Selection <span className={mutedText}>(optional)</span>
                </label>
                <select
                  value={formProjectId}
                  onChange={(e) => setFormProjectId(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border outline-none ${inputCls}`}
                >
                  <option value="">General / All Projects</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.detectedFramework || p.framework})
                    </option>
                  ))}
                </select>
              </div>

              {/* Model Access */}
              <div className="space-y-2">
                <label className={`block font-semibold ${headingText}`}>Model Access</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormAllowAllModels(true)}
                    className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      formAllowAllModels
                        ? isDarkMode
                          ? "border-blue-500 bg-blue-500/10 text-blue-200"
                          : "border-blue-600 bg-blue-50 text-blue-800"
                        : `${subCardBg} ${bodyText}`
                    }`}
                  >
                    <div className="font-bold">All Astra Models</div>
                    <div className={`text-[11px] ${mutedText}`}>Default full gateway access</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormAllowAllModels(false)}
                    className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      !formAllowAllModels
                        ? isDarkMode
                          ? "border-blue-500 bg-blue-500/10 text-blue-200"
                          : "border-blue-600 bg-blue-50 text-blue-800"
                        : `${subCardBg} ${bodyText}`
                    }`}
                  >
                    <div className="font-bold">Selected Models Only</div>
                    <div className={`text-[11px] ${mutedText}`}>Scoped least-privilege access</div>
                  </button>
                </div>

                {!formAllowAllModels && (
                  <div className={`p-3 rounded-xl border space-y-2.5 max-h-48 overflow-y-auto ${subCardBg}`}>
                    <div className={`text-[11px] font-semibold uppercase ${mutedText}`}>
                      Chat &amp; Reasoning Models
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {chatCatalogModels.map((m) => {
                        const checked = formSelectedModels.includes(m.publicId);
                        return (
                          <label
                            key={m.publicId}
                            className="flex items-center gap-2 cursor-pointer py-0.5"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setFormSelectedModels((prev) => [...prev, m.publicId]);
                                } else {
                                  setFormSelectedModels((prev) =>
                                    prev.filter((id) => id !== m.publicId)
                                  );
                                }
                              }}
                              className="rounded border-slate-500"
                            />
                            <span className={headingText}>{m.displayName}</span>
                          </label>
                        );
                      })}
                    </div>

                    <div className={`text-[11px] font-semibold uppercase pt-1 ${mutedText}`}>
                      Image &amp; Voice Models
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {mediaCatalogModels.map((m) => {
                        const checked = formSelectedModels.includes(m.publicId);
                        return (
                          <label
                            key={m.publicId}
                            className="flex items-center gap-2 cursor-pointer py-0.5"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setFormSelectedModels((prev) => [...prev, m.publicId]);
                                } else {
                                  setFormSelectedModels((prev) =>
                                    prev.filter((id) => id !== m.publicId)
                                  );
                                }
                              }}
                              className="rounded border-slate-500"
                            />
                            <span className={headingText}>{m.displayName}</span>
                          </label>
                        );
                      })}
                    </div>

                    {upcomingModels.map((u) => (
                      <div key={u.publicId} className={`text-[11px] opacity-60 flex items-center gap-2`}>
                        <input type="checkbox" disabled />
                        <span>{u.displayName} (Coming Soon — unavailable)</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Expiration */}
              <div>
                <label className={`block font-semibold mb-1.5 ${headingText}`}>Expiration</label>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      { id: "never", label: "Never" },
                      { id: "30d", label: "30 days" },
                      { id: "90d", label: "90 days" },
                      { id: "custom", label: "Custom" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFormExpirationPreset(opt.id)}
                      className={`py-2 px-2 rounded-xl border font-semibold cursor-pointer transition-colors ${
                        formExpirationPreset === opt.id
                          ? isDarkMode
                            ? "border-blue-500 bg-blue-500/15 text-blue-200"
                            : "border-blue-600 bg-blue-50 text-blue-700"
                          : `${subCardBg} ${bodyText}`
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {formExpirationPreset === "custom" && (
                  <div className="mt-2 flex items-center gap-2">
                    <Calendar className={`w-4 h-4 ${mutedText}`} />
                    <input
                      type="date"
                      value={formCustomDate}
                      min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}
                      onChange={(e) => setFormCustomDate(e.target.value)}
                      className={`flex-1 px-3 py-1.5 rounded-xl border outline-none ${inputCls}`}
                    />
                  </div>
                )}
              </div>

              {/* Usage Restrictions (Optional) */}
              <div>
                <button
                  type="button"
                  onClick={() => setFormShowRestrictions((prev) => !prev)}
                  className={`flex items-center gap-1.5 font-semibold cursor-pointer ${
                    isDarkMode ? "text-blue-400" : "text-blue-600"
                  }`}
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>
                    {formShowRestrictions
                      ? "Hide Usage Restrictions"
                      : "Usage Restrictions (optional — RPM, RPD, Monthly Cap)"}
                  </span>
                </button>
                {formShowRestrictions && (
                  <div className="grid grid-cols-3 gap-2.5 mt-2.5">
                    <div>
                      <label className={`block text-[11px] mb-1 ${mutedText}`}>Req / min</label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        value={formRpm}
                        onChange={(e) => setFormRpm(e.target.value)}
                        className={`w-full px-2.5 py-1.5 rounded-lg border outline-none tabular-nums ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-[11px] mb-1 ${mutedText}`}>Req / day</label>
                      <input
                        type="number"
                        min={1}
                        max={1000000}
                        value={formRpd}
                        onChange={(e) => setFormRpd(e.target.value)}
                        className={`w-full px-2.5 py-1.5 rounded-lg border outline-none tabular-nums ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-[11px] mb-1 ${mutedText}`}>
                        Monthly cap (opt)
                      </label>
                      <input
                        type="number"
                        min={1}
                        placeholder="Unlimited"
                        value={formMonthlyCap}
                        onChange={(e) => setFormMonthlyCap(e.target.value)}
                        className={`w-full px-2.5 py-1.5 rounded-lg border outline-none tabular-nums ${inputCls}`}
                      />
                    </div>
                  </div>
                )}
              </div>

              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 font-medium">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className={`px-4 py-2 rounded-xl font-semibold cursor-pointer ${mutedText}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingForm}
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#1d4ed8] to-[#db2777] text-white font-bold shadow-md hover:opacity-95 disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                >
                  {isSubmittingForm && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingKey ? "Save Changes" : "Generate API Key"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: ONE-TIME FULL API KEY DISPLAY                                */}
      {/* =================================================================== */}
      {oneTimeReveal && (
        <div className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-w-lg rounded-2xl border p-6 space-y-4 shadow-2xl ${
              isDarkMode ? "bg-[#0d1324] border-slate-700" : "bg-white border-slate-200"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className={`text-base font-bold ${headingText}`}>
                    {oneTimeReveal.isRegenerated
                      ? "API Key Regenerated"
                      : "API Key Created"}
                  </h3>
                  <p className={`text-xs ${mutedText}`}>{oneTimeReveal.keyRecord.name}</p>
                </div>
              </div>
            </div>

            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                isDarkMode
                  ? "bg-amber-950/30 border-amber-700/40 text-amber-200"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}
            >
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>
                Copy and securely store your API key. You won&apos;t be able to view the complete
                key again.
              </span>
            </div>

            <div
              className={`p-3 rounded-xl border flex items-center gap-2 ${
                isDarkMode
                  ? "bg-[#050811] border-slate-800"
                  : "bg-slate-900 border-slate-800"
              }`}
            >
              <code className="flex-1 font-mono text-xs text-emerald-400 break-all select-all">
                {oneTimeKeyVisible
                  ? oneTimeReveal.rawKey
                  : "astra_live_••••••••••••••••••••••••••••••••••••••••••••••••"}
              </code>
              <button
                type="button"
                onClick={() => setOneTimeKeyVisible((v) => !v)}
                className="p-2 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                title={oneTimeKeyVisible ? "Hide key" : "Reveal key"}
              >
                {oneTimeKeyVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() =>
                  copyText(oneTimeReveal.rawKey, "onetime-copy", "Complete API key copied!")
                }
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {copiedId === "onetime-copy" ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setOneTimeReveal(null)}
                className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold cursor-pointer"
              >
                I have stored my key
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: RENAME API KEY                                               */}
      {/* =================================================================== */}
      {renameTarget && (
        <div className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleRenameSubmit}
            className={`w-full max-w-md rounded-2xl border p-5 space-y-4 shadow-2xl ${
              isDarkMode ? "bg-[#0d1324] border-slate-800" : "bg-white border-slate-200"
            }`}
          >
            <h3 className={`text-base font-bold ${headingText}`}>Rename API Key</h3>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className={`w-full px-3 py-2 text-xs rounded-xl border outline-none ${inputCls}`}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${mutedText}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isActionRunning || !renameValue.trim()}
                className="px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: CONFIRM REGENERATE / REVOKE / DELETE                         */}
      {/* =================================================================== */}
      {confirmAction && (
        <div className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-w-md rounded-2xl border p-5 space-y-4 shadow-2xl ${
              isDarkMode ? "bg-[#0d1324] border-slate-800" : "bg-white border-slate-200"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle
                className={`w-5 h-5 ${
                  confirmAction.type === "delete" ? "text-rose-500" : "text-amber-500"
                }`}
              />
              <h3 className={`text-base font-bold ${headingText}`}>
                {confirmAction.type === "regenerate" && "Regenerate API Key?"}
                {confirmAction.type === "revoke" && "Revoke API Key?"}
                {confirmAction.type === "delete" && "Permanently Delete API Key?"}
              </h3>
            </div>
            <p className={`text-xs leading-relaxed ${bodyText}`}>
              {confirmAction.type === "regenerate" &&
                `Regenerating "${confirmAction.keyItem.name}" immediately invalidates the old secret and issues a new astra_live_ key.`}
              {confirmAction.type === "revoke" &&
                `Revoking "${confirmAction.keyItem.name}" immediately blocks all gateway requests using this key.`}
              {confirmAction.type === "delete" &&
                `Permanently deleting "${confirmAction.keyItem.name}" removes the key record forever. Any integrations using it will receive 401 Unauthorized.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${mutedText}`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAction}
                disabled={isActionRunning}
                className={`px-4 py-1.5 rounded-xl text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${
                  confirmAction.type === "delete"
                    ? "bg-rose-600 hover:bg-rose-500"
                    : confirmAction.type === "revoke"
                    ? "bg-orange-600 hover:bg-orange-500"
                    : "bg-blue-600 hover:bg-blue-500"
                }`}
              >
                {isActionRunning
                  ? "Working..."
                  : confirmAction.type === "regenerate"
                  ? "Regenerate Key"
                  : confirmAction.type === "revoke"
                  ? "Revoke Key"
                  : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
