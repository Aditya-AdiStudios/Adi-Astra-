/**
 * Adi AI - Real Multi-Source Publisher & Favicon Resolver System
 *
 * Implements ChatGPT-style publisher identity extraction, domain normalization,
 * and robust multi-tier favicon fallback handling.
 *
 * CRITICAL RULE:
 * The search engine / provider (e.g. Google) is NOT the publisher.
 * Every source must display its REAL publisher identity and favicon.
 * Missing favicons fallback to neutral globe/document icons, NEVER Google.
 */

import type { WebSource } from '../types';

export interface PublisherInfo {
  name: string;
  domain: string;
  rootDomain: string;
  iconUrl?: string;
  brandColor?: string;
}

// Known verified high-quality publisher brand icons and display names
export const KNOWN_PUBLISHERS: Record<string, { name: string; icon: string; brandColor?: string }> = {
  'wikipedia.org': {
    name: 'Wikipedia',
    icon: 'https://en.wikipedia.org/static/favicon/wikipedia.ico',
    brandColor: '#202122',
  },
  'youtube.com': {
    name: 'YouTube',
    icon: 'https://www.youtube.com/s/desktop/f1e7d2ce/img/favicon.ico',
    brandColor: '#FF0000',
  },
  'reddit.com': {
    name: 'Reddit',
    icon: 'https://www.redditstatic.com/shreddit/assets/favicon/192x192.png',
    brandColor: '#FF4500',
  },
  'reuters.com': {
    name: 'Reuters',
    icon: 'https://www.reuters.com/pf/resources/images/reuters/favicon/favicon.ico',
    brandColor: '#FF8000',
  },
  'github.com': {
    name: 'GitHub',
    icon: 'https://github.githubassets.com/favicons/favicon.svg',
    brandColor: '#24292F',
  },
  'developer.android.com': {
    name: 'Android Developers',
    icon: 'https://developer.android.com/static/images/brand/android-head_96.png',
    brandColor: '#3DDC84',
  },
  'stackoverflow.com': {
    name: 'Stack Overflow',
    icon: 'https://cdn.sstatic.net/Sites/stackoverflow/Img/favicon.ico',
    brandColor: '#F48024',
  },
  'nytimes.com': {
    name: 'The New York Times',
    icon: 'https://www.nytimes.com/vi-assets/static-assets/favicon-d2483f10ef68854f89c23806b97d1725.ico',
    brandColor: '#121212',
  },
  'bbc.com': {
    name: 'BBC',
    icon: 'https://static.files.bbci.co.uk/core/website/assets/static/sport/favicon.ico',
    brandColor: '#BB1919',
  },
  'cnn.com': {
    name: 'CNN',
    icon: 'https://www.cnn.com/media/sites/cnn/favicon.ico',
    brandColor: '#CC0000',
  },
  'bloomberg.com': {
    name: 'Bloomberg',
    icon: 'https://www.bloomberg.com/favicon.ico',
    brandColor: '#2800D7',
  },
  'theguardian.com': {
    name: 'The Guardian',
    icon: 'https://assets.guim.co.uk/images/favicons/fee5e2d638d1c35f6d501fa397e5333a/32x32.ico',
    brandColor: '#052962',
  },
  'wsj.com': {
    name: 'The Wall Street Journal',
    icon: 'https://www.wsj.com/favicon.ico',
    brandColor: '#002B49',
  },
  'forbes.com': {
    name: 'Forbes',
    icon: 'https://www.forbes.com/favicon.ico',
    brandColor: '#171717',
  },
  'techcrunch.com': {
    name: 'TechCrunch',
    icon: 'https://techcrunch.com/wp-content/uploads/2015/02/cropped-cropped-favicon-gradient.png?w=192',
    brandColor: '#0A9928',
  },
  'theverge.com': {
    name: 'The Verge',
    icon: 'https://cdn.vox-cdn.com/uploads/chorus_asset/file/7395359/ios-icon.0.png',
    brandColor: '#E2127A',
  },
  'wired.com': {
    name: 'Wired',
    icon: 'https://www.wired.com/favicon.ico',
    brandColor: '#000000',
  },
  'nature.com': {
    name: 'Nature',
    icon: 'https://www.nature.com/static/images/favicons/nature/favicon-32x32.png',
    brandColor: '#C40000',
  },
  'arxiv.org': {
    name: 'arXiv',
    icon: 'https://static.arxiv.org/static/browse/0.3.4/images/icons/favicon.ico',
    brandColor: '#B31B1B',
  },
  'kaggle.com': {
    name: 'Kaggle',
    icon: 'https://www.kaggle.com/static/images/favicon.ico',
    brandColor: '#20BEFF',
  },
  'huggingface.co': {
    name: 'Hugging Face',
    icon: 'https://huggingface.co/front/assets/huggingface_logo.svg',
    brandColor: '#FFD21E',
  },
  'openai.com': {
    name: 'OpenAI',
    icon: 'https://openai.com/favicon.ico',
    brandColor: '#10A37F',
  },
  'chatgpt.com': {
    name: 'ChatGPT',
    icon: 'https://chatgpt.com/favicon.ico',
    brandColor: '#74AA9C',
  },
  'anthropic.com': {
    name: 'Anthropic',
    icon: 'https://www.anthropic.com/favicon.ico',
    brandColor: '#D97706',
  },
  'microsoft.com': {
    name: 'Microsoft',
    icon: 'https://c.s-microsoft.com/favicon.ico',
    brandColor: '#00A4EF',
  },
  'apple.com': {
    name: 'Apple',
    icon: 'https://www.apple.com/favicon.ico',
    brandColor: '#333333',
  },
  'amazon.com': {
    name: 'Amazon',
    icon: 'https://www.amazon.com/favicon.ico',
    brandColor: '#FF9900',
  },
  'mozilla.org': {
    name: 'MDN Web Docs',
    icon: 'https://developer.mozilla.org/favicon-48x48.png',
    brandColor: '#83B0ED',
  },
  'npmjs.com': {
    name: 'npm',
    icon: 'https://static-production.npmjs.com/b0f1a831d6421e6b9c64222a30dae9d1.png',
    brandColor: '#CB3837',
  },
  'pypi.org': {
    name: 'PyPI',
    icon: 'https://pypi.org/static/images/favicon.6a7627d2.ico',
    brandColor: '#3775A9',
  },
  'w3schools.com': {
    name: 'W3Schools',
    icon: 'https://www.w3schools.com/favicon.ico',
    brandColor: '#04AA6D',
  },
  'geeksforgeeks.org': {
    name: 'GeeksforGeeks',
    icon: 'https://media.geeksforgeeks.org/wp-content/cdn-uploads/gfg_favicon.ico',
    brandColor: '#2F8D46',
  },
  'medium.com': {
    name: 'Medium',
    icon: 'https://miro.medium.com/v2/1*m-R_BkNGN1mflYACaN9scA.png',
    brandColor: '#000000',
  },
  'quora.com': {
    name: 'Quora',
    icon: 'https://www.quora.com/favicon.ico',
    brandColor: '#B92B27',
  },
  'x.com': {
    name: 'X',
    icon: 'https://abs.twimg.com/favicons/twitter.3.ico',
    brandColor: '#000000',
  },
  'twitter.com': {
    name: 'Twitter',
    icon: 'https://abs.twimg.com/favicons/twitter.3.ico',
    brandColor: '#1DA1F2',
  },
  'linkedin.com': {
    name: 'LinkedIn',
    icon: 'https://static.licdn.com/aero-v1/sc/h/al2o9zrvru7aqj8e1x2rzsrca',
    brandColor: '#0A66C2',
  },
  'nih.gov': {
    name: 'NIH',
    icon: 'https://www.nih.gov/sites/all/themes/nih/favicon.ico',
    brandColor: '#205493',
  },
  'who.int': {
    name: 'WHO',
    icon: 'https://www.who.int/favicon.ico',
    brandColor: '#008DC9',
  },
  'cdc.gov': {
    name: 'CDC',
    icon: 'https://www.cdc.gov/TemplatePackage/4.0/assets/imgs/favicon.ico',
    brandColor: '#005EA2',
  },
  'nasa.gov': {
    name: 'NASA',
    icon: 'https://www.nasa.gov/wp-content/themes/nasa/assets/images/nasa-logo.svg',
    brandColor: '#E03C31',
  },
  'britannica.com': {
    name: 'Britannica',
    icon: 'https://www.britannica.com/favicon.ico',
    brandColor: '#003366',
  },
  'investopedia.com': {
    name: 'Investopedia',
    icon: 'https://www.investopedia.com/favicon.ico',
    brandColor: '#003B5C',
  },
  'healthline.com': {
    name: 'Healthline',
    icon: 'https://www.healthline.com/favicon.ico',
    brandColor: '#008779',
  },
  'webmd.com': {
    name: 'WebMD',
    icon: 'https://www.webmd.com/favicon.ico',
    brandColor: '#004B87',
  },
  'coursera.org': {
    name: 'Coursera',
    icon: 'https://d3njjcbhbojbot.cloudfront.net/web/images/favicons/favicon-v2-32x32.png',
    brandColor: '#0056D2',
  },
  'khanacademy.org': {
    name: 'Khan Academy',
    icon: 'https://www.khanacademy.org/favicon.ico',
    brandColor: '#14BF96',
  },
  'google.com': {
    name: 'Google',
    icon: 'https://www.google.com/favicon.ico',
    brandColor: '#4285F4',
  },
};

// Subdomain overrides for major developer/documentation platforms
const SUBDOMAIN_PUBLISHERS: Record<string, { name: string; icon?: string }> = {
  'developer.android.com': {
    name: 'Android Developers',
    icon: 'https://developer.android.com/static/images/brand/android-head_96.png',
  },
  'docs.github.com': {
    name: 'GitHub Docs',
    icon: 'https://github.githubassets.com/favicons/favicon.svg',
  },
  'developer.mozilla.org': {
    name: 'MDN Web Docs',
    icon: 'https://developer.mozilla.org/favicon-48x48.png',
  },
  'support.google.com': {
    name: 'Google Support',
    icon: 'https://www.google.com/favicon.ico',
  },
  'cloud.google.com': {
    name: 'Google Cloud',
    icon: 'https://cloud.google.com/favicon.ico',
  },
  'news.ycombinator.com': {
    name: 'Hacker News',
    icon: 'https://news.ycombinator.com/favicon.ico',
  },
};

/**
 * Unwrap search redirect URLs from search engines and proxies
 * e.g., google.com/url?q=... or vertexaisearch redirects
 */
export function unwrapSearchRedirect(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const clean = rawUrl.trim();

  try {
    const parsed = new URL(clean);

    // 1. Google Search redirect: /url?q=https://... or ?url=https://...
    if (
      (parsed.hostname.includes('google.') || parsed.hostname.includes('googleusercontent.')) &&
      (parsed.searchParams.has('q') || parsed.searchParams.has('url'))
    ) {
      const target = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (target && target.startsWith('http')) {
        return target;
      }
    }

    // 2. Vertex AI Search Grounding Redirect
    if (parsed.hostname.includes('vertexaisearch') && clean.includes('grounding-api-redirect/')) {
      const parts = clean.split('grounding-api-redirect/');
      if (parts[1]) {
        const token = parts[1].split('?')[0];
        try {
          // Decode URL-safe base64
          const base64 = token.replace(/-/g, '+').replace(/_/g, '/');
          const decoded = atob(base64);
          // Search for nested http(s) URL in binary payload
          const match = decoded.match(/https?:\/\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;%=]+/);
          if (match && !match[0].includes('vertexaisearch') && !match[0].includes('google.com/search')) {
            return match[0];
          }
        } catch {
          // Ignore decode error and fall through
        }
      }
    }

    // 3. Generic ?url= or ?redirect= or ?dest= parameter
    for (const key of ['url', 'target', 'dest', 'redirect', 'link']) {
      if (parsed.searchParams.has(key)) {
        const val = parsed.searchParams.get(key);
        if (val && val.startsWith('http')) {
          return val;
        }
      }
    }
  } catch {
    // Malformed URL, return raw
  }

  return clean;
}

/**
 * Extract root domain from hostname or URL
 * Handles ccTLDs (.co.uk, .com.au, .gov.in) and language subdomains (en.wikipedia.org -> wikipedia.org)
 */
export function extractRootDomain(hostnameOrUrl: string): string {
  if (!hostnameOrUrl) return '';
  let host = hostnameOrUrl.trim().toLowerCase();

  // Strip protocol and path if provided full URL
  host = host.replace(/^https?:\/\//i, '').split('/')[0].split('?')[0].split(':')[0];
  // Strip www. and mobile subdomains
  host = host.replace(/^(www\d?|mobile|m)\./i, '');

  // Check known subdomain overrides first
  if (SUBDOMAIN_PUBLISHERS[host]) {
    return host;
  }

  // Handle known root domains
  for (const root of Object.keys(KNOWN_PUBLISHERS)) {
    if (host === root || host.endsWith('.' + root)) {
      return root;
    }
  }

  // Multi-part TLD suffixes
  const multiPartTlds = [
    'co.uk', 'gov.uk', 'org.uk', 'ac.uk',
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
    'co.nz', 'org.nz',
    'co.jp', 'ne.jp',
    'co.in', 'gov.in', 'nic.in', 'org.in',
    'com.br', 'com.sg', 'com.mx', 'co.za',
  ];

  for (const tld of multiPartTlds) {
    if (host.endsWith('.' + tld)) {
      const parts = host.slice(0, -(tld.length + 1)).split('.');
      const sld = parts[parts.length - 1];
      return sld ? `${sld}.${tld}` : host;
    }
  }

  const parts = host.split('.');
  if (parts.length >= 2) {
    return parts.slice(-2).join('.');
  }

  return host;
}

/**
 * Extract clean display domain (keeps developer.android.com, docs.github.com etc.)
 */
export function extractDisplayDomain(hostnameOrUrl: string): string {
  if (!hostnameOrUrl) return '';
  let host = hostnameOrUrl.trim().toLowerCase();
  host = host.replace(/^https?:\/\//i, '').split('/')[0].split('?')[0].split(':')[0];
  host = host.replace(/^(www\d?|m|mobile)\./i, '');

  if (SUBDOMAIN_PUBLISHERS[host]) {
    return host;
  }

  // Language subdomains normalization (e.g. en.wikipedia.org -> wikipedia.org, de.reuters.com -> reuters.com)
  if (/^[a-z]{2,3}\.(wikipedia\.org|reuters\.com|bbc\.com|nytimes\.com|cnn\.com)$/i.test(host)) {
    return host.split('.').slice(1).join('.');
  }

  return host;
}

/**
 * Determine a clean, human-readable publisher name from domain or page title
 */
export function getPublisherName(domain: string, rootDomain: string, rawTitle?: string): string {
  // Check subdomain override first
  if (SUBDOMAIN_PUBLISHERS[domain]) {
    return SUBDOMAIN_PUBLISHERS[domain].name;
  }

  // Check known publishers
  if (KNOWN_PUBLISHERS[rootDomain]) {
    return KNOWN_PUBLISHERS[rootDomain].name;
  }

  // Infer publisher from title if title has delimiter like "Title - Publisher" or "Title | Publisher"
  if (rawTitle && rawTitle.includes(' - ')) {
    const parts = rawTitle.split(' - ');
    const candidate = parts[parts.length - 1].trim();
    if (candidate.length >= 2 && candidate.length <= 30 && !candidate.toLowerCase().includes('http')) {
      return candidate;
    }
  }
  if (rawTitle && rawTitle.includes(' | ')) {
    const parts = rawTitle.split(' | ');
    const candidate = parts[parts.length - 1].trim();
    if (candidate.length >= 2 && candidate.length <= 30 && !candidate.toLowerCase().includes('http')) {
      return candidate;
    }
  }

  // Fallback: capitalize domain words (e.g. "techcrunch.com" -> "Techcrunch", "open-telemetry.io" -> "Open Telemetry")
  const mainPart = rootDomain.split('.')[0] || domain;
  return mainPart
    .split(/[-_.]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Strip tracking and analytics parameters from URL
 */
export function stripTrackingParameters(url: string): string {
  try {
    const parsed = new URL(url);
    const trackingKeys = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'gclid', 'fbclid', 'msclkid', 'twclid', 'ref', 'source',
      'ved', 'usg', 'sa', 'sig', 'feature', 'si', 'igshid',
    ];
    for (const key of trackingKeys) {
      parsed.searchParams.delete(key);
    }
    // Remove trailing slash on root-less paths
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * Comprehensive URL validator, unwrapper and metadata extractor
 */
export function validateAndCleanUrl(
  rawUrl: string,
  rawTitle?: string
): {
  url: string;
  domain: string;
  rootDomain: string;
  publisherName: string;
  cleanTitle: string;
} {
  const unwrapped = unwrapSearchRedirect(rawUrl);
  const cleanUrl = stripTrackingParameters(unwrapped);

  let domain = '';
  let rootDomain = '';

  try {
    const parsed = new URL(cleanUrl);
    domain = extractDisplayDomain(parsed.hostname);
    rootDomain = extractRootDomain(parsed.hostname);
  } catch {
    domain = extractDisplayDomain(cleanUrl);
    rootDomain = extractRootDomain(cleanUrl);
  }

  const publisherName = getPublisherName(domain, rootDomain, rawTitle);

  let cleanTitle = (rawTitle || '').trim();
  if (!cleanTitle) {
    cleanTitle = publisherName || domain;
  }

  return {
    url: cleanUrl,
    domain,
    rootDomain,
    publisherName,
    cleanTitle,
  };
}

/**
 * Returns an ordered list of favicon candidate URLs for a given domain/source
 *
 * CASCADE:
 * 1. Known high-res official publisher icon (e.g. Wikipedia SVG, YouTube, Reddit)
 * 2. Provided source.faviconUrl (if clean and not a mismatched google.com placeholder)
 * 3. DuckDuckGo icon: https://icons.duckduckgo.com/ip3/{domain}.ico
 * 4. Google S2 Favicon service for THAT domain: https://www.google.com/s2/favicons?domain={domain}&sz=128
 * 5. Direct domain favicon: https://{domain}/favicon.ico
 * 6. Neutral Globe fallback (NEVER Google logo!)
 */
export function getFaviconCandidates(
  domain: string,
  rootDomain: string,
  providedFavicon?: string
): string[] {
  const candidates: string[] = [];
  const cleanDomain = domain.toLowerCase().trim();
  const cleanRoot = rootDomain.toLowerCase().trim();

  // 1. Subdomain override icon (e.g. developer.android.com)
  if (SUBDOMAIN_PUBLISHERS[cleanDomain]?.icon) {
    candidates.push(SUBDOMAIN_PUBLISHERS[cleanDomain].icon!);
  }

  // 2. Known root publisher verified icon (Wikipedia, YouTube, Reddit, Reuters, etc.)
  if (KNOWN_PUBLISHERS[cleanRoot]?.icon) {
    candidates.push(KNOWN_PUBLISHERS[cleanRoot].icon);
  }

  // 3. Provided faviconUrl from API/search result (if not incorrectly hardcoded to google.com)
  if (providedFavicon && providedFavicon.trim().length > 0) {
    const isGoogleMismatch =
      cleanRoot !== 'google.com' &&
      (providedFavicon.includes('google.com/favicon.ico') ||
        providedFavicon.includes('domain=google.com'));

    if (!isGoogleMismatch) {
      candidates.push(providedFavicon.trim());
    }
  }

  // 4. DuckDuckGo public favicon service
  if (cleanDomain && cleanDomain !== 'google.com') {
    candidates.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(cleanDomain)}.ico`);
  }

  // 5. Google S2 Favicon resolver for this specific source website domain
  if (cleanDomain) {
    candidates.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=128`);
  }

  // 6. Direct website root favicon
  if (cleanDomain && !cleanDomain.includes('/')) {
    candidates.push(`https://${cleanDomain}/favicon.ico`);
  }

  // Remove duplicates while preserving order
  return Array.from(new Set(candidates));
}

/**
 * Standard getPublisherIcon pseudo-logic requested in specification:
 * Returns the primary icon URL or neutral fallback metadata
 */
export function getPublisherIcon(source: Partial<WebSource>): {
  iconUrl?: string;
  publisherName: string;
  domain: string;
  fallbackInitial: string;
} {
  const domain = extractDisplayDomain(source.domain || source.url || '');
  const rootDomain = extractRootDomain(source.url || source.domain || domain);
  const publisherName = source.publisherName || getPublisherName(domain, rootDomain, source.title);

  const candidates = getFaviconCandidates(domain, rootDomain, source.faviconUrl || source.favicon);
  const iconUrl = candidates.length > 0 ? candidates[0] : undefined;

  const fallbackInitial = publisherName.charAt(0).toUpperCase() || domain.charAt(0).toUpperCase() || 'S';

  return {
    iconUrl,
    publisherName,
    domain,
    fallbackInitial,
  };
}
