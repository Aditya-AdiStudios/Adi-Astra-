import fs from 'fs';
import path from 'path';
import type { AuteToolDefinition } from '../../../types/aute.ts';
import {
  analyzeTabularData,
  cleanTabularDataset,
  loadTabularDataset,
  runSandboxedPythonAnalysis,
} from '../../data/dataAnalystEngine.ts';
import { getUserFileRecord } from '../../files/fileIntelligenceEngine.ts';

async function loadFromArgs(userId: string, args: Record<string, any>) {
  if (args.fileId) {
    const rec = getUserFileRecord(userId, String(args.fileId));
    if (!rec) throw new Error('File not found in user vault.');
    const absPath = path.resolve(
      process.cwd(),
      '.adi_user_files',
      userId.replace(/[^a-zA-Z0-9._-]/g, '_'),
      rec.relativePath
    );
    if (rec.format === 'xlsx') return loadTabularDataset({ xlsxBuffer: fs.readFileSync(absPath) });
    if (rec.format === 'json') {
      const p = JSON.parse(fs.readFileSync(absPath, 'utf8'));
      return loadTabularDataset({ jsonRows: Array.isArray(p) ? p : p.rows || [p] });
    }
    return loadTabularDataset({ csvText: fs.readFileSync(absPath, 'utf8') });
  }
  return loadTabularDataset({ csvText: args.csvText, jsonRows: args.rows });
}

export function createDataAnalystTools(): AuteToolDefinition[] {
  return [
    {
      id: 'data_analyze_dataset',
      name: 'data_analyze_dataset',
      displayName: 'Analyze Dataset (CSV/XLSX/JSON)',
      description:
        'Compute exact statistics, missing values, duplicates, correlations, trend regression, SVG charts, and a natural-language Markdown report from a dataset.',
      category: 'reasoning',
      inputSchema: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: 'Optional user vault file ID' },
          csvText: { type: 'string', description: 'Raw CSV content' },
          rows: {
            type: 'array',
            description: 'Array of JSON row objects (e.g. [{"name":"A","value":10}])',
            items: {
              type: 'object',
              description: 'Single row record with key-value fields',
              properties: {
                label: { type: 'string', description: 'Optional row label' },
                value: { type: 'number', description: 'Optional numeric value' },
              },
            },
          },
        },
      },
      requiredPermissions: ['workspace:read'],
      authRequirement: 'firebase_user',
      timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true,
      sourceType: 'builtin',
      keywords: ['csv', 'excel', 'data analysis', 'statistics', 'chart', 'correlation'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required for data analysis.' };
        const ds = await loadFromArgs(ctx.userId, args);
        const result = analyzeTabularData(ds.headers, ds.rows);
        return { success: true, data: result };
      },
    },
    {
      id: 'data_clean_dataset',
      name: 'data_clean_dataset',
      displayName: 'Clean Dataset',
      description: 'Trim whitespace, drop duplicate rows, and handle missing values in CSV/XLSX/JSON datasets.',
      category: 'reasoning',
      inputSchema: {
        type: 'object',
        properties: {
          fileId: { type: 'string' },
          csvText: { type: 'string' },
          rows: {
            type: 'array',
            description: 'Array of JSON row objects',
            items: {
              type: 'object',
              description: 'Single row record with key-value fields',
              properties: {
                label: { type: 'string', description: 'Optional row label' },
                value: { type: 'number', description: 'Optional numeric value' },
              },
            },
          },
          dropDuplicates: { type: 'boolean' },
          fillMissingNumeric: { type: 'string', enum: ['zero', 'mean', 'drop'] },
        },
      },
      requiredPermissions: ['workspace:read'],
      authRequirement: 'firebase_user',
      timeoutMs: 25_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin',
      keywords: ['clean data', 'deduplicate', 'missing values'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const ds = await loadFromArgs(ctx.userId, args);
        const cleaned = cleanTabularDataset(ds.headers, ds.rows, {
          dropDuplicates: args.dropDuplicates,
          fillMissingNumeric: args.fillMissingNumeric,
        });
        return { success: true, data: cleaned };
      },
    },
    {
      id: 'data_run_python',
      name: 'data_run_python',
      displayName: 'Run Sandboxed Python Analysis',
      description: 'Execute isolated python3 data calculations in a locked sandbox directory (Python standard library csv/json/math/statistics is always available; pandas/numpy/matplotlib depend on host installation).',
      category: 'reasoning',
      inputSchema: {
        type: 'object',
        properties: {
          script: { type: 'string', description: 'Python 3 script reading ADI_DATASET_PATH if provided' },
          csvText: { type: 'string', description: 'Optional CSV data passed via ADI_DATASET_PATH' },
        },
        required: ['script'],
      },
      requiredPermissions: ['workspace:execute'],
      authRequirement: 'firebase_user',
      timeoutMs: 20_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin',
      keywords: ['python', 'pandas', 'numpy', 'statistics'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const res = await runSandboxedPythonAnalysis(String(args.script || ''), args.csvText);
        if (!res.success) return { success: false, error: res.error || 'Python analysis failed', data: res };
        return { success: true, data: res };
      },
    },
  ];
}
