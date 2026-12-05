import React from "react";
import {
  Box,
  Compass,
  FolderKanban,
  History,
  Home,
  Layers,
  Palette,
  Plus,
  Settings,
  Shapes,
  Sparkles,
  Trash2,
  Copy,
} from "lucide-react";
import type { ThreeDProjectRecord } from "../../services/threeDGeneration";

export type StudioNavSection =
  | "viewport"
  | "home"
  | "projects"
  | "models"
  | "history"
  | "assets"
  | "materials"
  | "templates"
  | "community"
  | "settings";

interface StudioSidebarProps {
  collapsed: boolean;
  activeSection: StudioNavSection;
  onSelectSection: (section: StudioNavSection) => void;
  onCreateNewProject: () => void;
  recentProjects: ThreeDProjectRecord[];
  activeProjectId: string | null;
  onOpenProject: (project: ThreeDProjectRecord) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  savedModelsCount: number;
  historyCount: number;
}

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: StudioNavSection; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    title: "Workspace",
    items: [
      { id: "viewport", label: "3D Viewport", icon: Box },
      { id: "home", label: "Home", icon: Home },
      { id: "projects", label: "My Projects", icon: FolderKanban },
      { id: "models", label: "My 3D Models", icon: Layers },
      { id: "history", label: "Generation History", icon: History },
    ],
  },
  {
    title: "Libraries",
    items: [
      { id: "assets", label: "Assets Library", icon: Shapes },
      { id: "materials", label: "Materials Library", icon: Palette },
      { id: "templates", label: "Templates", icon: Sparkles },
      { id: "community", label: "Showcase Models", icon: Compass },
    ],
  },
  {
    title: "System",
    items: [{ id: "settings", label: "Settings", icon: Settings }],
  },
];

export function StudioSidebar({
  collapsed,
  activeSection,
  onSelectSection,
  onCreateNewProject,
  recentProjects,
  activeProjectId,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  savedModelsCount,
  historyCount,
}: StudioSidebarProps) {
  return (
    <aside
      className={`hidden lg:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800/90 bg-slate-50/90 dark:bg-[#0b101d] text-slate-800 dark:text-slate-200 transition-all duration-200 ${
        collapsed ? "w-14" : "w-60"
      }`}
    >
      {/* Primary New 3D Project Action */}
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800/80">
        <button
          type="button"
          onClick={onCreateNewProject}
          className={`w-full flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#1d4ed8] via-[#0284c7] to-[#2563eb] hover:brightness-110 text-white font-semibold text-xs py-2 shadow-sm transition-all whitespace-nowrap cursor-pointer ${
            collapsed ? "px-0" : "px-3"
          }`}
          title="Create New 3D Project"
        >
          <Plus className="w-4 h-4 shrink-0" />
          {!collapsed && <span>New 3D Project</span>}
        </button>
      </div>

      {/* Navigation Sections */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="space-y-1">
            {!collapsed && (
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {group.title}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                const countHint =
                  item.id === "models"
                    ? savedModelsCount
                    : item.id === "history"
                    ? historyCount
                    : item.id === "projects"
                    ? recentProjects.length
                    : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSection(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? "bg-blue-600/12 dark:bg-cyan-500/15 text-blue-700 dark:text-cyan-300 border border-blue-500/25 dark:border-cyan-500/30"
                        : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 border border-transparent"
                    } ${collapsed ? "justify-center px-0" : ""}`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && countHint !== null && countHint > 0 && (
                      <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                        {countHint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {/* Recent Projects Quick List */}
        {!collapsed && recentProjects.length > 0 && (
          <div className="space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800/80">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Recent Projects
            </div>
            <div className="space-y-0.5">
              {recentProjects.slice(0, 5).map((proj) => {
                const isSel = proj.id === activeProjectId;
                return (
                  <div
                    key={proj.id}
                    className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                      isSel
                        ? "bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/50"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj)}
                      className="flex-1 truncate text-left cursor-pointer"
                      title={proj.name}
                    >
                      {proj.name}
                    </button>
                    <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(proj.id)}
                        className="p-1 rounded hover:bg-slate-300/60 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 cursor-pointer"
                        title="Duplicate project"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(proj.id)}
                        className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-500 cursor-pointer"
                        title="Delete project"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
