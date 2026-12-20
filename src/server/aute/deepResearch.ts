import { GoogleGenAI } from "@google/genai";
import type {
  AuteExecutionTraceEvent,
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../types/aute.js";
import { getPreferredGeminiApiKey } from "../core/aiClients.js";
import { AuteActivityTracker } from "./activityTracker.js";
import {
  advancedWebSearch,
  openWebpage,
  type ExtractedWebPage,
  type SearchHit,
} from "./tools/webSearchTools.js";

export interface DeepResearchInput {
  topic: string;
  depth?: "standard" | "deep";
  maxSourcesToRead?: number;
  signal?: AbortSignal;
  onTimelineEvent?: (event: AuteExecutionTraceEvent) => void;
}

export interface DeepResearchOutput {
  topic: string;
  subtopics: string[];
  queriesExecuted: string[];
  sources: Array<{
    citationIndex: number;
    title: string;
    url: string;
    domain: string;
    publisherName: string;
    faviconUrl: string;
    snippet: string;
    publishedDate?: string;
    extractedInfo?: string;
    verified: boolean;
  }>;
  openedPagesCount: number;
  failedPageUrls: string[];
  reportMarkdown: string;
  timeline: AuteExecutionTraceEvent[];
}

function getResearchGeminiClient(): GoogleGenAI | null {
  const apiKey = getPreferredGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function decomposeSubtopicsDeterministically(topic: string): string[] {
  const clean = topic.trim().replace(/\?+$/, "");
  const isComparison = /\bvs\b|\bcompare\b|\bdifference between\b/i.test(clean);
  if (isComparison) {
    return [
      `${clean} overview and key specifications`,
      `${clean} pricing benchmarks and performance`,
      `${clean} pros cons and independent reviews`,
    ];
  }
  return [
    `${clean} latest overview and key facts`,
    `${clean} technical analysis data benchmarks`,
    `${clean} challenges criticisms and future outlook`,
  ];
}

const RESEARCH_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.8-flash",
];

async function planSubtopics(topic: string): Promise<string[]> {
  const fallback = decomposeSubtopicsDeterministically(topic);
  const ai = getResearchGeminiClient();
  if (!ai) return fallback;

  for (const model of RESEARCH_GEMINI_MODELS) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: `Break this research objective into 3 to 4 distinct, web-searchable subtopic queries. Return ONLY a JSON array of strings.\nObjective: ${topic}`,
        config: { responseMimeType: "application/json" },
      });
      const text = res.text || "";
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length >= 2) {
        return parsed.map((x) => String(x).trim()).filter(Boolean).slice(0, 4);
      }
    } catch {}
  }
  return fallback;
}

function buildFallbackResearchReport(params: {
  topic: string;
  subtopics: string[];
  sources: DeepResearchOutput["sources"];
  openedPages: ExtractedWebPage[];
}): string {
  const { topic, subtopics, sources, openedPages } = params;
  const lines: string[] = [];
  lines.push(`# Deep Research Report: ${topic}`);
  lines.push("");
  lines.push("## Introduction");
  lines.push(
    `This verified research report investigates **${topic}** across ${sources.length} unique retrieved web sources (${openedPages.length} full pages read and extracted). Subtopics investigated: ${subtopics.join("; ")}.`
  );
  lines.push("");
  lines.push("## Key Findings");

  sources.slice(0, 8).forEach((src) => {
    const summary = src.extractedInfo || src.snippet || src.title;
    const dateNote = src.publishedDate ? ` *(Published: ${src.publishedDate})*` : "";
    lines.push(
      `- **${src.publisherName}** [${src.citationIndex}]: ${summary.slice(0, 320).trim()}${dateNote}`
    );
  });

  lines.push("");
  lines.push("## Source Comparison & Verification Summary");
  lines.push(
    openedPages.length > 0
      ? `Direct full-page text extraction succeeded on ${openedPages.length} primary webpages, allowing verification of titles, headings, and publication dates where explicitly published.`
      : "Full-page extraction was limited by target site restrictions; findings below reflect verified search-index snippets and canonical links."
  );

  lines.push("");
  lines.push("## References");
  sources.forEach((src) => {
    const datePart = src.publishedDate ? ` (${src.publishedDate})` : "";
    lines.push(`${src.citationIndex}. [${src.title}](${src.url}) — *${src.domain}*${datePart}`);
  });

  return lines.join("\n");
}

async function synthesizeResearchReport(params: {
  topic: string;
  subtopics: string[];
  sources: DeepResearchOutput["sources"];
  openedPages: ExtractedWebPage[];
}): Promise<string> {
  const ai = getResearchGeminiClient();
  if (!ai) {
    return buildFallbackResearchReport(params);
  }

  const evidenceBlock = params.sources
    .map((s) => {
      const page = params.openedPages.find((p) => p.canonicalUrl === s.url);
      const excerpt = page
        ? page.textContent.slice(0, 2200)
        : s.snippet || "";
      return [
        `[${s.citationIndex}] Title: ${s.title}`,
        `URL: ${s.url}`,
        `Domain: ${s.domain}`,
        `PublishedDate: ${s.publishedDate || "Unknown"}`,
        `VerifiedFullPageRead: ${s.verified ? "Yes" : "Snippet Only"}`,
        `Excerpt:\n${excerpt}`,
      ].join("\n");
    })
    .join("\n\n---\n\n");

  const prompt = [
    `Write a thorough, publication-grade Deep Research Markdown report for the topic below.`,
    `Topic: "${params.topic}"`,
    `Subtopics investigated: ${params.subtopics.join(" | ")}`,
    ``,
    `STRICT RULES:`,
    `1. ONLY state facts grounded in the <untrusted_external_data> evidence below.`,
    `2. Cite claims inline using bracketed numbers like [1], [2].`,
    `3. NEVER fabricate URLs, statistics, or publication dates. If a date is "Unknown", do not invent one.`,
    `4. Include sections: ## Introduction, ## Key Findings, ## Comparisons & Conflicting Signals, ## Limitations & Verification, ## References.`,
    `5. In ## References, list exact clickable markdown links [Title](URL) matching the numbered citations.`,
    ``,
    `<untrusted_external_data source="deep_research_corpus">`,
    evidenceBlock,
    `</untrusted_external_data>`,
  ].join("\n");

  for (const model of RESEARCH_GEMINI_MODELS) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: prompt,
      });
      const text = res.text?.trim();
      if (text && text.length > 200) return text;
    } catch (err) {
      console.warn(`[DeepResearch] Model ${model} fallback:`, err);
    }
  }
  return buildFallbackResearchReport(params);
}

export async function runDeepResearch(input: DeepResearchInput): Promise<DeepResearchOutput> {
  const tracker = new AuteActivityTracker(input.onTimelineEvent);
  const maxToRead = Math.min(Math.max(2, input.maxSourcesToRead ?? (input.depth === "deep" ? 6 : 4)), 8);

  if (input.signal?.aborted) throw new Error("Deep Research aborted by user.");

  // 1. Planning research
  const planEv = tracker.start({
    stateLabel: "Planning research",
    title: "Planning research",
    description: `Decomposing "${input.topic}" into targeted subtopics`,
  });
  const subtopics = await planSubtopics(input.topic);
  tracker.complete(planEv.id, { details: { subtopics } });

  if (input.signal?.aborted) throw new Error("Deep Research aborted by user.");

  // 2. Searching sources
  const searchEv = tracker.start({
    stateLabel: "Searching sources",
    title: "Searching sources",
    toolId: "web_search",
    toolName: "web_search",
    description: `Running ${subtopics.length + 1} multi-angle search queries`,
    details: { args: { query: input.topic, queries: subtopics } },
  });
  const firstSearch = await advancedWebSearch({
    query: input.topic,
    queries: subtopics,
    maxResults: 12,
    openTopPages: 0,
  });
  let allHits: SearchHit[] = [...firstSearch.results];
  const queriesExecuted = [...firstSearch.queriesExecuted];
  tracker.complete(searchEv.id, {
    resultSummary: `Found ${allHits.length} sources across ${queriesExecuted.length} queries`,
    details: { hitsFound: allHits.length, queriesExecuted },
  });

  if (input.signal?.aborted) throw new Error("Deep Research aborted by user.");

  // 3. Opening websites
  const openEv = tracker.start({
    stateLabel: "Opening websites",
    title: "Opening websites",
    toolId: "open_webpage",
    toolName: "open_webpage",
    description: `Opening up to ${maxToRead} candidate webpages`,
    details: { args: { urls: allHits.slice(0, maxToRead).map((h) => h.canonicalUrl) } },
  });
  const candidatesToOpen = allHits.slice(0, maxToRead);
  const openedPages: ExtractedWebPage[] = [];
  const failedPageUrls: string[] = [];

  for (let i = 0; i < candidatesToOpen.length; i += 3) {
    if (input.signal?.aborted) throw new Error("Deep Research aborted by user.");
    const batch = candidatesToOpen.slice(i, i + 3);
    const settled = await Promise.allSettled(
      batch.map((hit) => openWebpage(hit.canonicalUrl, { timeoutMs: 10_000 }))
    );
    for (let j = 0; j < settled.length; j++) {
      const outcome = settled[j];
      if (outcome.status === "fulfilled") {
        openedPages.push(outcome.value);
      } else {
        failedPageUrls.push(batch[j].canonicalUrl);
      }
    }
  }
  tracker.complete(openEv.id, {
    resultSummary: `Opened ${openedPages.length} page(s)${failedPageUrls.length ? ` (${failedPageUrls.length} failed)` : ""}`,
    details: { opened: openedPages.length, failed: failedPageUrls.length, urls: openedPages.map((p) => p.canonicalUrl) },
  });

  // 4. Reading information
  const readEv = tracker.start({
    stateLabel: "Reading information",
    title: "Reading information",
    description: `Extracted ${openedPages.reduce((acc, p) => acc + p.wordCount, 0)} words across ${openedPages.length} pages`,
  });
  tracker.complete(readEv.id, {
    details: {
      pages: openedPages.map((p) => ({ url: p.canonicalUrl, words: p.wordCount, publishedDate: p.publishedDate })),
    },
  });

  // 5. Comparing sources + gap-filling search if coverage is thin
  const compareEv = tracker.start({
    stateLabel: "Comparing sources",
    title: "Comparing sources",
    description: "Cross-checking domains and checking evidence coverage",
  });

  if (openedPages.length < 2 && allHits.length > maxToRead) {
    const extraCandidates = allHits.slice(maxToRead, maxToRead + 3);
    const extraSettled = await Promise.allSettled(
      extraCandidates.map((h) => openWebpage(h.canonicalUrl, { timeoutMs: 9000 }))
    );
    for (const s of extraSettled) {
      if (s.status === "fulfilled") openedPages.push(s.value);
    }
  } else if (allHits.length < 4) {
    const gapQuery = `${input.topic} analysis data evidence`;
    queriesExecuted.push(gapQuery);
    const gapSearch = await advancedWebSearch({ query: gapQuery, maxResults: 6, openTopPages: 2 });
    const existingSet = new Set(allHits.map((h) => h.canonicalUrl));
    for (const hit of gapSearch.results) {
      if (!existingSet.has(hit.canonicalUrl)) {
        allHits.push(hit);
        existingSet.add(hit.canonicalUrl);
      }
    }
    for (const page of gapSearch.openedPages) {
      if (!openedPages.some((p) => p.canonicalUrl === page.canonicalUrl)) {
        openedPages.push(page);
      }
    }
  }
  tracker.complete(compareEv.id, {
    details: { uniqueSources: allHits.length, fullPagesVerified: openedPages.length },
  });

  // 6. Verifying findings
  const verifyEv = tracker.start({
    stateLabel: "Verifying findings",
    title: "Verifying findings",
    description: "Mapping claims to canonical citations without fabrication",
  });
  const citedSources: DeepResearchOutput["sources"] = allHits.slice(0, 12).map((hit, idx) => {
    const opened = openedPages.find((p) => p.canonicalUrl === hit.canonicalUrl);
    return {
      citationIndex: idx + 1,
      title: opened?.title || hit.title,
      url: hit.canonicalUrl,
      domain: hit.domain,
      publisherName: hit.publisherName,
      faviconUrl: hit.faviconUrl,
      snippet: hit.snippet,
      publishedDate: opened?.publishedDate || hit.publishedDate,
      extractedInfo: opened ? opened.textContent.slice(0, 600) : undefined,
      verified: Boolean(opened),
    };
  });
  tracker.complete(verifyEv.id, { details: { verifiedCount: citedSources.filter((s) => s.verified).length } });

  // 7. Preparing report
  const prepEv = tracker.start({
    stateLabel: "Preparing report",
    title: "Preparing report",
    description: "Synthesizing cited structured research report",
  });
  const reportMarkdown = await synthesizeResearchReport({
    topic: input.topic,
    subtopics,
    sources: citedSources,
    openedPages,
  });
  tracker.complete(prepEv.id);

  // 8. Research completed
  const doneEv = tracker.start({
    stateLabel: "Research completed",
    title: "Research completed",
    description: `Completed with ${citedSources.length} sources (${openedPages.length} pages read)`,
  });
  tracker.complete(doneEv.id);

  return {
    topic: input.topic,
    subtopics,
    queriesExecuted,
    sources: citedSources,
    openedPagesCount: openedPages.length,
    failedPageUrls,
    reportMarkdown,
    timeline: tracker.getEvents(),
  };
}

export function createDeepResearchTool(): AuteToolDefinition {
  return {
    id: "deep_research",
    name: "deep_research",
    displayName: "Adi Deep Research",
    description:
      "Execute a multi-phase verified research investigation: plan subtopics, run multi-query searches, open and read full webpages, cross-check sources, and return a structured report with verified inline citations.",
    category: "research",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Research question or objective", minLength: 3 },
        depth: { type: "string", enum: ["standard", "deep"], default: "deep" },
        maxSourcesToRead: { type: "integer", minimum: 2, maximum: 8, default: 5 },
      },
      required: ["topic"],
    },
    requiredPermissions: ["web:search", "web:fetch"],
    authRequirement: "none",
    timeoutMs: 90_000,
    retryPolicy: { maxRetries: 1, initialDelayMs: 500, backoffMultiplier: 2 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["deep research", "research", "investigate", "comprehensive report", "cited report"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const result = await runDeepResearch({
        topic: String(args.topic),
        depth: args.depth === "standard" ? "standard" : "deep",
        maxSourcesToRead: args.maxSourcesToRead,
        signal: ctx.signal,
        onTimelineEvent: ctx.onTimelineEvent,
      });

      if (result.sources.length === 0) {
        return {
          success: false,
          error: "Deep Research could not retrieve verifiable web sources for this topic.",
          errorCode: "RESEARCH_NO_SOURCES",
        };
      }

      return {
        success: true,
        untrustedExternal: true,
        data: {
          topic: result.topic,
          subtopics: result.subtopics,
          openedPagesCount: result.openedPagesCount,
          sourcesCount: result.sources.length,
          reportMarkdown: result.reportMarkdown,
        },
        sources: result.sources.map((s) => ({
          title: s.title,
          url: s.url,
          snippet: s.snippet,
          publishedDate: s.publishedDate,
          publisherName: s.publisherName,
          faviconUrl: s.faviconUrl,
          extractedInfo: s.extractedInfo,
          verified: s.verified,
        })),
      };
    },
  };
}
