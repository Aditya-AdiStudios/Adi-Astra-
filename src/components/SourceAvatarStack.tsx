import React, { useState, useMemo } from 'react';
import { Globe, FileText } from 'lucide-react';
import { WebSource } from '../types';
import {
  extractRootDomain,
  extractDisplayDomain,
  getPublisherName,
  getFaviconCandidates,
} from '../utils/sourceResolver';

interface SourceFaviconProps {
  domain?: string;
  url?: string;
  faviconUrl?: string;
  className?: string;
  size?: number;
  alt?: string;
  title?: string;
}

/**
 * Robust multi-tier publisher favicon component.
 *
 * CASCADE:
 * 1. Known official publisher icon (Wikipedia, YouTube, Reddit, Reuters, GitHub, etc.)
 * 2. Provided source.faviconUrl (if clean & not a Google placeholder)
 * 3. DuckDuckGo public favicon service
 * 4. Google S2 service for THAT specific domain
 * 5. Direct domain /favicon.ico
 * 6. Fallback: Neutral Globe / Document icon. NEVER Google logo!
 */
export const SourceFavicon: React.FC<SourceFaviconProps> = ({
  domain = '',
  url = '',
  faviconUrl,
  className = 'w-5 h-5',
  size = 20,
  alt = '',
  title,
}) => {
  const [errorStep, setErrorStep] = useState<number>(0);

  const displayDomain = useMemo(() => {
    return extractDisplayDomain(domain || url || '');
  }, [domain, url]);

  const rootDomain = useMemo(() => {
    return extractRootDomain(domain || url || displayDomain);
  }, [domain, url, displayDomain]);

  const publisherName = useMemo(() => {
    return getPublisherName(displayDomain, rootDomain, title);
  }, [displayDomain, rootDomain, title]);

  const candidateUrls = useMemo(() => {
    return getFaviconCandidates(displayDomain, rootDomain, faviconUrl);
  }, [displayDomain, rootDomain, faviconUrl]);

  const currentSrc = errorStep < candidateUrls.length ? candidateUrls[errorStep] : null;

  // If all candidate URLs failed or none available: show neutral globe / document fallback (NEVER Google)
  if (!currentSrc || errorStep >= candidateUrls.length) {
    const initial = publisherName.charAt(0).toUpperCase() || displayDomain.charAt(0).toUpperCase();

    return (
      <div
        className={`relative flex items-center justify-center rounded-full bg-zinc-800 text-zinc-300 ring-1 ring-white/15 shadow-xs shrink-0 select-none overflow-hidden ${className}`}
        style={{ width: size, height: size }}
        title={publisherName || displayDomain || 'Web Source'}
      >
        {initial && initial !== 'S' ? (
          <span className="text-[10px] font-bold font-mono leading-none text-zinc-200">
            {initial}
          </span>
        ) : (
          <Globe className="w-3 h-3 text-zinc-400 shrink-0" strokeWidth={2} />
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative flex items-center justify-center rounded-full overflow-hidden bg-white/95 dark:bg-zinc-800 ring-1 ring-black/10 dark:ring-white/20 shadow-xs shrink-0 p-0.5 ${className}`}
      style={{ width: size, height: size }}
      title={publisherName || displayDomain || 'Web Source'}
    >
      <img
        src={currentSrc}
        alt={alt || publisherName || displayDomain}
        className="w-full h-full object-contain rounded-full"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setErrorStep((prev) => prev + 1)}
      />
    </div>
  );
};

interface SourceAvatarStackProps {
  sources: WebSource[];
  onClick: () => void;
  maxAvatars?: number;
  className?: string;
}

/**
 * Modern ChatGPT-style dynamic publisher avatar stack button.
 *
 * Displays:
 * [site1] [site2] [site3] [+2] Sources · N
 *
 * - Deduplicates publisher icons so the same publisher is not repeated
 * - Total count N represents actual relevant sources
 * - Avatars represent unique publishers
 */
export const SourceAvatarStack: React.FC<SourceAvatarStackProps> = ({
  sources,
  onClick,
  maxAvatars = 3,
  className = '',
}) => {
  if (!sources || sources.length === 0) return null;

  // Deduplicate sources by unique root domain / publisher identity
  const uniquePublisherSources: WebSource[] = [];
  const seenPublishers = new Set<string>();

  for (const src of sources) {
    const root = extractRootDomain(src.domain || src.url || '');
    const key = root || (src.domain || '').toLowerCase().replace(/^www\./i, '');
    if (!key) continue;

    if (!seenPublishers.has(key)) {
      seenPublishers.add(key);
      uniquePublisherSources.push(src);
    }
  }

  // Number of unique publishers
  const totalUniquePublishers = uniquePublisherSources.length;
  // Sliced list of unique publisher sources to display
  const displayedSources = uniquePublisherSources.slice(0, maxAvatars);
  // Remaining unique publishers count (e.g. +2)
  const remainingUniqueCount = totalUniquePublishers - displayedSources.length;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium text-premium-text bg-premium-surface/90 hover:bg-premium-surface border border-premium-border/80 hover:border-blue-500/50 hover:shadow-md transition-all duration-150 active:scale-95 shadow-xs shrink-0 max-w-full cursor-pointer select-none ${className}`}
      title={`View ${sources.length} web sources from ${totalUniquePublishers} ${totalUniquePublishers === 1 ? 'publisher' : 'publishers'}`}
    >
      {/* Overlapping unique publisher favicon stack */}
      <div className="flex items-center -space-x-1.5 shrink-0 pl-0.5">
        {displayedSources.map((source, idx) => {
          // Stagger z-index so leftmost icon overlaps cleanly
          const zIndex = displayedSources.length + 2 - idx;
          const root = extractRootDomain(source.domain || source.url || '');
          const pubName = source.publisherName || getPublisherName(source.domain, root, source.title);

          return (
            <div
              key={`pub-avatar-${source.id || root || source.domain || idx}`}
              className="relative transition-transform duration-150 group-hover:scale-105"
              style={{ zIndex }}
            >
              <SourceFavicon
                domain={source.domain}
                url={source.url}
                faviconUrl={source.faviconUrl || source.favicon}
                title={pubName}
                size={20}
                className="w-5 h-5 ring-1.5 ring-premium-surface dark:ring-zinc-900"
              />
            </div>
          );
        })}

        {/* Overflow +N badge for extra unique publishers */}
        {remainingUniqueCount > 0 && (
          <div
            className="relative flex items-center justify-center rounded-full bg-zinc-800 text-zinc-300 font-semibold text-[10px] w-5 h-5 ring-1.5 ring-premium-surface dark:ring-zinc-900 shadow-xs shrink-0 z-0 transition-transform duration-150 group-hover:scale-105"
            title={`${remainingUniqueCount} more unique publishers`}
          >
            +{remainingUniqueCount}
          </div>
        )}
      </div>

      {/* Label: Sources · N */}
      <span className="text-[12px] font-medium text-premium-text-dim group-hover:text-premium-text transition-colors flex items-center gap-1">
        <span>Sources</span>
        <span className="text-[11px] text-premium-text-dim/70">·</span>
        <span className="text-[11px] font-semibold text-blue-400 group-hover:text-blue-300">
          {sources.length}
        </span>
      </span>
    </button>
  );
};
