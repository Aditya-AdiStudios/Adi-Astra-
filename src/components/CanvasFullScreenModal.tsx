import React, { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import { 
  X, MoreVertical, Code2, Play, Download, Copy, Check, 
  Smartphone, Monitor, Tablet, RefreshCw, Loader2 
} from "lucide-react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus, vs } from "react-syntax-highlighter/dist/cjs/styles/prism";

export type CanvasFileLanguage =
  | "html"
  | "jsx"
  | "tsx"
  | "css"
  | "js"
  | "ts"
  | "py"
  | "svg"
  | "md";

export interface ExtractedCanvasResult {
  cleanCode: string;
  rawSnippet: string;
  isSvg: boolean;
  language: CanvasFileLanguage;
  fileExtension: string;
  displayLabel: string;
  mimeType: string;
  prismLanguage: string;
}

function normalizeCanvasLanguage(lang?: string): CanvasFileLanguage | null {
  if (!lang) return null;
  const l = lang.trim().toLowerCase();
  if (l === "html" || l === "htm") return "html";
  if (l === "jsx" || l === "react" || l === "reactjs") return "jsx";
  if (l === "tsx" || l === "react-ts" || l === "react-tsx") return "tsx";
  if (l === "css" || l === "scss") return "css";
  if (l === "js" || l === "javascript" || l === "mjs") return "js";
  if (l === "ts" || l === "typescript") return "ts";
  if (l === "py" || l === "python" || l === "python3") return "py";
  if (l === "svg" || l === "xml") return "svg";
  if (l === "md" || l === "markdown") return "md";
  return null;
}

function detectCanvasLanguage(raw: string, explicitLang?: CanvasFileLanguage | null): CanvasFileLanguage {
  if (explicitLang && explicitLang !== "svg") {
    // Allow svg override only if it's genuinely an SVG document
    if (explicitLang === "html" && /^\s*<svg[\s\S]*<\/svg>\s*$/i.test(raw)) {
      return "svg";
    }
    return explicitLang;
  }
  if (explicitLang === "svg") {
    if (/<svg[\s>]/i.test(raw)) return "svg";
  }

  const trimmed = raw.trim();
  if (/<svg[\s\S]*?(?:<\/svg>|$)/i.test(trimmed) && !/<!DOCTYPE\s+html|<html/i.test(trimmed) && !/import\s+React|function\s+App|export\s+default/i.test(trimmed)) {
    return "svg";
  }
  if (/<!DOCTYPE\s+html|<html[\s>]/i.test(trimmed)) {
    return "html";
  }
  if (/import\s+React|export\s+default|React\.FC|ReactDOM|useState\s*\(|useEffect\s*\(|className=/.test(trimmed)) {
    if (/:\s*(string|number|boolean|React\.FC|JSX\.Element|HTMLElement|any|void)\b|interface\s+\w+|type\s+\w+\s*=/.test(trimmed)) {
      return "tsx";
    }
    return "jsx";
  }
  if (/^\s*(?:@keyframes|@media|@import|:root|\.[a-zA-Z_-][\w-]*|#[a-zA-Z_-][\w-]*|[a-zA-Z][a-zA-Z0-9,\s.*>+~:[\]="'-]*)\s*\{[\s\S]*?:\s*[^;]+;[\s\S]*?\}/m.test(trimmed) && !/<[a-z][\s\S]*?>/i.test(trimmed)) {
    return "css";
  }
  if (/^\s*(?:def\s+\w+\s*\(|from\s+[\w.]+\s+import\s+|import\s+(?:math|sys|os|json|random|time|re|datetime|collections|itertools|numpy|turtle|tkinter)|print\s*\(|if\s+__name__\s*==)/m.test(trimmed)) {
    return "py";
  }
  if (/<(?:div|section|header|main|canvas|style|script|h1|h2|p|button|form)\b/i.test(trimmed)) {
    return "html";
  }
  if (/^\s*(?:#{1,6}\s+\S|[-*+]\s+\S|\d+\.\s+\S|>\s+\S|\|.+\|)/m.test(trimmed) && !/\b(?:const|let|var|function|return|document\.|window\.)\b/.test(trimmed)) {
    return "md";
  }
  if (/\b(?:function\s+\w+|const\s+\w+|let\s+\w+|var\s+\w+|console\.log|document\.getElementById|document\.querySelector|=>)\b/.test(trimmed)) {
    if (/:\s*(string|number|boolean|void|any)\b|interface\s+\w+/.test(trimmed)) {
      return "ts";
    }
    return "js";
  }
  return "html";
}

function getCanvasMeta(lang: CanvasFileLanguage): {
  fileExtension: string;
  displayLabel: string;
  mimeType: string;
  prismLanguage: string;
} {
  switch (lang) {
    case "svg":
      return { fileExtension: "svg", displayLabel: "SVG (.svg)", mimeType: "image/svg+xml;charset=utf-8", prismLanguage: "xml" };
    case "jsx":
      return { fileExtension: "jsx", displayLabel: "React (.jsx)", mimeType: "text/jsx;charset=utf-8", prismLanguage: "jsx" };
    case "tsx":
      return { fileExtension: "tsx", displayLabel: "React (.tsx)", mimeType: "text/tsx;charset=utf-8", prismLanguage: "tsx" };
    case "css":
      return { fileExtension: "css", displayLabel: "CSS (.css)", mimeType: "text/css;charset=utf-8", prismLanguage: "css" };
    case "js":
      return { fileExtension: "js", displayLabel: "JavaScript (.js)", mimeType: "application/javascript;charset=utf-8", prismLanguage: "javascript" };
    case "ts":
      return { fileExtension: "ts", displayLabel: "TypeScript (.ts)", mimeType: "text/typescript;charset=utf-8", prismLanguage: "typescript" };
    case "py":
      return { fileExtension: "py", displayLabel: "Python (.py)", mimeType: "text/x-python;charset=utf-8", prismLanguage: "python" };
    case "md":
      return { fileExtension: "md", displayLabel: "Markdown (.md)", mimeType: "text/markdown;charset=utf-8", prismLanguage: "markdown" };
    case "html":
    default:
      return { fileExtension: "html", displayLabel: "HTML (.html)", mimeType: "text/html;charset=utf-8", prismLanguage: "html" };
  }
}

function safeInlineScriptContent(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

function buildSvgPreviewHtml(cleanSvg: string, appName?: string, isDarkMode?: boolean): string {
  const defaultIsLight = isDarkMode === false;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || "SVG Preview"}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      font-family: system-ui, -apple-system, sans-serif;
    }
    body {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: #050505;
      transition: background 0.3s ease;
    }
    body.light-theme {
      background: #F8F9FC;
    }
    body.checker-theme {
      background: ${defaultIsLight ? "#F8F9FC" : "#0d0e15"};
      background-image: 
        linear-gradient(45deg, ${defaultIsLight ? "rgba(15, 23, 42, 0.06)" : "#161824"} 25%, transparent 25%), 
        linear-gradient(-45deg, ${defaultIsLight ? "rgba(15, 23, 42, 0.06)" : "#161824"} 25%, transparent 25%), 
        linear-gradient(45deg, transparent 75%, ${defaultIsLight ? "rgba(15, 23, 42, 0.06)" : "#161824"} 75%), 
        linear-gradient(-45deg, transparent 75%, ${defaultIsLight ? "rgba(15, 23, 42, 0.06)" : "#161824"} 75%);
      background-size: 20px 20px;
    }
    .svg-viewport {
      flex: 1; width: 100%; height: 100%; display: flex;
      align-items: center; justify-content: center; overflow: auto; padding: 24px;
    }
    .svg-wrapper {
      max-width: 95%; max-height: 85vh; display: flex;
      align-items: center; justify-content: center;
      filter: drop-shadow(0 12px 30px ${defaultIsLight ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.45)"});
      transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .svg-wrapper svg {
      max-width: 100%; max-height: 80vh; width: auto; height: auto; display: block;
    }
    .toolbar {
      position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
      background: rgba(18, 20, 30, 0.9); backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 9999px;
      padding: 6px 14px; display: flex; align-items: center; gap: 8px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.5); z-index: 50; color: #e2e8f0; font-size: 12px;
    }
    .toolbar button {
      background: none; border: none; color: #94a3b8; cursor: pointer;
      padding: 5px 9px; border-radius: 9999px; font-weight: 500; font-size: 12px;
      transition: all 0.15s ease;
    }
    .toolbar button:hover { color: #fff; background: rgba(255,255,255,0.1); }
    .zoom-val { min-width: 44px; text-align: center; font-weight: 600; color: #f8fafc; }
  </style>
</head>
<body class="${defaultIsLight ? "light-theme" : ""}">
  <div class="svg-viewport" id="viewport">
    <div class="svg-wrapper" id="svgContainer">
      ${cleanSvg}
    </div>
  </div>
  <div class="toolbar">
    <button onclick="zoom(-0.25)" title="Zoom Out">−</button>
    <span class="zoom-val" id="zoomText">100%</span>
    <button onclick="zoom(0.25)" title="Zoom In">+</button>
    <button onclick="resetZoom()" title="Reset">Reset</button>
    <span style="opacity:0.3">|</span>
    <button onclick="toggleTheme()" title="Toggle Theme">🎨 Theme</button>
  </div>
  <script>
    let curZoom = 1;
    let themeIdx = ${defaultIsLight ? 1 : 0};
    const themes = ['', 'light-theme', 'checker-theme'];
    const c = document.getElementById('svgContainer');
    const zt = document.getElementById('zoomText');
    function apply() { c.style.transform = 'scale(' + curZoom + ')'; zt.textContent = Math.round(curZoom * 100) + '%'; }
    function zoom(d) { curZoom = Math.max(0.2, Math.min(5, curZoom + d)); apply(); }
    function resetZoom() { curZoom = 1; apply(); }
    function toggleTheme() { themeIdx = (themeIdx + 1) % themes.length; document.body.className = themes[themeIdx]; }
  </script>
</body>
</html>`;
}

function buildReactPreviewHtml(raw: string, appName?: string, isDarkMode?: boolean): string {
  // Identify default export symbol if not named App
  let defaultSymbol = "";
  const defaultFnMatch = raw.match(/export\s+default\s+function\s+([a-zA-Z0-9_]+)/);
  const defaultClsMatch = raw.match(/export\s+default\s+class\s+([a-zA-Z0-9_]+)/);
  const defaultIdMatch = raw.match(/export\s+default\s+([a-zA-Z0-9_]+)\s*;?/);
  if (defaultFnMatch?.[1]) defaultSymbol = defaultFnMatch[1];
  else if (defaultClsMatch?.[1]) defaultSymbol = defaultClsMatch[1];
  else if (defaultIdMatch?.[1] && !["function", "class", "async"].includes(defaultIdMatch[1])) {
    defaultSymbol = defaultIdMatch[1];
  } else {
    // Fallback to any top-level PascalCase component declaration
    const pascalMatch = raw.match(/(?:function|const)\s+([A-Z][a-zA-Z0-9_]*)\s*(?:=|\()/);
    if (pascalMatch?.[1]) defaultSymbol = pascalMatch[1];
  }

  let browserCode = raw
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, "")
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, "")
    .replace(/export\s+default\s+function\s*\(/g, "function __AdiDefaultExport(")
    .replace(/export\s+default\s+function\s+([a-zA-Z0-9_]+)/g, "function $1")
    .replace(/export\s+default\s+class\s+([a-zA-Z0-9_]+)/g, "class $1")
    .replace(/export\s+default\s+([a-zA-Z0-9_]+)\s*;?/g, "")
    .replace(/export\s+(?=(?:const|let|var|function|class|type|interface|enum)\b)/g, "");

  browserCode = safeInlineScriptContent(browserCode);
  const defaultMountCheck = defaultSymbol
    ? `typeof ${defaultSymbol} !== 'undefined' ? React.createElement(${defaultSymbol}) : `
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || "React Canvas App"}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    body { margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
  </style>
</head>
<body class="${isDarkMode ? "bg-slate-950 text-white" : "bg-slate-50 text-slate-900"} min-h-screen">
  <div id="root"></div>
  <div id="react-error-banner" style="display:none;margin:16px;padding:16px;border-radius:12px;background:#450a0a;color:#fecaca;border:1px solid #ef4444;font-family:monospace;white-space:pre-wrap;font-size:13px;"></div>
  <script>
    window.addEventListener('error', function(e) {
      var banner = document.getElementById('react-error-banner');
      if (banner) { banner.style.display = 'block'; banner.textContent = 'Runtime Error: ' + (e.message || e.error); }
    });
  </script>
  <script type="text/babel" data-presets="react,typescript">
    const { useState, useEffect, useRef, useMemo, useCallback, createContext, useContext, Fragment } = React;
    ${browserCode}
    try {
      const rootEl = document.getElementById('root');
      const resolvedComp =
        ${defaultMountCheck}
        (typeof __AdiDefaultExport !== 'undefined' ? React.createElement(__AdiDefaultExport) :
         typeof App !== 'undefined' ? React.createElement(App) :
         typeof Main !== 'undefined' ? React.createElement(Main) :
         React.createElement('div', { className: 'p-8 text-center opacity-75' }, 'React component compiled. Define and export a default component to render UI.'));
      ReactDOM.createRoot(rootEl).render(resolvedComp);
    } catch (err) {
      const banner = document.getElementById('react-error-banner');
      if (banner) { banner.style.display = 'block'; banner.textContent = 'Render Error: ' + (err && err.message ? err.message : String(err)); }
    }
  </script>
</body>
</html>`;
}

function buildCssPreviewHtml(raw: string, appName?: string, isDarkMode?: boolean): string {
  const safeCss = raw.replace(/<\/style/gi, "<\\/style");
  const classMatches = Array.from(new Set(Array.from(raw.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)).map((m) => m[1]))).slice(0, 12);
  const idMatches = Array.from(new Set(Array.from(raw.matchAll(/#([a-zA-Z_][a-zA-Z0-9_-]*)(?=[\s{,:])/g)).map((m) => m[1]))).slice(0, 6);
  const keyframesMatches = Array.from(new Set(Array.from(raw.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)).map((m) => m[1])));
  const initialClasses = classMatches.join(" ");
  const firstId = idMatches[0] || "";
  const previewTitle = (appName || "Aura Boat").replace(/^css\s+/i, "");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || "CSS Live Studio"}</title>
  <style id="canvas-base-reset">
    * { box-sizing: border-box; }
    body.adi-css-host {
      margin: 0; min-height: 100vh; display: flex; flex-direction: column;
      font-family: system-ui, -apple-system, sans-serif;
      background: ${isDarkMode ? "#070911" : "#f1f5f9"};
      color: ${isDarkMode ? "#f8fafc" : "#0f172a"};
      transition: background 0.25s ease, color 0.25s ease;
    }
    .adi-bar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
      padding: 12px 18px; border-bottom: 1px solid ${isDarkMode ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.1)"};
      background: ${isDarkMode ? "rgba(15,18,30,0.85)" : "rgba(255,255,255,0.9)"}; font-size: 12px;
    }
    .adi-pills { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .adi-pill {
      padding: 4px 10px; border-radius: 999px; font-family: monospace; font-size: 11px;
      background: ${isDarkMode ? "rgba(59,130,246,0.18)" : "rgba(59,130,246,0.12)"};
      color: ${isDarkMode ? "#93c5fd" : "#1d4ed8"}; border: 1px solid rgba(59,130,246,0.3); cursor: pointer;
    }
    .adi-stage {
      flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
      padding: 36px 20px; gap: 24px; min-height: 360px;
    }
    .adi-hint { font-size: 12px; opacity: 0.6; text-align: center; }
  </style>
  <style id="user-css-preview">
    ${safeCss}
  </style>
</head>
<body class="adi-css-host">
  <div class="adi-bar">
    <div class="adi-pills">
      <strong style="margin-right:4px;">CSS Live Stage</strong>
      ${classMatches.map((c) => `<button type="button" class="adi-pill" onclick="applyClass('${c}')">.${c}</button>`).join("")}
      ${keyframesMatches.map((k) => `<span class="adi-pill" style="border-color:rgba(168,85,247,0.35);color:#c084fc;">@keyframes ${k}</span>`).join("")}
    </div>
    <button type="button" class="adi-pill" onclick="toggleHostBg()">Toggle Stage Bg</button>
  </div>
  <main class="adi-stage">
    <div id="${firstId || "preview-target"}" class="${initialClasses}" style="transition:all 0.25s ease;">
      <span class="${initialClasses}">${previewTitle}</span>
    </div>
    <p class="adi-hint">Live CSS stylesheet rendered on interactive stage. Click any detected class badge to isolate it.</p>
  </main>
  <script>
    var darkStage = ${Boolean(isDarkMode)};
    function toggleHostBg() {
      darkStage = !darkStage;
      document.body.style.background = darkStage ? '#070911' : '#f8fafc';
      document.body.style.color = darkStage ? '#f8fafc' : '#0f172a';
    }
    function applyClass(cls) {
      var el = document.getElementById('${firstId || "preview-target"}');
      if (!el) return;
      el.className = cls;
      if (el.firstElementChild) el.firstElementChild.className = cls;
    }
  </script>
</body>
</html>`;
}

function buildJsPreviewHtml(raw: string, isTypeScript: boolean, appName?: string, isDarkMode?: boolean): string {
  const safeCode = safeInlineScriptContent(raw);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || (isTypeScript ? "TypeScript Runner" : "JavaScript Runner")}</title>
  ${isTypeScript ? '<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>' : ""}
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; flex-direction: column;
      font-family: system-ui, -apple-system, sans-serif;
      background: ${isDarkMode ? "#090b10" : "#f8fafc"};
      color: ${isDarkMode ? "#f1f5f9" : "#0f172a"};
    }
    .runner-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 16px; border-bottom: 1px solid ${isDarkMode ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.1)"};
      background: ${isDarkMode ? "#111420" : "#ffffff"}; font-size: 12px; font-weight: 600;
    }
    .btn {
      padding: 5px 12px; border-radius: 8px; border: 1px solid rgba(59,130,246,0.4);
      background: #2563eb; color: #fff; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .btn-ghost {
      background: transparent; color: inherit; border-color: ${isDarkMode ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.18)"};
    }
    .stage-grid { flex: 1; display: grid; grid-template-rows: 1fr auto; min-height: 0; }
    #app-stage {
      padding: 16px; display: flex; flex-direction: column; align-items: center; justify-content: center;
      position: relative; overflow: auto;
    }
    #app { width: 100%; }
    #canvas { max-width: 100%; display: block; margin: 0 auto; border-radius: 10px; }
    .console-box {
      max-height: 42vh; min-height: 140px; overflow: auto; padding: 12px 16px;
      border-top: 1px solid ${isDarkMode ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.12)"};
      background: ${isDarkMode ? "#05070b" : "#0f172a"}; color: #e2e8f0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.55;
    }
    .log-line { padding: 2px 0; border-bottom: 1px solid rgba(255,255,255,0.05); white-space: pre-wrap; word-break: break-word; }
    .log-warn { color: #fbbf24; }
    .log-error { color: #f87171; }
    .log-info { color: #60a5fa; }
  </style>
</head>
<body>
  <div class="runner-header">
    <span>${isTypeScript ? "TypeScript" : "JavaScript"} Interactive Sandbox</span>
    <div style="display:flex;gap:8px;">
      <button class="btn btn-ghost" onclick="clearConsole()">Clear</button>
      <button class="btn" onclick="executeUserCode()">▶ Run</button>
    </div>
  </div>
  <div class="stage-grid">
    <div id="app-stage">
      <div id="app"></div>
      <canvas id="canvas"></canvas>
    </div>
    <div class="console-box" id="console-output">
      <div class="log-line log-info">// Console Ready</div>
    </div>
  </div>
  <script type="text/plain" id="__user_js_source">${safeCode}</script>
  <script>
    const outEl = document.getElementById('console-output');
    function appendLog(type, args) {
      const line = document.createElement('div');
      line.className = 'log-line ' + (type === 'warn' ? 'log-warn' : type === 'error' ? 'log-error' : type === 'info' ? 'log-info' : '');
      const text = Array.from(args).map(a => {
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a, null, 2); } catch { return String(a); }
        }
        return String(a);
      }).join(' ');
      line.textContent = (type === 'error' ? '✖ ' : type === 'warn' ? '⚠ ' : '› ') + text;
      outEl.appendChild(line);
      outEl.scrollTop = outEl.scrollHeight;
    }
    const origLog = console.log, origWarn = console.warn, origErr = console.error, origInfo = console.info;
    console.log = (...a) => { origLog(...a); appendLog('log', a); };
    console.warn = (...a) => { origWarn(...a); appendLog('warn', a); };
    console.error = (...a) => { origErr(...a); appendLog('error', a); };
    console.info = (...a) => { origInfo(...a); appendLog('info', a); };
    window.addEventListener('error', (e) => appendLog('error', [e.message || e.error]));
    function clearConsole() { outEl.innerHTML = ''; }
    function executeUserCode() {
      const rawSrc = document.getElementById('__user_js_source').textContent || '';
      try {
        let runnable = rawSrc;
        ${isTypeScript ? "runnable = Babel.transform(rawSrc, { presets: ['typescript'], filename: 'index.ts' }).code;" : ""}
        const fn = new Function(runnable);
        fn();
      } catch (err) {
        appendLog('error', [err && err.stack ? err.stack : String(err)]);
      }
    }
    executeUserCode();
  </script>
</body>
</html>`;
}

function buildPythonPreviewHtml(raw: string, appName?: string, isDarkMode?: boolean): string {
  const safePy = safeInlineScriptContent(raw);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || "Python 3 Sandbox"}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; flex-direction: column;
      font-family: system-ui, -apple-system, sans-serif;
      background: ${isDarkMode ? "#080a0f" : "#f8fafc"};
      color: ${isDarkMode ? "#f8fafc" : "#0f172a"};
    }
    .py-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 18px; border-bottom: 1px solid ${isDarkMode ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.1)"};
      background: ${isDarkMode ? "#101420" : "#ffffff"}; font-size: 13px; font-weight: 600;
    }
    .py-badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px;
      border-radius: 999px; font-size: 11px; font-weight: 600;
      background: rgba(16,185,129,0.15); color: #10b981;
    }
    .py-btn {
      padding: 6px 14px; border-radius: 8px; border: none; background: #2563eb; color: #fff;
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .py-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .py-terminal {
      flex: 1; margin: 14px; padding: 16px; border-radius: 14px; overflow: auto;
      background: #0b0f19; color: #e2e8f0; border: 1px solid rgba(255,255,255,0.1);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.6;
      white-space: pre-wrap; word-break: break-word;
    }
    .py-err { color: #f87171; }
    .py-sys { color: #60a5fa; }
  </style>
</head>
<body>
  <div class="py-header">
    <div style="display:flex;align-items:center;gap:10px;">
      <span>🐍 Python 3 Live Runtime</span>
      <span class="py-badge" id="py-status">Loading Pyodide...</span>
    </div>
    <button class="py-btn" id="run-btn" onclick="runPython()" disabled>▶ Run Script</button>
  </div>
  <div class="py-terminal" id="py-output"><span class="py-sys">Initializing Python 3 WebAssembly runtime...</span>\n</div>
  <script type="text/plain" id="__python_source">${safePy}</script>
  <script src="https://cdn.jsdelivr.net/pyodide/v0.25.1/full/pyodide.js"></script>
  <script>
    let pyodideInstance = null;
    const term = document.getElementById('py-output');
    const statusEl = document.getElementById('py-status');
    const runBtn = document.getElementById('run-btn');
    function writeOut(txt, cls) {
      const span = document.createElement('span');
      if (cls) span.className = cls;
      span.textContent = txt;
      term.appendChild(span);
      term.scrollTop = term.scrollHeight;
    }
    async function initPy() {
      try {
        pyodideInstance = await loadPyodide({
          stdout: (s) => writeOut(s + '\\n'),
          stderr: (s) => writeOut(s + '\\n', 'py-err')
        });
        statusEl.textContent = 'Ready (Python 3.11)';
        runBtn.disabled = false;
        await runPython();
      } catch (err) {
        statusEl.textContent = 'Runtime Failed';
        statusEl.style.color = '#f87171';
        writeOut('\\nFailed to load Python WASM runtime: ' + (err && err.message ? err.message : String(err)) + '\\n', 'py-err');
      }
    }
    async function runPython() {
      if (!pyodideInstance) return;
      const src = document.getElementById('__python_source').textContent || '';
      term.innerHTML = '';
      const t0 = performance.now();
      runBtn.disabled = true;
      statusEl.textContent = 'Running...';
      try {
        await pyodideInstance.runPythonAsync(src);
        const ms = Math.round(performance.now() - t0);
        if (!term.textContent.trim()) {
          writeOut('(Program exited with code 0 — no stdout output)', 'py-sys');
        }
        statusEl.textContent = 'Completed (' + ms + ' ms)';
      } catch (err) {
        writeOut('\\n' + (err && err.message ? err.message : String(err)) + '\\n', 'py-err');
        statusEl.textContent = 'Exited with error';
      } finally {
        runBtn.disabled = false;
      }
    }
    initPy();
  </script>
</body>
</html>`;
}

function buildMarkdownPreviewHtml(raw: string, appName?: string, isDarkMode?: boolean): string {
  const safeMd = safeInlineScriptContent(raw);
  const dark = Boolean(isDarkMode);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || "Markdown Preview"}</title>
  <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; padding: 32px 20px;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: ${dark ? "#090b10" : "#f8fafc"};
      color: ${dark ? "#e2e8f0" : "#1e293b"};
      line-height: 1.75;
    }
    .md-article {
      max-width: 820px; margin: 0 auto; padding: 32px 36px; border-radius: 18px;
      background: ${dark ? "#10131d" : "#ffffff"};
      border: 1px solid ${dark ? "rgba(255,255,255,0.08)" : "#e2e8f0"};
      box-shadow: 0 10px 30px ${dark ? "rgba(0,0,0,0.4)" : "rgba(15,23,42,0.06)"};
    }
    .md-article h1, .md-article h2, .md-article h3 {
      color: ${dark ? "#ffffff" : "#0f172a"}; margin-top: 1.4em; margin-bottom: 0.6em; line-height: 1.3;
    }
    .md-article h1 { font-size: 2rem; border-bottom: 1px solid ${dark ? "rgba(255,255,255,0.1)" : "#e2e8f0"}; padding-bottom: 0.35em; margin-top: 0; }
    .md-article h2 { font-size: 1.45rem; }
    .md-article p { margin: 0.9em 0; }
    .md-article a { color: #3b82f6; text-decoration: underline; }
    .md-article code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em;
      padding: 2px 6px; border-radius: 6px;
      background: ${dark ? "rgba(255,255,255,0.08)" : "#f1f5f9"};
    }
    .md-article pre {
      padding: 14px 16px; border-radius: 12px; overflow: auto;
      background: ${dark ? "#06080d" : "#0f172a"}; color: #e2e8f0;
    }
    .md-article pre code { background: transparent; padding: 0; color: inherit; }
    .md-article blockquote {
      margin: 1em 0; padding: 0.6em 1em; border-left: 4px solid #3b82f6;
      background: ${dark ? "rgba(59,130,246,0.08)" : "rgba(59,130,246,0.06)"}; border-radius: 0 8px 8px 0;
    }
    .md-article table { width: 100%; border-collapse: collapse; margin: 1.2em 0; }
    .md-article th, .md-article td {
      padding: 8px 12px; border: 1px solid ${dark ? "rgba(255,255,255,0.12)" : "#cbd5e1"}; text-align: left;
    }
    .md-article th { background: ${dark ? "rgba(255,255,255,0.05)" : "#f8fafc"}; }
  </style>
</head>
<body>
  <article class="md-article" id="md-content"></article>
  <script type="text/plain" id="__md_source">${safeMd}</script>
  <script>
    const src = document.getElementById('__md_source').textContent || '';
    const target = document.getElementById('md-content');
    if (typeof marked !== 'undefined' && marked.parse) {
      target.innerHTML = marked.parse(src, { breaks: true, gfm: true });
    } else {
      target.innerText = src;
    }
  </script>
</body>
</html>`;
}

export interface CanvasFullScreenModalProps {
  isOpen: boolean;
  onClose: () => void;
  appName: string;
  code: string;
  isDarkMode: boolean;
  initialTab?: "preview" | "code";
  language?: string;
}

/**
 * Ultra-robust extractor for Canvas single-file apps (.html, .jsx, .tsx, .css, .js, .ts, .py, .svg, .md)
 */
export function extractCanvasRunnableCode(
  rawCode: string,
  appName?: string,
  isDarkMode?: boolean,
  languageHint?: string
): ExtractedCanvasResult {
  if (!rawCode) {
    return {
      cleanCode: "<!DOCTYPE html><html><body style='background:#111;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;'><p>No code available to preview.</p></body></html>",
      rawSnippet: "",
      isSvg: false,
      language: "html",
      fileExtension: "html",
      displayLabel: "HTML (.html)",
      mimeType: "text/html;charset=utf-8",
      prismLanguage: "html",
    };
  }

  let raw = rawCode.trim();
  let fenceLang: CanvasFileLanguage | null = normalizeCanvasLanguage(languageHint);

  // 1. If wrapped in <adi-canvas ...>
  const canvasMatch = raw.match(/<adi-canvas(?:\s+app-name="[^"]*")?>([\s\S]*?)(?:<\/adi-canvas>|$)/i);
  if (canvasMatch && canvasMatch[1]) {
    raw = canvasMatch[1].trim();
  }

  // 2. Capture fence language tag before removing markdown code fence markers
  const codeBlockMatch = raw.match(/```([a-zA-Z0-9_-]*)\s*([\s\S]*?)(?:```|$)/i);
  if (codeBlockMatch && codeBlockMatch[2] !== undefined) {
    const capturedLang = normalizeCanvasLanguage(codeBlockMatch[1]);
    if (capturedLang) fenceLang = capturedLang;
    raw = codeBlockMatch[2].trim();
  } else {
    raw = raw.replace(/^```[a-zA-Z0-9_-]*\n?/i, "").replace(/```\s*$/i, "").trim();
  }

  // 3. Remove any remaining stray tags
  raw = raw.replace(/<adi-canvas[^>]*>/gi, "").replace(/<\/adi-canvas>/gi, "").trim();

  // 4. Detect true single-file format
  const detectedLang = detectCanvasLanguage(raw, fenceLang);
  const meta = getCanvasMeta(detectedLang);

  if (detectedLang === "svg") {
    const svgMatch = raw.match(/<svg[\s\S]*?(?:<\/svg>|$)/i);
    const cleanSvg = svgMatch ? svgMatch[0] : raw;
    return {
      cleanCode: buildSvgPreviewHtml(cleanSvg, appName, isDarkMode),
      rawSnippet: cleanSvg,
      isSvg: true,
      language: "svg",
      ...meta,
    };
  }

  if (detectedLang === "jsx" || detectedLang === "tsx") {
    return {
      cleanCode: buildReactPreviewHtml(raw, appName, isDarkMode),
      rawSnippet: raw,
      isSvg: false,
      language: detectedLang,
      ...meta,
    };
  }

  if (detectedLang === "css") {
    return {
      cleanCode: buildCssPreviewHtml(raw, appName, isDarkMode),
      rawSnippet: raw,
      isSvg: false,
      language: "css",
      ...meta,
    };
  }

  if (detectedLang === "js" || detectedLang === "ts") {
    return {
      cleanCode: buildJsPreviewHtml(raw, detectedLang === "ts", appName, isDarkMode),
      rawSnippet: raw,
      isSvg: false,
      language: detectedLang,
      ...meta,
    };
  }

  if (detectedLang === "py") {
    return {
      cleanCode: buildPythonPreviewHtml(raw, appName, isDarkMode),
      rawSnippet: raw,
      isSvg: false,
      language: "py",
      ...meta,
    };
  }

  if (detectedLang === "md") {
    return {
      cleanCode: buildMarkdownPreviewHtml(raw, appName, isDarkMode),
      rawSnippet: raw,
      isSvg: false,
      language: "md",
      ...meta,
    };
  }

  // HTML document or fragment
  if (/<!DOCTYPE\s+html|<html/i.test(raw)) {
    let complete = raw;
    if (!complete.includes("</html>")) {
      complete += "\n</body></html>";
    }
    return {
      cleanCode: complete,
      rawSnippet: raw,
      isSvg: false,
      language: "html",
      ...meta,
    };
  }

  const fullHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appName || "Canvas App"}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; }
  </style>
</head>
<body class="${isDarkMode ? "bg-slate-900 text-white" : "bg-slate-50 text-slate-900"} min-h-screen">
  ${raw}
</body>
</html>`;

  return {
    cleanCode: fullHtml,
    rawSnippet: raw,
    isSvg: false,
    language: "html",
    ...meta,
  };
}

export const CanvasFullScreenModal: React.FC<CanvasFullScreenModalProps> = ({
  isOpen,
  onClose,
  appName,
  code,
  isDarkMode,
  initialTab = "preview",
  language: languageHint
}) => {
  const [activeTab, setActiveTab] = useState<"preview" | "code">(initialTab);
  const [isCodeLoading, setIsCodeLoading] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const [deviceMode, setDeviceMode] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [iframeKey, setIframeKey] = useState(0);

  const {
    cleanCode,
    rawSnippet,
    isSvg,
    language,
    fileExtension,
    displayLabel,
    mimeType,
    prismLanguage
  } = useMemo(() => {
    return extractCanvasRunnableCode(code, appName, isDarkMode, languageHint);
  }, [code, appName, isDarkMode, languageHint]);

  const sourceCodeText = language === "html" ? cleanCode : (rawSnippet || cleanCode);

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  const handleTabSwitch = (tab: "preview" | "code") => {
    if (tab === "code" && activeTab !== "code") {
      setIsCodeLoading(true);
      setActiveTab("code");
      setTimeout(() => {
        setIsCodeLoading(false);
      }, 120);
    } else {
      setActiveTab(tab);
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(sourceCodeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleDownloadCode = () => {
    const contentToDownload = sourceCodeText;
    const blob = new Blob([contentToDownload], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeName = (appName || (isSvg ? "vector-graphic" : "canvas-app"))
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "-")
      .replace(/-+/g, "-");
    a.download = `${safeName}.${fileExtension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className={`fixed inset-0 z-[999999] flex flex-col overflow-hidden select-none ${
          isDarkMode ? "bg-[#050505] text-white" : "bg-[#F8F9FC] text-gray-900"
        }`}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: "100vw",
          height: "100vh",
          zIndex: 999999
        }}
      >
        {/* Top Navigation Bar */}
        <div className={`h-14 px-3 sm:px-5 flex items-center justify-between border-b shrink-0 z-20 ${
          isDarkMode ? "bg-[#10121a] border-white/10 text-white" : "bg-white border-gray-200 text-gray-900"
        }`}>
          {/* Left: App Title & Status */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shrink-0 shadow-md">
              <Code2 className="w-4 h-4" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-semibold text-xs sm:text-sm leading-tight max-w-[140px] sm:max-w-xs truncate">
                {appName || (isSvg ? "SVG Vector Graphic" : "Interactive Application")}
              </span>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[11px] text-emerald-500 font-medium truncate">
                  Canvas {displayLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Middle: Tab Switcher (Preview / Code) & Device Modes */}
          <div className="flex items-center gap-2">
            {/* Direct Tab Switcher (Preview vs Code) */}
            <div className={`flex items-center p-0.5 rounded-xl border ${
              isDarkMode ? "bg-white/5 border-white/10" : "bg-gray-100 border-gray-200"
            }`}>
              <button
                type="button"
                onClick={() => handleTabSwitch("preview")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  activeTab === "preview"
                    ? "bg-blue-600 text-white shadow"
                    : isDarkMode ? "text-gray-400 hover:text-gray-200" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Preview</span>
              </button>
              <button
                type="button"
                onClick={() => handleTabSwitch("code")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  activeTab === "code"
                    ? "bg-blue-600 text-white shadow"
                    : isDarkMode ? "text-gray-400 hover:text-gray-200" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Code</span>
              </button>
            </div>

            {/* Viewport Switcher (Desktop / Tablet / Mobile) - Visible in Preview mode on md+ */}
            {activeTab === "preview" && (
              <div className={`hidden md:flex items-center gap-1 p-0.5 rounded-xl border ${
                isDarkMode ? "bg-white/5 border-white/10" : "bg-gray-100 border-gray-200"
              }`}>
                <button
                  onClick={() => setDeviceMode("desktop")}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    deviceMode === "desktop" ? "bg-blue-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                  }`}
                  title="Desktop View"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setDeviceMode("tablet")}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    deviceMode === "tablet" ? "bg-blue-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                  }`}
                  title="Tablet View"
                >
                  <Tablet className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setDeviceMode("mobile")}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    deviceMode === "mobile" ? "bg-blue-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                  }`}
                  title="Mobile View"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
                <div className="w-px h-3.5 bg-gray-400/20 mx-0.5" />
                <button
                  onClick={() => setIframeKey(k => k + 1)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-200 transition-colors cursor-pointer"
                  title="Reload App"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Right Action Icons & Close */}
          <div className="flex items-center gap-1.5 sm:gap-2 relative">
            {/* Quick Copy Button */}
            <button
              onClick={handleCopyCode}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode 
                  ? "bg-white/5 hover:bg-white/10 border-white/10 text-white" 
                  : "bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-800"
              }`}
              title="Copy Code"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>

            {/* Quick Download Button */}
            <button
              onClick={handleDownloadCode}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode 
                  ? "bg-white/5 hover:bg-white/10 border-white/10 text-white" 
                  : "bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-800"
              }`}
              title={`Download .${fileExtension}`}
            >
              <Download className="w-4 h-4" />
            </button>

            {/* Three-Dot Menu Options */}
            <button
              type="button"
              onClick={() => setShowMenu(!showMenu)}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode 
                  ? "bg-white/5 hover:bg-white/10 border-white/10 text-white" 
                  : "bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-800"
              }`}
              title="More Options"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {/* Dropdown Menu */}
            <AnimatePresence>
              {showMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowMenu(false)} />
                  <motion.div
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                    transition={{ duration: 0.15 }}
                    className={`absolute right-0 top-full mt-2 w-48 rounded-2xl shadow-2xl border p-1.5 z-40 ${
                      isDarkMode
                        ? "bg-[#181a24] border-white/15 text-white"
                        : "bg-white border-gray-200 text-gray-900"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        handleTabSwitch(activeTab === "preview" ? "code" : "preview");
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold rounded-xl transition-colors text-left cursor-pointer ${
                        isDarkMode ? "hover:bg-white/10 text-gray-200" : "hover:bg-gray-100 text-gray-700"
                      }`}
                    >
                      {activeTab === "preview" ? <Code2 className="w-4 h-4 text-blue-500" /> : <Play className="w-4 h-4 text-emerald-500 fill-current" />}
                      <span>{activeTab === "preview" ? "Switch to Code" : "Switch to Preview"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        handleDownloadCode();
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold rounded-xl transition-colors text-left cursor-pointer ${
                        isDarkMode ? "hover:bg-white/10 text-gray-200" : "hover:bg-gray-100 text-gray-700"
                      }`}
                    >
                      <Download className="w-4 h-4 text-emerald-500" />
                      <span>Download .{fileExtension} File</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onClose();
                      }}
                      className="w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold rounded-xl transition-colors text-left text-red-500 hover:bg-red-500/10 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      <span>Exit Canvas</span>
                    </button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>

            {/* Direct Close Button */}
            <button
              onClick={onClose}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                isDarkMode ? "hover:bg-white/10 text-gray-400 hover:text-white" : "hover:bg-gray-100 text-gray-500 hover:text-gray-900"
              }`}
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Body Area: Preview OR Code */}
        <div className={`flex-1 flex items-center justify-center p-0 sm:p-3 overflow-hidden relative ${
          isDarkMode ? "bg-[#050505]" : "bg-[#F8F9FC]"
        }`}>
          {activeTab === "preview" ? (
            /* Live Interactive Sandboxed Iframe */
            <div
              className={`h-full transition-all duration-300 rounded-none sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col ${
                isSvg || ["css", "js", "ts", "py", "md"].includes(language)
                  ? isDarkMode ? "bg-[#050505]" : "bg-[#F8F9FC]"
                  : "bg-white"
              } ${
                deviceMode === "desktop"
                  ? "w-full max-w-full"
                  : deviceMode === "tablet"
                  ? "w-[768px] max-w-full border-4 border-gray-700"
                  : "w-[390px] max-w-full border-4 border-gray-700"
              }`}
            >
              <iframe
                key={iframeKey}
                srcDoc={cleanCode}
                title={appName || "Canvas App"}
                sandbox="allow-scripts allow-forms allow-modals allow-popups"
                className={`w-full h-full border-0 ${
                  isSvg || ["css", "js", "ts", "py", "md"].includes(language)
                    ? isDarkMode ? "bg-[#050505]" : "bg-[#F8F9FC]"
                    : "bg-white"
                }`}
              />
            </div>
          ) : (
            /* Full Screen Syntax-Highlighted Code Editor with User Selected Theme */
            <div className={`w-full h-full flex flex-col overflow-hidden sm:rounded-2xl border ${
              isDarkMode 
                ? "bg-[#0e1017] border-white/10 text-white" 
                : "bg-white border-gray-200 text-gray-900"
            }`}>
              {isCodeLoading ? (
                /* Loading codes screen */
                <div className="flex-1 flex flex-col items-center justify-center p-8 select-none">
                  <div className="w-10 h-10 border-3 border-blue-500 border-t-transparent rounded-full animate-spin mb-3.5" />
                  <p className="text-sm font-semibold tracking-wide animate-pulse">
                    Loading codes...
                  </p>
                  <p className={`text-xs mt-1 ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
                    Rendering syntax-highlighted code viewer
                  </p>
                </div>
              ) : (
                <div className={`flex-1 overflow-auto p-4 custom-scrollbar text-xs font-mono select-text ${
                  isDarkMode ? "bg-[#0b0d14]" : "bg-[#f8fafc]"
                }`}>
                  <SyntaxHighlighter
                    language={prismLanguage}
                    style={isDarkMode ? vscDarkPlus : vs}
                    showLineNumbers={sourceCodeText.length < 50000}
                    wrapLines={sourceCodeText.length < 30000}
                    customStyle={{
                      margin: 0,
                      background: "transparent",
                      fontSize: "12px",
                      lineHeight: "1.6"
                    }}
                  >
                    {sourceCodeText}
                  </SyntaxHighlighter>
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
};
