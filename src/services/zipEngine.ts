import JSZip from 'jszip';
import { ArtifactFile } from '../types/artifact';

export function sanitizePath(filePath: string): string {
  // Normalize and prevent path traversal
  return filePath
    .replace(/^(\.\/|\/)+/, '')
    .replace(/\.\.+[/\\]/g, '')
    .replace(/\\/g, '/')
    .trim();
}

export function sanitizeFileName(name: string): string {
  return name
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

export interface ZipResult {
  blob: Blob;
  size: number;
  filename: string;
  filesCount: number;
  files: ArtifactFile[];
}

export async function createZipArchive(
  projectName: string,
  files: Array<{ path: string; content: string }>
): Promise<ZipResult> {
  if (!files || files.length === 0) {
    throw new Error("No files provided for ZIP archive");
  }

  const zip = new JSZip();
  const sanitizedFiles: ArtifactFile[] = [];

  const rawProjectName = sanitizeFileName(projectName || 'Adi-Project');
  const zipFileName = rawProjectName.toLowerCase().endsWith('.zip') 
    ? rawProjectName 
    : `${rawProjectName}.zip`;

  for (const file of files) {
    const cleanPath = sanitizePath(file.path);
    if (!cleanPath) continue;

    // Add to JSZip
    zip.file(cleanPath, file.content);

    const sizeInBytes = new TextEncoder().encode(file.content).length;
    sanitizedFiles.push({
      path: cleanPath,
      content: file.content,
      size: sizeInBytes
    });
  }

  if (sanitizedFiles.length === 0) {
    throw new Error("All file paths were invalid or empty");
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  return {
    blob,
    size: blob.size,
    filename: zipFileName,
    filesCount: sanitizedFiles.length,
    files: sanitizedFiles
  };
}
