import type {
  AuteToolContext,
  AuteToolDefinition,
} from "../../types/aute.ts";
import { toolDiscoveryEngine, type IntentDiscoveryReport } from "./discoveryEngine.ts";
import { globalToolRegistry, AuteToolRegistry } from "./toolRegistry.ts";

export interface SelectedToolsBundle {
  selected: AuteToolDefinition[];
  excluded: Array<{ toolId: string; reason: string }>;
  discovery: IntentDiscoveryReport;
}

export class ToolSelectionEngine {
  constructor(private registry: AuteToolRegistry = globalToolRegistry) {}

  async selectForTask(params: {
    prompt: string;
    ctx: AuteToolContext;
    creationMode?: string;
    maxTools?: number;
    includeToolIds?: string[];
  }): Promise<SelectedToolsBundle> {
    const { prompt, ctx, creationMode, maxTools = 16, includeToolIds = [] } = params;
    const discovery = toolDiscoveryEngine.analyzePrompt(prompt, { creationMode });
    const allTools = this.registry.listAll(ctx.isAuthenticated ? ctx.userId : undefined);
    const scored: Array<{ tool: AuteToolDefinition; score: number }> = [];
    const excluded: Array<{ toolId: string; reason: string }> = [];

    for (const tool of allTools) {
      const availability = await this.registry.resolveAvailability(tool, ctx);
      if (availability.status !== "available") {
        excluded.push({
          toolId: tool.id,
          reason: availability.reason || `Status is ${availability.status}`,
        });
        continue;
      }

      let score = toolDiscoveryEngine.scoreToolRelevance(tool, prompt, discovery, ctx);
      if (includeToolIds.includes(tool.id) || includeToolIds.includes(tool.name)) {
        score += 100;
      }

      if (score > 0 || tool.id === "web_search" || tool.id === "open_webpage") {
        scored.push({ tool, score: score > 0 ? score : 5 });
      } else {
        excluded.push({
          toolId: tool.id,
          reason: "Not relevant to current task intent.",
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const selected = scored.slice(0, maxTools).map((s) => s.tool);

    return {
      selected,
      excluded,
      discovery,
    };
  }
}

export const toolSelectionEngine = new ToolSelectionEngine();
