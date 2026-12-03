export type VirtualFileLanguage =
  | "typescript"
  | "tsx"
  | "javascript"
  | "jsx"
  | "vue"
  | "html"
  | "css"
  | "scss"
  | "json"
  | "kotlin"
  | "java"
  | "xml"
  | "python"
  | "markdown"
  | "yaml"
  | "shell"
  | "text";

export interface FileTreeFileNode {
  kind: "file";
  name: string;
  path: string;
  parentPath: string;
  extension: string;
  language: VirtualFileLanguage;
  lineCount: number;
  sizeBytes: number;
  isConfig: boolean;
  isEntryPoint: boolean;
}

export interface FileTreeDirectoryNode {
  kind: "directory";
  name: string;
  path: string;
  parentPath: string;
  children: FileTreeNode[];
  fileCount: number;
}

export type FileTreeNode = FileTreeDirectoryNode | FileTreeFileNode;

export interface FileSystemStats {
  fileCount: number;
  directoryCount: number;
  totalLines: number;
  totalBytes: number;
}

const ENTRY_POINT_NAMES = new Set([
  "index.html",
  "src/main.tsx",
  "src/main.ts",
  "src/main.jsx",
  "src/main.js",
  "src/index.tsx",
  "src/index.ts",
  "src/App.tsx",
  "src/App.vue",
  "src/app/app.component.ts",
  "app/page.tsx",
  "app/layout.tsx",
  "pages/index.tsx",
  "main.py",
  "app.py",
]);

const CONFIG_FILE_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "tsconfig.json",
  "tsconfig.app.json",
  "tsconfig.node.json",
  "vite.config.ts",
  "vite.config.js",
  "vite.config.mjs",
  "next.config.ts",
  "next.config.js",
  "next.config.mjs",
  "angular.json",
  "tailwind.config.js",
  "tailwind.config.ts",
  "postcss.config.js",
  "postcss.config.mjs",
  "metadata.json",
  "settings.gradle.kts",
  "gradle.properties",
]);

export function normalizeVfsPath(rawPath: string): string {
  const unified = String(rawPath || "")
    .replace(/\\/g, "/")
    .trim();
  if (!unified) return "";

  const segments = unified.split("/");
  const resolved: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (resolved.length > 0) resolved.pop();
      continue;
    }
    resolved.push(seg);
  }
  return resolved.join("/");
}

export function vfsDirname(filePath: string): string {
  const norm = normalizeVfsPath(filePath);
  const idx = norm.lastIndexOf("/");
  return idx > 0 ? norm.slice(0, idx) : "";
}

export function vfsBasename(filePath: string): string {
  const norm = normalizeVfsPath(filePath);
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function vfsExtname(filePath: string): string {
  const base = vfsBasename(filePath);
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(idx).toLowerCase() : "";
}

export function vfsJoin(...parts: string[]): string {
  return normalizeVfsPath(parts.filter(Boolean).join("/"));
}

export function getParentDirectoryChain(targetPath: string): string[] {
  const norm = normalizeVfsPath(targetPath);
  if (!norm || !norm.includes("/")) return [];
  const parts = norm.split("/");
  parts.pop();
  const chain: string[] = [];
  for (let i = 1; i <= parts.length; i++) {
    chain.push(parts.slice(0, i).join("/"));
  }
  return chain;
}

export function detectFileLanguage(filePath: string): VirtualFileLanguage {
  const ext = vfsExtname(filePath);
  switch (ext) {
    case ".ts":
      return "typescript";
    case ".tsx":
      return "tsx";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".jsx":
      return "jsx";
    case ".vue":
      return "vue";
    case ".html":
    case ".htm":
      return "html";
    case ".css":
      return "css";
    case ".scss":
    case ".sass":
      return "scss";
    case ".json":
      return "json";
    case ".kt":
    case ".kts":
      return "kotlin";
    case ".java":
      return "java";
    case ".xml":
      return "xml";
    case ".py":
      return "python";
    case ".md":
    case ".mdx":
      return "markdown";
    case ".yaml":
    case ".yml":
      return "yaml";
    case ".sh":
      return "shell";
    default:
      return "text";
  }
}

function estimateUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

/**
 * Virtual FileSystem abstraction for Adi Codex workspaces.
 * Manages hierarchical files and directories (including empty folders),
 * relative resolution, tree construction, recursive folder renames/deletions,
 * and bidirectional serialization to flat file maps + explicit directory lists.
 */
export class FileSystem {
  private files = new Map<string, string>();
  private directories = new Set<string>();

  constructor(initialFiles: Record<string, string> = {}, initialDirectories: string[] = []) {
    for (const dir of initialDirectories) {
      this.mkdir(dir);
    }
    for (const [rawPath, content] of Object.entries(initialFiles || {})) {
      if (typeof content !== "string") continue;
      const norm = normalizeVfsPath(rawPath);
      if (!norm) continue;
      this.writeFile(norm, content);
    }
  }

  static fromProject(
    project?: { files?: Record<string, string>; directories?: string[] } | null
  ): FileSystem {
    return new FileSystem(project?.files || {}, project?.directories || []);
  }

  static fromFileMap(files: Record<string, string>, directories: string[] = []): FileSystem {
    return new FileSystem(files, directories);
  }

  clone(): FileSystem {
    return new FileSystem(this.toFileMap(), this.getDirectoryPaths());
  }

  exists(targetPath: string): boolean {
    const norm = normalizeVfsPath(targetPath);
    if (!norm) return true;
    return this.files.has(norm) || this.directories.has(norm);
  }

  isFile(targetPath: string): boolean {
    const norm = normalizeVfsPath(targetPath);
    return Boolean(norm && this.files.has(norm));
  }

  isDirectory(targetPath: string): boolean {
    const norm = normalizeVfsPath(targetPath);
    if (!norm) return true;
    return this.directories.has(norm);
  }

  readFile(filePath: string): string | undefined {
    const norm = normalizeVfsPath(filePath);
    return norm ? this.files.get(norm) : undefined;
  }

  writeFile(filePath: string, content: string): { path: string; created: boolean } {
    const norm = normalizeVfsPath(filePath);
    if (!norm) {
      throw new Error("Invalid empty file path");
    }
    if (this.directories.has(norm)) {
      throw new Error(`Cannot write file over existing directory: ${norm}`);
    }
    const created = !this.files.has(norm);
    for (const ancestor of getParentDirectoryChain(norm)) {
      this.directories.add(ancestor);
    }
    this.files.set(norm, content);
    return { path: norm, created };
  }

  mkdir(dirPath: string): { path: string; created: boolean } {
    const norm = normalizeVfsPath(dirPath);
    if (!norm) {
      throw new Error("Invalid empty directory path");
    }
    if (this.files.has(norm)) {
      throw new Error(`A file already exists at path: ${norm}`);
    }
    const parts = norm.split("/");
    let createdAny = false;
    for (let i = 1; i <= parts.length; i++) {
      const seg = parts.slice(0, i).join("/");
      if (this.files.has(seg)) {
        throw new Error(`Parent path "${seg}" is a file, not a directory.`);
      }
      if (!this.directories.has(seg)) {
        this.directories.add(seg);
        createdAny = true;
      }
    }
    return { path: norm, created: createdAny };
  }

  deleteFile(filePath: string): boolean {
    const norm = normalizeVfsPath(filePath);
    if (!norm) return false;
    return this.files.delete(norm);
  }

  deleteDirectory(dirPath: string): { deletedFiles: string[]; deletedDirs: string[] } {
    const norm = normalizeVfsPath(dirPath);
    if (!norm) return { deletedFiles: [], deletedDirs: [] };
    const prefix = `${norm}/`;

    const deletedFiles: string[] = [];
    for (const fPath of Array.from(this.files.keys())) {
      if (fPath === norm || fPath.startsWith(prefix)) {
        this.files.delete(fPath);
        deletedFiles.push(fPath);
      }
    }

    const deletedDirs: string[] = [];
    for (const dPath of Array.from(this.directories)) {
      if (dPath === norm || dPath.startsWith(prefix)) {
        this.directories.delete(dPath);
        deletedDirs.push(dPath);
      }
    }

    return { deletedFiles, deletedDirs };
  }

  rename(
    oldPath: string,
    newPath: string
  ): {
    ok: boolean;
    kind: "file" | "directory";
    movedFiles: Array<[string, string]>;
    error?: string;
  } {
    const normOld = normalizeVfsPath(oldPath);
    const normNew = normalizeVfsPath(newPath);
    if (!normOld || !normNew) {
      return { ok: false, kind: "file", movedFiles: [], error: "Source and destination paths cannot be empty." };
    }
    if (normOld === normNew) {
      return { ok: true, kind: this.isDirectory(normOld) ? "directory" : "file", movedFiles: [] };
    }

    if (this.files.has(normOld)) {
      if (this.exists(normNew)) {
        return { ok: false, kind: "file", movedFiles: [], error: `Target "${normNew}" already exists.` };
      }
      const content = this.files.get(normOld)!;
      this.files.delete(normOld);
      this.writeFile(normNew, content);
      return { ok: true, kind: "file", movedFiles: [[normOld, normNew]] };
    }

    if (this.directories.has(normOld)) {
      const oldPrefix = `${normOld}/`;
      if (normNew.startsWith(oldPrefix)) {
        return {
          ok: false,
          kind: "directory",
          movedFiles: [],
          error: "Cannot move a directory inside itself.",
        };
      }
      if (this.files.has(normNew) || this.directories.has(normNew)) {
        return { ok: false, kind: "directory", movedFiles: [], error: `Target "${normNew}" already exists.` };
      }

      const movedFiles: Array<[string, string]> = [];
      for (const fPath of Array.from(this.files.keys())) {
        if (fPath.startsWith(oldPrefix)) {
          const nextFile = `${normNew}/${fPath.slice(oldPrefix.length)}`;
          const content = this.files.get(fPath)!;
          this.files.delete(fPath);
          this.files.set(nextFile, content);
          movedFiles.push([fPath, nextFile]);
        }
      }

      const nextDirs = new Set<string>();
      for (const ancestor of getParentDirectoryChain(normNew)) {
        nextDirs.add(ancestor);
      }
      nextDirs.add(normNew);
      for (const dPath of Array.from(this.directories)) {
        if (dPath === normOld) continue;
        if (dPath.startsWith(oldPrefix)) {
          nextDirs.add(`${normNew}/${dPath.slice(oldPrefix.length)}`);
        } else {
          nextDirs.add(dPath);
        }
      }
      this.directories = nextDirs;

      return { ok: true, kind: "directory", movedFiles };
    }

    return { ok: false, kind: "file", movedFiles: [], error: `Path "${normOld}" not found.` };
  }

  resolveRelative(fromFilePath: string, relativeImport: string): string {
    const cleanRel = String(relativeImport || "").trim();
    if (!cleanRel.startsWith(".")) {
      return normalizeVfsPath(cleanRel);
    }
    const baseDir = vfsDirname(fromFilePath);
    return normalizeVfsPath(baseDir ? `${baseDir}/${cleanRel}` : cleanRel);
  }

  listDirectory(dirPath = ""): Array<{ name: string; path: string; type: "file" | "directory" }> {
    const norm = normalizeVfsPath(dirPath);
    const prefix = norm ? `${norm}/` : "";
    const entries = new Map<string, { name: string; path: string; type: "file" | "directory" }>();

    for (const d of this.directories) {
      if (norm && !d.startsWith(prefix)) continue;
      const rest = norm ? d.slice(prefix.length) : d;
      if (!rest) continue;
      const top = rest.split("/")[0];
      const childPath = prefix ? `${prefix}${top}` : top;
      if (!entries.has(childPath)) {
        entries.set(childPath, { name: top, path: childPath, type: "directory" });
      }
    }

    for (const f of this.files.keys()) {
      if (norm && !f.startsWith(prefix)) continue;
      const rest = norm ? f.slice(prefix.length) : f;
      if (!rest) continue;
      if (!rest.includes("/")) {
        entries.set(f, { name: rest, path: f, type: "file" });
      } else {
        const top = rest.split("/")[0];
        const childPath = prefix ? `${prefix}${top}` : top;
        if (!entries.has(childPath)) {
          entries.set(childPath, { name: top, path: childPath, type: "directory" });
        }
      }
    }

    return Array.from(entries.values()).sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  getAllFilePaths(): string[] {
    return Array.from(this.files.keys()).sort((a, b) => a.localeCompare(b));
  }

  getDirectoryPaths(): string[] {
    return Array.from(this.directories).sort((a, b) => a.localeCompare(b));
  }

  toFileMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const key of this.getAllFilePaths()) {
      out[key] = this.files.get(key) ?? "";
    }
    return out;
  }

  getStats(): FileSystemStats {
    let totalLines = 0;
    let totalBytes = 0;
    for (const content of this.files.values()) {
      totalLines += content ? content.split("\n").length : 0;
      totalBytes += estimateUtf8Bytes(content);
    }
    return {
      fileCount: this.files.size,
      directoryCount: this.directories.size,
      totalLines,
      totalBytes,
    };
  }

  getTree(filterQuery = ""): FileTreeNode[] {
    const q = filterQuery.trim().toLowerCase();
    const matchedFiles = new Set<string>();
    const matchedDirs = new Set<string>();

    if (q) {
      for (const fPath of this.files.keys()) {
        if (fPath.toLowerCase().includes(q)) {
          matchedFiles.add(fPath);
          for (const anc of getParentDirectoryChain(fPath)) {
            matchedDirs.add(anc);
          }
        }
      }
      for (const dPath of this.directories) {
        if (dPath.toLowerCase().includes(q)) {
          matchedDirs.add(dPath);
          for (const anc of getParentDirectoryChain(dPath)) {
            matchedDirs.add(anc);
          }
        }
      }
    }

    const dirMap = new Map<string, FileTreeDirectoryNode>();
    const roots: FileTreeNode[] = [];

    const ensureDirNode = (dirPath: string): FileTreeDirectoryNode => {
      const existing = dirMap.get(dirPath);
      if (existing) return existing;
      const parentPath = vfsDirname(dirPath);
      const node: FileTreeDirectoryNode = {
        kind: "directory",
        name: vfsBasename(dirPath),
        path: dirPath,
        parentPath,
        children: [],
        fileCount: 0,
      };
      dirMap.set(dirPath, node);
      if (parentPath) {
        ensureDirNode(parentPath).children.push(node);
      } else {
        roots.push(node);
      }
      return node;
    };

    for (const dPath of this.getDirectoryPaths()) {
      if (q && !matchedDirs.has(dPath)) continue;
      ensureDirNode(dPath);
    }

    for (const fPath of this.getAllFilePaths()) {
      if (q && !matchedFiles.has(fPath)) continue;
      const content = this.files.get(fPath) || "";
      const parentPath = vfsDirname(fPath);
      const base = vfsBasename(fPath);
      const fileNode: FileTreeFileNode = {
        kind: "file",
        name: base,
        path: fPath,
        parentPath,
        extension: vfsExtname(fPath),
        language: detectFileLanguage(fPath),
        lineCount: content ? content.split("\n").length : 0,
        sizeBytes: estimateUtf8Bytes(content),
        isConfig: CONFIG_FILE_NAMES.has(base) || CONFIG_FILE_NAMES.has(fPath),
        isEntryPoint: ENTRY_POINT_NAMES.has(fPath),
      };
      if (parentPath) {
        ensureDirNode(parentPath).children.push(fileNode);
      } else {
        roots.push(fileNode);
      }
    }

    const sortAndCount = (nodes: FileTreeNode[]): number => {
      nodes.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      let count = 0;
      for (const n of nodes) {
        if (n.kind === "directory") {
          n.fileCount = sortAndCount(n.children);
          count += n.fileCount;
        } else {
          count += 1;
        }
      }
      return count;
    };

    sortAndCount(roots);
    return roots;
  }
}

export { FileSystem as CodexFileSystem };
