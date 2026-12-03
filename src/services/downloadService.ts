/**
 * Download helper with universal support across Android, iOS Safari, and Desktop browsers.
 */

export function triggerBlobDownload(blob: Blob, filename: string): void {
  try {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    link.style.display = 'none';
    
    // Support mobile browsers
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();

    // Clean up
    setTimeout(() => {
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }, 60000);
  } catch (err) {
    console.error("Failed to trigger blob download:", err);
    // Fallback using FileReader Data URL if object URL fails
    const reader = new FileReader();
    reader.onloadend = () => {
      const a = document.createElement('a');
      a.href = reader.result as string;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    reader.readAsDataURL(blob);
  }
}

export function openBlobPreview(blob: Blob): string {
  return URL.createObjectURL(blob);
}

export async function shareFile(blob: Blob, filename: string, title?: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare) {
    try {
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: title || filename,
          text: `Generated file: ${filename}`
        });
        return true;
      }
    } catch (e) {
      console.warn("Native file sharing cancelled or unsupported:", e);
    }
  }
  return false;
}
