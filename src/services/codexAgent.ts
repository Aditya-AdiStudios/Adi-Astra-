import {
  CodexAttachment,
  CodexProject,
  CodexFramework,
  CodexModelName,
  CodexModeType,
  CodexAgentAction,
  CodexAgentRunResult,
  CodexAgentStatusText,
  CodexBuildLog,
  CodexExecutionPlan,
  CodexRuntimeStatus,
  CodexStreamChunk,
  normalizeCodexModelName,
} from "../types/codex";
import { apiFetch } from "../config/api";
import { auth } from "./firebase";

export async function getCodexAuthHeaders(
  fallbackUid?: string,
  contentTypeJson = false
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (contentTypeJson) headers["Content-Type"] = "application/json";
  if (fallbackUid) headers["x-adi-uid"] = fallbackUid;
  try {
    if (auth.currentUser && typeof auth.currentUser.getIdToken === "function") {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
        return headers;
      }
    }
  } catch {}
  try {
    const fbStored =
      localStorage.getItem("firebaseToken") ||
      localStorage.getItem("firebase_token") ||
      localStorage.getItem("adi_api_keys_local_session");
    if (fbStored) {
      headers["Authorization"] = `Bearer ${fbStored}`;
    }
  } catch {}
  return headers;
}

export type { CodexAgentStatusText };

export interface AgentProgressCallback {
  onStatusChange?: (status: CodexAgentStatusText) => void;
  onAction?: (action: CodexAgentAction) => void;
  onPlan?: (plan: CodexExecutionPlan) => void;
  onStreamChunk?: (chunk: CodexStreamChunk) => void;
  onTextChunk?: (chunk: string, fullText?: string) => void;
  onUpdateFiles?: (
    files: Record<string, string>,
    activeFile: string,
    detectedFramework?: CodexFramework
  ) => void;
  onTerminalOutput?: (entry: { output: string; stream: "stdout" | "stderr"; command?: string; exitCode?: number }) => void;
  onRuntimeUpdate?: (runtime: CodexRuntimeStatus) => void;
  onBuildUpdate?: (build: CodexBuildLog) => void;
  onError?: (error: string) => void;
  onSummary?: (summary: string) => void;
  onFallback?: (primary: string, fallback: string) => void;
}

export function formatSmartTitle(str: string): string {
  const acronyms = new Set([
    "DJI", "3D", "2D", "UI", "UX", "OSD", "HUD", "FPS", "AI", "API",
    "RTH", "DNA", "RC2", "CSS", "HTML", "JS", "TS", "ADI", "SDK", "REST", "XR", "APK",
  ]);
  const words = str
    .replace(/[^a-zA-Z0-9\s_-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);

  if (words.length === 0) return "Adi Studio App";

  return words
    .map((w) => {
      const upper = w.toUpperCase();
      if (acronyms.has(upper)) {
        return upper === "ADI" ? "Adi" : upper;
      }
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

export function extractProjectNameFromPrompt(prompt: string): string {
  if (!prompt || typeof prompt !== "string") return "New Project";
  const clean = prompt.trim();

  const matchNamed =
    clean.match(/(?:named|called)\s+["']([^"']{2,35})["']/i) ||
    clean.match(/(?:named|called)\s+([A-Za-z0-9_-]{2,30})/i);
  if (matchNamed && matchNamed[1]) {
    return formatSmartTitle(matchNamed[1].trim());
  }

  const shinyAnimMatch = clean.match(
    /(?:shiny|glowing|neon|particle|glitch)?\s*(?:animation|effect|motion|intro|banner|typography)\s+(?:of|for)\s+["']?([A-Za-z0-9\s&_.-]+?)(?:["']|\s+(?:text|logo|banner|app|with|and|,))/i
  );
  if (shinyAnimMatch && shinyAnimMatch[1]) {
    return formatSmartTitle(`${shinyAnimMatch[1].trim()} Shiny Animation`);
  }

  const animOfMatch = clean.match(
    /(?:animation|effects?)\s+(?:of|for)\s+["']?([A-Za-z0-9\s&_.-]+?)(?:["']|\s+(?:with|in|using|and|,|\.|$))/i
  );
  if (animOfMatch && animOfMatch[1]) {
    const subject = animOfMatch[1].replace(/^(?:the|a|an)\s+/i, "").trim();
    if (subject.length > 1) return formatSmartTitle(`${subject} Animation`);
  }

  if (/drone|dji|quadcopter|flight simulator|uav/i.test(clean)) {
    if (/rc2|dji/i.test(clean)) return "DJI Drone Flight Simulator";
    return "3D Drone Flight Simulator";
  }

  let core = clean
    .replace(
      /^(?:please\s+|can\s+you\s+|could\s+you\s+|i\s+want\s+(?:to\s+)?|i\s+need\s+(?:a\s+)?|help\s+me\s+(?:to\s+)?)+/i,
      ""
    )
    .replace(
      /^(?:create|build|make|code|develop|design|generate|implement|setup|produce|write)\s+(?:a|an|the|me\s+a)?\s+/i,
      ""
    )
    .trim();

  core = core
    .replace(
      /\s+(?:with\s+many|with\s+lots|with\s+rich|with\s+full|with\s+responsive|with\s+interactive|with\s+dark|with\s+effects|in\s+react|in\s+html|in\s+nextjs|using\s+three|and\s+many|and\s+colors|and\s+themes).*$/i,
      ""
    )
    .trim();

  const ofMatch = core.match(/^(.+?)\s+(?:of|for)\s+(.+?)(?:\s+text|\s+title|\s+heading)?$/i);
  if (ofMatch && ofMatch[1] && ofMatch[2]) {
    const type = ofMatch[1].trim();
    const subject = ofMatch[2].replace(/^(?:the|a|an)\s+/i, "").trim();
    return formatSmartTitle(`${subject} ${type}`);
  }

  const words = core
    .replace(/[^a-zA-Z0-9\s_-]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length >= 2) {
    return formatSmartTitle(words.slice(0, Math.min(words.length, 5)).join(" "));
  } else if (words.length === 1 && words[0].length >= 2) {
    return formatSmartTitle(words[0] + " App");
  }

  return "Adi Studio App";
}

export async function runCodexAgent({
  prompt,
  project,
  framework,
  modelName,
  mode = "default",
  approvedPlan,
  ownerId,
  attachments = [],
  callbacks,
  signal,
}: {
  prompt: string;
  project?: CodexProject;
  framework: CodexFramework;
  modelName: CodexModelName;
  mode?: CodexModeType;
  approvedPlan?: CodexExecutionPlan;
  ownerId?: string;
  attachments?: CodexAttachment[];
  callbacks: AgentProgressCallback;
  signal?: AbortSignal;
}): Promise<CodexAgentRunResult> {
  const effectiveUid = ownerId || project?.ownerId || "anonymous";
  const safeModel = normalizeCodexModelName(modelName);
  const projectId = project?.id || `proj_${Date.now()}`;
  const projectName = project?.name || extractProjectNameFromPrompt(prompt);

  const history = (project?.messages || [])
    .slice(-8)
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));

  const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  callbacks.onStatusChange?.("Analysing...");

  const onAbort = () => {
    getCodexAuthHeaders(effectiveUid, true)
      .then((headers) => {
        apiFetch(`/api/codex/agent/runs/${encodeURIComponent(runId)}/cancel`, {
          method: "POST",
          headers,
        }).catch(() => {});
        apiFetch(`/api/codex/sandbox/${encodeURIComponent(projectId)}/exec/stop`, {
          method: "POST",
          headers,
        }).catch(() => {});
      })
      .catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  let finalResult: CodexAgentRunResult | null = null;
  let lastError: string | null = null;
  let receivedEvents = 0;

  const dispatchChunk = (chunk: CodexStreamChunk, countEvent = true) => {
    if (countEvent) {
      receivedEvents += 1;
    }
    callbacks.onStreamChunk?.(chunk);

    switch (chunk.type) {
      case "status":
        callbacks.onStatusChange?.(chunk.status);
        break;
      case "action":
        callbacks.onAction?.(chunk.action);
        break;
      case "plan":
        callbacks.onPlan?.(chunk.plan);
        break;
      case "text":
        callbacks.onTextChunk?.(chunk.text, chunk.fullText);
        break;
      case "files":
        callbacks.onUpdateFiles?.(chunk.files, chunk.activeFile, chunk.detectedFramework);
        break;
      case "terminal":
        callbacks.onTerminalOutput?.({
          output: chunk.output,
          stream: chunk.stream,
          command: chunk.command,
          exitCode: chunk.exitCode,
        });
        break;
      case "runtime":
        callbacks.onRuntimeUpdate?.(chunk.runtime);
        break;
      case "build":
        callbacks.onBuildUpdate?.(chunk.build);
        break;
      case "error":
        lastError = chunk.error;
        callbacks.onError?.(chunk.error);
        break;
      case "done":
        finalResult = chunk.result;
        if (chunk.result?.summary) {
          callbacks.onSummary?.(chunk.result.summary);
        }
        break;
    }
  };

  const pollRunUntilDone = async (): Promise<void> => {
    for (let attempt = 0; attempt < 260; attempt++) {
      if (signal?.aborted) {
        throw new Error("Agent cancelled by user");
      }
      await new Promise((r) => setTimeout(r, 1500));
      if (signal?.aborted) {
        throw new Error("Agent cancelled by user");
      }
      try {
        const pollHeaders = await getCodexAuthHeaders(effectiveUid, false);
        const pollRes = await apiFetch(
          `/api/codex/agent/runs/${encodeURIComponent(runId)}?after=${receivedEvents}`,
          {
            headers: pollHeaders,
            signal,
          }
        );
        if (!pollRes.ok) {
          if (pollRes.status === 404) return;
          continue;
        }
        const pollData = await pollRes.json();
        if (Array.isArray(pollData.events) && pollData.events.length > 0) {
          for (const ev of pollData.events) {
            dispatchChunk(ev, false);
          }
          if (typeof pollData.nextIndex === "number") {
            receivedEvents = pollData.nextIndex;
          } else {
            receivedEvents += pollData.events.length;
          }
        }
        if (pollData.status === "completed") {
          if (!finalResult && pollData.result) {
            finalResult = pollData.result;
            if (pollData.result?.summary) {
              callbacks.onSummary?.(pollData.result.summary);
            }
          }
          return;
        }
        if (pollData.status === "failed") {
          lastError = pollData.error || lastError || "Agent execution failed";
          callbacks.onError?.(lastError);
          return;
        }
        if (pollData.status === "cancelled") {
          throw new Error("Agent cancelled by user");
        }
      } catch (pollErr: any) {
        if (pollErr?.name === "AbortError" || signal?.aborted) {
          throw new Error("Agent cancelled by user");
        }
      }
    }
  };

  try {
    const runHeaders = await getCodexAuthHeaders(effectiveUid, true);
    const response = await apiFetch("/api/codex/agent/run", {
      method: "POST",
      headers: runHeaders,
      body: JSON.stringify({
        runId,
        projectId,
        ownerId: effectiveUid,
        projectName,
        prompt,
        framework,
        files: project?.files || {},
        history,
        attachments,
        modelName: safeModel,
        mode,
        approvedPlan,
        secrets: project?.secrets || {},
        isPublic: Boolean(project?.isPublic),
        maxRepairRetries: mode === "max" ? 4 : 2,
      }),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      let parsedMsg = `Codex agent HTTP ${response.status}`;
      try {
        const j = JSON.parse(errText);
        if (j.error) parsedMsg = j.error;
      } catch {
        if (errText) parsedMsg = errText;
      }
      callbacks.onStatusChange?.(null);
      callbacks.onError?.(parsedMsg);
      throw new Error(parsedMsg);
    }

    if (!response.body) {
      callbacks.onStatusChange?.(null);
      throw new Error("Server did not return an event stream");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") return;

      let chunk: CodexStreamChunk;
      try {
        chunk = JSON.parse(dataStr);
      } catch {
        return;
      }
      dispatchChunk(chunk, true);
    };

    let streamErrMsg = "";
    try {
      while (true) {
        if (signal?.aborted) {
          try {
            await reader.cancel();
          } catch {}
          throw new Error("Agent cancelled by user");
        }

        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          processLine(line);
        }
      }

      if (buffer.trim()) {
        processLine(buffer);
      }
    } catch (streamErr: any) {
      if (signal?.aborted || streamErr?.name === "AbortError" || streamErr?.message === "Agent cancelled by user") {
        throw new Error("Agent cancelled by user");
      }
      streamErrMsg = streamErr?.message ? String(streamErr.message) : "";
      // Transient SSE read interruption — fall through to pollRunUntilDone below
    }

    // If SSE closed prematurely (e.g. mobile Chrome backgrounding / proxy hiccup) without terminal done/error,
    // transparently resume polling the server run session until completion.
    if (!finalResult && !lastError && !signal?.aborted) {
      await pollRunUntilDone();
    }

    callbacks.onStatusChange?.(null);

    if (!finalResult) {
      throw new Error(
        lastError ||
          (streamErrMsg
            ? `Codex agent stream terminated before completion (${streamErrMsg})`
            : "Codex agent stream terminated before completion")
      );
    }

    return finalResult;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}
