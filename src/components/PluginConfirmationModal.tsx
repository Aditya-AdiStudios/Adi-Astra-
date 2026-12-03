import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, Check, X, ShieldAlert, Plug } from 'lucide-react';
import { PluginConfirmationRequest } from '../types';

interface PluginConfirmationModalProps {
  request: PluginConfirmationRequest | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export const PluginConfirmationModal: React.FC<PluginConfirmationModalProps> = ({
  request,
  onConfirm,
  onCancel,
}) => {
  if (!request) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onCancel}
          className="absolute inset-0 bg-black/80 backdrop-blur-sm"
        />

        {/* Modal Dialog */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-lg bg-premium-dark/95 border border-premium-border/80 rounded-2xl shadow-2xl p-6 overflow-hidden flex flex-col gap-4 text-premium-text"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-premium-surface border border-premium-border flex items-center justify-center p-2 shrink-0">
                {request.pluginIcon ? (
                  <img src={request.pluginIcon} alt={request.pluginName} className="w-full h-full object-contain" />
                ) : (
                  <Plug className="w-5 h-5 text-premium-blue" />
                )}
              </div>
              <div>
                <span className="text-xs font-semibold text-premium-blue uppercase tracking-wider">
                  Connectors · Permission Request
                </span>
                <h3 className="text-lg font-bold text-premium-text leading-tight">
                  {request.toolDisplayName || request.toolName}
                </h3>
              </div>
            </div>

            <button
              onClick={onCancel}
              className="p-1.5 rounded-full hover:bg-premium-surface text-premium-text-dim hover:text-premium-text transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Warning Banner */}
          <div className="flex items-center gap-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-amber-300 text-xs">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
            <div>
              <span>
                Adi AI is requesting your confirmation before performing this external action on your{' '}
                <strong>{request.pluginName}</strong> account.
              </span>
            </div>
          </div>

          {/* Description */}
          <p className="text-sm text-premium-text-dim">
            {request.description}
          </p>

          {/* Parameters Details Card */}
          <div className="bg-premium-surface/60 border border-premium-border/60 rounded-xl p-3.5 space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-premium-text-dim/80">
              Action Parameters
            </span>
            <div className="max-h-48 overflow-y-auto space-y-2 chat-scroll text-xs">
              {Object.entries(request.parameters).map(([key, val]) => (
                <div key={key} className="flex flex-col sm:flex-row sm:items-start justify-between gap-1 border-b border-premium-border/30 pb-1.5 last:border-b-0 last:pb-0">
                  <span className="font-mono text-premium-text-dim select-none">{key}:</span>
                  <span className="font-mono text-premium-text font-medium break-all max-w-[320px]">
                    {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-xl text-sm font-medium border border-premium-border hover:bg-premium-surface text-premium-text transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-500/20 transition-all cursor-pointer"
            >
              <Check className="w-4 h-4" />
              Approve & Execute
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default PluginConfirmationModal;
