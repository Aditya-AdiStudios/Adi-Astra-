import React, { useState } from 'react';
import { Download, Loader2, Check } from 'lucide-react';
import { FileArtifact } from '../types/artifact';
import { downloadArtifact } from '../services/artifactService';

interface DownloadButtonProps {
  artifact: FileArtifact;
  className?: string;
  variant?: 'primary' | 'secondary' | 'compact';
  label?: string;
}

export const DownloadButton: React.FC<DownloadButtonProps> = ({
  artifact,
  className = '',
  variant = 'primary',
  label
}) => {
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadPhase, setDownloadPhase] = useState<'idle' | 'Thinking...' | 'Working...' | 'success'>('idle');
  const [isSuccess, setIsSuccess] = useState(false);

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isDownloading) return;

    try {
      setIsDownloading(true);
      setDownloadPhase('Thinking...');
      await new Promise(r => setTimeout(r, 120));
      setDownloadPhase('Working...');
      await downloadArtifact(artifact);
      setIsSuccess(true);
      setDownloadPhase('success');
      setTimeout(() => {
        setIsSuccess(false);
        setDownloadPhase('idle');
      }, 2500);
    } catch (err) {
      console.error("Download failed:", err);
      setDownloadPhase('idle');
    } finally {
      setIsDownloading(false);
    }
  };

  const getButtonText = (fallback: string) => {
    if (downloadPhase === 'Thinking...') return 'Thinking...';
    if (downloadPhase === 'Working...') return 'Working...';
    if (isSuccess) return 'Downloaded!';
    return fallback;
  };

  const defaultLabel = label || (artifact.fileType === 'zip' 
    ? 'Download ZIP' 
    : artifact.fileType === 'pdf' 
    ? 'Download PDF' 
    : 'Download File');

  if (variant === 'compact') {
    return (
      <button
        onClick={handleDownload}
        disabled={isDownloading}
        title={defaultLabel}
        className={`p-2 rounded-lg transition-colors flex items-center justify-center ${
          isSuccess 
            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40' 
            : 'bg-premium-blue/15 hover:bg-premium-blue/25 text-blue-400 border border-blue-500/30'
        } ${className}`}
      >
        {isDownloading ? (
          <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
        ) : isSuccess ? (
          <Check className="w-4 h-4 text-emerald-400" />
        ) : (
          <Download className="w-4 h-4" />
        )}
      </button>
    );
  }

  if (variant === 'secondary') {
    return (
      <button
        onClick={handleDownload}
        disabled={isDownloading}
        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 border ${
          isSuccess
            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
            : 'bg-white/5 hover:bg-white/10 text-premium-text border-white/10 hover:border-white/20'
        } ${className}`}
      >
        {isDownloading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : isSuccess ? (
          <Check className="w-3.5 h-3.5 text-emerald-400" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
        <span>{getButtonText(defaultLabel)}</span>
      </button>
    );
  }

  return (
    <button
      onClick={handleDownload}
      disabled={isDownloading}
      className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-2 shadow-sm active:scale-95 ${
        isSuccess
          ? 'bg-emerald-600 text-white shadow-emerald-500/20'
          : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-blue-500/20'
      } ${className}`}
    >
      {isDownloading ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : isSuccess ? (
        <Check className="w-4 h-4" />
      ) : (
        <Download className="w-4 h-4" />
      )}
      <span>{getButtonText(defaultLabel)}</span>
    </button>
  );
};
