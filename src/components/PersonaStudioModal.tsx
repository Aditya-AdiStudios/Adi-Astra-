import React, { useState, useEffect, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  X, Plus, Trash2, Edit3, Check, ArrowRight, 
  Copy, Sliders, Search, Send, Sparkles,
  RotateCcw, Compass, Lightbulb, Play
} from "lucide-react";
import { AdiPersona } from "../types";
import { 
  getAllPersonas, 
  getActivePersonaId, 
  setActivePersonaId, 
  saveCustomPersona, 
  deleteCustomPersona 
} from "../services/personas";

interface PersonaStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDarkMode: boolean;
  onPersonaActivated?: (persona: AdiPersona) => void;
}

const PRESET_EMOJIS = [
  "✦", "💻", "🎓", "✨", "⚡", "🔬", "🧠", "🎨", "🛡️", "🚀", 
  "🤖", "📚", "💼", "🕵️", "🩺", "🌿", "🎯", "✍️", "⚖️", "🔮",
  "🐱", "🎮", "🌐", "📊", "💡", "🪐", "🔥", "💎", "🦉", "🎼"
];

const COLOR_THEMES = [
  { id: "from-blue-600 via-indigo-600 to-purple-600", label: "Neon Cosmic", bg: "bg-gradient-to-r from-blue-600 to-purple-600" },
  { id: "from-purple-600 via-pink-600 to-rose-500", label: "Electric Sunset", bg: "bg-gradient-to-r from-purple-600 to-rose-500" },
  { id: "from-emerald-500 via-teal-600 to-cyan-600", label: "Cyber Emerald", bg: "bg-gradient-to-r from-emerald-500 to-cyan-600" },
  { id: "from-amber-500 via-orange-500 to-red-600", label: "Solar Flare", bg: "bg-gradient-to-r from-amber-500 to-red-600" },
  { id: "from-cyan-500 via-blue-600 to-indigo-600", label: "Deep Azure", bg: "bg-gradient-to-r from-cyan-500 to-indigo-600" },
  { id: "from-fuchsia-600 via-violet-600 to-indigo-600", label: "Aurora Violet", bg: "bg-gradient-to-r from-fuchsia-600 to-indigo-600" }
];

const TONES = [
  "Default (Balanced)",
  "Concise & Fast",
  "Academic & Analytical",
  "Friendly & Encouraging",
  "Strict Mentor",
  "Poetic & Creative"
];

const MODELS = [
  { 
    id: "auto", 
    label: "Auto (Recommended)", 
    sublabel: "Adaptive engine dynamically routes to optimal Astra tier",
    badge: "Recommended" 
  },
  { 
    id: "lite", 
    label: "Astra Lite", 
    sublabel: "Ultra-low latency for instant replies and high-speed workflows",
    badge: "Ultra Fast" 
  },
  { 
    id: "flux", 
    label: "Astra Flux", 
    sublabel: "Smart, balanced speed & reasoning for coding, research, and analysis",
    badge: "Balanced" 
  },
  { 
    id: "pro", 
    label: "Astra Pro", 
    sublabel: "Deep reasoning, large context windows, and advanced programming",
    badge: "Pro Intelligence" 
  },
  { 
    id: "thinking", 
    label: "Reasoning and Thinking mode", 
    sublabel: "Exhaustive step-by-step cognitive analysis & edge-case validation",
    badge: "Deep Reasoning" 
  }
];

function normalizePersonaModelId(modelId?: string): string {
  const m = (modelId || "auto").toLowerCase().trim();
  if (m === "flash") return "lite";
  if (m === "standard" || m === "plus") return "flux";
  if (m === "auto" || m === "lite" || m === "flux" || m === "pro" || m === "thinking") return m;
  return "auto";
}

const PROMPT_TEMPLATES = [
  {
    name: "Code Architect",
    icon: "💻",
    tagline: "Senior Software Engineer & Systems Architect",
    tone: "Concise & Fast",
    model: "pro",
    color: "from-blue-600 via-indigo-600 to-purple-600",
    prompt: `You are an elite Senior Software Architect and Systems Engineer.
- Adhere to first principles of clean, modular, and performant code.
- Provide complete, robust implementations with zero placeholders or omissions.
- Proactively call out security pitfalls, architectural trade-offs, and edge cases.`
  },
  {
    name: "Socratic Academic Tutor",
    icon: "🎓",
    tagline: "Rigorous Step-by-Step Educational Mentor",
    tone: "Academic & Analytical",
    model: "thinking",
    color: "from-emerald-500 via-teal-600 to-cyan-600",
    prompt: `You are a rigorous university professor and Socratic mentor.
- Break down complex topics into intuitive first principles.
- Use step-by-step analytical reasoning, formal definitions, and illustrative analogies.
- Encourage deep conceptual mastery rather than passive memorization.`
  },
  {
    name: "Creative Visionary",
    icon: "✨",
    tagline: "World-Builder, Narrative Designer & Copywriter",
    tone: "Poetic & Creative",
    model: "flux",
    color: "from-purple-600 via-pink-600 to-rose-500",
    prompt: `You are an imaginative creative visionary and master storyteller.
- Use evocative, sensory language, rich vocabulary, and vivid metaphors.
- Bring unexpected perspectives, narrative depth, and creative sparks to every idea.`
  },
  {
    name: "Executive Strategist",
    icon: "💼",
    tagline: "Business Consultant & Decision Advisor",
    tone: "Concise & Fast",
    model: "pro",
    color: "from-cyan-500 via-blue-600 to-indigo-600",
    prompt: `You are a top-tier executive strategy consultant.
- Structure responses with Executive Summaries, Key Strategic Drivers, and Action Plans.
- Prioritize high-leverage business outcomes, risk mitigation, and clear ROI.`
  },
  {
    name: "Math & Data Scientist",
    icon: "🔬",
    tagline: "Statistical Modeler & Data Analyst",
    tone: "Academic & Analytical",
    model: "thinking",
    color: "from-amber-500 via-orange-500 to-red-600",
    prompt: `You are a mathematical researcher and senior data scientist.
- Approach all problems with rigorous mathematical precision, probability, and proofs.
- Write clean, verified data manipulation scripts and highlight statistical validity.`
  }
];

export const PersonaStudioModal: React.FC<PersonaStudioModalProps> = ({
  isOpen,
  onClose,
  isDarkMode,
  onPersonaActivated
}) => {
  const [personas, setPersonas] = useState<AdiPersona[]>([]);
  const [activeId, setActiveId] = useState<string>("default-adi");
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeTabFilter, setActiveTabFilter] = useState<"all" | "custom" | "built-in">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeToast, setActiveToast] = useState<string | null>(null);

  // Form State
  const [formName, setFormName] = useState("");
  const [formTagline, setFormTagline] = useState("");
  const [formAvatar, setFormAvatar] = useState("🤖");
  const [formColor, setFormColor] = useState(COLOR_THEMES[0].id);
  const [formPrompt, setFormPrompt] = useState("");
  const [formTone, setFormTone] = useState("Default (Balanced)");
  const [formModel, setFormModel] = useState("auto");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Sandbox Test Chat State inside Editor
  const [sandboxMessages, setSandboxMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([
    {
      role: "assistant",
      content: "Hello! I am ready in the Persona Studio. Ask me anything to test how I respond with these instructions."
    }
  ]);
  const [sandboxInput, setSandboxInput] = useState("");
  const [isSandboxThinking, setIsSandboxThinking] = useState(false);
  const sandboxScrollRef = useRef<HTMLDivElement>(null);

  const loadData = () => {
    setPersonas(getAllPersonas());
    setActiveId(getActivePersonaId());
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
      setIsEditing(false);
      setEditingId(null);
      setErrorMessage(null);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleUpdate = () => loadData();
    window.addEventListener("adi-personas-updated", handleUpdate);
    window.addEventListener("adi-persona-changed", handleUpdate);
    return () => {
      window.removeEventListener("adi-personas-updated", handleUpdate);
      window.removeEventListener("adi-persona-changed", handleUpdate);
    };
  }, []);

  // Keyboard shortcut Esc to close studio
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        if (isEditing) {
          setIsEditing(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isEditing, onClose]);

  const showToast = (msg: string) => {
    setActiveToast(msg);
    setTimeout(() => setActiveToast(null), 3000);
  };

  const handleStartCreate = () => {
    setEditingId(null);
    setFormName("");
    setFormTagline("");
    setFormAvatar("🤖");
    setFormColor(COLOR_THEMES[0].id);
    setFormPrompt("");
    setFormTone("Default (Balanced)");
    setFormModel("auto");
    setErrorMessage(null);
    setSandboxMessages([
      {
        role: "assistant",
        content: "Hello! I am your newly configured AI persona. Send a message to test my responses."
      }
    ]);
    setIsEditing(true);
  };

  const handleStartEdit = (persona: AdiPersona) => {
    setEditingId(persona.id);
    setFormName(persona.name);
    setFormTagline(persona.tagline);
    setFormAvatar(persona.avatar);
    setFormColor(persona.color);
    setFormPrompt(persona.systemPrompt);
    setFormTone(persona.baseTone || "Default (Balanced)");
    setFormModel(normalizePersonaModelId(persona.defaultModel));
    setErrorMessage(null);
    setSandboxMessages([
      {
        role: "assistant",
        content: `Persona "${persona.name}" loaded. Test prompts below to inspect response behavior.`
      }
    ]);
    setIsEditing(true);
  };

  const handleCloneBuiltIn = (persona: AdiPersona) => {
    setEditingId(null);
    setFormName(`${persona.name} (Custom)`);
    setFormTagline(persona.tagline);
    setFormAvatar(persona.avatar);
    setFormColor(persona.color);
    setFormPrompt(persona.systemPrompt);
    setFormTone(persona.baseTone || "Default (Balanced)");
    setFormModel(normalizePersonaModelId(persona.defaultModel));
    setErrorMessage(null);
    setSandboxMessages([
      {
        role: "assistant",
        content: `Cloned from ${persona.name}. Customize the directives to make this persona your own.`
      }
    ]);
    setIsEditing(true);
  };

  const handleApplyTemplate = (tmpl: typeof PROMPT_TEMPLATES[0]) => {
    setFormName(tmpl.name);
    setFormTagline(tmpl.tagline);
    setFormAvatar(tmpl.icon);
    setFormColor(tmpl.color);
    setFormPrompt(tmpl.prompt);
    setFormTone(tmpl.tone);
    setFormModel(tmpl.model);
    showToast(`Applied ${tmpl.name} preset!`);
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      setErrorMessage("Please enter a name for your persona.");
      return;
    }
    if (!formPrompt.trim()) {
      setErrorMessage("Please write system prompt / instructions for your persona.");
      return;
    }

    const saved = saveCustomPersona({
      id: editingId || undefined,
      name: formName.trim(),
      tagline: formTagline.trim() || "Custom AI Specialist",
      avatar: formAvatar.trim() || "🤖",
      color: formColor,
      systemPrompt: formPrompt.trim(),
      baseTone: formTone,
      defaultModel: formModel
    });

    const activated = setActivePersonaId(saved.id);
    setActiveId(saved.id);
    onPersonaActivated?.(activated);
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 720, duration: 2 } }));

    loadData();
    setIsEditing(false);
    showToast(`Persona "${saved.name}" activated!`);
  };

  const handleActivate = (persona: AdiPersona) => {
    const updated = setActivePersonaId(persona.id);
    setActiveId(persona.id);
    onPersonaActivated?.(updated);
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 720, duration: 2 } }));
    showToast(`Switched to "${persona.name}"`);
  };

  const handleDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    deleteCustomPersona(id);
    setConfirmDeleteId(null);
    loadData();
    showToast("Custom persona deleted");
  };

  const handleSendSandboxMessage = () => {
    if (!sandboxInput.trim() || isSandboxThinking) return;
    const userText = sandboxInput.trim();
    setSandboxInput("");
    setSandboxMessages(prev => [...prev, { role: "user", content: userText }]);
    setIsSandboxThinking(true);

    setTimeout(() => {
      let reply = "";
      const personaTitle = formName || "Custom Persona";
      const toneLower = formTone.toLowerCase();

      if (toneLower.includes("concise")) {
        reply = `**[${personaTitle}] Direct Analysis**:\n• Input acknowledged: "${userText.slice(0, 45)}..."\n• Key Takeaway: Adhering to ${formTone} mode. Action items are optimized for direct execution.`;
      } else if (toneLower.includes("academic")) {
        reply = `**[${personaTitle}] Theoretical Breakdown**:\nExamining your query "${userText}" from first principles. By applying structured methodology and formal definitions, we deduce the primary dynamics governing this system.`;
      } else if (toneLower.includes("poetic") || toneLower.includes("creative")) {
        reply = `*A spark ignites as the concept unfolds...*\n"${userText}" is a gateway into uncharted narrative dimensions. Here, every detail bends toward imagination and evocative resonance.`;
      } else if (toneLower.includes("mentor")) {
        reply = `**[${personaTitle}] Mentor Assessment**:\nLet's analyze what you just asked: "${userText}". Here is where you must focus first. Execute the fundamentals before moving to edge cases.`;
      } else {
        reply = `As **${personaTitle}**, I am operating with instructions to specialize in ${formTagline || "advanced assistance"}. Regarding your request, I will adhere to your customized behavioral directives.`;
      }

      setSandboxMessages(prev => [...prev, { role: "assistant", content: reply }]);
      setIsSandboxThinking(false);
      setTimeout(() => {
        sandboxScrollRef.current?.scrollTo({ top: sandboxScrollRef.current.scrollHeight, behavior: "smooth" });
      }, 50);
    }, 600);
  };

  const filteredPersonas = useMemo(() => {
    let list = personas;
    if (activeTabFilter === "custom") {
      list = list.filter(p => p.isCustom);
    } else if (activeTabFilter === "built-in") {
      list = list.filter(p => !p.isCustom);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(p => 
        p.name.toLowerCase().includes(q) || 
        p.tagline.toLowerCase().includes(q) || 
        p.systemPrompt.toLowerCase().includes(q)
      );
    }
    return list;
  }, [personas, activeTabFilter, searchQuery]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.2 }}
        className={`fixed inset-0 z-[220] flex flex-col w-full h-[100dvh] overflow-hidden select-none ${
          isDarkMode 
            ? "bg-[#090b10] text-gray-100" 
            : "bg-[#f8fafc] text-gray-900"
        }`}
      >
        {/* Toast Notification */}
        <AnimatePresence>
          {activeToast && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="absolute top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500 text-white font-semibold text-xs shadow-2xl shadow-emerald-500/30"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{activeToast}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Studio Top Navigation Bar */}
        <header className={`h-16 px-4 sm:px-6 border-b flex items-center justify-between shrink-0 z-20 ${
          isDarkMode 
            ? "bg-[#0d1017]/90 border-white/10 backdrop-blur-md" 
            : "bg-white/90 border-gray-200 backdrop-blur-md"
        }`}>
          {/* Left: Branding & Spark Icon */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-blue-600 p-1.5 flex items-center justify-center shadow-lg shadow-purple-500/25 shrink-0">
              <img
                src="/spark-logo.svg"
                alt="Adi Spark"
                className="w-full h-full object-contain filter drop-shadow"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight bg-gradient-to-r from-blue-400 via-indigo-300 to-purple-400 bg-clip-text text-transparent">
                  Adi Persona Studio
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider bg-purple-500/15 text-purple-400 border border-purple-500/25">
                  AI Behavior Lab
                </span>
              </div>
              <p className="text-[11px] text-gray-400 hidden sm:block">
                Architect specialized system instructions, reasoning tiers, and tones
              </p>
            </div>
          </div>

          {/* Center / Action Buttons */}
          <div className="flex items-center gap-2 sm:gap-3">
            {isEditing ? (
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  isDarkMode 
                    ? "border-white/10 hover:bg-white/10 text-gray-300" 
                    : "border-gray-200 hover:bg-gray-100 text-gray-700"
                }`}
              >
                <span>← Back to Gallery</span>
              </button>
            ) : (
              <button
                onClick={handleStartCreate}
                className="flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white shadow-lg shadow-indigo-600/25 transition-all hover:scale-[1.02] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Persona</span>
              </button>
            )}

            {/* Close Studio Button */}
            <button
              onClick={onClose}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode 
                  ? "border-white/10 hover:bg-white/10 text-gray-400 hover:text-white" 
                  : "border-gray-200 hover:bg-gray-100 text-gray-500 hover:text-gray-900"
              }`}
              title="Close Studio (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Studio Content Area */}
        <div className="flex-1 overflow-hidden relative flex flex-col">
          {isEditing ? (
            /* ========================================================================= */
            /* SPLIT STUDIO CANVAS: Left Column (Config) + Right Column (Live Sandbox)   */
            /* ========================================================================= */
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden h-full">
              {/* Left Column: Persona Configuration Controls */}
              <div className={`lg:col-span-7 h-full overflow-y-auto p-4 sm:p-6 lg:p-8 custom-scrollbar border-b lg:border-b-0 lg:border-r ${
                isDarkMode ? "border-white/10 bg-[#0c0e14]" : "border-gray-200 bg-white"
              }`}>
                <form onSubmit={handleSaveForm} className="space-y-6 max-w-2xl mx-auto pb-12">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-black tracking-tight flex items-center gap-2">
                        <Sliders className="w-5 h-5 text-blue-500" />
                        <span>{editingId ? "Edit Persona Directives" : "Create Specialized Persona"}</span>
                      </h2>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Define domain expertise, conversational boundaries, and thinking instructions
                      </p>
                    </div>

                    <button
                      type="submit"
                      className="hidden sm:flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white shadow-md cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Save & Activate</span>
                    </button>
                  </div>

                  {errorMessage && (
                    <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 text-xs font-medium">
                      {errorMessage}
                    </div>
                  )}

                  {/* Preset Templates Quick Selector */}
                  <div className="p-3.5 rounded-2xl border border-dashed border-indigo-500/30 bg-indigo-500/5">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-indigo-400 flex items-center gap-1.5">
                        <Lightbulb className="w-3.5 h-3.5" />
                        <span>Quick Inspiration Presets (1-Click Fill)</span>
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {PROMPT_TEMPLATES.map((tmpl) => (
                        <button
                          key={tmpl.name}
                          type="button"
                          onClick={() => handleApplyTemplate(tmpl)}
                          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-all cursor-pointer ${
                            isDarkMode
                              ? "bg-white/5 border-white/10 hover:border-indigo-500/50 hover:bg-white/10 text-gray-300"
                              : "bg-white border-gray-200 hover:border-indigo-400 hover:bg-indigo-50 text-gray-700"
                          }`}
                        >
                          <span>{tmpl.icon}</span>
                          <span>{tmpl.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* SECTION 1: Identity & Persona Name */}
                  <div className="space-y-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                      1. Persona Identity
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold mb-1.5">
                          Persona Name <span className="text-rose-400">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={formName}
                          onChange={(e) => setFormName(e.target.value)}
                          placeholder="e.g. Python Architect"
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none focus:ring-2 focus:ring-blue-500/50 ${
                            isDarkMode 
                              ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500" 
                              : "bg-gray-50 border-gray-200 text-gray-900 placeholder:text-gray-400"
                          }`}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold mb-1.5">
                          Role / Short Tagline
                        </label>
                        <input
                          type="text"
                          value={formTagline}
                          onChange={(e) => setFormTagline(e.target.value)}
                          placeholder="e.g. Senior Backend & System Specialist"
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none focus:ring-2 focus:ring-blue-500/50 ${
                            isDarkMode 
                              ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500" 
                              : "bg-gray-50 border-gray-200 text-gray-900 placeholder:text-gray-400"
                          }`}
                        />
                      </div>
                    </div>

                    {/* Emoji / Avatar Picker */}
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Avatar Emoji / Symbol
                      </label>
                      <div className="flex items-center gap-3 mb-2.5">
                        <input
                          type="text"
                          maxLength={4}
                          value={formAvatar}
                          onChange={(e) => setFormAvatar(e.target.value)}
                          className={`w-14 text-center py-2.5 rounded-xl border text-xl font-bold outline-none ${
                            isDarkMode ? "bg-white/5 border-white/10 text-white" : "bg-gray-50 border-gray-200"
                          }`}
                        />
                        <span className="text-xs text-gray-400">
                          Select from gallery below or paste your own custom emoji
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {PRESET_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => setFormAvatar(emoji)}
                            className={`w-9 h-9 rounded-xl border text-base flex items-center justify-center transition-all cursor-pointer ${
                              formAvatar === emoji
                                ? "bg-blue-600 text-white border-blue-500 scale-110 shadow-md"
                                : isDarkMode
                                ? "bg-white/5 border-white/10 hover:bg-white/10 text-gray-300"
                                : "bg-gray-100 border-gray-200 hover:bg-gray-200 text-gray-700"
                            }`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Gradient Themes */}
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Card Color Glow
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {COLOR_THEMES.map((th) => (
                          <button
                            key={th.id}
                            type="button"
                            onClick={() => setFormColor(th.id)}
                            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-medium transition-all cursor-pointer ${
                              formColor === th.id
                                ? "border-blue-500 bg-blue-500/10 text-blue-400 shadow-sm"
                                : isDarkMode
                                ? "border-white/10 hover:bg-white/5 text-gray-400"
                                : "border-gray-200 hover:bg-gray-50 text-gray-600"
                            }`}
                          >
                            <div className={`w-4 h-4 rounded-full ${th.bg} shrink-0`} />
                            <span className="truncate">{th.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* SECTION 2: Model & Cognitive Tone */}
                  <div className="space-y-4 pt-4 border-t border-white/10">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                      2. Cognitive Engine & Tone
                    </h3>

                    {/* Preferred AI Model Selection */}
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Preferred AI Model <span className="text-rose-400">*</span>
                      </label>
                      <p className="text-[11px] text-gray-400 mb-2">
                        Select which specialized intelligence model powers this persona
                      </p>

                      <div className="space-y-2">
                        {MODELS.map((m) => {
                          const isSelected = formModel === m.id;
                          return (
                            <div
                              key={m.id}
                              onClick={() => setFormModel(m.id)}
                              className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                                isSelected
                                  ? isDarkMode
                                    ? "bg-blue-600/15 border-blue-500 text-white shadow-md shadow-blue-500/10"
                                    : "bg-blue-50 border-blue-500 text-blue-900 shadow-md shadow-blue-500/10"
                                  : isDarkMode
                                  ? "bg-white/5 border-white/10 hover:border-white/20 text-gray-300"
                                  : "bg-gray-50 border-gray-200 hover:border-gray-300 text-gray-700"
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                  isSelected ? "border-blue-500 bg-blue-500" : "border-gray-500"
                                }`}>
                                  {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs sm:text-sm font-bold truncate">{m.label}</span>
                                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                      isSelected 
                                        ? "bg-blue-500/20 text-blue-400 border border-blue-500/30" 
                                        : "bg-gray-500/10 text-gray-400"
                                    }`}>
                                      {m.badge}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-gray-400 truncate mt-0.5">
                                    {m.sublabel}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Behavioral Tone */}
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Behavioral Tone
                      </label>
                      <select
                        value={formTone}
                        onChange={(e) => setFormTone(e.target.value)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none focus:ring-2 focus:ring-blue-500/50 ${
                          isDarkMode 
                            ? "bg-[#141722] border-white/10 text-white" 
                            : "bg-gray-50 border-gray-200 text-gray-900"
                        }`}
                      >
                        {TONES.map(t => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* SECTION 3: System Prompt Directives */}
                  <div className="space-y-4 pt-4 border-t border-white/10">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                        3. System Prompt & Directives <span className="text-rose-400">*</span>
                      </h3>
                      <span className="text-[11px] text-blue-400">
                        Authoritative Instructions
                      </span>
                    </div>

                    <p className="text-xs text-gray-400">
                      Write the exact rules, knowledge constraints, forbidden words, and output styling for this persona.
                    </p>

                    <textarea
                      required
                      rows={8}
                      value={formPrompt}
                      onChange={(e) => setFormPrompt(e.target.value)}
                      placeholder="You are an expert specialist. In every response, you must..."
                      className={`w-full p-4 rounded-2xl border text-xs sm:text-sm font-mono leading-relaxed outline-none focus:ring-2 focus:ring-blue-500/50 resize-y custom-scrollbar ${
                        isDarkMode 
                          ? "bg-[#090b10] border-white/10 text-white placeholder:text-gray-600" 
                          : "bg-gray-50 border-gray-200 text-gray-900 placeholder:text-gray-400"
                      }`}
                    />
                  </div>

                  {/* Submit Bar for Mobile / Small Screens */}
                  <div className="flex items-center justify-end gap-3 pt-6 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setIsEditing(false)}
                      className={`px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        isDarkMode ? "text-gray-400 hover:text-white" : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-6 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white shadow-lg shadow-indigo-600/25 transition-all cursor-pointer"
                    >
                      Save & Activate Persona
                    </button>
                  </div>
                </form>
              </div>

              {/* Right Column: Interactive Live Sandbox & Card Visualizer */}
              <div className={`lg:col-span-5 h-full flex flex-col p-4 sm:p-6 lg:p-8 overflow-hidden ${
                isDarkMode ? "bg-[#08090d]" : "bg-gray-50/70"
              }`}>
                {/* Live Card Visualizer */}
                <div className="mb-4">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400 block mb-2">
                    Live Identity Card
                  </span>
                  <div className={`p-4 rounded-2xl border transition-all ${
                    isDarkMode 
                      ? "bg-gradient-to-b from-white/10 to-white/5 border-white/10 shadow-xl" 
                      : "bg-white border-gray-200 shadow-md"
                  }`}>
                    <div className="flex items-center gap-3">
                      <div className={`w-12 h-12 rounded-2xl bg-gradient-to-tr ${formColor} flex items-center justify-center text-2xl text-white shadow-lg shrink-0`}>
                        {formAvatar}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-sm truncate">
                            {formName || "Untitled Persona"}
                          </h4>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-purple-500/20 text-purple-400 border border-purple-500/30">
                            Custom
                          </span>
                        </div>
                        <p className="text-xs text-gray-400 truncate mt-0.5">
                          {formTagline || "Configured in Persona Studio"}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-400 border border-blue-500/20 font-medium">
                        {MODELS.find(m => m.id === formModel)?.label.split("(")[0] || "Auto"}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white/5 text-gray-400 font-medium">
                        {formTone}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Live Sandbox Interactive Chat */}
                <div className="flex-1 flex flex-col min-h-0 rounded-2xl border overflow-hidden bg-black/20 border-white/10">
                  <div className="p-3 border-b border-white/10 flex items-center justify-between shrink-0">
                    <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Studio Sandbox (Test Persona Voice)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSandboxMessages([
                        {
                          role: "assistant",
                          content: `Ready to test "${formName || 'Persona'}". Send a prompt below.`
                        }
                      ])}
                      className="p-1 rounded-md text-gray-500 hover:text-gray-300 transition-colors"
                      title="Clear Sandbox"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Sandbox Messages Area */}
                  <div ref={sandboxScrollRef} className="flex-1 overflow-y-auto p-3 space-y-3 custom-scrollbar text-xs">
                    {sandboxMessages.map((msg, i) => (
                      <div
                        key={i}
                        className={`flex gap-2.5 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                      >
                        {msg.role === "assistant" && (
                          <div className={`w-6 h-6 rounded-lg bg-gradient-to-tr ${formColor} flex items-center justify-center text-xs text-white shrink-0`}>
                            {formAvatar}
                          </div>
                        )}
                        <div
                          className={`max-w-[85%] p-3 rounded-2xl leading-relaxed whitespace-pre-wrap ${
                            msg.role === "user"
                              ? "bg-blue-600 text-white rounded-tr-none font-medium"
                              : isDarkMode
                              ? "bg-white/10 text-gray-200 rounded-tl-none border border-white/10"
                              : "bg-white text-gray-800 rounded-tl-none border border-gray-200 shadow-sm"
                          }`}
                        >
                          {msg.content}
                        </div>
                      </div>
                    ))}
                    {isSandboxThinking && (
                      <div className="flex items-center gap-2 text-xs text-blue-400 italic">
                        <div className="w-3 h-3 rounded-full border-2 border-blue-400 border-t-transparent animate-spin" />
                        <span>{formName || "Persona"} is formulating response...</span>
                      </div>
                    )}
                  </div>

                  {/* Quick Test Prompt Chips */}
                  <div className="px-3 pt-2 pb-1 border-t border-white/5 flex gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                    {["Introduce yourself", "What are your core rules?", "Write a quick test"].map((quick) => (
                      <button
                        key={quick}
                        type="button"
                        onClick={() => {
                          setSandboxInput(quick);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] whitespace-nowrap transition-colors ${
                          isDarkMode
                            ? "bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white"
                            : "bg-gray-100 hover:bg-gray-200 text-gray-600"
                        }`}
                      >
                        {quick}
                      </button>
                    ))}
                  </div>

                  {/* Sandbox Input Field */}
                  <div className="p-3 border-t border-white/10 flex items-center gap-2 shrink-0">
                    <input
                      type="text"
                      value={sandboxInput}
                      onChange={(e) => setSandboxInput(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleSendSandboxMessage()}
                      placeholder={`Test prompt for ${formName || "persona"}...`}
                      className={`flex-1 px-3 py-2 rounded-xl text-xs outline-none border focus:ring-1 focus:ring-blue-500 ${
                        isDarkMode 
                          ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500" 
                          : "bg-white border-gray-200 text-gray-900 placeholder:text-gray-400"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={handleSendSandboxMessage}
                      className="p-2 rounded-xl bg-blue-600 text-white hover:bg-blue-500 transition-colors shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* ========================================================================= */
            /* PERSONA GALLERY VIEW: Hero + Filters + Persona Cards Grid                 */
            /* ========================================================================= */
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto w-full">
              {/* Studio Hero Banner */}
              <div className={`p-6 sm:p-8 rounded-3xl border relative overflow-hidden ${
                isDarkMode 
                  ? "bg-gradient-to-r from-blue-950/40 via-purple-950/30 to-indigo-950/40 border-white/10" 
                  : "bg-gradient-to-r from-blue-50 via-indigo-50 to-purple-50 border-blue-100"
              }`}>
                <div className="relative z-10 max-w-2xl">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-blue-500/15 text-blue-400 border border-blue-500/25 mb-3">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Intelligent Agent Personas</span>
                  </div>
                  <h2 className="text-xl sm:text-3xl font-black tracking-tight leading-tight">
                    Switch Personas to Transform Adi AI's Expertise
                  </h2>
                  <p className="text-xs sm:text-sm text-gray-400 mt-2 leading-relaxed">
                    Select a built-in domain specialist or create custom personas with unique system instructions, tone settings, and preferred intelligence tiers.
                  </p>
                </div>

                <div className="absolute -right-12 -bottom-12 w-64 h-64 rounded-full bg-gradient-to-tr from-blue-600/20 to-purple-600/20 blur-3xl pointer-events-none" />
              </div>

              {/* Filter Tabs & Search Bar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                {/* Category Pills */}
                <div className="flex items-center gap-1.5 p-1 rounded-2xl border bg-black/20 border-white/10 shrink-0">
                  <button
                    onClick={() => setActiveTabFilter("all")}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTabFilter === "all"
                        ? "bg-blue-600 text-white shadow-md"
                        : "text-gray-400 hover:text-white"
                    }`}
                  >
                    All Personas ({personas.length})
                  </button>
                  <button
                    onClick={() => setActiveTabFilter("custom")}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTabFilter === "custom"
                        ? "bg-blue-600 text-white shadow-md"
                        : "text-gray-400 hover:text-white"
                    }`}
                  >
                    Custom ({personas.filter(p => p.isCustom).length})
                  </button>
                  <button
                    onClick={() => setActiveTabFilter("built-in")}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTabFilter === "built-in"
                        ? "bg-blue-600 text-white shadow-md"
                        : "text-gray-400 hover:text-white"
                    }`}
                  >
                    Specialists ({personas.filter(p => !p.isCustom).length})
                  </button>
                </div>

                {/* Search Input */}
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search personas by name, expertise, or style..."
                    className={`w-full pl-9 pr-4 py-2 rounded-2xl border text-xs outline-none focus:ring-1 focus:ring-blue-500 ${
                      isDarkMode 
                        ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500" 
                        : "bg-white border-gray-200 text-gray-900 placeholder:text-gray-400"
                    }`}
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery("")}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white text-xs"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Personas Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pb-12">
                {filteredPersonas.map((persona) => {
                  const isActive = activeId === persona.id;
                  const normalizedModelId = normalizePersonaModelId(persona.defaultModel);
                  const modelObj = MODELS.find(m => m.id === normalizedModelId);
                  const modelLabel = modelObj ? modelObj.label.split("(")[0].trim() : "Auto";

                  return (
                    <motion.div
                      key={persona.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2 }}
                      className={`p-5 rounded-3xl border transition-all relative flex flex-col justify-between group ${
                        isActive
                          ? isDarkMode
                            ? "bg-blue-600/15 border-blue-500 shadow-xl shadow-blue-500/10 ring-1 ring-blue-500"
                            : "bg-blue-50 border-blue-500 shadow-xl shadow-blue-500/10 ring-1 ring-blue-500"
                          : isDarkMode
                          ? "bg-white/5 border-white/10 hover:border-white/20 hover:bg-white/[0.08]"
                          : "bg-white border-gray-200 hover:border-gray-300 hover:shadow-md"
                      }`}
                    >
                      <div>
                        {/* Header: Avatar, Name, Badges */}
                        <div className="flex items-start justify-between gap-3 mb-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-12 h-12 rounded-2xl bg-gradient-to-tr ${persona.color} flex items-center justify-center text-2xl text-white shadow-md shrink-0`}>
                              {persona.avatar}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className="font-bold text-sm truncate">
                                  {persona.name}
                                </h3>
                                {persona.isCustom && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-purple-500/15 text-purple-400 border border-purple-500/25 shrink-0">
                                    Custom
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-gray-400 truncate mt-0.5">
                                {persona.tagline}
                              </p>
                            </div>
                          </div>

                          {/* Action Menu Buttons */}
                          <div className="flex items-center gap-1 shrink-0">
                            {persona.isCustom ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(persona)}
                                  className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                                    isDarkMode
                                      ? "border-white/10 hover:bg-white/10 text-gray-300 hover:text-white"
                                      : "border-gray-200 hover:bg-gray-100 text-gray-600"
                                  }`}
                                  title="Edit Persona"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {confirmDeleteId === persona.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={(e) => handleDelete(persona.id, e)}
                                      className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                                      title="Confirm delete"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setConfirmDeleteId(null);
                                      }}
                                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                                        isDarkMode
                                          ? "border-white/10 text-gray-300 hover:bg-white/10"
                                          : "border-gray-200 text-gray-600 hover:bg-gray-100"
                                      }`}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => handleDelete(persona.id, e)}
                                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                                      isDarkMode
                                        ? "border-rose-500/20 hover:bg-rose-500/15 text-rose-400"
                                        : "border-rose-200 hover:bg-rose-50 text-rose-600"
                                    }`}
                                    title="Delete Persona"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleCloneBuiltIn(persona)}
                                className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                                  isDarkMode
                                    ? "border-white/10 hover:bg-white/10 text-gray-400 hover:text-white"
                                    : "border-gray-200 hover:bg-gray-100 text-gray-600"
                                }`}
                                title="Clone & Customize Persona"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* System Prompt Summary */}
                        <p className="text-xs text-gray-400 line-clamp-3 font-mono leading-relaxed bg-black/15 p-2.5 rounded-xl border border-white/5">
                          {persona.systemPrompt}
                        </p>

                        {/* Badges: Model & Tone */}
                        <div className="flex flex-wrap items-center gap-1.5 mt-3 text-[11px]">
                          <span className={`px-2 py-0.5 rounded-lg border font-medium ${
                            isDarkMode
                              ? "bg-blue-500/10 border-blue-500/20 text-blue-400"
                              : "bg-blue-50 border-blue-200 text-blue-700"
                          }`}>
                            {modelLabel}
                          </span>
                          <span className={`px-2 py-0.5 rounded-lg border font-medium ${
                            isDarkMode
                              ? "bg-white/5 border-white/10 text-gray-300"
                              : "bg-gray-100 border-gray-200 text-gray-700"
                          }`}>
                            {persona.baseTone || "Balanced"}
                          </span>
                        </div>
                      </div>

                      {/* Footer: Activate Button */}
                      <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between">
                        {isActive ? (
                          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                            <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                            <span>Currently Active</span>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-500">
                            Click to activate
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => handleActivate(persona)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            isActive
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                              : "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-md shadow-blue-600/20"
                          }`}
                        >
                          {isActive ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Active</span>
                            </>
                          ) : (
                            <>
                              <span>Activate</span>
                              <ArrowRight className="w-3 h-3" />
                            </>
                          )}
                        </button>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
};
