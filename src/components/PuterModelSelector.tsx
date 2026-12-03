import React, { useState, useEffect, useMemo } from 'react';
import { 
  Sparkles, 
  RotateCw, 
  Search, 
  Check, 
  ChevronDown, 
  Layers, 
  Cpu, 
  Eye, 
  Image as ImageIcon, 
  Video, 
  Music, 
  Code2, 
  BrainCircuit,
  Info
} from 'lucide-react';
import { PuterModel, getPuterModels, groupPuterModels } from '../services/puterEngine';
import { puterProvider } from '../providers/puterProvider';
import { LogIn, CheckCircle2 } from 'lucide-react';

interface PuterModelSelectorProps {
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  className?: string;
  isCompact?: boolean;
}

export const PuterModelSelector: React.FC<PuterModelSelectorProps> = ({
  selectedModel,
  onSelectModel,
  className = "",
  isCompact = false
}) => {
  const [models, setModels] = useState<PuterModel[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [puterUser, setPuterUser] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const checkAuth = async () => {
    try {
      const signed = await puterProvider.isSignedIn();
      const hasToken = typeof localStorage !== 'undefined' && !!localStorage.getItem("adi_puter_token");
      setIsSignedIn(signed || hasToken);
      if (signed) {
        const u = await puterProvider.getUser();
        setPuterUser(u?.username || "Connected");
      } else if (hasToken) {
        setPuterUser("Token Active");
      }
    } catch {}
  };

  const handleConnect = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      setIsConnecting(true);
      await puterProvider.signIn();
      await checkAuth();
      await loadModels(true);
    } catch (err: any) {
      console.warn("[PuterModelSelector] Connect notice:", err.message);
    } finally {
      setIsConnecting(false);
    }
  };

  const loadModels = async (force = false) => {
    try {
      if (force) setIsRefreshing(true);
      else setIsLoading(true);

      const list = await getPuterModels(force);
      setModels(list);
    } catch (err) {
      console.warn("[PuterModelSelector] Load notice:", err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadModels(false);
    checkAuth();
  }, []);

  const categorized = useMemo(() => {
    return groupPuterModels(models);
  }, [models]);

  const categories = [
    { id: 'all', label: 'All', icon: <Layers className="w-3 h-3" />, count: models.length + 1 },
    { id: 'gpt', label: 'GPT / OpenAI', icon: <Cpu className="w-3 h-3" />, count: categorized.gpt.length },
    { id: 'reasoning', label: 'Reasoning', icon: <BrainCircuit className="w-3 h-3" />, count: categorized.reasoning.length },
    { id: 'vision', label: 'Vision', icon: <Eye className="w-3 h-3" />, count: categorized.vision.length },
    { id: 'coding', label: 'Coding', icon: <Code2 className="w-3 h-3" />, count: categorized.coding.length },
    { id: 'image', label: 'Image', icon: <ImageIcon className="w-3 h-3" />, count: categorized.image.length },
    { id: 'video', label: 'Video', icon: <Video className="w-3 h-3" />, count: categorized.video.length },
    { id: 'audio', label: 'Audio', icon: <Music className="w-3 h-3" />, count: categorized.audio.length },
    { id: 'other', label: 'Other', icon: <Layers className="w-3 h-3" />, count: categorized.other.length },
  ];

  const filteredModels = useMemo(() => {
    let list: PuterModel[] = [];

    if (activeCategory === 'all') {
      list = models;
    } else if (activeCategory === 'gpt') {
      list = categorized.gpt;
    } else if (activeCategory === 'reasoning') {
      list = categorized.reasoning;
    } else if (activeCategory === 'vision') {
      list = categorized.vision;
    } else if (activeCategory === 'coding') {
      list = categorized.coding;
    } else if (activeCategory === 'image') {
      list = categorized.image;
    } else if (activeCategory === 'video') {
      list = categorized.video;
    } else if (activeCategory === 'audio') {
      list = categorized.audio;
    } else {
      list = categorized.other;
    }

    if (!searchQuery.trim()) return list;

    const q = searchQuery.toLowerCase().trim();
    return list.filter(m => 
      m.id.toLowerCase().includes(q) || 
      m.name.toLowerCase().includes(q) || 
      (m.provider && m.provider.toLowerCase().includes(q))
    );
  }, [models, categorized, activeCategory, searchQuery]);

  const currentModelObj = useMemo(() => {
    if (selectedModel === 'auto' || !selectedModel) {
      return { id: 'auto', name: 'Auto — Best Model', provider: 'Puter Intelligent Router' };
    }
    return models.find(m => m.id === selectedModel) || { id: selectedModel, name: selectedModel, provider: 'Puter' };
  }, [selectedModel, models]);

  return (
    <div className={`relative flex flex-col gap-1 w-full text-left ${className}`} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between text-xs text-premium-text-dim px-0.5">
        <label className="font-semibold text-premium-text flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-teal-400" />
          <span>Puter AI Model</span>
        </label>
        <div className="flex items-center gap-1.5">
          {isSignedIn ? (
            <span className="text-[10px] text-teal-400 bg-teal-500/10 border border-teal-500/20 px-1.5 py-0.5 rounded-full flex items-center gap-1 font-medium">
              <CheckCircle2 className="w-2.5 h-2.5 text-teal-400" />
              <span>{puterUser || "Connected"}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="flex items-center gap-1 text-[10px] text-teal-400 hover:text-teal-300 font-semibold px-1.5 py-0.5 rounded bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 transition-colors cursor-pointer"
              title="Connect official Puter account"
            >
              <LogIn className="w-2.5 h-2.5" />
              <span>{isConnecting ? "Connecting..." : "Connect Puter"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => loadModels(true)}
            disabled={isRefreshing}
            className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-teal-400 transition-colors cursor-pointer px-1 py-0.5 rounded hover:bg-white/5"
            title="Refresh models dynamically from Puter"
          >
            <RotateCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin text-teal-400' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Main trigger button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between px-3 py-2 bg-black/25 dark:bg-zinc-900/80 hover:bg-black/35 border border-teal-500/30 hover:border-teal-400/60 rounded-xl transition-all shadow-sm group"
      >
        <div className="flex items-center gap-2 truncate pr-2">
          <div className="w-2 h-2 rounded-full bg-teal-400 shrink-0 shadow-[0_0_8px_rgba(45,212,191,0.5)]" />
          <div className="flex flex-col text-left truncate">
            <span className="text-xs font-bold text-premium-text truncate">
              {currentModelObj.name}
            </span>
            <span className="text-[10px] text-premium-text-dim truncate">
              {selectedModel === 'auto' ? 'Auto · Selecting best model' : `${currentModelObj.provider || 'Puter'} · ${currentModelObj.id}`}
            </span>
          </div>
        </div>
        <ChevronDown className={`w-4 h-4 text-zinc-400 group-hover:text-zinc-200 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Dropdown panel */}
      {isOpen && (
        <>
          <div className="fixed inset-0 z-50" onClick={() => setIsOpen(false)} />
          <div className="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-[380px] bg-zinc-900/95 backdrop-blur-xl border border-zinc-700/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Search header */}
            <div className="p-2.5 border-b border-zinc-800 bg-zinc-950/60">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 absolute left-2.5 text-zinc-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search 900+ Puter models..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-zinc-800/80 border border-zinc-700/60 rounded-lg text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-teal-500 transition-colors"
                  autoFocus
                />
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-1 overflow-x-auto pt-2 pb-0.5 no-scrollbar">
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] whitespace-nowrap font-medium transition-all ${
                      activeCategory === cat.id
                        ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40 shadow-xs'
                        : 'bg-zinc-800/50 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 border border-transparent'
                    }`}
                  >
                    {cat.icon}
                    <span>{cat.label}</span>
                    {cat.count > 0 && <span className="opacity-60 text-[9px]">({cat.count})</span>}
                  </button>
                ))}
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1 divide-y divide-zinc-800/40">
              {/* Always provide Auto at the top if search is empty or matches auto */}
              {(!searchQuery || 'auto'.includes(searchQuery.toLowerCase())) && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectModel('auto');
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center justify-between p-2 rounded-xl text-left transition-colors ${
                    selectedModel === 'auto'
                      ? 'bg-teal-500/15 border border-teal-500/40 text-teal-300'
                      : 'hover:bg-zinc-800/60 text-zinc-200 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-teal-500/20 flex items-center justify-center text-teal-400">
                      <Sparkles className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <div className="font-bold text-xs text-zinc-100 flex items-center gap-1.5">
                        <span>Auto — Best Model</span>
                        <span className="text-[9px] bg-teal-500/20 text-teal-300 px-1.5 py-0.2 rounded font-semibold">Recommended</span>
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        Intelligently chooses coding, reasoning, vision, or chat models per request
                      </div>
                    </div>
                  </div>
                  {selectedModel === 'auto' && <Check className="w-4 h-4 text-teal-400 shrink-0" />}
                </button>
              )}

              {filteredModels.map((m) => {
                const isSelected = selectedModel === m.id;
                return (
                  <button
                    key={`puter-m-${m.id}`}
                    type="button"
                    onClick={() => {
                      onSelectModel(m.id);
                      setIsOpen(false);
                    }}
                    className={`w-full flex items-start justify-between p-2 rounded-xl text-left transition-colors pt-2 ${
                      isSelected
                        ? 'bg-teal-500/15 border border-teal-500/40 text-teal-300'
                        : 'hover:bg-zinc-800/60 text-zinc-200 border border-transparent'
                    }`}
                  >
                    <div className="flex flex-col gap-0.5 truncate pr-2">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="font-semibold text-xs text-zinc-100 truncate">{m.name}</span>
                        {m.provider && (
                          <span className="text-[9px] bg-zinc-800 text-zinc-400 px-1 py-0.2 rounded shrink-0 uppercase tracking-wider font-mono">
                            {m.provider}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400 truncate">
                        ID: {m.id}
                      </div>
                      <div className="flex items-center gap-2 text-[9px] text-zinc-500 flex-wrap mt-0.5">
                        {m.context && <span>{Math.round(m.context / 1000)}k ctx</span>}
                        {m.isVision && <span className="text-blue-400 bg-blue-500/10 px-1 rounded">Vision</span>}
                        {m.isCoding && <span className="text-emerald-400 bg-emerald-500/10 px-1 rounded">Code</span>}
                        {m.isReasoning && <span className="text-purple-400 bg-purple-500/10 px-1 rounded">Reasoning</span>}
                        {m.isImage && <span className="text-amber-400 bg-amber-500/10 px-1 rounded">Image</span>}
                        {m.isVideo && <span className="text-rose-400 bg-rose-500/10 px-1 rounded">Video</span>}
                        {m.isAudio && <span className="text-indigo-400 bg-indigo-500/10 px-1 rounded">Audio</span>}
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />}
                  </button>
                );
              })}

              {filteredModels.length === 0 && (
                <div className="py-8 text-center text-xs text-zinc-500">
                  {isLoading ? 'Discovering models from Puter catalogue...' : 'No models matching search filter'}
                </div>
              )}
            </div>

            {/* Footer with counts and status */}
            <div className="px-3 py-1.5 border-t border-zinc-800 bg-zinc-950/80 flex items-center justify-between text-[10px] text-zinc-400">
              <span className="flex items-center gap-1">
                <Info className="w-3 h-3 text-zinc-500" />
                <span>{models.length} real Puter models loaded</span>
              </span>
              <button
                type="button"
                onClick={() => loadModels(true)}
                className="hover:text-teal-400 text-zinc-400 transition-colors underline cursor-pointer"
              >
                Reload catalogue
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
