import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Download,
  ExternalLink,
  Key,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Image as ImageIcon,
} from "lucide-react";
import { apiFetch } from "../config/api";
import {
  POLLINATIONS_ASPECT_RATIOS,
  POLLINATIONS_DEFAULT_MODEL,
  POLLINATIONS_SANA_COOLDOWN_SECONDS,
  scalePollinationsDimensions,
  type PollinationsModelInfo,
} from "../shared/pollinationsModels";

interface PollinationsCatalogResponse {
  success: boolean;
  defaultModel: string;
  hasServerKey: boolean;
  hasUserKey: boolean;
  genFreeEndpointCount: number;
  verifiedFreeModels: PollinationsModelInfo[];
  questModels: PollinationsModelInfo[];
  paidModels: PollinationsModelInfo[];
  models: PollinationsModelInfo[];
  catalogueWarning?: string;
}

interface GeneratedPreview {
  imageUrl: string;
  providerUsed: string;
  modelUsed: string;
  tier: "free" | "quest" | "paid";
  aspectRatio: string;
  width: number;
  height: number;
  prompt: string;
  watermarkNotice?: string;
  rateLimitNote?: string;
}

const STORAGE_KEY_TOKEN = "adi_pollinations_token";
const STORAGE_KEY_MODEL = "adi_pollinations_image_model";

const FALLBACK_SANA: PollinationsModelInfo = {
  id: POLLINATIONS_DEFAULT_MODEL,
  title: "Sana (Classic Free)",
  description: "Official Pollinations Classic free text-to-image engine (no API key required).",
  publisher: "Pollinations AI",
  community: false,
  source: "classic",
  tier: "free",
  isVerifiedFree: true,
  paidOnly: false,
  hasSurcharges: false,
  priceLabel: `Free (1 img / ${POLLINATIONS_SANA_COOLDOWN_SECONDS}s per IP)`,
  resolutions: [],
  supportsEditing: false,
  maxReferenceImages: 0,
  healthStatus: "healthy",
};

export const PollinationsImagePanel: React.FC = () => {
  const [models, setModels] = useState<PollinationsModelInfo[]>([FALLBACK_SANA]);
  const [genFreeEndpointCount, setGenFreeEndpointCount] = useState<number | null>(null);
  const [catalogueWarning, setCatalogueWarning] = useState<string | null>(null);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [hasServerKey, setHasServerKey] = useState(false);

  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    if (typeof localStorage === "undefined") return POLLINATIONS_DEFAULT_MODEL;
    return localStorage.getItem(STORAGE_KEY_MODEL) || POLLINATIONS_DEFAULT_MODEL;
  });
  const [modelFilter, setModelFilter] = useState<"all" | "free" | "quest" | "paid">("all");
  const [allowPaidConfirm, setAllowPaidConfirm] = useState(false);

  const [keyInput, setKeyInput] = useState<string>(() => {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem(STORAGE_KEY_TOKEN) || "";
  });
  const [savedUserKey, setSavedUserKey] = useState<string>(() => {
    if (typeof localStorage === "undefined") return "";
    return (localStorage.getItem(STORAGE_KEY_TOKEN) || "").trim();
  });
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [keyStatusMsg, setKeyStatusMsg] = useState<string | null>(null);

  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [resolution, setResolution] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressLabel, setProgressLabel] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [preview, setPreview] = useState<GeneratedPreview | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const hasAnyKey = hasServerKey || Boolean(savedUserKey);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const t = window.setInterval(() => {
      setRetryCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [retryCountdown]);

  const loadModels = useCallback(async (forceRefresh = false) => {
    setIsLoadingModels(true);
    setCatalogueWarning(null);
    try {
      const headers: Record<string, string> = {};
      const token = (typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY_TOKEN) || "" : "").trim();
      if (token) headers["x-pollinations-api-key"] = token;

      const res = await apiFetch(`/api/image/pollinations/models${forceRefresh ? "?refresh=true" : ""}`, {
        headers,
      });
      if (!res.ok) {
        setCatalogueWarning(`Could not refresh model list (HTTP ${res.status}). Keeping Classic Sana.`);
        return;
      }
      const data: PollinationsCatalogResponse = await res.json();
      if (Array.isArray(data?.models) && data.models.length > 0) {
        setModels(data.models);
      } else {
        setModels([FALLBACK_SANA]);
      }
      setGenFreeEndpointCount(typeof data.genFreeEndpointCount === "number" ? data.genFreeEndpointCount : 0);
      setHasServerKey(Boolean(data.hasServerKey));
      if (data.catalogueWarning) setCatalogueWarning(data.catalogueWarning);
    } catch {
      setModels([FALLBACK_SANA]);
      setCatalogueWarning("Network error while loading catalogue. Keeping Classic Sana as the verified free option.");
    } finally {
      setIsLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    loadModels(false);
  }, [loadModels]);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) || FALLBACK_SANA,
    [models, selectedModelId]
  );

  const filteredModels = useMemo(() => {
    if (modelFilter === "all") return models;
    return models.filter((m) => m.tier === modelFilter);
  }, [models, modelFilter]);

  const scaledDims = useMemo(() => {
    const maxArea = selectedModel.source === "classic" ? 768 * 768 : 1024 * 1024;
    return scalePollinationsDimensions(aspectRatio, undefined, undefined, maxArea);
  }, [aspectRatio, selectedModel.source]);

  const handleModelChange = (nextId: string) => {
    setSelectedModelId(nextId);
    setAllowPaidConfirm(false);
    setResolution("");
    setErrorMsg(null);
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY_MODEL, nextId);
    }
  };

  const handleSaveKey = () => {
    const trimmed = keyInput.trim();
    if (typeof localStorage !== "undefined") {
      if (trimmed) {
        localStorage.setItem(STORAGE_KEY_TOKEN, trimmed);
        setSavedUserKey(trimmed);
        setKeyStatusMsg("Saved");
      } else {
        localStorage.removeItem(STORAGE_KEY_TOKEN);
        setSavedUserKey("");
        setKeyStatusMsg("Cleared");
      }
    }
    window.setTimeout(() => setKeyStatusMsg(null), 2000);
    loadModels(true);
  };

  const handleClearKey = () => {
    setKeyInput("");
    setSavedUserKey("");
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(STORAGE_KEY_TOKEN);
    }
    setKeyStatusMsg("Cleared");
    window.setTimeout(() => setKeyStatusMsg(null), 2000);
    if (!selectedModel.isVerifiedFree && !hasServerKey) {
      handleModelChange(POLLINATIONS_DEFAULT_MODEL);
    }
  };

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setErrorMsg("Enter a prompt to generate an image.");
      return;
    }
    if (retryCountdown > 0) {
      setErrorMsg(`Please wait ${retryCountdown}s before retrying.`);
      return;
    }
    if (!selectedModel.isVerifiedFree) {
      if (!hasAnyKey) {
        setErrorMsg(`"${selectedModel.title}" requires a Pollinations API key. Connect a key or switch back to free Classic Sana.`);
        return;
      }
      if (!allowPaidConfirm) {
        setErrorMsg(`Confirm Quest/Paid usage below before calling "${selectedModel.title}".`);
        return;
      }
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setSaveFeedback(null);
    setProgressLabel(
      selectedModel.source === "classic"
        ? "Contacting Pollinations Classic Sana..."
        : `Generating with ${selectedModel.title}...`
    );

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (savedUserKey) headers["x-pollinations-api-key"] = savedUserKey;

      const res = await apiFetch("/api/image/pollinations/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt: cleanPrompt,
          model: selectedModel.id,
          aspectRatio,
          width: scaledDims.width,
          height: scaledDims.height,
          resolution: resolution || undefined,
          allowPaidModel: !selectedModel.isVerifiedFree && allowPaidConfirm,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.imageUrl) {
        const retryHeader = res.headers.get("retry-after");
        const retryAfter =
          typeof data?.retryAfterSeconds === "number"
            ? data.retryAfterSeconds
            : retryHeader && !Number.isNaN(Number(retryHeader))
              ? Math.ceil(Number(retryHeader))
              : 0;
        if (retryAfter > 0) setRetryCountdown(retryAfter);
        setErrorMsg(data?.error || `Generation failed (HTTP ${res.status}).`);
        return;
      }

      setPreview({
        imageUrl: data.imageUrl,
        providerUsed: data.providerUsed || "Pollinations AI (sana)",
        modelUsed: data.modelUsed || selectedModel.id,
        tier: data.tier || selectedModel.tier,
        aspectRatio: data.aspectRatio || aspectRatio,
        width: data.width || scaledDims.width,
        height: data.height || scaledDims.height,
        prompt: cleanPrompt,
        watermarkNotice: data.watermarkNotice,
        rateLimitNote: data.rateLimitNote,
      });

      if (selectedModel.source === "classic") {
        setRetryCountdown(POLLINATIONS_SANA_COOLDOWN_SECONDS);
      }
    } catch {
      setErrorMsg("Network error while reaching Pollinations AI. Please retry manually.");
    } finally {
      setIsGenerating(false);
      setProgressLabel("");
    }
  };

  const handleDownload = () => {
    if (!preview?.imageUrl) return;
    const ext = preview.imageUrl.includes("image/png")
      ? "png"
      : preview.imageUrl.includes("image/webp")
        ? "webp"
        : "jpg";
    const link = document.createElement("a");
    link.href = preview.imageUrl;
    link.download = `pollinations-${preview.modelUsed.replace(/[^a-z0-9_-]/gi, "-")}-${Date.now()}.${ext}`;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSaveToGallery = () => {
    if (!preview) return;
    window.dispatchEvent(
      new CustomEvent("adi-save-image-to-gallery", {
        detail: {
          imageUrl: preview.imageUrl,
          prompt: preview.prompt,
          width: preview.width,
          height: preview.height,
          resolvedRatio: preview.aspectRatio,
          providerUsed: preview.providerUsed,
          modeLabel: preview.providerUsed,
        },
      })
    );
    setSaveFeedback("Saved to Adi AI Gallery");
    window.setTimeout(() => setSaveFeedback(null), 2800);
  };

  const counts = useMemo(() => {
    let free = 0;
    let quest = 0;
    let paid = 0;
    for (const m of models) {
      if (m.tier === "free") free += 1;
      else if (m.tier === "quest") quest += 1;
      else paid += 1;
    }
    return { free, quest, paid };
  }, [models]);

  const tierBadge = (tier: PollinationsModelInfo["tier"]) => {
    if (tier === "free") {
      return (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
          Free
        </span>
      );
    }
    if (tier === "quest") {
      return (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 border border-amber-500/30">
          Quest
        </span>
      );
    }
    return (
      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 border border-rose-500/30">
        Paid
      </span>
    );
  };

  return (
    <div
      className="mt-2 p-3 sm:p-4 rounded-xl bg-black/5 dark:bg-white/5 border border-premium-border/60 flex flex-col gap-3 text-xs"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header & Optional Key Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500/25 via-sky-500/25 to-purple-500/25 border border-emerald-400/30 flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-premium-text flex items-center gap-1.5 flex-wrap">
              <span>Pollinations AI Studio</span>
              {tierBadge(selectedModel.tier)}
            </div>
            <div className="text-[11px] text-premium-text/65 truncate">
              Classic Sana is free (no key needed, 1 image / {POLLINATIONS_SANA_COOLDOWN_SECONDS}s per IP, max 768×768 area)
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => loadModels(true)}
            disabled={isLoadingModels}
            className="px-2.5 py-1.5 rounded-lg border border-premium-border/70 bg-premium-surface text-premium-text hover:bg-premium-border/50 flex items-center gap-1 text-[11px] font-medium cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isLoadingModels ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowKeyConfig((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg border border-premium-border/70 bg-premium-surface text-premium-text hover:bg-premium-border/50 flex items-center gap-1 text-[11px] font-medium cursor-pointer"
          >
            <Key className="w-3 h-3 text-purple-400" />
            <span>{hasAnyKey ? "Key Ready" : "Add Key"}</span>
          </button>
        </div>
      </div>

      {/* Optional Pollinations API Key Drawer */}
      {showKeyConfig && (
        <div className="p-3 rounded-lg bg-premium-surface border border-premium-border/70 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-semibold text-premium-text">
              Optional Pollinations API Key (for Quest / Paid models on gen.pollinations.ai)
            </span>
            <a
              href="https://enter.pollinations.ai/keys"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-premium-blue hover:underline flex items-center gap-1"
            >
              <span>Get key</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>
          {hasServerKey && !savedUserKey && (
            <div className="text-[11px] text-emerald-500">
              A server-side Pollinations API key is already configured on the backend.
            </div>
          )}
          <div className="flex gap-2 items-center flex-wrap sm:flex-nowrap">
            <input
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="Paste optional Pollinations API key..."
              className="flex-1 min-w-0 bg-premium-dark/50 border border-premium-border rounded-lg px-2.5 py-1.5 text-[11px] text-premium-text outline-none focus:border-premium-blue"
            />
            <button
              type="button"
              onClick={handleSaveKey}
              className="px-3 py-1.5 rounded-lg bg-premium-blue text-white text-[11px] font-semibold cursor-pointer hover:opacity-90"
            >
              Save
            </button>
            {savedUserKey && (
              <button
                type="button"
                onClick={handleClearKey}
                aria-label="Clear saved key"
                className="p-1.5 rounded-lg border border-premium-border text-premium-text/70 hover:text-rose-500 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {keyStatusMsg && <span className="text-[10px] font-semibold text-emerald-500">{keyStatusMsg}</span>}
        </div>
      )}

      {/* Free Discovery Note / Catalogue Warning */}
      {genFreeEndpointCount === 0 && !catalogueWarning && (
        <div className="text-[11px] text-premium-text/70 bg-premium-surface/70 border border-premium-border/60 rounded-lg px-2.5 py-1.5">
          Live catalogue check (<code className="font-mono">?free=true</code>) currently lists 0 free models on <code className="font-mono">gen.pollinations.ai</code>. Classic <strong>sana</strong> stays selected as the verified free engine.
        </div>
      )}
      {catalogueWarning && (
        <div className="text-[11px] text-amber-500 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{catalogueWarning}</span>
        </div>
      )}

      {/* Filter Tabs & Model Selector */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="text-[11px] font-semibold text-premium-text">Model</label>
          <div className="flex items-center gap-1 flex-wrap">
            {(["all", "free", "quest", "paid"] as const).map((tab) => {
              const count = tab === "all" ? models.length : counts[tab];
              const active = modelFilter === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setModelFilter(tab)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold capitalize transition-colors cursor-pointer ${
                    active
                      ? "bg-premium-blue text-white"
                      : "bg-premium-surface border border-premium-border/60 text-premium-text/70 hover:text-premium-text"
                  }`}
                >
                  {tab} ({count})
                </button>
              );
            })}
          </div>
        </div>
        <select
          value={selectedModel.id}
          onChange={(e) => handleModelChange(e.target.value)}
          className="w-full bg-premium-surface border border-premium-border rounded-lg px-2.5 py-2 text-xs text-premium-text outline-none focus:border-premium-blue"
        >
          {filteredModels.length === 0 ? (
            <option value={POLLINATIONS_DEFAULT_MODEL}>Sana (Classic Free) — Free (1 img / 45s per IP)</option>
          ) : (
            filteredModels.map((m) => (
              <option key={m.id} value={m.id}>
                [{m.tier.toUpperCase()}] {m.title} — {m.priceLabel}
              </option>
            ))
          )}
        </select>
        <div className="flex items-center justify-between gap-2 text-[11px] text-premium-text/65 flex-wrap">
          <span className="font-mono text-[10px]">{selectedModel.id}</span>
          <span>{selectedModel.priceLabel}</span>
        </div>
      </div>

      {/* Paid / Quest Explicit Warning */}
      {!selectedModel.isVerifiedFree && (
        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-600 dark:text-amber-300 flex flex-col gap-1.5 text-[11px]">
          <div className="flex items-start gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              <strong>{selectedModel.title}</strong> is not free ({selectedModel.priceLabel}). Adi AI will never auto-select or auto-fallback to a paid model.
            </span>
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none text-premium-text">
            <input
              type="checkbox"
              checked={allowPaidConfirm}
              onChange={(e) => setAllowPaidConfirm(e.target.checked)}
              className="rounded border-premium-border"
            />
            <span>I confirm using my Pollinations {selectedModel.tier === "quest" ? "Quest/Pollen" : "paid"} balance for this model.</span>
          </label>
        </div>
      )}

      {/* Prompt */}
      <div className="flex flex-col gap-1">
        <label className="text-[11px] font-semibold text-premium-text">Prompt</label>
        <textarea
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            if (errorMsg) setErrorMsg(null);
          }}
          rows={2}
          placeholder="Describe the image you want to create..."
          className="w-full bg-premium-surface border border-premium-border rounded-lg px-3 py-2 text-xs text-premium-text placeholder:text-premium-text/45 outline-none focus:border-premium-blue resize-none"
        />
      </div>

      {/* Aspect Ratio + Resolution */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-premium-text">
            Aspect Ratio ({scaledDims.width}×{scaledDims.height})
          </label>
          <select
            value={aspectRatio}
            onChange={(e) => setAspectRatio(e.target.value)}
            className="w-full bg-premium-surface border border-premium-border rounded-lg px-2.5 py-2 text-xs text-premium-text outline-none focus:border-premium-blue"
          >
            {POLLINATIONS_ASPECT_RATIOS.map((preset) => (
              <option key={preset.ratio} value={preset.ratio}>
                {preset.label}
              </option>
            ))}
          </select>
        </div>

        {selectedModel.resolutions.length > 0 ? (
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold text-premium-text">Resolution</label>
            <select
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              className="w-full bg-premium-surface border border-premium-border rounded-lg px-2.5 py-2 text-xs text-premium-text outline-none focus:border-premium-blue"
            >
              <option value="">Default</option>
              {selectedModel.resolutions.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex flex-col justify-end text-[10px] text-premium-text/60 pb-1">
            {selectedModel.source === "classic"
              ? "Auto-scaled within 768×768 px max area (text-to-image only; watermark may appear)."
              : "Standard model resolution (no selectable tier)."}
          </div>
        )}
      </div>

      {/* Generate Button */}
      <button
        type="button"
        onClick={handleGenerate}
        disabled={isGenerating || retryCountdown > 0 || !prompt.trim()}
        className="w-full py-2.5 rounded-lg bg-premium-blue text-white font-semibold text-xs flex items-center justify-center gap-2 hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
      >
        {isGenerating ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{progressLabel || "Generating image..."}</span>
          </>
        ) : retryCountdown > 0 ? (
          <span>Cooldown active — retry in {retryCountdown}s</span>
        ) : (
          <>
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Generate Image ({selectedModel.source === "classic" ? "Free Sana" : selectedModel.title})</span>
          </>
        )}
      </button>

      {/* Error Box */}
      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-500 text-[11px] flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Preview + Download + Save */}
      {preview && (
        <div className="flex flex-col gap-2 p-2.5 rounded-xl bg-premium-surface border border-premium-border/70">
          <img
            src={preview.imageUrl}
            alt={preview.prompt}
            className="w-full max-h-[340px] object-contain rounded-lg bg-black/10"
          />
          <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] text-premium-text/70">
            <span>
              {preview.providerUsed} • {preview.width}×{preview.height} • {preview.aspectRatio}
            </span>
            {saveFeedback && (
              <span className="text-emerald-500 font-semibold flex items-center gap-1">
                <Check className="w-3 h-3" /> {saveFeedback}
              </span>
            )}
          </div>
          {preview.watermarkNotice && (
            <div className="text-[10px] text-premium-text/55">{preview.watermarkNotice}</div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="flex-1 py-2 rounded-lg border border-premium-border bg-black/5 dark:bg-white/5 hover:bg-premium-border/40 text-premium-text font-semibold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={handleSaveToGallery}
              className="flex-1 py-2 rounded-lg bg-premium-blue text-white font-semibold text-[11px] flex items-center justify-center gap-1.5 hover:opacity-90 cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Save to Gallery</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
