/**
 * Unified Adi AI Document Engine facade.
 * Exports the shared math parser, structured Document AST parser, clean Markdown exporter,
 * native editable DOCX generator, flow-based zero-clipping PDF generator, and download helper.
 */

export {
  parseLatexToAst,
  mathAstToUnicode,
  latexToUnicode,
  isLikelyInlineMath,
  normalizeMathInText,
  toUnicodeSubscript,
  toUnicodeSuperscript,
  type MathNode,
} from "./mathParser";

export {
  parseDocumentAst,
  parseInline,
  repairMalformedMarkdownLine,
  stripInternalTags,
  deriveDocumentTitle,
  exportCleanMarkdown,
  sanitizeFileBaseName,
  inlineToPlainText,
  type TextAlignment,
  type InlineNode,
  type ListItemNode,
  type ListNode,
  type TableBlockNode,
  type BlockNode,
  type DocumentAst,
} from "./astParser";

export {
  generateAdiDocx,
  type DocumentPageSize,
  type DocxRenderOptions,
  type GeneratedDocxResult,
} from "./docxRenderer";

export {
  generateAdiPdf,
  type PdfRenderOptions,
  type GeneratedPdfResult,
} from "./pdfRenderer";

/**
 * Trigger a browser download for a generated Blob with a delayed object URL revoke
 * so mobile Chrome and Safari finish reading the stream reliably.
 */
export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 4000);
}
