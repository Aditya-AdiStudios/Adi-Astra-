import React, { useState } from 'react';
import { 
  Package, 
  FileText, 
  FileCode, 
  Table, 
  FileSpreadsheet,
  FileJson,
  FileArchive,
  Eye,
  AlertCircle,
  Loader2,
  ExternalLink
} from 'lucide-react';
import { FileArtifact } from '../types/artifact';
import { DownloadButton } from './DownloadButton';
import { FilePreview } from './FilePreview';

interface ArtifactCardProps {
  artifact: FileArtifact;
  className?: string;
  onRetry?: () => void;
}

export const ArtifactCard: React.FC<ArtifactCardProps> = ({
  artifact,
  className = '',
  onRetry
}) => {
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  // Icon selection
  const getIcon = () => {
    switch (artifact.fileType) {
      case 'zip':
        return <Package className="w-6 h-6 text-indigo-400" />;
      case 'pdf':
        return <FileText className="w-6 h-6 text-red-400" />;
      case 'csv':
        return <Table className="w-6 h-6 text-emerald-400" />;
      case 'json':
        return <FileJson className="w-6 h-6 text-amber-400" />;
      default:
        return <FileCode className="w-6 h-6 text-blue-400" />;
    }
  };

  const getBadgeColor = () => {
    switch (artifact.fileType) {
      case 'zip':
        return 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20';
      case 'pdf':
        return 'bg-red-500/10 text-red-400 border-red-500/20';
      case 'csv':
        return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
      case 'json':
        return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
      default:
        return 'bg-blue-500/10 text-blue-400 border-blue-500/20';
    }
  };

  const getTypeLabel = () => {
    switch (artifact.fileType) {
      case 'zip':
        return 'ZIP archive';
      case 'pdf':
        return 'PDF document';
      case 'csv':
        return 'CSV spreadsheet';
      case 'json':
        return 'JSON data';
      case 'markdown':
        return 'Markdown file';
      case 'html':
        return 'HTML document';
      case 'code':
        return `${artifact.name.split('.').pop()?.toUpperCase() || 'Source'} code`;
      default:
        return `${artifact.fileType.toUpperCase()} file`;
    }
  };

  // Error state
  if (artifact.error) {
    return (
      <div className={`my-3 p-4 rounded-2xl bg-red-950/20 border border-red-800/40 text-red-200 flex flex-col gap-2 max-w-md ${className}`}>
        <div className="flex items-center gap-2">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
          <span className="font-medium text-sm">Failed to generate file</span>
        </div>
        <p className="text-xs text-red-300/80">
          ⚠️ I couldn't create the file because: {artifact.error}
        </p>
        {onRetry && (
          <button
            onClick={onRetry}
            className="self-start mt-1 px-3 py-1 bg-red-800/40 hover:bg-red-800/60 rounded-lg text-xs font-semibold text-white transition-colors"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  // Generating state
  if (artifact.isGenerating) {
    return (
      <div className={`my-3 p-4 rounded-2xl bg-premium-surface/60 border border-premium-border flex items-center gap-3 max-w-md animate-pulse ${className}`}>
        <div className="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        </div>
        <div>
          <div className="text-sm font-semibold text-white">{artifact.name}</div>
          <div className="text-xs text-premium-text-dim">Creating downloadable artifact...</div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={`my-3 p-4 rounded-2xl bg-gradient-to-b from-neutral-800/70 to-neutral-900/90 border border-neutral-700/60 hover:border-neutral-600 transition-all shadow-lg hover:shadow-xl w-full max-w-lg flex flex-col gap-3 group ${className}`}>
        {/* Top Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-neutral-950/60 border border-neutral-700/50 flex items-center justify-center shrink-0 shadow-inner">
              {getIcon()}
            </div>
            <div className="min-w-0 flex flex-col gap-1">
              <h4 className="font-semibold text-sm sm:text-base text-white truncate group-hover:text-blue-300 transition-colors" title={artifact.name}>
                {artifact.name}
              </h4>
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${getBadgeColor()}`}>
                  {getTypeLabel()}
                </span>
                <span>•</span>
                <span>{artifact.formattedSize}</span>
                {artifact.filesCount !== undefined && (
                  <>
                    <span>•</span>
                    <span className="text-neutral-300 font-medium">
                      {artifact.fileType === 'pdf'
                        ? `${artifact.filesCount} ${artifact.filesCount === 1 ? 'page' : 'pages'}`
                        : `${artifact.filesCount} files`}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 pt-1 border-t border-neutral-800/80">
          <button
            onClick={() => setIsPreviewOpen(true)}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-800 hover:bg-neutral-700/90 text-neutral-200 hover:text-white border border-neutral-700/60 transition-all flex items-center gap-1.5 active:scale-95"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>

          <div className="flex-1">
            <DownloadButton 
              artifact={artifact} 
              className="w-full"
            />
          </div>
        </div>
      </div>

      {/* Preview Modal */}
      <FilePreview
        artifact={artifact}
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
      />
    </>
  );
};
