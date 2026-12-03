import { CodexProject } from "../types/codex";

/**
 * Fallback diagnostic / standalone HTML preview helper.
 * Live multi-framework previews (React/Vite, Next.js App/Pages Router, XR Blocks, Static HTML, Android UI)
 * run inside the isolated backend sandbox at /api/codex/sandbox/:projectId/preview.
 */
export function generateCodexPreviewHtml(project: CodexProject): string {
  if (!project) return "";
  const files = project.files || {};
  const keys = Object.keys(files);

  if (keys.length === 0) {
    return `<!doctype html><html><body style="background:#090d1a;color:#94a3b8;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="text-align:center"><h3>${escapeHtml(project.name)}</h3><p>No workspace files yet.</p></div></body></html>`;
  }

  if (project.framework === "HTML" && files["index.html"]) {
    return files["index.html"];
  }

  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(project.name)} — Starting Sandbox Runtime</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6 font-sans">
  <div class="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-center space-y-3 shadow-2xl">
    <div class="w-10 h-10 mx-auto rounded-full border-2 border-purple-500 border-t-transparent animate-spin"></div>
    <h2 class="font-bold text-base text-white">Mounting ${escapeHtml(project.framework)} Sandbox...</h2>
    <p class="text-xs text-slate-400">Starting real runtime server for ${escapeHtml(project.name)} (${keys.length} files).</p>
  </div>
</body>
</html>`;
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
