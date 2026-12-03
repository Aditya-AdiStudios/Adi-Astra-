import React, { useState, useEffect } from 'react';
import { Phone, Clock, PlayCircle, Settings, Camera, Navigation, MessageSquare, AlertTriangle, CheckCircle, Smartphone } from 'lucide-react';
import { AssistantBridge, DeviceAction, DeviceActionParams } from '../services/AssistantBridge';
import { motion } from 'motion/react';

interface DeviceActionCardProps {
  actionString: string;
  paramsString: string;
}

export function DeviceActionCard({ actionString, paramsString }: DeviceActionCardProps) {
  const [status, setStatus] = useState<'pending' | 'executing' | 'success' | 'error'>('pending');
  const [resultMsg, setResultMsg] = useState('');

  const action = actionString as DeviceAction;
  let params: DeviceActionParams = {};
  try {
    params = JSON.parse(paramsString);
  } catch (e) {}

  const requiresConfirmation = AssistantBridge.getRequiresConfirmation(action);

  useEffect(() => {
    if (!requiresConfirmation && status === 'pending') {
      executeAction();
    }
  }, [action, requiresConfirmation, status]);

  const executeAction = () => {
    setStatus('executing');
    // Simulate slight delay for UX
    setTimeout(() => {
      const result = AssistantBridge.executeAction(action, params);
      setStatus(result.success ? 'success' : 'error');
      setResultMsg(result.message);
    }, 800);
  };

  const getIcon = () => {
    switch (action) {
      case 'CALL_CONTACT': return <Phone className="w-5 h-5 text-premium-blue" />;
      case 'SET_ALARM':
      case 'SET_TIMER':
      case 'CREATE_REMINDER': return <Clock className="w-5 h-5 text-premium-blue" />;
      case 'PLAY_MEDIA':
      case 'PAUSE_MEDIA':
      case 'NEXT_MEDIA':
      case 'PREVIOUS_MEDIA': return <PlayCircle className="w-5 h-5 text-premium-blue" />;
      case 'OPEN_APP': return <Smartphone className="w-5 h-5 text-premium-blue" />;
      case 'SEND_MESSAGE': return <MessageSquare className="w-5 h-5 text-premium-blue" />;
      case 'NAVIGATE': return <Navigation className="w-5 h-5 text-premium-blue" />;
      case 'OPEN_SETTINGS': return <Settings className="w-5 h-5 text-premium-blue" />;
      case 'OPEN_CAMERA':
      case 'OPEN_GALLERY': return <Camera className="w-5 h-5 text-premium-blue" />;
      default: return <Smartphone className="w-5 h-5 text-premium-blue" />;
    }
  };

  const getTitle = () => {
    switch (action) {
      case 'CALL_CONTACT': return `Call ${params.contact || 'Unknown'}`;
      case 'SET_ALARM': return `Set alarm for ${params.hour !== undefined ? params.hour : ''}:${params.minute !== undefined ? params.minute.toString().padStart(2, '0') : ''}`;
      case 'PLAY_MEDIA': return `Play ${params.query || 'music'}`;
      case 'OPEN_APP': return `Open ${params.app || 'App'}`;
      case 'SEND_MESSAGE': return `Message ${params.contact || 'Unknown'}`;
      case 'NAVIGATE': return `Navigate to ${params.destination || 'location'}`;
      default: return action.replace(/_/g, ' ');
    }
  };

  const getSubtitle = () => {
    if (action === 'CALL_CONTACT') return 'Mobile';
    if (action === 'SEND_MESSAGE' && params.message) return `"${params.message}"`;
    return 'Assistant Action';
  };

  return (
    <div className="flex flex-col gap-0 overflow-hidden bg-premium-dark rounded-xl border border-premium-border/50 text-premium-text shadow-sm my-4 w-fit min-w-[280px] max-w-[340px]">
      <div className="p-4 flex items-start gap-3 border-b border-premium-border/30">
        <div className="p-2 rounded-full bg-premium-blue/10 flex items-center justify-center">
          {getIcon()}
        </div>
        <div className="flex-1">
          <div className="font-semibold text-[15px]">{getTitle()}</div>
          <div className="text-xs text-premium-text-dim mt-0.5">{getSubtitle()}</div>
        </div>
      </div>
      
      {status === 'pending' && requiresConfirmation && (
        <div className="flex border-t border-premium-border/30">
          <button 
            onClick={() => setStatus('error')}
            className="flex-1 py-3 text-sm font-medium text-premium-text hover:bg-premium-surface/50 transition-colors"
          >
            Cancel
          </button>
          <div className="w-[1px] bg-premium-border/30"></div>
          <button 
            onClick={executeAction}
            className="flex-1 py-3 text-sm font-medium text-premium-blue hover:bg-premium-blue/10 transition-colors"
          >
            Confirm
          </button>
        </div>
      )}

      {status === 'executing' && (
        <div className="p-3 text-xs flex items-center justify-center gap-2 text-premium-text-dim bg-premium-surface/20">
          <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}>
            <Settings className="w-3.5 h-3.5 text-premium-blue" />
          </motion.div>
          Executing action...
        </div>
      )}

      {(status === 'success' || status === 'error') && (
        <div className={`p-3 text-xs flex items-center gap-2 ${status === 'success' ? 'text-green-400 bg-green-500/5' : 'text-red-400 bg-red-500/5'}`}>
          {status === 'success' ? <CheckCircle className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
          <span className="leading-tight">{resultMsg}</span>
        </div>
      )}
    </div>
  );
}
