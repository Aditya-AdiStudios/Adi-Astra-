import { FileArtifact, FileManifest } from '../types/artifact';
import { 
  createSingleFileBlob, 
  formatFileSize, 
  getFileMetadata,
  createTextFile,
  createJsonFile,
  createPdfFile,
  createZip,
  fileEventEmitter
} from './fileEngine';
import { sanitizeFileName } from './zipEngine';
import { triggerBlobDownload } from './downloadService';

// Active in-memory blobs for fast retrieval during session
const blobCache = new Map<string, Blob>();

export function registerArtifactBlob(id: string, blob: Blob): string {
  blobCache.set(id, blob);
  return URL.createObjectURL(blob);
}

export function getArtifactBlob(id: string): Blob | undefined {
  return blobCache.get(id);
}

export async function createZipArtifact(
  projectName: string,
  files: Array<{ path: string; content: string }>
): Promise<FileArtifact> {
  const cleanProj = projectName || 'Adi-Project';
  const result = await createZip(cleanProj, files);
  const id = `art-zip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, result.blob);

  return {
    id,
    name: result.filename,
    title: cleanProj,
    mimeType: 'application/zip',
    size: result.size,
    formattedSize: result.formattedSize,
    downloadUrl,
    createdAt: Date.now(),
    fileType: 'zip',
    filesCount: result.filesCount || files.length,
    files: files.map(f => ({
      path: f.path,
      content: f.content,
      size: new TextEncoder().encode(f.content).length
    }))
  };
}

export async function createPdfArtifact(
  title: string,
  content: string,
  htmlContent?: string
): Promise<FileArtifact> {
  const cleanTitle = title || 'Document';
  const result = await createPdfFile(cleanTitle, { title: cleanTitle, content, htmlContent });
  const id = `art-pdf-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, result.blob);

  return {
    id,
    name: result.filename,
    title: cleanTitle,
    mimeType: 'application/pdf',
    size: result.size,
    formattedSize: result.formattedSize,
    downloadUrl,
    createdAt: Date.now(),
    fileType: 'pdf',
    content,
    filesCount: result.filesCount || 1
  };
}

export async function createSingleFileArtifact(
  filename: string,
  content: string
): Promise<FileArtifact> {
  const cleanName = sanitizeFileName(filename || 'download.txt');
  let result;
  if (cleanName.toLowerCase().endsWith('.json')) {
    result = await createJsonFile(cleanName, content);
  } else {
    result = await createTextFile(cleanName, content);
  }

  const id = `art-file-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, result.blob);

  return {
    id,
    name: result.filename,
    title: result.filename,
    mimeType: result.mimeType,
    size: result.size,
    formattedSize: result.formattedSize,
    downloadUrl,
    createdAt: Date.now(),
    fileType: result.fileType,
    content: result.content,
    language: (result.metadata && result.metadata.language) || getFileMetadata(result.filename).language
  };
}

export async function processFileManifest(
  manifest: FileManifest,
  onEvent?: (event: any) => void
): Promise<FileArtifact> {
  if (onEvent) {
    onEvent({
      id: `ev-${Date.now()}`,
      type: 'file_generation',
      title: `Preparing ${manifest.filename || manifest.title || 'file'}`,
      status: 'running',
      timestamp: Date.now()
    });
  }
  if (manifest.type === 'zip' || (manifest.files && manifest.files.length > 0)) {
    const projName = manifest.title || manifest.filename.replace(/\.zip$/i, '') || 'Adi-Project';
    return createZipArtifact(projName, manifest.files || []);
  }

  if (manifest.type === 'pdf') {
    const title = manifest.title || manifest.filename.replace(/\.pdf$/i, '') || 'Adi Document';
    return createPdfArtifact(title, manifest.content || '');
  }

  // Single file
  return createSingleFileArtifact(
    manifest.filename || 'download.txt',
    manifest.content || ''
  );
}

/**
 * Ensures the artifact is downloadable, regenerating the Blob from stored content if needed
 */
export async function downloadArtifact(artifact: FileArtifact): Promise<void> {
  let blob = getArtifactBlob(artifact.id);

  if (!blob) {
    // Regenerate from stored data if restoring from saved session
    if (typeof artifact.content === 'string' && artifact.content.startsWith('__base64__:')) {
      const b64 = artifact.content.slice('__base64__:'.length);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: artifact.mimeType || 'application/octet-stream' });
      registerArtifactBlob(artifact.id, blob);
    } else if (artifact.fileType === 'zip' && artifact.files && artifact.files.length > 0) {
      const res = await createZip(artifact.title || artifact.name, artifact.files);
      blob = res.blob;
      registerArtifactBlob(artifact.id, blob);
    } else if (artifact.fileType === 'pdf' && artifact.content) {
      const res = await createPdfFile(artifact.title || artifact.name, { title: artifact.title || artifact.name, content: artifact.content });
      blob = res.blob;
      registerArtifactBlob(artifact.id, blob);
    } else if (artifact.content !== undefined && artifact.content !== '') {
      const res = await createTextFile(artifact.name, artifact.content, artifact.mimeType);
      blob = res.blob;
      registerArtifactBlob(artifact.id, blob);
    } else if (artifact.downloadUrl && artifact.downloadUrl.startsWith('/api/files/')) {
      const { resolveAuteAuthHeaders } = await import('./auteClient');
      const headers = await resolveAuteAuthHeaders();
      const resp = await fetch(artifact.downloadUrl, { headers });
      if (resp.ok) {
        blob = await resp.blob();
        registerArtifactBlob(artifact.id, blob);
      }
    }
  }

  if (blob) {
    triggerBlobDownload(blob, artifact.name);
  } else {
    throw new Error(`Unable to prepare download for ${artifact.name}`);
  }
}
