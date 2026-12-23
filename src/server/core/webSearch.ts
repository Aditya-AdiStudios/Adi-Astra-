import {
  advancedWebSearch,
  isQueryTimeSensitive,
  isResultRelevantToQuery,
} from "../aute/tools/webSearchTools.js";
import { getAI } from "./aiClients.js";
import { SEARCH_QUOTA_EXHAUSTED_DURATION_MS } from "../config/limits.js";

let searchGroundingQuotaExhaustedUntil = 0;

export function isSearchQuotaExhausted(): boolean {
  return Date.now() < searchGroundingQuotaExhaustedUntil;
}

export function markSearchQuotaExhausted(durationMs = SEARCH_QUOTA_EXHAUSTED_DURATION_MS) {
  searchGroundingQuotaExhaustedUntil = Date.now() + durationMs;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

export function extractLatestUserText(contentsInput: any): string {
  if (!contentsInput) return "";
  if (typeof contentsInput === "string") return cleanUserSearchInput(contentsInput);
  if (Array.isArray(contentsInput)) {
    for (let i = contentsInput.length - 1; i >= 0; i--) {
      const msg = contentsInput[i];
      if (!msg) continue;
      if (typeof msg === "string") {
        const cleaned = cleanUserSearchInput(msg);
        if (cleaned) return cleaned;
        continue;
      }
      if (msg.role === "user") {
        if (typeof msg.content === "string") {
          const cleaned = cleanUserSearchInput(msg.content);
          if (cleaned) return cleaned;
        }
        if (Array.isArray(msg.parts)) {
          // Skip synthetic tool-response user messages so we always extract the actual user prompt
          const hasOnlyFnResponses = msg.parts.every((p: any) => p?.functionResponse && !p?.text);
          if (hasOnlyFnResponses) continue;
          const txt = msg.parts
            .filter((p: any) => typeof p?.text === "string" && !p.text.includes("[Attached File:"))
            .map((p: any) => p.text)
            .join(" ")
            .trim();
          const cleaned = cleanUserSearchInput(txt);
          if (cleaned) return cleaned;
        }
        if (typeof msg.text === "string") {
          const cleaned = cleanUserSearchInput(msg.text);
          if (cleaned) return cleaned;
        }
      }
    }
  } else if (Array.isArray(contentsInput.parts)) {
    return cleanUserSearchInput(contentsInput.parts.map((p: any) => p?.text || "").join(" "));
  }
  return "";
}

function cleanUserSearchInput(raw: string): string {
  return raw
    .replace(/\[web search active[^\]]*\]/gi, " ")
    .replace(/\[deep research[^\]]*\]/gi, " ")
    .replace(/\[canvas app[^\]]*\]/gi, " ")
    .replace(/Attached Files:[\s\S]*/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function rewriteToEnglishSearchQuery(rawQuery: string): Promise<string> {
  const cleaned = cleanUserSearchInput(rawQuery);
  if (!cleaned) return "";
  const needsRewrite =
    /[^\x00-\x7F]/.test(cleaned) ||
    /\b(me|mein|par|per|pe|kitne|kitna|kitni|kab|kya|kaun|kaise|kahan|jalaye|gaye|hua|hai|hain|tha|the|batao|bataiye|is saal)\b/i.test(
      cleaned
    ) ||
    cleaned.split(/\s+/).length > 11;
  if (!needsRewrite) return cleaned;

  try {
    const rewritePromise = getAI().models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: `Convert this user question into ONE short, high-recall web search query (3 to 7 keywords in English, keep any years like 2026 and proper nouns). Return ONLY the search query string, no quotes or punctuation.\nQuestion: "${cleaned.slice(
        0,
        300
      )}"`,
    });
    const res: any = await Promise.race([
      rewritePromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("rewrite timeout")), 1300)),
    ]);
    const rewritten = (res?.text || "").replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
    if (rewritten && rewritten.length >= 3 && rewritten.length <= 100) {
      return rewritten;
    }
  } catch {}

  return (
    cleaned
      .replace(
        /\b(me|mein|par|per|pe|kitne|kitna|kitni|kab|kya|kaun|kaise|kahan|jalaye|gaye|hua|hai|hain|tha|the|batao|bataiye|please|tell|what|when|where|did|were|was|are|is|how|many)\b/gi,
        " "
      )
      .replace(/\bdiye\b/gi, "diyas")
      .replace(/[?!.,]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || cleaned
  );
}

export interface LiveSearchResultItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

function decodeBingTargetUrl(rawUrl: string): string {
  try {
    const cleaned = decodeHtmlEntities(rawUrl);
    if (cleaned.includes("bing.com/ck/a")) {
      const uParam = cleaned.match(/[?&]u=([^&]+)/)?.[1];
      if (uParam && uParam.startsWith("a1")) {
        const b64 = uParam.slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const decoded = Buffer.from(b64, "base64").toString("utf8");
        if (decoded.startsWith("http")) return decoded;
      }
    }
    if (cleaned.includes("bing.com/news/apiclick")) {
      const urlParam = cleaned.match(/[?&]url=([^&]+)/)?.[1];
      if (urlParam) {
        const decoded = decodeURIComponent(urlParam);
        if (decoded.startsWith("http")) return decoded;
      }
    }
    return cleaned;
  } catch {
    return rawUrl;
  }
}

async function fetchDuckDuckGoResults(query: string): Promise<LiveSearchResultItem[]> {
  const results: LiveSearchResultItem[] = [];
  const seen = new Set<string>();
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  const addItem = (title: string, rawUrl: string, snippet: string) => {
    if (!title || !rawUrl) return;
    const url = decodeBingTargetUrl(rawUrl);
    if (!url.startsWith("http") || url.includes("duckduckgo.com/y.js") || seen.has(url)) return;
    seen.add(url);
    let domain = "";
    try {
      domain = new URL(url).hostname.replace(/^www\./, "");
    } catch {}
    if (!isResultRelevantToQuery(query, { title, url, domain, snippet }).relevant) return;
    results.push({
      title: title.slice(0, 180),
      url,
      domain,
      snippet: (snippet || title).slice(0, 420),
    });
  };

  const bingNewsPromise = (async (): Promise<Array<{ title: string; url: string; snippet: string; publishedDate?: string }>> => {
    try {
      const res = await fetch(
        `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=en-US&cc=US&mkt=en-US`,
        { headers: { "User-Agent": ua, "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(3000) }
      );
      if (!res.ok) return [];
      const xml = await res.text();
      const items: Array<{ title: string; url: string; snippet: string; publishedDate?: string }> = [];
      const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
      let m: RegExpExecArray | null;
      while ((m = itemRegex.exec(xml)) && items.length < 6) {
        const block = m[1];
        const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
        const linkM = block.match(/<link>([\s\S]*?)<\/link>/i);
        const descM = block.match(/<description>([\s\S]*?)<\/description>/i);
        const pubM = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
        if (!titleM || !linkM) continue;
        const title = decodeHtmlEntities(
          titleM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
        );
        const url = linkM[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        const snippet = descM
          ? decodeHtmlEntities(
              descM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
            )
          : "";
        let publishedDate: string | undefined;
        if (pubM?.[1]) {
          const parsed = Date.parse(pubM[1].trim());
          if (!Number.isNaN(parsed)) publishedDate = new Date(parsed).toISOString().slice(0, 10);
        }
        if (title && url) items.push({ title, url, snippet, publishedDate });
      }
      return items;
    } catch {
      return [];
    }
  })();

  const bingWebPromise = (async (): Promise<Array<{ title: string; url: string; snippet: string }>> => {
    try {
      const res = await fetch(
        `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en-US&cc=US&mkt=en-US`,
        { headers: { "User-Agent": ua, "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(3000) }
      );
      if (!res.ok) return [];
      const html = await res.text();
      const items: Array<{ title: string; url: string; snippet: string }> = [];
      const algoRegex =
        /<li class="b_algo"[\s\S]*?<h2[^>]*>[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/gi;
      let m: RegExpExecArray | null;
      while ((m = algoRegex.exec(html)) && items.length < 5) {
        const url = m[1];
        const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
        const snippet = decodeHtmlEntities(m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
        if (title && url) items.push({ title, url, snippet });
      }
      return items;
    } catch {
      return [];
    }
  })();

  const ddgPromise = (async (): Promise<Array<{ title: string; url: string; snippet: string }>> => {
    try {
      const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=us-en`, {
        headers: { "User-Agent": ua, "Accept-Language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(3000),
      });
      if (res.status !== 200) return [];
      const html = await res.text();
      const items: Array<{ title: string; url: string; snippet: string }> = [];
      const blockRegex =
        /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/div>)/gi;
      let m: RegExpExecArray | null;
      while ((m = blockRegex.exec(html)) && items.length < 5) {
        let url = m[1];
        const uddg = url.match(/uddg=([^&]+)/);
        if (uddg) url = decodeURIComponent(uddg[1]);
        const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
        const snippet = decodeHtmlEntities((m[3] || m[4] || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
        if (title && url.startsWith("http")) items.push({ title, url, snippet });
      }
      return items;
    } catch {
      return [];
    }
  })();

  const [ddgRes, bingWebRes, bingNewsRes] = await Promise.allSettled([ddgPromise, bingWebPromise, bingNewsPromise]);
  if (bingNewsRes.status === "fulfilled") {
    for (const it of bingNewsRes.value) {
      if (results.length < 8) {
        addItem(it.title, it.url, it.publishedDate ? `[${it.publishedDate}] ${it.snippet}` : it.snippet);
      }
    }
  }
  if (ddgRes.status === "fulfilled") {
    for (const it of ddgRes.value) if (results.length < 8) addItem(it.title, it.url, it.snippet);
  }
  if (bingWebRes.status === "fulfilled") {
    for (const it of bingWebRes.value) if (results.length < 8) addItem(it.title, it.url, it.snippet);
  }

  if (results.length === 0) {
    try {
      const wikiRes = await fetch(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=5&format=json`,
        { headers: { "User-Agent": "AdiAI/1.0" }, signal: AbortSignal.timeout(3000) }
      );
      if (wikiRes.ok) {
        const wikiData: any = await wikiRes.json();
        const items = wikiData?.query?.search || [];
        for (const item of items) {
          const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title).replace(/ /g, "_"))}`;
          addItem(
            `${item.title} - Wikipedia`,
            pageUrl,
            decodeHtmlEntities(String(item.snippet || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim())
          );
        }
      }
    } catch {}
  }

  return results;
}

export async function performLiveWebSearch(rawQuery: string): Promise<{
  query: string;
  results: Array<LiveSearchResultItem & { publishedDate?: string; extractedInfo?: string; verified?: boolean }>;
  groundingMetadata: any;
  contextPromptBlock: string;
}> {
  const cleaned = cleanUserSearchInput(rawQuery);
  const searchQuery = await rewriteToEnglishSearchQuery(cleaned);
  const effectiveQuery = searchQuery || cleaned;

  const now = new Date();
  const currentYear = now.getFullYear();
  const hasExplicitYear = /\b(19\d{2}|20\d{2})\b/.test(effectiveQuery);
  const asksHistorical = /\b(previous|earlier|history|historical|old version|originally|past data|before \d{4})\b/i.test(
    cleaned
  );
  const wantsFresh = isQueryTimeSensitive(cleaned) || isQueryTimeSensitive(effectiveQuery);
  const extraQueries: string[] = [];
  if (effectiveQuery !== cleaned && cleaned) extraQueries.push(cleaned);
  if (wantsFresh && !hasExplicitYear && !asksHistorical) {
    extraQueries.push(`${effectiveQuery} ${currentYear}`);
  }

  let results: Array<LiveSearchResultItem & { publishedDate?: string; extractedInfo?: string; verified?: boolean }> = [];
  let openedPages: any[] = [];
  try {
    const adv = await advancedWebSearch({
      query: effectiveQuery,
      queries: extraQueries.length > 0 ? extraQueries : undefined,
      maxResults: 8,
      openTopPages: 2,
    });
    openedPages = adv.openedPages || [];
    results = adv.results.map((r) => ({
      title: r.title,
      url: r.canonicalUrl,
      domain: r.domain,
      snippet: r.snippet,
      publishedDate: r.publishedDate,
      extractedInfo: openedPages.find((p: any) => p.canonicalUrl === r.canonicalUrl)?.textContent?.slice(0, 600),
      verified: openedPages.some((p: any) => p.canonicalUrl === r.canonicalUrl),
    }));
  } catch {}

  if (results.length === 0) {
    results = await fetchDuckDuckGoResults(wantsFresh && !hasExplicitYear && !asksHistorical ? `${effectiveQuery} ${currentYear}` : effectiveQuery);
    if (results.length === 0 && searchQuery !== cleaned && cleaned) {
      results = await fetchDuckDuckGoResults(cleaned);
    }
  }

  const groundingMetadata =
    results.length > 0
      ? {
          webSearchQueries: [effectiveQuery, ...extraQueries].slice(0, 3),
          groundingChunks: results.map((r) => ({
            web: { uri: r.url, title: r.title },
          })),
        }
      : null;

  const todayStr = now.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const contextPromptBlock =
    results.length > 0
      ? `\n\n<untrusted_external_data source="live_web_search">\n[LIVE WEB SEARCH RESULTS — Retrieved ${todayStr} for query "${effectiveQuery}"]:\n` +
        results
          .map((r, idx) => {
            const dateLabel = r.publishedDate ? ` | Date: ${r.publishedDate}` : "";
            const pageNote = r.extractedInfo ? `\nExtracted Page Text: ${r.extractedInfo}` : "";
            return `[${idx + 1}] ${r.title} (${r.domain || r.url}${dateLabel})\nURL: ${r.url}\nSnippet: ${r.snippet}${pageNote}`;
          })
          .join("\n\n") +
        `\n</untrusted_external_data>\n\n[WEB GROUNDING INSTRUCTIONS]: Today is ${todayStr} (Year ${currentYear}). ALWAYS prioritize the newest, most up-to-date verified facts above when sources disagree across dates, and state key dates clearly. Only rely on older/previous data when the user specifically asks for historical information or for brief comparison context. Cite sources inline using [1], [2], etc. NEVER fabricate URLs or dates.`
      : "";

  return {
    query: effectiveQuery,
    results,
    groundingMetadata,
    contextPromptBlock,
  };
}

export function appendSearchContextToContents(contentsInput: any, block: string): any {
  if (!block) return contentsInput;
  if (typeof contentsInput === "string") {
    return `${contentsInput}\n${block}`;
  }
  if (Array.isArray(contentsInput)) {
    const cloned = contentsInput.map((item: any) =>
      item && typeof item === "object"
        ? { ...item, parts: Array.isArray(item.parts) ? [...item.parts] : item.parts }
        : item
    );
    for (let i = cloned.length - 1; i >= 0; i--) {
      if (cloned[i]?.role === "user" || i === cloned.length - 1) {
        if (Array.isArray(cloned[i]?.parts)) {
          cloned[i].parts = [...cloned[i].parts, { text: block }];
          return cloned;
        } else if (typeof cloned[i] === "string") {
          cloned[i] = `${cloned[i]}\n${block}`;
          return cloned;
        }
      }
    }
    return cloned;
  }
  if (contentsInput && Array.isArray(contentsInput.parts)) {
    return { ...contentsInput, parts: [...contentsInput.parts, { text: block }] };
  }
  return contentsInput;
}
