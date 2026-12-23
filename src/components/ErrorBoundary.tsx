import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RefreshCw, RotateCcw, Copy, Check, ChevronDown, ChevronUp, Home } from "lucide-react";

import { isDynamicImportError } from "../utils/panelPreload";

const CHUNK_RELOAD_KEY = "adi_chunk_reload_at";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
  onReset?: () => void;
  inline?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  copied: boolean;
  showDetails: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    copied: false,
    showDetails: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[ErrorBoundary] Uncaught React rendering/runtime error:", error, errorInfo);
    if (typeof window !== "undefined" && isDynamicImportError(error)) {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
        if (!Number.isFinite(lastReload) || Date.now() - lastReload > CHUNK_RELOAD_COOLDOWN_MS) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        // Ignore sessionStorage restrictions in private browsing
      }
    }
    this.setState({ error, errorInfo });
  }

  private handleRetry = () => {
    if (typeof window !== "undefined" && isDynamicImportError(this.state.error)) {
      // React.lazy caches rejected module promises permanently, so a clean reload is required
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (this.props.onReset) {
      this.props.onReset();
    }
  };

  private handleReload = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  private handleClearCache = () => {
    if (typeof window !== "undefined") {
      try {
        sessionStorage.clear();
        // Clear non-essential cached UI state while preserving credentials
        const token = localStorage.getItem("firebaseToken");
        const user = localStorage.getItem("adi_local_user");
        const isDev = localStorage.getItem("isDeveloper");
        localStorage.clear();
        if (token) localStorage.setItem("firebaseToken", token);
        if (user) localStorage.setItem("adi_local_user", user);
        if (isDev) localStorage.setItem("isDeveloper", isDev);
      } catch (e) {
        console.warn("Failed to clear local cache:", e);
      }
      window.location.reload();
    }
  };

  private handleCopyError = () => {
    const errorText = `Adi AI Application Error:
Message: ${this.state.error?.message || "Unknown error"}
Stack: ${this.state.error?.stack || "No stack trace available"}
Component Stack: ${this.state.errorInfo?.componentStack || "No component stack"}
URL: ${typeof window !== "undefined" ? window.location.href : ""}
Time: ${new Date().toISOString()}`;

    if (navigator.clipboard) {
      navigator.clipboard.writeText(errorText).then(() => {
        this.setState({ copied: true });
        setTimeout(() => this.setState({ copied: false }), 2000);
      });
    }
  };

  public render() {
    if (this.state.hasError) {
      const { fallbackTitle, fallbackMessage, inline } = this.props;
      const { error, errorInfo, copied, showDetails } = this.state;

      if (inline) {
        return (
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex flex-col gap-3 my-2">
            <div className="flex items-center gap-2.5 font-medium text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
              <span>{fallbackTitle || "Component encountered an error"}</span>
            </div>
            <p className="text-xs text-red-300/80">
              {fallbackMessage || error?.message || "An unexpected error occurred while rendering this view."}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={this.handleRetry}
                className="px-3 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-xs font-semibold transition-colors flex items-center gap-1.5"
              >
                <RotateCcw className="w-3 h-3" />
                Retry
              </button>
            </div>
          </div>
        );
      }

      return (
        <div className="min-h-screen w-full flex items-center justify-center p-4 sm:p-6 bg-[#0a0d14] text-white select-none">
          <div className="max-w-xl w-full bg-[#111622] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col gap-6 relative overflow-hidden backdrop-blur-xl">
            {/* Background Glow */}
            <div className="absolute top-0 right-0 -translate-y-1/2 translate-x-1/2 w-64 h-64 bg-red-500/10 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute bottom-0 left-0 translate-y-1/2 -translate-x-1/2 w-64 h-64 bg-blue-500/10 rounded-full blur-3xl pointer-events-none" />

            {/* Header Icon & Title */}
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0 text-red-400 shadow-inner">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                  {fallbackTitle || (isDynamicImportError(error) ? "App needs a quick refresh" : "Something went wrong in Adi AI")}
                </h2>
                <p className="text-xs sm:text-sm text-gray-400 mt-1 leading-relaxed">
                  {fallbackMessage ||
                    (isDynamicImportError(error)
                      ? "A panel could not finish loading because the app updated or the connection refreshed. Reload to resume smoothly."
                      : "An unexpected application error occurred. You can retry the current action, reload the interface, or safely reset cached state.")}
                </p>
              </div>
            </div>

            {/* Error Message Box */}
            {error && (
              <div className="p-3.5 rounded-2xl bg-red-950/30 border border-red-500/20 text-xs text-red-300 font-mono break-words">
                {error.message || "Unknown error"}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                onClick={this.handleRetry}
                className="flex-1 min-w-[120px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold transition-all shadow-md flex items-center justify-center gap-2 active:scale-95"
              >
                <RotateCcw className="w-4 h-4" />
                Try Again
              </button>

              <button
                onClick={this.handleReload}
                className="flex-1 min-w-[120px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs sm:text-sm font-semibold transition-all border border-white/10 flex items-center justify-center gap-2 active:scale-95"
              >
                <RefreshCw className="w-4 h-4" />
                Reload App
              </button>

              <button
                onClick={this.handleClearCache}
                className="px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 text-xs sm:text-sm font-semibold transition-all border border-amber-500/30 flex items-center justify-center gap-2 active:scale-95"
                title="Clears corrupted temporary cache and reloads safely"
              >
                <Home className="w-4 h-4" />
                Reset Cache
              </button>
            </div>

            {/* Diagnostics Collapsible */}
            <div className="border-t border-white/10 pt-4 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <button
                  onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                  className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors font-medium"
                >
                  <span>Technical Diagnostics</span>
                  {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                <button
                  onClick={this.handleCopyError}
                  className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors px-2 py-1 rounded-lg hover:bg-white/5"
                  title="Copy error details for reporting"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Details</span>
                    </>
                  )}
                </button>
              </div>

              {showDetails && (
                <div className="mt-2 p-3 rounded-xl bg-black/50 border border-white/5 overflow-x-auto max-h-48 chat-scroll text-[11px] font-mono text-gray-400 space-y-2 select-text">
                  <div>
                    <strong className="text-red-400">Error:</strong> {error?.name}: {error?.message}
                  </div>
                  {error?.stack && (
                    <div>
                      <strong className="text-blue-400">Stack:</strong>
                      <pre className="whitespace-pre-wrap mt-0.5 text-gray-500">{error.stack}</pre>
                    </div>
                  )}
                  {errorInfo?.componentStack && (
                    <div>
                      <strong className="text-purple-400">Component Stack:</strong>
                      <pre className="whitespace-pre-wrap mt-0.5 text-gray-500">{errorInfo.componentStack}</pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
