import React, { useEffect, useState } from "react";
import {
  Sparkles,
  Zap,
  Brain,
  Cpu,
  Check,
  Copy,
  Code2,
  Eye,
  Mic,
  Volume2,
  Image as ImageIcon,
  Layers,
  Clock,
  ShieldCheck,
  Terminal,
  RefreshCw,
  Box,
  Info,
} from "lucide-react";
import { RELEASE_METADATA } from "../shared/releaseInfo";
import {
  getPublicAdiAstraModels,
  getPublicApiAvailableModels,
  getUpcomingAdiAstraModels,
  ADI_ASTRA_CHAT_FAMILIES,
  ADI_ASTRA_BRAND_POSITIONING,
  PublicAdiAstraModel,
} from "../config/adiAstraRegistry";
import { apiFetch, getPublicApiDisplayOrigin } from "../config/api";
import { ModelInfoModal } from "./ModelInfoModal";

type ModelsSubTab =
  | "about"
  | "models"
  | "capabilities"
  | "api"
  | "upcoming";

interface ModelsCatalogSectionProps {
  isDarkMode?: boolean;
  adiEngine?: "adi_ai" | "gemini" | "puter";
  onOpenSettings?: () => void;
}

interface LiveHealthEntry {
  publicId: string;
  available: boolean;
  latencyMs?: number;
  statusCode?: number;
}

export const ModelsCatalogSection: React.FC<ModelsCatalogSectionProps> = ({
  isDarkMode = true,
  adiEngine = "adi_ai",
  onOpenSettings,
}) => {
  const [activeTab, setActiveTab] = useState<ModelsSubTab>("models");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, LiveHealthEntry>>({});
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [selectedModel, setSelectedModel] = useState<PublicAdiAstraModel | null>(null);

  const allModels = getPublicAdiAstraModels();
  const apiModels = getPublicApiAvailableModels();
  const upcomingModels = getUpcomingAdiAstraModels();

  const cardBg = isDarkMode
    ? "bg-premium-surface/80 border-premium-border/60"
    : "bg-white border-gray-200/80 shadow-sm";
  const subCardBg = isDarkMode
    ? "bg-premium-dark/50 border-premium-border/50"
    : "bg-gray-50/90 border-gray-200/70";
  const titleText = isDarkMode ? "text-white" : "text-gray-900";
  const dimText = isDarkMode ? "text-gray-400" : "text-gray-600";

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Fallback ignored cleanly without window.alert
    }
  };

  const fetchLiveModelsHealth = async () => {
    setIsCheckingHealth(true);
    try {
      const res = await apiFetch("/api/models");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.models)) {
          const nextMap: Record<string, LiveHealthEntry> = {};
          for (const m of data.models) {
            if (m?.publicId) {
              nextMap[m.publicId] = {
                publicId: m.publicId,
                available: m.availability === "available",
              };
            }
          }
          setHealthMap((prev) => ({ ...prev, ...nextMap }));
        }
      }
    } catch {
      // Non-fatal offline/network guard
    } finally {
      setIsCheckingHealth(false);
    }
  };

  useEffect(() => {
    fetchLiveModelsHealth();
  }, []);

  const getFamilyIcon = (family: PublicAdiAstraModel["family"]) => {
    switch (family) {
      case "lite":
        return <Zap className="w-4 h-4 text-sky-400" />;
      case "flux":
        return <Sparkles className="w-4 h-4 text-pink-400" />;
      case "pro":
        return <Brain className="w-4 h-4 text-indigo-400" />;
      case "ultra":
        return <Sparkles className="w-4 h-4 text-amber-300" />;
      case "codex":
        return <Code2 className="w-4 h-4 text-emerald-400" />;
      case "vision":
        return <Eye className="w-4 h-4 text-cyan-400" />;
      case "voice":
      case "live":
        return <Mic className="w-4 h-4 text-violet-400" />;
      case "tts":
        return <Volume2 className="w-4 h-4 text-rose-400" />;
      case "stt":
        return <Mic className="w-4 h-4 text-teal-400" />;
      case "imagen":
        return <ImageIcon className="w-4 h-4 text-amber-400" />;
      case "3d":
        return <Box className="w-4 h-4 text-cyan-400" />;
      default:
        return <Cpu className="w-4 h-4 text-blue-400" />;
    }
  };

  const tabs: { id: ModelsSubTab; label: string }[] = [
    { id: "models", label: "Adi Astra Models" },
    { id: "capabilities", label: "Model Capabilities" },
    { id: "api", label: "API Models" },
    { id: "upcoming", label: "Upcoming Models" },
    { id: "about", label: "About Adi AI" },
  ];

  const renderModelCard = (m: PublicAdiAstraModel) => {
    const isComingSoon = m.availability === "coming_soon";
    const isUnavailable = m.availability === "unavailable";
    const live = healthMap[m.publicId];
    const effectiveAvailable = live ? live.available : !isComingSoon && !isUnavailable;

    return (
      <div
        key={m.publicId}
        className={`rounded-2xl border p-4 flex flex-col gap-3 transition-all ${
          isComingSoon
            ? isDarkMode
              ? "bg-gradient-to-br from-[#1e3a8a]/25 via-[#ec4899]/10 to-[#fef08a]/10 border-pink-500/35"
              : "bg-gradient-to-br from-blue-50 via-pink-50/70 to-amber-50/70 border-pink-300/70"
            : subCardBg
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                isDarkMode
                  ? "bg-premium-surface border-premium-border"
                  : "bg-white border-gray-200"
              }`}
            >
              {getFamilyIcon(m.family)}
            </div>
            <div className="min-w-0">
              <h5 className={`text-sm font-bold truncate ${titleText}`}>
                {m.displayName}
              </h5>
              <p className={`text-[11px] truncate ${dimText}`}>
                {m.shortDescription}
              </p>
            </div>
          </div>

          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 border ${
              isComingSoon
                ? "bg-pink-500/15 text-pink-400 border-pink-500/30"
                : effectiveAvailable
                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                : "bg-amber-500/15 text-amber-400 border-amber-500/30"
            }`}
          >
            {isComingSoon ? "Coming Soon" : effectiveAvailable ? "Available" : "Limited"}
          </span>
        </div>

        <p className={`text-xs leading-relaxed ${dimText}`}>{m.description}</p>

        <div className="flex flex-wrap gap-1.5">
          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
              isDarkMode
                ? "bg-blue-500/10 border-blue-500/25 text-blue-300"
                : "bg-blue-50 border-blue-200 text-blue-700"
            }`}
          >
            {m.maxOutputTokens !== null
              ? `Output: ${m.maxOutputLabel}`
              : m.processingLimit
              ? m.processingLimit
              : m.maxOutputLabel}
          </span>
          <span
            className={`text-[10px] font-medium px-2 py-0.5 rounded-md border ${
              isDarkMode
                ? "bg-white/5 border-white/10 text-gray-300"
                : "bg-white border-gray-200 text-gray-700"
            }`}
          >
            Context: {m.contextWindowLabel}
          </span>
        </div>

        <div className="pt-2 mt-auto border-t border-premium-border/40 flex items-center justify-between gap-2">
          <code
            className={`text-[11px] font-mono px-2 py-0.5 rounded-md truncate ${
              isDarkMode ? "bg-black/40 text-blue-300" : "bg-gray-200/70 text-blue-800"
            }`}
          >
            {m.publicId}
          </code>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedModel(m)}
              className={`text-[11px] font-medium px-2 py-1 rounded-lg border transition-colors flex items-center gap-1 cursor-pointer ${
                isDarkMode
                  ? "border-white/10 hover:bg-white/10 text-blue-300"
                  : "border-gray-200 hover:bg-gray-100 text-blue-700"
              }`}
              title={`View ${m.displayName} details`}
            >
              <Info className="w-3 h-3" />
              <span>Details</span>
            </button>
            <button
              type="button"
              onClick={() => copyText(m.publicId, m.publicId)}
              className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border transition-colors flex items-center gap-1 cursor-pointer ${
                isDarkMode
                  ? "border-white/10 hover:bg-white/10 text-gray-300"
                  : "border-gray-200 hover:bg-gray-100 text-gray-700"
              }`}
            >
              {copiedId === m.publicId ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span className="text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const liteModels = allModels.filter((m) => m.family === "lite");
  const fluxModels = allModels.filter((m) => m.family === "flux");
  const proModels = allModels.filter((m) => m.family === "pro");
  const liveModels = allModels.filter((m) => m.family === "live");
  const specializedModels = allModels.filter((m) => m.category === "specialized" && m.family !== "live");

  return (
    <div className="flex flex-col gap-5">
      {/* Hero Banner with Astra dark-blue -> pink -> light-yellow accent */}
      <div className={`rounded-3xl border p-5 sm:p-7 relative overflow-hidden ${cardBg}`}>
        <div
          className="absolute inset-x-0 top-0 h-1"
          style={{
            backgroundImage: "linear-gradient(to right, #1e3a8a, #ec4899, #fef08a)",
          }}
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-premium-surface border border-premium-border flex items-center justify-center shrink-0">
              <img src="/logo.svg" alt="Astra" className="w-9 h-9 object-contain" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  className="text-xl sm:text-2xl font-black tracking-tight"
                  style={{
                    backgroundImage: "linear-gradient(to right, #1e3a8a, #ec4899, #fef08a)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                    color: "transparent",
                  }}
                >
                  Adi Astra Ecosystem
                </h3>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  {allModels.length} Models
                </span>
              </div>
              <p className={`text-xs sm:text-sm mt-1 ${dimText}`}>
                Engine-isolated AI architecture by Adi Studios — currently{" "}
                <strong className={titleText}>
                  {adiEngine === "adi_ai"
                    ? "Adi AI Engine (Adi Astra Active)"
                    : adiEngine === "gemini"
                    ? "Gemini Engine"
                    : "Puter Engine"}
                </strong>
              </p>
            </div>
          </div>

          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3.5 py-2 rounded-xl border border-premium-border text-xs font-semibold hover:bg-premium-border/40 transition-colors shrink-0 cursor-pointer"
            >
              Switch Engine in Settings
            </button>
          )}
        </div>

        {/* Navigation Sub-tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-5 mt-5 border-t border-premium-border/40">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer border ${
                activeTab === tab.id
                  ? "bg-blue-600/15 text-blue-400 border-blue-500/40 shadow-sm"
                  : isDarkMode
                  ? "border-transparent text-gray-400 hover:text-white hover:bg-white/5"
                  : "border-transparent text-gray-600 hover:text-gray-900 hover:bg-gray-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: Adi Astra Models (All 14 grouped cleanly) */}
      {activeTab === "models" && (
        <div className="flex flex-col gap-5">
          {/* Chat Families Summary */}
          <div className={`rounded-3xl border p-5 sm:p-6 ${cardBg}`}>
            <h4 className={`text-xs font-semibold uppercase tracking-wider mb-3 ${dimText}`}>
              Adi AI Chat Selector Families
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(["lite", "flux", "pro"] as const).map((famKey) => {
                const fam = ADI_ASTRA_CHAT_FAMILIES[famKey];
                return (
                  <div key={fam.id} className={`rounded-2xl border p-4 ${subCardBg}`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className={`text-sm font-bold ${titleText}`}>{fam.label}</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                        Intra-family routing
                      </span>
                    </div>
                    <p className={`text-xs mb-2.5 ${dimText}`}>{fam.tagline}</p>
                    <div className="text-[11px] font-mono opacity-80 space-y-0.5">
                      {fam.priorityPublicIds.map((pid, idx) => (
                        <div key={pid} className={dimText}>
                          {idx + 1}. {pid}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Core Chat Models by Family */}
          {[
            { title: "Adi Astra Lite — Very Fast and Efficient", list: liteModels },
            { title: "Adi Astra Flux — Smart and Balanced Reasoning", list: fluxModels },
            { title: "Adi Astra Pro — Deep Reasoning", list: proModels },
            { title: "Adi Astra Live — Real-Time Voice & Camera", list: liveModels },
            { title: "Adi Astra Ultra — Next-Generation Flagship", list: upcomingModels },
            { title: "Specialized Adi Astra Models", list: specializedModels },
          ].map((group) => (
            <div key={group.title} className={`rounded-3xl border p-5 sm:p-6 ${cardBg}`}>
              <h4 className={`text-sm font-bold mb-4 ${titleText}`}>{group.title}</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {group.list.map(renderModelCard)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Model Capabilities */}
      {activeTab === "capabilities" && (
        <div className={`rounded-3xl border p-5 sm:p-6 flex flex-col gap-5 ${cardBg}`}>
          <div>
            <h4 className={`text-base font-bold ${titleText}`}>
              Capabilities & Family Failover Architecture
            </h4>
            <p className={`text-xs mt-1 leading-relaxed ${dimText}`}>
              When the Adi AI engine is active, each chat family operates strictly inside its own tier chain. Requests never silently downgrade from Pro to Lite or cross between unrelated families.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={`border-b border-premium-border/60 ${dimText}`}>
                  <th className="py-2.5 pr-4 font-semibold">Model Family / Tier</th>
                  <th className="py-2.5 pr-4 font-semibold">Primary Role</th>
                  <th className="py-2.5 pr-4 font-semibold">Deep Thinking</th>
                  <th className="py-2.5 font-semibold">Failover Policy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-premium-border/40">
                <tr>
                  <td className={`py-3 pr-4 font-semibold ${titleText}`}>Adi Lite (1.5 / 1.8)</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Ultra-fast everyday chat, summaries, quick drafts</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Supported (highest Lite effort on Deep toggle)</td>
                  <td className={`py-3 ${dimText}`}>1.5 Lite → 1.8 Lite (Lite family only)</td>
                </tr>
                <tr>
                  <td className={`py-3 pr-4 font-semibold ${titleText}`}>Adi Flux (2.8 / 2.5 / 2.2)</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Balanced reasoning, coding, web research, files</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Supported (highest Flux effort on Deep toggle)</td>
                  <td className={`py-3 ${dimText}`}>2.8 Flux → 2.5 Flux → 2.2 Flux (Flux family only)</td>
                </tr>
                <tr>
                  <td className={`py-3 pr-4 font-semibold ${titleText}`}>Adi Pro (3.5 / 3.1)</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Deep STEM, math proofs, complex architecture</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Supported (High / Extra-High effort)</td>
                  <td className={`py-3 ${dimText}`}>3.5 Pro → 3.1 Pro (Pro family only)</td>
                </tr>
                <tr>
                  <td className={`py-3 pr-4 font-semibold ${titleText}`}>Adi Ultra 4.0</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Frontier next-generation multimodal & reasoning</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Planned</td>
                  <td className="py-3 text-pink-400 font-semibold">Coming Soon (Not yet routable)</td>
                </tr>
                <tr>
                  <td className={`py-3 pr-4 font-semibold ${titleText}`}>Live Call (3.2 Live / 3.5 Live Deep)</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Real-time duplex voice &amp; live camera calls</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Adi Astra 3.5 Live Deep</td>
                  <td className={`py-3 ${dimText}`}>Real-time audio/video streaming</td>
                </tr>
                <tr>
                  <td className={`py-3 pr-4 font-semibold ${titleText}`}>Specialized Suite (5 models)</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Codex 2.0, 3.1 TTS, 3.1 STT/Transcribe, Imagen 1.0, Astra 3D Ultra</td>
                  <td className={`py-3 pr-4 ${dimText}`}>Codex 2.0 &amp; Astra 3D Ultra</td>
                  <td className={`py-3 ${dimText}`}>Dedicated audio, image, code &amp; 3D pipelines</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: API Models */}
      {activeTab === "api" && (
        <div className="flex flex-col gap-4">
          <div className={`rounded-3xl border p-5 sm:p-6 ${cardBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h4 className={`text-base font-bold flex items-center gap-2 ${titleText}`}>
                  <Terminal className="w-4 h-4 text-blue-400" />
                  Public Adi API Models
                </h4>
                <p className={`text-xs mt-1 ${dimText}`}>
                  Use these exact public model IDs with <code className="font-mono">/v1/chat/completions</code> and discover active models via <code className="font-mono">GET /v1/models</code>. Coming Soon models are automatically excluded until launch.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchLiveModelsHealth}
                disabled={isCheckingHealth}
                className="px-3 py-1.5 rounded-xl border border-premium-border text-xs font-semibold flex items-center gap-1.5 hover:bg-premium-border/40 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingHealth ? "animate-spin" : ""}`} />
                <span>Refresh Status</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-4">
              {apiModels.map((m) => (
                <div
                  key={m.publicId}
                  className={`rounded-xl border p-3 flex items-center justify-between gap-2 ${subCardBg}`}
                >
                  <div className="min-w-0">
                    <div className={`text-xs font-bold truncate ${titleText}`}>{m.displayName}</div>
                    <code className="text-[11px] font-mono text-blue-400">{m.publicId}</code>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(m.publicId, `api-${m.publicId}`)}
                    className="px-2.5 py-1 rounded-lg border border-premium-border text-[11px] font-medium hover:bg-premium-border/40 transition-colors shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    {copiedId === `api-${m.publicId}` ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className={`rounded-3xl border p-5 sm:p-6 ${cardBg}`}>
            <div className="flex items-center justify-between mb-2">
              <h5 className={`text-xs font-semibold uppercase tracking-wider ${dimText}`}>
                Example OpenAI-Compatible Request
              </h5>
              <button
                type="button"
                onClick={() =>
                  copyText(
                    `curl -X POST "${getPublicApiDisplayOrigin()}/v1/chat/completions" \\\n  -H "Authorization: Bearer YOUR_ADI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"adi-astra-2.8-flux","messages":[{"role":"user","content":"Explain quantum entanglement simply."}]}'`,
                    "api-snippet"
                  )
                }
                className="text-xs font-medium text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                {copiedId === "api-snippet" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === "api-snippet" ? "Copied" : "Copy cURL"}</span>
              </button>
            </div>
            <pre
              className={`text-[11px] font-mono p-4 rounded-2xl overflow-x-auto border ${
                isDarkMode
                  ? "bg-black/60 border-white/10 text-gray-200"
                  : "bg-gray-900 border-gray-800 text-gray-100"
              }`}
            >{`curl -X POST "${getPublicApiDisplayOrigin()}/v1/chat/completions" \\
  -H "Authorization: Bearer YOUR_ADI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "adi-astra-2.8-flux",
    "reasoning_effort": "high",
    "messages": [{"role": "user", "content": "Hello Astra!"}]
  }'`}</pre>
          </div>
        </div>
      )}

      {/* Tab 4: Upcoming Models */}
      {activeTab === "upcoming" && (
        <div className="flex flex-col gap-4">
          {upcomingModels.map((m) => (
            <div
              key={m.publicId}
              className={`rounded-3xl border p-6 sm:p-8 relative overflow-hidden ${
                isDarkMode
                  ? "bg-gradient-to-br from-[#0f172a] via-[#3b0764]/40 to-[#451a03]/25 border-pink-500/35"
                  : "bg-gradient-to-br from-blue-50 via-pink-50 to-amber-50 border-pink-300"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#1e3a8a] via-[#ec4899] to-[#fef08a] p-[1.5px]">
                    <div className="w-full h-full rounded-[14px] bg-premium-dark flex items-center justify-center">
                      <Sparkles className="w-5 h-5 text-pink-400" />
                    </div>
                  </div>
                  <div>
                    <h4 className={`text-lg sm:text-xl font-black ${titleText}`}>
                      {m.displayName}
                    </h4>
                    <code className="text-xs font-mono text-pink-400">{m.publicId}</code>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-pink-500/15 text-pink-400 border border-pink-500/35">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Coming Soon</span>
                </span>
              </div>

              <p className={`text-sm leading-relaxed mb-4 ${dimText}`}>{m.description}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
                {m.capabilities.map((cap) => (
                  <div
                    key={cap}
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${subCardBg} ${titleText}`}
                  >
                    <Layers className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                    <span>{cap}</span>
                  </div>
                ))}
              </div>

              <p className={`text-xs italic ${dimText}`}>
                Note: {m.displayName} is displayed for roadmap visibility only. It cannot be selected in chat or invoked via the API until launched by Adi Studios.
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Tab 5: About Adi AI */}
      {activeTab === "about" && (
        <div className="flex flex-col gap-4">
          <div className={`rounded-3xl border p-6 sm:p-7 ${cardBg}`}>
            <div className="flex items-center gap-3 mb-3">
              <ShieldCheck className="w-5 h-5 text-blue-400 shrink-0" />
              <h4 className={`text-base font-bold ${titleText}`}>
                About Adi AI &amp; Adi Studios Architecture
              </h4>
            </div>
            <div className={`space-y-3 text-sm leading-relaxed ${dimText}`}>
              <p>
                <strong className={titleText}>{RELEASE_METADATA.appName} v{RELEASE_METADATA.version}</strong> (<em>Advanced Digital Intelligence</em>) is built by{" "}
                <strong className={titleText}>{RELEASE_METADATA.publisher}</strong> (<em>{RELEASE_METADATA.company} • Advanced Digital Innovation Studios</em>), founded by Aditya Kushwaha.
              </p>
              <p>
                {ADI_ASTRA_BRAND_POSITIONING}
              </p>
              <p>
                Users can choose between the <strong className={titleText}>Adi AI</strong> engine (powered by the Adi Astra families: Lite, Flux, and Pro), the <strong className={titleText}>Gemini</strong> engine, or the <strong className={titleText}>Puter</strong> engine directly in Settings while retaining full chat history and preferences.
              </p>
            </div>
          </div>
        </div>
      )}

      <ModelInfoModal
        model={selectedModel}
        isOpen={Boolean(selectedModel)}
        onClose={() => setSelectedModel(null)}
        isDarkMode={isDarkMode}
      />
    </div>
  );
};
