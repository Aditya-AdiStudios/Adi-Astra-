import React, { useState } from "react";
import { Loader2, Send, Sparkles, X } from "lucide-react";
import {
  type AstraCopilotRequest,
  type AstraCopilotResponse,
  type Gemini3DSpec,
  type MeshInspectionReport,
  type SemanticValidationReport,
  type ThreeDGenerationMode,
  type ThreeDProviderId,
  type ThreeDQualityLevel,
  askAstraCopilot,
} from "../../services/threeDGeneration";

interface CopilotMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  recommendedActions?: AstraCopilotResponse["recommendedActions"];
  modelUsed?: string;
}

interface AstraCopilotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  prompt: string;
  mode: ThreeDGenerationMode;
  provider: ThreeDProviderId;
  quality: ThreeDQualityLevel;
  modelTitle: string;
  selectedComponentName?: string | null;
  componentNames: string[];
  geminiSpec?: Gemini3DSpec | null;
  inspectionReport?: MeshInspectionReport | null;
  semanticValidation?: SemanticValidationReport | null;
  onExecuteAction: (action: NonNullable<AstraCopilotResponse["recommendedActions"]>[number]) => void;
}

const QUICK_ACTIONS: Array<{ id: NonNullable<AstraCopilotRequest["action"]>; label: string; promptText: string }> = [
  { id: "improve_prompt", label: "Improve Prompt", promptText: "Improve my 3D prompt for clean silhouette and realistic materials." },
  { id: "analyze_model", label: "Analyze Model", promptText: "Analyze the current 3D assembly structure and quality." },
  { id: "suggest_missing_parts", label: "Missing Parts", promptText: "Identify any missing structural components on this model." },
  { id: "suggest_materials", label: "Suggest Materials", promptText: "Suggest realistic PBR materials and finishes for this object." },
  { id: "recommend_provider", label: "Recommend Provider", promptText: "Which generation engine should I use for best results?" },
];

export function AstraCopilotDrawer({
  isOpen,
  onClose,
  prompt,
  mode,
  provider,
  quality,
  modelTitle,
  selectedComponentName,
  componentNames,
  geminiSpec,
  inspectionReport,
  semanticValidation,
  onExecuteAction,
}: AstraCopilotDrawerProps) {
  const [messages, setMessages] = useState<CopilotMessage[]>([
    {
      id: "intro",
      role: "assistant",
      text: "Astra AI Copilot ready. Ask me to refine your 3D prompt, inspect missing parts, suggest PBR finishes, or trigger an AI model edit.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const sendCopilot = async (
    text: string,
    action: AstraCopilotRequest["action"] = "chat"
  ) => {
    const clean = text.trim();
    if (!clean || loading) return;

    const userMsg: CopilotMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    if (action === "chat") setInput("");
    setLoading(true);

    try {
      const res = await askAstraCopilot({
        message: clean,
        action,
        prompt,
        mode,
        provider,
        quality,
        modelTitle,
        selectedComponentName: selectedComponentName || undefined,
        componentNames,
        geminiSpec,
        inspectionReport,
        semanticValidation,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: res.reply,
          recommendedActions: res.recommendedActions,
          modelUsed: res.modelUsed,
        },
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          text: err?.message || "Copilot request failed. Please try again.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#0b101d] border-l border-slate-200 dark:border-slate-800/90 text-slate-900 dark:text-slate-100">
      <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-gradient-to-br from-blue-600 via-cyan-500 to-pink-500 flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">Astra AI Copilot</div>
            <div className="text-[10px] text-slate-400 truncate">
              {selectedComponentName ? `Focused: ${selectedComponentName}` : modelTitle}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Quick Action Chips */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800/70 flex flex-wrap gap-1 shrink-0">
        {QUICK_ACTIONS.map((qa) => (
          <button
            key={qa.id}
            type="button"
            disabled={loading}
            onClick={() => void sendCopilot(qa.promptText, qa.id)}
            className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-900 hover:bg-blue-500/15 border border-slate-200 dark:border-slate-800 text-[10px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            {qa.label}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2.5 text-xs">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl p-2.5 space-y-2 ${
              m.role === "user"
                ? "ml-6 bg-blue-600 text-white"
                : "mr-3 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
            }`}
          >
            <p className="leading-relaxed whitespace-pre-wrap">{m.text}</p>
            {m.recommendedActions && m.recommendedActions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {m.recommendedActions.map((act, idx) => (
                  <button
                    key={`${act.type}-${idx}`}
                    type="button"
                    onClick={() => onExecuteAction(act)}
                    className="px-2 py-1 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-blue-700 dark:text-cyan-300 text-[10px] font-semibold cursor-pointer"
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-slate-400 text-[11px] px-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" />
            <span>Astra Copilot analyzing scene…</span>
          </div>
        )}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendCopilot(input, "chat");
        }}
        className="p-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Astra Copilot..."
          className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-cyan-500"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="p-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-white disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
