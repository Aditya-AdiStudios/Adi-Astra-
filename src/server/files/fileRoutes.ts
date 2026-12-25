import express, { Router } from 'express';
import { requireAuthenticatedCaller } from '../security/firebaseAuth.js';
import {
  appendUploadChunk,
  compareDocuments,
  convertUserFile,
  createZipArchiveFromUserFiles,
  deleteUserFile,
  enqueueFileJob,
  extractFullDocumentText,
  generateDocumentFile,
  getFileJob,
  getUserFileRecord,
  getUserFileStream,
  listUserFiles,
  readFilePaginated,
  saveUserFileBuffer,
  searchInsideDocument,
} from './fileIntelligenceEngine.js';
import { emitBackendNotificationSafe } from '../notifications/notificationService.js';

export interface FileRoutesOptions {
  authAdmin?: any;
}

export function createFileRoutes(options: FileRoutesOptions = {}): Router {
  const router = Router();
  const authAdmin = options.authAdmin;

  router.get('/api/files', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    res.json({ files: listUserFiles(caller.userId) });
  });

  // Upload via JSON base64 or UTF-8 text OR chunked upload parameters
  router.post('/api/files/upload', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const filename = body.filename || body.fileName;
      const content = body.content;
      const contentBase64 = body.contentBase64 || body.base64;
      const mimeType = body.mimeType;
      const folder = body.folder;
      const uploadId = body.uploadId;
      const isFinal = body.isFinal;
      if (!filename || typeof filename !== 'string') {
        return res.status(400).json({ error: 'filename is required' });
      }
      const buffer = contentBase64
        ? Buffer.from(String(contentBase64).replace(/^data:[^;]+;base64,/, ''), 'base64')
        : Buffer.from(String(content ?? ''), 'utf8');

      if (uploadId) {
        const chunkRes = appendUploadChunk(
          caller.userId,
          String(uploadId),
          filename,
          buffer,
          isFinal !== false,
          mimeType
        );
        return res.json({
          success: true,
          ...chunkRes,
          ...(chunkRes.record ? { file: { ...chunkRes.record, downloadUrl: `/api/files/${chunkRes.record.id}/download` } } : {}),
        });
      }

      const record = saveUserFileBuffer(caller.userId, filename, buffer, { mimeType, folder });
      emitBackendNotificationSafe({
        userId: caller.userId,
        eventId: `file_up_${record.id}`,
        category: 'library',
        eventType: 'upload_completed',
        title: 'File uploaded',
        body: `${record.filename} is ready in your Library.`,
        deepLink: '/?view=gallery',
        metadata: { fileId: record.id },
      });
      return res.status(201).json({
        success: true,
        file: { ...record, downloadUrl: `/api/files/${record.id}/download` },
      });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'File upload failed' });
    }
  });

  // Raw binary streaming upload endpoint
  router.post(
    '/api/files/upload-stream',
    express.raw({ type: '*/*', limit: '50mb' }),
    async (req, res) => {
      const caller = await requireAuthenticatedCaller(req, res, authAdmin);
      if (!caller) return;
      try {
        const filename = String(req.headers['x-file-name'] || 'upload.bin');
        const mimeType = String(req.headers['x-file-mime'] || req.headers['content-type'] || 'application/octet-stream');
        const uploadId = String(req.headers['x-upload-id'] || '');
        const isFinal = req.headers['x-upload-final'] !== 'false';
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');

        if (uploadId) {
          const chunkRes = appendUploadChunk(caller.userId, uploadId, filename, buf, isFinal, mimeType);
          return res.json({ success: true, ...chunkRes });
        }
        const record = saveUserFileBuffer(caller.userId, filename, buf, { mimeType });
        return res.status(201).json({ success: true, file: record });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Streaming upload failed' });
      }
    }
  );

  router.get('/api/files/:fileId/read', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const page = Number(req.query.page || 1);
      const pageSize = Number(req.query.pageSize || 50);
      const extractImages = req.query.extractImages === 'true';
      const result = await readFilePaginated(caller.userId, req.params.fileId, { page, pageSize, extractImages });
      res.json(result);
    } catch (err: any) {
      res.status(404).json({ error: err?.message || 'Failed to read file' });
    }
  });

  router.post('/api/files/:fileId/extract', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const rec = getUserFileRecord(caller.userId, req.params.fileId);
      if (!rec) return res.status(404).json({ error: 'File not found or access denied.' });
      const offset = typeof req.body?.offset === 'number' ? req.body.offset : 0;
      const limit = typeof req.body?.limit === 'number' ? req.body.limit : 50;
      const page = Math.floor(Math.max(0, offset) / Math.max(1, limit)) + 1;
      const extracted = await readFilePaginated(caller.userId, req.params.fileId, {
        page,
        pageSize: limit,
        extractImages: Boolean(req.body?.extractImages),
      });
      res.json({ file: rec, extracted });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Extraction failed' });
    }
  });

  router.post('/api/files/:fileId/search', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { query, maxMatches } = req.body || {};
      const result = await searchInsideDocument(caller.userId, req.params.fileId, String(query || ''), maxMatches);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Search failed' });
    }
  });

  router.post('/api/files/:fileId/summarize', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const rec = getUserFileRecord(caller.userId, req.params.fileId);
      if (!rec) return res.status(404).json({ error: 'File not found' });
      const text = await extractFullDocumentText(caller.userId, req.params.fileId, 60_000);
      const lines = text.split('\n').filter((l) => l.trim().length > 0);
      const words = text.split(/\s+/).filter(Boolean).length;
      const preview = lines.slice(0, 12).join('\n');
      res.json({
        fileId: rec.id,
        filename: rec.filename,
        format: rec.format,
        size: rec.size,
        lineCount: lines.length,
        wordCount: words,
        excerpt: preview,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Summarization failed' });
    }
  });

  router.post('/api/files/compare', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { fileIdA, fileIdB } = req.body || {};
      if (!fileIdA || !fileIdB) return res.status(400).json({ error: 'fileIdA and fileIdB are required' });
      const diff = await compareDocuments(caller.userId, String(fileIdA), String(fileIdB));
      res.json(diff);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Comparison failed' });
    }
  });

  router.post('/api/files/generate', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const format = body.format;
      const filename = body.filename || body.fileName;
      const { title, content, sheets, slides, asyncJob } = body;
      if (!format || !filename) return res.status(400).json({ error: 'format and filename are required' });
      if (asyncJob) {
        const job = enqueueFileJob(caller.userId, 'convert', () =>
          generateDocumentFile(caller.userId, { format, filename, title, content, sheets, slides })
        );
        return res.status(202).json({ job });
      }
      const file = await generateDocumentFile(caller.userId, { format, filename, title, content, sheets, slides });
      emitBackendNotificationSafe({
        userId: caller.userId,
        eventId: `file_gen_${file.id}`,
        category: 'library',
        eventType: 'document_generated',
        title: 'Document ready',
        body: `${file.filename} has been generated.`,
        deepLink: '/?view=gallery',
        metadata: { fileId: file.id, format },
      });
      res.status(201).json({ success: true, file: { ...file, downloadUrl: `/api/files/${file.id}/download` } });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Document generation failed' });
    }
  });

  router.post('/api/files/convert', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { fileId, targetFormat, asyncJob } = req.body || {};
      if (!fileId || !targetFormat) return res.status(400).json({ error: 'fileId and targetFormat are required' });
      if (asyncJob) {
        const job = enqueueFileJob(
          caller.userId,
          'convert',
          () => convertUserFile(caller.userId, String(fileId), targetFormat),
          String(fileId)
        );
        return res.status(202).json({ job });
      }
      const file = await convertUserFile(caller.userId, String(fileId), targetFormat);
      res.status(201).json({ success: true, file: { ...file, downloadUrl: `/api/files/${file.id}/download` } });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Conversion failed' });
    }
  });

  router.post('/api/files/zip', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { archiveName, fileIds } = req.body || {};
      if (!archiveName || !Array.isArray(fileIds)) {
        return res.status(400).json({ error: 'archiveName and fileIds array are required' });
      }
      const file = await createZipArchiveFromUserFiles(caller.userId, String(archiveName), fileIds.map(String));
      res.status(201).json({ success: true, file: { ...file, downloadUrl: `/api/files/${file.id}/download` } });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'ZIP creation failed' });
    }
  });

  router.get('/api/files/jobs/:jobId', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const job = getFileJob(caller.userId, req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json({ job });
  });

  router.get('/api/files/:fileId/download', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { record, stream } = getUserFileStream(caller.userId, req.params.fileId);
      res.setHeader('Content-Type', record.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${record.filename.replace(/"/g, '')}"`);
      stream.pipe(res);
    } catch (err: any) {
      res.status(404).json({ error: err?.message || 'Download failed' });
    }
  });

  router.delete('/api/files/:fileId', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const deleted = deleteUserFile(caller.userId, req.params.fileId);
    if (!deleted) return res.status(404).json({ error: 'File not found' });
    res.json({ success: true });
  });

  return router;
}
