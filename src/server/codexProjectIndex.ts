import type { CodexFramework } from "../types/codex.js";
import { detectProjectFramework } from "./codexAdapters.js";

export type ProjectFileCategory =
  | "config"
  | "entry"
  | "component"
  | "hook"
  | "service"
  | "api"
  | "style"
  | "test"
  | "doc"
  | "other";

export interface IndexedFileEntry {
  path: string;
  lineCount: number;
  sizeBytes: number;
  category: ProjectFileCategory;
  imports: string[];
  exports: string[];
  components: string[];
}

export interface CodexProjectIndex {
  framework: CodexFramework;
  frameworkReason: string;
  totalFiles: number;
  totalLines: number;
  entryPoints: string[];
  components: Array<{ name: string; file: string }>;
  testFiles: string[];
  configFiles: string[];
  packageJson: {
    name?: string;
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    scripts: Record<string, string>;
  } | null;
  files: IndexedFileEntry[];
  dependencyGraph: Record<string, string[]>;
}

function classifyFile(filePath: string): ProjectFileCategory {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() || lower;
  if (
    base === "package.json" ||
    base === "package-lock.json" ||
    base === "pnpm-lock.yaml" ||
    base === "yarn.lock" ||
    base === "tsconfig.json" ||
    base === "angular.json" ||
    base === "requirements.txt" ||
    base === "pyproject.toml" ||
    base === "androidmanifest.xml" ||
    /^tsconfig\..*\.json$|^vite\.config\.|^next\.config\.|^tailwind\.config\.|^postcss\.config\.|^eslint|^build\.gradle/.test(base)
  ) {
    return "config";
  }
  if (/\.(test|spec)\.(ts|tsx|js|jsx|mjs)$/.test(lower) || /(^test_.*|_test)\.py$/.test(base)) {
    return "test";
  }
  if (/\.(css|scss|sass|less)$/.test(lower)) {
    return "style";
  }
  if (/\.(md|txt)$/.test(lower)) {
    return "doc";
  }
  if (
    lower === "index.html" ||
    lower === "src/index.html" ||
    /^(?:src\/)?(?:main|index|app)\.(tsx|jsx|ts|js|py)$/.test(lower) ||
    /^(?:src\/)?app\/(?:page|layout)\.(tsx|jsx|ts|js)$/.test(lower) ||
    /^(?:src\/)?pages\/(?:index|_app)\.(tsx|jsx|ts|js)$/.test(lower) ||
    lower === "src/app.vue" ||
    lower === "app.vue" ||
    lower === "src/app/app.component.ts" ||
    lower.endsWith("mainactivity.kt")
  ) {
    return "entry";
  }
  if (/\/api\/|route\.(ts|js)$|server\.(ts|js)$/.test(lower)) {
    return "api";
  }
  if (/hooks?\/|use[A-Z]/.test(filePath)) {
    return "hook";
  }
  if (/components?\/|\.(tsx|jsx|vue)$|\.component\.ts$/i.test(filePath)) {
    return "component";
  }
  if (/services?\/|utils?\/|lib\/|server\//.test(lower)) {
    return "service";
  }
  return "other";
}

function extractImports(content: string, isPython: boolean): string[] {
  const imports = new Set<string>();
  if (isPython) {
    const pyRe = /^\s*(?:from\s+([a-zA-Z0-9_.]+)\s+import|import\s+([a-zA-Z0-9_.,\s]+))/gm;
    let m: RegExpExecArray | null;
    while ((m = pyRe.exec(content)) !== null) {
      const target = (m[1] || m[2] || "").split(",")[0].trim().split(/\s+as\s+/)[0];
      if (target) imports.add(target);
    }
    return Array.from(imports);
  }

  const esRe = /(?:import\s+(?:[\s\S]*?\s+from\s+)?|require\s*\()\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = esRe.exec(content)) !== null) {
    if (m[1]) imports.add(m[1]);
  }
  return Array.from(imports);
}

function extractExportsAndComponents(content: string, filePath: string): { exports: string[]; components: string[] } {
  const exports = new Set<string>();
  const components = new Set<string>();

  if (filePath.endsWith(".py")) {
    const pyDefRe = /^(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
    let m: RegExpExecArray | null;
    while ((m = pyDefRe.exec(content)) !== null) {
      exports.add(m[1]);
    }
    return { exports: Array.from(exports), components: [] };
  }

  if (filePath.endsWith(".vue")) {
    const baseName = (filePath.split("/").pop() || "").replace(/\.vue$/i, "");
    if (baseName) {
      components.add(baseName);
      exports.add(`sfc(${baseName})`);
    }
    return {
      exports: Array.from(exports).slice(0, 20),
      components: Array.from(components).slice(0, 12),
    };
  }

  const namedRe = /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let m: RegExpExecArray | null;
  while ((m = namedRe.exec(content)) !== null) {
    const name = m[1];
    exports.add(name);
    if ((/^[A-Z]/.test(name) && /\.(tsx|jsx)$/.test(filePath)) || filePath.endsWith(".component.ts")) {
      components.add(name);
    }
  }

  const compConstRe = /\b(?:const|function)\s+([A-Z][A-Za-z0-9_]*)\s*(?::\s*React\.FC|=|\()/g;
  while ((m = compConstRe.exec(content)) !== null) {
    if (/\.(tsx|jsx)$/.test(filePath) && (content.includes("return (") || content.includes("return <"))) {
      components.add(m[1]);
    }
  }

  if (/\bexport\s+default\b/.test(content) && !exports.size) {
    const baseName = (filePath.split("/").pop() || "").replace(/\.[a-z]+$/i, "");
    if (baseName) {
      exports.add(`default(${baseName})`);
      if (/^[A-Z]/.test(baseName) && /\.(tsx|jsx)$/.test(filePath)) {
        components.add(baseName);
      }
    }
  }

  return {
    exports: Array.from(exports).slice(0, 20),
    components: Array.from(components).slice(0, 12),
  };
}

function resolveRelativeImport(fromFile: string, spec: string, allFiles: Set<string>): string | null {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const candidateBases: string[] = [];
  if (spec.startsWith("@/")) {
    const sub = spec.slice(2);
    candidateBases.push(`src/${sub}`, sub);
  } else {
    const fromDir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
    const parts = (fromDir ? `${fromDir}/${spec}` : spec).split("/");
    const resolved: string[] = [];
    for (const seg of parts) {
      if (!seg || seg === ".") continue;
      if (seg === "..") resolved.pop();
      else resolved.push(seg);
    }
    candidateBases.push(resolved.join("/"));
  }

  const exts = ["", ".ts", ".tsx", ".js", ".jsx", ".vue", ".mjs", "/index.ts", "/index.tsx", "/index.js", ".css"];
  for (const candidateBase of candidateBases) {
    for (const ext of exts) {
      const cand = `${candidateBase}${ext}`;
      if (allFiles.has(cand)) return cand;
    }
  }
  return null;
}

export function buildProjectIndex(
  files: Record<string, string>,
  frameworkHint?: string
): CodexProjectIndex {
  const detected = detectProjectFramework(files, frameworkHint);
  const keys = Object.keys(files || {}).sort((a, b) => a.localeCompare(b));
  const fileSet = new Set(keys);

  let packageJson: CodexProjectIndex["packageJson"] = null;
  if (files["package.json"]) {
    try {
      const parsed = JSON.parse(files["package.json"]);
      packageJson = {
        name: parsed?.name,
        dependencies: parsed?.dependencies || {},
        devDependencies: parsed?.devDependencies || {},
        scripts: parsed?.scripts || {},
      };
    } catch {}
  }

  const indexedFiles: IndexedFileEntry[] = [];
  const entryPoints: string[] = [];
  const testFiles: string[] = [];
  const configFiles: string[] = [];
  const components: Array<{ name: string; file: string }> = [];
  const dependencyGraph: Record<string, string[]> = {};
  let totalLines = 0;

  for (const filePath of keys) {
    const content = files[filePath];
    if (typeof content !== "string") continue;
    const lineCount = content ? content.split("\n").length : 0;
    totalLines += lineCount;
    const category = classifyFile(filePath);
    const isCode = /\.(tsx?|jsx?|mjs|vue|py)$/i.test(filePath);
    const imports = isCode ? extractImports(content, filePath.endsWith(".py")) : [];
    const { exports, components: comps } = isCode
      ? extractExportsAndComponents(content, filePath)
      : { exports: [], components: [] };

    if (category === "entry") entryPoints.push(filePath);
    if (category === "test") testFiles.push(filePath);
    if (category === "config") configFiles.push(filePath);
    for (const c of comps) {
      components.push({ name: c, file: filePath });
    }

    const internalEdges: string[] = [];
    for (const imp of imports) {
      const resolved = resolveRelativeImport(filePath, imp, fileSet);
      if (resolved) internalEdges.push(resolved);
    }
    if (internalEdges.length > 0) {
      dependencyGraph[filePath] = Array.from(new Set(internalEdges));
    }

    indexedFiles.push({
      path: filePath,
      lineCount,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      category,
      imports: imports.slice(0, 20),
      exports,
      components: comps,
    });
  }

  return {
    framework: detected.framework,
    frameworkReason: detected.reason,
    totalFiles: indexedFiles.length,
    totalLines,
    entryPoints,
    components,
    testFiles,
    configFiles,
    packageJson,
    files: indexedFiles,
    dependencyGraph,
  };
}

export function retrieveRelevantFiles(
  query: string,
  index: CodexProjectIndex,
  files: Record<string, string>,
  maxFiles = 8
): Array<{ path: string; reason: string; content: string }> {
  const tokens = Array.from(
    new Set(
      String(query || "")
        .toLowerCase()
        .replace(/[^a-z0-9_./-]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    )
  );

  const scored = new Map<string, { score: number; reasons: string[] }>();

  const bump = (p: string, pts: number, reason: string) => {
    const cur = scored.get(p) || { score: 0, reasons: [] };
    cur.score += pts;
    if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
    scored.set(p, cur);
  };

  for (const entry of index.files) {
    if (entry.category === "config") bump(entry.path, 6, "config");
    if (entry.category === "entry") bump(entry.path, 8, "entry");
    if (entry.category === "test" && tokens.some((t) => /test|spec|vitest|jest|unit/.test(t))) {
      bump(entry.path, 7, "test");
    }

    const lowerPath = entry.path.toLowerCase();
    const contentLower = (files[entry.path] || "").slice(0, 12000).toLowerCase();
    for (const tok of tokens) {
      if (lowerPath.includes(tok)) {
        bump(entry.path, 10, `path matches "${tok}"`);
      }
      if (entry.exports.some((e) => e.toLowerCase().includes(tok)) || entry.components.some((c) => c.toLowerCase().includes(tok))) {
        bump(entry.path, 9, `symbol matches "${tok}"`);
      }
      if (contentLower.includes(tok)) {
        bump(entry.path, 3, `mentions "${tok}"`);
      }
    }
  }

  // Boost 1-hop import neighbors of top-scoring files
  const topSeeds = Array.from(scored.entries())
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 4)
    .map(([p]) => p);

  for (const seed of topSeeds) {
    const neighbors = index.dependencyGraph[seed] || [];
    for (const n of neighbors) {
      bump(n, 4, `imported by ${seed}`);
    }
  }

  const ranked = Array.from(scored.entries())
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, maxFiles);

  return ranked
    .filter(([p]) => typeof files[p] === "string")
    .map(([p, meta]) => ({
      path: p,
      reason: meta.reasons.slice(0, 3).join(", "),
      content: files[p],
    }));
}

export function formatProjectIndexSummary(index: CodexProjectIndex): string {
  if (index.totalFiles === 0) {
    return `Workspace is empty (target framework: ${index.framework}).`;
  }
  const lines: string[] = [
    `Framework: ${index.framework} (${index.frameworkReason})`,
    `Total Files: ${index.totalFiles} (${index.totalLines} lines)`,
  ];
  if (index.entryPoints.length > 0) {
    lines.push(`Entry Points: ${index.entryPoints.join(", ")}`);
  }
  if (index.configFiles.length > 0) {
    lines.push(`Config Files: ${index.configFiles.join(", ")}`);
  }
  if (index.testFiles.length > 0) {
    lines.push(`Test Files: ${index.testFiles.join(", ")}`);
  }
  if (index.components.length > 0) {
    lines.push(
      `Components: ${index.components
        .slice(0, 20)
        .map((c) => `${c.name} (${c.file})`)
        .join(", ")}`
    );
  }
  if (index.packageJson) {
    const deps = Object.keys(index.packageJson.dependencies || {});
    const devDeps = Object.keys(index.packageJson.devDependencies || {});
    const scripts = Object.keys(index.packageJson.scripts || {});
    lines.push(`package.json deps: ${deps.join(", ") || "none"}`);
    if (devDeps.length > 0) lines.push(`package.json devDeps: ${devDeps.join(", ")}`);
    if (scripts.length > 0) lines.push(`package.json scripts: ${scripts.join(", ")}`);
  }
  lines.push("File Tree:");
  for (const f of index.files.slice(0, 60)) {
    const expStr = f.exports.length > 0 ? ` [exports: ${f.exports.slice(0, 5).join(", ")}]` : "";
    lines.push(`  - ${f.path} (${f.category}, ${f.lineCount}L)${expStr}`);
  }
  if (index.files.length > 60) {
    lines.push(`  ...and ${index.files.length - 60} more files`);
  }
  return lines.join("\n");
}
