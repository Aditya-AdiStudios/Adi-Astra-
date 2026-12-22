import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { parseCsvRecords } from '../files/fileIntelligenceEngine.js';

const execFileAsync = promisify(execFile);
let excelJsLoader: Promise<any> | null = null;
function loadExcelJS() {
  if (!excelJsLoader) {
    excelJsLoader = import('exceljs').then((m: any) => m.default || m);
  }
  return excelJsLoader;
}

export interface ColumnProfile {
  name: string;
  inferredType: 'numeric' | 'categorical' | 'boolean' | 'empty';
  nonNullCount: number;
  missingCount: number;
  uniqueCount: number;
  min?: number;
  max?: number;
  sum?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  q1?: number;
  q3?: number;
  topValues?: Array<{ value: string; count: number }>;
}

export interface DataAnalysisResult {
  rowCount: number;
  columnCount: number;
  duplicateRowCount: number;
  totalMissingCells: number;
  columns: ColumnProfile[];
  correlations: Array<{ colA: string; colB: string; pearsonR: number }>;
  trend?: { xCol: string; yCol: string; slope: number; intercept: number; rSquared: number; direction: 'increasing' | 'decreasing' | 'flat' };
  previewRows: Record<string, any>[];
  charts: Array<{ title: string; type: 'bar' | 'line' | 'pie'; svg: string; chartJsConfig: any }>;
  markdownReport: string;
}

export interface PythonCapabilities {
  pythonAvailable: boolean;
  pythonVersion?: string;
  libraries: { pandas: boolean; numpy: boolean; matplotlib: boolean };
}

let cachedPythonCaps: { checkedAt: number; caps: PythonCapabilities } | null = null;

export async function getPythonCapabilities(): Promise<PythonCapabilities> {
  if (cachedPythonCaps && Date.now() - cachedPythonCaps.checkedAt < 60_000) {
    return cachedPythonCaps.caps;
  }
  try {
    const { stdout } = await execFileAsync(
      'python3',
      [
        '-c',
        'import sys,json,importlib.util; print(json.dumps({"v":sys.version.split()[0],"pandas":importlib.util.find_spec("pandas") is not None,"numpy":importlib.util.find_spec("numpy") is not None,"matplotlib":importlib.util.find_spec("matplotlib") is not None}))',
      ],
      { timeout: 5000 }
    );
    const parsed = JSON.parse(stdout.trim());
    const caps: PythonCapabilities = {
      pythonAvailable: true,
      pythonVersion: parsed.v,
      libraries: {
        pandas: Boolean(parsed.pandas),
        numpy: Boolean(parsed.numpy),
        matplotlib: Boolean(parsed.matplotlib),
      },
    };
    cachedPythonCaps = { checkedAt: Date.now(), caps };
    return caps;
  } catch {
    const caps: PythonCapabilities = {
      pythonAvailable: false,
      libraries: { pandas: false, numpy: false, matplotlib: false },
    };
    cachedPythonCaps = { checkedAt: Date.now(), caps };
    return caps;
  }
}

export async function loadTabularDataset(input: {
  csvText?: string;
  jsonRows?: Record<string, any>[];
  xlsxBuffer?: Buffer;
  sheetName?: string;
}): Promise<{ headers: string[]; rows: Record<string, any>[] }> {
  if (Array.isArray(input.jsonRows)) {
    const headers = Array.from(
      new Set(input.jsonRows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [])))
    );
    return { headers, rows: input.jsonRows };
  }

  if (input.xlsxBuffer) {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(input.xlsxBuffer as any);
    const ws = input.sheetName ? wb.getWorksheet(input.sheetName) || wb.worksheets[0] : wb.worksheets[0];
    if (!ws) return { headers: [], rows: [] };
    const matrix: string[][] = [];
    ws.eachRow((row) => {
      matrix.push((row.values as any[]).slice(1).map((v) => (v == null ? '' : String(v))));
    });
    if (matrix.length === 0) return { headers: [], rows: [] };
    const headers = matrix[0];
    const rows = matrix.slice(1).map((r) => {
      const obj: Record<string, any> = {};
      headers.forEach((h, i) => {
        obj[h || `col_${i + 1}`] = r[i] ?? '';
      });
      return obj;
    });
    return { headers, rows };
  }

  if (typeof input.csvText === 'string') {
    const { headers, rows: rawRows } = parseCsvRecords(input.csvText);
    const rows = rawRows.map((r) => {
      const obj: Record<string, any> = {};
      headers.forEach((h, i) => {
        obj[h || `col_${i + 1}`] = r[i] ?? '';
      });
      return obj;
    });
    return { headers, rows };
  }

  throw new Error('Provide csvText, jsonRows, or xlsxBuffer to analyze.');
}

function toNumeric(val: any): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[$,%\s]/g, '').replace(/,/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function escSvg(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function generateBarSvg(title: string, labels: string[], values: number[]): string {
  const w = 640;
  const h = 320;
  const padL = 60;
  const padR = 24;
  const padT = 44;
  const padB = 56;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const maxV = Math.max(1e-9, ...values.map((v) => Math.max(0, v)));
  const n = Math.max(1, labels.length);
  const barW = Math.max(12, Math.min(48, (chartW / n) * 0.65));
  const gap = chartW / n;

  const bars = labels
    .slice(0, 15)
    .map((lbl, idx) => {
      const val = Math.max(0, values[idx] ?? 0);
      const bh = (val / maxV) * chartH;
      const x = padL + idx * gap + (gap - barW) / 2;
      const y = padT + chartH - bh;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="#3b82f6"/>
<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" fill="#e2e8f0" font-size="10" text-anchor="middle">${round4(val)}</text>
<text x="${(x + barW / 2).toFixed(1)}" y="${h - padB + 16}" fill="#94a3b8" font-size="10" text-anchor="middle">${escSvg(String(lbl).slice(0, 10))}</text>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="background:#0f172a;border-radius:12px;font-family:sans-serif">
<text x="${w / 2}" y="24" fill="#f8fafc" font-size="14" font-weight="bold" text-anchor="middle">${escSvg(title)}</text>
<line x1="${padL}" y1="${padT + chartH}" x2="${w - padR}" y2="${padT + chartH}" stroke="#334155" stroke-width="1"/>
<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + chartH}" stroke="#334155" stroke-width="1"/>
${bars}
</svg>`;
}

export function generateLineSvg(title: string, labels: string[], values: number[]): string {
  const w = 640;
  const h = 320;
  const padL = 60;
  const padR = 24;
  const padT = 44;
  const padB = 50;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = Math.max(1e-9, maxV - minV);
  const pts = values.map((v, i) => {
    const x = padL + (values.length <= 1 ? chartW / 2 : (i / (values.length - 1)) * chartW);
    const y = padT + chartH - ((v - minV) / span) * chartH;
    return { x, y, v, label: labels[i] ?? String(i + 1) };
  });
  const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dots = pts
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#ec4899"/><text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" fill="#cbd5e1" font-size="9" text-anchor="middle">${round4(p.v)}</text>`
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="background:#0f172a;border-radius:12px;font-family:sans-serif">
<text x="${w / 2}" y="24" fill="#f8fafc" font-size="14" font-weight="bold" text-anchor="middle">${escSvg(title)}</text>
<line x1="${padL}" y1="${padT + chartH}" x2="${w - padR}" y2="${padT + chartH}" stroke="#334155" stroke-width="1"/>
<polyline fill="none" stroke="#60a5fa" stroke-width="2.5" points="${poly}"/>
${dots}
</svg>`;
}

export function analyzeTabularData(headers: string[], rows: Record<string, any>[]): DataAnalysisResult {
  const seen = new Set<string>();
  let duplicateRowCount = 0;
  let totalMissingCells = 0;

  for (const r of rows) {
    const sig = JSON.stringify(headers.map((h) => r[h] ?? ''));
    if (seen.has(sig)) duplicateRowCount++;
    else seen.add(sig);
  }

  const numericVectors: Record<string, number[]> = {};
  const columns: ColumnProfile[] = headers.map((col) => {
    const rawVals = rows.map((r) => r[col]);
    const nonEmpty = rawVals.filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
    const missingCount = rawVals.length - nonEmpty.length;
    totalMissingCells += missingCount;

    const nums = nonEmpty.map(toNumeric).filter((n): n is number => n !== null);
    const uniqueSet = new Set(nonEmpty.map((v) => String(v).trim()));

    if (nonEmpty.length === 0) {
      return { name: col, inferredType: 'empty', nonNullCount: 0, missingCount, uniqueCount: 0 };
    }

    if (nums.length >= Math.max(1, Math.floor(nonEmpty.length * 0.7))) {
      const sorted = [...nums].sort((a, b) => a - b);
      const sum = nums.reduce((a, b) => a + b, 0);
      const mean = sum / nums.length;
      const variance = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / nums.length;
      numericVectors[col] = rows.map((r) => toNumeric(r[col]) ?? mean);
      return {
        name: col,
        inferredType: 'numeric',
        nonNullCount: nonEmpty.length,
        missingCount,
        uniqueCount: uniqueSet.size,
        min: round4(sorted[0]),
        max: round4(sorted[sorted.length - 1]),
        sum: round4(sum),
        mean: round4(mean),
        median: round4(quantile(sorted, 0.5)),
        stdDev: round4(Math.sqrt(variance)),
        q1: round4(quantile(sorted, 0.25)),
        q3: round4(quantile(sorted, 0.75)),
      };
    }

    const freq = new Map<string, number>();
    for (const v of nonEmpty) {
      const s = String(v).trim();
      freq.set(s, (freq.get(s) || 0) + 1);
    }
    const topValues = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([value, count]) => ({ value, count }));

    return {
      name: col,
      inferredType: 'categorical',
      nonNullCount: nonEmpty.length,
      missingCount,
      uniqueCount: uniqueSet.size,
      topValues,
    };
  });

  // Pearson correlations across numeric columns
  const numCols = columns.filter((c) => c.inferredType === 'numeric').map((c) => c.name);
  const correlations: DataAnalysisResult['correlations'] = [];
  for (let i = 0; i < numCols.length; i++) {
    for (let j = i + 1; j < numCols.length; j++) {
      const a = numericVectors[numCols[i]];
      const b = numericVectors[numCols[j]];
      if (!a || !b || a.length < 2) continue;
      const ma = a.reduce((s, v) => s + v, 0) / a.length;
      const mb = b.reduce((s, v) => s + v, 0) / b.length;
      let num = 0;
      let da = 0;
      let db = 0;
      for (let k = 0; k < a.length; k++) {
        const xa = a[k] - ma;
        const xb = b[k] - mb;
        num += xa * xb;
        da += xa * xa;
        db += xb * xb;
      }
      const denom = Math.sqrt(da * db);
      if (denom > 0) correlations.push({ colA: numCols[i], colB: numCols[j], pearsonR: round4(num / denom) });
    }
  }

  // Linear trend over row index on primary numeric column
  let trend: DataAnalysisResult['trend'];
  if (numCols.length > 0 && rows.length >= 2) {
    const targetCol = numCols[0];
    const ys = numericVectors[targetCol];
    const n = ys.length;
    const xs = ys.map((_, idx) => idx);
    const mx = (n - 1) / 2;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < n; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) ** 2;
      syy += (ys[i] - my) ** 2;
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    const intercept = my - slope * mx;
    const rSquared = syy > 0 && sxx > 0 ? (sxy * sxy) / (sxx * syy) : 0;
    trend = {
      xCol: 'row_index',
      yCol: targetCol,
      slope: round4(slope),
      intercept: round4(intercept),
      rSquared: round4(rSquared),
      direction: Math.abs(slope) < 1e-6 ? 'flat' : slope > 0 ? 'increasing' : 'decreasing',
    };
  }

  // Charts built strictly from real computed values
  const charts: DataAnalysisResult['charts'] = [];
  const labelCol = columns.find((c) => c.inferredType === 'categorical')?.name;
  if (numCols.length > 0 && rows.length > 0) {
    const primaryNum = numCols[0];
    const slice = rows.slice(0, 12);
    const labels = slice.map((r, i) => (labelCol ? String(r[labelCol] || `Row ${i + 1}`) : `Row ${i + 1}`));
    const vals = slice.map((r) => toNumeric(r[primaryNum]) ?? 0);
    charts.push({
      title: `${primaryNum} Distribution`,
      type: 'bar',
      svg: generateBarSvg(`${primaryNum}`, labels, vals),
      chartJsConfig: {
        type: 'bar',
        data: { labels, datasets: [{ label: primaryNum, data: vals }] },
      },
    });
    if (rows.length >= 2) {
      charts.push({
        title: `${primaryNum} Trend`,
        type: 'line',
        svg: generateLineSvg(`${primaryNum} Trend`, labels, vals),
        chartJsConfig: {
          type: 'line',
          data: { labels, datasets: [{ label: primaryNum, data: vals }] },
        },
      });
    }
  } else if (labelCol) {
    const top = columns.find((c) => c.name === labelCol)?.topValues || [];
    const labels = top.map((t) => t.value);
    const vals = top.map((t) => t.count);
    charts.push({
      title: `${labelCol} Frequency`,
      type: 'bar',
      svg: generateBarSvg(`${labelCol} Frequency`, labels, vals),
      chartJsConfig: { type: 'bar', data: { labels, datasets: [{ label: 'Count', data: vals }] } },
    });
  }

  const lines: string[] = [
    `# Data Analysis Report`,
    `- **Rows:** ${rows.length} | **Columns:** ${headers.length} | **Missing Cells:** ${totalMissingCells} | **Duplicate Rows:** ${duplicateRowCount}`,
    '',
    `## Column Statistics`,
  ];
  for (const c of columns) {
    if (c.inferredType === 'numeric') {
      lines.push(
        `- **${c.name}** (numeric): count=${c.nonNullCount}, missing=${c.missingCount}, min=${c.min}, max=${c.max}, sum=${c.sum}, mean=${c.mean}, median=${c.median}, stdDev=${c.stdDev}`
      );
    } else {
      lines.push(
        `- **${c.name}** (${c.inferredType}): count=${c.nonNullCount}, missing=${c.missingCount}, unique=${c.uniqueCount}`
      );
    }
  }
  if (trend) {
    lines.push('', `## Trend Analysis`, `- Primary metric **${trend.yCol}** is **${trend.direction}** (slope=${trend.slope}, R²=${trend.rSquared}).`);
  }

  return {
    rowCount: rows.length,
    columnCount: headers.length,
    duplicateRowCount,
    totalMissingCells,
    columns,
    correlations,
    trend,
    previewRows: rows.slice(0, 20),
    charts,
    markdownReport: lines.join('\n'),
  };
}

export function cleanTabularDataset(
  headers: string[],
  rows: Record<string, any>[],
  options: { dropDuplicates?: boolean; fillMissingNumeric?: 'zero' | 'mean' | 'drop'; trimStrings?: boolean } = {}
) {
  let working = rows.map((r) => ({ ...r }));
  let trimmedCount = 0;

  if (options.trimStrings !== false) {
    for (const r of working) {
      for (const h of headers) {
        if (typeof r[h] === 'string') {
          const t = r[h].trim();
          if (t !== r[h]) trimmedCount++;
          r[h] = t;
        }
      }
    }
  }

  let removedDuplicates = 0;
  if (options.dropDuplicates !== false) {
    const seen = new Set<string>();
    const deduped: Record<string, any>[] = [];
    for (const r of working) {
      const sig = JSON.stringify(headers.map((h) => r[h] ?? ''));
      if (seen.has(sig)) {
        removedDuplicates++;
      } else {
        seen.add(sig);
        deduped.push(r);
      }
    }
    working = deduped;
  }

  let filledMissing = 0;
  let droppedMissingRows = 0;
  const fillMode = options.fillMissingNumeric || 'zero';
  if (fillMode === 'drop') {
    const before = working.length;
    working = working.filter((r) => headers.every((h) => r[h] !== null && r[h] !== undefined && String(r[h]).trim() !== ''));
    droppedMissingRows = before - working.length;
  } else {
    const profile = analyzeTabularData(headers, working);
    const meanMap = new Map<string, number>();
    for (const col of profile.columns) {
      if (col.inferredType === 'numeric' && col.mean !== undefined) {
        meanMap.set(col.name, col.mean);
      }
    }
    for (const r of working) {
      for (const [col, meanVal] of meanMap.entries()) {
        if (r[col] === null || r[col] === undefined || String(r[col]).trim() === '') {
          r[col] = fillMode === 'mean' ? meanVal : 0;
          filledMissing++;
        }
      }
    }
  }

  const csvOut = [
    headers.join(','),
    ...working.map((r) => headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(',')),
  ].join('\n');

  return {
    headers,
    rows: working,
    cleanedRowCount: working.length,
    summary: { trimmedCount, removedDuplicates, filledMissing, droppedMissingRows },
    cleanedCsv: csvOut,
  };
}

export async function runSandboxedPythonAnalysis(script: string, csvText?: string) {
  const caps = await getPythonCapabilities();
  if (!caps.pythonAvailable) {
    return {
      success: false,
      error: 'python3 runtime is not available on this host.',
      capabilities: caps,
    };
  }
  if (!script || typeof script !== 'string' || script.length > 50_000) {
    return {
      success: false,
      error: 'Invalid or oversized Python script.',
      capabilities: caps,
    };
  }

  // Fast pre-check for forbidden imports/escapes before spawning python3
  const forbiddenImportMatch = script.match(
    /\b(?:import|from)\s+(os|sys|subprocess|socket|http|urllib|requests|shutil|pathlib|ctypes|importlib|pty|signal|multiprocessing|threading|pickle|marshal|glob|tempfile|builtins)\b/
  );
  if (forbiddenImportMatch) {
    return {
      success: false,
      error: `Blocked disallowed module in Python sandbox: "${forbiddenImportMatch[1]}" is prohibited.`,
      capabilities: caps,
    };
  }
  if (/\b(__import__|eval|exec|compile|breakpoint)\s*\(/.test(script) || /\.__[a-zA-Z0-9_]+__/.test(script)) {
    return {
      success: false,
      error: 'Blocked unsafe dynamic evaluation or dunder attribute access in Python sandbox.',
      capabilities: caps,
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adi-py-'));
  try {
    const dataPath = path.join(tmpDir, 'dataset.csv');
    if (csvText) fs.writeFileSync(dataPath, csvText, 'utf8');
    const userScriptPath = path.join(tmpDir, 'user_script.py');
    fs.writeFileSync(userScriptPath, script, 'utf8');

    // AST-verified runner inside isolated tmpDir with safe open() scoped only to tmpDir
    const runnerPath = path.join(tmpDir, 'sandbox_runner.py');
    const runnerCode = `
import ast, builtins, json, os, sys

ALLOWED_MODULES = {
  'math', 'statistics', 'json', 'csv', 'collections', 'itertools',
  'functools', 'operator', 'decimal', 'fractions', 'datetime', 'time',
  're', 'random', 'io', 'typing', 'dataclasses', 'string',
  'pandas', 'numpy', 'matplotlib', 'matplotlib.pyplot', 'scipy', 'seaborn'
}
FORBIDDEN_CALLS = {'__import__', 'eval', 'exec', 'compile', 'breakpoint', 'input', 'getattr', 'setattr', 'delattr', 'globals', 'locals', 'vars', 'dir'}
SANDBOX_DIR = os.path.realpath(${JSON.stringify(tmpDir)})
DATA_FILE = ${JSON.stringify(csvText ? dataPath : '')}
USER_SCRIPT_PATH = os.path.realpath(${JSON.stringify(userScriptPath)})

with open(USER_SCRIPT_PATH, 'r', encoding='utf-8') as f:
  code_src = f.read()

tree = ast.parse(code_src, filename='analyze.py')
for node in ast.walk(tree):
  if isinstance(node, ast.Import):
    for alias in node.names:
      root_mod = alias.name.split('.')[0]
      if alias.name not in ALLOWED_MODULES and root_mod not in ALLOWED_MODULES:
        raise PermissionError(f'Disallowed import: {alias.name}')
  elif isinstance(node, ast.ImportFrom):
    mod = node.module or ''
    root_mod = mod.split('.')[0]
    if mod not in ALLOWED_MODULES and root_mod not in ALLOWED_MODULES:
      raise PermissionError(f'Disallowed from-import: {mod}')
  elif isinstance(node, ast.Attribute):
    if node.attr.startswith('__'):
      raise PermissionError(f'Disallowed dunder attribute: {node.attr}')
  elif isinstance(node, ast.Name):
    if node.id in FORBIDDEN_CALLS or node.id.startswith('__'):
      raise PermissionError(f'Disallowed identifier: {node.id}')

_orig_open = builtins.open
def safe_open(file, mode='r', *args, **kwargs):
  target = os.path.realpath(os.path.abspath(os.path.join(SANDBOX_DIR, str(file))))
  if target != SANDBOX_DIR and not target.startswith(SANDBOX_DIR + os.sep):
    raise PermissionError('File access outside sandbox directory is blocked.')
  return _orig_open(target, mode, *args, **kwargs)

_orig_import = builtins.__import__
def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
  root = name.split('.')[0]
  if name not in ALLOWED_MODULES and root not in ALLOWED_MODULES:
    raise PermissionError(f'Disallowed runtime import: {name}')
  return _orig_import(name, globals, locals, fromlist, level)

safe_builtins = {
  k: getattr(builtins, k)
  for k in dir(builtins)
  if not k.startswith('_') and k not in FORBIDDEN_CALLS and k not in {'open', 'exit', 'quit'}
}
safe_builtins['open'] = safe_open
safe_builtins['__import__'] = safe_import

env_globals = {
  '__builtins__': safe_builtins,
  '__name__': '__main__',
  'ADI_DATASET_PATH': DATA_FILE,
}
exec(compile(tree, 'analyze.py', 'exec'), env_globals, env_globals)
`.trimStart();
    fs.writeFileSync(runnerPath, runnerCode, 'utf8');

    const safeEnv = {
      PATH: process.env.PATH || '/usr/bin:/bin:/usr/local/bin',
      HOME: tmpDir,
      TMPDIR: tmpDir,
      ADI_DATASET_PATH: csvText ? dataPath : '',
      PYTHONNOUSERSITE: '1',
    };

    const { stdout, stderr } = await execFileAsync('python3', ['-I', runnerPath], {
      cwd: tmpDir,
      env: safeEnv,
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
    });
    return {
      success: true,
      stdout: stdout.slice(0, 20_000),
      stderr: stderr.slice(0, 5_000),
      capabilities: caps,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.stderr || err?.message || 'Python execution failed',
      stdout: err?.stdout || '',
      capabilities: caps,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
