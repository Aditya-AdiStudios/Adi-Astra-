/**
 * File validation and optimization engine for Adi AI.
 * Handles mime-type validation, size restrictions, security checks,
 * friendly user error messages, and client-side image optimization.
 */

export type FileCategory = 'image' | 'video' | 'audio' | 'document' | 'code' | 'archive' | 'unknown';

export interface ValidationOptions {
  context?: 'chat' | 'codex' | 'profile' | 'general';
  allowedCategories?: FileCategory[];
  maxSizeMB?: number;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  category: FileCategory;
  normalizedMime: string;
  suggestedAction?: string;
}

// Prohibited executable and potentially dangerous file extensions
const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'sh', 'vbs', 'msi', 'scr', 'com', 'pif', 'hta', 'cpl', 'jar'
]);

// Known MIME mappings by extension for files with missing or generic browser MIME types
const EXTENSION_TO_MIME: Record<string, { mime: string; category: FileCategory }> = {
  // Images
  jpg: { mime: 'image/jpeg', category: 'image' },
  jpeg: { mime: 'image/jpeg', category: 'image' },
  png: { mime: 'image/png', category: 'image' },
  webp: { mime: 'image/webp', category: 'image' },
  gif: { mime: 'image/gif', category: 'image' },
  svg: { mime: 'image/svg+xml', category: 'image' },
  bmp: { mime: 'image/bmp', category: 'image' },
  heic: { mime: 'image/heic', category: 'image' },
  heif: { mime: 'image/heif', category: 'image' },
  ico: { mime: 'image/x-icon', category: 'image' },
  
  // Videos
  mp4: { mime: 'video/mp4', category: 'video' },
  webm: { mime: 'video/webm', category: 'video' },
  mov: { mime: 'video/quicktime', category: 'video' },
  m4v: { mime: 'video/x-m4v', category: 'video' },
  avi: { mime: 'video/x-msvideo', category: 'video' },
  mkv: { mime: 'video/x-matroska', category: 'video' },

  // Audio
  mp3: { mime: 'audio/mpeg', category: 'audio' },
  wav: { mime: 'audio/wav', category: 'audio' },
  ogg: { mime: 'audio/ogg', category: 'audio' },
  m4a: { mime: 'audio/mp4', category: 'audio' },
  aac: { mime: 'audio/aac', category: 'audio' },
  flac: { mime: 'audio/flac', category: 'audio' },

  // Documents
  pdf: { mime: 'application/pdf', category: 'document' },
  doc: { mime: 'application/msword', category: 'document' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', category: 'document' },
  txt: { mime: 'text/plain', category: 'document' },
  rtf: { mime: 'application/rtf', category: 'document' },
  csv: { mime: 'text/csv', category: 'document' },
  json: { mime: 'application/json', category: 'document' },
  md: { mime: 'text/markdown', category: 'document' },

  // Archives
  zip: { mime: 'application/zip', category: 'archive' },
  tar: { mime: 'application/x-tar', category: 'archive' },
  gz: { mime: 'application/gzip', category: 'archive' },

  // Source Code
  js: { mime: 'text/javascript', category: 'code' },
  jsx: { mime: 'text/javascript', category: 'code' },
  ts: { mime: 'text/typescript', category: 'code' },
  tsx: { mime: 'text/typescript', category: 'code' },
  html: { mime: 'text/html', category: 'code' },
  css: { mime: 'text/css', category: 'code' },
  py: { mime: 'text/x-python', category: 'code' },
  java: { mime: 'text/x-java-source', category: 'code' },
  c: { mime: 'text/x-c', category: 'code' },
  cpp: { mime: 'text/x-c++', category: 'code' },
  rs: { mime: 'text/rust', category: 'code' },
  go: { mime: 'text/x-go', category: 'code' },
  sql: { mime: 'text/sql', category: 'code' },
  sh: { mime: 'text/x-sh', category: 'code' },
};

/**
 * Formats byte count into human-readable size string (e.g., "1.4 MB").
 */
export function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const size = bytes / Math.pow(1024, i);
  return `${size.toFixed(size >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * Extracts file extension in lowercase.
 */
export function getFileExtension(fileName: string): string {
  if (!fileName || !fileName.includes('.')) return '';
  return fileName.split('.').pop()?.toLowerCase().trim() || '';
}

/**
 * Determines category and normalized MIME type of a file.
 */
export function detectFileCategory(file: File | Blob, fileName?: string): { category: FileCategory; normalizedMime: string } {
  const name = fileName || ('name' in file ? file.name : '');
  const ext = getFileExtension(name);
  const rawType = (file.type || '').toLowerCase();

  // 1. Check known extension table
  if (ext && EXTENSION_TO_MIME[ext]) {
    return {
      category: EXTENSION_TO_MIME[ext].category,
      normalizedMime: EXTENSION_TO_MIME[ext].mime,
    };
  }

  // 2. Fall back to raw MIME type checking
  if (rawType.startsWith('image/')) return { category: 'image', normalizedMime: rawType };
  if (rawType.startsWith('video/')) return { category: 'video', normalizedMime: rawType };
  if (rawType.startsWith('audio/')) return { category: 'audio', normalizedMime: rawType };
  if (rawType.startsWith('text/')) return { category: 'document', normalizedMime: rawType };
  if (rawType.includes('pdf')) return { category: 'document', normalizedMime: 'application/pdf' };
  if (rawType.includes('zip') || rawType.includes('compressed')) return { category: 'archive', normalizedMime: 'application/zip' };

  return { category: 'unknown', normalizedMime: rawType || 'application/octet-stream' };
}

/**
 * Validates a file against allowed categories, security constraints, and size limits.
 * Returns a descriptive user-facing message upon failure.
 */
export function validateFile(file: File | Blob, options: ValidationOptions = {}): ValidationResult {
  const { context = 'general' } = options;
  const fileName = 'name' in file ? file.name : 'Uploaded file';
  const ext = getFileExtension(fileName);
  const fileSize = file.size;

  // 1. Check for empty/zero-byte files
  if (fileSize <= 0) {
    return {
      valid: false,
      error: `The file "${fileName}" is empty (0 bytes) and cannot be processed.`,
      category: 'unknown',
      normalizedMime: file.type || '',
      suggestedAction: 'Please select a valid non-empty file.',
    };
  }

  // 2. Check for prohibited security-sensitive executables
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: `Files with the extension ".${ext}" cannot be uploaded for security reasons.`,
      category: 'unknown',
      normalizedMime: 'application/x-executable',
      suggestedAction: 'Please choose an image, document, video, audio, or text file instead.',
    };
  }

  const { category, normalizedMime } = detectFileCategory(file, fileName);

  // 3. Context-specific rules
  if (context === 'profile') {
    // Profile avatar ONLY supports images
    if (category !== 'image') {
      return {
        valid: false,
        error: `Only image files (JPEG, PNG, WEBP, GIF, SVG) can be used as a profile picture. Received: ${ext ? `.${ext}` : 'non-image file'}.`,
        category,
        normalizedMime,
        suggestedAction: 'Please choose a photo or image file.',
      };
    }
  }

  // 4. Custom allowed categories check
  if (options.allowedCategories && options.allowedCategories.length > 0) {
    if (!options.allowedCategories.includes(category)) {
      const allowedStr = options.allowedCategories.join(', ');
      return {
        valid: false,
        error: `The file "${fileName}" (${category}) is not supported in this section. Supported formats: ${allowedStr}.`,
        category,
        normalizedMime,
        suggestedAction: `Please upload one of the following formats: ${allowedStr}.`,
      };
    }
  }

  // 5. Size limits by category and context
  let defaultMaxMB = 50;
  if (context === 'profile') {
    defaultMaxMB = 10;
  } else if (context === 'chat') {
    if (category === 'video') defaultMaxMB = 80;
    else if (category === 'audio') defaultMaxMB = 30;
    else if (category === 'image') defaultMaxMB = 25;
    else defaultMaxMB = 40;
  } else if (context === 'codex') {
    if (category === 'archive') defaultMaxMB = 60;
    else if (category === 'video') defaultMaxMB = 60;
    else defaultMaxMB = 35;
  }

  const maxMB = options.maxSizeMB || defaultMaxMB;
  const maxBytes = maxMB * 1024 * 1024;

  if (fileSize > maxBytes) {
    return {
      valid: false,
      error: `File "${fileName}" (${formatFileSize(fileSize)}) exceeds the maximum allowed size of ${maxMB} MB.`,
      category,
      normalizedMime,
      suggestedAction: `Please compress or select a file under ${maxMB} MB.`,
    };
  }

  return {
    valid: true,
    category,
    normalizedMime,
  };
}

/**
 * Optimizes, resizes, and compresses images on the client side before upload/transmission.
 * Prevents massive payloads (like 12MB phone camera photos) from crashing models, stalling uploads,
 * or causing Gemini vision API timeouts, while maintaining pristine visual clarity for text and chapters.
 */
export async function compressAndOptimizeImage(
  fileOrBlob: File | Blob,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    preferredFormat?: 'image/jpeg' | 'image/webp' | 'image/png';
    targetMaxBytes?: number;
    includeDataUrl?: boolean;
  } = {}
): Promise<{
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  originalSize: number;
  compressedSize: number;
}> {
  const {
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.82,
    preferredFormat = 'image/webp',
    targetMaxBytes = 500 * 1024,
    includeDataUrl = true,
  } = options;

  const originalSize = fileOrBlob.size;
  const mime = (fileOrBlob.type || '').toLowerCase();

  // SVG images shouldn't be rasterized via canvas if they are vector
  if (mime.includes('svg')) {
    const dataUrl = includeDataUrl
      ? await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(new Error('Failed to read SVG image'));
          reader.readAsDataURL(fileOrBlob);
        })
      : '';
    return {
      blob: fileOrBlob,
      dataUrl,
      width: 800,
      height: 800,
      originalSize,
      compressedSize: originalSize,
    };
  }

  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(fileOrBlob);
    const img = new Image();

    // Set a safety timeout in case the image fails to load entirely
    const timer = setTimeout(() => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Image loading timed out. The file may be corrupt.'));
    }, 15000);

    img.onload = async () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objUrl);

      try {
        const srcW = img.naturalWidth || img.width || 1;
        const srcH = img.naturalHeight || img.height || 1;

        const encodeAttempt = (edgeW: number, edgeH: number, fmt: string, q: number): Promise<Blob | null> => {
          const ratio = Math.min(1, edgeW / srcW, edgeH / srcH);
          const width = Math.max(1, Math.round(srcW * ratio));
          const height = Math.max(1, Math.round(srcH * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { alpha: fmt === 'image/png' || fmt === 'image/webp' });
          if (!ctx) throw new Error('Canvas 2D context creation failed');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (fmt === 'image/jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
          }
          ctx.drawImage(img, 0, 0, width, height);
          return new Promise<Blob | null>((res) => canvas.toBlob(res, fmt, q));
        };

        const getDims = (edgeW: number, edgeH: number) => {
          const ratio = Math.min(1, edgeW / srcW, edgeH / srcH);
          return {
            width: Math.max(1, Math.round(srcW * ratio)),
            height: Math.max(1, Math.round(srcH * ratio)),
          };
        };

        let targetFormat: string = preferredFormat;
        let outBlob = await encodeAttempt(maxWidth, maxHeight, targetFormat, quality);
        if (!outBlob || (targetFormat === 'image/webp' && outBlob.type !== 'image/webp')) {
          targetFormat = 'image/jpeg';
          outBlob = await encodeAttempt(maxWidth, maxHeight, targetFormat, quality);
        }
        if (!outBlob) {
          reject(new Error('Failed to generate image blob from canvas'));
          return;
        }

        let dims = getDims(maxWidth, maxHeight);

        if (targetMaxBytes > 0 && outBlob.size > targetMaxBytes && targetFormat !== 'image/png') {
          for (const q of [0.72, 0.62, 0.52]) {
            if (q >= quality) continue;
            const retry = await encodeAttempt(maxWidth, maxHeight, targetFormat, q);
            if (retry && retry.size < outBlob.size) {
              outBlob = retry;
              if (outBlob.size <= targetMaxBytes) break;
            }
          }
          if (outBlob.size > targetMaxBytes && Math.max(maxWidth, maxHeight) > 960) {
            const retryW = Math.max(960, Math.round(maxWidth * 0.78));
            const retryH = Math.max(960, Math.round(maxHeight * 0.78));
            const retry = await encodeAttempt(retryW, retryH, targetFormat, 0.68);
            if (retry && retry.size < outBlob.size) {
              outBlob = retry;
              dims = getDims(retryW, retryH);
            }
          }
        }

        // If the compressed blob is somehow larger than an already-compact original, prefer original
        const useOriginal =
          outBlob.size > originalSize &&
          originalSize <= targetMaxBytes &&
          srcW <= maxWidth &&
          srcH <= maxHeight;

        const finalBlob = useOriginal ? fileOrBlob : outBlob;
        const finalWidth = useOriginal ? srcW : dims.width;
        const finalHeight = useOriginal ? srcH : dims.height;

        const dataUrl = includeDataUrl
          ? await new Promise<string>((res, rej) => {
              const r = new FileReader();
              r.onload = () => res(r.result as string);
              r.onerror = () => rej(r.error);
              r.readAsDataURL(finalBlob);
            })
          : '';

        resolve({
          blob: finalBlob,
          dataUrl,
          width: finalWidth,
          height: finalHeight,
          originalSize,
          compressedSize: finalBlob.size,
        });
      } catch (canvasErr: any) {
        reject(new Error(`Failed to process image: ${canvasErr.message}`));
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objUrl);
      reject(new Error('The image file appears corrupted or unreadable. Please check the file and try again.'));
    };

    img.src = objUrl;
  });
}
