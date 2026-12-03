import fs from 'fs';
import { Router } from 'express';
import { getUserFileRecord, resolveUserFilePath } from '../files/fileIntelligenceEngine.ts';
import { requireAuthenticatedCaller } from '../security/firebaseAuth.ts';
import {
  analyzeTabularData,
  cleanTabularDataset,
  generateBarSvg,
  generateLineSvg,
  getPythonCapabilities,
  loadTabularDataset,
  runSandboxedPythonAnalysis,
} from './dataAnalystEngine.ts';

export interface DataRoutesOptions {
  authAdmin?: any;
}

export function createDataRoutes(options: DataRoutesOptions = {}): Router {
  const router = Router();
  const authAdmin = options.authAdmin;

  router.get('/api/data/capabilities', async (_req, res) => {
    const python = await getPythonCapabilities();
    res.json({
      python,
      supportedFormats: ['csv', 'tsv', 'xlsx', 'json'],
      chartsSupported: ['svg_bar', 'svg_line', 'chartjs_config'],
    });
  });

  async function resolveDatasetFromBody(userId: string, body: any) {
    if (body?.fileId) {
      const rec = getUserFileRecord(userId, String(body.fileId));
      if (!rec) throw new Error('File not found in your vault.');
      const absPath = resolveUserFilePath(userId, rec.relativePath);
      if (rec.format === 'xlsx') {
        return loadTabularDataset({ xlsxBuffer: fs.readFileSync(absPath), sheetName: body.sheetName });
      }
      if (rec.format === 'json') {
        const parsed = JSON.parse(fs.readFileSync(absPath, 'utf8'));
        return loadTabularDataset({ jsonRows: Array.isArray(parsed) ? parsed : parsed.rows || [parsed] });
      }
      return loadTabularDataset({ csvText: fs.readFileSync(absPath, 'utf8') });
    }
    return loadTabularDataset({
      csvText: body?.csvText,
      jsonRows: body?.rows,
      xlsxBuffer: body?.xlsxBase64 ? Buffer.from(body.xlsxBase64, 'base64') : undefined,
      sheetName: body?.sheetName,
    });
  }

  router.post('/api/data/analyze', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const dataset = await resolveDatasetFromBody(caller.userId, req.body);
      const analysis = analyzeTabularData(dataset.headers, dataset.rows);
      res.json({ success: true, analysis });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Analysis failed' });
    }
  });

  router.post('/api/data/clean', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const dataset = await resolveDatasetFromBody(caller.userId, req.body);
      const cleaned = cleanTabularDataset(dataset.headers, dataset.rows, req.body?.options || {});
      res.json({ success: true, ...cleaned });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Cleaning failed' });
    }
  });

  router.post('/api/data/chart', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { type = 'bar', title = 'Chart', labels = [], values = [] } = req.body || {};
      const nums = Array.isArray(values) ? values.map(Number) : [];
      const lbls = Array.isArray(labels) ? labels.map(String) : [];
      const svg = type === 'line' ? generateLineSvg(String(title), lbls, nums) : generateBarSvg(String(title), lbls, nums);
      res.json({
        success: true,
        svg,
        chartJsConfig: { type, data: { labels: lbls, datasets: [{ label: String(title), data: nums }] } },
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Chart generation failed' });
    }
  });

  router.post('/api/data/python', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { script, csvText } = req.body || {};
      if (!script || typeof script !== 'string') {
        return res.status(400).json({ error: 'Python script is required' });
      }
      const result = await runSandboxedPythonAnalysis(script, csvText);
      res.status(result.success ? 200 : 400).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Python execution failed' });
    }
  });

  return router;
}
