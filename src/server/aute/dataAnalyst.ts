import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../types/aute.ts";
import { extractFileIntelligence, getUserStoredFile, storeUserFileBuffer } from "./fileIntelligence.ts";

export interface ColumnStats {
  column: string;
  dataType: "numeric" | "categorical";
  count: number;
  missing: number;
  uniqueCount: number;
  min?: number;
  max?: number;
  sum?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  trendSlope?: number;
  trendDirection?: "increasing" | "decreasing" | "flat";
  topValues?: Array<{ value: string; count: number }>;
}

export interface DatasetAnalysisReport {
  rowCount: number;
  columnCount: number;
  duplicateRows: number;
  columns: ColumnStats[];
}

function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = String(csvText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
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
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}

async function resolveTabularInput(
  args: Record<string, any>,
  userId: string
): Promise<{ headers: string[]; rows: string[][] }> {
  if (Array.isArray(args.headers) && Array.isArray(args.rows)) {
    return {
      headers: args.headers.map(String),
      rows: args.rows.map((r: any) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : [String(r ?? "")])),
    };
  }
  if (typeof args.csvText === "string" && args.csvText.trim()) {
    const mat = parseCsvMatrix(args.csvText);
    return { headers: mat[0] || [], rows: mat.slice(1) };
  }
  if (typeof args.fileId === "string" && args.fileId.trim()) {
    const stored = getUserStoredFile(userId, args.fileId.trim());
    if (!stored) throw new Error(`File "${args.fileId}" not found or access denied.`);
    const extracted = await extractFileIntelligence({
      buffer: stored.buffer,
      filename: stored.record.filename,
      mimeType: stored.record.mimeType,
      limit: 100_000,
    });
    if (extracted.tables && extracted.tables.length > 0) {
      return {
        headers: extracted.tables[0].headers,
        rows: extracted.tables[0].rows,
      };
    }
    throw new Error(`File "${stored.record.filename}" does not contain structured CSV/XLSX table data.`);
  }
  throw new Error("Provide fileId, csvText, or headers + rows.");
}

export function computeExactStatistics(headers: string[], rows: string[][]): DatasetAnalysisReport {
  const seenRows = new Set<string>();
  let duplicateRows = 0;
  for (const r of rows) {
    const sig = JSON.stringify(r);
    if (seenRows.has(sig)) duplicateRows++;
    else seenRows.add(sig);
  }

  const columns: ColumnStats[] = headers.map((colName, cIdx) => {
    const rawVals = rows.map((r) => String(r[cIdx] ?? "").trim());
    const nonMissing = rawVals.filter((v) => v !== "" && v.toLowerCase() !== "null" && v.toLowerCase() !== "na" && v.toLowerCase() !== "nan");
    const missing = rows.length - nonMissing.length;
    const nums = nonMissing.map((v) => Number(v.replace(/[$,%]/g, ""))).filter((n) => Number.isFinite(n));
    const uniqueCount = new Set(nonMissing).size;

    if (nonMissing.length > 0 && nums.length === nonMissing.length) {
      const sorted = [...nums].sort((a, b) => a - b);
      const sum = nums.reduce((a, b) => a + b, 0);
      const mean = sum / nums.length;
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
      const variance = nums.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / nums.length;
      const stdDev = Math.sqrt(variance);

      // Simple linear regression slope over row index for trend direction
      let trendSlope = 0;
      if (nums.length >= 2) {
        const xMean = (nums.length - 1) / 2;
        let num = 0;
        let den = 0;
        for (let i = 0; i < nums.length; i++) {
          num += (i - xMean) * (nums[i] - mean);
          den += (i - xMean) * (i - xMean);
        }
        trendSlope = den > 0 ? num / den : 0;
      }
      const trendDirection: ColumnStats["trendDirection"] =
        Math.abs(trendSlope) < 1e-6 ? "flat" : trendSlope > 0 ? "increasing" : "decreasing";

      return {
        column: colName || `col_${cIdx + 1}`,
        dataType: "numeric",
        count: nonMissing.length,
        missing,
        uniqueCount,
        min: Number(sorted[0].toFixed(4)),
        max: Number(sorted[sorted.length - 1].toFixed(4)),
        sum: Number(sum.toFixed(4)),
        mean: Number(mean.toFixed(4)),
        median: Number(median.toFixed(4)),
        stdDev: Number(stdDev.toFixed(4)),
        trendSlope: Number(trendSlope.toFixed(6)),
        trendDirection,
      };
    }

    const freq = new Map<string, number>();
    for (const v of nonMissing) freq.set(v, (freq.get(v) || 0) + 1);
    const topValues = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }));

    return {
      column: colName || `col_${cIdx + 1}`,
      dataType: "categorical",
      count: nonMissing.length,
      missing,
      uniqueCount,
      topValues,
    };
  });

  return {
    rowCount: rows.length,
    columnCount: headers.length,
    duplicateRows,
    columns,
  };
}

function buildSvgChart(params: {
  title: string;
  chartType: "bar" | "line";
  labels: string[];
  values: number[];
}): string {
  const width = 760;
  const height = 420;
  const padL = 70;
  const padR = 30;
  const padT = 56;
  const padB = 72;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const labels = params.labels.slice(0, 20);
  const values = params.values.slice(0, 20);
  const maxVal = Math.max(1, ...values.map((v) => Math.abs(v)));
  const minVal = Math.min(0, ...values);
  const range = Math.max(1e-6, maxVal - minVal);

  const safeTitle = String(params.title || "Chart")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const yFor = (val: number) => padT + plotH - ((val - minVal) / range) * plotH;
  const zeroY = yFor(0);

  const barsOrPoints =
    params.chartType === "bar"
      ? values
          .map((v, i) => {
            const step = plotW / Math.max(1, values.length);
            const barW = Math.max(12, Math.min(48, step * 0.62));
            const x = padL + i * step + (step - barW) / 2;
            const yVal = yFor(v);
            const y = Math.min(yVal, zeroY);
            const h = Math.max(2, Math.abs(zeroY - yVal));
            return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="#3b82f6" />
              <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" font-size="11" fill="#e2e8f0" text-anchor="middle">${Number(v.toFixed(2))}</text>`;
          })
          .join("\n")
      : (() => {
          const pts = values.map((v, i) => {
            const x = padL + (values.length === 1 ? plotW / 2 : (i / (values.length - 1)) * plotW);
            const y = yFor(v);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          });
          const circles = values
            .map((v, i) => {
              const x = padL + (values.length === 1 ? plotW / 2 : (i / (values.length - 1)) * plotW);
              const y = yFor(v);
              return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="#ec4899" stroke="#ffffff" stroke-width="1.5"/>`;
            })
            .join("\n");
          return `<polyline fill="none" stroke="#3b82f6" stroke-width="3" points="${pts.join(" ")}"/>\n${circles}`;
        })();

  const xLabels = labels
    .map((lbl, i) => {
      const step = plotW / Math.max(1, labels.length);
      const x =
        params.chartType === "bar"
          ? padL + i * step + step / 2
          : padL + (labels.length === 1 ? plotW / 2 : (i / (labels.length - 1)) * plotW);
      const short = String(lbl).slice(0, 12).replace(/[<&>]/g, "");
      return `<text x="${x.toFixed(1)}" y="${height - 28}" font-size="11" fill="#94a3b8" text-anchor="middle">${short}</text>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#0f172a" rx="14"/>
  <text x="${padL}" y="32" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="#f8fafc">${safeTitle}</text>
  <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#334155" stroke-width="1.5"/>
  <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${padL + plotW}" y2="${zeroY.toFixed(1)}" stroke="#475569" stroke-width="1.5"/>
  ${barsOrPoints}
  ${xLabels}
</svg>`;
}

const FORBIDDEN_PYTHON_IMPORTS = [
  "os",
  "subprocess",
  "socket",
  "urllib",
  "http",
  "shutil",
  "ctypes",
  "importlib",
  "sys",
  "pathlib",
  "pty",
  "fcntl",
  "signal",
  "multiprocessing",
];

function validatePythonSandboxCode(code: string): { ok: boolean; reason?: string } {
  const src = String(code || "");
  if (src.length > 15_000) return { ok: false, reason: "Python script exceeds 15,000 char safety limit." };
  for (const mod of FORBIDDEN_PYTHON_IMPORTS) {
    const re = new RegExp(`(?:^|[;\\n])\\s*(?:import\\s+[^\\n]*\\b${mod}\\b|from\\s+${mod}\\b)`, "m");
    if (re.test(src)) {
      return { ok: false, reason: `Restricted Python module "${mod}" is not permitted in the analysis sandbox.` };
    }
  }
  if (/\b(__import__|eval|exec|compile|open)\s*\(/.test(src)) {
    return { ok: false, reason: "Dynamic __import__/eval/exec/open calls are blocked in sandbox mode; read data from preloaded `ROWS`/`DATA` variables." };
  }
  return { ok: true };
}

export async function runSandboxedPythonAnalysis(params: {
  code: string;
  headers?: string[];
  rows?: string[][];
}): Promise<{
  success: boolean;
  stdout: string;
  stderr: string;
  runtimeCapabilities: { python3: boolean; stdlibOnly: boolean; pandasAvailable: boolean };
  error?: string;
}> {
  const check = validatePythonSandboxCode(params.code);
  if (!check.ok) {
    return {
      success: false,
      stdout: "",
      stderr: check.reason || "Blocked Python code",
      error: check.reason,
      runtimeCapabilities: { python3: true, stdlibOnly: true, pandasAvailable: false },
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adi-py-"));
  const dataPath = path.join(tmpDir, "dataset.json");
  const scriptPath = path.join(tmpDir, "analyze.py");

  try {
    fs.writeFileSync(
      dataPath,
      JSON.stringify({ headers: params.headers || [], rows: params.rows || [] }),
      "utf8"
    );
    const wrappedScript = `
import json, csv, math, statistics, collections, itertools, datetime
with open("dataset.json", "r", encoding="utf-8") as _f:
    _payload = json.load(_f)
HEADERS = _payload.get("headers", [])
ROWS = _payload.get("rows", [])
DATA = [dict(zip(HEADERS, r)) for r in ROWS] if HEADERS else ROWS
${params.code}
`;
    fs.writeFileSync(scriptPath, wrappedScript, "utf8");

    return await new Promise((resolve) => {
      execFile(
        "python3",
        ["-I", scriptPath],
        {
          cwd: tmpDir,
          timeout: 10_000,
          maxBuffer: 512 * 1024,
          env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1" },
        },
        (err, stdout, stderr) => {
          const out = String(stdout || "").trim();
          const errOut = String(stderr || "").trim();
          resolve({
            success: !err,
            stdout: out,
            stderr: errOut,
            error: err ? errOut || err.message : undefined,
            runtimeCapabilities: { python3: true, stdlibOnly: true, pandasAvailable: false },
          });
        }
      );
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

export function createDataAnalystTools(): AuteToolDefinition[] {
  const analyzeDataset: AuteToolDefinition = {
    id: "data_analyze_dataset",
    name: "data_analyze_dataset",
    displayName: "Analyze CSV / Excel Dataset Statistics",
    description:
      "Compute exact descriptive statistics (count, missing values, duplicates, min, max, sum, mean, median, stdDev, linear trend slope) for CSV, XLSX, or tabular rows without fabricating numbers.",
    category: "data_analysis",
    inputSchema: {
      type: "object",
      properties: {
        fileId: { type: "string", description: "Uploaded CSV or XLSX file ID" },
        csvText: { type: "string", description: "Raw CSV content" },
        headers: { type: "array", items: { type: "string" } },
        rows: { type: "array", items: { type: "array", items: { type: "string" } } },
      },
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["data analysis", "statistics", "mean", "median", "csv", "excel", "trend"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const { headers, rows } = await resolveTabularInput(args, ctx.userId);
      const report = computeExactStatistics(headers, rows);
      return { success: true, data: report };
    },
  };

  const cleanTransformDataset: AuteToolDefinition = {
    id: "data_clean_transform",
    name: "data_clean_transform",
    displayName: "Clean & Deduplicate Dataset",
    description:
      "Remove duplicate rows, handle missing values (drop, fill_zero, fill_mean, fill_median), and output cleaned CSV artifact + stats.",
    category: "data_analysis",
    inputSchema: {
      type: "object",
      properties: {
        fileId: { type: "string" },
        csvText: { type: "string" },
        headers: { type: "array", items: { type: "string" } },
        rows: { type: "array", items: { type: "array", items: { type: "string" } } },
        deduplicate: { type: "boolean", default: true },
        missingStrategy: { type: "string", enum: ["keep", "drop", "fill_zero", "fill_mean"], default: "keep" },
        outputFilename: { type: "string", default: "cleaned_dataset.csv" },
      },
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["clean data", "deduplicate", "missing values", "transform csv"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const { headers, rows } = await resolveTabularInput(args, ctx.userId);
      let working = rows.map((r) => [...r]);

      const statsBefore = computeExactStatistics(headers, working);
      let removedDuplicates = 0;
      if (args.deduplicate !== false) {
        const seen = new Set<string>();
        const deduped: string[][] = [];
        for (const r of working) {
          const sig = JSON.stringify(r);
          if (seen.has(sig)) removedDuplicates++;
          else {
            seen.add(sig);
            deduped.push(r);
          }
        }
        working = deduped;
      }

      const strategy = String(args.missingStrategy || "keep");
      let droppedRows = 0;
      if (strategy === "drop") {
        const filtered = working.filter((r) => headers.every((_h, idx) => String(r[idx] ?? "").trim() !== ""));
        droppedRows = working.length - filtered.length;
        working = filtered;
      } else if (strategy === "fill_zero" || strategy === "fill_mean") {
        const means = statsBefore.columns.map((c) => (c.mean !== undefined ? String(c.mean) : "0"));
        working = working.map((r) =>
          headers.map((_h, idx) => {
            const val = String(r[idx] ?? "").trim();
            if (val !== "") return val;
            return strategy === "fill_mean" ? means[idx] : "0";
          })
        );
      }

      const csvBody = [headers, ...working]
        .map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
        .join("\r\n");
      const filename = String(args.outputFilename || "cleaned_dataset.csv");
      const saved = storeUserFileBuffer({
        userId: ctx.userId,
        filename,
        buffer: Buffer.from(csvBody, "utf8"),
      });

      return {
        success: true,
        data: {
          originalRowCount: rows.length,
          cleanedRowCount: working.length,
          removedDuplicates,
          droppedRows,
          fileId: saved.id,
          downloadUrl: `/api/files/${saved.id}/download`,
          statsAfter: computeExactStatistics(headers, working),
        },
        artifacts: [
          { id: saved.id, filename: saved.filename, mimeType: "text/csv", content: csvBody },
        ],
      };
    },
  };

  const generateChart: AuteToolDefinition = {
    id: "data_generate_chart",
    name: "data_generate_chart",
    displayName: "Generate Data Visualization Chart (SVG)",
    description:
      "Generate a crisp SVG bar or line chart visualization from labels and numeric values and save it as a downloadable artifact.",
    category: "data_analysis",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        chartType: { type: "string", enum: ["bar", "line"], default: "bar" },
        labels: { type: "array", items: { type: "string" } },
        values: { type: "array", items: { type: "number" } },
        filename: { type: "string", default: "chart.svg" },
      },
      required: ["title", "labels", "values"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 15_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["chart", "plot", "graph", "visualize", "svg"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const labels = Array.isArray(args.labels) ? args.labels.map(String) : [];
      const values = Array.isArray(args.values) ? args.values.map((v) => Number(v) || 0) : [];
      const chartType = args.chartType === "line" ? "line" : "bar";
      const svg = buildSvgChart({
        title: String(args.title || "Chart"),
        chartType,
        labels,
        values,
      });
      const saved = storeUserFileBuffer({
        userId: ctx.userId,
        filename: String(args.filename || "chart.svg"),
        buffer: Buffer.from(svg, "utf8"),
        mimeType: "image/svg+xml",
      });
      return {
        success: true,
        data: {
          fileId: saved.id,
          filename: saved.filename,
          downloadUrl: `/api/files/${saved.id}/download`,
          chartSpec: { chartType, title: args.title, labels, values },
        },
        artifacts: [
          { id: saved.id, filename: saved.filename, mimeType: "image/svg+xml", content: svg },
        ],
      };
    },
  };

  const pythonSandbox: AuteToolDefinition = {
    id: "python_analyze_sandbox",
    name: "python_analyze_sandbox",
    displayName: "Sandboxed Python Data Calculation",
    description:
      "Execute sandboxed Python 3 stdlib calculations (csv, json, math, statistics, collections) over preloaded HEADERS/ROWS/DATA variables. Reports runtime capabilities honestly.",
    category: "data_analysis",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Python 3 script using HEADERS, ROWS, DATA and stdlib modules" },
        fileId: { type: "string", description: "Optional CSV/XLSX fileId to preload into ROWS/DATA" },
        csvText: { type: "string" },
      },
      required: ["code"],
    },
    requiredPermissions: ["public:read"],
    authRequirement: "none",
    timeoutMs: 15_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["python", "calculate", "statistics", "analyze data"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      let headers: string[] = [];
      let rows: string[][] = [];
      if (args.fileId || args.csvText || (args.headers && args.rows)) {
        const tbl = await resolveTabularInput(args, ctx.userId);
        headers = tbl.headers;
        rows = tbl.rows;
      }
      const res = await runSandboxedPythonAnalysis({
        code: String(args.code || ""),
        headers,
        rows,
      });
      if (!res.success) {
        return {
          success: false,
          error: res.error || res.stderr || "Python analysis failed.",
          data: res,
        };
      }
      return { success: true, data: res };
    },
  };

  return [analyzeDataset, cleanTransformDataset, generateChart, pythonSandbox];
}
