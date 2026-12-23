import { safeFetch } from "../../security/ssrfGuard.js";
import type { AuteToolDefinition, AuteToolHandlerResult } from "../../../types/aute.js";

export interface ExtractedWebPage {
  url: string;
  canonicalUrl: string;
  title: string;
  domain: string;
  publisherName: string;
  faviconUrl: string;
  publishedDate?: string;
  description?: string;
  textContent: string;
  headings: string[];
  wordCount: number;
  contentType: string;
}

export interface SearchHit {
  title: string;
  url: string;
  canonicalUrl: string;
  domain: string;
  publisherName: string;
  faviconUrl: string;
  snippet: string;
  publishedDate?: string;
  relevanceScore: number;
  engine: string;
}

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "ref",
]);

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    let serialized = parsed.toString();
    if (parsed.pathname !== "/" && serialized.endsWith("/")) {
      serialized = serialized.slice(0, -1);
    }
    return serialized;
  } catch {
    return rawUrl.trim();
  }
}

export function extractDomainInfo(rawUrl: string): {
  domain: string;
  publisherName: string;
  faviconUrl: string;
} {
  try {
    const parsed = new URL(rawUrl);
    const domain = parsed.hostname.replace(/^www\./i, "");
    const rootPart = domain.split(".").slice(-2, -1)[0] || domain.split(".")[0] || domain;
    const publisherName = rootPart.charAt(0).toUpperCase() + rootPart.slice(1);
    return {
      domain,
      publisherName,
      faviconUrl: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`,
    };
  } catch {
    return {
      domain: "web",
      publisherName: "Web",
      faviconUrl: "",
    };
  }
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCharCode(code) : _;
    });
}

function normalizeDateString(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const lower = trimmed.toLowerCase();
  const now = Date.now();
  // Relative timestamp parsing (e.g., "2 hours ago", "3 days ago", "yesterday")
  if (/\bjust now|moments? ago\b/.test(lower)) {
    return new Date(now).toISOString().slice(0, 10);
  }
  if (/\byesterday\b/.test(lower)) {
    return new Date(now - 86_400_000).toISOString().slice(0, 10);
  }
  const relMatch = lower.match(/\b(\d+)\s*(min|minute|hr|hour|day|week|month|year)s?\s+ago\b/);
  if (relMatch) {
    const amount = Number(relMatch[1]);
    const unit = relMatch[2];
    const msPerUnit =
      unit.startsWith("min") ? 60_000 :
      unit.startsWith("h") ? 3_600_000 :
      unit === "day" ? 86_400_000 :
      unit === "week" ? 7 * 86_400_000 :
      unit === "month" ? 30 * 86_400_000 :
      365 * 86_400_000;
    if (Number.isFinite(amount) && amount >= 0) {
      return new Date(now - amount * msPerUnit).toISOString().slice(0, 10);
    }
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  const isoMatch = trimmed.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const monthDayYear = trimmed.match(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b/i);
  if (monthDayYear) {
    const p2 = Date.parse(monthDayYear[1]);
    if (!Number.isNaN(p2)) return new Date(p2).toISOString().slice(0, 10);
  }
  return undefined;
}

function isHistoricalQuery(query: string): boolean {
  const lower = query.toLowerCase();
  const currentYear = new Date().getFullYear();
  const yearMatches = lower.match(/\b(19\d{2}|20\d{2})\b/g) || [];
  if (yearMatches.some((y) => Number(y) < currentYear)) {
    // Only treat as historical if it doesn't also ask for "latest", "current", or "compare with now"
    if (!/\b(latest|current|now|today|compare|vs|update|since)\b/i.test(lower)) {
      return true;
    }
  }
  return /\b(previous|earlier|history|historical|old version|originally|back in|past data|before \d{4})\b/i.test(lower);
}

const SEARCH_STOPWORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her", "was", "one",
  "our", "out", "has", "have", "been", "were", "what", "when", "where", "which", "who", "whom",
  "why", "how", "does", "did", "doing", "done", "from", "with", "that", "this", "these", "those",
  "there", "their", "them", "they", "then", "than", "into", "onto", "upon", "over", "under",
  "about", "above", "below", "between", "after", "before", "during", "through", "again", "very",
  "just", "more", "most", "some", "such", "only", "also", "will", "would", "could", "should",
  "shall", "may", "might", "must", "need", "tell", "give", "show", "find", "make", "know",
  "think", "want", "please", "explain", "describe", "daily", "ever", "even", "here", "found",
  "really", "actually", "currently", "latest", "today", "now", "new", "news", "year", "time",
  "things", "thing", "info", "information", "details", "detail", "data", "using", "used", "use",
]);

const GENERIC_HOMEPAGE_DOMAINS = new Set([
  "canva.com", "youtube.com", "m.youtube.com", "facebook.com", "m.facebook.com",
  "instagram.com", "tiktok.com", "twitter.com", "x.com", "pinterest.com",
  "linkedin.com", "google.com", "bing.com", "yahoo.com", "reddit.com",
  "amazon.com", "apple.com", "microsoft.com", "wikipedia.org",
]);

const NON_LATIN_SCRIPT_RX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\u0900-\u097f\u0600-\u06ff\u0400-\u04ff\u0e00-\u0e7f]/;
const CJK_CHAR_RX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

function normalizeKeywordToken(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith("ation")) w = w.slice(0, -5);
  else if (w.length > 4 && w.endsWith("tion")) w = w.slice(0, -4);
  else if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && w.endsWith("es")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

export function extractQueryKeywords(query: string): string[] {
  const cleaned = String(query || "").toLowerCase();
  const rawTokens = cleaned.match(/[a-z0-9]{2,}/g) || [];
  const unique = new Set<string>();
  for (const tok of rawTokens) {
    if (tok.length < 3 && !/^\d{2,}$/.test(tok)) continue;
    if (/^(19|20)\d{2}$/.test(tok)) continue; // year alone must not pass relevance
    if (SEARCH_STOPWORDS.has(tok)) continue;
    const stem = normalizeKeywordToken(tok);
    if (stem.length >= 3 && !SEARCH_STOPWORDS.has(stem)) {
      unique.add(stem);
    }
  }
  return Array.from(unique);
}

export function isQueryTimeSensitive(query: string): boolean {
  const lower = String(query || "").toLowerCase();
  if (isHistoricalQuery(lower)) return false;
  if (/\b(202[5-9]|203\d)\b/.test(lower)) return true;
  return /\b(latest|current|currently|today|tonight|now|right now|recent|recently|news|breaking|update|updated|price|cost|stock|share|rate|exchange|weather|forecast|temperature|aqi|score|match|live|standings|winner|champion|award|oscar|nobel|election|vote|result|release|released|launch|launched|upcoming|schedule|when is|ceo|president|prime minister|governor|coach|captain|net worth|population|ranking|best|top|trending|new version|patch|changelog|outage|down|still alive|married|died)\b/i.test(
    lower
  );
}

export function isResultRelevantToQuery(
  query: string,
  hit: { title: string; url: string; domain?: string; snippet?: string }
): { relevant: boolean; overlapScore: number } {
  const rawQuery = String(query || "").trim();
  if (!rawQuery) return { relevant: true, overlapScore: 0 };

  const title = String(hit.title || "");
  const snippet = String(hit.snippet || "");
  const urlStr = String(hit.url || "");
  let domain = String(hit.domain || "").toLowerCase().replace(/^www\./, "");
  let pathname = "/";
  try {
    const u = new URL(urlStr);
    if (!domain) domain = u.hostname.toLowerCase().replace(/^www\./, "");
    pathname = u.pathname || "/";
  } catch {}

  const queryLower = rawQuery.toLowerCase();
  const queryHasNonLatin = NON_LATIN_SCRIPT_RX.test(rawQuery);

  // 1) Block mismatched CJK/foreign-script results when the user asked in English/Latin
  if (!queryHasNonLatin) {
    const cjkInTitle = (title.match(CJK_CHAR_RX) || []).length;
    const cjkInSnippet = (snippet.match(CJK_CHAR_RX) || []).length;
    if (cjkInTitle >= 2 || (cjkInTitle >= 1 && title.length <= 24) || cjkInSnippet >= 8) {
      return { relevant: false, overlapScore: 0 };
    }
    // Also reject regional Chinese/Taiwan TLDs unless user asked for them
    if (/\.(tw|cn|hk|jp|kr)$/i.test(domain) && !/\b(taiwan|china|hong kong|japan|korea)\b/i.test(queryLower)) {
      return { relevant: false, overlapScore: 0 };
    }
  }

  // 2) Block generic bare homepages (e.g. canva.com/, youtube.com/) unless explicitly requested
  const domainBrand = domain.split(".").slice(-2, -1)[0] || domain;
  const isBareHome = pathname === "/" || pathname === "" || /^\/(home|index\.html?|en|zh-tw|zh-cn)\/?$/i.test(pathname);
  if (isBareHome && GENERIC_HOMEPAGE_DOMAINS.has(domain) && !queryLower.includes(domainBrand)) {
    return { relevant: false, overlapScore: 0 };
  }

  // 3) Check genuine keyword overlap between query and title/snippet/url path
  const keywords = extractQueryKeywords(rawQuery);
  if (keywords.length === 0) {
    return { relevant: true, overlapScore: 10 };
  }

  const titleLower = title.toLowerCase();
  const snippetLower = snippet.toLowerCase();
  const pathLower = decodeURIComponent(pathname).toLowerCase().replace(/[-_/]+/g, " ");
  const hayTitle = `${titleLower} ${pathLower}`;
  const hayAll = `${titleLower} ${snippetLower} ${pathLower}`;

  let titleHits = 0;
  let totalHits = 0;
  for (const kw of keywords) {
    const inTitle = hayTitle.includes(kw);
    const inAny = inTitle || hayAll.includes(kw);
    if (inTitle) titleHits++;
    if (inAny) totalHits++;
  }

  const ratio = totalHits / keywords.length;
  let relevant = false;
  if (keywords.length === 1) {
    relevant = totalHits === 1;
  } else if (keywords.length === 2) {
    relevant = totalHits >= 2 || (titleHits >= 1 && totalHits >= 1);
  } else if (keywords.length <= 4) {
    relevant = totalHits >= 2 || (titleHits >= 1 && ratio >= 0.34);
  } else {
    relevant = totalHits >= 2 && (ratio >= 0.3 || titleHits >= 1);
  }

  if (!relevant) {
    return { relevant: false, overlapScore: 0 };
  }

  const overlapScore = Math.min(80, Math.round(titleHits * 20 + (totalHits - titleHits) * 10 + ratio * 22));
  return { relevant: true, overlapScore };
}

function computeFreshnessBonus(publishedDate: string | undefined, engine: string, preferFresh: boolean): number {
  if (!preferFresh) return 0;
  let bonus = 0;
  if (engine === "bing_news") bonus += 12;
  if (engine === "wikipedia") bonus -= 4;

  if (!publishedDate) return bonus;
  const ts = Date.parse(publishedDate);
  if (Number.isNaN(ts)) return bonus;
  const ageDays = (Date.now() - ts) / 86_400_000;
  if (ageDays < -1) return bonus; // ignore nonsensical far-future dates
  if (ageDays <= 3) return bonus + 34;
  if (ageDays <= 14) return bonus + 26;
  if (ageDays <= 45) return bonus + 20;
  if (ageDays <= 180) return bonus + 12;
  if (ageDays <= 365) return bonus + 6;
  if (ageDays > 730) return bonus - 14;
  if (ageDays > 365) return bonus - 5;
  return bonus;
}

export function parseHtmlToExtractedPage(rawUrl: string, html: string, contentType = "text/html"): ExtractedWebPage {
  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
  const resolvedCanonical = canonicalMatch?.[1]
    ? canonicalizeUrl(new URL(canonicalMatch[1], rawUrl).toString())
    : canonicalizeUrl(rawUrl);

  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtmlEntities((titleMatch?.[1] || rawUrl).replace(/\s+/g, " ").trim());

  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const description = descMatch?.[1]
    ? decodeHtmlEntities(descMatch[1].replace(/\s+/g, " ").trim())
    : undefined;

  const dateCandidates: string[] = [];
  const metaDatePatterns = [
    /<meta[^>]+property=["']article:modified_time["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:updated_time["'][^>]+content=["']([^"']+)["']/i,
    /"dateModified"\s*:\s*"([^"]+)"/i,
    /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']pubdate["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']publish_date["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']date["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+itemprop=["']datePublished["'][^>]+content=["']([^"']+)["']/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
  ];
  for (const rx of metaDatePatterns) {
    const m = html.match(rx);
    if (m?.[1]) dateCandidates.push(m[1]);
  }
  const normalizedDates = dateCandidates
    .map(normalizeDateString)
    .filter((d): d is string => Boolean(d))
    .sort()
    .reverse();
  const publishedDate = normalizedDates[0];

  // Extract headings before stripping tags
  const headings: string[] = [];
  const headingRx = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRx.exec(html)) !== null && headings.length < 20) {
    const clean = decodeHtmlEntities(hm[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    if (clean && clean.length > 2) headings.push(clean);
  }

  // Strip non-content HTML sections
  const bodyHtml = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<t[dh][^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");

  const lines = decodeHtmlEntities(bodyHtml)
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l) => l.length > 0);

  const dedupedLines: string[] = [];
  for (const line of lines) {
    if (dedupedLines[dedupedLines.length - 1] !== line) {
      dedupedLines.push(line);
    }
  }

  const textContent = dedupedLines.join("\n").slice(0, 14000);
  const wordCount = textContent ? textContent.split(/\s+/).length : 0;
  const domInfo = extractDomainInfo(resolvedCanonical);

  return {
    url: rawUrl,
    canonicalUrl: resolvedCanonical,
    title,
    domain: domInfo.domain,
    publisherName: domInfo.publisherName,
    faviconUrl: domInfo.faviconUrl,
    publishedDate,
    description,
    textContent,
    headings,
    wordCount,
    contentType,
  };
}

export async function openWebpage(
  url: string,
  options?: { timeoutMs?: number; allowLocalhostForTest?: boolean }
): Promise<ExtractedWebPage> {
  const timeoutMs = options?.timeoutMs ?? 12_000;
  const fetchFn = options?.allowLocalhostForTest ? fetch : safeFetch;
  const res = await fetchFn(url, {
    timeoutMs,
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; AdiAI/2.0; +https://adi.ai)",
      Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8",
    },
  } as any);

  if (!res.ok) {
    throw new Error(`Website returned HTTP ${res.status} (${res.statusText || "error"})`);
  }

  const contentType = (res.headers.get("content-type") || "text/html").toLowerCase();
  const isTextLike =
    contentType.includes("text/") ||
    contentType.includes("html") ||
    contentType.includes("json") ||
    contentType.includes("xml");
  if (!isTextLike) {
    throw new Error(`Unsupported binary content-type "${contentType}" for web reading.`);
  }

  const rawBody = (await res.text()).slice(0, 1_500_000);
  const finalUrl = res.url || url;

  if (contentType.includes("html")) {
    return parseHtmlToExtractedPage(finalUrl, rawBody, contentType);
  }

  const canonical = canonicalizeUrl(finalUrl);
  const domInfo = extractDomainInfo(canonical);
  return {
    url: finalUrl,
    canonicalUrl: canonical,
    title: canonical,
    domain: domInfo.domain,
    publisherName: domInfo.publisherName,
    faviconUrl: domInfo.faviconUrl,
    textContent: rawBody.slice(0, 14000),
    headings: [],
    wordCount: rawBody.split(/\s+/).length,
    contentType,
  };
}

async function searchDuckDuckGoHtml(query: string): Promise<SearchHit[]> {
  const results: SearchHit[] = [];
  const res = await safeFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=us-en`, {
    timeoutMs: 9000,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!res.ok) return results;
  const html = await res.text();
  const blocks = html.split(/class="result__a"/);

  for (let i = 1; i < blocks.length && results.length < 10; i++) {
    const chunk = blocks[i];
    const hrefMatch = chunk.match(/href="([^"]+)"/);
    const titleMatch = chunk.match(/>([\s\S]*?)<\/a>/);
    const snippetMatch = chunk.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/);
    if (!hrefMatch || !titleMatch) continue;

    let actualUrl = decodeHtmlEntities(hrefMatch[1]);
    if (actualUrl.includes("uddg=")) {
      try {
        const parsed = new URL(actualUrl.startsWith("//") ? "https:" + actualUrl : actualUrl);
        const uddg = parsed.searchParams.get("uddg");
        if (uddg) actualUrl = uddg;
      } catch {}
    } else if (actualUrl.startsWith("//")) {
      actualUrl = "https:" + actualUrl;
    }
    if (!/^https?:\/\//i.test(actualUrl)) continue;

    const cleanTitle = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "")).trim();
    const cleanSnippet = snippetMatch
      ? decodeHtmlEntities(snippetMatch[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()
      : "";
    if (!cleanTitle) continue;

    const canonical = canonicalizeUrl(actualUrl);
    const domInfo = extractDomainInfo(canonical);
    const snippetDate = normalizeDateString(cleanSnippet);

    results.push({
      title: cleanTitle,
      url: actualUrl,
      canonicalUrl: canonical,
      domain: domInfo.domain,
      publisherName: domInfo.publisherName,
      faviconUrl: domInfo.faviconUrl,
      snippet: cleanSnippet,
      publishedDate: snippetDate,
      relevanceScore: Math.max(10, 100 - results.length * 7),
      engine: "duckduckgo",
    });
  }
  return results;
}

async function searchBingRss(query: string): Promise<SearchHit[]> {
  const results: SearchHit[] = [];
  const res = await safeFetch(
    `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss&setlang=en-US&cc=US&mkt=en-US`,
    {
      timeoutMs: 8000,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; AdiAI/2.0)",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }
  );
  if (!res.ok) return results;
  const xml = await res.text();
  const itemRx = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRx.exec(xml)) !== null && results.length < 8) {
    const item = m[1];
    const titleM = item.match(/<title>([\s\S]*?)<\/title>/i);
    const linkM = item.match(/<link>([\s\S]*?)<\/link>/i);
    const descM = item.match(/<description>([\s\S]*?)<\/description>/i);
    const pubDateM = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    if (!titleM || !linkM) continue;

    const url = decodeHtmlEntities(linkM[1].trim());
    if (!/^https?:\/\//i.test(url)) continue;
    const title = decodeHtmlEntities(titleM[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
    const snippet = descM
      ? decodeHtmlEntities(descM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").trim())
      : "";
    const canonical = canonicalizeUrl(url);
    const domInfo = extractDomainInfo(canonical);
    results.push({
      title,
      url,
      canonicalUrl: canonical,
      domain: domInfo.domain,
      publisherName: domInfo.publisherName,
      faviconUrl: domInfo.faviconUrl,
      snippet,
      publishedDate: normalizeDateString(pubDateM?.[1]),
      relevanceScore: Math.max(10, 95 - results.length * 7),
      engine: "bing_rss",
    });
  }
  return results;
}

async function searchWikipedia(query: string): Promise<SearchHit[]> {
  const results: SearchHit[] = [];
  const res = await safeFetch(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&utf8=&format=json&srlimit=3`,
    { timeoutMs: 7000 }
  );
  if (!res.ok) return results;
  const json = (await res.json()) as any;
  const hits = json?.query?.search || [];
  for (const h of hits) {
    const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
      String(h.title || "").replace(/\s+/g, "_")
    )}`;
    const domInfo = extractDomainInfo(pageUrl);
    results.push({
      title: `${h.title} — Wikipedia`,
      url: pageUrl,
      canonicalUrl: canonicalizeUrl(pageUrl),
      domain: domInfo.domain,
      publisherName: "Wikipedia",
      faviconUrl: domInfo.faviconUrl,
      snippet: decodeHtmlEntities(String(h.snippet || "").replace(/<[^>]+>/g, "")),
      publishedDate: normalizeDateString(h.timestamp),
      relevanceScore: 72,
      engine: "wikipedia",
    });
  }
  return results;
}

async function searchBingNewsRss(query: string): Promise<SearchHit[]> {
  const results: SearchHit[] = [];
  const res = await safeFetch(
    `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=en-US&cc=US&mkt=en-US`,
    {
      timeoutMs: 7000,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; AdiAI/2.0)",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }
  );
  if (!res.ok) return results;
  const xml = await res.text();
  const itemRx = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRx.exec(xml)) !== null && results.length < 8) {
    const item = m[1];
    const titleM = item.match(/<title>([\s\S]*?)<\/title>/i);
    const linkM = item.match(/<link>([\s\S]*?)<\/link>/i);
    const descM = item.match(/<description>([\s\S]*?)<\/description>/i);
    const pubDateM = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    if (!titleM || !linkM) continue;

    let url = decodeHtmlEntities(linkM[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
    if (url.includes("bing.com/news/apiclick")) {
      const target = url.match(/[?&]url=([^&]+)/)?.[1];
      if (target) {
        try {
          url = decodeURIComponent(target);
        } catch {}
      }
    }
    if (!/^https?:\/\//i.test(url)) continue;
    const title = decodeHtmlEntities(titleM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").trim());
    const snippet = descM
      ? decodeHtmlEntities(descM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").trim())
      : "";
    const canonical = canonicalizeUrl(url);
    const domInfo = extractDomainInfo(canonical);
    results.push({
      title,
      url,
      canonicalUrl: canonical,
      domain: domInfo.domain,
      publisherName: domInfo.publisherName,
      faviconUrl: domInfo.faviconUrl,
      snippet,
      publishedDate: normalizeDateString(pubDateM?.[1]) || normalizeDateString(snippet),
      relevanceScore: Math.max(15, 102 - results.length * 6),
      engine: "bing_news",
    });
  }
  return results;
}

export function buildPlannedQueries(primaryQuery: string, extraQueries?: string[]): string[] {
  const set = new Set<string>();
  const cleanPrimary = String(primaryQuery || "").trim();
  if (cleanPrimary) set.add(cleanPrimary);
  for (const q of extraQueries || []) {
    const t = String(q || "").trim();
    if (t) set.add(t);
  }
  return Array.from(set).slice(0, 4);
}

export async function advancedWebSearch(params: {
  query: string;
  queries?: string[];
  maxResults?: number;
  openTopPages?: number;
}): Promise<{
  queriesExecuted: string[];
  results: SearchHit[];
  openedPages: ExtractedWebPage[];
}> {
  const maxResults = Math.min(Math.max(1, params.maxResults ?? 8), 15);
  const openTopPages = Math.min(Math.max(0, params.openTopPages ?? 0), 4);
  const preferFresh = isQueryTimeSensitive(params.query);
  const queriesExecuted = buildPlannedQueries(params.query, params.queries);

  const rawBuckets = await Promise.all(
    queriesExecuted.map(async (q) => {
      const tasks: Promise<SearchHit[]>[] = [
        searchDuckDuckGoHtml(q),
        searchBingRss(q),
        searchWikipedia(q),
      ];
      if (preferFresh) {
        tasks.push(searchBingNewsRss(q));
      }
      const settled = await Promise.allSettled(tasks);
      const combined: SearchHit[] = [];
      for (const s of settled) {
        if (s.status === "fulfilled") combined.push(...s.value);
      }
      return combined;
    })
  );

  // Deduplicate & rank across engines + multi-query frequency + strict relevance filtering
  const mergedMap = new Map<string, SearchHit>();
  for (const list of rawBuckets) {
    for (const hit of list) {
      const rel = isResultRelevantToQuery(params.query, hit);
      if (!rel.relevant) continue;
      const existing = mergedMap.get(hit.canonicalUrl);
      if (!existing) {
        mergedMap.set(hit.canonicalUrl, {
          ...hit,
          relevanceScore: hit.relevanceScore * 0.45 + rel.overlapScore,
        });
      } else {
        existing.relevanceScore = Math.min(180, existing.relevanceScore + 14);
        if (hit.publishedDate && (!existing.publishedDate || hit.publishedDate > existing.publishedDate)) {
          existing.publishedDate = hit.publishedDate;
        }
        if (hit.engine === "bing_news") {
          existing.engine = "bing_news";
        }
        if (hit.snippet.length > existing.snippet.length) {
          existing.snippet = hit.snippet;
        }
      }
    }
  }

  const ranked = Array.from(mergedMap.values())
    .map((hit) => ({
      ...hit,
      relevanceScore: hit.relevanceScore + computeFreshnessBonus(hit.publishedDate, hit.engine, preferFresh),
    }))
    .sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
      const ad = a.publishedDate || "";
      const bd = b.publishedDate || "";
      return bd.localeCompare(ad);
    })
    .slice(0, maxResults);

  const openedPages: ExtractedWebPage[] = [];
  if (openTopPages > 0 && ranked.length > 0) {
    const candidates = ranked.slice(0, openTopPages);
    const fetched = await Promise.allSettled(
      candidates.map((hit) => openWebpage(hit.canonicalUrl, { timeoutMs: 9000 }))
    );
    for (let i = 0; i < fetched.length; i++) {
      const outcome = fetched[i];
      if (outcome.status === "fulfilled") {
        openedPages.push(outcome.value);
        if (outcome.value.publishedDate && !candidates[i].publishedDate) {
          candidates[i].publishedDate = outcome.value.publishedDate;
        }
      }
    }
  }

  return {
    queriesExecuted,
    results: ranked,
    openedPages,
  };
}

export function createWebSearchTools(): AuteToolDefinition[] {
  const webSearchTool: AuteToolDefinition = {
    id: "web_search",
    name: "web_search",
    displayName: "Advanced Web Search",
    description:
      "Search the live web for real-time facts using the user's CURRENT/LATEST question only (never search for older turns from chat history). Requires a non-empty `query` string.",
    category: "web",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Required non-empty search query derived strictly from the user's latest/current question.",
          minLength: 2,
        },
        queries: {
          type: "array",
          items: { type: "string" },
          description: "Optional additional search queries strictly for the user's latest/current question.",
        },
        maxResults: { type: "integer", minimum: 1, maximum: 15, default: 8 },
        openTopPages: {
          type: "integer",
          minimum: 0,
          maximum: 4,
          default: 0,
          description: "Optionally fetch & read top N pages directly",
        },
      },
      required: ["query"],
    },
    requiredPermissions: ["web:search"],
    authRequirement: "none",
    timeoutMs: 25_000,
    retryPolicy: { maxRetries: 2, initialDelayMs: 400, backoffMultiplier: 2 },
    errorHandling: { strategy: "retry" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["search", "latest", "news", "current", "price", "compare", "web", "lookup", "verify"],
    handler: async (args): Promise<AuteToolHandlerResult> => {
      const primaryQuery = String(args.query || "").trim();
      if (primaryQuery.length < 2) {
        return {
          success: false,
          error: "A non-empty search query matching the user's current question is required.",
          errorCode: "INVALID_QUERY",
          retryable: false,
        };
      }
      const searchOut = await advancedWebSearch({
        query: primaryQuery,
        queries: Array.isArray(args.queries) ? args.queries : undefined,
        maxResults: args.maxResults,
        openTopPages: args.openTopPages,
      });

      if (searchOut.results.length === 0) {
        return {
          success: false,
          error: "Live web search returned no accessible results for this query.",
          errorCode: "NO_WEB_RESULTS",
          retryable: true,
        };
      }

      return {
        success: true,
        untrustedExternal: true,
        data: {
          queriesExecuted: searchOut.queriesExecuted,
          results: searchOut.results.map((r, idx) => ({
            citationIndex: idx + 1,
            title: r.title,
            url: r.canonicalUrl,
            domain: r.domain,
            publisherName: r.publisherName,
            publishedDate: r.publishedDate || null,
            snippet: r.snippet,
          })),
          openedPages: searchOut.openedPages.map((p) => ({
            url: p.canonicalUrl,
            title: p.title,
            publishedDate: p.publishedDate || null,
            headings: p.headings.slice(0, 8),
            excerpt: p.textContent.slice(0, 2800),
          })),
        },
        sources: searchOut.results.map((r) => ({
          title: r.title,
          url: r.canonicalUrl,
          snippet: r.snippet,
          publishedDate: r.publishedDate,
          publisherName: r.publisherName,
          faviconUrl: r.faviconUrl,
          extractedInfo: searchOut.openedPages
            .find((p) => p.canonicalUrl === r.canonicalUrl)
            ?.textContent.slice(0, 400),
          verified: searchOut.openedPages.some((p) => p.canonicalUrl === r.canonicalUrl),
        })),
      };
    },
  };

  const openWebpageTool: AuteToolDefinition = {
    id: "open_webpage",
    name: "open_webpage",
    displayName: "Open & Read Website",
    description:
      "Open a public HTTP(S) URL safely with SSRF protection, extract clean article text, headings, tables, metadata, and publication date.",
    category: "web",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public http:// or https:// webpage URL to read", minLength: 8 },
      },
      required: ["url"],
    },
    requiredPermissions: ["web:fetch"],
    authRequirement: "none",
    timeoutMs: 16_000,
    retryPolicy: { maxRetries: 1, initialDelayMs: 400, backoffMultiplier: 2 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["open url", "read website", "webpage", "article", "http", "https", "fetch page"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const page = await openWebpage(String(args.url), {
        timeoutMs: 12_000,
        allowLocalhostForTest: Boolean(ctx.allowLocalhostTest),
      });
      return {
        success: true,
        untrustedExternal: true,
        data: {
          url: page.canonicalUrl,
          title: page.title,
          domain: page.domain,
          publisherName: page.publisherName,
          publishedDate: page.publishedDate || null,
          description: page.description || null,
          headings: page.headings,
          wordCount: page.wordCount,
          content: page.textContent,
        },
        sources: [
          {
            title: page.title,
            url: page.canonicalUrl,
            snippet: page.description || page.textContent.slice(0, 220),
            publishedDate: page.publishedDate,
            publisherName: page.publisherName,
            faviconUrl: page.faviconUrl,
            extractedInfo: page.textContent.slice(0, 500),
            verified: true,
          },
        ],
      };
    },
  };

  return [webSearchTool, openWebpageTool];
}
