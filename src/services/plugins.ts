import {
  Plugin,
  PluginConnection,
  PluginTool,
  PluginConfirmationRequest,
  PluginProvenanceSource,
} from '../types';
import { OFFICIAL_PLUGINS } from '../config/pluginsCatalog';
import { auth } from './firebase';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { apiFetch } from '../config/api';
import { resolveAuteAuthHeaders } from './auteClient';

// Storage keys for client preferences
const ENABLED_PLUGINS_KEY = 'adi_enabled_plugins_for_chat';

export interface PluginWithConnection extends Plugin {
  connection: PluginConnection;
}

export function getStoredEnabledPluginIds(): string[] {
  try {
    const raw = localStorage.getItem(ENABLED_PLUGINS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  // Default to all connected
  return ['github', 'gmail', 'google_drive', 'google_sheets', 'google_docs', 'google_calendar'];
}

export function setStoredEnabledPluginIds(ids: string[]) {
  try {
    localStorage.setItem(ENABLED_PLUGINS_KEY, JSON.stringify(ids));
  } catch {}
}

export async function fetchPluginsWithStatus(userId?: string): Promise<PluginWithConnection[]> {
  try {
    const headers = await resolveAuteAuthHeaders(userId ? { 'x-user-id': userId } : undefined);

    const res = await apiFetch('/api/plugins', { headers });
    if (!res.ok) throw new Error(`HTTP error ${res.status}`);
    const data = await res.json();
    return data.plugins || [];
  } catch (err) {
    console.warn('Failed to fetch plugins from server, falling back to local catalog:', err);
    return OFFICIAL_PLUGINS.map((p) => ({
      ...p,
      connection: {
        pluginId: p.id,
        status: 'not_connected',
        grantedPermissions: [],
        isConfigured: true,
      },
    }));
  }
}

export async function connectPluginPublic(pluginId: string): Promise<PluginConnection> {
  const storedUid = localStorage.getItem('adi_current_user_uid');
  const headers = await resolveAuteAuthHeaders(storedUid ? { 'x-user-id': storedUid } : undefined);

  const res = await apiFetch(`/api/plugins/${pluginId}/connect-public`, {
    method: 'POST',
    headers,
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || 'Failed to connect public access');
  return json.status;
}

export async function connectGoogleWorkspacePlugin(pluginId: string = 'google_drive'): Promise<PluginConnection> {
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.readonly');
  provider.addScope('https://www.googleapis.com/auth/drive.file');
  provider.addScope('https://www.googleapis.com/auth/gmail.modify');
  provider.addScope('https://www.googleapis.com/auth/spreadsheets');
  provider.addScope('https://www.googleapis.com/auth/documents');
  provider.addScope('https://www.googleapis.com/auth/calendar.events');
  provider.setCustomParameters({ prompt: 'consent' });

  let result;
  try {
    result = await signInWithPopup(auth, provider);
  } catch (err: any) {
    if (err.code === 'auth/popup-closed-by-user') {
      throw new Error('Sign-in popup was closed before completing authorization.');
    }
    throw new Error(err.message || 'Failed to authenticate with Google Workspace');
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;

  if (!accessToken) {
    throw new Error('Google did not return an access token. Please ensure popups and third-party cookies are allowed.');
  }

  // Connect requested plugin
  const primaryStatus = await connectPluginViaToken(pluginId, {
    token: accessToken,
    accountName: result.user.displayName || result.user.email || 'Google Workspace User',
    accountEmail: result.user.email || undefined,
    accountAvatar: result.user.photoURL || undefined,
    permissions: ['workspace:all'],
  });

  // Auto-connect all other Google Workspace plugins using this access token
  const workspacePluginIds = ['google_drive', 'gmail', 'google_sheets', 'google_docs', 'google_calendar'];
  for (const gid of workspacePluginIds) {
    if (gid !== pluginId) {
      try {
        await connectPluginViaToken(gid, {
          token: accessToken,
          accountName: result.user.displayName || result.user.email || 'Google Workspace User',
          accountEmail: result.user.email || undefined,
          accountAvatar: result.user.photoURL || undefined,
          permissions: ['workspace:all'],
        });
      } catch (e) {}
    }
  }

  return primaryStatus;
}

export async function connectPluginViaOAuth(pluginId: string): Promise<PluginConnection> {
  if (['google_drive', 'gmail', 'google_sheets', 'google_docs', 'google_calendar'].includes(pluginId)) {
    return connectGoogleWorkspacePlugin(pluginId);
  }
  const headers = await resolveAuteAuthHeaders();
  const token = headers['Authorization']?.replace(/^Bearer\s+/i, '') || '';

  // 1. Get Auth URL from backend
  const urlRes = await apiFetch(`/api/plugins/${pluginId}/auth-url`, { headers });
  if (!urlRes.ok) {
    const errText = await urlRes.text();
    throw new Error(`Failed to generate authorization URL: ${errText}`);
  }
  const { url, redirectUri } = await urlRes.json();

  // 2. Open Popup
  const width = 600;
  const height = 700;
  const left = window.screenX + (window.outerWidth - width) / 2;
  const top = window.screenY + (window.outerHeight - height) / 2;
  const popup = window.open(
    url,
    `AdiPluginOAuth_${pluginId}`,
    `width=${width},height=${height},left=${left},top=${top},status=yes,scrollbars=yes`
  );

  if (!popup) {
    throw new Error('Popup was blocked by your browser. Please allow popups for this site and try again.');
  }

  // 3. Listen for postMessage from oauth-callback.html
  return new Promise<PluginConnection>((resolve, reject) => {
    let checkInterval: any = null;

    const messageHandler = async (event: MessageEvent) => {
      if (event.data?.type === 'ADI_PLUGIN_OAUTH_RESPONSE') {
        cleanup();
        if (event.data.error) {
          return reject(new Error(event.data.error));
        }

        try {
          // Exchange code on backend
          const cbRes = await apiFetch(`/api/plugins/${pluginId}/callback`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
              code: event.data.code,
              state: event.data.state,
              redirectUri,
            }),
          });
          const result = await cbRes.json();
          if (!cbRes.ok || result.error) throw new Error(result.error || 'Failed to finish connection');
          resolve(result.status);
        } catch (err) {
          reject(err);
        }
      }
    };

    const cleanup = () => {
      window.removeEventListener('message', messageHandler);
      if (checkInterval) clearInterval(checkInterval);
    };

    window.addEventListener('message', messageHandler);

    // Fallback: detect if user closed popup manually
    checkInterval = setInterval(() => {
      if (popup.closed) {
        cleanup();
        // Check if callback stored in localStorage
        try {
          const pending = localStorage.getItem('adi_oauth_pending_result');
          if (pending) {
            const data = JSON.parse(pending);
            localStorage.removeItem('adi_oauth_pending_result');
            if (Date.now() - data.timestamp < 10000 && data.code) {
              // exchange code
              apiFetch(`/api/plugins/${pluginId}/callback`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ code: data.code, state: data.state, redirectUri }),
              })
                .then((r) => r.json())
                .then((res) => resolve(res.status))
                .catch(reject);
              return;
            }
          }
        } catch {}
        reject(new Error('Authentication window closed before completion.'));
      }
    }, 1000);
  });
}

export async function connectPluginViaToken(
  pluginId: string,
  data: {
    token?: string;
    apiKey?: string;
    accountName?: string;
    accountEmail?: string;
    accountAvatar?: string;
    endpointUrl?: string;
    permissions?: string[];
  }
): Promise<PluginConnection> {
  const storedUid = localStorage.getItem('adi_current_user_uid');
  const res = await apiFetch(`/api/plugins/${pluginId}/connect-token`, {
    method: 'POST',
    headers: await resolveAuteAuthHeaders({
      'Content-Type': 'application/json',
      ...(storedUid ? { 'x-user-id': storedUid } : {}),
    }),
    body: JSON.stringify(data),
  });

  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || 'Failed to connect token');
  return json.status;
}

export async function disconnectPlugin(pluginId: string): Promise<PluginConnection> {
  const res = await apiFetch(`/api/plugins/${pluginId}/disconnect`, {
    method: 'POST',
    headers: await resolveAuteAuthHeaders(),
  });
  const json = await res.json();
  return json.status;
}

export async function updatePluginPermissions(pluginId: string, permissions: string[]): Promise<PluginConnection> {
  const res = await apiFetch(`/api/plugins/${pluginId}/permissions`, {
    method: 'POST',
    headers: await resolveAuteAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ permissions }),
  });
  const json = await res.json();
  return json.status;
}

export async function testPluginHealth(pluginId: string): Promise<{ success: boolean; message: string }> {
  const res = await apiFetch(`/api/plugins/${pluginId}/test`, {
    method: 'POST',
    headers: await resolveAuteAuthHeaders(),
  });
  return await res.json();
}

// Match plugins to user message intent (supports multi-step research -> spreadsheet -> Drive pipelines)
function isPluginRelevantToPrompt(pluginId: string, prompt?: string): boolean {
  if (!prompt || !prompt.trim()) return false;
  const p = prompt.toLowerCase();

  switch (pluginId) {
    case 'github':
      return /\b(github|git|repository|repositories|repo|repos|commit|commits|pull request|pr|prs|issue|issues|octocat|clone repo)\b/i.test(p);
    case 'gmail':
      return /\b(email|emails|gmail|inbox|send email|mail|compose email|unread email|draft)\b/i.test(p);
    case 'google_drive':
      return /\b(drive|google drive|gdrive|my files|upload file|save to drive|upload to drive|create in drive|drive folder)\b/i.test(p);
    case 'google_sheets':
      return /\b(sheet|sheets|spreadsheet|spreadsheets|excel|csv|google sheet|rows and columns|create spreadsheet|comparison table)\b/i.test(p);
    case 'google_docs':
      return /\b(doc|docs|google doc|google document|save report|document)\b/i.test(p);
    case 'google_calendar':
      return /\b(calendar|schedule|meeting|appointment|events|google calendar)\b/i.test(p);
    case 'slack':
      return /\b(slack|slack channel|slack message)\b/i.test(p);
    case 'notion':
      return /\b(notion|notion page|notion database)\b/i.test(p);
    case 'trello':
      return /\b(trello|board|card)\b/i.test(p);
    case 'jira':
      return /\b(jira|ticket|sprint|backlog)\b/i.test(p);
    case 'dropbox':
      return /\b(dropbox)\b/i.test(p);
    case 'discord':
      return /\b(discord)\b/i.test(p);
    case 'vercel':
      return /\b(vercel|deployment|deployments|preview url)\b/i.test(p);
    case 'supabase':
      return /\b(supabase|postgres|sql query)\b/i.test(p);
    case 'firebase':
      return /\b(firebase|firestore|hosting site)\b/i.test(p);
    case 'cloudflare':
      return /\b(cloudflare|dns|zone|purge cache)\b/i.test(p);
    case 'linear':
      return /\b(linear|linear issue|linear team)\b/i.test(p);
    case 'spotify':
      return /\b(spotify|playlist)\b/i.test(p);
    case 'todoist':
      return /\b(todoist|to-do|todo list)\b/i.test(p);
    default:
      return false;
  }
}

// Convert connected plugin tools into Gemini function declarations
export function getPluginFunctionDeclarations(plugins: PluginWithConnection[], userPrompt?: string): any[] {
  const declarations: any[] = [];
  const enabledIds = new Set(getStoredEnabledPluginIds());

  for (const plugin of plugins) {
    if (plugin.connection?.status !== 'connected') continue;
    if (!enabledIds.has(plugin.id)) continue;

    // If userPrompt is provided, ensure tool is actually relevant to avoid false positives
    if (userPrompt && !isPluginRelevantToPrompt(plugin.id, userPrompt)) {
      continue;
    }

    for (const tool of plugin.tools) {
      const props = tool.parameters?.properties || {};
      const propKeys = Object.keys(props);
      const decl: any = {
        name: tool.name,
        description: `[Adi Plugin: ${plugin.name}] ONLY invoke this tool when the user explicitly asks about ${plugin.name} operations. NEVER call this tool for web searches, YouTube, music, songs, video, or general inquiries. ${tool.description}`,
      };
      if (propKeys.length > 0) {
        const reqList = Array.isArray(tool.parameters?.required)
          ? tool.parameters.required.filter((r: string) => propKeys.includes(r))
          : [];
        decl.parameters = {
          type: 'OBJECT',
          properties: props,
          ...(reqList.length > 0 ? { required: reqList } : {}),
        };
      }
      declarations.push(decl);
    }
  }

  return declarations;
}

// Execute a plugin tool with permission verification and optional user confirmation
export async function executePluginToolWithPrompt(
  toolName: string,
  args: Record<string, any>,
  plugins: PluginWithConnection[],
  requestConfirmation: (req: PluginConfirmationRequest) => Promise<boolean>
): Promise<{ success: boolean; data?: any; error?: string; provenance?: PluginProvenanceSource }> {
  // Find which plugin owns this tool
  let targetPlugin: PluginWithConnection | null = null;
  let targetTool: PluginTool | null = null;

  for (const p of plugins) {
    const t = p.tools.find(
      (tool) =>
        tool.name === toolName ||
        tool.name.replace(/_/g, '.') === toolName ||
        tool.name.replace(/\./g, '_') === toolName
    );
    if (t) {
      targetPlugin = p;
      targetTool = t;
      break;
    }
  }

  if (!targetPlugin || !targetTool) {
    return { success: false, error: `Tool ${toolName} not found in active plugins.` };
  }

  // Check if tool requires explicit confirmation before executing
  let userConfirmed = false;
  if (targetTool.requiresConfirmation || targetTool.isDestructive) {
    const confirmed = await new Promise<boolean>((resolve) => {
      requestConfirmation({
        id: crypto.randomUUID(),
        pluginId: targetPlugin!.id,
        pluginName: targetPlugin!.name,
        pluginIcon: targetPlugin!.icon,
        toolName: targetTool!.name,
        toolDisplayName: targetTool!.displayName,
        description: targetTool!.description,
        parameters: args,
        isDestructive: Boolean(targetTool!.isDestructive),
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });

    if (!confirmed) {
      return {
        success: false,
        error: `Action cancelled by user: ${targetTool.displayName} was not executed.`,
      };
    }
    userConfirmed = true;
  }

  // Call backend execute endpoint
  const storedUid = localStorage.getItem('adi_current_user_uid');
  const res = await apiFetch('/api/plugins/execute-tool', {
    method: 'POST',
    headers: await resolveAuteAuthHeaders({
      'Content-Type': 'application/json',
      ...(storedUid ? { 'x-user-id': storedUid } : {}),
    }),
    body: JSON.stringify({
      pluginId: targetPlugin.id,
      toolName: targetTool.name,
      args,
      confirmed: userConfirmed,
    }),
  });

  const result = await res.json();
  if (!res.ok || result.error) {
    return { success: false, error: result.error || 'Execution failed' };
  }

  // Create provenance record for message display
  const provenance: PluginProvenanceSource = {
    id: `plugin-src-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    pluginId: targetPlugin.id,
    pluginName: targetPlugin.name,
    toolName: targetTool.name,
    title: `${targetPlugin.name}: ${targetTool.displayName}`,
    snippet: typeof result.data === 'string' ? result.data.substring(0, 150) : JSON.stringify(result.data).substring(0, 150),
    icon: targetPlugin.icon,
    timestamp: Date.now(),
  };

  return {
    success: true,
    data: result.data,
    provenance,
  };
}
