import React, { useState } from 'react';
import { 
  X, 
  Download, 
  Copy, 
  Check, 
  FileText, 
  Folder, 
  FileCode, 
  FileArchive, 
  Table, 
  Eye, 
  Code as CodeIcon,
  Maximize2,
  Minimize2
} from 'lucide-react';
import { FileArtifact, ArtifactFile } from '../types/artifact';
import { DownloadButton } from './DownloadButton';

interface FilePreviewProps {
  artifact: FileArtifact;
  isOpen: boolean;
  onClose: () => void;
}

export const FilePreview: React.FC<FilePreviewProps> = ({
  artifact,
  isOpen,
  onClose
}) => {
  const [selectedFileIndex, setSelectedFileIndex] = useState<number>(0);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');

  if (!isOpen) return null;

  const files = artifact.files || [];
  const activeFile: ArtifactFile | undefined = files[selectedFileIndex];

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Helper to parse CSV into rows and columns
  const parseCsv = (csvText: string) => {
    const lines = csvText.trim().split('\n');
    return lines.map(line => {
      // Basic CSV splitter respecting simple quotes
      const values: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          values.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      values.push(current.trim());
      return values;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div 
        className="bg-neutral-900 border border-neutral-700/80 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-neutral-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-800 bg-neutral-900/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400 shrink-0">
              {artifact.fileType === 'zip' ? (
                <FileArchive className="w-5 h-5" />
              ) : artifact.fileType === 'pdf' ? (
                <FileText className="w-5 h-5" />
              ) : artifact.fileType === 'csv' ? (
                <Table className="w-5 h-5" />
              ) : (
                <FileCode className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm sm:text-base text-white truncate">
                {artifact.name}
              </h3>
              <p className="text-xs text-neutral-400 flex items-center gap-2">
                <span>{artifact.formattedSize}</span>
                {artifact.filesCount !== undefined && (
                  <>
                    <span>•</span>
                    <span>
                      {artifact.fileType === 'pdf' 
                        ? `${artifact.filesCount} ${artifact.filesCount === 1 ? 'page' : 'pages'}` 
                        : `${artifact.filesCount} files`}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <DownloadButton artifact={artifact} variant="secondary" />
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
              title="Close Preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-hidden flex flex-col md:flex-row min-h-[350px]">
          {/* ZIP Files List */}
          {artifact.fileType === 'zip' && files.length > 0 && (
            <div className="w-full md:w-64 border-b md:border-b-0 md:border-r border-neutral-800 bg-neutral-950/60 p-3 overflow-y-auto max-h-[160px] md:max-h-none shrink-0">
              <div className="text-[11px] font-semibold text-neutral-400 uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5">
                <Folder className="w-3.5 h-3.5 text-amber-400" />
                <span>Archive Contents ({files.length})</span>
              </div>
              <div className="flex flex-col gap-1 mt-1">
                {files.map((file, idx) => (
                  <button
                    key={file.path}
                    onClick={() => setSelectedFileIndex(idx)}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                      selectedFileIndex === idx
                        ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30 font-medium'
                        : 'text-neutral-300 hover:bg-neutral-800/60 hover:text-white border border-transparent'
                    }`}
                  >
                    <span className="truncate mr-2 font-mono">{file.path}</span>
                    {file.size && (
                      <span className="text-[10px] text-neutral-500 shrink-0">
                        {file.size > 1024 ? `${Math.round(file.size / 1024)}K` : `${file.size}B`}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Main Viewer Area */}
          <div className="flex-1 flex flex-col overflow-hidden bg-neutral-950">
            {/* Action Bar inside viewer */}
            <div className="flex items-center justify-between px-4 py-2 bg-neutral-900/60 border-b border-neutral-800 text-xs">
              <div className="flex items-center gap-2 text-neutral-400 font-mono truncate">
                {artifact.fileType === 'zip' && activeFile ? (
                  <>
                    <FileCode className="w-3.5 h-3.5 text-blue-400" />
                    <span className="text-white truncate">{activeFile.path}</span>
                  </>
                ) : (
                  <span>Preview</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {/* SVG toggle */}
                {artifact.fileType === 'svg' && (
                  <div className="flex rounded-md bg-neutral-800 p-0.5 text-[11px]">
                    <button
                      onClick={() => setActiveTab('preview')}
                      className={`px-2 py-0.5 rounded flex items-center gap-1 ${
                        activeTab === 'preview' ? 'bg-blue-600 text-white' : 'text-neutral-400 hover:text-white'
                      }`}
                    >
                      <Eye className="w-3 h-3" /> Preview
                    </button>
                    <button
                      onClick={() => setActiveTab('code')}
                      className={`px-2 py-0.5 rounded flex items-center gap-1 ${
                        activeTab === 'code' ? 'bg-blue-600 text-white' : 'text-neutral-400 hover:text-white'
                      }`}
                    >
                      <CodeIcon className="w-3 h-3" /> Code
                    </button>
                  </div>
                )}

                {/* Copy button */}
                <button
                  onClick={() => {
                    const textToCopy = artifact.fileType === 'zip' 
                      ? activeFile?.content || '' 
                      : artifact.content || '';
                    handleCopy(textToCopy);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied!' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {/* Viewer Content */}
            <div className="flex-1 overflow-auto p-4 custom-scrollbar text-sm">
              {/* ZIP selected file */}
              {artifact.fileType === 'zip' && activeFile && (
                <pre className="font-mono text-xs text-neutral-200 whitespace-pre-wrap leading-relaxed">
                  {activeFile.content}
                </pre>
              )}

              {/* PDF representation */}
              {artifact.fileType === 'pdf' && (
                <div className="max-w-2xl mx-auto bg-white text-neutral-900 rounded-xl p-6 sm:p-8 shadow-md font-sans">
                  <div className="border-b-2 border-blue-600 pb-3 mb-5">
                    <h1 className="text-xl sm:text-2xl font-bold text-blue-700">
                      {artifact.title || artifact.name}
                    </h1>
                    <p className="text-xs text-neutral-500 mt-1">Adi AI Document Preview</p>
                  </div>
                  <div className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-800">
                    {artifact.content}
                  </div>
                </div>
              )}

              {/* CSV table preview */}
              {artifact.fileType === 'csv' && artifact.content && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse border border-neutral-800 text-xs">
                    <tbody>
                      {parseCsv(artifact.content).map((row, rIdx) => (
                        <tr 
                          key={rIdx} 
                          className={rIdx === 0 ? 'bg-neutral-800/80 font-semibold text-blue-300' : 'border-t border-neutral-800/60 hover:bg-neutral-900/50'}
                        >
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="p-2 border-r border-neutral-800/60 last:border-r-0 whitespace-nowrap">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* SVG preview */}
              {artifact.fileType === 'svg' && activeTab === 'preview' && artifact.content && (
                <div className="flex items-center justify-center p-8 bg-neutral-900/50 rounded-xl border border-neutral-800">
                  <div 
                    className="max-w-full max-h-[400px]"
                    dangerouslySetInnerHTML={{ __html: artifact.content }}
                  />
                </div>
              )}

              {/* Code / Text / Markdown / JSON / SVG source */}
              {artifact.fileType !== 'zip' && artifact.fileType !== 'pdf' && artifact.fileType !== 'csv' && (
                <pre className="font-mono text-xs text-neutral-200 whitespace-pre-wrap leading-relaxed">
                  {artifact.content}
                </pre>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-neutral-800 bg-neutral-900/90 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-400">
          <div className="flex items-center gap-2">
            <span>Adi File Engine</span>
            <span>•</span>
            <span>100% Client & Server verified real file</span>
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg hover:bg-neutral-800 text-neutral-300 transition-colors"
            >
              Close
            </button>
            <DownloadButton 
              artifact={artifact} 
              className="w-full sm:w-auto"
              label={artifact.fileType === 'zip' ? `Download ${artifact.name}` : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
