import type {
  AuteModelCapabilityProfile,
  AuteToolCall,
  AuteToolDefinition,
  AuteToolResult,
} from "../../../types/aute.ts";
import { ADI_ASTRA_MODELS, getAdiAstraToolCapabilities } from "../../../config/adiAstraRegistry.ts";

export interface ProviderToolAdapter {
  provider: "gemini" | "puter" | "adi_native";
  formatTools(tools: AuteToolDefinition[]): any[];
  extractToolCalls(modelResponse: any): AuteToolCall[];
  formatToolResultMessage(toolCall: AuteToolCall, result: AuteToolResult): any;
  buildToolPromptAddendum?(tools: AuteToolDefinition[]): string;
}

export function sanitizeSchemaForGemini(
  schema: Record<string, any> | undefined,
  isTopLevel = false
): Record<string, any> | undefined {
  if (!schema || typeof schema !== "object") {
    return isTopLevel ? undefined : { type: "STRING" };
  }
  const typeUpper =
    typeof schema.type === "string" ? schema.type.toUpperCase() : "OBJECT";

  const out: Record<string, any> = { type: typeUpper };
  if (schema.description) out.description = String(schema.description);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    out.enum = schema.enum.map(String);
  }

  if (typeUpper === "ARRAY") {
    out.items = schema.items && typeof schema.items === "object"
      ? (sanitizeSchemaForGemini(schema.items, false) || { type: "STRING" })
      : { type: "STRING" };
    return out;
  }

  if (typeUpper === "OBJECT") {
    const cleanProps: Record<string, any> = {};
    if (schema.properties && typeof schema.properties === "object") {
      for (const [k, v] of Object.entries(schema.properties)) {
        const sanitizedProp = sanitizeSchemaForGemini(v as Record<string, any>, false);
        if (sanitizedProp) cleanProps[k] = sanitizedProp;
      }
    }
    const keys = Object.keys(cleanProps);
    if (keys.length === 0) {
      if (isTopLevel) return undefined;
      return {
        type: "STRING",
        description: out.description ? `${out.description} (JSON object)` : "JSON object value",
      };
    }
    out.properties = cleanProps;
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      const validReq = schema.required.map(String).filter((r) => keys.includes(r));
      if (validReq.length > 0) out.required = validReq;
    }
    return out;
  }

  return out;
}

export function sanitizeGeminiFunctionDeclarations(declarations: any[]): any[] {
  if (!Array.isArray(declarations)) return [];
  return declarations
    .filter((d) => d && typeof d === "object" && typeof d.name === "string" && d.name.trim())
    .map((d) => {
      const out: Record<string, any> = {
        name: String(d.name).trim(),
      };
      if (d.description) out.description = String(d.description);
      if (d.behavior !== undefined) out.behavior = d.behavior;
      if (d.parameters !== undefined) {
        const sanitizedParams = sanitizeSchemaForGemini(d.parameters, true);
        if (sanitizedParams) {
          out.parameters = sanitizedParams;
        }
      }
      return out;
    });
}

export class GeminiToolAdapter implements ProviderToolAdapter {
  provider = "gemini" as const;

  formatTools(tools: AuteToolDefinition[]): any[] {
    return tools.map((t) => {
      const parameters = sanitizeSchemaForGemini(t.inputSchema, true);
      return {
        name: t.name,
        description: t.description,
        ...(parameters ? { parameters } : {}),
      };
    });
  }

  /**
   * Preserves native Gemini `functionCalls` including `id` alongside raw `candidates[0].content.parts` (for `thoughtSignature`).
   */
  extractToolCalls(response: any): AuteToolCall[] {
    const calls: AuteToolCall[] = [];
    const fnCalls = Array.isArray(response?.functionCalls) ? response.functionCalls : [];
    for (let i = 0; i < fnCalls.length; i++) {
      const fc = fnCalls[i];
      if (!fc?.name) continue;
      calls.push({
        id: fc.id || `gem_call_${Date.now()}_${i}`,
        toolId: String(fc.name),
        toolName: String(fc.name),
        args: fc.args && typeof fc.args === "object" ? fc.args : {},
        provider: "gemini",
      });
    }
    return calls;
  }

  extractRawModelContent(response: any): { role: "model"; parts: any[] } | null {
    const parts = response?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts) && parts.length > 0) {
      return { role: "model", parts };
    }
    return null;
  }

  formatToolResultMessage(toolCall: AuteToolCall, result: AuteToolResult): any {
    const responsePayload = result.success
      ? {
          status: "success",
          output: result.wrappedOutput || result.data,
          data: result.data,
        }
      : {
          status: "failed",
          error: result.error || "Tool execution failed.",
          errorCode: result.errorCode,
          requiresConfirmation: result.requiresConfirmation,
          confirmationToken: result.confirmationToken,
        };

    return {
      functionResponse: {
        name: toolCall.toolName,
        ...(toolCall.id ? { id: toolCall.id } : {}),
        response: responsePayload,
      },
    };
  }
}

export class PuterToolAdapter implements ProviderToolAdapter {
  provider = "puter" as const;

  formatTools(tools: AuteToolDefinition[]): any[] {
    return tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: {
          type: "object",
          properties: t.inputSchema?.properties || {},
          required: t.inputSchema?.required || [],
        },
      },
    }));
  }

  buildToolPromptAddendum(tools: AuteToolDefinition[]): string {
    if (!tools || tools.length === 0) return "";
    const toolSummaries = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
      requiresConfirmation: Boolean(t.requiresConfirmation || t.isDestructive),
    }));

    return [
      `## Adi Universal Tool Engine (Available Authorized Tools)`,
      `When you need external facts, webpage reading, spreadsheets, plugins, or workspace files, invoke a tool using an exact XML block:`,
      `<adi_tool_call>{"id":"call_1","name":"tool_name","arguments":{"param":"value"}}</adi_tool_call>`,
      `Rules:`,
      `1. You may emit one or more <adi_tool_call> blocks cleanly, then STOP and wait for <adi_tool_result> feedback.`,
      `2. Never invent, simulate, or guess tool outputs or URLs.`,
      `3. Only call tools listed below:`,
      JSON.stringify(toolSummaries, null, 2),
    ].join("\n");
  }

  extractToolCalls(response: any): AuteToolCall[] {
    const calls: AuteToolCall[] = [];
    const seen = new Set<string>();
    const pushDedup = (call: AuteToolCall) => {
      const key = `${call.toolName}:${JSON.stringify(call.args || {})}`;
      if (seen.has(key)) return;
      seen.add(key);
      calls.push(call);
    };

    // 1. Native OpenAI / Puter `tool_calls` array if returned by model
    const nativeCalls =
      response?.message?.tool_calls ||
      response?.choices?.[0]?.message?.tool_calls ||
      response?.tool_calls ||
      response?.toolCalls;

    if (Array.isArray(nativeCalls)) {
      for (let i = 0; i < nativeCalls.length; i++) {
        const tc = nativeCalls[i];
        const fnName = tc?.function?.name || tc?.name;
        if (!fnName) continue;
        let parsedArgs: Record<string, any> = {};
        const rawArgs = tc?.function?.arguments ?? tc?.arguments ?? tc?.args;
        if (typeof rawArgs === "string") {
          try {
            parsedArgs = JSON.parse(rawArgs);
          } catch {}
        } else if (rawArgs && typeof rawArgs === "object") {
          parsedArgs = rawArgs;
        }
        pushDedup({
          id: tc.id || `puter_call_${Date.now()}_${i}`,
          toolId: String(fnName),
          toolName: String(fnName),
          args: parsedArgs,
          provider: "puter",
        });
      }
    }

    // 2. Application-level `<adi_tool_call>...</adi_tool_call>` blocks
    const text =
      typeof response === "string"
        ? response
        : response?.text || response?.message?.content || "";
    if (typeof text === "string" && text.includes("<adi_tool_call>")) {
      const rx = /<adi_tool_call>\s*([\s\S]*?)\s*<\/adi_tool_call>/gi;
      let match: RegExpExecArray | null;
      let idx = 0;
      while ((match = rx.exec(text)) !== null) {
        try {
          const parsed = JSON.parse(match[1]);
          const fnName = parsed?.name || parsed?.toolName;
          if (!fnName) continue;
          pushDedup({
            id: parsed.id || `puter_tag_${Date.now()}_${idx++}`,
            toolId: String(fnName),
            toolName: String(fnName),
            args:
              parsed.arguments && typeof parsed.arguments === "object"
                ? parsed.arguments
                : parsed.args && typeof parsed.args === "object"
                ? parsed.args
                : {},
            provider: "puter",
          });
        } catch {}
      }
    }

    return calls;
  }

  formatToolResultMessage(toolCall: AuteToolCall, result: AuteToolResult): any {
    const content = result.success
      ? `<adi_tool_result id="${toolCall.id}" name="${toolCall.toolName}" status="success">\n${
          result.wrappedOutput || JSON.stringify(result.data)
        }\n</adi_tool_result>`
      : `<adi_tool_result id="${toolCall.id}" name="${toolCall.toolName}" status="failed">\nError: ${
          result.error || "Execution failed"
        }\n</adi_tool_result>`;

    return {
      role: "user",
      content,
    };
  }
}

export class AdiNativeToolAdapter implements ProviderToolAdapter {
  provider = "adi_native" as const;

  formatTools(tools: AuteToolDefinition[]): any[] {
    return tools.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      requiresConfirmation: Boolean(t.requiresConfirmation || t.isDestructive),
    }));
  }

  extractToolCalls(modelResponse: any): AuteToolCall[] {
    const raw = Array.isArray(modelResponse?.toolCalls) ? modelResponse.toolCalls : [];
    return raw
      .filter((tc: any) => tc?.name)
      .map((tc: any, i: number) => ({
        id: tc.id || `adi_call_${Date.now()}_${i}`,
        toolId: String(tc.name),
        toolName: String(tc.name),
        args: tc.arguments && typeof tc.arguments === "object" ? tc.arguments : {},
        provider: "adi_native" as const,
      }));
  }

  formatToolResultMessage(toolCall: AuteToolCall, result: AuteToolResult): any {
    return {
      role: "tool",
      toolCallId: toolCall.id,
      name: toolCall.toolName,
      success: result.success,
      content: result.success ? result.wrappedOutput || result.data : result.error,
    };
  }
}

export const geminiToolAdapter = new GeminiToolAdapter();
export const puterToolAdapter = new PuterToolAdapter();
export const adiNativeToolAdapter = new AdiNativeToolAdapter();

export function getPuterModelCapabilities(modelId: string): AuteModelCapabilityProfile {
  const norm = (modelId || "auto").toLowerCase().trim();
  const isImageGen =
    norm.includes("flux") || norm.includes("txt2img") || norm.includes("sdxl") || norm.includes("dall-e") || norm.includes("imagen");
  const isAudioOrVideo =
    norm.includes("whisper") || norm.includes("tts") || norm.includes("speech") || norm.includes("txt2vid") || norm.includes("video");
  const supportsToolCallsNative =
    !isImageGen &&
    !isAudioOrVideo &&
    (norm === "auto" ||
      norm.includes("gpt-") ||
      norm.includes("claude") ||
      norm.includes("gemini") ||
      norm.includes("deepseek") ||
      norm.includes("qwen"));

  return {
    modelId: modelId || "auto",
    displayName: modelId === "auto" ? "Puter Auto Router" : modelId,
    provider: "puter",
    family: norm.includes("codex") || norm.includes("coder") ? "codex" : norm.includes("o1") || norm.includes("o3") || norm.includes("r1") ? "reasoning" : "chat",
    supportsNativeToolCalling: supportsToolCallsNative,
    supportsParallelToolCalls: supportsToolCallsNative,
    supportsAgentToolLoop: !isImageGen && !isAudioOrVideo,
    supportsVision: norm.includes("4o") || norm.includes("vision") || norm.includes("gemini") || norm.includes("claude-3") || norm.includes("claude-sonnet"),
    supportsWebSearch: !isImageGen && !isAudioOrVideo,
    supportsDeepThinking: norm.includes("r1") || norm.includes("o1") || norm.includes("o3") || norm.includes("thinking"),
    toolCallingNote:
      isImageGen || isAudioOrVideo
        ? "Dedicated media generation model without function-calling loop support."
        : supportsToolCallsNative
        ? "Supports provider tool schema + controlled AUTE multi-step agent loop."
        : "Runs tools via controlled application-level AUTE agent loop.",
  };
}

export function getModelCapabilitiesCatalog(): AuteModelCapabilityProfile[] {
  const adiProfiles: AuteModelCapabilityProfile[] = ADI_ASTRA_MODELS.map((m) => {
    const caps = getAdiAstraToolCapabilities(m);
    return {
      modelId: m.publicId,
      displayName: m.displayName,
      provider: "gemini",
      family: m.family,
      supportsNativeToolCalling: caps.supportsNativeToolCalling,
      supportsParallelToolCalls: caps.supportsParallelToolCalls,
      supportsAgentToolLoop: caps.supportsAgentToolLoop,
      supportsVision: caps.supportsVision,
      supportsWebSearch: caps.supportsWebSearch,
      supportsDeepThinking: m.supportsDeepThinking,
      toolCallingNote: caps.toolCallingNote,
    };
  });

  // Explicit backward-compatible Plus family alias note
  adiProfiles.push({
    modelId: "adi-astra-plus",
    displayName: "Adi Astra Plus (Flux Tier)",
    provider: "gemini",
    family: "flux",
    supportsNativeToolCalling: true,
    supportsParallelToolCalls: true,
    supportsAgentToolLoop: true,
    supportsVision: true,
    supportsWebSearch: true,
    supportsDeepThinking: true,
    toolCallingNote: "Routes to Adi Astra Flux flagship models with native function calling and AUTE agent orchestration.",
  });

  return adiProfiles;
}
