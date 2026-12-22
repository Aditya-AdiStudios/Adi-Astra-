import crypto from "crypto";
import fs from "fs";
import path from "path";
import * as diffLib from "diff";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../types/aute.js";
import { getPersistentDataDir } from "../storage/persistentStore.js";

const FILES_DIR = (process.env.ADI_FILES_DIR || "").trim()
  ? path.resolve(process.env.ADI_FILES_DIR!.trim())
  : path.join(getPersistentDataDir(), ".adi_files_store");
const INDEX_FILE = path.join(FILES_DIR, "index.json");
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

let mammothLoader: Promise<typeof import("mammoth")> | null = null;
let pdfjsLoader: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | null = null;

function loadMammoth() {
  if (!mammothLoader) {
    mammothLoader = import("mammoth").then((m: any) => m.default || m);
  }
  return mammothLoader;
}

function loadPdfJs() {
  if (!pdfjsLoader) {
    pdfjsLoader = import("pdfjs-dist/legacy/build/pdf.mjs");
  }
  return pdfjsLoader;
}

export interface StoredFileRecord {
  id: string;
  userId: string;
  filename: string;
  mimeType: string;
  ext: string;
  sizeBytes: number;
  storageRelPath: string;
  createdAt: number;
  updatedAt: number;
}

interface StoredFilesIndex {
  files: StoredFileRecord[];
}

function ensureFilesDir() {
  fs.mkdirSync(FILES_DIR, { recursive: true, mode: 0o700 });
}

function sanitizeId(raw: string): string {
  return String(raw || "anonymous").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "anonymous";
}

function sanitizeFilename(raw: string): string {
  const base = path.basename(String(raw || "file.txt")).replace(/[^a-zA-Z0-9._ -]/g, "_").trim();
  return base || `file_${Date.now()}.txt`;
}

function readIndex(): StoredFilesIndex {
  ensureFilesDir();
  try {
    if (fs.existsSync(INDEX_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
      if (parsed && Array.isArray(parsed.files)) return parsed as StoredFilesIndex;
    }
  } catch {}
  return { files: [] };
}

function writeIndex(index: StoredFilesIndex) {
  ensureFilesDir();
  const tmp = `${INDEX_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, INDEX_FILE);
}

export function inferMimeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".json": "application/json",
    ".xml": "application/xml",
    ".zip": "application/zip",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

export function storeUserFileBuffer(params: {
  userId: string;
  filename: string;
  buffer: Buffer;
  mimeType?: string;
}): StoredFileRecord {
  if (params.buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File exceeds 25 MB limit (${params.buffer.length} bytes).`);
  }
  const safeUid = sanitizeId(params.userId);
  const safeName = sanitizeFilename(params.filename);
  const ext = path.extname(safeName).toLowerCase() || ".bin";
  const id = `file_${crypto.randomBytes(8).toString("hex")}`;
  const userDir = path.join(FILES_DIR, safeUid);
  fs.mkdirSync(userDir, { recursive: true, mode: 0o700 });
  const diskName = `${id}_${safeName}`;
  const relPath = path.join(safeUid, diskName);
  fs.writeFileSync(path.join(FILES_DIR, relPath), params.buffer, { mode: 0o600 });

  const now = Date.now();
  const rec: StoredFileRecord = {
    id,
    userId: params.userId,
    filename: safeName,
    mimeType: params.mimeType || inferMimeFromFilename(safeName),
    ext,
    sizeBytes: params.buffer.length,
    storageRelPath: relPath,
    createdAt: now,
    updatedAt: now,
  };
  const idx = readIndex();
  idx.files.unshift(rec);
  if (idx.files.length > 500) idx.files = idx.files.slice(0, 500);
  writeIndex(idx);
  return rec;
}

export function listUserStoredFiles(userId: string): StoredFileRecord[] {
  return readIndex().files.filter((f) => f.userId === userId);
}

export function getUserStoredFile(userId: string, fileId: string): {
  record: StoredFileRecord;
  buffer: Buffer;
} | null {
  const rec = readIndex().files.find((f) => f.id === fileId && f.userId === userId);
  if (!rec) return null;
  const abs = path.resolve(FILES_DIR, rec.storageRelPath);
  if (!abs.startsWith(path.resolve(FILES_DIR) + path.sep) || !fs.existsSync(abs)) {
    return null;
  }
  return { record: rec, buffer: fs.readFileSync(abs) };
}

export function deleteUserStoredFile(userId: string, fileId: string): boolean {
  const idx = readIndex();
  const found = idx.files.find((f) => f.id === fileId && f.userId === userId);
  if (!found) return false;
  const abs = path.resolve(FILES_DIR, found.storageRelPath);
  if (abs.startsWith(path.resolve(FILES_DIR) + path.sep) && fs.existsSync(abs)) {
    try {
      fs.unlinkSync(abs);
    } catch {}
  }
  idx.files = idx.files.filter((f) => f.id !== fileId);
  writeIndex(idx);
  return true;
}

function xmlEscape(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlUnescape(s: string): string {
  return String(s ?? "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseCsvRows(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function indexToColumnLetters(index: number): string {
  let col = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

async function parseXlsxBuffer(buffer: Buffer): Promise<{
  sheets: Array<{ name: string; rows: string[][] }>;
  text: string;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const sharedStrings: string[] = [];
  const ssFile = zip.file("xl/sharedStrings.xml");
  if (ssFile) {
    const ssXml = await ssFile.async("string");
    const siMatches = ssXml.match(/<si[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
      const joined = tMatches
        .map((t) => xmlUnescape(t.replace(/<t[^>]*>/, "").replace(/<\/t>$/, "")))
        .join("");
      sharedStrings.push(joined);
    }
  }

  const sheetNames: string[] = [];
  const wbFile = zip.file("xl/workbook.xml");
  if (wbFile) {
    const wbXml = await wbFile.async("string");
    const sheetTags = wbXml.match(/<sheet\b[^>]*>/g) || [];
    for (const tag of sheetTags) {
      const m = tag.match(/name="([^"]+)"/);
      if (m) sheetNames.push(xmlUnescape(m[1]));
    }
  }

  const worksheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });

  const sheets: Array<{ name: string; rows: string[][] }> = [];
  for (let sIdx = 0; sIdx < worksheetPaths.length; sIdx++) {
    const wsXml = await zip.file(worksheetPaths[sIdx])!.async("string");
    const rows: string[][] = [];
    const rowMatches = wsXml.match(/<row\b[\s\S]*?<\/row>/g) || [];
    for (const rowXml of rowMatches) {
      const currentRow: string[] = [];
      const cellMatches = rowXml.match(/<c\b[^>]*>[\s\S]*?<\/c>|<c\b[^>]*\/>/g) || [];
      for (const cellXml of cellMatches) {
        const refMatch = cellXml.match(/\br="([A-Z]+)\d+"/i);
        const typeMatch = cellXml.match(/\bt="([^"]+)"/);
        const cellType = typeMatch ? typeMatch[1] : "";
        let value = "";
        if (cellType === "inlineStr") {
          const tMatches = cellXml.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
          value = tMatches
            .map((t) => xmlUnescape(t.replace(/<t[^>]*>/, "").replace(/<\/t>$/, "")))
            .join("");
        } else {
          const vMatch = cellXml.match(/<v>([\s\S]*?)<\/v>/);
          if (vMatch) {
            const rawV = xmlUnescape(vMatch[1]);
            if (cellType === "s") {
              value = sharedStrings[Number(rawV)] ?? rawV;
            } else if (cellType === "b") {
              value = rawV === "1" ? "TRUE" : "FALSE";
            } else {
              value = rawV;
            }
          }
        }
        if (refMatch) {
          const colIdx = columnLettersToIndex(refMatch[1].toUpperCase());
          while (currentRow.length <= colIdx) currentRow.push("");
          currentRow[colIdx] = value;
        } else {
          currentRow.push(value);
        }
      }
      if (currentRow.some((c) => c !== "")) rows.push(currentRow);
    }
    sheets.push({
      name: sheetNames[sIdx] || `Sheet${sIdx + 1}`,
      rows,
    });
  }

  const text = sheets
    .map((s) => {
      const preview = s.rows.slice(0, 500).map((r) => r.join(",")).join("\n");
      return `=== Sheet: ${s.name} (${s.rows.length} rows) ===\n${preview}`;
    })
    .join("\n\n");

  return { sheets, text };
}

export async function generateXlsxBuffer(sheets: Array<{ name: string; rows: any[][] }>): Promise<Buffer> {
  const safeSheets = (sheets.length > 0 ? sheets : [{ name: "Sheet1", rows: [] }]).map((s, idx) => ({
    name: String(s.name || `Sheet${idx + 1}`).replace(/[\\/*?:[\]]/g, "_").slice(0, 31) || `Sheet${idx + 1}`,
    rows: Array.isArray(s.rows) ? s.rows : [],
  }));

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${safeSheets
    .map(
      (_s, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join("\n  ")}
</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${safeSheets
      .map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("\n    ")}
  </sheets>
</workbook>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${safeSheets
    .map(
      (_s, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join("\n  ")}
</Relationships>`
  );

  for (let i = 0; i < safeSheets.length; i++) {
    const rowsXml = safeSheets[i].rows
      .map((row, rIdx) => {
        const arr = Array.isArray(row) ? row : [row];
        const cells = arr
          .map((val, cIdx) => {
            const ref = `${indexToColumnLetters(cIdx)}${rIdx + 1}`;
            if (typeof val === "number" && Number.isFinite(val)) {
              return `<c r="${ref}"><v>${val}</v></c>`;
            }
            if (typeof val === "boolean") {
              return `<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(String(val ?? ""))}</t></is></c>`;
          })
          .join("");
        return `<row r="${rIdx + 1}">${cells}</row>`;
      })
      .join("\n    ");
    zip.file(
      `xl/worksheets/sheet${i + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    ${rowsXml}
  </sheetData>
</worksheet>`
    );
  }

  return await zip.generateAsync({ type: "nodebuffer" });
}

export async function generateDocxBuffer(title: string, content: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  const paragraphs = [title, "", ...String(content || "").replace(/\r\n/g, "\n").split("\n")];
  const bodyXml = paragraphs
    .map((line) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r></w:p>`)
    .join("");
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyXml}<w:sectPr/></w:body>
</w:document>`
  );
  return await zip.generateAsync({ type: "nodebuffer" });
}

export async function generatePptxBuffer(slides: Array<{ title: string; bullets: string[] }>): Promise<Buffer> {
  const safeSlides = slides.length > 0 ? slides : [{ title: "Presentation", bullets: ["Generated by Adi AI"] }];
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${safeSlides
    .map(
      (_s, i) =>
        `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join("\n  ")}
</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>
    ${safeSlides.map((_s, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("\n    ")}
  </p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000"/>
</p:presentation>`
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${safeSlides
    .map(
      (_s, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    )
    .join("\n  ")}
</Relationships>`
  );

  for (let i = 0; i < safeSlides.length; i++) {
    const sl = safeSlides[i];
    const bodyParas = [sl.title, ...(sl.bullets || [])]
      .map((line) => `<a:p><a:r><a:t>${xmlEscape(line)}</a:t></a:r></a:p>`)
      .join("");
    zip.file(
      `ppt/slides/slide${i + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Content"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="5943600"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/>${bodyParas}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
    );
  }
  return await zip.generateAsync({ type: "nodebuffer" });
}

export function generatePdfBuffer(title: string, content: string): Buffer {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(String(title || "Document").slice(0, 90), 48, 56);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  const pageWidth = doc.internal.pageSize.getWidth() - 96;
  const pageHeight = doc.internal.pageSize.getHeight() - 60;
  const lines = doc.splitTextToSize(String(content || ""), pageWidth);
  let y = 84;
  for (const line of lines) {
    if (y > pageHeight) {
      doc.addPage();
      y = 56;
    }
    doc.text(line, 48, y);
    y += 16;
  }
  const arrayBuf = doc.output("arraybuffer");
  return Buffer.from(arrayBuf);
}

export interface ExtractedFileResult {
  format: string;
  text: string;
  totalChars: number;
  returnedChars: number;
  offset: number;
  hasMore: boolean;
  metadata: Record<string, any>;
  tables?: Array<{ name: string; headers: string[]; rows: string[][] }>;
}

export async function extractFileIntelligence(params: {
  buffer: Buffer;
  filename: string;
  mimeType?: string;
  offset?: number;
  limit?: number;
}): Promise<ExtractedFileResult> {
  const ext = path.extname(params.filename).toLowerCase();
  const mime = (params.mimeType || inferMimeFromFilename(params.filename)).toLowerCase();
  const offset = Math.max(0, Number(params.offset) || 0);
  const limit = Math.min(Math.max(Number(params.limit) || 24_000, 200), 100_000);

  let fullText = "";
  let format = ext.replace(".", "") || "text";
  const metadata: Record<string, any> = {
    filename: params.filename,
    mimeType: mime,
    sizeBytes: params.buffer.length,
  };
  let tables: ExtractedFileResult["tables"];

  if (ext === ".pdf" || mime === "application/pdf") {
    format = "pdf";
    const pdfjsLib = await loadPdfJs();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(params.buffer),
      useSystemFonts: true,
      disableFontFace: true,
    });
    const pdf = await loadingTask.promise;
    metadata.pageCount = pdf.numPages;
    const pages: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const pageText = (tc.items as any[]).map((item) => item.str || "").join(" ").replace(/\s+/g, " ").trim();
      pages.push(`--- Page ${p} ---\n${pageText}`);
    }
    fullText = pages.join("\n\n");
  } else if (ext === ".docx" || mime.includes("wordprocessingml")) {
    format = "docx";
    const mammoth = await loadMammoth();
    const res = await mammoth.extractRawText({ buffer: params.buffer });
    fullText = res.value || "";
    metadata.warnings = res.messages.map((m) => m.message).slice(0, 10);
  } else if (ext === ".xlsx" || mime.includes("spreadsheetml")) {
    format = "xlsx";
    const parsed = await parseXlsxBuffer(params.buffer);
    fullText = parsed.text;
    metadata.sheetNames = parsed.sheets.map((s) => s.name);
    metadata.sheetCount = parsed.sheets.length;
    tables = parsed.sheets.map((s) => ({
      name: s.name,
      headers: s.rows[0] || [],
      rows: s.rows.slice(1),
    }));
  } else if (ext === ".pptx" || mime.includes("presentationml")) {
    format = "pptx";
    const zip = await JSZip.loadAsync(params.buffer);
    const slideFiles = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0));
    const slidesOut: string[] = [];
    for (let i = 0; i < slideFiles.length; i++) {
      const xml = await zip.file(slideFiles[i])!.async("string");
      const texts = (xml.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || []).map((t) =>
        xmlUnescape(t.replace(/<a:t[^>]*>/, "").replace(/<\/a:t>$/, ""))
      );
      slidesOut.push(`--- Slide ${i + 1} ---\n${texts.join("\n")}`);
    }
    metadata.slideCount = slideFiles.length;
    fullText = slidesOut.join("\n\n");
  } else if (ext === ".zip" || mime === "application/zip") {
    format = "zip";
    const zip = await JSZip.loadAsync(params.buffer);
    const entries: string[] = [];
    for (const [name, entry] of Object.entries(zip.files)) {
      entries.push(`${entry.dir ? "[DIR] " : "[FILE]"} ${name}`);
    }
    metadata.entryCount = entries.length;
    fullText = `Archive entries (${entries.length}):\n${entries.join("\n")}`;
  } else if (ext === ".csv" || ext === ".tsv" || mime === "text/csv") {
    format = ext === ".tsv" ? "tsv" : "csv";
    fullText = params.buffer.toString("utf8");
    const rows = parseCsvRows(fullText, ext === ".tsv" ? "\t" : ",");
    metadata.rowCount = Math.max(0, rows.length - 1);
    metadata.headers = rows[0] || [];
    tables = [{ name: "Sheet1", headers: rows[0] || [], rows: rows.slice(1) }];
  } else if (ext === ".json" || mime === "application/json") {
    format = "json";
    fullText = params.buffer.toString("utf8");
    try {
      const parsed = JSON.parse(fullText);
      metadata.jsonType = Array.isArray(parsed) ? `array(${parsed.length})` : typeof parsed;
    } catch {}
  } else if (
    mime.startsWith("image/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("video/")
  ) {
    format = mime.split("/")[0];
    fullText = `[Binary ${format} media file: ${params.filename}, ${params.buffer.length} bytes, MIME ${mime}. Pass image media to Vision Agent or audio to /api/stt for semantic transcription.]`;
  } else {
    fullText = params.buffer.toString("utf8");
  }

  const sliced = fullText.slice(offset, offset + limit);
  return {
    format,
    text: sliced,
    totalChars: fullText.length,
    returnedChars: sliced.length,
    offset,
    hasMore: offset + sliced.length < fullText.length,
    metadata,
    tables,
  };
}

export function createFileIntelligenceTools(): AuteToolDefinition[] {
  const fileReadExtract: AuteToolDefinition = {
    id: "file_read_extract",
    name: "file_read_extract",
    displayName: "Extract Text, Tables & Metadata from File",
    description:
      "Read and extract text, tables, and metadata from uploaded user files (PDF, DOCX, XLSX, PPTX, CSV, JSON, XML, Markdown, TXT, ZIP) with chunked offset/limit pagination.",
    category: "file_intelligence",
    inputSchema: {
      type: "object",
      properties: {
        fileId: { type: "string", description: "Stored file ID from /api/files" },
        offset: { type: "integer", minimum: 0, default: 0 },
        limit: { type: "integer", minimum: 200, maximum: 100000, default: 20000 },
      },
      required: ["fileId"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 30_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["pdf", "docx", "xlsx", "pptx", "read file", "extract", "summarize document"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const stored = getUserStoredFile(ctx.userId, String(args.fileId || ""));
      if (!stored) {
        return { success: false, error: `File "${args.fileId}" not found or access denied.` };
      }
      const extracted = await extractFileIntelligence({
        buffer: stored.buffer,
        filename: stored.record.filename,
        mimeType: stored.record.mimeType,
        offset: args.offset,
        limit: args.limit,
      });
      return { success: true, data: extracted };
    },
  };

  const fileGenerateDocument: AuteToolDefinition = {
    id: "file_generate_document",
    name: "file_generate_document",
    displayName: "Generate Document (PDF / DOCX / XLSX / PPTX / CSV / JSON / MD)",
    description:
      "Generate a real downloadable document in PDF, DOCX, XLSX, PPTX, CSV, JSON, XML, or Markdown and store it cleanly for the user.",
    category: "file_intelligence",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["pdf", "docx", "xlsx", "pptx", "csv", "json", "xml", "md", "txt"] },
        filename: { type: "string", description: "Desired output filename" },
        title: { type: "string", description: "Document or deck title" },
        content: { type: "string", description: "Text/Markdown/JSON/XML body content" },
        headers: { type: "array", items: { type: "string" } },
        rows: { type: "array", items: { type: "array", items: { type: "string" } } },
        slides: { type: "array", items: { type: "object" } },
      },
      required: ["format"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 30_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["generate pdf", "create docx", "create excel", "create xlsx", "create powerpoint", "pptx"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const fmt = String(args.format || "txt").toLowerCase();
      const baseTitle = String(args.title || "Adi Document");
      let outName = sanitizeFilename(String(args.filename || `adi_output.${fmt}`));
      if (!outName.toLowerCase().endsWith(`.${fmt}`)) outName += `.${fmt}`;

      let buffer: Buffer;
      let textPreview = "";
      if (fmt === "pdf") {
        buffer = generatePdfBuffer(baseTitle, String(args.content || ""));
        textPreview = String(args.content || "").slice(0, 600);
      } else if (fmt === "docx") {
        buffer = await generateDocxBuffer(baseTitle, String(args.content || ""));
        textPreview = String(args.content || "").slice(0, 600);
      } else if (fmt === "xlsx") {
        const headers = Array.isArray(args.headers) ? args.headers : [];
        const rows = Array.isArray(args.rows) ? args.rows : [];
        const sheetRows = headers.length > 0 ? [headers, ...rows] : rows;
        buffer = await generateXlsxBuffer([{ name: baseTitle.slice(0, 28) || "Sheet1", rows: sheetRows }]);
        textPreview = `XLSX workbook with ${sheetRows.length} rows`;
      } else if (fmt === "pptx") {
        const slides = Array.isArray(args.slides) && args.slides.length > 0
          ? args.slides.map((s: any) => ({
              title: String(s?.title || baseTitle),
              bullets: Array.isArray(s?.bullets) ? s.bullets.map(String) : [String(s?.content || "")],
            }))
          : [{ title: baseTitle, bullets: String(args.content || "").split("\n").filter(Boolean) }];
        buffer = await generatePptxBuffer(slides);
        textPreview = `PPTX presentation with ${slides.length} slide(s)`;
      } else if (fmt === "csv") {
        const headers = Array.isArray(args.headers) ? args.headers : [];
        const rows = Array.isArray(args.rows) ? args.rows : [];
        const csvLines = (headers.length > 0 ? [headers, ...rows] : rows).map((r: any[]) =>
          (Array.isArray(r) ? r : [r]).map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")
        );
        const body = csvLines.join("\r\n") || String(args.content || "");
        buffer = Buffer.from(body, "utf8");
        textPreview = body.slice(0, 600);
      } else {
        const body = String(args.content || "");
        buffer = Buffer.from(body, "utf8");
        textPreview = body.slice(0, 600);
      }

      const saved = storeUserFileBuffer({
        userId: ctx.userId,
        filename: outName,
        buffer,
      });

      const isTextArtifact = ["csv", "json", "xml", "md", "txt"].includes(fmt);
      return {
        success: true,
        data: {
          fileId: saved.id,
          filename: saved.filename,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          downloadUrl: `/api/files/${saved.id}/download`,
          preview: textPreview,
        },
        artifacts: [
          {
            id: saved.id,
            filename: saved.filename,
            mimeType: saved.mimeType,
            content: isTextArtifact ? buffer.toString("utf8") : `base64:${buffer.toString("base64")}`,
          },
        ],
      };
    },
  };

  const fileConvertFormat: AuteToolDefinition = {
    id: "file_convert_format",
    name: "file_convert_format",
    displayName: "Convert File Format",
    description:
      "Convert an uploaded document or spreadsheet between formats (e.g., CSV <-> XLSX <-> JSON, DOCX/PDF/TXT <-> Markdown/PDF/DOCX).",
    category: "file_intelligence",
    inputSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
        targetFormat: { type: "string", enum: ["pdf", "docx", "xlsx", "csv", "json", "md", "txt"] },
      },
      required: ["fileId", "targetFormat"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 30_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["convert file", "csv to xlsx", "xlsx to csv", "docx to pdf"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const stored = getUserStoredFile(ctx.userId, String(args.fileId || ""));
      if (!stored) {
        return { success: false, error: `File "${args.fileId}" not found or access denied.` };
      }
      const extracted = await extractFileIntelligence({
        buffer: stored.buffer,
        filename: stored.record.filename,
        mimeType: stored.record.mimeType,
        limit: 100_000,
      });

      const targetFmt = String(args.targetFormat || "txt").toLowerCase();
      const base = stored.record.filename.replace(/\.[^.]+$/, "");
      const outName = `${base}.${targetFmt}`;

      let outBuf: Buffer;
      if (targetFmt === "json" && extracted.tables && extracted.tables.length > 0) {
        const tbl = extracted.tables[0];
        const objects = tbl.rows.map((r) => {
          const obj: Record<string, any> = {};
          tbl.headers.forEach((h, i) => {
            obj[h || `col_${i + 1}`] = r[i] ?? "";
          });
          return obj;
        });
        outBuf = Buffer.from(JSON.stringify(objects, null, 2), "utf8");
      } else if (targetFmt === "csv" && extracted.tables && extracted.tables.length > 0) {
        const tbl = extracted.tables[0];
        const all = tbl.headers.length > 0 ? [tbl.headers, ...tbl.rows] : tbl.rows;
        outBuf = Buffer.from(
          all.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n"),
          "utf8"
        );
      } else if (targetFmt === "xlsx" && extracted.tables && extracted.tables.length > 0) {
        outBuf = await generateXlsxBuffer(
          extracted.tables.map((t) => ({ name: t.name, rows: [t.headers, ...t.rows] }))
        );
      } else if (targetFmt === "pdf") {
        outBuf = generatePdfBuffer(base, extracted.text);
      } else if (targetFmt === "docx") {
        outBuf = await generateDocxBuffer(base, extracted.text);
      } else if (targetFmt === "json") {
        outBuf = Buffer.from(JSON.stringify({ filename: stored.record.filename, text: extracted.text, metadata: extracted.metadata }, null, 2), "utf8");
      } else {
        outBuf = Buffer.from(extracted.text, "utf8");
      }

      const saved = storeUserFileBuffer({
        userId: ctx.userId,
        filename: outName,
        buffer: outBuf,
      });
      return {
        success: true,
        data: {
          sourceFile: stored.record.filename,
          convertedFileId: saved.id,
          convertedFilename: saved.filename,
          sizeBytes: saved.sizeBytes,
          downloadUrl: `/api/files/${saved.id}/download`,
        },
      };
    },
  };

  const fileCompareSearch: AuteToolDefinition = {
    id: "file_compare_search",
    name: "file_compare_search",
    displayName: "Search Inside File or Compare Two Files",
    description:
      "Search for keywords inside a stored document or generate an exact unified diff comparison between two stored files.",
    category: "file_intelligence",
    inputSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
        compareFileId: { type: "string", description: "Optional second fileId to diff against" },
        query: { type: "string", description: "Search keyword/phrase if searching inside file" },
      },
      required: ["fileId"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["compare files", "diff files", "search document"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const f1 = getUserStoredFile(ctx.userId, String(args.fileId || ""));
      if (!f1) return { success: false, error: `File "${args.fileId}" not found or access denied.` };
      const e1 = await extractFileIntelligence({
        buffer: f1.buffer,
        filename: f1.record.filename,
        mimeType: f1.record.mimeType,
        limit: 100_000,
      });

      if (args.compareFileId) {
        const f2 = getUserStoredFile(ctx.userId, String(args.compareFileId));
        if (!f2) return { success: false, error: `Comparison file "${args.compareFileId}" not found or access denied.` };
        const e2 = await extractFileIntelligence({
          buffer: f2.buffer,
          filename: f2.record.filename,
          mimeType: f2.record.mimeType,
          limit: 100_000,
        });
        const patch = diffLib.createTwoFilesPatch(
          f1.record.filename,
          f2.record.filename,
          e1.text,
          e2.text,
          "original",
          "compared"
        );
        return {
          success: true,
          data: {
            mode: "compare",
            fileA: f1.record.filename,
            fileB: f2.record.filename,
            identical: e1.text === e2.text,
            diff: patch.slice(0, 20000),
          },
        };
      }

      const query = String(args.query || "").trim();
      if (!query) {
        return { success: false, error: "Provide either query or compareFileId." };
      }
      const lines = e1.text.split("\n");
      const qLower = query.toLowerCase();
      const matches = lines
        .map((line, i) => ({ lineNumber: i + 1, line }))
        .filter((item) => item.line.toLowerCase().includes(qLower))
        .slice(0, 40);
      return {
        success: true,
        data: {
          mode: "search",
          filename: f1.record.filename,
          query,
          matchCount: matches.length,
          matches,
        },
      };
    },
  };

  return [fileReadExtract, fileGenerateDocument, fileConvertFormat, fileCompareSearch];
}
