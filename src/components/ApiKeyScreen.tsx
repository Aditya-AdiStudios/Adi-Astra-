import React, { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { AdiApiKeysDashboard } from "./AdiApiKeysDashboard";

interface ApiKeyScreenProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ApiKeyScreen({ isOpen, onClose }: ApiKeyScreenProps) {
  const [isDarkMode, setIsDarkMode] = useState(true);

  useEffect(() => {
    if (typeof document !== "undefined") {
      setIsDarkMode(document.documentElement.classList.contains("dark"));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex flex-col overflow-hidden ${
        isDarkMode ? "bg-[#070b16] text-white" : "bg-[#f8fafc] text-slate-900"
      }`}
    >
      <div
        className={`flex items-center justify-between px-4 sm:px-6 py-3 border-b shrink-0 ${
          isDarkMode ? "border-slate-800 bg-[#0d1324]" : "border-slate-200 bg-white"
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            isDarkMode
              ? "text-slate-300 hover:text-white hover:bg-slate-800"
              : "text-slate-700 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Adi AI</span>
        </button>
        <span className="text-xs font-semibold text-slate-400">Adi Studios Developer Console</span>
      </div>

      <div className="flex-1 overflow-y-auto">
        <AdiApiKeysDashboard isDarkMode={isDarkMode} />
      </div>
    </div>
  );
}
