/**
 * Export Adi AI responses to Microsoft Word (.doc) format.
 * Generates an Office-compliant Word HTML document with proper XML headers,
 * Word Document properties, @page margin definitions, and clean typographic styling.
 */

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function markdownToWordHtml(markdown: string): string {
  if (!markdown) return "";

  // 1. Strip internal system tags (<adi-...>)
  let text = markdown
    .replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "")
    .replace(/<adi-generating-3d[\s\S]*?(?:<\/adi-generating-3d>|\/?>)/gi, "")
    .replace(/<adi-canvas[\s\S]*?(?:<\/adi-canvas>|$)/gi, "")
    .replace(/<adi-cite[\s\S]*?<\/adi-cite>/gi, "")
    .trim();

  // 2. Process Code Blocks
  const codeBlocks: string[] = [];
  text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const escapedCode = escapeHtml(code.trim());
    codeBlocks.push(
      `<pre style="background: #f8fafc; border: 1pt solid #e2e8f0; padding: 8pt; font-family: 'Consolas', 'Courier New', monospace; font-size: 9.5pt; margin: 6pt 0; white-space: pre-wrap; word-break: break-all;"><code>${escapedCode}</code></pre>`
    );
    return `___CODE_BLOCK_${idx}___`;
  });

  // 3. Process Inline Code
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    return `<code style="background: #f1f5f9; font-family: 'Consolas', 'Courier New', monospace; font-size: 9.5pt; padding: 1pt 3pt;">${escapeHtml(code)}</code>`;
  });

  // 4. Headers
  text = text.replace(/^### (.*$)/gim, '<h3 style="font-size: 12pt; color: #374151; margin-top: 10pt; margin-bottom: 2pt; font-weight: bold;">$1</h3>');
  text = text.replace(/^## (.*$)/gim, '<h2 style="font-size: 14pt; color: #2563eb; margin-top: 12pt; margin-bottom: 4pt; font-weight: bold;">$1</h2>');
  text = text.replace(/^# (.*$)/gim, '<h1 style="font-size: 17pt; color: #1e40af; margin-top: 14pt; margin-bottom: 6pt; font-weight: bold;">$1</h1>');

  // 5. Bold & Italic
  text = text.replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*(.*?)\*/g, '<em>$1</em>');

  // 6. Blockquotes
  text = text.replace(/^\> (.*$)/gim, '<blockquote style="border-left: 3pt solid #3b82f6; margin: 6pt 0; padding-left: 10pt; color: #475569; font-style: italic;">$1</blockquote>');

  // 7. Lists
  text = text.replace(/^\s*[-*+]\s+(.*$)/gim, '<li>$1</li>');
  text = text.replace(/(<li>.*<\/li>)/gms, '<ul style="margin: 0 0 6pt 0; padding-left: 20pt;">$1</ul>');

  text = text.replace(/^\s*\d+\.\s+(.*$)/gim, '<li>$1</li>');

  // 8. Paragraphs & Newlines
  const lines = text.split("\n\n");
  text = lines
    .map(p => {
      const trimmed = p.trim();
      if (!trimmed) return "";
      if (trimmed.startsWith("<h") || trimmed.startsWith("<pre") || trimmed.startsWith("<ul") || trimmed.startsWith("<ol") || trimmed.startsWith("<blockquote") || trimmed.startsWith("___CODE_BLOCK_")) {
        return trimmed;
      }
      return `<p style="margin: 0 0 6pt 0; line-height: 1.5;">${trimmed.replace(/\n/g, "<br/>")}</p>`;
    })
    .join("\n");

  // Restore Code Blocks
  codeBlocks.forEach((block, idx) => {
    text = text.replace(`___CODE_BLOCK_${idx}___`, block);
  });

  return text;
}

export function exportToWordDoc(title: string, markdownContent: string, elementId?: string) {
  let bodyHtml = "";

  // 1. Try to extract from rendered DOM element if available
  if (elementId) {
    const elem = document.getElementById(elementId);
    if (elem) {
      const clone = elem.cloneNode(true) as HTMLElement;

      // Remove interactive or non-printable controls
      clone.querySelectorAll("button, audio, video, svg.spark-cursor-svg, .spark-cursor-wrapper, .action-btn, .copy-btn").forEach(el => {
        el.remove();
      });

      // Remove custom tags
      clone.querySelectorAll("adi-cite, adi-generating-image, adi-generating-3d, adi-canvas").forEach(el => {
        el.remove();
      });

      const rawHtml = clone.innerHTML.trim();
      if (rawHtml.length > 20) {
        bodyHtml = rawHtml;
      }
    }
  }

  // 2. Fallback to clean markdown-to-Word HTML conversion
  if (!bodyHtml) {
    bodyHtml = markdownToWordHtml(markdownContent);
  }

  const safeTitle = escapeHtml(title || "Adi AI Answer");
  const formattedDate = new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric"
  });

  // Microsoft Word Office-compliant HTML Document Template
  const fullDocumentHtml = `<!DOCTYPE html>
<html xmlns:v="urn:schemas-microsoft-com:vml"
xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word"
xmlns:m="http://schemas.microsoft.com/office/2004/12/omml"
xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta name="ProgId" content="Word.Document">
<meta name="Generator" content="Microsoft Word 15">
<meta name="Originator" content="Microsoft Word 15">
<title>${safeTitle}</title>
<!--[if gte mso 9]>
<xml>
  <w:WordDocument>
    <w:View>Print</w:View>
    <w:Zoom>100</w:Zoom>
    <w:DoNotOptimizeForBrowser/>
  </w:WordDocument>
</xml>
<![endif]-->
<style>
  @page Section1 {
    size: 8.5in 11.0in;
    margin: 1.0in 1.0in 1.0in 1.0in;
    mso-header-margin: 0.5in;
    mso-footer-margin: 0.5in;
    mso-paper-source: 0;
  }
  div.Section1 { page: Section1; }
  body {
    font-family: 'Calibri', 'Segoe UI', Arial, sans-serif;
    font-size: 11pt;
    line-height: 1.6;
    color: #1a1a1a;
    background-color: #ffffff;
  }
  h1 {
    font-size: 18pt;
    color: #1e40af;
    margin-top: 16pt;
    margin-bottom: 6pt;
    font-weight: bold;
  }
  h2 {
    font-size: 14pt;
    color: #2563eb;
    margin-top: 12pt;
    margin-bottom: 4pt;
    font-weight: bold;
  }
  h3 {
    font-size: 12pt;
    color: #374151;
    margin-top: 10pt;
    margin-bottom: 2pt;
    font-weight: bold;
  }
  p {
    margin: 0 0 6pt 0;
    line-height: 1.6;
  }
  ul, ol {
    margin: 0 0 6pt 0;
    padding-left: 24pt;
  }
  li {
    margin-bottom: 3pt;
  }
  pre {
    background: #f8fafc;
    border: 1pt solid #e2e8f0;
    border-radius: 4pt;
    padding: 8pt;
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 9.5pt;
    margin: 6pt 0;
    white-space: pre-wrap;
    word-break: break-all;
  }
  code {
    background: #f1f5f9;
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 9.5pt;
    padding: 1pt 3pt;
  }
  blockquote {
    border-left: 3pt solid #3b82f6;
    margin: 6pt 0;
    padding-left: 10pt;
    color: #475569;
    font-style: italic;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    margin: 8pt 0;
  }
  th, td {
    border: 1pt solid #cbd5e1;
    padding: 6pt 8pt;
    text-align: left;
  }
  th {
    background-color: #f1f5f9;
    font-weight: bold;
  }
</style>
</head>
<body>
<div class="Section1">
  <div style="border-bottom: 2pt solid #2563eb; padding-bottom: 6pt; margin-bottom: 14pt;">
    <h1 style="margin: 0; color: #2563eb; font-size: 18pt;">${safeTitle}</h1>
    <p style="margin: 2pt 0 0 0; color: #64748b; font-size: 9pt;">Exported from Adi AI • ${formattedDate}</p>
  </div>
  ${bodyHtml}
</div>
</body>
</html>`;

  // Create UTF-8 Blob with BOM so all unicode characters (Hindi, emojis, symbols) open properly
  const blob = new Blob(["\ufeff", fullDocumentHtml], {
    type: "application/msword;charset=utf-8"
  });

  const url = URL.createObjectURL(blob);
  const cleanFilename = safeTitle.replace(/[^a-zA-Z0-9_\u0900-\u097F-]/g, "_").substring(0, 40) || "Adi-AI-Answer";
  const link = document.createElement("a");
  link.href = url;
  link.download = `${cleanFilename}.doc`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
