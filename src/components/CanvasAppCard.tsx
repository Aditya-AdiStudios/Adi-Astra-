import React, { useState, useMemo } from "react";
import { Code2, Play, Loader2, Sparkles } from "lucide-react";
import { CanvasFullScreenModal, extractCanvasRunnableCode } from "./CanvasFullScreenModal";

export interface CanvasAppCardProps {
  appName: string;
  code: string;
  isWriting: boolean;
  isDarkMode: boolean;
  language?: string;
}

export const CanvasAppCard: React.FC<CanvasAppCardProps> = ({
  appName,
  code,
  isWriting,
  isDarkMode,
  language
}) => {
  const [isFullScreenOpen, setIsFullScreenOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"preview" | "code">("preview");

  const meta = useMemo(() => {
    return extractCanvasRunnableCode(code, appName, isDarkMode, language);
  }, [code, appName, isDarkMode, language]);

  const subtitleText = useMemo(() => {
    switch (meta.language) {
      case "svg": return "SVG Vector Graphic Live Preview";
      case "jsx": return "React (.jsx) Live Component Preview";
      case "tsx": return "React TypeScript (.tsx) Live Preview";
      case "css": return "CSS (.css) Live Interactive Stylesheet";
      case "js": return "JavaScript (.js) Interactive Sandbox";
      case "ts": return "TypeScript (.ts) Interactive Sandbox";
      case "py": return "Python (.py) WebAssembly Live Runtime";
      case "md": return "Markdown (.md) Formatted Live Reader";
      case "html":
      default: return "HTML / CSS / JavaScript Live Application";
    }
  }, [meta.language]);

  return (
    <>
      <div
        className={`my-4 p-4 sm:p-5 rounded-2xl border transition-all duration-300 shadow-lg w-full max-w-xl ${
          isDarkMode
            ? "bg-gradient-to-br from-[#121320] via-[#0e0f18] to-[#151624] border-indigo-500/30 text-white"
            : "bg-gradient-to-br from-indigo-50/90 via-white to-blue-50/70 border-indigo-200 text-gray-900 shadow-indigo-100/50"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {/* Left info: Icon + App Name + Subtitle */}
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shrink-0 shadow-md shadow-blue-500/20">
              <Code2 className="w-6 h-6" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-bold text-blue-500 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Canvas • {meta.displayLabel}
              </span>
              <h3 className="text-base sm:text-lg font-bold truncate leading-tight mt-0.5">
                {appName || (meta.isSvg ? "SVG Vector Graphic" : "Interactive Application")}
              </h3>
              <p className={`text-xs mt-0.5 truncate ${
                isDarkMode ? "text-gray-400" : "text-gray-500"
              }`}>
                {subtitleText}
              </p>
            </div>
          </div>

          {/* Right Action: "Writing Codes..." while generating -> "Open" & "Code" when complete */}
          <div className="shrink-0 flex items-center gap-2 self-end sm:self-center">
            {isWriting ? (
              <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20 font-semibold text-xs sm:text-sm animate-pulse select-none">
                <Loader2 className="w-4 h-4 animate-spin text-amber-500 shrink-0" />
                <span>Writing Codes...</span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("code");
                    setIsFullScreenOpen(true);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    isDarkMode 
                      ? "bg-white/5 hover:bg-white/10 border-white/15 text-gray-200" 
                      : "bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-800"
                  }`}
                  title="View Source Code"
                >
                  <Code2 className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>Code</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("preview");
                    setIsFullScreenOpen(true);
                  }}
                  className="flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs sm:text-sm shadow-md hover:shadow-indigo-500/25 active:scale-95 transition-all cursor-pointer"
                  title="Open Live Preview"
                >
                  <Play className="w-4 h-4 fill-current shrink-0" />
                  <span>Open</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Full Screen Interactive Preview Modal */}
      <CanvasFullScreenModal
        isOpen={isFullScreenOpen}
        onClose={() => setIsFullScreenOpen(false)}
        appName={appName}
        code={code}
        language={language}
        isDarkMode={isDarkMode}
        initialTab={activeTab}
      />
    </>
  );
};
