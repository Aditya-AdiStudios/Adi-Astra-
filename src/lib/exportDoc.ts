import {
  generateAdiDocx,
  triggerFileDownload,
  type DocumentPageSize,
  type GeneratedDocxResult,
} from "./documentEngine";

export interface ExportWordDocOptions {
  pageSize?: DocumentPageSize;
  onProgress?: (percent: number, stage: string) => void;
}

/**
 * Build a validated, editable Microsoft Word (.docx) Blob using the unified
 * Adi AI document engine (native OOXML headings, numbering, tables, math, and branding).
 */
export async function buildWordDocxBlob(
  title: string,
  markdownContent: string,
  elementId?: string,
  options?: ExportWordDocOptions
): Promise<Blob> {
  let effectiveMarkdown = markdownContent || "";
  if (!effectiveMarkdown.trim() && elementId && typeof document !== "undefined") {
    const elem = document.getElementById(elementId);
    if (elem) {
      effectiveMarkdown = elem.innerText || elem.textContent || "";
    }
  }

  const result = await generateAdiDocx(effectiveMarkdown, {
    title,
    pageSize: options?.pageSize ?? "a4",
    onProgress: options?.onProgress,
  });

  return result.blob;
}

/**
 * Export Adi AI content to a genuine editable .docx file and trigger browser download.
 */
export async function exportToWordDoc(
  title: string,
  markdownContent: string,
  elementId?: string,
  options?: ExportWordDocOptions
): Promise<GeneratedDocxResult> {
  let effectiveMarkdown = markdownContent || "";
  if (!effectiveMarkdown.trim() && elementId && typeof document !== "undefined") {
    const elem = document.getElementById(elementId);
    if (elem) {
      effectiveMarkdown = elem.innerText || elem.textContent || "";
    }
  }

  const result = await generateAdiDocx(effectiveMarkdown, {
    title,
    pageSize: options?.pageSize ?? "a4",
    onProgress: options?.onProgress,
  });

  if (typeof document !== "undefined") {
    triggerFileDownload(result.blob, result.filename);
  }

  return result;
}
