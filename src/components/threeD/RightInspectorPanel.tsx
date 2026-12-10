import React, { useEffect, useState } from "react";
import {
  Box,
  CheckCircle2,
  Crosshair,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Palette,
  RotateCcw,
  Sliders,
  Sparkles,
  Sun,
  Unlock,
} from "lucide-react";
import {
  MATERIAL_LIBRARY_PRESETS,
  type AstraPipelineTelemetry,
  type MeshInspectionReport,
  type ProceduralTexturePattern,
  type SemanticValidationReport,
  type ThreeDSceneSettings,
  generateProceduralTextureMaps,
} from "../../services/threeDGeneration";
import type {
  CameraProjectionMode,
  MaterialUpdatePayload,
  SelectedObjectDetails,
} from "../ThreeDViewer";
import type { ThreeDMeshStats, ThreeDRenderMode } from "../../utils/threeDLoader";

const TEXTURE_PATTERNS: Array<{ id: ProceduralTexturePattern; label: string }> = [
  { id: "brushed_metal", label: "Brushed Metal" },
  { id: "anodized", label: "Anodized Grain" },
  { id: "carbon_weave", label: "Carbon Fiber Weave" },
  { id: "wood_grain", label: "Natural Wood Grain" },
  { id: "rubber_tread", label: "Rubber Tread" },
  { id: "car_paint_clearcoat", label: "Metallic Clearcoat" },
  { id: "knurled", label: "Knurled Grip" },
  { id: "stone_masonry", label: "Stone Masonry" },
  { id: "leather", label: "Grained Leather" },
  { id: "fabric", label: "Woven Fabric" },
  { id: "matte_ceramic", label: "Matte Ceramic" },
];

interface RightInspectorPanelProps {
  selectedDetails: SelectedObjectDetails | null;
  meshStats: ThreeDMeshStats | null;
  sceneSettings: ThreeDSceneSettings;
  onUpdateSceneSettings: (patch: Partial<ThreeDSceneSettings>) => void;
  onUpdateTransform: (
    uuid: string,
    pos: [number, number, number],
    rotDeg: [number, number, number],
    scale: [number, number, number]
  ) => void;
  onUpdateMaterial: (uuid: string | null, patch: MaterialUpdatePayload) => void;
  onToggleVisible: (uuid: string, visible: boolean) => void;
  onToggleLocked: (uuid: string, locked: boolean) => void;
  onFocusSelected: () => void;
  inspectionReport?: MeshInspectionReport | null;
  semanticValidation?: SemanticValidationReport | null;
  pipelineTelemetry?: AstraPipelineTelemetry | null;
}

export function RightInspectorPanel({
  selectedDetails,
  meshStats,
  sceneSettings,
  onUpdateSceneSettings,
  onUpdateTransform,
  onUpdateMaterial,
  onToggleVisible,
  onToggleLocked,
  onFocusSelected,
  inspectionReport,
  semanticValidation,
  pipelineTelemetry,
}: RightInspectorPanelProps) {
  const [pos, setPos] = useState<[number, number, number]>([0, 0, 0]);
  const [rot, setRot] = useState<[number, number, number]>([0, 0, 0]);
  const [scale, setScale] = useState<[number, number, number]>([1, 1, 1]);

  const [colorHex, setColorHex] = useState("#94a3b8");
  const [roughness, setRoughness] = useState(0.45);
  const [metalness, setMetalness] = useState(0.25);
  const [opacity, setOpacity] = useState(1);
  const [emissiveIntensity, setEmissiveIntensity] = useState(0);

  const [pattern, setPattern] = useState<ProceduralTexturePattern>("brushed_metal");
  const [uvRepeat, setUvRepeat] = useState(2);
  const [generatingTex, setGeneratingTex] = useState(false);
  const [texPreview, setTexPreview] = useState<{
    baseColorDataUri: string;
    normalDataUri: string;
    metallicRoughnessDataUri: string;
  } | null>(null);
  const [texError, setTexError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedDetails) return;
    setPos(selectedDetails.position);
    setRot(selectedDetails.rotationDeg);
    setScale(selectedDetails.scale);
    setColorHex(selectedDetails.colorHex);
    setRoughness(selectedDetails.roughness);
    setMetalness(selectedDetails.metalness);
    setOpacity(selectedDetails.opacity);
    setEmissiveIntensity(selectedDetails.emissiveIntensity);
  }, [selectedDetails]);

  const handleAxisChange = (
    group: "pos" | "rot" | "scale",
    idx: 0 | 1 | 2,
    raw: string
  ) => {
    if (!selectedDetails || selectedDetails.locked) return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const nextPos: [number, number, number] = [...pos];
    const nextRot: [number, number, number] = [...rot];
    const nextScale: [number, number, number] = [...scale];
    if (group === "pos") nextPos[idx] = val;
    if (group === "rot") nextRot[idx] = val;
    if (group === "scale") nextScale[idx] = Math.max(0.01, val);
    setPos(nextPos);
    setRot(nextRot);
    setScale(nextScale);
    onUpdateTransform(selectedDetails.uuid, nextPos, nextRot, nextScale);
  };

  const handleGenerateAndApplyTextures = async (overridePattern?: ProceduralTexturePattern) => {
    const activePattern = overridePattern || pattern;
    setGeneratingTex(true);
    setTexError(null);
    try {
      const maps = await generateProceduralTextureMaps({
        colorHex,
        roughness,
        metalness,
        opacity,
        pattern: activePattern,
        resolution: 256,
      });
      setTexPreview({
        baseColorDataUri: maps.baseColorDataUri,
        normalDataUri: maps.normalDataUri,
        metallicRoughnessDataUri: maps.metallicRoughnessDataUri,
      });
      onUpdateMaterial(selectedDetails?.uuid || null, {
        colorHex,
        roughness,
        metalness,
        opacity,
        emissiveIntensity,
        textures: {
          baseColorDataUri: maps.baseColorDataUri,
          normalDataUri: maps.normalDataUri,
          metallicRoughnessDataUri: maps.metallicRoughnessDataUri,
          repeatX: uvRepeat,
          repeatY: uvRepeat,
        },
      });
    } catch (err: any) {
      setTexError(err?.message || "Texture generation failed.");
    } finally {
      setGeneratingTex(false);
    }
  };

  if (!selectedDetails) {
    return (
      <div className="h-full overflow-y-auto custom-scrollbar p-3 space-y-4 text-xs text-slate-800 dark:text-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-cyan-500" />
            <span>Scene Inspector</span>
          </span>
          <span className="text-[10px] text-slate-400">No part selected</span>
        </div>

        {/* Viewport & Camera Projection */}
        <section className="space-y-2.5">
          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            <span>Environment & Viewport</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {(["perspective", "orthographic"] as CameraProjectionMode[]).map((proj) => (
              <button
                key={proj}
                type="button"
                onClick={() => onUpdateSceneSettings({ cameraProjection: proj })}
                className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium capitalize cursor-pointer ${
                  (sceneSettings.cameraProjection || "perspective") === proj
                    ? "border-cyan-500 bg-cyan-500/15 text-blue-700 dark:text-cyan-300"
                    : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                }`}
              >
                {proj}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Background Theme</span>
              <input
                type="color"
                value={sceneSettings.backgroundColor || "#0b111d"}
                onChange={(e) =>
                  onUpdateSceneSettings({
                    backgroundMode: "custom",
                    backgroundColor: e.target.value,
                  })
                }
                className="w-6 h-5 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                title="Custom Viewport Background Color"
              />
            </div>
            <div className="grid grid-cols-4 gap-1">
              {[
                { id: "dark-studio", label: "Studio", color: "#0b111d" },
                { id: "midnight", label: "Midnight", color: "#05070e" },
                { id: "slate", label: "Slate", color: "#1e293b" },
                { id: "light-studio", label: "Daylight", color: "#e9eff6" },
              ].map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  onClick={() =>
                    onUpdateSceneSettings({
                      backgroundMode: bg.id as ThreeDSceneSettings["backgroundMode"],
                      backgroundColor: bg.color,
                    })
                  }
                  className={`px-1.5 py-1 rounded border text-[10px] font-medium cursor-pointer ${
                    sceneSettings.backgroundMode === bg.id
                      ? "border-cyan-500 bg-cyan-500/15 text-blue-700 dark:text-cyan-300"
                      : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  }`}
                >
                  {bg.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="block">
              <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                <span>Environment Brightness</span>
                <span className="tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {(sceneSettings.envIntensity ?? 1.0).toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={2.4}
                step={0.05}
                value={sceneSettings.envIntensity ?? 1.0}
                onChange={(e) => onUpdateSceneSettings({ envIntensity: Number(e.target.value) })}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                <span>Shadow Intensity</span>
                <span className="tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {(sceneSettings.shadowIntensity ?? 0.48).toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sceneSettings.shadowIntensity ?? 0.48}
                onChange={(e) => onUpdateSceneSettings({ shadowIntensity: Number(e.target.value) })}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-1">
            {[
              { key: "gridVisible", label: "Grid", val: sceneSettings.gridVisible ?? true },
              { key: "groundPlaneVisible", label: "Ground", val: sceneSettings.groundPlaneVisible ?? false },
              { key: "axesVisible", label: "Axes", val: sceneSettings.axesVisible ?? false },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onUpdateSceneSettings({ [item.key]: !item.val })}
                className={`py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                  item.val
                    ? "border-cyan-500/50 bg-cyan-500/15 text-blue-700 dark:text-cyan-300"
                    : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Shading Mode</span>
            <div className="grid grid-cols-3 gap-1">
              {(["material", "solid", "wireframe", "rendered", "xray"] as ThreeDRenderMode[]).map((rm) => (
                <button
                  key={rm}
                  type="button"
                  onClick={() => onUpdateSceneSettings({ renderMode: rm })}
                  className={`px-2 py-1 rounded border text-[10px] font-medium capitalize cursor-pointer ${
                    (sceneSettings.renderMode || "material") === rm
                      ? "border-blue-500 bg-blue-500/15 text-blue-700 dark:text-cyan-300"
                      : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  }`}
                >
                  {rm}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Active Mesh Telemetry */}
        {meshStats && (
          <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Box className="w-3.5 h-3.5 text-blue-500" />
              <span>Mesh Telemetry</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-400 text-[10px]">Vertices</div>
                <div className="font-bold tabular-nums">{meshStats.vertexCount.toLocaleString()}</div>
              </div>
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-400 text-[10px]">Triangles</div>
                <div className="font-bold tabular-nums">{meshStats.triangleCount.toLocaleString()}</div>
              </div>
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-400 text-[10px]">Parts · Materials</div>
                <div className="font-bold tabular-nums">
                  {meshStats.meshCount} · {meshStats.materialCount}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-400 text-[10px]">Dimensions (m)</div>
                <div className="font-bold tabular-nums">
                  {meshStats.boundsSize[0]}×{meshStats.boundsSize[1]}×{meshStats.boundsSize[2]}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Semantic & Mesh QA Summary */}
        {(inspectionReport || semanticValidation || pipelineTelemetry) && (
          <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    semanticValidation?.qaStageStatus === "semantic_qa_failed" ||
                    pipelineTelemetry?.qaStageStatus === "semantic_qa_failed"
                      ? "text-rose-500"
                      : "text-emerald-500"
                  }`}
                />
                <span>Astra Semantic & Mesh QA</span>
              </div>
              {(pipelineTelemetry?.qaStageStatus || semanticValidation?.qaStageStatus) && (
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {(pipelineTelemetry?.qaStageStatus || semanticValidation?.qaStageStatus || "").replace(/_/g, " ")}
                </span>
              )}
            </div>
            {semanticValidation && (
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold">{semanticValidation.detectedObjectLabel}</span>
                  <span
                    className={`font-bold tabular-nums ${
                      semanticValidation.passed ? "text-emerald-500" : "text-amber-500"
                    }`}
                  >
                    {semanticValidation.score}/100
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {semanticValidation.silhouetteNotes}
                </p>
              </div>
            )}
            {inspectionReport && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between px-1">
                <span>Geometry QA</span>
                <span className={inspectionReport.passed ? "text-emerald-500 font-medium" : "text-amber-500 font-medium"}>
                  {inspectionReport.passed ? "Watertight & Clean" : `${inspectionReport.issues.length} issue(s)`}
                </span>
              </div>
            )}
            {pipelineTelemetry && (
              <div className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1 px-1">
                <div className="flex items-center justify-between">
                  <span>Engine</span>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {pipelineTelemetry.actualProvider || pipelineTelemetry.selectedMethod}
                    {typeof (pipelineTelemetry.repairAttempts ?? pipelineTelemetry.correctionAttempts) === "number"
                      ? ` · ${pipelineTelemetry.repairAttempts ?? pipelineTelemetry.correctionAttempts} repair(s)`
                      : ""}
                  </span>
                </div>
                {Array.isArray(pipelineTelemetry.fallbackAttempts) && pipelineTelemetry.fallbackAttempts.length > 1 && (
                  <div className="text-[10px] text-slate-400">
                    Fallback chain: {pipelineTelemetry.fallbackAttempts.map((f) => `${f.provider}:${f.status}`).join(" → ")}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        <p className="text-[11px] text-slate-400 dark:text-slate-500 pt-1">
          Click any component in the 3D viewport or Scene Hierarchy to inspect transforms, geometry, and PBR materials.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto custom-scrollbar p-3 space-y-4 text-xs text-slate-800 dark:text-slate-200">
      {/* Selected Object Header */}
      <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-cyan-600 dark:text-cyan-400 font-semibold">
              {selectedDetails.type} · Parent: {selectedDetails.parentName}
            </div>
            <div className="font-bold text-sm truncate">{selectedDetails.name}</div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onFocusSelected}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title="Focus Camera"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onToggleVisible(selectedDetails.uuid, !selectedDetails.visible)}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title={selectedDetails.visible ? "Hide" : "Show"}
            >
              {selectedDetails.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => onToggleLocked(selectedDetails.uuid, !selectedDetails.locked)}
              className={`p-1.5 rounded-lg cursor-pointer ${
                selectedDetails.locked
                  ? "bg-amber-500/20 text-amber-500"
                  : "bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
              }`}
              title={selectedDetails.locked ? "Unlock" : "Lock"}
            >
              {selectedDetails.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Transform X/Y/Z */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Transform
          </span>
          <button
            type="button"
            disabled={selectedDetails.locked}
            onClick={() => onUpdateTransform(selectedDetails.uuid, [0, 0, 0], [0, 0, 0], [1, 1, 1])}
            className="text-[10px] text-cyan-600 dark:text-cyan-400 hover:underline disabled:opacity-40 cursor-pointer flex items-center gap-1"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Zero</span>
          </button>
        </div>

        {(
          [
            { key: "pos", label: "Position", values: pos, step: 0.05 },
            { key: "rot", label: "Rotation °", values: rot, step: 5 },
            { key: "scale", label: "Scale", values: scale, step: 0.05 },
          ] as const
        ).map((row) => (
          <div key={row.key} className="space-y-1">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">{row.label}</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(["X", "Y", "Z"] as const).map((axis, idx) => (
                <label
                  key={axis}
                  className="flex items-center gap-1 px-1.5 py-1 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                >
                  <span
                    className={`text-[10px] font-bold ${
                      idx === 0 ? "text-rose-500" : idx === 1 ? "text-emerald-500" : "text-blue-500"
                    }`}
                  >
                    {axis}
                  </span>
                  <input
                    type="number"
                    step={row.step}
                    disabled={selectedDetails.locked}
                    value={row.values[idx]}
                    onChange={(e) => handleAxisChange(row.key, idx as 0 | 1 | 2, e.target.value)}
                    className="w-full min-w-0 bg-transparent text-[11px] tabular-nums outline-none disabled:opacity-50"
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* Geometry Info */}
      <section className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Geometry
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-[11px]">
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] text-slate-400">Vertices</div>
            <div className="font-bold tabular-nums">{selectedDetails.vertexCount.toLocaleString()}</div>
          </div>
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] text-slate-400">Triangles</div>
            <div className="font-bold tabular-nums">{selectedDetails.triangleCount.toLocaleString()}</div>
          </div>
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] text-slate-400">Size</div>
            <div className="font-bold tabular-nums truncate">
              {selectedDetails.boundsSize[0]}×{selectedDetails.boundsSize[1]}
            </div>
          </div>
        </div>
      </section>

      {/* Material & PBR Texture Studio */}
      <section className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Palette className="w-3.5 h-3.5 text-pink-500" />
            <span>Material & Texture Studio</span>
          </span>
        </div>

        {/* Quick Material Presets */}
        <div className="flex flex-wrap gap-1">
          {MATERIAL_LIBRARY_PRESETS.slice(0, 8).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setColorHex(preset.colorHex);
                setRoughness(preset.roughness);
                setMetalness(preset.metalness);
                setOpacity(preset.opacity);
                setEmissiveIntensity(preset.emissiveIntensity);
                setPattern(preset.pattern);
                onUpdateMaterial(selectedDetails.uuid, {
                  colorHex: preset.colorHex,
                  roughness: preset.roughness,
                  metalness: preset.metalness,
                  opacity: preset.opacity,
                  emissiveIntensity: preset.emissiveIntensity,
                  materialName: preset.name,
                });
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:border-cyan-500/50 text-[10px] font-medium cursor-pointer"
              title={preset.description}
            >
              <span
                className="w-2 h-2 rounded-full border border-black/20 dark:border-white/25"
                style={{ backgroundColor: preset.colorHex }}
              />
              <span>{preset.name.split(" ")[0]}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Base Color</span>
          <div className="flex items-center gap-1.5">
            {["#e2e8f0", "#38bdf8", "#f59e0b", "#ef4444", "#1e293b", "#7c4a2d"].map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => {
                  setColorHex(hex);
                  onUpdateMaterial(selectedDetails.uuid, { colorHex: hex });
                }}
                className={`w-4 h-4 rounded border cursor-pointer ${
                  colorHex.toLowerCase() === hex ? "border-cyan-400 scale-110" : "border-slate-300 dark:border-slate-700"
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
            <input
              type="color"
              value={colorHex}
              onChange={(e) => {
                setColorHex(e.target.value);
                onUpdateMaterial(selectedDetails.uuid, { colorHex: e.target.value });
              }}
              className="w-6 h-6 rounded bg-transparent border border-slate-300 dark:border-slate-700 cursor-pointer"
            />
          </div>
        </div>

        {[
          { label: "Roughness", val: roughness, min: 0.02, max: 1, step: 0.02, key: "roughness" as const },
          { label: "Metalness", val: metalness, min: 0, max: 1, step: 0.02, key: "metalness" as const },
          { label: "Opacity", val: opacity, min: 0.1, max: 1, step: 0.02, key: "opacity" as const },
          { label: "Emissive Glow", val: emissiveIntensity, min: 0, max: 1.5, step: 0.05, key: "emissiveIntensity" as const },
        ].map((slider) => (
          <label key={slider.key} className="block">
            <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
              <span>{slider.label}</span>
              <span className="tabular-nums font-medium text-slate-800 dark:text-slate-200">
                {slider.val.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={slider.min}
              max={slider.max}
              step={slider.step}
              value={slider.val}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (slider.key === "roughness") setRoughness(v);
                if (slider.key === "metalness") setMetalness(v);
                if (slider.key === "opacity") setOpacity(v);
                if (slider.key === "emissiveIntensity") setEmissiveIntensity(v);
                onUpdateMaterial(selectedDetails.uuid, { [slider.key]: v });
              }}
              className="w-full accent-cyan-500 cursor-pointer"
            />
          </label>
        ))}

        {/* Procedural PBR Texture Generator */}
        <div className="p-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-cyan-500" />
              <span>Procedural PBR Maps</span>
            </span>
            <span className="text-[10px] text-slate-400 tabular-nums">UV ×{uvRepeat}</span>
          </div>

          <select
            value={pattern}
            onChange={(e) => setPattern(e.target.value as ProceduralTexturePattern)}
            className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs outline-none"
          >
            {TEXTURE_PATTERNS.map((tp) => (
              <option key={tp.id} value={tp.id}>
                {tp.label}
              </option>
            ))}
          </select>

          <label className="block">
            <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span>UV Tiling Repeat</span>
              <span className="tabular-nums">{uvRepeat}×</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={uvRepeat}
              onChange={(e) => setUvRepeat(Number(e.target.value))}
              className="w-full accent-blue-500 cursor-pointer"
            />
          </label>

          <button
            type="button"
            disabled={generatingTex}
            onClick={() => void handleGenerateAndApplyTextures()}
            className="w-full py-1.5 px-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 hover:brightness-110 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {generatingTex ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
            <span>{generatingTex ? "Baking Maps…" : "Generate & Apply PBR Maps"}</span>
          </button>

          {texError && <p className="text-[10px] text-rose-500">{texError}</p>}

          {texPreview && (
            <div className="grid grid-cols-3 gap-1.5 pt-1">
              {[
                { label: "Albedo", src: texPreview.baseColorDataUri },
                { label: "Normal", src: texPreview.normalDataUri },
                { label: "Rough/Met", src: texPreview.metallicRoughnessDataUri },
              ].map((m) => (
                <div key={m.label} className="space-y-0.5 text-center">
                  <img
                    src={m.src}
                    alt={m.label}
                    className="w-full aspect-square rounded border border-slate-300 dark:border-slate-700 object-cover"
                  />
                  <div className="text-[9px] text-slate-500 dark:text-slate-400">{m.label}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
