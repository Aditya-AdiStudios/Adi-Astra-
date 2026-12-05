import React, { useState } from "react";
import { Download, FileCode2, Loader2, X } from "lucide-react";
import type { ExportSceneOptions, ThreeDMeshStats } from "../../utils/threeDLoader";
import type { ThreeDAssetFormats } from "../../services/threeDGeneration";

interface ExportStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  modelTitle: string;
  meshStats: ThreeDMeshStats | null;
  selectedName?: string | null;
  hasSelected: boolean;
  blenderScript?: string;
  availableFormats?: ThreeDAssetFormats;
  onExportMesh: (options: ExportSceneOptions, format: "glb" | "gltf" | "obj" | "stl") => Promise<void>;
  onExportBlenderScript: () => void;
}

const FORMAT_CARDS: Array<{
  id: "glb" | "gltf" | "obj" | "stl";
  label: string;
  subtitle: string;
}> = [
  { id: "glb", label: "GLB", subtitle: "Compact binary glTF 2.0 with PBR & textures" },
  { id: "gltf", label: "GLTF", subtitle: "Editable JSON scene graph + embedded buffers" },
  { id: "obj", label: "OBJ", subtitle: "Universal Wavefront mesh for DCC & CAD" },
  { id: "stl", label: "STL", subtitle: "Watertight binary geometry for 3D printing" },
];

export function ExportStudioModal({
  isOpen,
  onClose,
  modelTitle,
  meshStats,
  selectedName,
  hasSelected,
  blenderScript,
  availableFormats,
  onExportMesh,
  onExportBlenderScript,
}: ExportStudioModalProps) {
  const [format, setFormat] = useState<"glb" | "gltf" | "obj" | "stl">("glb");
  const [scope, setScope] = useState<"scene" | "selected">("scene");
  const [includeMaterials, setIncludeMaterials] = useState(true);
  const [includeTextures, setIncludeTextures] = useState(true);
  const [applyTransforms, setApplyTransforms] = useState(true);
  const [embedMetadata, setEmbedMetadata] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const effectiveScope = scope === "selected" && hasSelected ? "selected" : "scene";

  const handleDownload = async () => {
    setExporting(true);
    setError(null);
    try {
      await onExportMesh(
        {
          scope: effectiveScope,
          includeMaterials,
          includeTextures: includeMaterials && includeTextures,
          applyTransforms,
          metadata: embedMetadata
            ? {
                generator: "Adi Astra 3D Ultra",
                studio: "Adi Studios",
                title: modelTitle,
                exportedAt: new Date().toISOString(),
              }
            : undefined,
        },
        format
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold">Astra Export Studio</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-sm">
              {modelTitle}
              {meshStats ? ` · ${meshStats.meshCount} meshes · ${meshStats.triangleCount.toLocaleString()} tris` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Format Grid */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Target Format
            </label>
            <div className="grid grid-cols-2 gap-2">
              {FORMAT_CARDS.map((card) => {
                const active = format === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setFormat(card.id)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? "border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/40"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 hover:border-slate-300 dark:hover:border-slate-700"
                    }`}
                  >
                    <div className="font-bold text-slate-900 dark:text-white">.{card.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {card.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Export Scope */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Geometry Scope
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope("scene")}
                className={`px-3 py-2 rounded-lg border font-medium text-left cursor-pointer ${
                  effectiveScope === "scene"
                    ? "border-blue-500 bg-blue-500/10 text-blue-700 dark:text-cyan-300"
                    : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
                }`}
              >
                Complete Scene
              </button>
              <button
                type="button"
                onClick={() => hasSelected && setScope("selected")}
                disabled={!hasSelected}
                className={`px-3 py-2 rounded-lg border font-medium text-left truncate cursor-pointer disabled:opacity-40 ${
                  effectiveScope === "selected"
                    ? "border-blue-500 bg-blue-500/10 text-blue-700 dark:text-cyan-300"
                    : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
                }`}
              >
                {hasSelected ? `Selected (${selectedName || "Part"})` : "Select a Part First"}
              </button>
            </div>
          </div>

          {/* Export Options */}
          <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span>Include PBR Materials</span>
              <input
                type="checkbox"
                checked={includeMaterials}
                onChange={(e) => setIncludeMaterials(e.target.checked)}
                className="accent-cyan-500 w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className={!includeMaterials ? "opacity-40" : ""}>Include Surface Textures</span>
              <input
                type="checkbox"
                checked={includeMaterials && includeTextures}
                disabled={!includeMaterials}
                onChange={(e) => setIncludeTextures(e.target.checked)}
                className="accent-cyan-500 w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span>Bake World Transforms into Vertices</span>
              <input
                type="checkbox"
                checked={applyTransforms}
                onChange={(e) => setApplyTransforms(e.target.checked)}
                className="accent-cyan-500 w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span>Embed Adi Astra Asset Metadata</span>
              <input
                type="checkbox"
                checked={embedMetadata}
                onChange={(e) => setEmbedMetadata(e.target.checked)}
                className="accent-cyan-500 w-4 h-4 cursor-pointer"
              />
            </label>
          </div>

          {error && <p className="text-rose-500 text-[11px]">{error}</p>}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 flex items-center justify-between gap-2">
          {(blenderScript || availableFormats?.bpy) ? (
            <button
              type="button"
              onClick={onExportBlenderScript}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-blue-600 dark:text-cyan-300 cursor-pointer whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Download .PY Script</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 hover:brightness-110 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{exporting ? "Exporting…" : `Export .${format.toUpperCase()}`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
