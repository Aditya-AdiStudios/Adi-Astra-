export interface BundleProjectOptions {
  id?: string;
  name: string;
  framework?: string;
  files: Record<string, string>;
}

export interface BundleResult {
  html: string;
  success: boolean;
  error?: string;
  entryFile?: string;
}

export function bundleCodexProject(project: BundleProjectOptions): BundleResult {
  const files = project.files || {};
  const fileKeys = Object.keys(files);
  const framework = (project.framework || "").toUpperCase();

  if (fileKeys.length === 0) {
    return {
      success: true,
      html: generateEmptyHtml(project.name),
    };
  }

  // 1. Plain HTML project
  const hasIndexHtml = Boolean(files["index.html"]);
  const isPlainHtml =
    framework === "HTML" ||
    (hasIndexHtml && !files["App.tsx"] && !files["app/page.tsx"] && !files["src/App.tsx"]);
  if (isPlainHtml && hasIndexHtml) {
    return {
      success: true,
      html: bundleHtmlCssJsProject(project),
    };
  }

  // 2. Complex frameworks (React/Vite, Next.js, XR Blocks, Angular, Android, Python)
  // MUST execute in the real isolated sandbox runtime, never via fake LucideProxy/MotionProxy/Next stubs.
  return {
    success: true,
    html: generateSandboxRedirectHtml(project.name, project.framework || "React"),
    entryFile: fileKeys[0] || "index.html",
  };
}

function generateSandboxRedirectHtml(projectName: string, framework: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(projectName)} — ${escapeHtml(framework)} Runtime</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:#090d1a; color:#e2e8f0; font-family:system-ui,-apple-system,sans-serif; padding:24px; }
    .card { max-width:480px; width:100%; background:#0f172a; border:1px solid #1e293b; border-radius:16px; padding:24px; }
    h2 { margin:0 0 8px 0; font-size:16px; color:#fff; }
    p { margin:0; font-size:13px; line-height:1.5; color:#94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Isolated ${escapeHtml(framework)} Sandbox Required</h2>
    <p>${escapeHtml(projectName)} uses a genuine ${escapeHtml(framework)} runtime environment mounted at <code>/api/codex/sandbox/:projectId/preview</code> rather than legacy CDN proxy shims.</p>
  </div>
</body>
</html>`;
}

function bundleHtmlCssJsProject(project: BundleProjectOptions): string {
  const files = project.files || {};
  let html = files["index.html"] || "<!DOCTYPE html><html><body></body></html>";

  const cssFiles = Object.keys(files).filter((f) => f.endsWith(".css"));
  let combinedCss = "";
  for (const cf of cssFiles) {
    combinedCss += `\n/* File: ${cf} */\n${files[cf]}\n`;
  }

  if (combinedCss.trim()) {
    const styleTag = `<style data-codex-styles="true">\n${combinedCss}\n</style>`;
    if (html.includes("</head>")) {
      html = html.replace("</head>", `${styleTag}\n</head>`);
    } else {
      html = `<head>${styleTag}</head>\n` + html;
    }
  }

  html = html.replace(/<link[^>]+href=["']([^"']+)["'][^>]*>/gi, (match, href) => {
    const cleanHref = href.replace(/^(\.\/|\/)/, "");
    if (files[cleanHref]) {
      return `<style data-codex-inlined="${cleanHref}">\n${files[cleanHref]}\n</style>`;
    }
    return match;
  });

  html = html.replace(/<script[^>]+src=["']([^"']+)["'][^>]*><\/script>/gi, (match, src) => {
    const cleanSrc = src.replace(/^(\.\/|\/)/, "");
    if (files[cleanSrc]) {
      return `<script data-codex-inlined="${cleanSrc}">\n${files[cleanSrc]}\n</script>`;
    }
    return match;
  });

  const jsFiles = Object.keys(files).filter((f) => (f.endsWith(".js") || f.endsWith(".ts")) && !f.endsWith(".d.ts"));
  let extraScripts = "";
  for (const jf of jsFiles) {
    if (!html.includes(jf)) {
      extraScripts += `\n<script data-codex-file="${jf}">\n// File: ${jf}\n${files[jf]}\n</script>\n`;
    }
  }

  if (html.includes("</body>")) {
    html = html.replace("</body>", `${extraScripts}</body>`);
  } else {
    html += extraScripts;
  }

  return html;
}

function generateEmptyHtml(projectName: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
  <div class="text-center max-w-sm">
    <div class="w-16 h-16 mx-auto mb-4 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-2xl">
      💻
    </div>
    <h3 class="text-lg font-bold mb-1">${escapeHtml(projectName)}</h3>
    <p class="text-xs text-slate-400">Ready to build. Instruct Codex to generate code.</p>
  </div>
</body>
</html>`;
}

function escapeHtml(str: string): string {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
