import React, { useMemo, useState } from "react";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Edit3,
  Eye,
  EyeOff,
  Folder,
  Lock,
  Search,
  Trash2,
  Unlock,
} from "lucide-react";
import type { SceneHierarchyNode } from "../../utils/threeDLoader";

interface ObjectHierarchyPanelProps {
  nodes: SceneHierarchyNode[];
  selectedUuid: string | null;
  isolateSelected: boolean;
  onSelect: (uuid: string | null) => void;
  onFocusSelected: () => void;
  onToggleIsolate: () => void;
  onToggleVisible: (uuid: string, nextVisible: boolean) => void;
  onToggleLocked: (uuid: string, nextLocked: boolean) => void;
  onRename: (uuid: string, nextName: string) => void;
  onDuplicate: (uuid: string) => void;
  onDelete: (uuid: string) => void;
}

function filterTree(nodes: SceneHierarchyNode[], query: string): SceneHierarchyNode[] {
  if (!query.trim()) return nodes;
  const q = query.trim().toLowerCase();
  const walk = (list: SceneHierarchyNode[]): SceneHierarchyNode[] => {
    const out: SceneHierarchyNode[] = [];
    for (const node of list) {
      const matchedChildren = walk(node.children);
      if (node.name.toLowerCase().includes(q) || matchedChildren.length > 0) {
        out.push({ ...node, children: matchedChildren });
      }
    }
    return out;
  };
  return walk(nodes);
}

export function ObjectHierarchyPanel({
  nodes,
  selectedUuid,
  isolateSelected,
  onSelect,
  onFocusSelected,
  onToggleIsolate,
  onToggleVisible,
  onToggleLocked,
  onRename,
  onDuplicate,
  onDelete,
}: ObjectHierarchyPanelProps) {
  const [search, setSearch] = useState("");
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [renamingUuid, setRenamingUuid] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const filteredNodes = useMemo(() => filterTree(nodes, search), [nodes, search]);

  const toggleExpand = (uuid: string) => {
    setCollapsedMap((prev) => ({ ...prev, [uuid]: !prev[uuid] }));
  };

  const startRename = (node: SceneHierarchyNode) => {
    setRenamingUuid(node.uuid);
    setRenameValue(node.name);
  };

  const commitRename = (uuid: string) => {
    const clean = renameValue.trim();
    if (clean) onRename(uuid, clean);
    setRenamingUuid(null);
  };

  const renderNode = (node: SceneHierarchyNode, depth: number): React.ReactNode => {
    const hasChildren = node.children.length > 0;
    const isExpanded = search.trim() ? true : !collapsedMap[node.uuid];
    const isSelected = selectedUuid === node.uuid;

    return (
      <div key={node.uuid}>
        <div
          className={`group flex items-center justify-between gap-1 px-1.5 py-1.5 rounded-lg text-xs transition-colors ${
            isSelected
              ? "bg-blue-600/15 dark:bg-cyan-500/20 text-blue-700 dark:text-cyan-200 border border-blue-500/35 dark:border-cyan-500/40"
              : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 border border-transparent"
          }`}
          style={{ paddingLeft: `${depth * 12 + 6}px` }}
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(node.uuid)}
                className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 cursor-pointer shrink-0"
              >
                {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}

            {node.type === "Mesh" ? (
              <span
                className="w-2.5 h-2.5 rounded-sm border border-black/20 dark:border-white/25 shrink-0"
                style={{ backgroundColor: node.colorHex }}
              />
            ) : (
              <Folder className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
            )}

            {renamingUuid === node.uuid ? (
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => commitRename(node.uuid)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename(node.uuid);
                  if (e.key === "Escape") setRenamingUuid(null);
                }}
                autoFocus
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-cyan-500 text-xs outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => onSelect(isSelected ? null : node.uuid)}
                onDoubleClick={() => startRename(node)}
                className={`flex-1 min-w-0 truncate text-left cursor-pointer ${
                  !node.visible ? "opacity-45 line-through" : ""
                }`}
                title={`${node.name} (${node.triangleCount.toLocaleString()} tris) — Double-click to rename`}
              >
                {node.name}
              </button>
            )}
          </div>

          <div
            className={`flex items-center gap-0.5 shrink-0 ${
              isSelected ? "opacity-100" : "opacity-75 lg:opacity-0 lg:group-hover:opacity-100"
            } transition-opacity`}
          >
            <button
              type="button"
              onClick={() => onToggleVisible(node.uuid, !node.visible)}
              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-pointer"
              title={node.visible ? "Hide object" : "Show object"}
            >
              {node.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => onToggleLocked(node.uuid, !node.locked)}
              className={`p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer ${
                node.locked ? "text-amber-500" : "text-slate-500 dark:text-slate-400"
              }`}
              title={node.locked ? "Unlock object" : "Lock transform"}
            >
              {node.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => startRename(node)}
              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-pointer"
              title="Rename"
            >
              <Edit3 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(node.uuid)}
              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-pointer"
              title="Duplicate"
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(node.uuid)}
              className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-500 cursor-pointer"
              title="Delete"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
        {hasChildren && isExpanded && (
          <div className="space-y-0.5">{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800/80 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Box className="w-3.5 h-3.5 text-cyan-500" />
            <span>Scene Hierarchy</span>
          </span>
          {selectedUuid && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onFocusSelected}
                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[10px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer flex items-center gap-1"
                title="Focus Camera on Selection"
              >
                <Crosshair className="w-2.5 h-2.5" />
                <span>Focus</span>
              </button>
              <button
                type="button"
                onClick={onToggleIsolate}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                  isolateSelected
                    ? "bg-cyan-500 text-slate-950 font-semibold"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                }`}
              >
                {isolateSelected ? "Show All" : "Isolate"}
              </button>
            </div>
          )}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter parts & groups..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 outline-none focus:border-cyan-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-0.5">
        {filteredNodes.length === 0 ? (
          <div className="text-center py-6 px-3 text-xs text-slate-400 dark:text-slate-500">
            {nodes.length === 0
              ? "Generate or import a 3D model to inspect its object hierarchy."
              : "No components match your filter."}
          </div>
        ) : (
          filteredNodes.map((n) => renderNode(n, 0))
        )}
      </div>
    </div>
  );
}
