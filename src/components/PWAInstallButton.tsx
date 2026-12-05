import React, { useState } from "react";
import { Download, Share, Smartphone, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  variant?: "sidebar" | "settings" | "compact";
  onInstalled?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = "sidebar",
  onInstalled,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    const accepted = await install();
    if (accepted && onInstalled) {
      onInstalled();
    }
  };

  const iosGuideModal = showIOSGuide ? (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      onClick={() => setShowIOSGuide(false)}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <img src="/Astra%20icon.jpeg" alt="Adi AI" className="w-8 h-8 rounded-lg object-cover" />
            <h3 className="text-base font-bold text-gray-900 dark:text-white">
              Install Adi AI
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
          Install Adi AI on your iPhone or iPad for faster launch and offline access:
        </p>
        <ol className="mt-3 space-y-2 text-sm text-gray-700 dark:text-gray-200 list-decimal list-inside">
          <li>
            Tap the <strong className="inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 inline" /> Share</strong> button in Safari.
          </li>
          <li>
            Scroll down and tap <strong>Add to Home Screen</strong>.
          </li>
        </ol>
        <button
          type="button"
          onClick={() => setShowIOSGuide(false)}
          className="mt-5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>
  ) : null;

  if (isInstallable) {
    if (variant === "settings") {
      return (
        <button
          type="button"
          onClick={handleInstallClick}
          className="w-full flex items-center justify-between p-4 rounded-xl bg-premium-surface border border-premium-border/60 hover:border-premium-blue/60 text-premium-text transition-colors cursor-pointer shadow-sm"
        >
          <div className="flex items-center gap-3 text-left">
            <Download className="w-5 h-5 text-premium-blue shrink-0" />
            <div>
              <div className="font-medium text-[15px]">Install Adi AI App</div>
              <div className="text-xs text-premium-text-dim">
                Save for offline access & standalone window
              </div>
            </div>
          </div>
          <span className="px-3 py-1.5 rounded-lg bg-premium-blue text-white text-xs font-semibold shrink-0">
            Install
          </span>
        </button>
      );
    }

    if (variant === "compact") {
      return (
        <button
          type="button"
          onClick={handleInstallClick}
          className="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Install App</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={handleInstallClick}
        className="w-full flex items-center gap-3.5 px-3 py-2 rounded-2xl hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors cursor-pointer text-left group"
      >
        <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <Download className="w-4 h-4 group-hover:translate-y-0.5 transition-transform" />
        </div>
        <div className="flex flex-col min-w-0">
          <span className="text-[14px] font-bold text-gray-900 dark:text-gray-100">
            Install App
          </span>
          <span className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
            Works offline on your device
          </span>
        </div>
      </button>
    );
  }

  if (isIOS) {
    if (variant === "settings") {
      return (
        <>
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="w-full flex items-center justify-between p-4 rounded-xl bg-premium-surface border border-premium-border/60 hover:border-premium-blue/60 text-premium-text transition-colors cursor-pointer shadow-sm"
          >
            <div className="flex items-center gap-3 text-left">
              <Smartphone className="w-5 h-5 text-premium-blue shrink-0" />
              <div>
                <div className="font-medium text-[15px]">Install on iPhone / iPad</div>
                <div className="text-xs text-premium-text-dim">
                  Add Adi AI to Home Screen for offline access
                </div>
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-lg border border-premium-border text-xs font-semibold shrink-0">
              How to install
            </span>
          </button>
          {iosGuideModal}
        </>
      );
    }

    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full flex items-center gap-3.5 px-3 py-2 rounded-2xl hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors cursor-pointer text-left group"
        >
          <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-[14px] font-bold text-gray-900 dark:text-gray-100">
              Install on iOS
            </span>
            <span className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
              Add to Home Screen
            </span>
          </div>
        </button>
        {iosGuideModal}
      </>
    );
  }

  return null;
};

export default PWAInstallButton;
