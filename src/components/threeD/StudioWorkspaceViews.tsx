import React, { useState } from "react";
import {
  Box,
  CheckCircle2,
  Copy,
  Edit3,
  FolderKanban,
  FolderPlus,
  Layers,
  Palette,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  MATERIAL_LIBRARY_PRESETS,
  type MaterialPresetDefinition,
  STUDIO_TEMPLATES,
  type StudioTemplateDefinition,
  type StoredThreeDModel,
  type ThreeDCapabilitiesResponse,
  type ThreeDProjectRecord,
  type ThreeDSceneSettings,
} from "../../services/threeDGeneration";
import type { StudioNavSection } from "./StudioSidebar";

interface StudioWorkspaceViewsProps {
  section: Exclude<StudioNavSection, "viewport">;
  onReturnToViewport: () => void;
  projects: ThreeDProjectRecord[];
  activeProjectId: string | null;
  onCreateProject: (name?: string, folder?: string) => void;
  onOpenProject: (project: ThreeDProjectRecord) => void;
  onRenameProject: (projectId: string, name: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  savedModels: StoredThreeDModel[];
  sessionHistory: StoredThreeDModel[];
  onLoadModel: (model: StoredThreeDModel) => void;
  onRenameModel: (modelId: string, title: string) => void;
  onDuplicateModel: (modelId: string) => void;
  onDeleteModel: (modelId: string) => void;
  onApplyMaterialPreset: (preset: MaterialPresetDefinition) => void;
  hasSelectedObject: boolean;
  selectedObjectName?: string | null;
  hasActiveModel: boolean;
  onLaunchTemplate: (tpl: StudioTemplateDefinition, autoGenerate: boolean) => void;
  onImportLocalMeshFile: (file: File) => void;
  capabilities: ThreeDCapabilitiesResponse | null;
  themeMode: "dark" | "light";
  onToggleTheme: () => void;
  sceneSettings: ThreeDSceneSettings;
  onUpdateSceneSettings: (patch: Partial<ThreeDSceneSettings>) => void;
}

export function StudioWorkspaceViews({
  section,
  onReturnToViewport,
  projects,
  activeProjectId,
  onCreateProject,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  savedModels,
  sessionHistory,
  onLoadModel,
  onRenameModel,
  onDuplicateModel,
  onDeleteModel,
  onApplyMaterialPreset,
  hasSelectedObject,
  selectedObjectName,
  hasActiveModel,
  onLaunchTemplate,
  onImportLocalMeshFile,
  capabilities,
  themeMode,
  onToggleTheme,
  sceneSettings,
  onUpdateSceneSettings,
}: StudioWorkspaceViewsProps) {
  const [newProjName, setNewProjName] = useState("");
  const [newProjFolder, setNewProjFolder] = useState("General");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [matFilter, setMatFilter] = useState<string>("All");
  const [folderFilter, setFolderFilter] = useState<string>("All");

  const headerBar = (title: string, subtitle: string) => (
    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
      <div>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">{title}</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
      </div>
      <button
        type="button"
        onClick={onReturnToViewport}
        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
      >
        Back to 3D Viewport
      </button>
    </div>
  );

  if (section === "home") {
    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-6 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
        {/* Hero */}
        <div className="rounded-2xl p-5 lg:p-6 border border-blue-500/25 bg-gradient-to-br from-[#0f172a] via-[#0c1b3a] to-[#1e1030] text-white shadow-lg">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-xl">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Adi Astra 3D Ultra · AI Creation Workspace
              </div>
              <h1 className="text-xl lg:text-2xl font-bold tracking-tight">
                Build, inspect, and sculpt multi-part PBR 3D models
              </h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                Orchestrated by Gemini 3D Planner, procedural geometry tools, semantic validation, and cloud 3D synthesis.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onCreateProject()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 font-bold text-xs cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>New 3D Project</span>
              </button>
              <button
                type="button"
                onClick={onReturnToViewport}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-xs cursor-pointer whitespace-nowrap"
              >
                <Box className="w-4 h-4" />
                <span>Open Viewport</span>
              </button>
            </div>
          </div>
        </div>

        {/* Quick Start Templates */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Quick-Start Engineering Templates
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {STUDIO_TEMPLATES.slice(0, 4).map((tpl) => (
              <div
                key={tpl.id}
                className="rounded-xl p-3.5 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: tpl.accentHex }}>
                    {tpl.category}
                  </div>
                  <div className="text-xs font-bold mt-1">{tpl.title}</div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                    {tpl.summary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onLaunchTemplate(tpl, true)}
                  className="w-full py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  <span>Generate Now</span>
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Recent Saved Models */}
        <section className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Recent 3D Models ({savedModels.length})
          </h3>
          {savedModels.length === 0 ? (
            <div className="rounded-xl p-6 border border-dashed border-slate-300 dark:border-slate-800 text-center text-xs text-slate-500">
              No saved 3D models yet. Generate one from the bottom AI dock or pick a template above.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {savedModels.slice(0, 6).map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl p-3.5 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{m.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {m.provider} · {m.format.toUpperCase()} · {m.faceCount ? `${m.faceCount.toLocaleString()} tris` : "Ready"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onLoadModel(m)}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-blue-700 dark:text-cyan-300 text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    Open
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  if (section === "projects") {
    const folders = ["All", ...Array.from(new Set(projects.map((p) => p.folder || "General")))];
    const visibleProjects =
      folderFilter === "All"
        ? projects
        : projects.filter((p) => (p.folder || "General") === folderFilter);

    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-5 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
        {headerBar("My 3D Projects", "Organize multi-model workspaces, camera setups, and saved scenes.")}

        <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800">
          <input
            type="text"
            value={newProjName}
            onChange={(e) => setNewProjName(e.target.value)}
            placeholder="New project name..."
            className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-cyan-500"
          />
          <input
            type="text"
            value={newProjFolder}
            onChange={(e) => setNewProjFolder(e.target.value)}
            placeholder="Folder"
            className="w-32 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-cyan-500"
          />
          <button
            type="button"
            onClick={() => {
              onCreateProject(newProjName.trim() || undefined, newProjFolder.trim() || "General");
              setNewProjName("");
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Create Project</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {folders.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFolderFilter(f)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                folderFilter === f
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {visibleProjects.map((proj) => {
            const isActive = proj.id === activeProjectId;
            return (
              <div
                key={proj.id}
                className={`rounded-xl p-4 bg-white dark:bg-[#0e1526] border space-y-3 ${
                  isActive
                    ? "border-cyan-500 ring-1 ring-cyan-500/30"
                    : "border-slate-200 dark:border-slate-800"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <FolderKanban className="w-3 h-3 text-cyan-500" />
                      <span>{proj.folder || "General"}</span>
                    </div>
                    {editingId === proj.id ? (
                      <input
                        type="text"
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onBlur={() => {
                          if (editingText.trim()) onRenameProject(proj.id, editingText.trim());
                          setEditingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            if (editingText.trim()) onRenameProject(proj.id, editingText.trim());
                            setEditingId(null);
                          }
                        }}
                        autoFocus
                        className="mt-1 w-full px-2 py-1 rounded bg-slate-100 dark:bg-slate-900 border border-cyan-500 text-xs font-bold outline-none"
                      />
                    ) : (
                      <div className="text-sm font-bold truncate mt-0.5">{proj.name}</div>
                    )}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {proj.modelIds.length} model(s) · Updated {new Date(proj.updatedAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600/12 dark:bg-cyan-500/15 text-blue-700 dark:text-cyan-300 text-[11px] font-semibold cursor-pointer"
                  >
                    {isActive ? "Active Project" : "Open Project"}
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(proj.id);
                        setEditingText(proj.name);
                      }}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      title="Rename"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateProject(proj.id)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      title="Duplicate"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 cursor-pointer"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (section === "models" || section === "history") {
    const list = section === "models" ? savedModels : sessionHistory;
    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-5 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
        {headerBar(
          section === "models" ? "My 3D Models" : "Generation History",
          section === "models"
            ? "Saved GLB assemblies persisted to your Adi Astra 3D Library."
            : "Chronological timeline of generated and edited 3D assets."
        )}

        {list.length === 0 ? (
          <div className="rounded-xl p-8 border border-dashed border-slate-300 dark:border-slate-800 text-center text-xs text-slate-500">
            No models recorded yet. Generate a 3D asset below to populate your library.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {list.map((m) => (
              <div
                key={m.id}
                className="rounded-xl p-4 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  {editingId === m.id ? (
                    <input
                      type="text"
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      onBlur={() => {
                        if (editingText.trim()) onRenameModel(m.id, editingText.trim());
                        setEditingId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          if (editingText.trim()) onRenameModel(m.id, editingText.trim());
                          setEditingId(null);
                        }
                      }}
                      autoFocus
                      className="w-full px-2 py-1 rounded bg-slate-100 dark:bg-slate-900 border border-cyan-500 text-xs font-bold outline-none"
                    />
                  ) : (
                    <div className="text-sm font-bold truncate">{m.title}</div>
                  )}
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">{m.prompt}</p>
                  <div className="text-[10px] text-slate-400 pt-1 tabular-nums">
                    {m.provider} · {m.quality} · {(m.fileSize / 1024).toFixed(0)} KB
                    {m.semanticValidation ? ` · QA ${m.semanticValidation.score}/100` : ""}
                    {m.pipelineTelemetry?.qaStageStatus
                      ? ` · ${m.pipelineTelemetry.qaStageStatus.replace(/_/g, " ")}`
                      : ""}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onLoadModel(m)}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Load in Viewport
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(m.id);
                        setEditingText(m.title);
                      }}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      title="Rename"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateModel(m.id)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      title="Duplicate"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteModel(m.id)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 cursor-pointer"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (section === "assets") {
    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-5 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
        {headerBar("Assets Library", "Import local GLB, GLTF, OBJ, STL, FBX, or PLY meshes directly into the viewport.")}

        <label className="flex flex-col items-center justify-center gap-3 p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0e1526] hover:border-cyan-500 cursor-pointer transition-colors">
          <input
            type="file"
            accept=".glb,.gltf,.obj,.stl,.fbx,.ply"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onImportLocalMeshFile(file);
            }}
          />
          <div className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
            <Upload className="w-6 h-6 text-cyan-500" />
          </div>
          <div className="text-center">
            <div className="text-sm font-bold">Drop or click to import a 3D mesh</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Supports .GLB, .GLTF, .OBJ, .STL, .FBX, and .PLY for inspection, material editing, and export
            </div>
          </div>
        </label>

        {savedModels.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Stored Cloud & Local Assets ({savedModels.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {savedModels.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onLoadModel(m)}
                  className="p-3.5 rounded-xl bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 hover:border-cyan-500 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 font-bold text-xs">
                    <Layers className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                    <span className="truncate">{m.title}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {m.format.toUpperCase()} · {(m.fileSize / 1024).toFixed(0)} KB
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (section === "materials") {
    const categories = ["All", "Metal", "Polymer", "Composite", "Glass", "Organic", "Architectural"];
    const visiblePresets =
      matFilter === "All"
        ? MATERIAL_LIBRARY_PRESETS
        : MATERIAL_LIBRARY_PRESETS.filter((p) => p.category === matFilter);

    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-5 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
        {headerBar(
          "Materials Library",
          hasSelectedObject
            ? `Click any PBR material preset to apply it to "${selectedObjectName}".`
            : "Click any PBR material preset to apply it across the active 3D scene."
        )}

        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setMatFilter(cat)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                matFilter === cat
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visiblePresets.map((preset) => (
            <div
              key={preset.id}
              className="rounded-xl p-4 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div
                  className="w-10 h-10 rounded-full border border-black/15 dark:border-white/20 shrink-0 shadow-inner"
                  style={{
                    background: `radial-gradient(circle at 32% 30%, #ffffff88, ${preset.colorHex} 55%, #00000066 100%)`,
                  }}
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{preset.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {preset.category} · Rough {preset.roughness} · Metal {preset.metalness}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                    {preset.description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={!hasActiveModel}
                onClick={() => onApplyMaterialPreset(preset)}
                className="w-full py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white disabled:opacity-40 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Palette className="w-3.5 h-3.5" />
                <span>{hasSelectedObject ? `Apply to ${selectedObjectName}` : "Apply to Scene"}</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (section === "templates" || section === "community") {
    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-5 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
        {headerBar(
          section === "templates" ? "3D Engineering Templates" : "Verified Showcase Assemblies",
          section === "templates"
            ? "Pre-calibrated multi-part templates tuned for Adi Astra 3D Ultra."
            : "Curated multi-component reference designs built cleanly with Gemini Procedural & PBR textures."
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {STUDIO_TEMPLATES.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl p-4 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: tpl.accentHex }}>
                    {tpl.category}
                  </span>
                  <span className="text-[10px] text-slate-400">{tpl.recommendedQuality}</span>
                </div>
                <div className="text-sm font-bold mt-1">{tpl.title}</div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {tpl.summary}
                </p>
              </div>
              <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onLaunchTemplate(tpl, false)}
                  className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
                >
                  Load Prompt
                </button>
                <button
                  type="button"
                  onClick={() => onLaunchTemplate(tpl, true)}
                  className="flex-1 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-white text-[11px] font-semibold cursor-pointer flex items-center justify-center gap-1"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Generate</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Settings view
  return (
    <div className="h-full overflow-y-auto custom-scrollbar p-5 lg:p-6 space-y-5 bg-slate-50 dark:bg-[#080c17] text-slate-900 dark:text-slate-100">
      {headerBar("Studio Settings & Engine Status", "Configure theme, viewport defaults, and inspect configured 3D AI engines.")}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl p-4 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <h3 className="font-bold text-sm">Appearance & Viewport Defaults</h3>
          <div className="flex items-center justify-between py-1">
            <span>Workspace Theme</span>
            <button
              type="button"
              onClick={onToggleTheme}
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold capitalize cursor-pointer"
            >
              {themeMode} Mode
            </button>
          </div>
          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span>Show Studio Floor Grid</span>
            <input
              type="checkbox"
              checked={sceneSettings.gridVisible ?? true}
              onChange={(e) => onUpdateSceneSettings({ gridVisible: e.target.checked })}
              className="accent-cyan-500 w-4 h-4"
            />
          </label>
          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span>Show Matte Ground Plane</span>
            <input
              type="checkbox"
              checked={sceneSettings.groundPlaneVisible ?? false}
              onChange={(e) => onUpdateSceneSettings({ groundPlaneVisible: e.target.checked })}
              className="accent-cyan-500 w-4 h-4"
            />
          </label>
          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span>Show World XYZ Axes</span>
            <input
              type="checkbox"
              checked={sceneSettings.axesVisible ?? false}
              onChange={(e) => onUpdateSceneSettings({ axesVisible: e.target.checked })}
              className="accent-cyan-500 w-4 h-4"
            />
          </label>
        </div>

        <div className="rounded-xl p-4 bg-white dark:bg-[#0e1526] border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <h3 className="font-bold text-sm">Configured AI Providers & Billing</h3>
          <div className="space-y-2">
            {[
              {
                name: "Gemini 3D Planner & Analyzer",
                ok: Boolean(capabilities?.geminiAnalyzerAvailable),
                note: "Prompt decomposition, semantic QA & Copilot",
              },
              {
                name: "Astra Procedural Multi-Part Engine",
                ok: Boolean(capabilities?.providers["gemini-procedural"]?.available),
                note: "$0 local PBR GLB synthesis",
              },
              {
                name: "Astra Blender Python Engine",
                ok: Boolean(capabilities?.providers["gemini-blender"]?.available),
                note: capabilities?.blenderBinaryAvailable ? "Native Blender binary detected" : "Generates downloadable .py script + local GLB",
              },
              {
                name: "fal.ai Cloud 3D Synthesis",
                ok: Boolean(capabilities?.providers["gemini-fal"]?.configured),
                note: capabilities?.providers["gemini-fal"]?.configured ? "Configured · External cloud credits" : "Not configured (FAL_KEY missing)",
              },
              {
                name: "Tripo Cloud 3D Synthesis",
                ok: Boolean(capabilities?.providers["gemini-tripo"]?.configured),
                note: capabilities?.providers["gemini-tripo"]?.configured ? "Configured · External cloud credits" : "Not configured (TRIPO_API_KEY missing)",
              },
            ].map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">{item.name}</div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.note}</div>
                </div>
                <span
                  className={`text-[10px] font-bold shrink-0 flex items-center gap-1 ${
                    item.ok ? "text-emerald-500" : "text-slate-400"
                  }`}
                >
                  {item.ok && <CheckCircle2 className="w-3 h-3" />}
                  <span>{item.ok ? "Ready" : "Off"}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
