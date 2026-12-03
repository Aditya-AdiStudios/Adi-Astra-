import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { ExternalLink, X, Check, Copy, AlertCircle, Globe } from 'lucide-react';
import { WebSource } from '../types';
import { SourceFavicon } from './SourceAvatarStack';
import { extractRootDomain, getPublisherName } from '../utils/sourceResolver';

interface SourcesModalProps {
  isOpen: boolean;
  onClose: () => void;
  sources: WebSource[];
  highlightedIndex?: number;
}

export const SourcesModal: React.FC<SourcesModalProps> = ({
  isOpen,
  onClose,
  sources,
  highlightedIndex,
}) => {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleCopy = (e: React.MouseEvent, url: string) => {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 2000);
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Web Sources"
        className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4"
      >
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
        />

        {/* Modal / Bottom Sheet */}
        <motion.div
          initial={{ y: '100%', opacity: 0.5 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ type: 'spring', damping: 28, stiffness: 300 }}
          className="relative w-full sm:max-w-xl max-h-[85vh] sm:max-h-[80vh] flex flex-col bg-premium-surface border border-premium-border/80 rounded-t-[24px] sm:rounded-2xl shadow-2xl overflow-hidden z-10"
        >
          {/* Mobile swipe/grab handle */}
          <div className="sm:hidden pt-3 pb-1 flex justify-center">
            <div className="w-10 h-1 bg-zinc-500/40 rounded-full" />
          </div>

          {/* Header */}
          <div className="px-5 py-4 border-b border-premium-border/60 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-6 h-6 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
                <Globe className="w-3.5 h-3.5 text-blue-400" />
              </div>
              <h3 className="font-semibold text-base text-premium-text">
                Sources
              </h3>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                {sources.length}
              </span>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 text-premium-text-dim hover:text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors cursor-pointer"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Sources List */}
          <div className="p-4 sm:p-5 overflow-y-auto space-y-3 custom-scrollbar flex-1">
            {sources.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center text-premium-text-dim">
                <AlertCircle className="w-8 h-8 mb-2 text-zinc-400" />
                <p className="text-sm font-medium">No web sources detected.</p>
              </div>
            ) : (
              sources.map((source, idx) => {
                const actualIdx = source.sourceIndex || source.index || idx + 1;
                return (
                  <SourceCard
                    key={`modal-source-${source.id || source.url || 'src'}-${idx}`}
                    source={source}
                    index={actualIdx}
                    isHighlighted={highlightedIndex === actualIdx}
                    onCopy={handleCopy}
                    copiedUrl={copiedUrl}
                  />
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="p-3.5 sm:p-4 border-t border-premium-border/60 bg-premium-surface/60 flex items-center justify-between text-xs text-premium-text-dim">
            <span>Verified web results from search</span>
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-premium-border/40 hover:bg-premium-border text-premium-text font-medium transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
};

interface SourceCardProps {
  source: WebSource;
  index: number;
  isHighlighted: boolean;
  onCopy: (e: React.MouseEvent, url: string) => void;
  copiedUrl: string | null;
}

const SourceCard: React.FC<SourceCardProps> = ({
  source,
  index,
  isHighlighted,
  onCopy,
  copiedUrl,
}) => {
  const root = extractRootDomain(source.domain || source.url || '');
  const publisherName = source.publisherName || getPublisherName(source.domain, root, source.title);

  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`group relative block p-3.5 sm:p-4 rounded-xl border transition-all duration-200 cursor-pointer ${
        isHighlighted
          ? 'bg-blue-500/10 border-blue-500 shadow-[0_0_18px_rgba(59,130,246,0.18)] ring-1 ring-blue-500/50'
          : 'bg-premium-dark/30 hover:bg-premium-surface border-premium-border/80 hover:border-blue-500/40 hover:shadow-sm'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        {/* Left: Publisher Favicon + Publisher Name + Domain */}
        <div className="flex items-center gap-2.5 min-w-0">
          <SourceFavicon
            domain={source.domain}
            url={source.url}
            faviconUrl={source.faviconUrl || source.favicon}
            title={publisherName}
            size={22}
            className="w-5.5 h-5.5 shrink-0"
          />
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-premium-text group-hover:text-blue-400 transition-colors truncate">
                {publisherName}
              </span>
              <span className="text-[10px] font-bold text-premium-text-dim/60 bg-premium-border/40 px-1.5 py-0.2 rounded shrink-0">
                {index}
              </span>
            </div>
            <span className="text-[11px] text-premium-text-dim group-hover:text-premium-text-dim/90 transition-colors truncate">
              {source.domain}
            </span>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={(e) => onCopy(e, source.url)}
            title={copiedUrl === source.url ? 'Copied URL!' : 'Copy link'}
            className="p-1.5 text-premium-text-dim hover:text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors cursor-pointer"
          >
            {copiedUrl === source.url ? (
              <Check className="w-3.5 h-3.5 text-green-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <div className="p-1.5 text-premium-text-dim group-hover:text-blue-400 transition-colors">
            <ExternalLink className="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
          </div>
        </div>
      </div>

      {/* Title */}
      <div className="flex items-start justify-between gap-2 mt-2.5">
        <h4 className="text-sm font-medium text-premium-text group-hover:text-blue-400 transition-colors line-clamp-2 leading-snug">
          {source.title || source.domain}
        </h4>
        <div className="flex items-center gap-1.5 shrink-0">
          {source.verified && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Check className="w-2.5 h-2.5" />
              Verified
            </span>
          )}
          {source.publishedDate && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-premium-border/30 text-premium-text-dim border border-premium-border/40">
              {source.publishedDate}
            </span>
          )}
        </div>
      </div>

      {/* Snippet / Extracted Info */}
      {(source.extractedInfo || source.snippet) && (
        <p className="text-xs text-premium-text-dim line-clamp-3 mt-1.5 leading-relaxed bg-black/10 dark:bg-white/5 p-2 rounded-lg border border-white/5">
          {source.extractedInfo || source.snippet}
        </p>
      )}
    </a>
  );
};
