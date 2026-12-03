import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { ArtifactFile, ArtifactType } from '../types/artifact';
import { sanitizeFileName, sanitizePath } from './zipEngine';

export const MIME_MAP: Record<string, { mime: string; type: ArtifactType; language: string }> = {
  txt: { mime: 'text/plain', type: 'text', language: 'plaintext' },
  text: { mime: 'text/plain', type: 'text', language: 'plaintext' },
  md: { mime: 'text/markdown', type: 'markdown', language: 'markdown' },
  markdown: { mime: 'text/markdown', type: 'markdown', language: 'markdown' },
  json: { mime: 'application/json', type: 'json', language: 'json' },
  csv: { mime: 'text/csv', type: 'csv', language: 'csv' },
  html: { mime: 'text/html', type: 'html', language: 'html' },
  htm: { mime: 'text/html', type: 'html', language: 'html' },
  css: { mime: 'text/css', type: 'code', language: 'css' },
  js: { mime: 'application/javascript', type: 'code', language: 'javascript' },
  jsx: { mime: 'text/jsx', type: 'code', language: 'jsx' },
  ts: { mime: 'application/typescript', type: 'code', language: 'typescript' },
  tsx: { mime: 'text/tsx', type: 'code', language: 'tsx' },
  py: { mime: 'text/x-python', type: 'code', language: 'python' },
  java: { mime: 'text/x-java-source', type: 'code', language: 'java' },
  c: { mime: 'text/x-c', type: 'code', language: 'c' },
  cpp: { mime: 'text/x-c++src', type: 'code', language: 'cpp' },
  h: { mime: 'text/x-chdr', type: 'code', language: 'c' },
  hpp: { mime: 'text/x-c++hdr', type: 'code', language: 'cpp' },
  xml: { mime: 'application/xml', type: 'xml', language: 'xml' },
  yaml: { mime: 'text/yaml', type: 'yaml', language: 'yaml' },
  yml: { mime: 'text/yaml', type: 'yaml', language: 'yaml' },
  sql: { mime: 'application/sql', type: 'sql', language: 'sql' },
  svg: { mime: 'image/svg+xml', type: 'svg', language: 'svg' },
  pdf: { mime: 'application/pdf', type: 'pdf', language: 'pdf' },
  zip: { mime: 'application/zip', type: 'zip', language: 'zip' },
};

export function getFileMetadata(filename: string): { mime: string; type: ArtifactType; language: string; ext: string } {
  const parts = filename.split('.');
  const ext = (parts.length > 1 ? parts.pop() || '' : '').toLowerCase();
  
  if (MIME_MAP[ext]) {
    return { ...MIME_MAP[ext], ext };
  }
  
  return { mime: 'text/plain', type: 'text', language: 'plaintext', ext };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface SingleFileResult {
  blob: Blob;
  size: number;
  filename: string;
  mimeType: string;
  fileType: ArtifactType;
  language: string;
  content: string;
}

export function createSingleFileBlob(
  filename: string,
  content: string,
  overrideMime?: string
): SingleFileResult {
  const cleanName = sanitizeFileName(filename);
  const meta = getFileMetadata(cleanName);
  const mimeType = overrideMime || meta.mime;

  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });

  return {
    blob,
    size: blob.size,
    filename: cleanName,
    mimeType,
    fileType: meta.type,
    language: meta.language,
    content
  };
}

/* =======================================================================
 * FileEngine Core Types & Central Event Emitter
 * ======================================================================= */

export type FileOperationType = 'text' | 'json' | 'pdf' | 'zip' | 'file';
export type FileOperationStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface FileEngineResult {
  id: string;
  filename: string;
  blob: Blob;
  url: string;
  size: number;
  formattedSize: string;
  mimeType: string;
  fileType: ArtifactType;
  createdAt: number;
  filesCount?: number;
  content?: string;
  metadata?: Record<string, any>;
}

export interface FileStatusEvent {
  id: string;
  operation: FileOperationType;
  filename: string;
  status: FileOperationStatus;
  progress?: number;
  phase?: 'thinking...' | 'Working...' | 'completed' | 'failed' | string;
  message: string;
  result?: FileEngineResult;
  error?: Error | string;
  timestamp: number;
}

export type FileStatusListener = (event: FileStatusEvent) => void;

class FileEngineEventEmitter {
  private listeners: Set<FileStatusListener> = new Set();
  private activeOperations: Map<string, FileStatusEvent> = new Map();
  private history: FileStatusEvent[] = [];

  public subscribe(listener: FileStatusListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public on(listener: FileStatusListener): () => void {
    return this.subscribe(listener);
  }

  public off(listener: FileStatusListener): void {
    this.listeners.delete(listener);
  }

  public emit(event: FileStatusEvent): void {
    if (event.status === 'completed' || event.status === 'failed') {
      this.activeOperations.delete(event.id);
    } else {
      this.activeOperations.set(event.id, event);
    }
    this.history.push(event);
    if (this.history.length > 100) this.history.shift();

    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('FileEngine EventEmitter listener error:', err);
      }
    });
  }

  public getStatus(id: string): FileStatusEvent | undefined {
    return this.activeOperations.get(id);
  }

  public getActiveOperations(): FileStatusEvent[] {
    return Array.from(this.activeOperations.values());
  }

  public getHistory(): FileStatusEvent[] {
    return [...this.history];
  }

  public clear(): void {
    this.activeOperations.clear();
    this.history = [];
  }
}

export const fileEventEmitter = new FileEngineEventEmitter();

/* =======================================================================
 * Core Functions: createTextFile, createJsonFile, createPdfFile, createZip
 * With "Thinking..." then "Working..." transition during link creation
 * ======================================================================= */

/**
 * Creates a text file with real-time status emission ("thinking..." -> "Working...")
 */
export async function createTextFile(
  filename: string,
  content: string,
  mimeType?: string
): Promise<FileEngineResult> {
  const opId = `op-txt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const cleanName = sanitizeFileName(filename || 'document.txt');

  fileEventEmitter.emit({
    id: opId,
    operation: 'text',
    filename: cleanName,
    status: 'queued',
    phase: 'thinking...',
    message: 'Thinking...',
    progress: 0,
    timestamp: Date.now()
  });

  // Transition: write "Working..." after writing "thinking..."
  await new Promise((r) => setTimeout(r, 100));

  fileEventEmitter.emit({
    id: opId,
    operation: 'text',
    filename: cleanName,
    status: 'running',
    phase: 'Working...',
    message: 'Working...',
    progress: 50,
    timestamp: Date.now()
  });

  try {
    const meta = getFileMetadata(cleanName);
    const effectiveMime = mimeType || meta.mime || 'text/plain';
    const blob = new Blob([content], { type: `${effectiveMime};charset=utf-8` });
    const url = URL.createObjectURL(blob);

    const result: FileEngineResult = {
      id: opId,
      filename: cleanName,
      blob,
      url,
      size: blob.size,
      formattedSize: formatFileSize(blob.size),
      mimeType: effectiveMime,
      fileType: meta.type || 'text',
      createdAt: Date.now(),
      content
    };

    fileEventEmitter.emit({
      id: opId,
      operation: 'text',
      filename: cleanName,
      status: 'completed',
      phase: 'completed',
      message: `Created link for ${cleanName}`,
      progress: 100,
      result,
      timestamp: Date.now()
    });

    return result;
  } catch (err: any) {
    fileEventEmitter.emit({
      id: opId,
      operation: 'text',
      filename: cleanName,
      status: 'failed',
      phase: 'failed',
      message: `Failed creating ${cleanName}: ${err?.message || 'Unknown error'}`,
      error: err,
      timestamp: Date.now()
    });
    throw err;
  }
}

/**
 * Creates a JSON file with real-time status emission ("thinking..." -> "Working...")
 */
export async function createJsonFile(
  filename: string,
  data: any,
  pretty: boolean = true
): Promise<FileEngineResult> {
  const opId = `op-json-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  let cleanName = sanitizeFileName(filename || 'data.json');
  if (!cleanName.toLowerCase().endsWith('.json')) {
    cleanName += '.json';
  }

  fileEventEmitter.emit({
    id: opId,
    operation: 'json',
    filename: cleanName,
    status: 'queued',
    phase: 'thinking...',
    message: 'Thinking...',
    progress: 0,
    timestamp: Date.now()
  });

  // Transition: write "Working..." after writing "thinking..."
  await new Promise((r) => setTimeout(r, 100));

  fileEventEmitter.emit({
    id: opId,
    operation: 'json',
    filename: cleanName,
    status: 'running',
    phase: 'Working...',
    message: 'Working...',
    progress: 50,
    timestamp: Date.now()
  });

  try {
    let jsonString: string;
    if (typeof data === 'string') {
      try {
        const parsed = JSON.parse(data);
        jsonString = pretty ? JSON.stringify(parsed, null, 2) : data;
      } catch {
        jsonString = data;
      }
    } else {
      jsonString = JSON.stringify(data, null, pretty ? 2 : undefined);
    }

    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const result: FileEngineResult = {
      id: opId,
      filename: cleanName,
      blob,
      url,
      size: blob.size,
      formattedSize: formatFileSize(blob.size),
      mimeType: 'application/json',
      fileType: 'json',
      createdAt: Date.now(),
      content: jsonString
    };

    fileEventEmitter.emit({
      id: opId,
      operation: 'json',
      filename: cleanName,
      status: 'completed',
      phase: 'completed',
      message: `Created link for ${cleanName}`,
      progress: 100,
      result,
      timestamp: Date.now()
    });

    return result;
  } catch (err: any) {
    fileEventEmitter.emit({
      id: opId,
      operation: 'json',
      filename: cleanName,
      status: 'failed',
      phase: 'failed',
      message: `Failed creating ${cleanName}: ${err?.message || 'Unknown error'}`,
      error: err,
      timestamp: Date.now()
    });
    throw err;
  }
}

export interface PdfFileOptions {
  title?: string;
  author?: string;
  subject?: string;
  content: string;
  htmlContent?: string;
  pageFormat?: 'a4' | 'letter';
  orientation?: 'portrait' | 'landscape';
}

/**
 * Creates a PDF file using jsPDF with real-time status emission ("thinking..." -> "Working...")
 */
export async function createPdfFile(
  filename: string,
  contentOrOptions: string | PdfFileOptions
): Promise<FileEngineResult> {
  const opId = `op-pdf-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  let cleanName = sanitizeFileName(filename || 'document.pdf');
  if (!cleanName.toLowerCase().endsWith('.pdf')) {
    cleanName += '.pdf';
  }

  fileEventEmitter.emit({
    id: opId,
    operation: 'pdf',
    filename: cleanName,
    status: 'queued',
    phase: 'thinking...',
    message: 'Thinking...',
    progress: 0,
    timestamp: Date.now()
  });

  // Transition: write "Working..." after writing "thinking..."
  await new Promise((r) => setTimeout(r, 100));

  fileEventEmitter.emit({
    id: opId,
    operation: 'pdf',
    filename: cleanName,
    status: 'running',
    phase: 'Working...',
    message: 'Working...',
    progress: 40,
    timestamp: Date.now()
  });

  try {
    const options: PdfFileOptions = typeof contentOrOptions === 'string'
      ? { content: contentOrOptions, title: cleanName.replace(/\.pdf$/i, '') }
      : contentOrOptions;

    const doc = new jsPDF({
      unit: 'mm',
      format: options.pageFormat || 'a4',
      orientation: options.orientation || 'portrait'
    });

    const docTitle = options.title || cleanName.replace(/\.pdf$/i, '');
    doc.setProperties({
      title: docTitle,
      author: options.author || 'Adi AI (Adi Studios)',
      subject: options.subject || 'Generated PDF Document',
      creator: 'Adi AI File Engine'
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 18;
    const contentWidth = pageWidth - margin * 2;
    let cursorY = margin;

    const checkPageBreak = (neededHeight: number) => {
      if (cursorY + neededHeight > pageHeight - margin - 12) {
        doc.addPage();
        cursorY = margin + 8;
        return true;
      }
      return false;
    };

    // Header Accent Bar
    doc.setFillColor(37, 99, 235); // Blue
    doc.rect(margin, cursorY, contentWidth, 2, 'F');
    cursorY += 8;

    // Document Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(30, 41, 59);
    const titleLines = doc.splitTextToSize(docTitle, contentWidth);
    doc.text(titleLines, margin, cursorY);
    cursorY += titleLines.length * 8 + 4;

    // Subtitle / Date
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generated by Adi AI • ${new Date().toLocaleDateString()}`, margin, cursorY);
    cursorY += 8;

    // Divider
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(margin, cursorY, pageWidth - margin, cursorY);
    cursorY += 8;

    // Content body
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(51, 65, 85);

    const bodyParagraphs = (options.content || '').split(/\n+/);
    for (const paragraph of bodyParagraphs) {
      const trimmed = paragraph.trim();
      if (!trimmed) {
        cursorY += 4;
        continue;
      }

      if (trimmed.startsWith('# ')) {
        checkPageBreak(14);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.setTextColor(30, 41, 59);
        const headingLines = doc.splitTextToSize(trimmed.slice(2), contentWidth);
        doc.text(headingLines, margin, cursorY);
        cursorY += headingLines.length * 7 + 4;
      } else if (trimmed.startsWith('## ')) {
        checkPageBreak(12);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.setTextColor(30, 41, 59);
        const headingLines = doc.splitTextToSize(trimmed.slice(3), contentWidth);
        doc.text(headingLines, margin, cursorY);
        cursorY += headingLines.length * 6 + 3;
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(11);
        doc.setTextColor(51, 65, 85);
        const lines = doc.splitTextToSize(trimmed, contentWidth);
        for (const line of lines) {
          checkPageBreak(6);
          doc.text(line, margin, cursorY);
          cursorY += 5.5;
        }
        cursorY += 3;
      }
    }

    // Page numbers
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(148, 163, 184);
      doc.text(`Adi AI File Engine • Page ${p} of ${totalPages}`, margin, pageHeight - 10);
    }

    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);

    const result: FileEngineResult = {
      id: opId,
      filename: cleanName,
      blob,
      url,
      size: blob.size,
      formattedSize: formatFileSize(blob.size),
      mimeType: 'application/pdf',
      fileType: 'pdf',
      createdAt: Date.now(),
      filesCount: totalPages,
      content: options.content
    };

    fileEventEmitter.emit({
      id: opId,
      operation: 'pdf',
      filename: cleanName,
      status: 'completed',
      phase: 'completed',
      message: `Created link for ${cleanName}`,
      progress: 100,
      result,
      timestamp: Date.now()
    });

    return result;
  } catch (err: any) {
    fileEventEmitter.emit({
      id: opId,
      operation: 'pdf',
      filename: cleanName,
      status: 'failed',
      phase: 'failed',
      message: `Failed creating ${cleanName}: ${err?.message || 'Unknown error'}`,
      error: err,
      timestamp: Date.now()
    });
    throw err;
  }
}

/**
 * Creates a ZIP archive using JSZip with real-time status emission ("thinking..." -> "Working...")
 */
export async function createZip(
  filename: string,
  files: Array<{ path: string; content: string | Blob | Uint8Array }> | Record<string, string | Blob | Uint8Array>
): Promise<FileEngineResult> {
  const opId = `op-zip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  let cleanName = sanitizeFileName(filename || 'archive.zip');
  if (!cleanName.toLowerCase().endsWith('.zip')) {
    cleanName += '.zip';
  }

  fileEventEmitter.emit({
    id: opId,
    operation: 'zip',
    filename: cleanName,
    status: 'queued',
    phase: 'thinking...',
    message: 'Thinking...',
    progress: 0,
    timestamp: Date.now()
  });

  // Transition: write "Working..." after writing "thinking..."
  await new Promise((r) => setTimeout(r, 100));

  fileEventEmitter.emit({
    id: opId,
    operation: 'zip',
    filename: cleanName,
    status: 'running',
    phase: 'Working...',
    message: 'Working...',
    progress: 20,
    timestamp: Date.now()
  });

  try {
    const zip = new JSZip();
    const filesList: Array<{ path: string; content: string | Blob | Uint8Array }> = Array.isArray(files)
      ? files
      : Object.entries(files).map(([path, content]) => ({ path, content }));

    if (filesList.length === 0) {
      throw new Error('No files provided for ZIP archive');
    }

    for (const item of filesList) {
      const cleanPath = sanitizePath(item.path);
      if (!cleanPath) continue;
      zip.file(cleanPath, item.content);
    }

    const blob = await zip.generateAsync(
      {
        type: 'blob',
        mimeType: 'application/zip',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      },
      (metadata) => {
        fileEventEmitter.emit({
          id: opId,
          operation: 'zip',
          filename: cleanName,
          status: 'running',
          phase: 'Working...',
          message: `Working... (${Math.round(metadata.percent)}%)`,
          progress: Math.round(metadata.percent),
          timestamp: Date.now()
        });
      }
    );

    const url = URL.createObjectURL(blob);

    const result: FileEngineResult = {
      id: opId,
      filename: cleanName,
      blob,
      url,
      size: blob.size,
      formattedSize: formatFileSize(blob.size),
      mimeType: 'application/zip',
      fileType: 'zip',
      createdAt: Date.now(),
      filesCount: filesList.length
    };

    fileEventEmitter.emit({
      id: opId,
      operation: 'zip',
      filename: cleanName,
      status: 'completed',
      phase: 'completed',
      message: `Created link for ${cleanName}`,
      progress: 100,
      result,
      timestamp: Date.now()
    });

    return result;
  } catch (err: any) {
    fileEventEmitter.emit({
      id: opId,
      operation: 'zip',
      filename: cleanName,
      status: 'failed',
      phase: 'failed',
      message: `Failed creating ${cleanName}: ${err?.message || 'Unknown error'}`,
      error: err,
      timestamp: Date.now()
    });
    throw err;
  }
}
