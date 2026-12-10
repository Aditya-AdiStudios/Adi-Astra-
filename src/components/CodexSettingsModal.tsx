import React, { useState } from "react";
import {
  X,
  Palette,
  Cpu,
  Layers,
  Share2,
  History,
  Key,
  ChevronRight,
  Check,
  Sun,
  Moon,
  Laptop,
  Copy,
  Eye,
  EyeOff,
  Trash2,
  Plus,
  RotateCcw,
  Lock,
  Globe,
  Maximize2,
  Minimize2,
  ArrowLeft,
} from "lucide-react";
import {
  CodexTheme,
  CodexModelName,
  CodexFramework,
  CodexProject,
  CODEX_MODEL_MAPPINGS,
  CodexVersion,
  normalizeCodexModelName,
} from "../types/codex";
import { CodexUserSettings } from "../services/codexStorage";

interface CodexSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: CodexUserSettings;
  onUpdateSettings: (newSettings: Partial<CodexUserSettings>) => void;
  activeProject: CodexProject | null;
  onUpdateProject?: (updated: Partial<CodexProject>) => void;
  onRestoreVersion?: (version: CodexVersion) => void;
  isDarkMode: boolean;
}

type SettingsSection = "main" | "appearance" | "models" | "framework" | "share" | "versions" | "secret";

export const CodexSettingsModal: React.FC<CodexSettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  activeProject,
  onUpdateProject,
  onRestoreVersion,
  isDarkMode,
}) => {
  const [activeSection, setActiveSection] = useState<SettingsSection>("main");
  const [copiedShare, setCopiedShare] = useState(false);
  const [newSecretKey, setNewSecretKey] = useState("");
  const [newSecretVal, setNewSecretVal] = useState("");
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>({});
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(true);

  if (!isOpen) return null;

  const hasProject = Boolean(activeProject);
  const normalizedModel = normalizeCodexModelName(settings.model);
  const modelOptions = Object.keys(CODEX_MODEL_MAPPINGS) as CodexModelName[];

  const frameworkOptions: CodexFramework[] = [
    "Auto",
    "HTML",
    "React",
    "Next.js",
    "Vue",
    "Angular",
    "TypeScript",
    "Node.js",
    "XR Blocks",
    "Android",
    "Flutter",
    "Python",
  ];

  const mutedText = isDarkMode ? "text-slate-400" : "text-slate-600";
  const cardCls = isDarkMode
    ? "bg-slate-900/60 border-slate-800 hover:bg-slate-800/60 text-white"
    : "bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-900";

  const handleCopyShareLink = () => {
    if (!activeProject) return;
    const url = `${window.location.origin}?codex_project=${activeProject.id}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    });
  };

  const handleAddSecret = () => {
    if (!newSecretKey.trim() || !newSecretVal.trim() || !activeProject) return;
    const updated = {
      ...(activeProject.secrets || {}),
      [newSecretKey.trim().toUpperCase()]: newSecretVal.trim(),
    };
    onUpdateProject?.({ secrets: updated });
    setNewSecretKey("");
    setNewSecretVal("");
  };

  const handleDeleteSecret = (key: string) => {
    if (!activeProject) return;
    const updated = { ...(activeProject.secrets || {}) };
    delete updated[key];
    onUpdateProject?.({ secrets: updated });
  };

  const toggleSecretVisibility = (key: string) => {
    setVisibleSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center ${
        isFullScreen ? "p-0" : "p-3 sm:p-4"
      } bg-black/75 backdrop-blur-md`}
    >
      <div
        className={`relative w-full ${
          isFullScreen ? "h-full rounded-none border-0" : "max-w-4xl max-h-[90vh] rounded-3xl border"
        } overflow-hidden shadow-2xl transition-all flex flex-col ${
          isDarkMode
            ? "bg-[#0c1020] border-slate-800 text-white"
            : "bg-white border-slate-200 text-slate-900"
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between px-6 py-4 border-b shrink-0 ${
            isDarkMode ? "border-slate-800/80 bg-slate-900/40" : "border-slate-200 bg-slate-50/80"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {activeSection !== "main" && (
              <button
                onClick={() => setActiveSection("main")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors mr-1 cursor-pointer ${
                  isDarkMode
                    ? "bg-slate-800 hover:bg-slate-700 text-slate-200"
                    : "bg-slate-200/80 hover:bg-slate-200 text-slate-800"
                }`}
                title="Back to Settings"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Settings</span>
              </button>
            )}
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-pink-500 flex items-center justify-center shadow-md shrink-0">
              <img src="/Codex.svg" className="w-5 h-5 object-contain" alt="Codex Logo" />
            </div>
            <div>
              <h2 className="text-lg font-bold">
                {activeSection === "main" && "Settings"}
                {activeSection === "appearance" && "Appearance"}
                {activeSection === "models" && "Models"}
                {activeSection === "framework" && "Framework"}
                {activeSection === "share" && "Share Project"}
                {activeSection === "versions" && "Version History"}
                {activeSection === "secret" && "Project Secrets"}
              </h2>
              <p className={`text-xs ${mutedText}`}>
                {activeSection === "main" ? "Configure your Adi Codex 2.0 workspace" : "Adi Codex"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setIsFullScreen((prev) => !prev)}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                isDarkMode
                  ? "text-slate-400 hover:text-white hover:bg-slate-800"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
              }`}
              title={isFullScreen ? "Restore window" : "Full screen"}
            >
              {isFullScreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
            </button>
            <button
              onClick={onClose}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                isDarkMode
                  ? "text-slate-400 hover:text-white hover:bg-slate-800"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
              }`}
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-8 flex-1 overflow-y-auto space-y-4">
          {activeSection === "main" && (
            <div className="max-w-4xl mx-auto w-full space-y-4">
              <div className={`text-xs font-semibold uppercase tracking-wider px-2 py-1 ${mutedText}`}>
                Workspace Preferences
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <button
                  onClick={() => setActiveSection("appearance")}
                  className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all ${cardCls}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
                      <Palette className="w-5 h-5" />
                    </div>
                    <div className="text-left">
                      <div className="font-semibold text-sm">Appearance</div>
                      <div className={`text-xs capitalize ${mutedText}`}>Theme: {settings.theme}</div>
                    </div>
                  </div>
                  <ChevronRight className={`w-5 h-5 ${mutedText}`} />
                </button>

                <button
                  onClick={() => setActiveSection("models")}
                  className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all ${cardCls}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center">
                      <Cpu className="w-5 h-5" />
                    </div>
                    <div className="text-left">
                      <div className="font-semibold text-sm">Models</div>
                      <div className={`text-xs ${mutedText}`}>{normalizedModel}</div>
                    </div>
                  </div>
                  <ChevronRight className={`w-5 h-5 ${mutedText}`} />
                </button>

                {!hasProject && (
                  <button
                    onClick={() => setActiveSection("framework")}
                    className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all ${cardCls}`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-pink-500/10 text-pink-500 flex items-center justify-center">
                        <Layers className="w-5 h-5" />
                      </div>
                      <div className="text-left">
                        <div className="font-semibold text-sm">Framework</div>
                        <div className={`text-xs ${mutedText}`}>
                          Initial Framework: {settings.defaultFramework}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className={`w-5 h-5 ${mutedText}`} />
                  </button>
                )}
              </div>

              {hasProject && activeProject && (
                <div className="pt-3 space-y-3">
                  <div className={`text-xs font-semibold uppercase tracking-wider px-2 py-1 ${mutedText}`}>
                    Project Settings ({activeProject.name})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <button
                      onClick={() => setActiveSection("share")}
                      className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${cardCls}`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-500 flex items-center justify-center">
                          <Share2 className="w-5 h-5" />
                        </div>
                        <div className="text-left">
                          <div className="font-semibold text-sm">Share</div>
                          <div className={`text-xs ${mutedText}`}>
                            {activeProject.isPublic ? "Public Access Enabled" : "Private Link Only"}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className={`w-5 h-5 ${mutedText}`} />
                    </button>

                    <button
                      onClick={() => setActiveSection("versions")}
                      className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${cardCls}`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center">
                          <History className="w-5 h-5" />
                        </div>
                        <div className="text-left">
                          <div className="font-semibold text-sm">Versions</div>
                          <div className={`text-xs ${mutedText}`}>
                            {activeProject.versions?.length || 1} saved versions
                          </div>
                        </div>
                      </div>
                      <ChevronRight className={`w-5 h-5 ${mutedText}`} />
                    </button>

                    <button
                      onClick={() => setActiveSection("secret")}
                      className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${cardCls}`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
                          <Key className="w-5 h-5" />
                        </div>
                        <div className="text-left">
                          <div className="font-semibold text-sm">Secret</div>
                          <div className={`text-xs ${mutedText}`}>
                            {Object.keys(activeProject.secrets || {}).length} sandbox env variables
                          </div>
                        </div>
                      </div>
                      <ChevronRight className={`w-5 h-5 ${mutedText}`} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeSection === "appearance" && (
            <div className="max-w-3xl mx-auto w-full space-y-3">
              {(["light", "dark", "system"] as CodexTheme[]).map((thm) => {
                const isSelected = settings.theme === thm;
                return (
                  <button
                    key={thm}
                    onClick={() => onUpdateSettings({ theme: thm })}
                    className={`w-full flex items-center justify-between p-4 rounded-2xl border transition-all cursor-pointer ${
                      isSelected ? "border-pink-500 bg-pink-500/10" : cardCls
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-slate-500/10 flex items-center justify-center">
                        {thm === "light" && <Sun className="w-5 h-5 text-amber-500" />}
                        {thm === "dark" && <Moon className="w-5 h-5 text-indigo-400" />}
                        {thm === "system" && <Laptop className="w-5 h-5 text-cyan-500" />}
                      </div>
                      <div className="text-left">
                        <div className="font-semibold text-sm capitalize">{thm}</div>
                        <div className={`text-xs ${mutedText}`}>
                          {thm === "light" && "Clean white background with crisp contrast"}
                          {thm === "dark" && "Deep space dark background"}
                          {thm === "system" && "Follows operating system preference"}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                        isSelected ? "border-pink-500 bg-pink-500" : "border-slate-500"
                      }`}
                    >
                      {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {activeSection === "models" && (
            <div className="max-w-3xl mx-auto w-full space-y-2.5">
              <p className={`text-xs mb-2 ${mutedText}`}>
                Select your Adi Codex AI engine. Primary routing, thinking level, and automatic fallbacks (including your custom Primary, Fallback 1 &amp; Fallback 2 Gemini API keys if added in Adi Engine Settings) are managed automatically.
              </p>
              {modelOptions.map((mName) => {
                const info = CODEX_MODEL_MAPPINGS[mName];
                const isSelected = normalizedModel === mName;
                return (
                  <button
                    key={mName}
                    onClick={() => onUpdateSettings({ model: mName })}
                    className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${
                      isSelected ? "border-purple-500 bg-purple-500/10 shadow-lg shadow-purple-500/10" : cardCls
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center shrink-0">
                        <Cpu className="w-5 h-5" />
                      </div>
                      <div className="text-left">
                        <div className="font-bold text-sm flex items-center gap-2 flex-wrap">
                          <span>{mName}</span>
                          <code
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              isDarkMode ? "bg-slate-800 text-blue-300" : "bg-slate-200/80 text-blue-800"
                            }`}
                          >
                            {info.publicId}
                          </code>
                          {info.thinkingMode !== "none" && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-pink-500/15 text-pink-500 font-semibold capitalize">
                              {info.thinkingMode === "very_high"
                                ? "XHigh thinking"
                                : `${info.thinkingMode.replace("_", " ")} thinking`}
                            </span>
                          )}
                        </div>
                        <div className={`text-xs leading-snug mt-0.5 ${mutedText}`}>{info.description}</div>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ml-2 ${
                        isSelected ? "border-purple-500 bg-purple-500" : "border-slate-500"
                      }`}
                    >
                      {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {activeSection === "framework" && !hasProject && (
            <div className="max-w-3xl mx-auto w-full space-y-2">
              <p className={`text-xs mb-2 ${mutedText}`}>
                Choose the default framework adapter for new applications.
              </p>
              {frameworkOptions.map((fw) => {
                const isSelected = settings.defaultFramework === fw;
                return (
                  <button
                    key={fw}
                    onClick={() => onUpdateSettings({ defaultFramework: fw })}
                    className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all ${
                      isSelected ? "border-blue-500 bg-blue-500/10" : cardCls
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center font-bold text-xs">
                        {fw.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="text-left">
                        <div className="font-semibold text-sm">{fw === "Auto" ? "Auto (Recommended)" : fw}</div>
                        <div className={`text-xs ${mutedText}`}>
                          {fw === "Auto" && "Automatically selects and scaffolds the best framework for your prompt & files"}
                          {fw === "HTML" && "Single-file or multi-file HTML / CSS / JavaScript sandbox"}
                          {fw === "React" && "Genuine Vite + React + TypeScript dev server & HMR"}
                          {fw === "Next.js" && "Genuine Next.js App & Pages Router server runtime"}
                          {fw === "Vue" && "Genuine Vite + Vue 3 SFCs + TypeScript dev server & HMR"}
                          {fw === "Angular" && "Angular 19 TypeScript components, templates & Vite JIT runtime"}
                          {fw === "TypeScript" && "Standalone TypeScript + Vite bundler & typechecker"}
                          {fw === "Node.js" && "Node.js Express / backend server & CLI runtime"}
                          {fw === "XR Blocks" && "Spatial xrblocks@^0.24.0 + Three.js 3D WebXR adapter"}
                          {fw === "Android" && "Kotlin / Jetpack Compose + Gradle + UI Design Preview"}
                          {fw === "Flutter" && "Flutter / Dart Material 3 mobile workspace & UI Preview"}
                          {fw === "Python" && "Clean Python 3 application & data analysis workspace"}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                        isSelected ? "border-blue-500 bg-blue-500" : "border-slate-500"
                      }`}
                    >
                      {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {activeSection === "share" && activeProject && (
            <div className="max-w-3xl mx-auto w-full space-y-4">
              <div
                className={`p-4 rounded-2xl border ${
                  isDarkMode ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    {activeProject.isPublic ? (
                      <Globe className="w-5 h-5 text-emerald-500" />
                    ) : (
                      <Lock className="w-5 h-5 text-amber-500" />
                    )}
                    <span className="font-bold text-sm">
                      {activeProject.isPublic ? "Public Access" : "Private Restricted Link"}
                    </span>
                  </div>
                  <button
                    onClick={() => onUpdateProject?.({ isPublic: !activeProject.isPublic })}
                    className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${
                      activeProject.isPublic
                        ? "bg-emerald-500/20 text-emerald-500 border-emerald-500/30"
                        : isDarkMode
                        ? "bg-slate-800 text-slate-300 border-slate-700"
                        : "bg-slate-200 text-slate-700 border-slate-300"
                    }`}
                  >
                    {activeProject.isPublic ? "Make Private" : "Make Public"}
                  </button>
                </div>
                <p className={`text-xs leading-relaxed mb-4 ${mutedText}`}>
                  {activeProject.isPublic
                    ? "Anyone with the link can view this project preview."
                    : "Private sandboxes restrict cross-user preview and file access (HTTP 403)."}
                </p>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={`${window.location.origin}?codex_project=${activeProject.id}`}
                    className={`w-full px-3.5 py-2 text-xs rounded-xl border font-mono ${
                      isDarkMode
                        ? "bg-slate-950 border-slate-800 text-slate-300"
                        : "bg-white border-slate-300 text-slate-800"
                    }`}
                  />
                  <button
                    onClick={handleCopyShareLink}
                    className="p-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white shrink-0 font-medium text-xs flex items-center gap-1 shadow-md transition-all active:scale-95"
                  >
                    {copiedShare ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedShare ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeSection === "versions" && activeProject && (
            <div className="max-w-3xl mx-auto w-full space-y-3">
              <p className={`text-xs mb-2 ${mutedText}`}>
                Restore earlier project snapshots. Restoring syncs the workspace files immediately.
              </p>
              {activeProject.versions?.map((ver, idx) => (
                <div
                  key={ver.id}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between transition-all ${
                    isDarkMode ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <div>
                    <div className="font-bold text-sm flex items-center gap-2">
                      <span>Version {activeProject.versions.length - idx}</span>
                      {idx === 0 && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-500 border border-emerald-500/30">
                          Current
                        </span>
                      )}
                    </div>
                    <div className={`text-xs ${mutedText}`}>{new Date(ver.timestamp).toLocaleString()}</div>
                    <div className={`text-xs mt-1 font-medium ${isDarkMode ? "text-slate-300" : "text-slate-700"}`}>
                      {ver.summary}
                    </div>
                  </div>

                  {idx !== 0 && (
                    <div>
                      {confirmRestoreId === ver.id ? (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              onRestoreVersion?.(ver);
                              setConfirmRestoreId(null);
                            }}
                            className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold rounded-lg shadow cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            onClick={() => setConfirmRestoreId(null)}
                            className={`text-xs cursor-pointer ${mutedText}`}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmRestoreId(ver.id)}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1 transition-all cursor-pointer ${
                            isDarkMode
                              ? "border-slate-700 hover:bg-slate-800 text-slate-300"
                              : "border-slate-300 hover:bg-slate-200 text-slate-700"
                          }`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {activeSection === "secret" && activeProject && (
            <div className="max-w-3xl mx-auto w-full space-y-4">
              <p className={`text-xs ${mutedText}`}>
                Per-project environment variables written securely into the project sandbox&apos;s `.env.local` file (0600 permissions).
              </p>

              <div
                className={`p-3.5 rounded-2xl border space-y-2.5 ${
                  isDarkMode ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
                }`}
              >
                <div className="text-xs font-semibold">Add New Secret</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="KEY_NAME (e.g. PUBLIC_FEATURE_FLAG)"
                    value={newSecretKey}
                    onChange={(e) => setNewSecretKey(e.target.value)}
                    className={`px-3 py-2 text-xs rounded-xl border font-mono uppercase ${
                      isDarkMode
                        ? "bg-slate-950 border-slate-800 text-white"
                        : "bg-white border-slate-300 text-slate-900"
                    }`}
                  />
                  <input
                    type="password"
                    placeholder="Secret value"
                    value={newSecretVal}
                    onChange={(e) => setNewSecretVal(e.target.value)}
                    className={`px-3 py-2 text-xs rounded-xl border font-mono ${
                      isDarkMode
                        ? "bg-slate-950 border-slate-800 text-white"
                        : "bg-white border-slate-300 text-slate-900"
                    }`}
                  />
                </div>
                <button
                  onClick={handleAddSecret}
                  disabled={!newSecretKey.trim() || !newSecretVal.trim()}
                  className="w-full py-2 bg-gradient-to-r from-blue-600 to-pink-600 hover:from-blue-500 hover:to-pink-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Save Secret</span>
                </button>
              </div>

              <div className="space-y-2">
                {Object.entries(activeProject.secrets || {}).length === 0 ? (
                  <div className={`text-center py-6 text-xs ${mutedText}`}>
                    No secrets configured for this project.
                  </div>
                ) : (
                  Object.entries(activeProject.secrets || {}).map(([k, v]) => (
                    <div
                      key={k}
                      className={`p-3 rounded-2xl border flex items-center justify-between ${
                        isDarkMode ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-mono text-xs font-bold text-pink-500">{k}</div>
                        <div className={`font-mono text-xs truncate ${mutedText}`}>
                          {visibleSecrets[k] ? v : "••••••••••••••••"}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => toggleSecretVisibility(k)}
                          className={`p-1.5 rounded-lg hover:bg-slate-500/10 ${mutedText}`}
                          title="Toggle visibility"
                        >
                          {visibleSecrets[k] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                        <button
                          onClick={() => handleDeleteSecret(k)}
                          className={`p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500 ${mutedText}`}
                          title="Delete secret"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
