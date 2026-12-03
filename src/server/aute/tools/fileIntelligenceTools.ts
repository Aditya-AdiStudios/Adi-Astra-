import fs from 'fs';
import path from 'path';
import type { AuteToolDefinition, AuteToolHandlerResult } from '../../../types/aute.ts';
import {
  compareDocuments,
  convertUserFile,
  createZipArchiveFromUserFiles,
  generateDocumentFile,
  listUserFiles,
  readFilePaginated,
  sanitizeUserNamespace,
  searchInsideDocument,
  type StoredFileRecord,
} from '../../files/fileIntelligenceEngine.ts';

const TEXT_FORMATS = new Set(['csv', 'txt', 'json', 'xml', 'md']);

function buildStoredFileArtifact(
  userId: string,
  file: StoredFileRecord
): NonNullable<AuteToolHandlerResult['artifacts']>[number] {
  const absPath = path.resolve(
    process.cwd(),
    '.adi_user_files',
    sanitizeUserNamespace(userId),
    file.relativePath
  );
  const downloadUrl = `/api/files/${file.id}/download`;
  try {
    const buf = fs.readFileSync(absPath);
    const isText = TEXT_FORMATS.has(file.format);
    return {
      id: file.id,
      filename: file.filename,
      mimeType: file.mimeType,
      content: isText ? buf.toString('utf8') : '',
      contentBase64: isText ? undefined : buf.toString('base64'),
      downloadUrl,
    };
  } catch {
    return {
      id: file.id,
      filename: file.filename,
      mimeType: file.mimeType,
      content: '',
      downloadUrl,
    };
  }
}

export function createFileIntelligenceTools(): AuteToolDefinition[] {
  return [
    {
      id: 'file_list_vault',
      name: 'file_list_vault',
      displayName: 'List User Files',
      description: 'List documents, spreadsheets, PDFs, presentations, ZIPs, and media uploaded to the user file vault.',
      category: 'workspace',
      inputSchema: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Optional folder name to filter files' },
        },
      },
      requiredPermissions: ['workspace:read'],
      authRequirement: 'firebase_user',
      timeoutMs: 10_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true,
      sourceType: 'builtin',
      keywords: ['files', 'list files', 'documents', 'vault'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required to access user files.' };
        let files = listUserFiles(ctx.userId);
        if (args.folder && typeof args.folder === 'string') {
          const folderLower = args.folder.trim().toLowerCase();
          files = files.filter((f) => (f.folder || '').toLowerCase() === folderLower);
        }
        return { success: true, data: { files } };
      },
    },
    {
      id: 'file_read_document',
      name: 'file_read_document',
      displayName: 'Read Document (Paginated)',
      description: 'Read text, tables, and metadata from PDF, DOCX, XLSX, CSV, PPTX, TXT, JSON, XML, Markdown, ZIP, or media files.',
      category: 'workspace',
      inputSchema: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: 'User file ID' },
          page: { type: 'number', description: 'Page number (1-indexed)' },
          pageSize: { type: 'number', description: 'Lines/pages/slides per page' },
          extractImages: { type: 'boolean', description: 'Extract embedded images when supported' },
        },
        required: ['fileId'],
      },
      requiredPermissions: ['workspace:read'],
      authRequirement: 'firebase_user',
      timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true,
      sourceType: 'builtin',
      keywords: ['read pdf', 'read docx', 'read xlsx', 'read pptx', 'extract text'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const data = await readFilePaginated(ctx.userId, String(args.fileId), {
          page: args.page,
          pageSize: args.pageSize,
          extractImages: args.extractImages,
        });
        return { success: true, data };
      },
    },
    {
      id: 'file_search_document',
      name: 'file_search_document',
      displayName: 'Search Inside Document',
      description: 'Search for keywords or clauses inside any supported user document.',
      category: 'workspace',
      inputSchema: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: 'User file ID' },
          query: { type: 'string', description: 'Search query' },
          maxMatches: { type: 'number', description: 'Maximum matches to return' },
        },
        required: ['fileId', 'query'],
      },
      requiredPermissions: ['workspace:read'],
      authRequirement: 'firebase_user',
      timeoutMs: 20_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true,
      sourceType: 'builtin',
      keywords: ['search pdf', 'search document', 'find in file'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const res = await searchInsideDocument(ctx.userId, String(args.fileId), String(args.query), args.maxMatches);
        return { success: true, data: res };
      },
    },
    {
      id: 'file_compare_documents',
      name: 'file_compare_documents',
      displayName: 'Compare Two Documents',
      description: 'Compute line-level diff, additions, removals, and similarity score between two user documents.',
      category: 'workspace',
      inputSchema: {
        type: 'object',
        properties: {
          fileIdA: { type: 'string', description: 'First file ID' },
          fileIdB: { type: 'string', description: 'Second file ID' },
        },
        required: ['fileIdA', 'fileIdB'],
      },
      requiredPermissions: ['workspace:read'],
      authRequirement: 'firebase_user',
      timeoutMs: 25_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true,
      sourceType: 'builtin',
      keywords: ['compare', 'diff', 'documents'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const res = await compareDocuments(ctx.userId, String(args.fileIdA), String(args.fileIdB));
        return { success: true, data: res };
      },
    },
    {
      id: 'file_generate_document',
      name: 'file_generate_document',
      displayName: 'Generate Document / Spreadsheet / Presentation',
      description: 'Generate a real DOCX, XLSX, PPTX, PDF, CSV, Markdown, JSON, or XML file and save it to user vault.',
      category: 'artifact',
      inputSchema: {
        type: 'object',
        properties: {
          format: { type: 'string', enum: ['docx', 'xlsx', 'pptx', 'pdf', 'csv', 'md', 'txt', 'json', 'xml'], description: 'Output file format' },
          filename: { type: 'string', description: 'Output filename including extension' },
          title: { type: 'string', description: 'Document title' },
          content: { type: 'string', description: 'Document body text or structured content' },
          sheets: {
            type: 'array',
            description: 'Sheets for XLSX spreadsheets',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Worksheet name' },
                headers: { type: 'array', items: { type: 'string' }, description: 'Column header labels' },
                rows: {
                  type: 'array',
                  items: { type: 'array', items: { type: 'string' } },
                  description: '2D array of row cells',
                },
              },
              required: ['rows'],
            },
          },
          slides: {
            type: 'array',
            description: 'Slides for PPTX presentations',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Slide heading' },
                bullets: { type: 'array', items: { type: 'string' }, description: 'Bullet points for the slide' },
                notes: { type: 'string', description: 'Optional speaker notes' },
              },
              required: ['title'],
            },
          },
        },
        required: ['format', 'filename'],
      },
      requiredPermissions: ['workspace:write'],
      authRequirement: 'firebase_user',
      timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin',
      keywords: ['generate excel', 'generate docx', 'generate pptx', 'create pdf', 'spreadsheet'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const format = String(args.format || 'txt').toLowerCase() as any;
        const rawFilename = String(args.filename || args.fileName || `document.${format}`);
        const file = await generateDocumentFile(ctx.userId, {
          format,
          filename: rawFilename,
          title: args.title ? String(args.title) : undefined,
          content: typeof args.content === 'string' ? args.content : undefined,
          sheets: Array.isArray(args.sheets) ? args.sheets : undefined,
          slides: Array.isArray(args.slides) ? args.slides : undefined,
        });
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return {
          success: true,
          data: { file, downloadUrl: artifact.downloadUrl },
          artifacts: [artifact],
        };
      },
    },
    {
      id: 'file_convert_format',
      name: 'file_convert_format',
      displayName: 'Convert File Format',
      description: 'Convert a stored document into another supported format (txt, md, json, csv, xlsx, docx, pdf, pptx).',
      category: 'workspace',
      inputSchema: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: 'Source file ID' },
          targetFormat: { type: 'string', enum: ['txt', 'md', 'json', 'csv', 'xlsx', 'docx', 'pdf', 'pptx'], description: 'Target format' },
        },
        required: ['fileId', 'targetFormat'],
      },
      requiredPermissions: ['workspace:write'],
      authRequirement: 'firebase_user',
      timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin',
      keywords: ['convert file', 'export xlsx', 'convert to pdf'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const file = await convertUserFile(ctx.userId, String(args.fileId), args.targetFormat);
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return {
          success: true,
          data: { file, downloadUrl: artifact.downloadUrl },
          artifacts: [artifact],
        };
      },
    },
    {
      id: 'file_create_zip',
      name: 'file_create_zip',
      displayName: 'Create ZIP Archive',
      description: 'Bundle one or more stored user files into a downloadable ZIP archive.',
      category: 'workspace',
      inputSchema: {
        type: 'object',
        properties: {
          archiveName: { type: 'string', description: 'Output ZIP archive filename' },
          fileIds: { type: 'array', items: { type: 'string' }, description: 'Array of user file IDs to archive' },
        },
        required: ['archiveName', 'fileIds'],
      },
      requiredPermissions: ['workspace:write'],
      authRequirement: 'firebase_user',
      timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 },
      errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin',
      keywords: ['zip', 'archive', 'compress'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const file = await createZipArchiveFromUserFiles(
          ctx.userId,
          String(args.archiveName),
          Array.isArray(args.fileIds) ? args.fileIds.map(String) : []
        );
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return {
          success: true,
          data: { file, downloadUrl: artifact.downloadUrl },
          artifacts: [artifact],
        };
      },
    },
  ];
}
