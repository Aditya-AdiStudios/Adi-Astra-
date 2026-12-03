import type { AuteToolCategory, AuteToolContext, AuteToolDefinition } from "../../types/aute.ts";

export interface IntentDiscoveryReport {
  intents: string[];
  recommendedCategories: AuteToolCategory[];
  detectedPipelines: string[];
  requiresDeepResearch: boolean;
  requiresSpreadsheetOrTable: boolean;
  requiresDriveStorage: boolean;
  requiresWebBrowsing: boolean;
}

export class ToolDiscoveryEngine {
  analyzePrompt(prompt: string, options?: { creationMode?: string }): IntentDiscoveryReport {
    const p = (prompt || "").toLowerCase();
    const intents: string[] = [];
    const recommendedCategories = new Set<AuteToolCategory>();
    const detectedPipelines: string[] = [];

    const requiresDeepResearch =
      options?.creationMode === "deep-research" ||
      /\b(deep research|comprehensive report|in-depth research|investigate thoroughly|detailed analysis with citations|market research|compare across sources)\b/i.test(
        p
      );

    const needsWeb =
      requiresDeepResearch ||
      /\b(latest|current|today|yesterday|news|price|prices|update|updates|2025|2026|search the web|look up|find online|verify online|benchmark|compare|top \d+|best \d+|release date|score|weather|stock|who is|what happened)\b/i.test(
        p
      ) ||
      /https?:\/\/[^\s]+/i.test(prompt);

    const hasUrl = /https?:\/\/[^\s]+/i.test(prompt);
    const requiresWebBrowsing =
      /\b(browser agent|headless browser|click the button|fill out the form|take a screenshot of|navigate to website|scroll the page)\b/i.test(
        p
      );
    const requiresComputerUse =
      /\b(computer use|desktop screen|click on screen|move mouse|type on desktop|ui coordinate)\b/i.test(
        p
      );
    const requiresSpreadsheetOrTable =
      /\b(spreadsheet|google sheet|sheets|excel|csv|xlsx|comparison table|tabular|rows and columns)\b/i.test(
        p
      );
    const requiresDriveStorage =
      /\b(google drive|save to drive|upload to drive|create in drive|my drive|drive folder)\b/i.test(
        p
      );

    if (requiresDeepResearch) {
      intents.push("deep_research");
      recommendedCategories.add("research");
      recommendedCategories.add("web");
    }
    if (needsWeb || hasUrl) {
      intents.push("web_retrieval");
      recommendedCategories.add("web");
    }
    if (requiresSpreadsheetOrTable) {
      intents.push("spreadsheet_creation");
      recommendedCategories.add("artifact");
      recommendedCategories.add("plugin");
    }
    if (requiresDriveStorage) {
      intents.push("cloud_storage");
      recommendedCategories.add("plugin");
    }
    if (/\b(gmail|email|inbox|draft|send mail|unread email)\b/i.test(p)) {
      intents.push("email");
      recommendedCategories.add("plugin");
    }
    if (/\b(calendar|meeting|schedule|appointment|events)\b/i.test(p)) {
      intents.push("calendar");
      recommendedCategories.add("plugin");
    }
    if (/\b(google doc|google document|docs)\b/i.test(p)) {
      intents.push("docs");
      recommendedCategories.add("plugin");
    }
    if (/\b(github|repo|repository|issue|pull request|commit)\b/i.test(p)) {
      intents.push("github");
      recommendedCategories.add("plugin");
    }
    if (/\b(vercel|supabase|firebase|cloudflare|linear|trello|jira|slack|notion|dropbox)\b/i.test(p)) {
      intents.push("productivity_plugins");
      recommendedCategories.add("plugin");
    }
    if (/\b(mcp|model context protocol|external server)\b/i.test(p)) {
      intents.push("mcp");
      recommendedCategories.add("mcp");
    }
    if (/\b(workspace file|read file|list files|project files|codex workspace)\b/i.test(p)) {
      intents.push("workspace");
      recommendedCategories.add("workspace");
    }
    if (/\b(pdf|docx|word doc|xlsx|pptx|powerpoint|convert|compare files|diff)\b/i.test(p)) {
      intents.push("file_intelligence");
      recommendedCategories.add("file_intelligence");
    }
    if (/\b(analyze|statistics|mean|median|stddev|clean data|deduplicate|chart|plot|graph|python)\b/i.test(p)) {
      intents.push("data_analysis");
      recommendedCategories.add("data_analysis");
    }
    if (/\b(remember|memory|memories|preference|save preference)\b/i.test(p)) {
      intents.push("memory");
      recommendedCategories.add("memory");
    }
    if (/\b(automate|automation|workflow|schedule recurring|cron|webhook)\b/i.test(p)) {
      intents.push("automation");
      recommendedCategories.add("automation");
    }
    if (requiresWebBrowsing) {
      intents.push("browser_automation");
      recommendedCategories.add("browser");
    }
    if (requiresComputerUse) {
      intents.push("computer_use");
      recommendedCategories.add("computer_use");
    }

    // Multi-step pipeline detection
    if ((needsWeb || requiresDeepResearch) && requiresSpreadsheetOrTable && requiresDriveStorage) {
      detectedPipelines.push("research_compare_spreadsheet_drive");
    } else if ((needsWeb || requiresDeepResearch) && requiresSpreadsheetOrTable) {
      detectedPipelines.push("research_to_spreadsheet");
    } else if (requiresDeepResearch && /\b(report|document|google doc|save)\b/i.test(p)) {
      detectedPipelines.push("research_to_report");
    }

    return {
      intents,
      recommendedCategories: Array.from(recommendedCategories),
      detectedPipelines,
      requiresDeepResearch,
      requiresSpreadsheetOrTable,
      requiresDriveStorage,
      requiresWebBrowsing,
    };
  }

  scoreToolRelevance(
    tool: AuteToolDefinition,
    prompt: string,
    report: IntentDiscoveryReport,
    ctx: AuteToolContext
  ): number {
    const p = (prompt || "").toLowerCase();
    let score = 0;

    if (report.recommendedCategories.includes(tool.category)) {
      score += 25;
    }

    if (tool.keywords && tool.keywords.length > 0) {
      for (const kw of tool.keywords) {
        if (p.includes(kw.toLowerCase())) {
          score += 20;
        }
      }
    }

    // Boost exact source/plugin mentions
    if (tool.sourceId && p.includes(tool.sourceId.replace(/_/g, " "))) {
      score += 35;
    }
    if (tool.name && p.includes(tool.name.toLowerCase())) {
      score += 40;
    }

    // Pipeline boosts
    if (report.detectedPipelines.includes("research_compare_spreadsheet_drive")) {
      if (
        tool.id === "web_search" ||
        tool.id === "open_webpage" ||
        tool.id === "deep_research" ||
        tool.id === "create_spreadsheet_csv" ||
        tool.id === "sheets_createSpreadsheet" ||
        tool.id === "drive_uploadFile"
      ) {
        score += 45;
      }
    }

    // Connected MCP tools receive baseline relevance if MCP is active for user
    if (tool.sourceType === "mcp" && ctx.isAuthenticated) {
      score += 15;
    }

    return score;
  }
}

export const toolDiscoveryEngine = new ToolDiscoveryEngine();
