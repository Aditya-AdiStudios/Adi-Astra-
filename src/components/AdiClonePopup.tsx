import React, { useState, useEffect, useRef } from 'react';
import { Share, Copy, Check, MoreVertical, Send, Mic, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { askAdiClone, chatWithAdi } from '../services/gemini';
import { Message } from '../types';
import ReactMarkdown from 'react-markdown';

interface AdiClonePopupProps {
  selectedText: string;
  onClose: () => void;
  onMergeInChat: (text: string) => void;
  onMergeInNewChat: (text: string) => void;
}

export default function AdiClonePopup({ selectedText, onClose, onMergeInChat, onMergeInNewChat }: AdiClonePopupProps) {
  const [loading, setLoading] = useState(true);
  const [structuredData, setStructuredData] = useState<{explanation: string, hindiMeaning: string, synonyms: string} | null>(null);
  
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedAction, setCopiedAction] = useState<string | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const data = await askAdiClone(selectedText);
        setStructuredData(data);
      } catch (err: any) {
        console.warn("[AdiClonePopup] Error fetching clone data:", err?.message || err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [selectedText]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuOpen && menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (popupRef.current && !popupRef.current.contains(target)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menuOpen) setMenuOpen(false);
        else onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen, onClose]);

  const showCopiedNotice = (label: string) => {
    setCopiedAction(label);
    setTimeout(() => setCopiedAction(null), 1800);
  };

  const getFormattedCloneSummary = () => {
    if (structuredData) {
      return `Selected: ${selectedText}\n\nExplanation: ${structuredData.explanation}\nHindi Meaning: ${structuredData.hindiMeaning}\nSynonyms: ${structuredData.synonyms}`;
    }
    return selectedText;
  };

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(getFormattedCloneSummary());
      showCopiedNotice('Copied');
    } catch (err) {
      console.warn("[AdiClonePopup] Copy failed:", err);
    }
  };

  const handleShare = async () => {
    const text = getFormattedCloneSummary();
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Adi Clone', text });
      } else {
        await navigator.clipboard.writeText(text);
        showCopiedNotice('Shared to clipboard');
      }
    } catch (err) {
      try {
        await navigator.clipboard.writeText(text);
        showCopiedNotice('Copied');
      } catch {}
    }
  };

  const handleSend = async () => {
    if (!input.trim()) return;
    
    const newUserMsg: Message = { id: crypto.randomUUID(), role: "user", content: input, timestamp: new Date() };
    setMessages(prev => [...prev, newUserMsg]);
    setInput('');
    setIsTyping(true);
    
    try {
      const history = [...messages, newUserMsg];
      await chatWithAdi(
        history,
        (text) => {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            if (last && last.role === "assistant") {
              return [...prev.slice(0, -1), { ...last, content: text }];
            }
            return [...prev, { id: crypto.randomUUID(), role: "assistant", content: text, timestamp: new Date() }];
          });
        },
        undefined,
        "flash",
        "Auto detect",
        "assistant"
      );
    } catch (e: any) {
      console.warn("[AdiClonePopup] Error sending clone chat:", e?.message || e);
    } finally {
      setIsTyping(false);
    }
  };

  const handleCopySynonyms = async () => {
    const synonymsText = structuredData?.synonyms || selectedText;
    try {
      await navigator.clipboard.writeText(synonymsText);
      showCopiedNotice('Synonyms copied');
    } catch (err) {
      console.warn("[AdiClonePopup] Copy synonyms failed:", err);
    }
    setMenuOpen(false);
  };

  const handleMergeInChat = () => {
    const content = structuredData
      ? `Explanation: ${structuredData.explanation}\nHindi Meaning: ${structuredData.hindiMeaning}\nSynonyms: ${structuredData.synonyms}`
      : selectedText;
    onMergeInChat(content);
    setMenuOpen(false);
    onClose();
  };

  const handleMergeInNewChat = () => {
    const content = structuredData
      ? `Explanation: ${structuredData.explanation}\nHindi Meaning: ${structuredData.hindiMeaning}\nSynonyms: ${structuredData.synonyms}`
      : selectedText;
    onMergeInNewChat(content);
    setMenuOpen(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/25 backdrop-blur-sm">
      <motion.div
        ref={popupRef}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.2 }}
        className="relative w-[92%] max-w-lg bg-white/90 backdrop-blur-xl rounded-[24px] shadow-2xl flex flex-col max-h-[82vh]"
        style={{
          boxShadow: '0 20px 45px -15px rgba(0,0,0,0.2)',
        }}
      >
        {/* Gradient Border Overlay */}
        <div className="absolute inset-0 rounded-[24px] pointer-events-none p-[1px] z-20" style={{
            background: 'linear-gradient(135deg, #3b82f6 0%, #ec4899 100%)',
            WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
            WebkitMaskComposite: 'xor',
            maskComposite: 'exclude'
        }} />

        {/* Header (higher z-index than content so dropdown menu stays visible and unclipped) */}
        <div className="flex items-center justify-between px-6 h-[64px] border-b border-gray-200/70 relative z-30 shrink-0 rounded-t-[24px]">
          <div className="flex items-center gap-3">
            <img src="/spark-logo.svg" alt="Adi AI" className="w-6 h-6 object-contain shrink-0" />
            <h2 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-700 via-purple-600 to-pink-500">
              Adi clone
            </h2>
            {copiedAction && (
              <span className="text-[11px] font-medium text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                {copiedAction}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-gray-600 relative">
            <button
              type="button"
              onClick={handleShare}
              title="Share"
              className="p-2 rounded-full hover:bg-gray-100 hover:text-gray-900 transition-colors cursor-pointer"
            >
              <Share className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <button
              type="button"
              onClick={handleCopyAll}
              title="Copy"
              className="p-2 rounded-full hover:bg-gray-100 hover:text-gray-900 transition-colors cursor-pointer"
            >
              {copiedAction === 'Copied' ? (
                <Check className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-600" />
              ) : (
                <Copy className="w-4 h-4 sm:w-5 sm:h-5" />
              )}
            </button>

            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((prev) => !prev);
                }}
                aria-expanded={menuOpen}
                aria-label="More options"
                className={`p-2 rounded-full transition-colors cursor-pointer ${menuOpen ? 'bg-gray-100 text-gray-900' : 'hover:bg-gray-100 hover:text-gray-900'}`}
              >
                <MoreVertical className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
              
              {/* 3-dot Menu Dropdown */}
              <AnimatePresence>
                {menuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.96 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 top-full mt-2 bg-white rounded-xl shadow-2xl border border-gray-200/80 py-1.5 w-52 z-50 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={handleMergeInChat}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors whitespace-nowrap text-gray-700 cursor-pointer"
                    >
                      Merge in this chat
                    </button>
                    <button
                      type="button"
                      onClick={handleMergeInNewChat}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors whitespace-nowrap text-gray-700 cursor-pointer"
                    >
                      Merge in New chat
                    </button>
                    <button
                      type="button"
                      onClick={handleCopySynonyms}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 transition-colors whitespace-nowrap text-gray-700 cursor-pointer"
                    >
                      Copy Synonyms
                    </button>
                    <div className="h-[1px] bg-gray-100 my-1"></div>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onClose();
                      }}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-red-50 transition-colors whitespace-nowrap text-red-600 font-medium cursor-pointer"
                    >
                      Close
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-5 overflow-y-auto relative z-10 flex-1 flex flex-col gap-3.5">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
            </div>
          ) : structuredData ? (
            <>
              {/* SECTION 1 */}
              <div className="flex items-center gap-4 p-[18px] rounded-[16px] border border-gray-200/80 bg-white/70 backdrop-blur-sm">
                <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center shrink-0 border border-blue-100">
                  <span className="font-bold text-blue-700 text-sm">Q</span>
                </div>
                <div className="w-[1px] self-stretch bg-gray-200/80 mx-1"></div>
                <p className="text-gray-800 text-sm font-medium leading-relaxed">{selectedText}</p>
              </div>

              {/* SECTION 2 */}
              <div className="flex items-center gap-4 p-[18px] rounded-[16px] border border-gray-200/80 bg-white/70 backdrop-blur-sm">
                <div className="w-8 h-8 flex items-center justify-center shrink-0">
                  <img src="/spark-logo.svg" alt="" className="w-5 h-5 object-contain" />
                </div>
                <div className="w-[1px] self-stretch bg-gray-200/80 mx-1"></div>
                <p className="text-gray-700 text-sm leading-relaxed">{structuredData.explanation}</p>
              </div>

              {/* SECTION 3 */}
              <div className="flex items-center gap-4 p-[18px] rounded-[16px] border border-gray-200/80 bg-white/70 backdrop-blur-sm">
                <div className="w-8 h-8 flex items-center justify-center shrink-0">
                  <img src="/spark-logo.svg" alt="" className="w-5 h-5 object-contain" />
                </div>
                <div className="w-[1px] self-stretch bg-gray-200/80 mx-1"></div>
                <div className="flex flex-col justify-center">
                    <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Hindi Meaning</span>
                    <p className="text-gray-800 text-sm font-medium leading-relaxed">{structuredData.hindiMeaning}</p>
                </div>
              </div>

              {/* SECTION 4 */}
              <div className="flex items-center gap-4 p-[18px] rounded-[16px] border border-gray-200/80 bg-white/70 backdrop-blur-sm">
                <div className="w-8 h-8 flex items-center justify-center shrink-0">
                  <img src="/spark-logo.svg" alt="" className="w-5 h-5 object-contain" />
                </div>
                <div className="w-[1px] self-stretch bg-gray-200/80 mx-1"></div>
                <div className="flex flex-col justify-center">
                    <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Synonyms</span>
                    <p className="text-gray-800 text-sm font-medium leading-relaxed">{structuredData.synonyms}</p>
                </div>
              </div>
            </>
          ) : (
            <div className="p-4 rounded-2xl border border-gray-200 bg-white/70 text-sm text-gray-600 text-center">
              Could not load explanation for "{selectedText}". You can still ask below or use the menu options.
            </div>
          )}

          {/* Subsequent Messages */}
          {messages.map((msg, mIdx) => (
             <div key={`clone-msg-${msg.id || 'msg'}-${mIdx}`} className={`flex ${msg.role === "user" ? 'justify-end' : 'justify-start'} mt-2`}>
                <div className={`p-4 rounded-[18px] border border-gray-200/80 max-w-[85%] text-sm ${msg.role === "user" ? 'bg-blue-50 text-blue-900 border-blue-100' : 'bg-white/50 text-gray-800'}`}>
                    {msg.role === "user" ? msg.content : <ReactMarkdown>{msg.content}</ReactMarkdown>}
                </div>
             </div>
          ))}
          {isTyping && (
              <div className="flex justify-start mt-2">
                <div className="p-4 rounded-[18px] border border-gray-200/80 bg-white/50 flex gap-2 items-center">
                    <span className="w-2 h-2 rounded-full bg-purple-500 animate-bounce"></span>
                    <span className="w-2 h-2 rounded-full bg-purple-500 animate-bounce" style={{animationDelay: '0.1s'}}></span>
                    <span className="w-2 h-2 rounded-full bg-purple-500 animate-bounce" style={{animationDelay: '0.2s'}}></span>
                </div>
              </div>
          )}
        </div>

        {/* Bottom Input */}
        <div className="p-4 relative z-10 shrink-0">
          <div className="relative flex items-center bg-white/60 border border-gray-200/80 rounded-full shadow-sm hover:shadow-md transition-shadow focus-within:shadow-md overflow-hidden">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask any words..."
              className="w-full py-3.5 pl-6 pr-24 bg-transparent outline-none text-sm text-gray-800 placeholder:text-gray-400"
            />
            <div className="absolute right-2 flex items-center gap-1">
              <button className="p-2 text-gray-400 hover:text-gray-600 transition-colors rounded-full hover:bg-gray-100/50">
                <Mic className="w-5 h-5" />
              </button>
              <button onClick={handleSend} className="p-2 text-gray-400 hover:text-indigo-600 transition-colors rounded-full hover:bg-indigo-50">
                <Send className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

      </motion.div>
    </div>
  );
}
