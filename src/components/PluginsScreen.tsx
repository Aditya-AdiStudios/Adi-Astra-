import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Plug,
  Search,
  Check,
  X,
  ExternalLink,
  Shield,
  Key,
  RefreshCw,
  Trash2,
  Lock,
  ChevronRight,
  Info,
  Sliders,
  Sparkles,
  Plus,
  AlertCircle,
  ArrowLeft,
  Server,
  Globe,
  Monitor,
  Activity,
} from 'lucide-react';
import { Plugin, PluginCategory, PluginPermission } from '../types';
import type {
  AuteAuditEntry,
  BrowserRuntimeStatus,
  ComputerUseRuntimeStatus,
  McpServerConfig,
  UserPermissionPolicy,
} from '../types/aute';
import {
  PluginWithConnection,
  fetchPluginsWithStatus,
  connectPluginPublic,
  connectPluginViaOAuth,
  connectGoogleWorkspacePlugin,
  connectPluginViaToken,
  disconnectPlugin,
  updatePluginPermissions,
  testPluginHealth,
  getStoredEnabledPluginIds,
  setStoredEnabledPluginIds,
} from '../services/plugins';
import {
  fetchAuteTools,
  listMcpServers,
  addMcpServer,
  approveMcpServer,
  discoverMcpTools,
  deleteMcpServer,
  fetchPermissionPolicy,
  savePermissionPolicy,
  fetchAuteAuditLog,
} from '../services/auteClient';

interface PluginsScreenProps {
  isOpen: boolean;
  onClose: () => void;
  accentColor?: string;
  userId?: string;
}

const CATEGORIES: ('All' | PluginCategory)[] = [
  'All',
  'Productivity',
  'Developer Tools',
  'Communication',
  'Cloud Storage',
  'Calendar',
  'Design',
  'Custom',
];

export default function PluginsScreen({ isOpen, onClose, userId }: PluginsScreenProps) {
  const [plugins, setPlugins] = useState<PluginWithConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | PluginCategory>('All');
  const [enabledPluginIds, setEnabledPluginIds] = useState<string[]>([]);

  // Modals state
  const [connectModalPlugin, setConnectModalPlugin] = useState<PluginWithConnection | null>(null);
  const [manageModalPlugin, setManageModalPlugin] = useState<PluginWithConnection | null>(null);
  const [configureModalPlugin, setConfigureModalPlugin] = useState<PluginWithConnection | null>(null);
  const [showCustomModal, setShowCustomModal] = useState(false);

  // Connect modal form state
  const [authMethod, setAuthMethod] = useState<'oauth' | 'token'>('oauth');
  const [manualToken, setManualToken] = useState('');
  const [manualEndpoint, setManualEndpoint] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);

  // Health test state
  const [testingHealth, setTestingHealth] = useState(false);
  const [healthResult, setHealthResult] = useState<{ success: boolean; message: string } | null>(null);

  // Custom Plugin form state
  const [customName, setCustomName] = useState('');
  const [customTagline, setCustomTagline] = useState('');
  const [customEndpoint, setCustomEndpoint] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');

  // AUTE / MCP / Permissions / Audit state
  const [activeTab, setActiveTab] = useState<'connectors' | 'mcp_agent'>('connectors');
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [browserRuntime, setBrowserRuntime] = useState<BrowserRuntimeStatus | null>(null);
  const [computerUseRuntime, setComputerUseRuntime] = useState<ComputerUseRuntimeStatus | null>(null);
  const [policy, setPolicy] = useState<UserPermissionPolicy | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuteAuditEntry[]>([]);
  const [auteLoading, setAuteLoading] = useState(false);
  const [auteError, setAuteError] = useState<string | null>(null);
  const [mcpName, setMcpName] = useState('');
  const [mcpEndpoint, setMcpEndpoint] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'streamable_http' | 'sse'>('streamable_http');
  const [mcpAuthToken, setMcpAuthToken] = useState('');
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);

  const loadAutePanel = async () => {
    setAuteLoading(true);
    setAuteError(null);
    try {
      const [toolsRes, serversRes, policyRes, auditRes] = await Promise.allSettled([
        fetchAuteTools(),
        listMcpServers(),
        fetchPermissionPolicy(),
        fetchAuteAuditLog(25),
      ]);
      if (toolsRes.status === 'fulfilled') {
        setBrowserRuntime(toolsRes.value.browserRuntime);
        setComputerUseRuntime(toolsRes.value.computerUseRuntime);
      }
      if (serversRes.status === 'fulfilled') setMcpServers(serversRes.value);
      if (policyRes.status === 'fulfilled') setPolicy(policyRes.value);
      if (auditRes.status === 'fulfilled') setAuditEntries(auditRes.value);
    } catch (err: any) {
      setAuteError(err?.message || 'Unable to load AUTE & MCP state');
    } finally {
      setAuteLoading(false);
    }
  };

  const loadPlugins = async () => {
    setLoading(true);
    try {
      const data = await fetchPluginsWithStatus(userId);
      setPlugins(data);
      setEnabledPluginIds(getStoredEnabledPluginIds());
    } catch (err) {
      console.error('Failed to load plugins:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadPlugins();
      loadAutePanel();
    }
  }, [isOpen]);

  const handleToggleChatEnable = (pluginId: string) => {
    const updated = enabledPluginIds.includes(pluginId)
      ? enabledPluginIds.filter((id) => id !== pluginId)
      : [...enabledPluginIds, pluginId];
    setEnabledPluginIds(updated);
    setStoredEnabledPluginIds(updated);
  };

  const handleOpenConnect = (plugin: PluginWithConnection) => {
    setConnectModalPlugin(plugin);
    setAuthMethod(plugin.authType === 'token' ? 'token' : 'oauth');
    setManualToken('');
    setManualEndpoint('');
    setConnectError(null);
    setSelectedPermissions(plugin.permissions.map((p) => p.id));
  };

  const handleOpenManage = (plugin: PluginWithConnection) => {
    setManageModalPlugin(plugin);
    setHealthResult(null);
  };

  const handleExecuteConnect = async () => {
    if (!connectModalPlugin) return;
    setConnecting(true);
    setConnectError(null);

    try {
      if (['google_drive', 'gmail', 'google_sheets', 'google_docs', 'google_calendar'].includes(connectModalPlugin.id) && authMethod === 'oauth') {
        const updatedStatus = await connectGoogleWorkspacePlugin(connectModalPlugin.id);
        await loadPlugins();
        if (!enabledPluginIds.includes(connectModalPlugin.id)) {
          const updated = [...enabledPluginIds, connectModalPlugin.id];
          setEnabledPluginIds(updated);
          setStoredEnabledPluginIds(updated);
        }
        setConnectModalPlugin(null);
        return;
      }

      if (authMethod === 'oauth') {
        const updatedStatus = await connectPluginViaOAuth(connectModalPlugin.id);
        setPlugins((prev) =>
          prev.map((p) => (p.id === connectModalPlugin.id ? { ...p, connection: updatedStatus } : p))
        );
        // Automatically enable for chat
        if (!enabledPluginIds.includes(connectModalPlugin.id)) {
          const updated = [...enabledPluginIds, connectModalPlugin.id];
          setEnabledPluginIds(updated);
          setStoredEnabledPluginIds(updated);
        }
        setConnectModalPlugin(null);
      } else {
        if (!manualToken.trim()) {
          setConnectError('Please enter a valid token or API key.');
          setConnecting(false);
          return;
        }
        const updatedStatus = await connectPluginViaToken(connectModalPlugin.id, {
          token: manualToken.trim(),
          endpointUrl: manualEndpoint.trim() || undefined,
          permissions: selectedPermissions,
        });
        setPlugins((prev) =>
          prev.map((p) => (p.id === connectModalPlugin.id ? { ...p, connection: updatedStatus } : p))
        );
        if (!enabledPluginIds.includes(connectModalPlugin.id)) {
          const updated = [...enabledPluginIds, connectModalPlugin.id];
          setEnabledPluginIds(updated);
          setStoredEnabledPluginIds(updated);
        }
        setConnectModalPlugin(null);
      }
    } catch (err: any) {
      setConnectError(err.message || 'Connection failed.');
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectGoogleWorkspace = async (pluginId: string) => {
    setConnecting(true);
    setConnectError(null);
    try {
      await connectGoogleWorkspacePlugin(pluginId);
      await loadPlugins();
      if (!enabledPluginIds.includes(pluginId)) {
        const updated = [...enabledPluginIds, pluginId];
        setEnabledPluginIds(updated);
        setStoredEnabledPluginIds(updated);
      }
      setConnectModalPlugin(null);
    } catch (err: any) {
      setConnectError(err.message || 'Failed to connect Google Workspace');
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectPublic = async (pluginId: string) => {
    setConnecting(true);
    setConnectError(null);
    try {
      const updatedStatus = await connectPluginPublic(pluginId);
      setPlugins((prev) =>
        prev.map((p) => (p.id === pluginId ? { ...p, connection: updatedStatus } : p))
      );
      if (!enabledPluginIds.includes(pluginId)) {
        const updated = [...enabledPluginIds, pluginId];
        setEnabledPluginIds(updated);
        setStoredEnabledPluginIds(updated);
      }
      setConnectModalPlugin(null);
    } catch (err: any) {
      setConnectError(err.message || 'Failed to connect public access');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async (pluginId: string) => {
    try {
      const updatedStatus = await disconnectPlugin(pluginId);
      setPlugins((prev) => prev.map((p) => (p.id === pluginId ? { ...p, connection: updatedStatus } : p)));
      setManageModalPlugin(null);
    } catch (err) {
      console.error('Failed to disconnect:', err);
    }
  };

  const handleTestConnection = async (pluginId: string) => {
    setTestingHealth(true);
    setHealthResult(null);
    try {
      const result = await testPluginHealth(pluginId);
      setHealthResult(result);
    } catch (err: any) {
      setHealthResult({ success: false, message: err.message || 'Health check failed' });
    } finally {
      setTestingHealth(false);
    }
  };

  const handleSaveCustomPlugin = async () => {
    if (!customName || !customEndpoint) return;
    try {
      await connectPluginViaToken('custom_api', {
        token: customApiKey,
        accountName: customName,
        endpointUrl: customEndpoint,
      });
      setShowCustomModal(false);
      setCustomName('');
      setCustomTagline('');
      setCustomEndpoint('');
      setCustomApiKey('');
      loadPlugins();
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddMcpServer = async () => {
    if (!mcpName.trim() || !mcpEndpoint.trim()) return;
    setAuteError(null);
    setMcpBusyId('adding');
    try {
      await addMcpServer({
        name: mcpName.trim(),
        transport: mcpTransport,
        endpointUrl: mcpEndpoint.trim(),
        authHeaders: mcpAuthToken.trim() ? { Authorization: `Bearer ${mcpAuthToken.trim()}` } : undefined,
      });
      setMcpName('');
      setMcpEndpoint('');
      setMcpAuthToken('');
      await loadAutePanel();
    } catch (err: any) {
      setAuteError(err?.message || 'Failed to add MCP server');
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleMcpAction = async (
    serverId: string,
    action: 'approve' | 'toggle' | 'discover' | 'delete',
    currentEnabled?: boolean
  ) => {
    setAuteError(null);
    setMcpBusyId(serverId);
    try {
      if (action === 'approve') {
        await approveMcpServer(serverId, { approved: true, enabled: true });
      } else if (action === 'toggle') {
        await approveMcpServer(serverId, { enabled: !currentEnabled });
      } else if (action === 'discover') {
        await discoverMcpTools(serverId);
      } else if (action === 'delete') {
        await deleteMcpServer(serverId);
      }
      await loadAutePanel();
    } catch (err: any) {
      setAuteError(err?.message || 'MCP action failed');
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleToggleRuntimePolicy = async (field: 'allowBrowserAgent' | 'allowComputerUse', value: boolean) => {
    setAuteError(null);
    try {
      const updated = await savePermissionPolicy({ [field]: value });
      setPolicy(updated);
    } catch (err: any) {
      setAuteError(err?.message || 'Failed to update permission policy');
    }
  };

  if (!isOpen) return null;

  // Filtered plugins
  const filteredPlugins = plugins.filter((p) => {
    const matchesSearch =
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.tagline.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = selectedCategory === 'All' || p.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const connectedPlugins = filteredPlugins.filter((p) => p.connection?.status === 'connected');
  const availablePlugins = filteredPlugins.filter((p) => p.connection?.status !== 'connected');

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-0 md:p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-black/80 backdrop-blur-md"
        />

        {/* Modal Window */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 15 }}
          className="relative w-full h-full md:h-[90vh] md:max-w-4xl bg-premium-dark/95 border border-premium-border md:rounded-2xl shadow-2xl flex flex-col overflow-hidden text-premium-text"
        >
          {/* Header */}
          <div className="p-4 md:p-6 border-b border-premium-border/70 flex items-center justify-between bg-premium-surface/40 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0">
                <Plug className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-bold text-premium-text">Connectors</h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                    Official & Custom
                  </span>
                </div>
                <p className="text-xs text-premium-text-dim">
                  Connect GitHub, Google Workspace, Slack, Notion, and custom APIs directly to Adi AI
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCustomModal(true)}
                className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-premium-surface hover:bg-premium-border border border-premium-border text-premium-text transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-blue-400" />
                Custom API / MCP
              </button>
              <button
                onClick={onClose}
                className="p-2 hover:bg-premium-border/60 rounded-full transition-colors text-premium-text"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Privacy & Security Banner + Section Tabs */}
          <div className="bg-blue-500/10 border-b border-blue-500/20 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-blue-300 shrink-0">
            <div className="flex items-center gap-2.5">
              <Shield className="w-4 h-4 text-blue-400 shrink-0" />
              <span>
                <strong>Zero-Trust Architecture:</strong> OAuth & MCP credentials are encrypted server-side with AES-256. High-risk actions require explicit confirmation.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('connectors')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === 'connectors'
                    ? 'bg-blue-600 text-white'
                    : 'bg-premium-surface/80 text-premium-text-dim hover:text-premium-text border border-premium-border/60'
                }`}
              >
                Official Connectors
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('mcp_agent')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'mcp_agent'
                    ? 'bg-blue-600 text-white'
                    : 'bg-premium-surface/80 text-premium-text-dim hover:text-premium-text border border-premium-border/60'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                MCP & Agent Tools
              </button>
            </div>
          </div>

          {activeTab === 'connectors' ? (
            <>
              {/* Search & Category Tabs */}
              <div className="p-4 border-b border-premium-border/50 bg-premium-surface/20 flex flex-col sm:flex-row gap-3 items-center justify-between shrink-0">
                {/* Search Input */}
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-premium-text-dim" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search plugins or tools..."
                    className="w-full bg-premium-surface border border-premium-border rounded-xl pl-9 pr-3 py-2 text-xs text-premium-text placeholder-premium-text-dim focus:outline-none focus:border-blue-500"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-premium-text-dim hover:text-premium-text"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Category Filter Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto no-scrollbar pb-1 sm:pb-0">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        selectedCategory === cat
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'bg-premium-surface/60 hover:bg-premium-surface text-premium-text-dim hover:text-premium-text border border-premium-border/40'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Content Area */}
              <div className="flex-1 overflow-y-auto chat-scroll p-4 md:p-6 space-y-6">
                {/* Connected Plugins Section */}
                {connectedPlugins.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-green-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                        Connected Plugins ({connectedPlugins.length})
                      </h3>
                      <span className="text-[11px] text-premium-text-dim">
                        Toggle plugins active in your conversation
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {connectedPlugins.map((plugin, pIdx) => {
                        const isChatEnabled = enabledPluginIds.includes(plugin.id);
                        return (
                          <div
                            key={`connected-plugin-${plugin.id || 'plug'}-${pIdx}`}
                            className="bg-premium-surface/80 border border-green-500/30 rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-green-500/50 transition-all shadow-sm"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-xl bg-premium-dark border border-premium-border/80 flex items-center justify-center p-2 shrink-0">
                                  <img src={plugin.icon} alt={plugin.name} className="w-full h-full object-contain" />
                                </div>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <h4 className="font-semibold text-sm text-premium-text">{plugin.name}</h4>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-green-500/10 text-green-400 border border-green-500/20">
                                      Connected
                                    </span>
                                  </div>
                                  <p className="text-xs text-premium-text-dim line-clamp-1">{plugin.tagline}</p>
                                </div>
                              </div>

                              {/* Enable in chat toggle */}
                              <button
                                type="button"
                                onClick={() => handleToggleChatEnable(plugin.id)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                                  isChatEnabled
                                    ? 'bg-blue-600 text-white shadow-sm'
                                    : 'bg-premium-dark text-premium-text-dim hover:text-premium-text border border-premium-border'
                                }`}
                                title={isChatEnabled ? 'Active in chat' : 'Paused in chat'}
                              >
                                {isChatEnabled ? 'Active in Chat' : 'Paused'}
                              </button>
                            </div>

                            {/* Account detail & manage row */}
                            <div className="flex items-center justify-between pt-2 border-t border-premium-border/40 text-xs">
                              <span className="text-premium-text-dim flex items-center gap-1.5">
                                {plugin.connection.accountAvatar && (
                                  <img
                                    src={plugin.connection.accountAvatar}
                                    alt=""
                                    className="w-4 h-4 rounded-full"
                                  />
                                )}
                                <span className="font-mono text-[11px]">
                                  {plugin.connection.accountName || plugin.connection.accountEmail || 'Authorized'}
                                </span>
                              </span>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenManage(plugin)}
                                  className="px-2.5 py-1 rounded-lg bg-premium-dark hover:bg-premium-border/60 text-premium-text border border-premium-border/60 text-xs font-medium transition-colors cursor-pointer"
                                >
                                  Manage
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Available Plugins Catalog */}
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-premium-text-dim mb-3">
                    Available Plugins ({availablePlugins.length})
                  </h3>

                  {availablePlugins.length === 0 && (
                    <div className="text-center py-12 text-premium-text-dim text-sm">
                      No plugins match your filter criteria.
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {availablePlugins.map((plugin, pIdx) => (
                      <div
                        key={`avail-plugin-${plugin.id || 'plug'}-${pIdx}`}
                        className="bg-premium-surface/50 border border-premium-border/60 rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-premium-border transition-all hover:bg-premium-surface/80 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-xl bg-premium-dark border border-premium-border/80 flex items-center justify-center p-2 shrink-0">
                              <img src={plugin.icon} alt={plugin.name} className="w-full h-full object-contain" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="font-semibold text-sm text-premium-text">{plugin.name}</h4>
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-premium-dark text-premium-text-dim border border-premium-border">
                                  {plugin.category}
                                </span>
                              </div>
                              <p className="text-xs text-premium-text-dim mt-0.5 line-clamp-2">{plugin.description}</p>
                            </div>
                          </div>
                        </div>

                        {/* Tools count & Connect button */}
                        <div className="flex items-center justify-between pt-2 border-t border-premium-border/30 text-xs">
                          <span className="text-premium-text-dim text-[11px]">
                            {plugin.tools.length} tool{plugin.tools.length === 1 ? '' : 's'} included
                          </span>

                          {plugin.connection?.isConfigured === false ? (
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-amber-400 font-medium hidden sm:inline">
                                Not configured
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfigureModalPlugin(plugin)}
                                className="px-3 py-1.5 rounded-xl font-semibold text-xs bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 transition-all cursor-pointer"
                              >
                                Configure Integration
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleOpenConnect(plugin)}
                              className="px-4 py-1.5 rounded-xl font-semibold text-xs bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-sm transition-all cursor-pointer"
                            >
                              Connect
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 overflow-y-auto chat-scroll p-4 md:p-6 space-y-6">
              {auteError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{auteError}</span>
                </div>
              )}

              {/* Execution Environments: Browser & Computer Use */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-4 rounded-xl bg-premium-surface/60 border border-premium-border/70 flex flex-col justify-between gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
                      <div>
                        <h4 className="text-sm font-semibold text-premium-text">Browser Agent Runtime</h4>
                        <p className="text-[11px] text-premium-text-dim">
                          {browserRuntime?.reason || 'Automated browser navigation & page DOM inspection'}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                        browserRuntime?.available
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                      }`}
                    >
                      {browserRuntime?.available ? 'Available' : 'Unavailable'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-premium-border/40 text-xs">
                    <span className="text-premium-text-dim">Allow Browser Agent</span>
                    <button
                      type="button"
                      onClick={() => handleToggleRuntimePolicy('allowBrowserAgent', !policy?.allowBrowserAgent)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        policy?.allowBrowserAgent
                          ? 'bg-blue-600 text-white'
                          : 'bg-premium-dark text-premium-text-dim border border-premium-border'
                      }`}
                    >
                      {policy?.allowBrowserAgent ? 'Allowed' : 'Blocked'}
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-premium-surface/60 border border-premium-border/70 flex flex-col justify-between gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Monitor className="w-4 h-4 text-purple-400 shrink-0" />
                      <div>
                        <h4 className="text-sm font-semibold text-premium-text">Computer Use Runtime</h4>
                        <p className="text-[11px] text-premium-text-dim">
                          {computerUseRuntime?.reason || 'GUI screen click/type sandbox controller'}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                        computerUseRuntime?.available
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                      }`}
                    >
                      {computerUseRuntime?.available ? 'Available' : 'Unavailable'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-premium-border/40 text-xs">
                    <span className="text-premium-text-dim">Opt-in Computer Use</span>
                    <button
                      type="button"
                      onClick={() => handleToggleRuntimePolicy('allowComputerUse', !policy?.allowComputerUse)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        policy?.allowComputerUse
                          ? 'bg-blue-600 text-white'
                          : 'bg-premium-dark text-premium-text-dim border border-premium-border'
                      }`}
                    >
                      {policy?.allowComputerUse ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                </div>
              </div>

              {/* MCP Servers Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-premium-text-dim flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-blue-400" />
                    Model Context Protocol (MCP) Servers
                  </h3>
                  <button
                    type="button"
                    onClick={loadAutePanel}
                    disabled={auteLoading}
                    className="text-[11px] text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${auteLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-premium-surface/50 border border-premium-border/70 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                  <input
                    type="text"
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="Server Name (e.g. Docs MCP)"
                    className="bg-premium-dark border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text"
                  />
                  <input
                    type="url"
                    value={mcpEndpoint}
                    onChange={(e) => setMcpEndpoint(e.target.value)}
                    placeholder="https://mcp.example.com/rpc"
                    className="sm:col-span-2 bg-premium-dark border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as 'streamable_http' | 'sse')}
                      className="bg-premium-dark border border-premium-border rounded-xl px-2 py-2 text-xs text-premium-text"
                    >
                      <option value="streamable_http">HTTP</option>
                      <option value="sse">SSE</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleAddMcpServer}
                      disabled={!mcpName.trim() || !mcpEndpoint.trim() || mcpBusyId === 'adding'}
                      className="flex-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Add
                    </button>
                  </div>
                  <input
                    type="password"
                    value={mcpAuthToken}
                    onChange={(e) => setMcpAuthToken(e.target.value)}
                    placeholder="Optional Bearer Token (encrypted server-side)"
                    className="sm:col-span-4 bg-premium-dark border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text"
                  />
                </div>

                {mcpServers.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-premium-border/60 text-center text-xs text-premium-text-dim">
                    No MCP servers added yet. New MCP servers require explicit approval before tool discovery and execution.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {mcpServers.map((srv) => (
                      <div
                        key={srv.id}
                        className="p-3.5 rounded-xl bg-premium-surface/60 border border-premium-border/70 flex flex-col gap-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-premium-text">{srv.name}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-premium-dark border border-premium-border text-premium-text-dim uppercase">
                                {srv.transport}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  srv.approved
                                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                    : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                                }`}
                              >
                                {srv.approved ? (srv.enabled ? 'Approved & Active' : 'Approved (Paused)') : 'Pending Approval'}
                              </span>
                            </div>
                            <p className="text-[11px] font-mono text-premium-text-dim mt-0.5">{srv.endpointUrl || srv.command}</p>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {!srv.approved ? (
                              <button
                                type="button"
                                disabled={mcpBusyId === srv.id}
                                onClick={() => handleMcpAction(srv.id, 'approve')}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                              >
                                Approve & Enable
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={mcpBusyId === srv.id}
                                  onClick={() => handleMcpAction(srv.id, 'discover')}
                                  className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
                                >
                                  Discover Tools
                                </button>
                                <button
                                  type="button"
                                  disabled={mcpBusyId === srv.id}
                                  onClick={() => handleMcpAction(srv.id, 'toggle', srv.enabled)}
                                  className="px-2.5 py-1 rounded-lg bg-premium-dark border border-premium-border text-premium-text cursor-pointer"
                                >
                                  {srv.enabled ? 'Pause' : 'Enable'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={mcpBusyId === srv.id}
                              onClick={() => handleMcpAction(srv.id, 'delete')}
                              className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/10 cursor-pointer"
                              title="Remove MCP Server"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {srv.discoveredTools && srv.discoveredTools.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-premium-border/40">
                            {srv.discoveredTools.map((dt) => (
                              <span
                                key={dt.name}
                                className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20"
                                title={dt.description}
                              >
                                {dt.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Audit Log */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-premium-text-dim flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-400" />
                  Recent Tool Execution Audit Log
                </h3>
                {auditEntries.length === 0 ? (
                  <p className="text-xs text-premium-text-dim">No AUTE tool executions recorded yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto chat-scroll">
                    {auditEntries.slice(0, 12).map((entry) => (
                      <div
                        key={entry.id}
                        className="px-3 py-2 rounded-lg bg-premium-surface/50 border border-premium-border/50 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              entry.status === 'succeeded' ? 'bg-emerald-400' : entry.status === 'failed' || entry.status === 'denied' ? 'bg-red-400' : 'bg-amber-400'
                            }`}
                          />
                          <span className="font-mono font-semibold text-premium-text truncate">
                            {entry.toolName}
                          </span>
                          <span className="text-premium-text-dim truncate">
                            {entry.argsSummary ? JSON.stringify(entry.argsSummary) : ''}
                          </span>
                        </div>
                        <span className="font-mono text-premium-text-dim shrink-0">
                          {entry.durationMs ?? 0}ms
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </div>

      {/* 1. Connect Modal */}
      {connectModalPlugin && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <div
            onClick={() => setConnectModalPlugin(null)}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
          />
          <div className="relative w-full max-w-lg bg-premium-dark border border-premium-border rounded-2xl shadow-2xl p-6 flex flex-col gap-4 text-premium-text">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-premium-surface border border-premium-border flex items-center justify-center p-2 shrink-0">
                  <img src={connectModalPlugin.icon} alt="" className="w-full h-full object-contain" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-premium-text">Connect {connectModalPlugin.name}</h3>
                  <p className="text-xs text-premium-text-dim">Grant permissions for Adi AI</p>
                </div>
              </div>
              <button
                onClick={() => setConnectModalPlugin(null)}
                className="p-1.5 rounded-full hover:bg-premium-surface text-premium-text-dim hover:text-premium-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Google Workspace Native Integration Option */}
            {['google_drive', 'gmail', 'google_sheets', 'google_docs', 'google_calendar'].includes(connectModalPlugin.id) && (
              <div className="p-3.5 rounded-xl bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-purple-500/10 border border-blue-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                    <p className="text-xs font-bold text-blue-300">AI Studio Workspace Integration</p>
                  </div>
                  <p className="text-[11px] text-premium-text-dim mt-0.5">
                    Connect securely using your Google account with official AI Studio OAuth client permissions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleConnectGoogleWorkspace(connectModalPlugin.id)}
                  disabled={connecting}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shrink-0 cursor-pointer shadow-md transition-colors flex items-center gap-1.5"
                >
                  <img src="https://ssl.gstatic.com/ui/v1/icons/mail/rfr/gmail.ico" alt="" className="w-3.5 h-3.5 object-contain" />
                  Sign in with Google
                </button>
              </div>
            )}

            {/* Auth Method Tabs */}
            <div className="flex border-b border-premium-border gap-4 text-xs font-semibold">
              <button
                onClick={() => setAuthMethod('oauth')}
                className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                  authMethod === 'oauth'
                    ? 'border-blue-500 text-blue-400'
                    : 'border-transparent text-premium-text-dim hover:text-premium-text'
                }`}
              >
                OAuth Single Sign-On
              </button>
              <button
                onClick={() => setAuthMethod('token')}
                className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                  authMethod === 'token'
                    ? 'border-blue-500 text-blue-400'
                    : 'border-transparent text-premium-text-dim hover:text-premium-text'
                }`}
              >
                Personal Token / API Key
              </button>
            </div>

            {connectModalPlugin.id === 'github' && (
              <div className="p-3.5 rounded-xl bg-gradient-to-r from-blue-500/10 to-indigo-500/10 border border-blue-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-blue-400">1-Click Public Access</p>
                  <p className="text-[11px] text-premium-text-dim mt-0.5">
                    Search public repositories, list issues, and inspect code without needing an API token.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleConnectPublic('github')}
                  disabled={connecting}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shrink-0 cursor-pointer shadow-sm transition-colors"
                >
                  Enable Public Read
                </button>
              </div>
            )}

            {authMethod === 'oauth' ? (
              <div className="space-y-3">
                <p className="text-xs text-premium-text-dim">
                  Clicking Authorize will open a secure authorization window for {connectModalPlugin.name}.
                </p>
                {/* Granular permissions checklist */}
                <div className="space-y-2 bg-premium-surface/40 p-3 rounded-xl border border-premium-border/60 max-h-48 overflow-y-auto chat-scroll">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-premium-text-dim">
                    Requested Scopes & Permissions
                  </span>
                  {connectModalPlugin.permissions.map((perm) => (
                    <div key={perm.id} className="flex items-start gap-2 text-xs">
                      <Check className="w-4 h-4 text-green-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-premium-text">{perm.name}</span>
                        <p className="text-[11px] text-premium-text-dim">{perm.description}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                {connectModalPlugin.tokenHelp && (
                  <div className="p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-200">
                    {connectModalPlugin.tokenHelp}
                  </div>
                )}
                <div>
                  <label className="block text-premium-text-dim mb-1 font-medium">
                    Personal Access Token or API Key
                  </label>
                  <input
                    type="password"
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    placeholder="ghp_..., xoxb-..., email:token..."
                    className="w-full bg-premium-surface border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text focus:outline-none focus:border-blue-500"
                  />
                  <span className="text-[10px] text-premium-text-dim mt-1 block">
                    Tokens are encrypted at rest with AES-256 and never returned to the frontend.
                  </span>
                </div>

                {(connectModalPlugin.isCustom || connectModalPlugin.id === 'jira') && (
                  <div>
                    <label className="block text-premium-text-dim mb-1 font-medium">
                      {connectModalPlugin.id === 'jira' ? 'Jira Site URL' : 'Endpoint URL'}
                    </label>
                    <input
                      type="url"
                      value={manualEndpoint}
                      onChange={(e) => setManualEndpoint(e.target.value)}
                      placeholder={
                        connectModalPlugin.id === 'jira'
                          ? 'https://your-team.atlassian.net'
                          : 'https://api.yourcompany.com/v1/tools'
                      }
                      className="w-full bg-premium-surface border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
              </div>
            )}

            {connectError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
                  <div className="space-y-1.5 flex-1">
                    {connectError.includes('redirect_uri_mismatch') ? (
                      <>
                        <p className="font-semibold text-red-400">
                          Google OAuth is not configured for this environment. The redirect URI used by Adi AI does not match the OAuth client configuration.
                        </p>
                        <div className="p-2 rounded bg-black/40 border border-red-500/20 font-mono text-[11px] space-y-1 text-slate-200">
                          <p><strong>Requested redirect URI:</strong> {window.location.origin}/oauth-callback.html</p>
                          <p><strong>Expected configuration:</strong> Google Cloud OAuth client</p>
                        </div>
                        <p className="text-[11px] text-premium-text-dim">
                          Tip: Use the <strong>Sign in with Google (AI Studio Integration)</strong> button above to connect directly without redirect mismatches.
                        </p>
                      </>
                    ) : (
                      <p>{connectError}</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConnectModalPlugin(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium border border-premium-border hover:bg-premium-surface text-premium-text"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteConnect}
                disabled={connecting}
                className="px-5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-md flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
              >
                {connecting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Connecting...
                  </>
                ) : (
                  'Authorize'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Configure Integration Modal */}
      {configureModalPlugin && (
        <div className="fixed inset-0 z-[160] flex items-center justify-center p-4">
          <div
            onClick={() => setConfigureModalPlugin(null)}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
          />
          <div className="relative w-full max-w-md bg-premium-dark border border-premium-border rounded-2xl shadow-2xl p-6 flex flex-col gap-4 text-premium-text">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center p-2 shrink-0">
                <Sliders className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-premium-text">Configure {configureModalPlugin.name}</h3>
                <p className="text-xs text-premium-text-dim">Google AI Studio Integration</p>
              </div>
            </div>

            <div className="p-3 bg-premium-surface rounded-xl border border-premium-border/60 text-xs space-y-2 text-premium-text-dim">
              <p className="text-premium-text font-medium">
                {configureModalPlugin.name} integration is managed via your Google AI Studio project settings.
              </p>
              <p>
                Once enabled in your AI Studio project, return here to connect your Google account with 1 click.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfigureModalPlugin(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-premium-surface hover:bg-premium-border border border-premium-border text-premium-text cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Manage Modal */}
      {manageModalPlugin && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <div
            onClick={() => setManageModalPlugin(null)}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
          />
          <div className="relative w-full max-w-lg bg-premium-dark border border-premium-border rounded-2xl shadow-2xl p-6 flex flex-col gap-4 text-premium-text">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-premium-surface border border-premium-border flex items-center justify-center p-2 shrink-0">
                  <img src={manageModalPlugin.icon} alt="" className="w-full h-full object-contain" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-premium-text">Manage {manageModalPlugin.name}</h3>
                  <p className="text-xs text-green-400">Connected & Authorized</p>
                </div>
              </div>
              <button
                onClick={() => setManageModalPlugin(null)}
                className="p-1.5 rounded-full hover:bg-premium-surface text-premium-text-dim hover:text-premium-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tools Included */}
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-premium-text-dim mb-2 block">
                Provided Tools ({manageModalPlugin.tools.length})
              </span>
              <div className="space-y-2 max-h-40 overflow-y-auto chat-scroll bg-premium-surface/30 p-3 rounded-xl border border-premium-border/50">
                {manageModalPlugin.tools.map((tool) => (
                  <div key={tool.id} className="text-xs flex flex-col gap-0.5 border-b border-premium-border/30 pb-1.5 last:border-b-0 last:pb-0">
                    <div className="flex items-center gap-1.5 font-semibold text-blue-400 font-mono text-[11px]">
                      <span>{tool.name}</span>
                      {tool.requiresConfirmation && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-sans">
                          Confirmation Required
                        </span>
                      )}
                    </div>
                    <span className="text-premium-text-dim text-[11px]">{tool.description}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Health Test */}
            <div className="flex items-center justify-between p-3 bg-premium-surface/40 rounded-xl border border-premium-border/60 text-xs">
              <div>
                <span className="font-semibold block text-premium-text">Connection Health</span>
                <span className="text-[11px] text-premium-text-dim">
                  {healthResult ? healthResult.message : 'Validate credentials against upstream API'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleTestConnection(manageModalPlugin.id)}
                disabled={testingHealth}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-premium-surface hover:bg-premium-border text-xs font-semibold text-premium-text border border-premium-border cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingHealth ? 'animate-spin' : ''}`} />
                Test Health
              </button>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-between pt-2 border-t border-premium-border/50">
              <button
                type="button"
                onClick={() => handleDisconnect(manageModalPlugin.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/10 border border-red-500/20 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Disconnect Plugin
              </button>
              <button
                type="button"
                onClick={() => setManageModalPlugin(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-premium-surface hover:bg-premium-border text-premium-text border border-premium-border"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Custom Plugin Modal */}
      {showCustomModal && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <div
            onClick={() => setShowCustomModal(false)}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
          />
          <div className="relative w-full max-w-md bg-premium-dark border border-premium-border rounded-2xl shadow-2xl p-6 flex flex-col gap-4 text-premium-text">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center p-2 text-blue-400">
                  <Sliders className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-premium-text">Add Custom API / MCP</h3>
                  <p className="text-xs text-premium-text-dim">Connect internal webhook or MCP server</p>
                </div>
              </div>
              <button
                onClick={() => setShowCustomModal(false)}
                className="p-1.5 rounded-full hover:bg-premium-surface text-premium-text-dim hover:text-premium-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-premium-text-dim mb-1 font-medium">Integration Name</label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="e.g. Acme Internal Database"
                  className="w-full bg-premium-surface border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-premium-text-dim mb-1 font-medium">Endpoint URL</label>
                <input
                  type="url"
                  value={customEndpoint}
                  onChange={(e) => setCustomEndpoint(e.target.value)}
                  placeholder="https://api.internal.com/mcp"
                  className="w-full bg-premium-surface border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-premium-text-dim mb-1 font-medium">
                  Authentication Token (Optional)
                </label>
                <input
                  type="password"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  placeholder="Bearer token or API key"
                  className="w-full bg-premium-surface border border-premium-border rounded-xl px-3 py-2 text-xs text-premium-text focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCustomModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium border border-premium-border hover:bg-premium-surface text-premium-text"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCustomPlugin}
                disabled={!customName || !customEndpoint}
                className="px-5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-blue-600 to-indigo-600 text-white cursor-pointer shadow-md disabled:opacity-50"
              >
                Save Integration
              </button>
            </div>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
}
