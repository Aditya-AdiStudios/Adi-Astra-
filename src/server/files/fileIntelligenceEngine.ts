import { execFile } from 'child_process';
import crypto from 'crypto';
import { diffLines } from 'diff';
import fs from 'fs';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import path from 'path';
import readline from 'readline';
import { promisify } from 'util';

import { createBoundedCache } from '../core/boundedCache.js';
import { getPersistentDataDir } from '../storage/persistentStore.js';

let excelJsLoader: Promise<any> | null = null;
let mammothLoader: Promise<any> | null = null;
function loadExcelJS() {
  if (!excelJsLoader) {
    excelJsLoader = import('exceljs').then((m: any) => m.default || m);
  }
  return excelJsLoader;
}
function loadMammoth() {
  if (!mammothLoader) {
    mammothLoader = import('mammoth').then((m: any) => m.default || m);
  }
  return mammothLoader;
}

const execFileAsync = promisify(execFile);

export function getUserFilesRoot(): string {
  const custom = (process.env.ADI_FILES_DIR || '').trim();
  const root = custom ? path.resolve(custom) : path.resolve(getPersistentDataDir(), '.adi_user_files');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export type SupportedFileFormat =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'csv'
  | 'txt'
  | 'json'
  | 'xml'
  | 'md'
  | 'pptx'
  | 'zip'
  | 'image'
  | 'audio'
  | 'video'
  | 'other';

export interface StoredFileRecord {
  id: string;
  userId: string;
  filename: string;
  relativePath: string;
  ext: string;
  format: SupportedFileFormat;
  mimeType: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  folder?: string;
}

export interface FileJobRecord {
  id: string;
  userId: string;
  type: 'index' | 'summarize' | 'convert' | 'extract_zip' | 'create_zip';
  status: 'queued' | 'running' | 'completed' | 'failed';
  progressPct: number;
  fileId?: string;
  result?: any;
  error?: string;
  createdAt: number;
  completedAt?: number;
}

const fileJobs = createBoundedCache<string, FileJobRecord>({
  maxEntries: 100,
  ttlMs: 15 * 60 * 1000,
});

export function sanitizeUserNamespace(userId: string): string {
  const safe = String(userId || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safe || safe === '.' || safe === '..') {
    throw new Error('Invalid user identity for file vault.');
  }
  return safe;
}

function getUserDir(userId: string): string {
  const dir = path.resolve(getUserFilesRoot(), sanitizeUserNamespace(userId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function resolveUserFilePath(userId: string, relPath: string): string {
  const root = getUserDir(userId);
  const cleaned = String(relPath || '').replace(/^[/\\]+/, '');
  const resolved = path.resolve(root, cleaned);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Access denied: path escapes user file directory.');
  }
  return resolved;
}

function resolveUserPath(userId: string, relPath: string): string {
  return resolveUserFilePath(userId, relPath);
}

function getIndexPath(userId: string): string {
  return path.join(getUserDir(userId), '.adi_file_index.json');
}

function loadUserIndex(userId: string): StoredFileRecord[] {
  const idxPath = getIndexPath(userId);
  try {
    if (fs.existsSync(idxPath)) {
      const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {}
  return [];
}

function saveUserIndex(userId: string, records: StoredFileRecord[]) {
  fs.writeFileSync(getIndexPath(userId), JSON.stringify(records, null, 2), 'utf8');
}

export function detectFileFormat(filename: string, mimeType = ''): SupportedFileFormat {
  const ext = path.extname(filename).toLowerCase().replace('.', '');
  if (ext === 'pdf' || mimeType === 'application/pdf') return 'pdf';
  if (ext === 'docx' || mimeType.includes('wordprocessingml')) return 'docx';
  if (ext === 'xlsx' || ext === 'xls' || mimeType.includes('spreadsheetml')) return 'xlsx';
  if (ext === 'csv' || ext === 'tsv' || mimeType === 'text/csv') return 'csv';
  if (ext === 'txt' || ext === 'log') return 'txt';
  if (ext === 'json') return 'json';
  if (ext === 'xml' || ext === 'svg') return 'xml';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'pptx' || mimeType.includes('presentationml')) return 'pptx';
  if (ext === 'zip') return 'zip';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext) || mimeType.startsWith('image/')) return 'image';
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'].includes(ext) || mimeType.startsWith('audio/')) return 'audio';
  if (['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext) || mimeType.startsWith('video/')) return 'video';
  return 'other';
}

function inferMimeType(filename: string, provided?: string): string {
  if (provided && provided !== 'application/octet-stream') return provided;
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.csv': 'text/csv',
    '.txt': 'text/plain',
    '.json': 'application/json',
    '.xml': 'application/xml',
    '.md': 'text/markdown',
    '.zip': 'application/zip',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
  };
  return map[ext] || 'application/octet-stream';
}

export function listUserFiles(userId: string): StoredFileRecord[] {
  return loadUserIndex(userId).filter((r) => fs.existsSync(resolveUserPath(userId, r.relativePath)));
}

export function getUserFileRecord(userId: string, fileId: string): StoredFileRecord | null {
  const record = loadUserIndex(userId).find((f) => f.id === fileId && f.userId === userId);
  if (!record) return null;
  if (!fs.existsSync(resolveUserPath(userId, record.relativePath))) return null;
  return record;
}

export function deleteUserFile(userId: string, fileId: string): boolean {
  const index = loadUserIndex(userId);
  const target = index.find((f) => f.id === fileId && f.userId === userId);
  if (!target) return false;
  const abs = resolveUserPath(userId, target.relativePath);
  if (fs.existsSync(abs)) fs.unlinkSync(abs);
  saveUserIndex(
    userId,
    index.filter((f) => f.id !== fileId)
  );
  return true;
}

export function saveUserFileBuffer(
  userId: string,
  filename: string,
  buffer: Buffer,
  options?: { mimeType?: string; folder?: string; existingFileId?: string }
): StoredFileRecord {
  const safeName = path.basename(filename || `file-${Date.now()}.txt`).replace(/[^\w.\- ()]/g, '_');
  const id = options?.existingFileId || `file_${crypto.randomBytes(8).toString('hex')}`;
  const folderPrefix = options?.folder ? String(options.folder).replace(/[^\w\-/]/g, '_') + '/' : '';
  const relPath = `${folderPrefix}${id}_${safeName}`;
  const absPath = resolveUserPath(userId, relPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);

  const mime = inferMimeType(safeName, options?.mimeType);
  const record: StoredFileRecord = {
    id,
    userId,
    filename: safeName,
    relativePath: relPath,
    ext: path.extname(safeName).toLowerCase(),
    format: detectFileFormat(safeName, mime),
    mimeType: mime,
    size: buffer.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    folder: options?.folder,
  };

  const index = loadUserIndex(userId).filter((f) => f.id !== id);
  index.unshift(record);
  saveUserIndex(userId, index);
  return record;
}

export function appendUploadChunk(
  userId: string,
  uploadId: string,
  filename: string,
  chunk: Buffer,
  isFinal: boolean,
  mimeType?: string
): { uploadId: string; bytesWritten: number; record?: StoredFileRecord } {
  const safeUploadId = uploadId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUploadId) throw new Error('Invalid uploadId');
  const safeName = path.basename(filename || 'upload.bin').replace(/[^\w.\- ()]/g, '_');
  const partPath = resolveUserPath(userId, `.upload_${safeUploadId}_${safeName}.part`);
  fs.appendFileSync(partPath, chunk);
  const bytesWritten = fs.statSync(partPath).size;

  if (!isFinal) {
    return { uploadId: safeUploadId, bytesWritten };
  }

  const fileId = `file_${crypto.randomBytes(8).toString('hex')}`;
  const finalRel = `${fileId}_${safeName}`;
  const finalAbs = resolveUserPath(userId, finalRel);
  fs.renameSync(partPath, finalAbs);
  const mime = inferMimeType(safeName, mimeType);
  const record: StoredFileRecord = {
    id: fileId,
    userId,
    filename: safeName,
    relativePath: finalRel,
    ext: path.extname(safeName).toLowerCase(),
    format: detectFileFormat(safeName, mime),
    mimeType: mime,
    size: bytesWritten,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const index = loadUserIndex(userId);
  index.unshift(record);
  saveUserIndex(userId, index);
  return { uploadId: safeUploadId, bytesWritten, record };
}

export function getUserFileStream(userId: string, fileId: string): { record: StoredFileRecord; stream: fs.ReadStream } {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const abs = resolveUserPath(userId, record.relativePath);
  return { record, stream: fs.createReadStream(abs) };
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(w:p|a:p|p|tr|div|h[1-6]|li)>/gi, '\n')
    .replace(/<\/(w:tc|td|th)>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

export function parseCsvRecords(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const sample = lines[0];
  const delimiter = sample.includes('\t') && !sample.includes(',') ? '\t' : ',';

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const parsed = lines.map(parseLine);
  return { headers: parsed[0] || [], rows: parsed.slice(1) };
}

async function readTextLinesPaginated(absPath: string, page: number, pageSize: number) {
  const startLine = (page - 1) * pageSize;
  const endLine = startLine + pageSize;
  const collected: string[] = [];
  let totalLines = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(absPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (totalLines >= startLine && totalLines < endLine) {
      collected.push(line);
    }
    totalLines++;
  }

  return {
    text: collected.join('\n'),
    page,
    pageSize,
    totalItems: totalLines,
    totalPages: Math.max(1, Math.ceil(totalLines / pageSize)),
  };
}

function readImageDimensions(buf: Buffer, ext: string): { width?: number; height?: number } {
  if (ext === '.png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if ((ext === '.jpg' || ext === '.jpeg') && buf.length > 4) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      const len = buf.readUInt16BE(offset + 2);
      if (marker === 0xc0 || marker === 0xc2) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + len;
    }
  }
  return {};
}

async function probeMediaMetadata(absPath: string): Promise<Record<string, any>> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', absPath],
      { timeout: 8000 }
    );
    const parsed = JSON.parse(stdout || '{}');
    return {
      durationSec: parsed.format?.duration ? Number(parsed.format.duration) : undefined,
      bitRate: parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : undefined,
      formatName: parsed.format?.format_name,
      streams: (parsed.streams || []).map((s: any) => ({
        codecType: s.codec_type,
        codecName: s.codec_name,
        width: s.width,
        height: s.height,
        sampleRate: s.sample_rate,
      })),
    };
  } catch (err: any) {
    return { note: `ffprobe unavailable or unreadable stream: ${err?.message || 'unknown'}` };
  }
}

export async function readFilePaginated(
  userId: string,
  fileId: string,
  options: { page?: number; pageSize?: number; extractImages?: boolean } = {}
) {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const absPath = resolveUserPath(userId, record.relativePath);
  const page = Math.max(1, Number(options.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(options.pageSize || 50)));

  if (record.format === 'txt' || record.format === 'md' || record.format === 'json' || record.format === 'xml') {
    const paged = await readTextLinesPaginated(absPath, page, pageSize);
    return { record, ...paged };
  }

  if (record.format === 'csv') {
    const paged = await readTextLinesPaginated(absPath, page, pageSize);
    const allPreview = parseCsvRecords(paged.text);
    return {
      record,
      ...paged,
      tables: [{ name: record.filename, headers: allPreview.headers, rows: allPreview.rows }],
    };
  }

  if (record.format === 'pdf') {
    const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(fs.readFileSync(absPath));
    const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
    const totalPages = doc.numPages || 1;
    const startPage = Math.min(totalPages, (page - 1) * pageSize + 1);
    const endPage = Math.min(totalPages, startPage + pageSize - 1);
    const pageTexts: string[] = [];
    for (let p = startPage; p <= endPage; p++) {
      const pdfPage = await doc.getPage(p);
      const tc = await pdfPage.getTextContent();
      const str = (tc.items || []).map((i: any) => i.str || '').join(' ');
      pageTexts.push(`--- Page ${p} ---\n${str}`);
    }
    return {
      record,
      text: pageTexts.join('\n\n'),
      page,
      pageSize,
      totalItems: totalPages,
      totalPages: Math.max(1, Math.ceil(totalPages / pageSize)),
    };
  }

  if (record.format === 'docx') {
    const mammoth = await loadMammoth();
    const buf = fs.readFileSync(absPath);
    const mammothRes = await mammoth.extractRawText({ buffer: buf });
    const zip = await JSZip.loadAsync(buf);
    const docXml = (await zip.file('word/document.xml')?.async('string')) || '';
    const tables: Array<{ headers: string[]; rows: string[][] }> = [];
    const tblMatches = docXml.match(/<w:tbl[\s\S]*?<\/w:tbl>/g) || [];
    for (const tbl of tblMatches.slice(0, 10)) {
      const rowMatches = tbl.match(/<w:tr[\s\S]*?<\/w:tr>/g) || [];
      const rows = rowMatches.map((tr) => {
        const cellMatches = tr.match(/<w:tc[\s\S]*?<\/w:tc>/g) || [];
        return cellMatches.map((tc) => stripXmlTags(tc));
      });
      if (rows.length > 0) tables.push({ headers: rows[0], rows: rows.slice(1) });
    }
    const extractedImages: string[] = [];
    if (options.extractImages) {
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (!entry.dir && entryName.startsWith('word/media/')) {
          const imgBuf = await entry.async('nodebuffer');
          const imgRec = saveUserFileBuffer(userId, path.basename(entryName), imgBuf, { folder: `extracted_${record.id}` });
          extractedImages.push(imgRec.id);
        }
      }
    }
    const lines = mammothRes.value.split('\n');
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return {
      record,
      text: slice.join('\n'),
      tables,
      extractedImageFileIds: extractedImages,
      page,
      pageSize,
      totalItems: lines.length,
      totalPages: Math.max(1, Math.ceil(lines.length / pageSize)),
    };
  }

  if (record.format === 'xlsx') {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(absPath);
    const tables: Array<{ name: string; headers: string[]; rows: string[][] }> = [];
    const lines: string[] = [];
    wb.eachSheet((ws) => {
      const sheetRows: string[][] = [];
      ws.eachRow((row) => {
        const vals = (row.values as any[]).slice(1).map((v) => (v == null ? '' : String(v)));
        sheetRows.push(vals);
        lines.push(`[${ws.name}] ${vals.join(' | ')}`);
      });
      if (sheetRows.length > 0) {
        tables.push({ name: ws.name, headers: sheetRows[0], rows: sheetRows.slice(1) });
      }
    });
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return {
      record,
      text: slice.join('\n'),
      tables,
      page,
      pageSize,
      totalItems: lines.length,
      totalPages: Math.max(1, Math.ceil(lines.length / pageSize)),
    };
  }

  if (record.format === 'pptx') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const slideNames = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const slidesText: string[] = [];
    const startIdx = (page - 1) * pageSize;
    for (const sName of slideNames.slice(startIdx, startIdx + pageSize)) {
      const xml = await zip.file(sName)!.async('string');
      slidesText.push(`--- ${path.basename(sName, '.xml')} ---\n${stripXmlTags(xml)}`);
    }
    const extractedImages: string[] = [];
    if (options.extractImages) {
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (!entry.dir && entryName.startsWith('ppt/media/')) {
          const imgBuf = await entry.async('nodebuffer');
          const imgRec = saveUserFileBuffer(userId, path.basename(entryName), imgBuf, { folder: `extracted_${record.id}` });
          extractedImages.push(imgRec.id);
        }
      }
    }
    return {
      record,
      text: slidesText.join('\n\n'),
      extractedImageFileIds: extractedImages,
      page,
      pageSize,
      totalItems: slideNames.length,
      totalPages: Math.max(1, Math.ceil(slideNames.length / pageSize)),
    };
  }

  if (record.format === 'zip') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const entries = Object.values(zip.files).map((f) => ({ name: f.name, dir: f.dir }));
    return {
      record,
      text: entries.map((e) => `${e.dir ? '[DIR] ' : ''}${e.name}`).join('\n'),
      entries,
      page: 1,
      pageSize: entries.length,
      totalItems: entries.length,
      totalPages: 1,
    };
  }

  if (record.format === 'image') {
    const buf = fs.readFileSync(absPath);
    const dims = readImageDimensions(buf, record.ext);
    return {
      record,
      text: `Image file ${record.filename} (${record.mimeType}, ${record.size} bytes${dims.width ? `, ${dims.width}x${dims.height}` : ''})`,
      metadata: dims,
      page: 1,
      pageSize: 1,
      totalItems: 1,
      totalPages: 1,
    };
  }

  if (record.format === 'audio' || record.format === 'video') {
    const mediaMeta = await probeMediaMetadata(absPath);
    return {
      record,
      text: `${record.format.toUpperCase()} file ${record.filename} (${record.size} bytes)`,
      metadata: mediaMeta,
      page: 1,
      pageSize: 1,
      totalItems: 1,
      totalPages: 1,
    };
  }

  return { record, text: `Binary file (${record.size} bytes)`, page: 1, pageSize: 1, totalItems: 1, totalPages: 1 };
}

export async function extractFullDocumentText(userId: string, fileId: string, maxChars = 120_000): Promise<string> {
  const first = await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 });
  const parts = [first.text || ''];
  let totalChars = parts[0].length;
  for (let p = 2; p <= first.totalPages && totalChars < maxChars; p++) {
    const next = await readFilePaginated(userId, fileId, { page: p, pageSize: 200 });
    parts.push(next.text || '');
    totalChars += (next.text || '').length;
  }
  return parts.join('\n').slice(0, maxChars);
}

export async function searchInsideDocument(userId: string, fileId: string, query: string, maxMatches = 25) {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const q = String(query || '').trim().toLowerCase();
  if (!q) throw new Error('Search query is required.');

  const matches: Array<{ lineNumber: number; text: string }> = [];
  if (['txt', 'md', 'csv', 'json', 'xml'].includes(record.format)) {
    const absPath = resolveUserPath(userId, record.relativePath);
    const rl = readline.createInterface({
      input: fs.createReadStream(absPath, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    let ln = 0;
    for await (const line of rl) {
      ln++;
      if (line.toLowerCase().includes(q)) {
        matches.push({ lineNumber: ln, text: line.slice(0, 300) });
        if (matches.length >= maxMatches) {
          rl.close();
          break;
        }
      }
    }
    return { fileId, filename: record.filename, query, matches };
  }

  const fullText = await extractFullDocumentText(userId, fileId);
  const lines = fullText.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toLowerCase().includes(q)) {
      matches.push({ lineNumber: i + 1, text: lines[i].slice(0, 300) });
      if (matches.length >= maxMatches) break;
    }
  }
  return { fileId, filename: record.filename, query, matches };
}

export async function compareDocuments(userId: string, fileIdA: string, fileIdB: string) {
  const [textA, textB] = await Promise.all([
    extractFullDocumentText(userId, fileIdA, 80_000),
    extractFullDocumentText(userId, fileIdB, 80_000),
  ]);
  const hunks = diffLines(textA, textB);
  let addedLines = 0;
  let removedLines = 0;
  let unchangedLines = 0;
  const previewDiff: string[] = [];

  for (const part of hunks) {
    const count = part.value.split('\n').filter(Boolean).length;
    if (part.added) {
      addedLines += count;
      previewDiff.push(`+ ${part.value.trim().slice(0, 300)}`);
    } else if (part.removed) {
      removedLines += count;
      previewDiff.push(`- ${part.value.trim().slice(0, 300)}`);
    } else {
      unchangedLines += count;
    }
  }

  const total = addedLines + removedLines + unchangedLines;
  const similarityPct = total > 0 ? Math.round((unchangedLines / total) * 1000) / 10 : 100;

  return {
    fileIdA,
    fileIdB,
    addedLines,
    removedLines,
    unchangedLines,
    similarityPct,
    diffPreview: previewDiff.slice(0, 40).join('\n'),
  };
}

export async function generateDocumentFile(
  userId: string,
  params: {
    format: 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'csv' | 'md' | 'txt' | 'json' | 'xml';
    filename: string;
    title?: string;
    content?: string;
    sheets?: Array<{ name?: string; headers: string[]; rows: any[][] }>;
    slides?: Array<{ title: string; bullets: string[] }>;
  }
): Promise<StoredFileRecord> {
  const ext = params.format.startsWith('.') ? params.format : `.${params.format}`;
  const baseName = params.filename.toLowerCase().endsWith(ext) ? params.filename : `${params.filename}${ext}`;

  if (params.format === 'xlsx') {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Adi AI';
    wb.created = new Date();
    const sheets = params.sheets && params.sheets.length > 0 ? params.sheets : [{ name: 'Sheet1', headers: ['Content'], rows: [[params.content || '']] }];
    for (const s of sheets) {
      const ws = wb.addWorksheet(s.name || 'Sheet1');
      if (Array.isArray(s.headers) && s.headers.length > 0) {
        const hdr = ws.addRow(s.headers);
        hdr.font = { bold: true };
      }
      for (const r of s.rows || []) {
        ws.addRow(Array.isArray(r) ? r : [r]);
      }
      ws.columns.forEach((c) => {
        c.width = 20;
      });
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return saveUserFileBuffer(userId, baseName, buf);
  }

  if (params.format === 'docx') {
    const zip = new JSZip();
    const paragraphs = String(params.content || params.title || '')
      .split('\n')
      .map((line) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`)
      .join('');
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    );
    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${
        params.title
          ? `<w:p><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>${escapeXml(params.title)}</w:t></w:r></w:p>`
          : ''
      }${paragraphs}<w:sectPr/></w:body></w:document>`
    );
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    return saveUserFileBuffer(userId, baseName, buf);
  }

  if (params.format === 'pptx') {
    const zip = new JSZip();
    const slides =
      params.slides && params.slides.length > 0
        ? params.slides
        : [
            {
              title: params.title || 'Presentation',
              bullets: String(params.content || 'Generated by Adi AI').split('\n').filter(Boolean),
            },
          ];

    const slideOverrides = slides
      .map(
        (_, i) =>
          `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
      )
      .join('');
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>${slideOverrides}</Types>`
    );
    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`
    );
    const sldIds = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('');
    zip.file(
      'ppt/presentation.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
    );
    const presRels = slides
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
      )
      .join('');
    zip.file(
      'ppt/_rels/presentation.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels}</Relationships>`
    );

    slides.forEach((s, i) => {
      const bulletXml = (s.bullets || [])
        .map((b) => `<a:p><a:r><a:t>• ${escapeXml(b)}</a:t></a:r></a:p>`)
        .join('');
      zip.file(
        `ppt/slides/slide${i + 1}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr b="1" sz="2800"/><a:t>${escapeXml(s.title)}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="1600200"/><a:ext cx="8229600" cy="4572000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${bulletXml}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
      );
    });
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    return saveUserFileBuffer(userId, baseName, buf);
  }

  if (params.format === 'pdf') {
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    let y = 50;
    if (params.title) {
      doc.setFontSize(16);
      doc.text(params.title, 45, y);
      y += 28;
    }
    doc.setFontSize(11);
    const wrapped = doc.splitTextToSize(String(params.content || ''), 520);
    for (const line of wrapped) {
      if (y > 740) {
        doc.addPage();
        y = 50;
      }
      doc.text(String(line), 45, y);
      y += 16;
    }
    const buf = Buffer.from(doc.output('arraybuffer'));
    return saveUserFileBuffer(userId, baseName, buf);
  }

  if (params.format === 'csv' && params.sheets?.[0]) {
    const s = params.sheets[0];
    const allRows = [s.headers, ...(s.rows || [])];
    const csv = allRows
      .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    return saveUserFileBuffer(userId, baseName, Buffer.from(csv, 'utf8'));
  }

  return saveUserFileBuffer(userId, baseName, Buffer.from(String(params.content || ''), 'utf8'));
}

export async function convertUserFile(
  userId: string,
  fileId: string,
  targetFormat: 'txt' | 'md' | 'json' | 'csv' | 'xlsx' | 'docx' | 'pdf' | 'pptx'
): Promise<StoredFileRecord> {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('Source file not found or access denied.');
  const base = path.basename(record.filename, record.ext);
  const readRes = await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 });
  const text = await extractFullDocumentText(userId, fileId, 100_000);

  if (targetFormat === 'json') {
    const payload = readRes.tables?.length ? { tables: readRes.tables } : { filename: record.filename, text };
    return generateDocumentFile(userId, { format: 'json', filename: `${base}.json`, content: JSON.stringify(payload, null, 2) });
  }
  if (targetFormat === 'xlsx' && readRes.tables?.length) {
    return generateDocumentFile(userId, { format: 'xlsx', filename: `${base}.xlsx`, sheets: readRes.tables });
  }
  if (targetFormat === 'csv' && readRes.tables?.length) {
    return generateDocumentFile(userId, { format: 'csv', filename: `${base}.csv`, sheets: readRes.tables });
  }
  return generateDocumentFile(userId, { format: targetFormat, filename: `${base}.${targetFormat}`, title: base, content: text });
}

export async function createZipArchiveFromUserFiles(
  userId: string,
  archiveName: string,
  fileIds: string[]
): Promise<StoredFileRecord> {
  const zip = new JSZip();
  let added = 0;
  for (const fid of fileIds) {
    const rec = getUserFileRecord(userId, fid);
    if (!rec) continue;
    const abs = resolveUserPath(userId, rec.relativePath);
    zip.file(rec.filename, fs.readFileSync(abs));
    added++;
  }
  if (added === 0) throw new Error('No accessible files found for ZIP archive.');
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const safeZipName = archiveName.toLowerCase().endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  return saveUserFileBuffer(userId, safeZipName, buf);
}

export function enqueueFileJob(
  userId: string,
  type: FileJobRecord['type'],
  runner: () => Promise<any>,
  fileId?: string
): FileJobRecord {
  const job: FileJobRecord = {
    id: `fjob_${crypto.randomBytes(8).toString('hex')}`,
    userId,
    type,
    status: 'queued',
    progressPct: 0,
    fileId,
    createdAt: Date.now(),
  };
  fileJobs.set(job.id, job);

  setImmediate(async () => {
    job.status = 'running';
    job.progressPct = 25;
    try {
      const result = await runner();
      job.status = 'completed';
      job.progressPct = 100;
      job.result = result;
      job.completedAt = Date.now();
    } catch (err: any) {
      job.status = 'failed';
      job.error = err?.message || 'Background file job failed';
      job.completedAt = Date.now();
    }
  });

  return job;
}

export function getFileJob(userId: string, jobId: string): FileJobRecord | null {
  const job = fileJobs.get(jobId);
  if (!job || job.userId !== userId) return null;
  return job;
}
