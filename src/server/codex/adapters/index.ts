import type { CodexFramework } from "../../../types/codex.js";
import {
  type AdapterDetectionResult,
  type FrameworkAdapter,
  detectPackageManager,
} from "./shared.js";
import { StaticHtmlAdapter } from "./StaticHtmlAdapter.js";
import { ReactViteAdapter } from "./ReactViteAdapter.js";
import { NextJsAdapter } from "./NextJsAdapter.js";
import { VueViteAdapter } from "./VueViteAdapter.js";
import { TypeScriptAdapter } from "./TypeScriptAdapter.js";
import { XrBlocksAdapter } from "./XrBlocksAdapter.js";
import { AndroidAdapter } from "./AndroidAdapter.js";
import { PythonAdapter } from "./PythonAdapter.js";
import { AngularAdapter } from "./AngularAdapter.js";
import { NodeJsAdapter } from "./NodeJsAdapter.js";
import { FlutterAdapter } from "./FlutterAdapter.js";

export * from "./shared.js";
export { StaticHtmlAdapter } from "./StaticHtmlAdapter.js";
export { ReactViteAdapter } from "./ReactViteAdapter.js";
export { NextJsAdapter } from "./NextJsAdapter.js";
export { VueViteAdapter } from "./VueViteAdapter.js";
export { TypeScriptAdapter } from "./TypeScriptAdapter.js";
export { XrBlocksAdapter } from "./XrBlocksAdapter.js";
export { AndroidAdapter } from "./AndroidAdapter.js";
export { PythonAdapter } from "./PythonAdapter.js";
export { AngularAdapter } from "./AngularAdapter.js";
export { NodeJsAdapter } from "./NodeJsAdapter.js";
export { FlutterAdapter } from "./FlutterAdapter.js";

// ============================================================================
// MODULAR ADAPTER REGISTRY & UNIVERSAL PROJECT FRAMEWORK DETECTOR
// ============================================================================
export const FRAMEWORK_ADAPTERS: FrameworkAdapter[] = [
  new XrBlocksAdapter(),
  new AndroidAdapter(),
  new FlutterAdapter(),
  new NextJsAdapter(),
  new VueViteAdapter(),
  new AngularAdapter(),
  new PythonAdapter(),
  new NodeJsAdapter(),
  new ReactViteAdapter(),
  new TypeScriptAdapter(),
  new StaticHtmlAdapter(),
];

export function getFrameworkAdapter(framework: CodexFramework): FrameworkAdapter {
  const found = FRAMEWORK_ADAPTERS.find((a) => a.id === framework);
  if (found) return found;
  return new ReactViteAdapter();
}

export function detectProjectFramework(
  files: Record<string, string>,
  hintFramework?: string
): AdapterDetectionResult {
  const packageManager = detectPackageManager(files);
  const scored = FRAMEWORK_ADAPTERS.map((adapter) => {
    const res = adapter.detectProject(files, hintFramework);
    return { adapter, ...res };
  }).filter((r) => r.matches);

  scored.sort((a, b) => b.confidence - a.confidence);
  if (scored.length > 0) {
    const winner = scored[0];
    const validation = winner.adapter.validateProject(files);
    return {
      framework: winner.adapter.id,
      confidence: winner.confidence,
      reason: winner.reason,
      packageManager,
      entryPoint: validation.entryFile,
    };
  }

  const fallbackFw: CodexFramework =
    hintFramework === "Auto" ||
    hintFramework === "Next.js" ||
    hintFramework === "Android" ||
    hintFramework === "Flutter" ||
    hintFramework === "Node.js" ||
    hintFramework === "XR Blocks" ||
    hintFramework === "HTML" ||
    hintFramework === "React" ||
    hintFramework === "Vue" ||
    hintFramework === "Angular" ||
    hintFramework === "TypeScript" ||
    hintFramework === "Python"
      ? hintFramework
      : "Auto";

  return {
    framework: fallbackFw,
    confidence: 0.4,
    reason:
      fallbackFw === "Auto"
        ? "Auto framework mode active (framework will be detected from generated files)"
        : `Defaulted to configured framework (${fallbackFw})`,
    packageManager,
  };
}

