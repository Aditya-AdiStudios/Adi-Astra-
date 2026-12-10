import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { OFFICIAL_PLUGINS } from '../../config/pluginsCatalog.js';
import { assertSafePublicUrl, safeFetch } from '../security/ssrfGuard.js';
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  isProductionRuntime,
  kvDelete,
  kvGet,
  kvListByPrefix,
  kvSet,
} from '../storage/persistentStore.js';
import {
  getGoogleWorkspaceOAuthConfig,
  resolveOAuthProviderConfig,
} from './oauthConfig.js';

function getLegacyVaultFilePath(): string {
  return path.join(getPersistentDataDir(), '.adi_plugins_vault.json');
}

let devVaultSecretFallback: string | null = null;

function getVaultKey(): Buffer {
  const envSecret = (process.env.ADI_VAULT_SECRET || process.env.OAUTH_STATE_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(envSecret, 'utf8'),
        Buffer.from('adi-ai-plugin-vault-salt-v2', 'utf8'),
        Buffer.from('aes-256-gcm', 'utf8'),
        32
      )
    );
  }
  if (isProductionRuntime()) {
    throw new Error(
      'Plugin vault secret is not configured. Set ADI_VAULT_SECRET (>= 32 characters) in server environment secrets.'
    );
  }
  const keyFile = path.join(getPersistentDataDir(), '.adi_dev_vault.key');
  let devSecret = devVaultSecretFallback;
  if (!devSecret) {
    try {
      if (fs.existsSync(keyFile)) {
        devSecret = fs.readFileSync(keyFile, 'utf8').trim();
      }
      if (!devSecret || devSecret.length < 32) {
        devSecret = crypto.randomBytes(32).toString('hex');
        atomicWriteFileSync(keyFile, devSecret, 0o600);
      }
    } catch {
      devSecret = crypto.randomBytes(32).toString('hex');
    }
    devVaultSecretFallback = devSecret;
  }
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(devSecret, 'utf8'),
      Buffer.from('adi-ai-plugin-vault-salt-v2', 'utf8'),
      Buffer.from('aes-256-gcm', 'utf8'),
      32
    )
  );
}

export function encryptSecret(plainText: string, aadContext = 'default'): string {
  if (!plainText) throw new Error('Cannot encrypt empty secret.');
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `v2:${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decryptSecret(encryptedPayload: string, aadContext = 'default'): string {
  if (!encryptedPayload) throw new Error('Empty encrypted payload.');
  const parts = encryptedPayload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v2') {
    throw new Error('Unsupported or legacy unauthenticated vault payload. Re-authorize the plugin connection.');
  }
  const [, ivHex, authTagHex, cipherTextHex] = parts;
  const key = getVaultKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  let decrypted = decipher.update(cipherTextHex, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

interface StoredPluginCredentials {
  pluginId: string;
  userId: string;
  encryptedAccessToken?: string;
  encryptedRefreshToken?: string;
  encryptedApiKey?: string;
  expiresAt?: number;
  tokenType?: string;
  accountName?: string;
  accountEmail?: string;
  accountAvatar?: string;
  grantedPermissions: string[];
  connectedAt: number;
  lastTestedAt?: number;
  metadata?: Record<string, any>;
}

const PLUGIN_KV_NS = 'plugin_credentials';
let credentialsStore: Record<string, StoredPluginCredentials> = {};
let vaultLegacyMigrated = false;

function loadLocalVaultIntoMemory() {
  const vaultFile = getLegacyVaultFilePath();
  try {
    if (fs.existsSync(vaultFile)) {
      const raw = fs.readFileSync(vaultFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        credentialsStore = parsed;
      }
    }
  } catch {
    console.warn('Could not read vault file, using fresh store.');
  }
}

function saveLocalVaultFallback() {
  if (isProductionRuntime() && !(process.env.ADI_PERSISTENT_DATA_DIR || '').trim()) {
    return;
  }
  try {
    atomicWriteFileSync(getLegacyVaultFilePath(), JSON.stringify(credentialsStore, null, 2), 0o600);
  } catch (err) {
    console.warn('Could not save local vault file:', err);
  }
}

loadLocalVaultIntoMemory();

function getStoreKey(userId: string, pluginId: string): string {
  return `${userId || 'anonymous'}:${pluginId}`;
}

async function persistCredentialRecord(record: StoredPluginCredentials): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  const key = getStoreKey(record.userId, record.pluginId);
  if (sb && mode === 'supabase_tables') {
    const encryptedPayload = encryptSecret(JSON.stringify(record), `plugin_row:${key}`);
    const { error } = await sb.from('adi_plugin_credentials').upsert(
      {
        user_id: record.userId,
        plugin_id: record.pluginId,
        encrypted_payload: encryptedPayload,
        auth_mode: record.tokenType || 'oauth',
        account_label: record.accountName || record.accountEmail || null,
        expires_at: record.expiresAt ?? null,
        updated_at: Date.now(),
      },
      { onConflict: 'user_id,plugin_id' }
    );
    if (error) {
      throw new Error(`Failed to persist plugin credentials: ${error.message}`);
    }
    return;
  }
  if (mode === 'supabase_kv') {
    await kvSet(PLUGIN_KV_NS, key, record);
    return;
  }
  saveLocalVaultFallback();
}

async function deleteCredentialRecord(userId: string, pluginId: string): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  const key = getStoreKey(userId, pluginId);
  if (sb && mode === 'supabase_tables') {
    await sb
      .from('adi_plugin_credentials')
      .delete()
      .eq('user_id', userId)
      .eq('plugin_id', pluginId);
    return;
  }
  if (mode === 'supabase_kv') {
    await kvDelete(PLUGIN_KV_NS, key);
    return;
  }
  saveLocalVaultFallback();
}

export async function hydrateUserPluginsFromStore(userId: string): Promise<void> {
  if (!userId) return;
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === 'supabase_tables') {
    const { data, error } = await sb
      .from('adi_plugin_credentials')
      .select('plugin_id, encrypted_payload')
      .eq('user_id', userId);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        try {
          const key = getStoreKey(userId, row.plugin_id);
          const decrypted = decryptSecret(row.encrypted_payload, `plugin_row:${key}`);
          const parsed = JSON.parse(decrypted) as StoredPluginCredentials;
          if (parsed?.pluginId) {
            credentialsStore[key] = parsed;
          }
        } catch {}
      }
    }
    return;
  }
  if (mode === 'supabase_kv') {
    const rows = await kvListByPrefix<StoredPluginCredentials>(PLUGIN_KV_NS, `${userId}:`);
    for (const r of rows) {
      if (r.value?.pluginId) {
        credentialsStore[r.key] = r.value;
      }
    }
  }
}

export async function migrateLegacyPluginVaultToPersistentStore(): Promise<number> {
  if (vaultLegacyMigrated) return 0;
  vaultLegacyMigrated = true;
  const mode = await detectPersistentBackendMode();
  if (mode !== 'supabase_tables' && mode !== 'supabase_kv') return 0;
  let migrated = 0;
  for (const rec of Object.values(credentialsStore)) {
    if (rec?.userId && rec?.pluginId) {
      try {
        await persistCredentialRecord(rec);
        migrated++;
      } catch {}
    }
  }
  return migrated;
}

export async function savePluginCredentialsAsync(
  userId: string,
  pluginId: string,
  data: {
    accessToken?: string;
    refreshToken?: string;
    apiKey?: string;
    expiresAt?: number;
    tokenType?: string;
    accountName?: string;
    accountEmail?: string;
    accountAvatar?: string;
    grantedPermissions?: string[];
    metadata?: Record<string, any>;
  }
) {
  const key = getStoreKey(userId, pluginId);
  const existing = credentialsStore[key] || {
    pluginId,
    userId,
    grantedPermissions: [],
    connectedAt: Date.now(),
  };

  const aad = `${userId || 'anonymous'}:${pluginId}`;
  if (data.accessToken) {
    existing.encryptedAccessToken = encryptSecret(data.accessToken, aad);
  }
  if (data.refreshToken) {
    existing.encryptedRefreshToken = encryptSecret(data.refreshToken, aad);
  }
  if (data.apiKey) {
    existing.encryptedApiKey = encryptSecret(data.apiKey, aad);
  }
  if (typeof data.expiresAt === 'number') existing.expiresAt = data.expiresAt;
  if (data.tokenType) existing.tokenType = data.tokenType;
  if (data.accountName) existing.accountName = data.accountName;
  if (data.accountEmail) existing.accountEmail = data.accountEmail;
  if (data.accountAvatar) existing.accountAvatar = data.accountAvatar;
  if (data.grantedPermissions) existing.grantedPermissions = data.grantedPermissions;
  if (data.metadata) existing.metadata = { ...(existing.metadata || {}), ...data.metadata };

  existing.connectedAt = existing.connectedAt || Date.now();
  existing.lastTestedAt = Date.now();

  credentialsStore[key] = existing;
  await persistCredentialRecord(existing);
}

export function savePluginCredentials(
  userId: string,
  pluginId: string,
  data: {
    accessToken?: string;
    refreshToken?: string;
    apiKey?: string;
    expiresAt?: number;
    tokenType?: string;
    accountName?: string;
    accountEmail?: string;
    accountAvatar?: string;
    grantedPermissions?: string[];
    metadata?: Record<string, any>;
  }
) {
  const key = getStoreKey(userId, pluginId);
  const existing = credentialsStore[key] || {
    pluginId,
    userId,
    grantedPermissions: [],
    connectedAt: Date.now(),
  };

  const aad = `${userId || 'anonymous'}:${pluginId}`;
  if (data.accessToken) {
    existing.encryptedAccessToken = encryptSecret(data.accessToken, aad);
  }
  if (data.refreshToken) {
    existing.encryptedRefreshToken = encryptSecret(data.refreshToken, aad);
  }
  if (data.apiKey) {
    existing.encryptedApiKey = encryptSecret(data.apiKey, aad);
  }
  if (typeof data.expiresAt === 'number') existing.expiresAt = data.expiresAt;
  if (data.tokenType) existing.tokenType = data.tokenType;
  if (data.accountName) existing.accountName = data.accountName;
  if (data.accountEmail) existing.accountEmail = data.accountEmail;
  if (data.accountAvatar) existing.accountAvatar = data.accountAvatar;
  if (data.grantedPermissions) existing.grantedPermissions = data.grantedPermissions;
  if (data.metadata) existing.metadata = { ...(existing.metadata || {}), ...data.metadata };

  existing.connectedAt = existing.connectedAt || Date.now();
  existing.lastTestedAt = Date.now();

  credentialsStore[key] = existing;
  void persistCredentialRecord(existing).catch((err) => {
    console.warn('[Plugins] Async credential persistence failed:', err?.message || err);
  });
}

export function getPluginCredentials(userId: string, pluginId: string) {
  const key = getStoreKey(userId, pluginId);
  const creds = credentialsStore[key];
  if (!creds) return null;
  const aad = `${userId || 'anonymous'}:${pluginId}`;

  return {
    pluginId: creds.pluginId,
    userId: creds.userId,
    accessToken: creds.encryptedAccessToken ? decryptSecret(creds.encryptedAccessToken, aad) : undefined,
    refreshToken: creds.encryptedRefreshToken ? decryptSecret(creds.encryptedRefreshToken, aad) : undefined,
    apiKey: creds.encryptedApiKey ? decryptSecret(creds.encryptedApiKey, aad) : undefined,
    expiresAt: creds.expiresAt,
    tokenType: creds.tokenType,
    accountName: creds.accountName,
    accountEmail: creds.accountEmail,
    accountAvatar: creds.accountAvatar,
    grantedPermissions: creds.grantedPermissions || [],
    connectedAt: creds.connectedAt,
    lastTestedAt: creds.lastTestedAt,
    metadata: creds.metadata,
  };
}

export async function removePluginCredentialsAsync(userId: string, pluginId: string) {
  const key = getStoreKey(userId, pluginId);
  delete credentialsStore[key];
  await deleteCredentialRecord(userId, pluginId);
}

export function removePluginCredentials(userId: string, pluginId: string) {
  const key = getStoreKey(userId, pluginId);
  delete credentialsStore[key];
  void deleteCredentialRecord(userId, pluginId).catch(() => {});
}

export async function updatePluginPermissionsAsync(userId: string, pluginId: string, permissions: string[]) {
  await hydrateUserPluginsFromStore(userId);
  const key = getStoreKey(userId, pluginId);
  if (credentialsStore[key]) {
    credentialsStore[key].grantedPermissions = permissions;
    await persistCredentialRecord(credentialsStore[key]);
  }
}

export function updatePluginPermissions(userId: string, pluginId: string, permissions: string[]) {
  const key = getStoreKey(userId, pluginId);
  if (credentialsStore[key]) {
    credentialsStore[key].grantedPermissions = permissions;
    void persistCredentialRecord(credentialsStore[key]).catch(() => {});
  }
}

export function checkIsGoogleWorkspaceConfigured(): boolean {
  return getGoogleWorkspaceOAuthConfig().isConfigured;
}

export function checkIsPluginConfigured(pluginId: string): boolean {
  const cfg = resolveOAuthProviderConfig(pluginId);
  if (!cfg) return false;
  if (pluginId === 'github') return true;
  if (pluginId === 'slack') {
    return Boolean(cfg.oauthConfigured || cfg.botToken);
  }
  if (cfg.supportsOAuth) {
    return cfg.oauthConfigured;
  }
  return cfg.supportsPat;
}

export function getSafePluginStatus(userId: string, pluginId: string) {
  let creds: ReturnType<typeof getPluginCredentials> = null;
  let decryptError: string | undefined;
  try {
    creds = getPluginCredentials(userId, pluginId);
  } catch (err: any) {
    decryptError = err?.message || 'Stored credentials require re-authorization';
  }
  const cfg = resolveOAuthProviderConfig(pluginId);
  const isConfigured = checkIsPluginConfigured(pluginId);

  if (decryptError) {
    return {
      pluginId,
      status: 'needs_reauthorization' as const,
      grantedPermissions: [],
      isConfigured,
      oauthConfigured: cfg?.oauthConfigured ?? false,
      supportsPat: cfg?.supportsPat ?? false,
      missingEnvVars: cfg?.missingEnvVars ?? [],
      error: decryptError,
    };
  }

  if (creds && (creds.accessToken || creds.apiKey)) {
    const isPublic = creds.accessToken === 'public_access';
    return {
      pluginId,
      status: 'connected' as const,
      accountName: isPublic ? 'GitHub (Public Access)' : creds.accountName || 'Connected Account',
      accountEmail: creds.accountEmail,
      accountAvatar: creds.accountAvatar,
      connectedAt: creds.connectedAt,
      lastTestedAt: creds.lastTestedAt,
      expiresAt: creds.expiresAt,
      grantedPermissions: creds.grantedPermissions || [],
      isConfigured: true,
      oauthConfigured: cfg?.oauthConfigured ?? false,
      supportsPat: cfg?.supportsPat ?? false,
      missingEnvVars: cfg?.missingEnvVars ?? [],
    };
  }

  if (pluginId === 'github') {
    return {
      pluginId,
      status: 'connected' as const,
      accountName: 'GitHub (Public Read)',
      accountAvatar: 'https://github.githubassets.com/favicons/favicon.svg',
      connectedAt: Date.now(),
      grantedPermissions: ['github:read', 'github:issues:read'],
      isConfigured: true,
      oauthConfigured: cfg?.oauthConfigured ?? false,
      supportsPat: true,
      missingEnvVars: cfg?.missingEnvVars ?? [],
    };
  }

  return {
    pluginId,
    status: isConfigured ? ('not_connected' as const) : ('not_configured' as const),
    grantedPermissions: [],
    isConfigured,
    oauthConfigured: cfg?.oauthConfigured ?? false,
    supportsPat: cfg?.supportsPat ?? false,
    missingEnvVars: cfg?.missingEnvVars ?? [],
  };
}

export async function ensureFreshAccessToken(userId: string, pluginId: string): Promise<string> {
  await hydrateUserPluginsFromStore(userId);
  const creds = getPluginCredentials(userId, pluginId);
  if (!creds) return '';
  const token = creds.accessToken || creds.apiKey || '';
  if (!token) return '';

  const needsRefresh =
    typeof creds.expiresAt === 'number' && creds.expiresAt - Date.now() < 60_000 && Boolean(creds.refreshToken);
  if (!needsRefresh || !creds.refreshToken) {
    return token;
  }

  const oauthCfg = resolveOAuthProviderConfig(pluginId);

  try {
    if (
      pluginId === 'gmail' ||
      pluginId === 'google_drive' ||
      pluginId === 'google_sheets' ||
      pluginId === 'google_docs' ||
      pluginId === 'google_calendar'
    ) {
      const clientId = oauthCfg?.clientId || '';
      const clientSecret = oauthCfg?.clientSecret || '';
      if (clientId && clientSecret) {
        const res = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: creds.refreshToken,
            grant_type: 'refresh_token',
          }).toString(),
        });
        if (res.ok) {
          const refreshed = (await res.json()) as any;
          if (refreshed.access_token) {
            await savePluginCredentialsAsync(userId, pluginId, {
              accessToken: refreshed.access_token,
              refreshToken: refreshed.refresh_token || creds.refreshToken,
              expiresAt: refreshed.expires_in ? Date.now() + Number(refreshed.expires_in) * 1000 : undefined,
            });
            return refreshed.access_token;
          }
        }
      }
    }

    if (pluginId === 'dropbox') {
      const clientId = oauthCfg?.clientId || '';
      const clientSecret = oauthCfg?.clientSecret || '';
      if (clientId && clientSecret) {
        const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: creds.refreshToken,
            grant_type: 'refresh_token',
          }).toString(),
        });
        if (res.ok) {
          const refreshed = (await res.json()) as any;
          if (refreshed.access_token) {
            await savePluginCredentialsAsync(userId, pluginId, {
              accessToken: refreshed.access_token,
              expiresAt: refreshed.expires_in ? Date.now() + Number(refreshed.expires_in) * 1000 : undefined,
            });
            return refreshed.access_token;
          }
        }
      }
    }

    if (pluginId === 'jira') {
      const clientId = oauthCfg?.clientId || '';
      const clientSecret = oauthCfg?.clientSecret || '';
      if (clientId && clientSecret) {
        const res = await fetch('https://auth.atlassian.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: creds.refreshToken,
          }),
        });
        if (res.ok) {
          const refreshed = (await res.json()) as any;
          if (refreshed.access_token) {
            await savePluginCredentialsAsync(userId, pluginId, {
              accessToken: refreshed.access_token,
              refreshToken: refreshed.refresh_token || creds.refreshToken,
              expiresAt: refreshed.expires_in ? Date.now() + Number(refreshed.expires_in) * 1000 : undefined,
            });
            return refreshed.access_token;
          }
        }
      }
    }

    if (pluginId === 'outlook' || pluginId === 'onedrive') {
      const clientId = oauthCfg?.clientId || '';
      const clientSecret = oauthCfg?.clientSecret || '';
      if (clientId && clientSecret) {
        const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: creds.refreshToken,
            grant_type: 'refresh_token',
          }).toString(),
        });
        if (res.ok) {
          const refreshed = (await res.json()) as any;
          if (refreshed.access_token) {
            await savePluginCredentialsAsync(userId, pluginId, {
              accessToken: refreshed.access_token,
              refreshToken: refreshed.refresh_token || creds.refreshToken,
              expiresAt: refreshed.expires_in ? Date.now() + Number(refreshed.expires_in) * 1000 : undefined,
            });
            return refreshed.access_token;
          }
        }
      }
    }

    if (pluginId === 'canva') {
      const clientId = oauthCfg?.clientId || '';
      const clientSecret = oauthCfg?.clientSecret || '';
      if (clientId && clientSecret) {
        const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
        const res = await fetch('https://api.canva.com/rest/v1/oauth/token', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: creds.refreshToken,
          }).toString(),
        });
        if (res.ok) {
          const refreshed = (await res.json()) as any;
          if (refreshed.access_token) {
            await savePluginCredentialsAsync(userId, pluginId, {
              accessToken: refreshed.access_token,
              refreshToken: refreshed.refresh_token || creds.refreshToken,
              expiresAt: refreshed.expires_in ? Date.now() + Number(refreshed.expires_in) * 1000 : undefined,
            });
            return refreshed.access_token;
          }
        }
      }
    }
  } catch (err) {
    console.warn(`[Plugins] Token refresh attempt failed for ${pluginId}:`, err);
  }

  return token;
}

export async function revokePluginTokenUpstream(userId: string, pluginId: string): Promise<void> {
  try {
    await hydrateUserPluginsFromStore(userId);
    const creds = getPluginCredentials(userId, pluginId);
    const token = creds?.accessToken || creds?.apiKey;
    if (!token || token === 'public_access') return;

    if (
      pluginId === 'gmail' ||
      pluginId === 'google_drive' ||
      pluginId === 'google_sheets' ||
      pluginId === 'google_docs' ||
      pluginId === 'google_calendar'
    ) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
        method: 'POST',
      }).catch(() => {});
    } else if (pluginId === 'dropbox') {
      await fetch('https://api.dropboxapi.com/2/auth/token/revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    } else if (pluginId === 'slack') {
      await fetch('https://slack.com/api/auth.revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    } else if (pluginId === 'linear') {
      await fetch('https://api.linear.app/oauth/revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  } catch {}
}

function parseTrelloCredentials(token: string): { apiKey: string; oauthToken: string } {
  if (token.includes(':')) {
    const [k, ...rest] = token.split(':');
    return { apiKey: k.trim(), oauthToken: rest.join(':').trim() };
  }
  const trelloCfg = resolveOAuthProviderConfig('trello');
  return { apiKey: trelloCfg?.clientId || '', oauthToken: token.trim() };
}

function parseJiraAuth(token: string, metadata?: Record<string, any>) {
  const siteUrl = String(metadata?.endpointUrl || process.env.JIRA_BASE_URL || '').replace(/\/+$/, '');
  if (token.includes(':') && siteUrl) {
    const basic = Buffer.from(token, 'utf8').toString('base64');
    return { mode: 'basic' as const, baseUrl: siteUrl, authHeader: `Basic ${basic}` };
  }
  return {
    mode: 'bearer' as const,
    baseUrl: siteUrl,
    cloudId: String(metadata?.cloudId || ''),
    authHeader: `Bearer ${token}`,
  };
}

export async function testPluginConnection(
  userId: string,
  pluginId: string
): Promise<{ success: boolean; message: string }> {
  const creds = getPluginCredentials(userId, pluginId);
  const token = await ensureFreshAccessToken(userId, pluginId);

  if (pluginId === 'github' && (!token || token === 'public_access')) {
    return { success: true, message: 'GitHub public access is active (read-only search & inspection).' };
  }

  if (!token) {
    return { success: false, message: 'Not connected' };
  }

  try {
    if (pluginId === 'github') {
      const res = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'Adi-AI-App',
        },
      });
      if (!res.ok) return { success: false, message: `GitHub API error (${res.status}): ${await res.text()}` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, { accountName: data.login, accountAvatar: data.avatar_url });
      return { success: true, message: `Successfully connected as @${data.login}` };
    }

    if (
      pluginId === 'gmail' ||
      pluginId === 'google_drive' ||
      pluginId === 'google_sheets' ||
      pluginId === 'google_docs' ||
      pluginId === 'google_calendar'
    ) {
      const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Google Workspace API returned status ${res.status}` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, {
        accountEmail: data.email,
        accountName: data.name || data.email,
        accountAvatar: data.picture,
      });
      return { success: true, message: `Connected to Google Workspace as ${data.email || data.name}` };
    }

    if (pluginId === 'slack') {
      const res = await fetch('https://slack.com/api/auth.test', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as any;
      if (!data.ok) return { success: false, message: data.error || 'Slack authentication failed' };
      savePluginCredentials(userId, pluginId, { accountName: `${data.team} (@${data.user})` });
      return { success: true, message: `Connected to Slack team ${data.team} as @${data.user}` };
    }

    if (pluginId === 'notion') {
      const res = await fetch('https://api.notion.com/v1/users/me', {
        headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' },
      });
      if (!res.ok) return { success: false, message: `Notion API returned status ${res.status}` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, { accountName: data.name || 'Notion Member' });
      return { success: true, message: `Connected as Notion user ${data.name || 'member'}` };
    }

    if (pluginId === 'dropbox') {
      const res = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Dropbox API error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, {
        accountName: data.name?.display_name || data.email,
        accountEmail: data.email,
      });
      return { success: true, message: `Connected to Dropbox as ${data.email || data.name?.display_name}` };
    }

    if (pluginId === 'outlook' || pluginId === 'onedrive') {
      const res = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Microsoft Graph error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, {
        accountName: data.displayName || data.userPrincipalName,
        accountEmail: data.mail || data.userPrincipalName,
      });
      return { success: true, message: `Connected to Microsoft 365 as ${data.displayName || data.userPrincipalName}` };
    }

    if (pluginId === 'discord') {
      const authHeader = token.startsWith('Bot ') || token.startsWith('Bearer ') ? token : `Bot ${token}`;
      const res = await fetch('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: authHeader },
      });
      if (!res.ok) return { success: false, message: `Discord API error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, { accountName: data.username });
      return { success: true, message: `Connected to Discord as ${data.username}` };
    }

    if (pluginId === 'canva') {
      const res = await fetch('https://api.canva.com/rest/v1/users/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Canva API error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, { accountName: data.team_user?.display_name || 'Canva User' });
      return { success: true, message: 'Connected to Canva API' };
    }

    if (pluginId === 'vercel') {
      const res = await fetch('https://api.vercel.com/v2/user', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Vercel API error (${res.status})` };
      const data = (await res.json()) as any;
      const username = data.user?.username || data.user?.name || data.user?.email;
      savePluginCredentials(userId, pluginId, {
        accountName: username,
        accountEmail: data.user?.email,
      });
      return { success: true, message: `Connected to Vercel as ${username || 'user'}` };
    }

    if (pluginId === 'supabase') {
      const res = await fetch('https://api.supabase.com/v1/projects', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Supabase API error (${res.status})` };
      const projects = (await res.json()) as any[];
      savePluginCredentials(userId, pluginId, { accountName: `Supabase (${projects?.length ?? 0} projects)` });
      return { success: true, message: `Connected to Supabase Management API (${projects?.length ?? 0} projects)` };
    }

    if (pluginId === 'firebase') {
      const res = await fetch('https://firebase.googleapis.com/v1beta1/projects?pageSize=1', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { success: false, message: `Firebase API error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, { accountName: `Firebase (${data.results?.length ?? 0}+ projects)` });
      return { success: true, message: 'Connected to Firebase Management API' };
    }

    if (pluginId === 'cloudflare') {
      const res = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as any;
      if (!res.ok || !data.success) {
        return { success: false, message: `Cloudflare token verify failed (${res.status})` };
      }
      savePluginCredentials(userId, pluginId, { accountName: `Cloudflare (${data.result?.status || 'active'})` });
      return { success: true, message: `Cloudflare token verified (${data.result?.status || 'active'})` };
    }

    if (pluginId === 'linear') {
      const authHeader = token.startsWith('lin_api_') || token.startsWith('Bearer ') ? token : `Bearer ${token}`;
      const res = await fetch('https://api.linear.app/graphql', {
        method: 'POST',
        headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ viewer { id name email } }' }),
      });
      const data = (await res.json()) as any;
      if (!res.ok || data.errors || !data.data?.viewer) {
        return { success: false, message: data.errors?.[0]?.message || `Linear API error (${res.status})` };
      }
      savePluginCredentials(userId, pluginId, {
        accountName: data.data.viewer.name,
        accountEmail: data.data.viewer.email,
      });
      return { success: true, message: `Connected to Linear as ${data.data.viewer.name}` };
    }

    if (pluginId === 'trello') {
      const { apiKey, oauthToken } = parseTrelloCredentials(token);
      if (!apiKey || !oauthToken) {
        return { success: false, message: 'Trello requires "apiKey:token" (or server TRELLO_API_KEY).' };
      }
      const res = await fetch(
        `https://api.trello.com/1/members/me?key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(oauthToken)}`
      );
      if (!res.ok) return { success: false, message: `Trello API error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, { accountName: data.username || data.fullName });
      return { success: true, message: `Connected to Trello as @${data.username || data.fullName}` };
    }

    if (pluginId === 'jira') {
      const jira = parseJiraAuth(token, creds?.metadata);
      if (jira.mode === 'bearer' && !jira.baseUrl) {
        const accRes = await fetch('https://api.atlassian.com/oauth/token/accessible-resources', {
          headers: { Authorization: jira.authHeader, Accept: 'application/json' },
        });
        if (!accRes.ok) return { success: false, message: `Jira OAuth verify error (${accRes.status})` };
        const sites = (await accRes.json()) as any[];
        const firstSite = sites?.[0];
        if (!firstSite?.id) return { success: false, message: 'No accessible Jira Cloud sites found.' };
        savePluginCredentials(userId, pluginId, {
          accountName: firstSite.name,
          metadata: { cloudId: firstSite.id, siteUrl: firstSite.url },
        });
        return { success: true, message: `Connected to Jira site ${firstSite.name}` };
      }
      if (!jira.baseUrl) {
        return { success: false, message: 'Jira site URL is required (e.g. https://your-team.atlassian.net).' };
      }
      await assertSafePublicUrl(jira.baseUrl);
      const res = await safeFetch(`${jira.baseUrl}/rest/api/3/myself`, {
        headers: { Authorization: jira.authHeader, Accept: 'application/json' },
        timeoutMs: 10_000,
      });
      if (!res.ok) return { success: false, message: `Jira API error (${res.status})` };
      const data = (await res.json()) as any;
      savePluginCredentials(userId, pluginId, {
        accountName: data.displayName,
        accountEmail: data.emailAddress,
      });
      return { success: true, message: `Connected to Jira as ${data.displayName}` };
    }

    if (pluginId === 'custom_api') {
      const customEndpoint = creds?.metadata?.endpointUrl || process.env.CUSTOM_PLUGIN_ENDPOINT;
      if (!customEndpoint) {
        return { success: false, message: 'Custom endpoint URL is required.' };
      }
      await assertSafePublicUrl(customEndpoint);
      return { success: true, message: `Custom API endpoint verified (${new URL(customEndpoint).hostname})` };
    }

    return { success: false, message: `Health check not implemented for ${pluginId}` };
  } catch (err: any) {
    return { success: false, message: err.message || 'Connection test failed' };
  }
}

const TOOL_REQUIRED_SCOPE: Record<string, string> = {};
for (const plugin of OFFICIAL_PLUGINS) {
  for (const perm of plugin.permissions) {
    for (const toolId of perm.requiredFor) {
      TOOL_REQUIRED_SCOPE[toolId] = perm.id;
    }
  }
}

export async function executePluginToolOnBackend(
  userId: string,
  pluginId: string,
  toolName: string,
  args: Record<string, any>
): Promise<{ success: boolean; data?: any; error?: string }> {
  await hydrateUserPluginsFromStore(userId);
  const creds = getPluginCredentials(userId, pluginId);
  const token = await ensureFreshAccessToken(userId, pluginId);

  const normalizedToolId = toolName.replace(/\./g, '_');
  const requiredScope = TOOL_REQUIRED_SCOPE[toolName] || TOOL_REQUIRED_SCOPE[normalizedToolId];
  if (requiredScope && creds) {
    const granted = creds.grantedPermissions || [];
    const hasScope =
      granted.includes('*') || granted.includes('workspace:all') || granted.includes(requiredScope);
    if (!hasScope) {
      return {
        success: false,
        error: `Permission denied: "${requiredScope}" scope has not been granted for ${pluginId}.`,
      };
    }
  }

  try {
    // 1. GITHUB TOOLS
    if (pluginId === 'github') {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'Adi-AI-App',
      };
      if (token && token !== 'public_access') {
        headers['Authorization'] = `Bearer ${token}`;
      }

      if (toolName === 'github_searchRepositories') {
        const query = encodeURIComponent(args.query || '');
        const perPage = Math.min(args.per_page || 5, 10);
        const sort = args.sort ? `&sort=${encodeURIComponent(args.sort)}` : '';
        const url = `https://api.github.com/search/repositories?q=${query}&per_page=${perPage}${sort}`;
        const res = await fetch(url, { headers });
        if (res.status === 403 || res.status === 429) {
          return {
            success: false,
            error:
              'GitHub API rate limit reached for unauthenticated search. Connect a GitHub Personal Access Token in Settings -> Plugins.',
          };
        }
        if (!res.ok) throw new Error(`GitHub error (${res.status}): ${await res.text()}`);
        const json = (await res.json()) as any;
        const items = (json.items || []).map((repo: any) => ({
          full_name: repo.full_name,
          name: repo.name,
          description: repo.description,
          stars: repo.stargazers_count,
          forks: repo.forks_count,
          url: repo.html_url,
          language: repo.language,
          updated_at: repo.updated_at,
        }));
        return { success: true, data: { total_count: json.total_count, repositories: items } };
      }

      if (toolName === 'github_getRepository') {
        const url = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(args.repo)}`;
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`GitHub repo error (${res.status})`);
        const repo = (await res.json()) as any;
        return {
          success: true,
          data: {
            full_name: repo.full_name,
            description: repo.description,
            stars: repo.stargazers_count,
            forks: repo.forks_count,
            open_issues: repo.open_issues_count,
            default_branch: repo.default_branch,
            url: repo.html_url,
            topics: repo.topics,
          },
        };
      }

      if (toolName === 'github_listIssues') {
        const state = args.state || 'open';
        const url = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(args.repo)}/issues?state=${encodeURIComponent(state)}&per_page=10`;
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`GitHub issues error (${res.status})`);
        const list = (await res.json()) as any[];
        const issues = (list || []).map((i: any) => ({
          number: i.number,
          title: i.title,
          state: i.state,
          user: i.user?.login,
          comments: i.comments,
          url: i.html_url,
          created_at: i.created_at,
        }));
        return { success: true, data: { issues } };
      }

      if (toolName === 'github_getFileContent') {
        const branch = args.branch ? `?ref=${encodeURIComponent(args.branch)}` : '';
        const encodedPath = String(args.path || '')
          .split('/')
          .filter(Boolean)
          .map((seg) => encodeURIComponent(seg))
          .join('/');
        const url = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(args.repo)}/contents/${encodedPath}${branch}`;
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`Could not get file (${res.status})`);
        const file = (await res.json()) as any;
        let content = '';
        if (file.content && file.encoding === 'base64') {
          content = Buffer.from(file.content, 'base64').toString('utf8');
        }
        return { success: true, data: { name: file.name, path: file.path, size: file.size, content } };
      }

      if (toolName === 'github_createIssue') {
        if (!token || token === 'public_access') throw new Error('Authentication required to create GitHub issues.');
        const url = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(args.repo)}/issues`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: args.title, body: args.body, labels: args.labels }),
        });
        if (!res.ok) throw new Error(`Failed to create issue (${res.status}): ${await res.text()}`);
        const issue = (await res.json()) as any;
        return { success: true, data: { number: issue.number, title: issue.title, url: issue.html_url } };
      }
    }

    // 2. GMAIL TOOLS
    if (pluginId === 'gmail') {
      if (!token) throw new Error('Gmail authentication token required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'gmail_searchEmails' || toolName === 'gmail.searchEmails') {
        const q = encodeURIComponent(args.query || '');
        const maxResults = Math.min(args.maxResults || 5, 10);
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=${maxResults}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Gmail API error (${res.status}): ${await res.text()}`);
        const json = (await res.json()) as any;
        const msgIds = (json.messages || []).map((m: any) => m.id);
        const details = await Promise.all(
          msgIds.map(async (id: string) => {
            const detailRes = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata`,
              { headers }
            );
            if (!detailRes.ok) return { id, snippet: '' };
            const mData = (await detailRes.json()) as any;
            const headersList = mData.payload?.headers || [];
            const getHeader = (name: string) =>
              headersList.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
            return {
              id: mData.id,
              threadId: mData.threadId,
              snippet: mData.snippet,
              subject: getHeader('Subject'),
              from: getHeader('From'),
              date: getHeader('Date'),
            };
          })
        );
        return { success: true, data: { messages: details } };
      }

      if (toolName === 'gmail_getEmail' || toolName === 'gmail.getEmail' || toolName === 'gmail_getEmailThread') {
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(args.messageId)}?format=full`,
          { headers }
        );
        if (!res.ok) throw new Error(`Could not fetch message (${res.status})`);
        const m = (await res.json()) as any;
        let bodyText = '';
        if (m.payload?.body?.data) {
          bodyText = Buffer.from(m.payload.body.data, 'base64url').toString('utf8');
        } else if (m.payload?.parts) {
          const textPart = m.payload.parts.find((p: any) => p.mimeType === 'text/plain') || m.payload.parts[0];
          if (textPart?.body?.data) {
            bodyText = Buffer.from(textPart.body.data, 'base64url').toString('utf8');
          }
        }
        const headersList = m.payload?.headers || [];
        const getHeader = (name: string) =>
          headersList.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
        return {
          success: true,
          data: {
            id: m.id,
            threadId: m.threadId,
            snippet: m.snippet,
            subject: getHeader('Subject'),
            from: getHeader('From'),
            to: getHeader('To'),
            date: getHeader('Date'),
            bodyText: bodyText ? bodyText.substring(0, 4000) : m.snippet,
          },
        };
      }

      if (toolName === 'gmail_listThreads' || toolName === 'gmail.listThreads') {
        const q = args.query ? `?q=${encodeURIComponent(args.query)}` : '';
        const maxResults = Math.min(args.maxResults || 5, 10);
        const sep = q ? '&' : '?';
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/threads${q}${sep}maxResults=${maxResults}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Gmail threads error (${res.status})`);
        const json = (await res.json()) as any;
        return { success: true, data: { threads: json.threads || [] } };
      }

      if (toolName === 'gmail_createDraft' || toolName === 'gmail.createDraft') {
        const rawEmail = [`To: ${args.to}`, `Subject: ${args.subject}`, '', args.body].join('\r\n');
        const encoded = Buffer.from(rawEmail).toString('base64url');
        const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { raw: encoded } }),
        });
        if (!res.ok) throw new Error(`Draft creation failed (${res.status})`);
        const draft = (await res.json()) as any;
        return { success: true, data: { draftId: draft.id, status: 'Draft created successfully in Gmail' } };
      }

      if (toolName === 'gmail_sendEmail' || toolName === 'gmail.sendEmail') {
        const rawEmail = [`To: ${args.to}`, `Subject: ${args.subject}`, '', args.body].join('\r\n');
        const encoded = Buffer.from(rawEmail).toString('base64url');
        const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ raw: encoded }),
        });
        if (!res.ok) throw new Error(`Email sending failed (${res.status})`);
        const sent = (await res.json()) as any;
        return { success: true, data: { messageId: sent.id, status: 'Email sent successfully via Gmail' } };
      }
    }

    // 3. GOOGLE DRIVE TOOLS
    if (pluginId === 'google_drive') {
      if (!token) throw new Error('Google Drive connection required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'drive_searchFiles' || toolName === 'drive.searchFiles') {
        const parts: string[] = ['trashed = false'];
        if (args.query) {
          const sanitized = String(args.query).replace(/'/g, "\\'");
          parts.push(`(name contains '${sanitized}' or fullText contains '${sanitized}')`);
        }
        if (args.mimeType) parts.push(`mimeType = '${args.mimeType}'`);
        const q = encodeURIComponent(parts.join(' and '));
        const res = await fetch(
          `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${args.pageSize || 10}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)`,
          { headers }
        );
        if (!res.ok) throw new Error(`Google Drive API error (${res.status})`);
        const json = (await res.json()) as any;
        return { success: true, data: { files: json.files || [] } };
      }

      if (toolName === 'drive_getFile' || toolName === 'drive.getFile') {
        const res = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?fields=id,name,mimeType,size,modifiedTime,createdTime,webViewLink,owners,description`,
          { headers }
        );
        if (!res.ok) throw new Error(`Google Drive getFile error (${res.status})`);
        return { success: true, data: await res.json() };
      }

      if (toolName === 'drive_listFiles' || toolName === 'drive.listFiles') {
        const pageSize = Math.min(args.pageSize || 10, 25);
        const res = await fetch(
          `https://www.googleapis.com/drive/v3/files?pageSize=${pageSize}&orderBy=modifiedTime%20desc&q=trashed%20%3D%20false&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)`,
          { headers }
        );
        if (!res.ok) throw new Error(`Google Drive listFiles error (${res.status})`);
        const json = (await res.json()) as any;
        return { success: true, data: { files: json.files || [] } };
      }

      if (toolName === 'drive_downloadFile' || toolName === 'drive.downloadFile') {
        const metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?fields=id,name,mimeType`,
          { headers }
        );
        if (!metaRes.ok) throw new Error(`Could not access file metadata (${metaRes.status})`);
        const meta = (await metaRes.json()) as any;
        let content = '';
        if (meta.mimeType?.includes('google-apps.spreadsheet')) {
          const expRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}/export?mimeType=text/csv`,
            { headers }
          );
          if (!expRes.ok) throw new Error(`Could not export spreadsheet (${expRes.status})`);
          content = await expRes.text();
        } else if (meta.mimeType?.includes('google-apps.document')) {
          const expRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}/export?mimeType=text/plain`,
            { headers }
          );
          if (!expRes.ok) throw new Error(`Could not export document (${expRes.status})`);
          content = await expRes.text();
        } else {
          const dlRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?alt=media`,
            { headers }
          );
          if (!dlRes.ok) throw new Error(`Could not download file (${dlRes.status})`);
          content = await dlRes.text();
        }
        return {
          success: true,
          data: {
            id: meta.id,
            name: meta.name,
            mimeType: meta.mimeType,
            content: content.length > 5000 ? content.substring(0, 5000) + '\n...[content truncated]' : content,
          },
        };
      }

      if (
        toolName === 'drive_uploadFile' ||
        toolName === 'drive.uploadFile' ||
        toolName === 'drive_createFile' ||
        toolName === 'drive.createFile'
      ) {
        const metadata = { name: args.name || 'Untitled Document', mimeType: args.mimeType || 'text/plain' };
        const boundary = '-------AdiDriveBoundary' + Math.random().toString(36).substring(2);
        const delimiter = `\r\n--${boundary}\r\n`;
        const closeDelimiter = `\r\n--${boundary}--`;
        const fileContent = args.contentBase64 ? Buffer.from(args.contentBase64, 'base64') : Buffer.from(args.content || '', 'utf8');
        const head = Buffer.from(
          delimiter +
            'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
            JSON.stringify(metadata) +
            delimiter +
            `Content-Type: ${metadata.mimeType}\r\n\r\n`,
          'utf8'
        );
        const tail = Buffer.from(closeDelimiter, 'utf8');
        const multipartBody = Buffer.concat([head, fileContent, tail]);

        const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: multipartBody,
        });
        if (!res.ok) throw new Error(`Google Drive upload failed (${res.status}): ${await res.text()}`);
        const created = (await res.json()) as any;
        return {
          success: true,
          data: {
            id: created.id,
            name: created.name,
            mimeType: created.mimeType,
            webViewLink: created.webViewLink,
            status: 'File created successfully in Google Drive',
          },
        };
      }
    }

    // 4. GOOGLE SHEETS TOOLS
    if (pluginId === 'google_sheets') {
      if (!token) throw new Error('Google Sheets connection required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'sheets_createSpreadsheet' || toolName === 'sheets.createSpreadsheet') {
        const title = String(args.title || 'Adi AI Spreadsheet').trim();
        const sheetTitle = String(args.sheetTitle || 'Sheet1').trim() || 'Sheet1';
        const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ properties: { title }, sheets: [{ properties: { title: sheetTitle } }] }),
        });
        if (!createRes.ok) throw new Error(`Google Sheets create error (${createRes.status})`);
        const created = (await createRes.json()) as any;
        const spreadsheetId = created.spreadsheetId;
        let updatedRows = 0;

        if (spreadsheetId && Array.isArray(args.rows) && args.rows.length > 0) {
          const safeRows = args.rows.map((r: any) =>
            Array.isArray(r) ? r.map((c: any) => (c == null ? '' : String(c))) : [String(r ?? '')]
          );
          const range = `${sheetTitle}!A1`;
          const writeRes = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
            {
              method: 'PUT',
              headers: { ...headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({ range, values: safeRows }),
            }
          );
          if (writeRes.ok) {
            const writeJson = (await writeRes.json()) as any;
            updatedRows = Number(writeJson.updatedRows || safeRows.length);
          }
        }
        return {
          success: true,
          data: {
            spreadsheetId,
            title: created.properties?.title || title,
            spreadsheetUrl: created.spreadsheetUrl,
            sheetTitle,
            populatedRows: updatedRows,
          },
        };
      }

      if (toolName === 'sheets_getSpreadsheet' || toolName === 'sheets.getSpreadsheet') {
        const res = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}?includeGridData=false`,
          { headers }
        );
        if (!res.ok) throw new Error(`Google Sheets API error (${res.status})`);
        const data = (await res.json()) as any;
        const sheets = (data.sheets || []).map((s: any) => ({
          sheetId: s.properties?.sheetId,
          title: s.properties?.title,
          rowCount: s.properties?.gridProperties?.rowCount,
          columnCount: s.properties?.gridProperties?.columnCount,
        }));
        return { success: true, data: { spreadsheetId: data.spreadsheetId, title: data.properties?.title, sheets } };
      }

      if (toolName === 'sheets_readRange' || toolName === 'sheets.readRange') {
        const res = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}/values/${encodeURIComponent(args.range)}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Google Sheets readRange error (${res.status})`);
        const data = (await res.json()) as any;
        return { success: true, data: { range: data.range, values: data.values || [] } };
      }

      if (toolName === 'sheets_writeRange' || toolName === 'sheets.writeRange') {
        const values = Array.isArray(args.values) ? args.values : [[args.values]];
        const res = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}/values/${encodeURIComponent(args.range)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ range: args.range, values }),
          }
        );
        if (!res.ok) throw new Error(`Google Sheets writeRange error (${res.status})`);
        const result = (await res.json()) as any;
        return {
          success: true,
          data: { updatedRange: result.updatedRange, updatedRows: result.updatedRows, updatedCells: result.updatedCells },
        };
      }

      if (toolName === 'sheets_appendRows' || toolName === 'sheets.appendRows') {
        const values = Array.isArray(args.values) ? args.values : [[args.values]];
        const res = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}/values/${encodeURIComponent(args.range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ values }),
          }
        );
        if (!res.ok) throw new Error(`Google Sheets appendRows error (${res.status})`);
        const result = (await res.json()) as any;
        return {
          success: true,
          data: { updatedRange: result.updates?.updatedRange, updatedRows: result.updates?.updatedRows },
        };
      }
    }

    // 5. GOOGLE DOCS TOOLS
    if (pluginId === 'google_docs') {
      if (!token) throw new Error('Google Docs connection required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'docs_getDocument' || toolName === 'docs.getDocument') {
        const res = await fetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.documentId)}`, {
          headers,
        });
        if (!res.ok) throw new Error(`Google Docs error (${res.status})`);
        const doc = (await res.json()) as any;
        return { success: true, data: { documentId: doc.documentId, title: doc.title, revisionId: doc.revisionId } };
      }

      if (toolName === 'docs_readDocument' || toolName === 'docs.readDocument') {
        const res = await fetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.documentId)}`, {
          headers,
        });
        if (!res.ok) throw new Error(`Google Docs read error (${res.status})`);
        const doc = (await res.json()) as any;
        let textContent = '';
        for (const item of doc.body?.content || []) {
          for (const el of item.paragraph?.elements || []) {
            if (el.textRun?.content) textContent += el.textRun.content;
          }
        }
        return {
          success: true,
          data: {
            documentId: doc.documentId,
            title: doc.title,
            content: textContent
              ? textContent.length > 5000
                ? textContent.substring(0, 5000) + '\n...[content truncated]'
                : textContent
              : '(Empty document)',
          },
        };
      }

      if (toolName === 'docs_createDocument' || toolName === 'docs.createDocument') {
        const res = await fetch('https://docs.googleapis.com/v1/documents', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: args.title || 'Untitled Document' }),
        });
        if (!res.ok) throw new Error(`Google Docs create failed (${res.status})`);
        const doc = (await res.json()) as any;
        if (args.content && doc.documentId) {
          await fetch(`https://docs.googleapis.com/v1/documents/${doc.documentId}:batchUpdate`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ requests: [{ insertText: { location: { index: 1 }, text: args.content } }] }),
          }).catch(() => {});
        }
        return { success: true, data: { documentId: doc.documentId, title: doc.title } };
      }

      if (toolName === 'docs_updateDocument' || toolName === 'docs.updateDocument') {
        const res = await fetch(
          `https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.documentId)}:batchUpdate`,
          {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requests: [{ insertText: { endOfSegmentLocation: {}, text: '\n' + (args.text || '') } }],
            }),
          }
        );
        if (!res.ok) throw new Error(`Google Docs update failed (${res.status})`);
        return { success: true, data: { documentId: args.documentId, status: 'Document updated' } };
      }
    }

    // 6. GOOGLE CALENDAR TOOLS
    if (pluginId === 'google_calendar') {
      if (!token) throw new Error('Google Calendar connection required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'calendar_listEvents' || toolName === 'calendar.listEvents') {
        const timeMin = encodeURIComponent(args.timeMin || new Date().toISOString());
        const maxResults = args.maxResults || 10;
        const timeMax = args.timeMax ? `&timeMax=${encodeURIComponent(args.timeMax)}` : '';
        const res = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${timeMin}&singleEvents=true&orderBy=startTime&maxResults=${maxResults}${timeMax}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Calendar API error (${res.status})`);
        const json = (await res.json()) as any;
        const events = (json.items || []).map((e: any) => ({
          id: e.id,
          summary: e.summary,
          start: e.start?.dateTime || e.start?.date,
          end: e.end?.dateTime || e.end?.date,
          htmlLink: e.htmlLink,
          description: e.description,
          attendees: (e.attendees || []).map((a: any) => a.email),
        }));
        return { success: true, data: { events } };
      }

      if (toolName === 'calendar_getEvent' || toolName === 'calendar.getEvent') {
        const res = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(args.eventId)}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Calendar getEvent error (${res.status})`);
        const e = (await res.json()) as any;
        return {
          success: true,
          data: {
            id: e.id,
            summary: e.summary,
            description: e.description,
            start: e.start?.dateTime || e.start?.date,
            end: e.end?.dateTime || e.end?.date,
            htmlLink: e.htmlLink,
          },
        };
      }

      if (toolName === 'calendar_createEvent' || toolName === 'calendar.createEvent') {
        const body: any = {
          summary: args.summary,
          description: args.description,
          start: { dateTime: args.startIso },
          end: { dateTime: args.endIso },
        };
        if (Array.isArray(args.attendees)) body.attendees = args.attendees.map((email: string) => ({ email }));
        const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`Could not schedule event (${res.status})`);
        const ev = (await res.json()) as any;
        return { success: true, data: { eventId: ev.id, summary: ev.summary, htmlLink: ev.htmlLink } };
      }

      if (toolName === 'calendar_updateEvent' || toolName === 'calendar.updateEvent') {
        const patchBody: any = {};
        if (args.summary) patchBody.summary = args.summary;
        if (args.description) patchBody.description = args.description;
        if (args.startIso) patchBody.start = { dateTime: args.startIso };
        if (args.endIso) patchBody.end = { dateTime: args.endIso };
        const res = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(args.eventId)}`,
          {
            method: 'PATCH',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(patchBody),
          }
        );
        if (!res.ok) throw new Error(`Calendar updateEvent error (${res.status})`);
        const ev = (await res.json()) as any;
        return { success: true, data: { eventId: ev.id, summary: ev.summary } };
      }

      if (toolName === 'calendar_deleteEvent' || toolName === 'calendar.deleteEvent') {
        const res = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(args.eventId)}`,
          { method: 'DELETE', headers }
        );
        if (!res.ok) throw new Error(`Calendar deleteEvent error (${res.status})`);
        return { success: true, data: { eventId: args.eventId, status: 'Event deleted' } };
      }
    }

    // 7. SLACK TOOLS
    if (pluginId === 'slack') {
      if (!token) throw new Error('Slack connection required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'slack_searchMessages') {
        const res = await fetch(
          `https://slack.com/api/search.messages?query=${encodeURIComponent(args.query)}&count=${args.count || 5}`,
          { headers }
        );
        const json = (await res.json()) as any;
        if (!json.ok) throw new Error(`Slack API error: ${json.error}`);
        return { success: true, data: { messages: json.messages?.matches || [] } };
      }

      if (toolName === 'slack_listChannels') {
        const types = encodeURIComponent(args.types || 'public_channel');
        const res = await fetch(`https://slack.com/api/conversations.list?types=${types}&limit=50`, { headers });
        const json = (await res.json()) as any;
        if (!json.ok) throw new Error(`Slack channels error: ${json.error}`);
        const channels = (json.channels || []).map((c: any) => ({
          id: c.id,
          name: c.name,
          is_private: c.is_private,
          num_members: c.num_members,
        }));
        return { success: true, data: { channels } };
      }

      if (toolName === 'slack_postMessage') {
        const res = await fetch('https://slack.com/api/chat.postMessage', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel: args.channel, text: args.text }),
        });
        const json = (await res.json()) as any;
        if (!json.ok) throw new Error(`Slack post failed: ${json.error}`);
        return { success: true, data: { ts: json.ts, channel: json.channel, status: 'Message sent to Slack' } };
      }
    }

    // 8. NOTION TOOLS
    if (pluginId === 'notion') {
      if (!token) throw new Error('Notion integration token required.');
      const headers = {
        Authorization: `Bearer ${token}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      };

      if (toolName === 'notion_search') {
        const body: any = { query: args.query, page_size: 10 };
        if (args.filter === 'page' || args.filter === 'database') {
          body.filter = { value: args.filter, property: 'object' };
        }
        const res = await fetch('https://api.notion.com/v1/search', {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`Notion search failed (${res.status})`);
        const json = (await res.json()) as any;
        const results = (json.results || []).map((r: any) => ({
          id: r.id,
          object: r.object,
          url: r.url,
          title:
            r.properties?.title?.title?.[0]?.plain_text ||
            r.properties?.Name?.title?.[0]?.plain_text ||
            r.title?.[0]?.plain_text ||
            'Untitled',
        }));
        return { success: true, data: { results } };
      }

      if (toolName === 'notion_getPage') {
        const [pageRes, blocksRes] = await Promise.all([
          fetch(`https://api.notion.com/v1/pages/${encodeURIComponent(args.pageId)}`, { headers }),
          fetch(`https://api.notion.com/v1/blocks/${encodeURIComponent(args.pageId)}/children?page_size=50`, {
            headers,
          }),
        ]);
        if (!pageRes.ok) throw new Error(`Notion page error (${pageRes.status})`);
        const page = (await pageRes.json()) as any;
        const blocks = blocksRes.ok ? ((await blocksRes.json()) as any) : { results: [] };
        const textLines = (blocks.results || [])
          .map((b: any) => {
            const rich = b[b.type]?.rich_text || [];
            return rich.map((r: any) => r.plain_text).join('');
          })
          .filter(Boolean);
        return { success: true, data: { id: page.id, url: page.url, content: textLines.join('\n') } };
      }

      if (toolName === 'notion_createPage') {
        const res = await fetch('https://api.notion.com/v1/pages', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            parent: { page_id: args.parentPageId },
            properties: {
              title: { title: [{ text: { content: String(args.title || 'Untitled') } }] },
            },
            children: args.markdownContent
              ? [
                  {
                    object: 'block',
                    type: 'paragraph',
                    paragraph: { rich_text: [{ type: 'text', text: { content: String(args.markdownContent) } }] },
                  },
                ]
              : [],
          }),
        });
        if (!res.ok) throw new Error(`Notion createPage error (${res.status}): ${await res.text()}`);
        const page = (await res.json()) as any;
        return { success: true, data: { id: page.id, url: page.url } };
      }
    }

    // 9. DROPBOX TOOLS
    if (pluginId === 'dropbox') {
      if (!token) throw new Error('Dropbox connection required.');
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

      if (toolName === 'dropbox_searchFiles') {
        const res = await fetch('https://api.dropboxapi.com/2/files/search_v2', {
          method: 'POST',
          headers,
          body: JSON.stringify({ query: args.query, options: { max_results: 15 } }),
        });
        if (!res.ok) throw new Error(`Dropbox search error (${res.status})`);
        const json = (await res.json()) as any;
        const matches = (json.matches || []).map((m: any) => {
          const md = m.metadata?.metadata || {};
          return { id: md.id, name: md.name, path: md.path_display, tag: md['.tag'], size: md.size };
        });
        return { success: true, data: { files: matches } };
      }

      if (toolName === 'dropbox_listFolder') {
        const res = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: args.path || '' }),
        });
        if (!res.ok) throw new Error(`Dropbox list_folder error (${res.status})`);
        const json = (await res.json()) as any;
        const entries = (json.entries || []).map((e: any) => ({
          id: e.id,
          name: e.name,
          path: e.path_display,
          tag: e['.tag'],
          size: e.size,
        }));
        return { success: true, data: { entries } };
      }
    }

    // 10. MICROSOFT OUTLOOK
    if (pluginId === 'outlook') {
      if (!token) throw new Error('Outlook connection required.');
      if (toolName === 'outlook_searchEmails') {
        const res = await fetch(
          `https://graph.microsoft.com/v1.0/me/messages?$search="${encodeURIComponent(args.query)}"&$top=10&$select=id,subject,from,receivedDateTime,bodyPreview`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) throw new Error(`Outlook Graph API error (${res.status})`);
        const json = (await res.json()) as any;
        return { success: true, data: { messages: json.value || [] } };
      }
    }

    // 11. MICROSOFT ONEDRIVE
    if (pluginId === 'onedrive') {
      if (!token) throw new Error('OneDrive connection required.');
      if (toolName === 'onedrive_searchFiles') {
        const res = await fetch(
          `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(args.query)}')?$top=15`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) throw new Error(`OneDrive Graph API error (${res.status})`);
        const json = (await res.json()) as any;
        const files = (json.value || []).map((f: any) => ({
          id: f.id,
          name: f.name,
          size: f.size,
          webUrl: f.webUrl,
          lastModifiedDateTime: f.lastModifiedDateTime,
        }));
        return { success: true, data: { files } };
      }
    }

    // 12. DISCORD
    if (pluginId === 'discord') {
      if (!token) throw new Error('Discord bot token required.');
      const authHeader = token.startsWith('Bot ') || token.startsWith('Bearer ') ? token : `Bot ${token}`;
      const headers = { Authorization: authHeader, 'Content-Type': 'application/json' };

      if (toolName === 'discord_getChannelMessages') {
        const limit = Math.min(Math.max(Number(args.limit || 10), 1), 20);
        const res = await fetch(
          `https://discord.com/api/v10/channels/${encodeURIComponent(args.channelId)}/messages?limit=${limit}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Discord read error (${res.status})`);
        const msgs = (await res.json()) as any[];
        return {
          success: true,
          data: {
            messages: msgs.map((m) => ({
              id: m.id,
              author: m.author?.username,
              content: m.content,
              timestamp: m.timestamp,
            })),
          },
        };
      }

      if (toolName === 'discord_postMessage') {
        const res = await fetch(
          `https://discord.com/api/v10/channels/${encodeURIComponent(args.channelId)}/messages`,
          { method: 'POST', headers, body: JSON.stringify({ content: args.content }) }
        );
        if (!res.ok) throw new Error(`Discord send error (${res.status})`);
        const msg = (await res.json()) as any;
        return { success: true, data: { id: msg.id, channel_id: msg.channel_id } };
      }
    }

    // 13. CANVA
    if (pluginId === 'canva') {
      if (!token) throw new Error('Canva connection required.');
      if (toolName === 'canva_searchTemplates') {
        const q = encodeURIComponent(args.query || '');
        const res = await fetch(`https://api.canva.com/rest/v1/designs?query=${q}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`Canva API error (${res.status})`);
        const json = (await res.json()) as any;
        return { success: true, data: { items: json.items || [] } };
      }
    }

    // 14. VERCEL
    if (pluginId === 'vercel') {
      if (!token) throw new Error('Vercel access token required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'vercel_listProjects') {
        const qs = new URLSearchParams({ limit: String(Math.min(Number(args.limit || 10), 20)) });
        if (args.teamId) qs.set('teamId', String(args.teamId));
        const res = await fetch(`https://api.vercel.com/v9/projects?${qs.toString()}`, { headers });
        if (!res.ok) throw new Error(`Vercel API error (${res.status})`);
        const json = (await res.json()) as any;
        const projects = (json.projects || []).map((p: any) => ({
          id: p.id,
          name: p.name,
          framework: p.framework,
          updatedAt: p.updatedAt,
        }));
        return { success: true, data: { projects } };
      }

      if (toolName === 'vercel_listDeployments') {
        const qs = new URLSearchParams({ limit: String(Math.min(Number(args.limit || 10), 20)) });
        if (args.projectId) qs.set('projectId', String(args.projectId));
        const res = await fetch(`https://api.vercel.com/v6/deployments?${qs.toString()}`, { headers });
        if (!res.ok) throw new Error(`Vercel deployments error (${res.status})`);
        const json = (await res.json()) as any;
        const deployments = (json.deployments || []).map((d: any) => ({
          uid: d.uid,
          name: d.name,
          url: d.url,
          state: d.state,
          target: d.target,
          created: d.created,
        }));
        return { success: true, data: { deployments } };
      }

      if (toolName === 'vercel_getDeployment') {
        const res = await fetch(
          `https://api.vercel.com/v13/deployments/${encodeURIComponent(args.deploymentId)}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Vercel getDeployment error (${res.status})`);
        const d = (await res.json()) as any;
        return {
          success: true,
          data: { id: d.id, name: d.name, url: d.url, readyState: d.readyState, target: d.target, createdAt: d.createdAt },
        };
      }
    }

    // 15. SUPABASE
    if (pluginId === 'supabase') {
      if (!token) throw new Error('Supabase Personal Access Token required.');
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

      if (toolName === 'supabase_listProjects') {
        const res = await fetch('https://api.supabase.com/v1/projects', { headers });
        if (!res.ok) throw new Error(`Supabase API error (${res.status})`);
        return { success: true, data: { projects: await res.json() } };
      }

      if (toolName === 'supabase_getProject') {
        const res = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(args.projectRef)}`, {
          headers,
        });
        if (!res.ok) throw new Error(`Supabase getProject error (${res.status})`);
        return { success: true, data: await res.json() };
      }

      if (toolName === 'supabase_runSql') {
        const res = await fetch(
          `https://api.supabase.com/v1/projects/${encodeURIComponent(args.projectRef)}/database/query`,
          { method: 'POST', headers, body: JSON.stringify({ query: args.query }) }
        );
        if (!res.ok) throw new Error(`Supabase SQL error (${res.status}): ${await res.text()}`);
        return { success: true, data: { rows: await res.json() } };
      }
    }

    // 16. FIREBASE
    if (pluginId === 'firebase') {
      if (!token) throw new Error('Firebase access token required.');
      const headers = { Authorization: `Bearer ${token}` };

      if (toolName === 'firebase_listProjects') {
        const res = await fetch(
          `https://firebase.googleapis.com/v1beta1/projects?pageSize=${Math.min(Number(args.pageSize || 10), 25)}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Firebase API error (${res.status})`);
        return { success: true, data: await res.json() };
      }

      if (toolName === 'firebase_listWebApps') {
        const res = await fetch(
          `https://firebase.googleapis.com/v1beta1/projects/${encodeURIComponent(args.projectId)}/webApps`,
          { headers }
        );
        if (!res.ok) throw new Error(`Firebase webApps error (${res.status})`);
        return { success: true, data: await res.json() };
      }

      if (toolName === 'firebase_getHostingSites') {
        const res = await fetch(
          `https://firebasehosting.googleapis.com/v1beta1/projects/${encodeURIComponent(args.projectId)}/sites`,
          { headers }
        );
        if (!res.ok) throw new Error(`Firebase hosting error (${res.status})`);
        return { success: true, data: await res.json() };
      }
    }

    // 17. CLOUDFLARE
    if (pluginId === 'cloudflare') {
      if (!token) throw new Error('Cloudflare API token required.');
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

      if (toolName === 'cloudflare_listZones') {
        const res = await fetch(
          `https://api.cloudflare.com/client/v4/zones?per_page=${Math.min(Number(args.perPage || 20), 50)}`,
          { headers }
        );
        const json = (await res.json()) as any;
        if (!res.ok || !json.success) throw new Error(`Cloudflare API error (${res.status})`);
        const zones = (json.result || []).map((z: any) => ({
          id: z.id,
          name: z.name,
          status: z.status,
          name_servers: z.name_servers,
        }));
        return { success: true, data: { zones } };
      }

      if (toolName === 'cloudflare_listDnsRecords') {
        const res = await fetch(
          `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(args.zoneId)}/dns_records?per_page=50`,
          { headers }
        );
        const json = (await res.json()) as any;
        if (!res.ok || !json.success) throw new Error(`Cloudflare DNS error (${res.status})`);
        return { success: true, data: { records: json.result || [] } };
      }

      if (toolName === 'cloudflare_purgeCache') {
        const body = Array.isArray(args.files) && args.files.length > 0 ? { files: args.files } : { purge_everything: true };
        const res = await fetch(
          `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(args.zoneId)}/purge_cache`,
          { method: 'POST', headers, body: JSON.stringify(body) }
        );
        const json = (await res.json()) as any;
        if (!res.ok || !json.success) throw new Error(`Cloudflare purge error (${res.status})`);
        return { success: true, data: { purged: true, result: json.result } };
      }
    }

    // 18. LINEAR
    if (pluginId === 'linear') {
      if (!token) throw new Error('Linear credentials required.');
      const authHeader = token.startsWith('lin_api_') || token.startsWith('Bearer ') ? token : `Bearer ${token}`;
      const gql = async (query: string, variables?: Record<string, any>) => {
        const res = await fetch('https://api.linear.app/graphql', {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, variables }),
        });
        const json = (await res.json()) as any;
        if (!res.ok || json.errors) {
          throw new Error(json.errors?.[0]?.message || `Linear API error (${res.status})`);
        }
        return json.data;
      };

      if (toolName === 'linear_listIssues') {
        const data = await gql(
          `query($first: Int) { issues(first: $first) { nodes { id identifier title priority state { name } url } } }`,
          { first: Math.min(Number(args.limit || 15), 30) }
        );
        return { success: true, data: { issues: data.issues?.nodes || [] } };
      }

      if (toolName === 'linear_listTeams') {
        const data = await gql(`{ teams { nodes { id key name } } }`);
        return { success: true, data: { teams: data.teams?.nodes || [] } };
      }

      if (toolName === 'linear_createIssue') {
        const data = await gql(
          `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier title url } } }`,
          { input: { teamId: args.teamId, title: args.title, description: args.description || '' } }
        );
        return { success: true, data: data.issueCreate };
      }
    }

    // 19. TRELLO
    if (pluginId === 'trello') {
      if (!token) throw new Error('Trello credentials required.');
      const { apiKey, oauthToken } = parseTrelloCredentials(token);
      if (!apiKey || !oauthToken) throw new Error('Trello requires "apiKey:token" (or TRELLO_API_KEY env).');
      const authQs = `key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(oauthToken)}`;

      if (toolName === 'trello_listBoards') {
        const res = await fetch(`https://api.trello.com/1/members/me/boards?${authQs}&fields=id,name,url,closed`);
        if (!res.ok) throw new Error(`Trello API error (${res.status})`);
        return { success: true, data: { boards: await res.json() } };
      }

      if (toolName === 'trello_listCards') {
        const res = await fetch(
          `https://api.trello.com/1/boards/${encodeURIComponent(args.boardId)}/cards?${authQs}&fields=id,name,desc,idList,url`
        );
        if (!res.ok) throw new Error(`Trello cards error (${res.status})`);
        return { success: true, data: { cards: await res.json() } };
      }

      if (toolName === 'trello_createCard') {
        const res = await fetch(
          `https://api.trello.com/1/cards?${authQs}&idList=${encodeURIComponent(args.listId)}&name=${encodeURIComponent(args.name)}&desc=${encodeURIComponent(args.desc || '')}`,
          { method: 'POST' }
        );
        if (!res.ok) throw new Error(`Trello create card error (${res.status})`);
        return { success: true, data: await res.json() };
      }
    }

    // 20. JIRA
    if (pluginId === 'jira') {
      if (!token) throw new Error('Jira credentials required.');
      const jira = parseJiraAuth(token, creds?.metadata);
      const apiBase =
        jira.mode === 'bearer' && jira.cloudId
          ? `https://api.atlassian.com/ex/jira/${encodeURIComponent(jira.cloudId)}`
          : jira.baseUrl;
      if (!apiBase) throw new Error('Jira Cloud site URL or cloudId not configured.');
      await assertSafePublicUrl(apiBase);

      const headers = {
        Authorization: jira.authHeader,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };

      if (toolName === 'jira_searchIssues') {
        const jql = encodeURIComponent(args.jql || 'ORDER BY updated DESC');
        const maxResults = Math.min(Number(args.maxResults || 10), 25);
        const res = await safeFetch(
          `${apiBase}/rest/api/3/search/jql?jql=${jql}&maxResults=${maxResults}&fields=summary,status,assignee,priority`,
          { headers, timeoutMs: 15_000 }
        );
        if (!res.ok) throw new Error(`Jira search error (${res.status}): ${await res.text()}`);
        return { success: true, data: await res.json() };
      }

      if (toolName === 'jira_getIssue') {
        const res = await safeFetch(
          `${apiBase}/rest/api/3/issue/${encodeURIComponent(args.issueKey)}`,
          { headers, timeoutMs: 15_000 }
        );
        if (!res.ok) throw new Error(`Jira getIssue error (${res.status})`);
        const issue = (await res.json()) as any;
        return {
          success: true,
          data: {
            key: issue.key,
            summary: issue.fields?.summary,
            status: issue.fields?.status?.name,
            assignee: issue.fields?.assignee?.displayName,
            priority: issue.fields?.priority?.name,
          },
        };
      }

      if (toolName === 'jira_createIssue') {
        const res = await safeFetch(`${apiBase}/rest/api/3/issue`, {
          method: 'POST',
          headers,
          timeoutMs: 15_000,
          body: JSON.stringify({
            fields: {
              project: { key: args.projectKey },
              summary: args.summary,
              issuetype: { name: args.issueType || 'Task' },
              ...(args.description
                ? {
                    description: {
                      type: 'doc',
                      version: 1,
                      content: [{ type: 'paragraph', content: [{ type: 'text', text: String(args.description) }] }],
                    },
                  }
                : {}),
            },
          }),
        });
        if (!res.ok) throw new Error(`Jira createIssue error (${res.status}): ${await res.text()}`);
        return { success: true, data: await res.json() };
      }
    }

    // 21. CUSTOM API / MCP
    if (pluginId === 'custom_api') {
      const customEndpoint = creds?.metadata?.endpointUrl || process.env.CUSTOM_PLUGIN_ENDPOINT;
      if (!customEndpoint) {
        return {
          success: false,
          error:
            'Custom plugin endpoint is not configured. Provide an HTTPS endpointUrl in Settings -> Plugins or set CUSTOM_PLUGIN_ENDPOINT.',
        };
      }
      await assertSafePublicUrl(customEndpoint);
      const res = await safeFetch(customEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(args),
        timeoutMs: 15_000,
      });
      if (!res.ok) {
        return { success: false, error: `Custom endpoint error (${res.status}): ${await res.text()}` };
      }
      return { success: true, data: await res.json() };
    }

    return { success: false, error: `Tool ${toolName} for plugin ${pluginId} is not implemented.` };
  } catch (err: any) {
    console.error(`Error executing plugin tool ${toolName}:`, err);
    return { success: false, error: err.message || 'Execution error' };
  }
}
