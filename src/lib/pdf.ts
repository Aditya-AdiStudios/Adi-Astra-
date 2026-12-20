import {
  generateAdiPdf,
  triggerFileDownload,
  type DocumentPageSize,
  type GeneratedPdfResult,
} from "./documentEngine";

export interface GenerateNotesPdfOptions {
  pageSize?: DocumentPageSize;
  orientation?: "portrait" | "landscape";
  onProgress?: (percent: number, stage: string) => void;
}

/**
 * Generate a structured, flow-paginated Adi AI PDF and trigger browser download.
 * Uses the shared AST + jsPDF layout engine instead of html2pdf screenshot slicing.
 */
export async function generateNotesPDF(
  title: string,
  content: string,
  elementId?: string,
  options?: GenerateNotesPdfOptions
): Promise<GeneratedPdfResult> {
  let effectiveContent = content || "";
  if (!effectiveContent.trim() && elementId && typeof document !== "undefined") {
    const elem = document.getElementById(elementId);
    if (elem) {
      effectiveContent = elem.innerText || elem.textContent || "";
    }
  }

  const result = await generateAdiPdf(effectiveContent, {
    title,
    pageSize: options?.pageSize ?? "a4",
    orientation: options?.orientation ?? "portrait",
    onProgress: options?.onProgress,
  });

  if (typeof document !== "undefined") {
    triggerFileDownload(result.blob, result.filename);
  }

  return result;
}
