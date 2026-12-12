import { FileSystem, normalizeVfsPath, vfsExtname } from "./codexFileSystem";

export interface VfsPreviewBundleResult {
  html: string;
  entryFile: string;
  inlinedAssets: string[];
  missingAssets: string[];
}

const VFS_BRIDGE_SCRIPT = `<script data-adi-codex-vfs-bridge="true">
(function() {
  if (window.__ADI_CODEX_BRIDGE__) return;
  window.__ADI_CODEX_BRIDGE__ = true;
  function postToParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, "*");
      }
    } catch (_) {}
  }
  function sendEvent(type, msg, stack, level) {
    postToParent({
      source: "adi-codex-preview",
      type: type,
      level: level || "error",
      message: String(msg || "Unknown runtime error"),
      stack: stack ? String(stack).slice(0, 1200) : ""
    });
  }
  window.addEventListener("error", function(ev) {
    sendEvent("runtime-error", ev.message || (ev.error && ev.error.message) || "Script error", ev.error && ev.error.stack, "error");
  });
  window.addEventListener("unhandledrejection", function(ev) {
    var reason = ev.reason;
    sendEvent("runtime-error", (reason && reason.message) || String(reason || "Unhandled promise rejection"), reason && reason.stack, "error");
  });
  function formatArgs(args) {
    return Array.prototype.slice.call(args).map(function(a) {
      if (typeof a === "string") return a;
      if (a && a.message) return a.message;
      try { return JSON.stringify(a); } catch(_) { return String(a); }
    }).filter(Boolean).join(" ").slice(0, 500);
  }
  var origErr = console.error;
  console.error = function() {
    try { var m = formatArgs(arguments); if (m) sendEvent("console-error", m, "", "error"); } catch (_) {}
    return origErr.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function() {
    try { var m = formatArgs(arguments); if (m) sendEvent("console-warn", m, "", "warn"); } catch (_) {}
    return origWarn.apply(console, arguments);
  };
  var origLog = console.log;
  console.log = function() {
    try { var m = formatArgs(arguments); if (m) sendEvent("console-log", m, "", "log"); } catch (_) {}
    return origLog.apply(console, arguments);
  };
  document.addEventListener("click", function(ev) {
    try {
      var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!a) return;
      var href = (a.getAttribute("href") || "").trim();
      if (!href || href.startsWith("#") || /^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(href)) return;
      ev.preventDefault();
      postToParent({
        source: "adi-codex-preview",
        type: "vfs-navigate",
        route: href.startsWith("/") ? href : "/" + href.replace(/^\\.\\//, "")
      });
    } catch (_) {}
  }, true);
})();
</script>`;

function isExternalRef(ref: string): boolean {
  const trimmed = ref.trim();
  return (
    !trimmed ||
    /^(?:https?:|\/\/|data:|blob:|mailto:|tel:|#)/i.test(trimmed)
  );
}

function resolveVfsAssetPath(fs: FileSystem, entryFile: string, rawRef: string): string | null {
  const cleanRef = rawRef.split("?")[0].split("#")[0].trim();
  if (!cleanRef || isExternalRef(cleanRef)) return null;

  const candidates: string[] = [];
  if (cleanRef.startsWith("/")) {
    const stripped = normalizeVfsPath(cleanRef.slice(1));
    if (stripped) {
      candidates.push(stripped);
      candidates.push(`public/${stripped}`);
    }
  } else {
    candidates.push(fs.resolveRelative(entryFile, cleanRef));
    candidates.push(normalizeVfsPath(cleanRef));
    candidates.push(`public/${normalizeVfsPath(cleanRef)}`);
  }

  for (const cand of candidates) {
    if (cand && fs.isFile(cand)) return cand;
  }
  return null;
}

function toUtf8DataUrl(mime: string, content: string): string {
  try {
    const bytes = new TextEncoder().encode(content);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return `data:${mime};base64,${btoa(bin)}`;
  } catch {
    return `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
  }
}

export function findHtmlEntryInVfs(
  fs: FileSystem,
  options?: { entryFile?: string; route?: string }
): string | null {
  if (options?.entryFile && fs.isFile(options.entryFile)) {
    return options.entryFile;
  }
  const cleanRoute = (options?.route || "/")
    .split("?")[0]
    .split("#")[0]
    .replace(/^\/+|\/+$/g, "");

  if (cleanRoute) {
    const routeCandidates = [
      cleanRoute,
      `${cleanRoute}.html`,
      `${cleanRoute}/index.html`,
      `public/${cleanRoute}`,
      `public/${cleanRoute}.html`,
      `public/${cleanRoute}/index.html`,
    ].map(normalizeVfsPath);
    for (const c of routeCandidates) {
      if (c && fs.isFile(c) && /\.html?$/i.test(c)) {
        return c;
      }
    }
  }

  const defaultCandidates = ["index.html", "public/index.html", "app/index.html", "src/index.html"];
  for (const c of defaultCandidates) {
    if (fs.isFile(c)) return c;
  }

  const anyHtml = fs.getAllFilePaths().find((p) => /\.html?$/i.test(p));
  return anyHtml || null;
}

/**
 * Checks if a project in the virtual FileSystem can be rendered directly as a static HTML/CSS/JS
 * artifact inside an opaque-origin srcDoc iframe (no bundler/server compilation required).
 */
export function isDirectVfsHtmlArtifact(fs: FileSystem, framework?: string): boolean {
  if (framework && framework !== "HTML" && framework !== "Auto") return false;
  if (fs.isFile("package.json")) return false;
  const entry = findHtmlEntryInVfs(fs);
  if (!entry) return false;
  const files = fs.getAllFilePaths();
  // If project contains TS/TSX/JSX/Vue files, require sandbox esbuild/Vite transform rather than raw browser HTML
  return !files.some((f) => /\.(tsx?|jsx|vue)$/i.test(f));
}

/**
 * Resolves HTML, local CSS stylesheets, local scripts (including classic & simple ES module imports),
 * and inline SVG assets from the virtual FileSystem into a self-contained HTML document suitable
 * for rendering inside an isolated <iframe srcDoc=... sandbox="allow-scripts allow-forms allow-modals">.
 */
export function buildVfsHtmlPreviewDocument(
  fs: FileSystem,
  options?: { entryFile?: string; route?: string; projectName?: string }
): VfsPreviewBundleResult | null {
  const entryFile = findHtmlEntryInVfs(fs, options);
  if (!entryFile) return null;

  let html = fs.readFile(entryFile) || "";
  const inlinedAssets: string[] = [];
  const missingAssets: string[] = [];

  // Inline local <link rel="stylesheet" href="..."> tags
  html = html.replace(
    /<link\b([^>]*?)\bhref=(["'])([^"']+)\2([^>]*?)>/gi,
    (full, pre, _q, href, post) => {
      const attrs = `${pre} ${post}`;
      if (!/\brel=["']?stylesheet["']?/i.test(attrs) || isExternalRef(href)) {
        return full;
      }
      const assetPath = resolveVfsAssetPath(fs, entryFile, href);
      if (!assetPath) {
        missingAssets.push(href);
        return full;
      }
      inlinedAssets.push(assetPath);
      const css = (fs.readFile(assetPath) || "").replace(/<\/style>/gi, "<\\/style>");
      return `<style data-vfs-src="${assetPath}">\n${css}\n</style>`;
    }
  );

  // Rewrite relative JS/CSS imports recursively to data URLs for ES module scripts
  const moduleCache = new Map<string, string>();
  const resolveJsModuleDataUrl = (filePath: string, stack = new Set<string>()): string => {
    if (moduleCache.has(filePath)) return moduleCache.get(filePath)!;
    if (stack.has(filePath)) return toUtf8DataUrl("application/javascript", "");
    const nextStack = new Set(stack);
    nextStack.add(filePath);

    let code = fs.readFile(filePath) || "";
    code = code.replace(
      /(from\s+|import\s*\(\s*|import\s+)(["'])(\.{1,2}\/[^"']+|\/[^"']+)\2/g,
      (m, prefix, q, spec) => {
        const resolved = resolveVfsAssetPath(fs, filePath, spec) ||
          resolveVfsAssetPath(fs, filePath, `${spec}.js`) ||
          resolveVfsAssetPath(fs, filePath, `${spec}.mjs`);
        if (!resolved) return m;
        inlinedAssets.push(resolved);
        if (vfsExtname(resolved) === ".css") {
          const cssText = fs.readFile(resolved) || "";
          const styleModule = `const s=document.createElement('style');s.textContent=${JSON.stringify(cssText)};document.head.appendChild(s);`;
          return `${prefix}${q}${toUtf8DataUrl("application/javascript", styleModule)}${q}`;
        }
        if (vfsExtname(resolved) === ".json") {
          const jsonText = fs.readFile(resolved) || "{}";
          return `${prefix}${q}${toUtf8DataUrl("application/javascript", `export default ${jsonText};`)}${q}`;
        }
        return `${prefix}${q}${resolveJsModuleDataUrl(resolved, nextStack)}${q}`;
      }
    );

    const url = toUtf8DataUrl("application/javascript", code);
    moduleCache.set(filePath, url);
    return url;
  };

  // Inline local <script src="..."> tags
  html = html.replace(
    /<script\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*?)>\s*<\/script>/gi,
    (full, pre, _q, src, post) => {
      if (isExternalRef(src)) return full;
      const assetPath = resolveVfsAssetPath(fs, entryFile, src);
      if (!assetPath) {
        missingAssets.push(src);
        return full;
      }
      inlinedAssets.push(assetPath);
      const attrs = `${pre} ${post}`.trim();
      const isModule = /\btype=["']?module["']?/i.test(attrs);
      if (isModule) {
        const modUrl = resolveJsModuleDataUrl(assetPath);
        return `<script type="module" data-vfs-src="${assetPath}" src="${modUrl}"></script>`;
      }
      const scriptBody = (fs.readFile(assetPath) || "").replace(/<\/script>/gi, "<\\/script>");
      return `<script ${attrs} data-vfs-src="${assetPath}">\n${scriptBody}\n</script>`;
    }
  );

  // Inline local SVG/image <img src="..."> tags from VFS when present
  html = html.replace(
    /<img\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*?)>/gi,
    (full, pre, _q, src, post) => {
      if (isExternalRef(src)) return full;
      const assetPath = resolveVfsAssetPath(fs, entryFile, src);
      if (!assetPath) return full;
      const ext = vfsExtname(assetPath);
      if (ext === ".svg") {
        inlinedAssets.push(assetPath);
        const dataUrl = toUtf8DataUrl("image/svg+xml", fs.readFile(assetPath) || "");
        return `<img${pre} src="${dataUrl}"${post}>`;
      }
      return full;
    }
  );

  // Ensure proper HTML wrapper and inject bridge first inside <head>
  if (!/<html[\s>]/i.test(html)) {
    const safeTitle = String(options?.projectName || "Adi Codex Preview").replace(/</g, "&lt;");
    html = `<!doctype html><html><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${safeTitle}</title>${VFS_BRIDGE_SCRIPT}</head><body>${html}</body></html>`;
  } else if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${VFS_BRIDGE_SCRIPT}`);
  } else if (/<body[^>]*>/i.test(html)) {
    html = html.replace(/<body[^>]*>/i, (m) => `<head>${VFS_BRIDGE_SCRIPT}</head>\n${m}`);
  } else {
    html = `${VFS_BRIDGE_SCRIPT}\n${html}`;
  }

  return {
    html,
    entryFile,
    inlinedAssets: Array.from(new Set(inlinedAssets)),
    missingAssets: Array.from(new Set(missingAssets)),
  };
}
