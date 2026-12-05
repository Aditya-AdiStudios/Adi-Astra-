import React, { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Loader2,
  Moon,
  PanelLeft,
  Redo2,
  Save,
  Share2,
  Sparkles,
  Sun,
  Undo2,
  X,
} from "lucide-react";
import type { ThreeDRenderMode } from "../../utils/threeDLoader";

export type SaveStatusState = "idle" | "unsaved" | "saving" | "saved" | "error";

interface StudioTopBarProps {
  projectName: string;
  onProjectNameChange: (name: string) => void;
  saveStatus: SaveStatusState;
  saveError?: string | null;
  onSave: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  renderMode: ThreeDRenderMode;
  onRenderModeChange: (mode: ThreeDRenderMode) => void;
  copilotOpen: boolean;
  onToggleCopilot: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  themeMode: "dark" | "light";
  onToggleTheme: () => void;
  hasModel: boolean;
  canShare: boolean;
  onShare: () => Promise<string | null>;
  onOpenExport: () => void;
  onClose: () => void;
  activeProviderLabel: string;
}

const RENDER_MODE_OPTIONS: Array<{ id: ThreeDRenderMode; label: string }> = [
  { id: "material", label: "Material" },
  { id: "solid", label: "Solid" },
  { id: "wireframe", label: "Wireframe" },
  { id: "rendered", label: "Rendered" },
  { id: "xray", label: "X-Ray" },
];

export function StudioTopBar({
  projectName,
  onProjectNameChange,
  saveStatus,
  saveError,
  onSave,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  renderMode,
  onRenderModeChange,
  copilotOpen,
  onToggleCopilot,
  sidebarOpen,
  onToggleSidebar,
  themeMode,
  onToggleTheme,
  hasModel,
  canShare,
  onShare,
  onOpenExport,
  onClose,
  activeProviderLabel,
}: StudioTopBarProps) {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(projectName);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareErr, setShareErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const commitName = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== projectName) {
      onProjectNameChange(trimmed);
    } else {
      setDraftName(projectName);
    }
    setEditingName(false);
  };

  const handleShareClick = async () => {
    if (!canShare) return;
    setShareOpen((v) => !v);
    if (!shareUrl && !sharing) {
      setSharing(true);
      setShareErr(null);
      try {
        const url = await onShare();
        setShareUrl(url);
      } catch (err: any) {
        setShareErr(err?.message || "Could not create share link.");
      } finally {
        setSharing(false);
      }
    }
  };

  const handleCopyShare = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <header className="h-14 shrink-0 px-3 lg:px-4 border-b border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0a0f1c] text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2 z-30">
      {/* Left: Brand + Sidebar Toggle + Project Name + Save Status */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
          title={sidebarOpen ? "Collapse Workspace Sidebar" : "Expand Workspace Sidebar"}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {/* Adi AI Brand Mark */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#0f296e] via-[#2563eb] to-[#ec4899] p-[1.5px] shrink-0 shadow-sm">
            <div className="w-full h-full rounded-[6.5px] bg-white dark:bg-[#090e1a] flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" aria-hidden="true">
                <path
                  d="M12 2.5L20 7v10l-8 4.5L4 17V7l8-4.5z"
                  stroke="url(#astraLogoGrad)"
                  strokeWidth="1.9"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 2.5v9.5m0 0l8-5m-8 5L4 7"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <circle cx="12" cy="12" r="1.8" fill="#fbbf24" />
                <defs>
                  <linearGradient id="astraLogoGrad" x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#38bdf8" />
                    <stop offset="0.55" stopColor="#3b82f6" />
                    <stop offset="1" stopColor="#ec4899" />
                  </linearGradient>
                </defs>
              </svg>
            </div>
          </div>
          <div className="hidden sm:flex flex-col leading-none">
            <span className="text-xs font-bold tracking-tight bg-gradient-to-r from-blue-600 via-cyan-500 to-pink-500 dark:from-cyan-300 dark:via-blue-400 dark:to-pink-400 bg-clip-text text-transparent whitespace-nowrap">
              Adi Astra 3D Ultra
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap mt-0.5">
              {activeProviderLabel}
            </span>
          </div>
        </div>

        <span className="hidden md:inline text-slate-300 dark:text-slate-700 select-none">/</span>

        {/* Editable Project Name */}
        <div className="min-w-0 max-w-[160px] sm:max-w-[230px]">
          {editingName ? (
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitName();
                if (e.key === "Escape") {
                  setDraftName(projectName);
                  setEditingName(false);
                }
              }}
              autoFocus
              className="w-full px-2 py-1 rounded-md text-xs font-semibold bg-slate-100 dark:bg-slate-900 border border-cyan-500 outline-none text-slate-900 dark:text-slate-100"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftName(projectName);
                setEditingName(true);
              }}
              className="truncate max-w-full px-2 py-1 rounded-md text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition-colors cursor-pointer text-left"
              title="Click to rename project"
            >
              {projectName}
            </button>
          )}
        </div>

        {/* Save button + real status */}
        <button
          type="button"
          onClick={onSave}
          disabled={saveStatus === "saving"}
          className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            saveStatus === "error"
              ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300"
              : saveStatus === "unsaved"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
              : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          }`}
          title={saveError || "Save edited 3D scene & project state"}
        >
          {saveStatus === "saving" ? (
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          ) : (
            <Save className="w-3 h-3 shrink-0" />
          )}
          <span>
            {saveStatus === "saving"
              ? "Saving…"
              : saveStatus === "saved"
              ? "Saved"
              : saveStatus === "error"
              ? "Save failed"
              : saveStatus === "unsaved"
              ? "Save *"
              : "Save"}
          </span>
        </button>
      </div>

      {/* Center: Undo/Redo + Render Display Modes (Desktop) */}
      <div className="hidden lg:flex items-center gap-2">
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
          {RENDER_MODE_OPTIONS.map((m) => {
            const active = renderMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onRenderModeChange(m.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? "bg-gradient-to-r from-blue-600 to-cyan-500 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Copilot, Theme, Share, Export, Close */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleCopilot}
          className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            copilotOpen
              ? "border-pink-500/50 bg-gradient-to-r from-blue-600/15 via-cyan-500/15 to-pink-500/15 text-blue-700 dark:text-cyan-300"
              : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
          }`}
          title="Open Astra AI Copilot"
        >
          <Sparkles className="w-3.5 h-3.5 text-pink-500 dark:text-cyan-400 shrink-0" />
          <span className="hidden xl:inline">Astra Copilot</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
          title={themeMode === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme"}
          aria-label={themeMode === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme"}
        >
          {themeMode === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-600" />}
        </button>

        {/* Share Link Popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => void handleShareClick()}
            disabled={!canShare}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title={canShare ? "Create shareable 3D model link" : "Generate or select a saved model to share"}
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">Share</span>
          </button>

          {shareOpen && (
            <div className="absolute right-0 top-full mt-2 w-72 rounded-xl bg-white dark:bg-[#0f1628] border border-slate-200 dark:border-slate-700 shadow-2xl p-3 z-50 text-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">Share 3D Scene</span>
                <button
                  type="button"
                  onClick={() => setShareOpen(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {sharing ? (
                <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 py-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Generating signed share link…</span>
                </div>
              ) : shareErr ? (
                <p className="text-rose-500 text-[11px]">{shareErr}</p>
              ) : shareUrl ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="flex-1 px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyShare()}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
                    >
                      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copied ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Anyone with this signed token link can inspect and download this 3D asset for 7 days.
                  </p>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenExport}
          disabled={!hasModel}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 via-cyan-500 to-blue-600 hover:brightness-110 disabled:opacity-40 text-white text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
          title="Open Export Studio"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Export</span>
        </button>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
          title="Close Studio"
          aria-label="Close Studio"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
