import React, { useState } from "react";
import {
  X,
  Smartphone,
  Trash2,
  Edit2,
  FolderOpen,
  Calendar,
  Layers,
  Search,
  Check,
  Maximize2,
  Minimize2,
  ArrowLeft,
} from "lucide-react";
import { CodexProject } from "../types/codex";
import { AdiApiKeysDashboard } from "./AdiApiKeysDashboard";

interface AuxiliaryScreenProps {
  type: "my_apps" | "android_apps" | "dashboard" | "docs" | "search" | "api_key";
  isOpen: boolean;
  onClose: () => void;
  projects: CodexProject[];
  onOpenProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  isDarkMode: boolean;
  onNewApp: () => void;
}

export const CodexAuxScreens: React.FC<AuxiliaryScreenProps> = ({
  type,
  isOpen,
  onClose,
  projects,
  onOpenProject,
  onDeleteProject,
  onRenameProject,
  isDarkMode,
  onNewApp,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isFullScreen, setIsFullScreen] = useState(true);

  if (!isOpen) return null;

  const mutedText = isDarkMode ? "text-slate-400" : "text-slate-600";
  const bodyText = isDarkMode ? "text-slate-300" : "text-slate-700";
  const headingText = isDarkMode ? "text-white" : "text-slate-900";
  const cardBg = isDarkMode
    ? "bg-slate-900/60 border-slate-800"
    : "bg-slate-50 border-slate-200";
  const iconBtnCls = isDarkMode
    ? "text-slate-400 hover:text-white hover:bg-slate-800"
    : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/70";

  const androidProjects = projects.filter((p) => p.framework === "Android");

  const filteredProjects = projects.filter((p) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.framework.toLowerCase().includes(q) ||
      (p.description && p.description.toLowerCase().includes(q))
    );
  });

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center ${
        isFullScreen ? "p-0" : "p-3 sm:p-4"
      } bg-black/75 backdrop-blur-md`}
    >
      <div
        className={`relative w-full ${
          isFullScreen ? "h-full rounded-none border-0" : "max-w-5xl max-h-[90vh] rounded-3xl border"
        } overflow-hidden shadow-2xl transition-all flex flex-col ${
          isDarkMode
            ? "bg-[#0c1020] border-slate-800 text-white"
            : "bg-white border-slate-200 text-slate-900"
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between px-4 sm:px-8 py-4 border-b shrink-0 ${
            isDarkMode ? "border-slate-800/80 bg-slate-900/40" : "border-slate-200 bg-slate-50/80"
          }`}
        >
          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              onClick={onClose}
              className={`p-2 rounded-xl transition-colors flex items-center gap-1.5 text-xs font-semibold ${iconBtnCls}`}
              title="Back to workspace"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Back</span>
            </button>
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-pink-500 flex items-center justify-center shadow-md shrink-0">
              <img src="/Codex.svg" className="w-5 h-5 object-contain" alt="Codex Logo" />
            </div>
            <div>
              <h2 className="text-lg font-bold">
                {type === "my_apps" && "My Apps"}
                {type === "android_apps" && "Android Apps"}
                {type === "dashboard" && "Adi Codex Dashboard"}
                {type === "docs" && "Adi Codex 2.0 Documentation"}
                {type === "search" && "Search Projects"}
                {type === "api_key" && "Adi API Keys"}
              </h2>
              <p className={`text-xs ${mutedText}`}>
                {type === "my_apps" && `${projects.length} saved projects in your workspace`}
                {type === "android_apps" && `${androidProjects.length} Android projects`}
                {type === "dashboard" && "Workspace telemetry and multi-framework runtime stats"}
                {type === "docs" && "Adapters, sandbox terminal, and agent loop reference"}
                {type === "search" && "Instant project & code discovery"}
                {type === "api_key" && "Create, manage, and securely access your Adi Astra AI models"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setIsFullScreen((prev) => !prev)}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${iconBtnCls}`}
              title={isFullScreen ? "Restore window" : "Full screen"}
            >
              {isFullScreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
            </button>
            <button
              onClick={onClose}
              className={`p-2 rounded-xl transition-colors ${iconBtnCls}`}
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div
          className={
            type === "api_key"
              ? "overflow-y-auto flex-1 w-full"
              : "p-4 sm:p-8 overflow-y-auto flex-1 space-y-4 max-w-7xl mx-auto w-full"
          }
        >
          {type === "my_apps" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between mb-2">
                <span className={`text-xs font-semibold uppercase tracking-wider ${mutedText}`}>
                  Projects ({projects.length})
                </span>
                <button
                  onClick={() => {
                    onClose();
                    onNewApp();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-pink-600 text-white text-xs font-bold shadow-md hover:opacity-90 transition-opacity"
                >
                  + New App
                </button>
              </div>

              {projects.length === 0 ? (
                <div className="text-center py-12 space-y-3">
                  <div
                    className={`w-12 h-12 mx-auto rounded-2xl border flex items-center justify-center ${
                      isDarkMode
                        ? "bg-slate-800/40 border-slate-700/50 text-slate-400"
                        : "bg-slate-100 border-slate-200 text-slate-500"
                    }`}
                  >
                    <Layers className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-semibold">No projects created yet</div>
                  <p className={`text-xs max-w-xs mx-auto ${mutedText}`}>
                    Create your first application using the prompt composer on the welcome screen.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                  {projects.map((p) => {
                    const isEditing = editingId === p.id;
                    const isConfirmingDelete = deleteConfirmId === p.id;

                    return (
                      <div
                        key={p.id}
                        className={`p-4 rounded-2xl border flex flex-col justify-between transition-all group ${cardBg}`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2 mb-2">
                            {isEditing ? (
                              <div className="flex items-center gap-1.5 w-full">
                                <input
                                  type="text"
                                  value={renameText}
                                  onChange={(e) => setRenameText(e.target.value)}
                                  className={`w-full px-2 py-1 text-xs rounded border font-semibold ${
                                    isDarkMode
                                      ? "bg-slate-950 border-slate-700 text-white"
                                      : "bg-white border-slate-300 text-slate-900"
                                  }`}
                                  autoFocus
                                />
                                <button
                                  onClick={() => {
                                    if (renameText.trim()) onRenameProject(p.id, renameText.trim());
                                    setEditingId(null);
                                  }}
                                  className="p-1 text-emerald-500 hover:text-emerald-400"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => setEditingId(null)}
                                  className={`p-1 ${mutedText}`}
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <h3 className={`font-bold text-sm tracking-tight truncate ${headingText}`}>
                                {p.name}
                              </h3>
                            )}
                            <span className="text-[10px] px-2 py-0.5 rounded-md font-semibold uppercase shrink-0 bg-blue-500/15 text-blue-500 border border-blue-500/20">
                              {p.detectedFramework || p.framework}
                            </span>
                          </div>

                          <p className={`text-xs line-clamp-2 mb-3 ${mutedText}`}>
                            {p.description || "No description provided."}
                          </p>
                        </div>

                        <div
                          className={`pt-2 border-t flex items-center justify-between text-xs ${
                            isDarkMode ? "border-slate-800/60 text-slate-400" : "border-slate-200 text-slate-600"
                          }`}
                        >
                          <span className="flex items-center gap-1 text-[11px]">
                            <Calendar className="w-3.5 h-3.5" />
                            {new Date(p.updatedAt).toLocaleDateString()}
                          </span>

                          <div className="flex items-center gap-1">
                            {isConfirmingDelete ? (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => {
                                    onDeleteProject(p.id);
                                    setDeleteConfirmId(null);
                                  }}
                                  className="px-2 py-1 bg-red-500 text-white text-[10px] font-bold rounded"
                                >
                                  Delete
                                </button>
                                <button
                                  onClick={() => setDeleteConfirmId(null)}
                                  className={`text-[10px] px-1 ${mutedText}`}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <>
                                <button
                                  onClick={() => {
                                    setEditingId(p.id);
                                    setRenameText(p.name);
                                  }}
                                  className={`p-1.5 rounded-lg ${iconBtnCls}`}
                                  title="Rename"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => setDeleteConfirmId(p.id)}
                                  className={`p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500 ${mutedText}`}
                                  title="Delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => {
                                    onOpenProject(p.id);
                                    onClose();
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs flex items-center gap-1 shadow transition-all ml-1"
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                  <span>Open</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {type === "android_apps" && (
            <div className="space-y-4">
              <div className={`p-4 rounded-2xl border ${cardBg}`}>
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className={`font-bold text-sm ${headingText}`}>
                      Android Jetpack Compose &amp; Gradle Workspace
                    </h3>
                    <p className={`text-xs ${mutedText}`}>
                      Export Android Studio projects, inspect Kotlin/XML sources, run Gradle builds, and view Android UI Design Previews.
                    </p>
                  </div>
                </div>
              </div>

              {androidProjects.length === 0 ? (
                <div className="text-center py-8 space-y-2">
                  <Smartphone className={`w-8 h-8 mx-auto ${mutedText}`} />
                  <div className="text-sm font-semibold">No Android projects found</div>
                  <p className={`text-xs ${mutedText}`}>
                    Select &quot;Build an Android App&quot; on the welcome screen to create one.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {androidProjects.map((p) => (
                    <div
                      key={p.id}
                      className={`p-4 rounded-2xl border flex items-center justify-between ${cardBg}`}
                    >
                      <div>
                        <div className="font-bold text-sm">{p.name}</div>
                        <div className={`text-xs ${mutedText}`}>
                          {Object.keys(p.files).length} Android source files
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          onOpenProject(p.id);
                          onClose();
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1 shadow"
                      >
                        <FolderOpen className="w-4 h-4" />
                        <span>Open Android App</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {type === "dashboard" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className={`p-3.5 rounded-2xl border ${cardBg}`}>
                  <div className={`text-xs mb-1 ${mutedText}`}>Total Projects</div>
                  <div className="text-2xl font-black text-blue-500">{projects.length}</div>
                </div>
                <div className={`p-3.5 rounded-2xl border ${cardBg}`}>
                  <div className={`text-xs mb-1 ${mutedText}`}>Generated Files</div>
                  <div className="text-2xl font-black text-purple-500">
                    {projects.reduce((acc, p) => acc + Object.keys(p.files).length, 0)}
                  </div>
                </div>
                <div className={`p-3.5 rounded-2xl border ${cardBg}`}>
                  <div className={`text-xs mb-1 ${mutedText}`}>Recorded Actions</div>
                  <div className="text-2xl font-black text-pink-500">
                    {projects.reduce((acc, p) => acc + (p.actions?.length || 0), 0)}
                  </div>
                </div>
                <div className={`p-3.5 rounded-2xl border ${cardBg}`}>
                  <div className={`text-xs mb-1 ${mutedText}`}>Default Engine</div>
                  <div className="text-sm font-bold text-emerald-500 truncate">Adi Codex 2.0</div>
                </div>
              </div>

              <div>
                <h4 className={`text-xs font-semibold uppercase tracking-wider mb-2 ${mutedText}`}>
                  Recent Activity Stream
                </h4>
                <div className="space-y-2">
                  {projects.slice(0, 5).map((p) => (
                    <div
                      key={p.id}
                      className={`p-3 rounded-xl border flex items-center justify-between text-xs ${cardBg}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        <span className="font-bold">{p.name}</span>
                        <span className={mutedText}>({p.detectedFramework || p.framework})</span>
                      </div>
                      <span className={`font-mono text-[10px] ${mutedText}`}>
                        {new Date(p.updatedAt).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {type === "docs" && (
            <div className={`space-y-4 text-xs leading-relaxed ${bodyText}`}>
              <div className={`p-4 rounded-2xl border ${cardBg}`}>
                <h3 className={`font-bold text-sm mb-1 ${headingText}`}>
                  Adi Codex 2.0 Multi-Framework Sandbox Architecture
                </h3>
                <p className={mutedText}>
                  Each project runs inside an isolated per-user sandbox with real dependency resolution, lint/typecheck verification, production builds, and live dev server previews.
                </p>
              </div>

              <div className="space-y-3">
                <div className="font-bold text-sm text-pink-500">1. Static HTML / CSS / JS / TS</div>
                <p>Served directly from the sandbox static server with on-the-fly TypeScript transpilation via esbuild.</p>

                <div className="font-bold text-sm text-blue-500">2. React + Vite Dev Server &amp; HMR</div>
                <p>Runs real Vite development server with WebSocket HMR, Tailwind CSS, npm package resolution, and TypeScript checking (`tsc --noEmit` + `vite build`).</p>

                <div className="font-bold text-sm text-purple-500">3. Next.js Full-Stack Server</div>
                <p>Supports genuine `next dev` and `next build` execution with App Router, Pages Router, `next/link`, `next/image`, `next/navigation`, and API Route Handlers.</p>

                <div className="font-bold text-sm text-cyan-500">4. XR Blocks Spatial Runtime</div>
                <p>Detects `xrblocks` (`xb.Script`, `xb.Options`, `xb.init`) and launches a Vite spatial sandbox backed by `xrblocks@^0.24.0` and `three@^0.186.0`.</p>

                <div className="font-bold text-sm text-emerald-500">5. Android Gradle &amp; UI Design Preview</div>
                <p>Generates full Gradle + Kotlin + Jetpack Compose projects, executes `./gradlew assembleDebug` when Android SDK/JDK/Gradle exist on the host, and offers an explicitly labeled Android UI Design Preview plus ZIP export.</p>

                <div className="font-bold text-sm text-amber-500">6. Python 3 &amp; Autonomous 23-Tool Loop</div>
                <p>Runs real `py_compile`, `unittest`/`pytest`, and supports 3 distinct agent modes: <strong>Default</strong> (build &amp; repair), <strong>Plan</strong> (read-only analysis + approval before edits), and <strong>Max</strong> (project indexing, tests, lint/typecheck/build, and extended auto-repair).</p>
              </div>
            </div>
          )}

          {type === "search" && (
            <div className="space-y-3">
              <div className="relative">
                <Search className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${mutedText}`} />
                <input
                  type="text"
                  placeholder="Search projects by name, framework, or description..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`w-full pl-10 pr-4 py-2.5 text-sm rounded-xl border ${
                    isDarkMode
                      ? "bg-slate-950 border-slate-800 text-white placeholder-slate-500"
                      : "bg-white border-slate-300 text-slate-900 placeholder-slate-400"
                  } focus:outline-none focus:border-pink-500`}
                  autoFocus
                />
              </div>

              <div className="space-y-2 pt-2">
                {filteredProjects.length === 0 ? (
                  <div className={`text-center py-8 text-xs ${mutedText}`}>No matching projects found.</div>
                ) : (
                  filteredProjects.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => {
                        onOpenProject(p.id);
                        onClose();
                      }}
                      className={`p-3.5 rounded-2xl border cursor-pointer transition-all flex items-center justify-between ${cardBg}`}
                    >
                      <div>
                        <div className="font-bold text-sm">{p.name}</div>
                        <div className={`text-xs ${mutedText}`}>
                          Framework: {p.detectedFramework || p.framework}
                        </div>
                      </div>
                      <FolderOpen className={`w-4 h-4 ${mutedText}`} />
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {type === "api_key" && (
            <AdiApiKeysDashboard isDarkMode={isDarkMode} projects={projects} />
          )}
        </div>
      </div>
    </div>
  );
};
