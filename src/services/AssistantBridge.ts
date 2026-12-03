export type DeviceAction = 
  | 'CALL_CONTACT'
  | 'SET_ALARM'
  | 'SET_TIMER'
  | 'PLAY_MEDIA'
  | 'PAUSE_MEDIA'
  | 'NEXT_MEDIA'
  | 'PREVIOUS_MEDIA'
  | 'OPEN_APP'
  | 'SEND_MESSAGE'
  | 'NAVIGATE'
  | 'CREATE_REMINDER'
  | 'OPEN_SETTINGS'
  | 'OPEN_CAMERA'
  | 'OPEN_GALLERY';

export interface DeviceActionParams {
  [key: string]: any;
}

export interface ActionResult {
  success: boolean;
  message: string;
  isFallbackHandoff?: boolean;
}

export class AssistantBridge {
  static executeAction(action: DeviceAction, params: DeviceActionParams): ActionResult {
    // If we are in a true Android WebView with a JavascriptInterface injected:
    if (typeof window !== 'undefined' && (window as any).AndroidNative) {
      try {
        const resultJson = (window as any).AndroidNative.executeAction(action, JSON.stringify(params));
        return JSON.parse(resultJson);
      } catch (e) {
        return { success: false, message: 'Failed to communicate with Android Native Layer.' };
      }
    }

    // Fallback Web implementation using Intents/URI schemes (safest supported UI handoff)
    return this.executeWebFallback(action, params);
  }

  static executeWebFallback(action: DeviceAction, params: DeviceActionParams): ActionResult {
    try {
      switch (action) {
        case 'CALL_CONTACT':
          if (!params.contact) return { success: false, message: 'Contact name or number is missing.' };
          // On Web, we can't reliably look up contacts. We assume params.contact might be a number.
          // If it's a name, it will just populate the dialer if the OS supports it, or fail.
          window.location.href = `tel:${encodeURIComponent(params.contact)}`;
          return { success: true, message: 'Opened phone dialer.', isFallbackHandoff: true };

        case 'SEND_MESSAGE':
          if (!params.contact) return { success: false, message: 'Contact is missing.' };
          const smsBody = params.message ? `?body=${encodeURIComponent(params.message)}` : '';
          window.location.href = `sms:${encodeURIComponent(params.contact)}${smsBody}`;
          return { success: true, message: 'Opened SMS app.', isFallbackHandoff: true };

        case 'NAVIGATE':
          if (!params.destination) return { success: false, message: 'Destination is missing.' };
          window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(params.destination)}`, '_blank');
          return { success: true, message: 'Opened Maps for navigation.', isFallbackHandoff: true };

        case 'SET_ALARM':
          if (params.hour === undefined || params.minute === undefined) {
             return { success: false, message: 'Time is missing for the alarm.' };
          }
          // The exact native Android component required: 
          // An Android app wrapper using AlarmManager (android.provider.AlarmClock.ACTION_SET_ALARM)
          return { success: false, message: "I can't set alarms directly from the web browser. Please install the native Android app for this feature." };

        case 'SET_TIMER':
          return { success: false, message: "Timers require the native Android app wrapper." };

        case 'PLAY_MEDIA':
          if (params.query) {
             window.open(`https://music.youtube.com/search?q=${encodeURIComponent(params.query)}`, '_blank');
             return { success: true, message: 'Opened YouTube Music.', isFallbackHandoff: true };
          }
          return { success: false, message: 'No media specified.' };

        case 'OPEN_APP':
          if (!params.app) return { success: false, message: 'App name missing.' };
          const appQuery = params.app.toLowerCase();
          if (appQuery.includes('youtube')) {
             window.open('https://youtube.com', '_blank');
             return { success: true, message: 'Opened YouTube.', isFallbackHandoff: true };
          } else if (appQuery.includes('whatsapp')) {
             window.location.href = 'whatsapp://';
             return { success: true, message: 'Opened WhatsApp.', isFallbackHandoff: true };
          }
          return { success: false, message: `Cannot open ${params.app} directly from the web browser.` };

        case 'OPEN_SETTINGS':
          return { success: false, message: 'Cannot open Android settings from the web browser.' };

        case 'OPEN_CAMERA':
          return { success: false, message: 'Cannot open the camera app directly from the web browser.' };

        default:
          return { success: false, message: `Action ${action} is not supported in the web environment.` };
      }
    } catch (e) {
      return { success: false, message: 'An error occurred while trying to perform the action.' };
    }
  }

  static getRequiresConfirmation(action: DeviceAction): boolean {
    const confirmActions = ['CALL_CONTACT', 'SEND_MESSAGE'];
    return confirmActions.includes(action);
  }
}
