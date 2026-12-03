import { Router } from 'express';
import { OFFICIAL_PLUGINS } from '../../config/pluginsCatalog.ts';
import {
  checkUserRateLimit,
  requireAuthenticatedCaller,
  resolveCallerIdentity,
} from '../security/firebaseAuth.ts';
import {
  getAllOAuthConfigurationReport,
  getGoogleWorkspaceOAuthConfig,
  resolveOAuthProviderConfig,
} from './oauthConfig.ts';
import {
  issuePersistentOAuthState,
  verifyAndConsumePersistentOAuthState,
} from './persistentOAuthState.ts';
import {
  checkIsPluginConfigured,
  executePluginToolOnBackend,
  getSafePluginStatus,
  hydrateUserPluginsFromStore,
  removePluginCredentialsAsync,
  revokePluginTokenUpstream,
  savePluginCredentialsAsync,
  testPluginConnection,
  updatePluginPermissionsAsync,
} from './pluginBackend.ts';

export interface PluginRoutesOptions {
  authAdmin?: any;
}

export function getGoogleWorkspaceConfig() {
  return getGoogleWorkspaceOAuthConfig();
}

function isSafeHostname(rawHost: string): boolean {
  const cleaned = String(rawHost || '').trim();
  return Boolean(cleaned && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(cleaned) && !cleaned.includes('..'));
}

export function detectServerEnvironment(req: any) {
  const configuredAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '');
  const host = isSafeHostname(rawHost) ? rawHost : 'localhost:3000';
  const rawProto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : req.protocol) || '');
  const proto = rawProto === 'http' || rawProto === 'https'
    ? rawProto
    : host.includes('localhost') || host.includes('127.0.0.1')
    ? 'http'
    : 'https';

  const origin = configuredAppUrl || `${proto}://${host}`;

  let environment: 'development' | 'preview' | 'production' = 'production';
  if (origin.includes('localhost') || origin.includes('127.0.0.1') || origin.includes('-dev-')) {
    environment = 'development';
  } else if (origin.includes('-pre-') || origin.includes('preview')) {
    environment = 'preview';
  }

  return {
    environment,
    host,
    proto,
    origin,
    redirectUri: `${origin}/oauth-callback.html`,
  };
}

export function createPluginRoutes(options: PluginRoutesOptions = {}): Router {
  const router = Router();
  const authAdmin = options.authAdmin;

  // 0. Honest OAuth configuration diagnostic endpoint
  router.get('/api/plugins/config-status', (req, res) => {
    const envInfo = detectServerEnvironment(req);
    const report = getAllOAuthConfigurationReport();
    res.json({
      ...report,
      environment: envInfo.environment,
      redirectUri: envInfo.redirectUri,
    });
  });

  // 1. List all plugins (authenticated callers see their verified statuses; unauthenticated callers see safe public configuration statuses)
  router.get('/api/plugins', async (req, res) => {
    const caller = await resolveCallerIdentity(req, authAdmin);
    if (caller.isAuthenticated && caller.userId) {
      await hydrateUserPluginsFromStore(caller.userId);
    }
    const statuses = OFFICIAL_PLUGINS.map((plugin) => {
      if (caller.isAuthenticated) {
        return {
          ...plugin,
          connection: getSafePluginStatus(caller.userId, plugin.id),
        };
      }
      if (plugin.id === 'github') {
        return {
          ...plugin,
          connection: getSafePluginStatus('public_anonymous', plugin.id),
        };
      }
      const cfg = resolveOAuthProviderConfig(plugin.id);
      const isConfigured = checkIsPluginConfigured(plugin.id);
      return {
        ...plugin,
        connection: {
          pluginId: plugin.id,
          status: isConfigured ? 'not_connected' : 'not_configured',
          grantedPermissions: [],
          isConfigured,
          oauthConfigured: cfg?.oauthConfigured ?? false,
          supportsPat: cfg?.supportsPat ?? false,
          missingEnvVars: cfg?.missingEnvVars ?? [],
        },
      };
    });
    res.json({ plugins: statuses });
  });

  // 1b. Connect plugin with public access (GitHub public read only)
  router.post('/api/plugins/:pluginId/connect-public', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { pluginId } = req.params;
    if (pluginId !== 'github') {
      return res.status(400).json({ error: `Public connection is not supported for ${pluginId}.` });
    }
    try {
      await savePluginCredentialsAsync(caller.userId, pluginId, {
        accessToken: 'public_access',
        accountName: 'GitHub (Public Access)',
        grantedPermissions: ['github:read', 'github:issues:read'],
      });
      return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save plugin connection.' });
    }
  });

  // 1c. Google Workspace Info
  router.get('/api/plugins/workspace/info', (req, res) => {
    const envInfo = detectServerEnvironment(req);
    const wsConfig = getGoogleWorkspaceOAuthConfig();
    res.json({
      isConfigured: wsConfig.isConfigured,
      redirectFlowConfigured: wsConfig.redirectFlowConfigured,
      environment: envInfo.environment,
      origin: envInfo.origin,
      redirectUri: envInfo.redirectUri,
      clientId: wsConfig.clientId,
      authDomain: wsConfig.authDomain,
      projectId: wsConfig.projectId,
      supportedServices: ['google_drive', 'gmail', 'google_sheets', 'google_docs', 'google_calendar'],
      nativeIntegration: true,
    });
  });

  // 2. Generate OAuth Authorization URL with Persistent HMAC State + Single-Use Nonce + PKCE (S256)
  router.get('/api/plugins/:pluginId/auth-url', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { pluginId } = req.params;
    const envInfo = detectServerEnvironment(req);
    const redirectUri = envInfo.redirectUri;
    const cfg = resolveOAuthProviderConfig(pluginId);

    if (!cfg || !cfg.supportsOAuth) {
      return res.status(400).json({ error: `OAuth not supported for plugin ${pluginId}.` });
    }

    if (
      pluginId === 'gmail' ||
      pluginId === 'google_drive' ||
      pluginId === 'google_sheets' ||
      pluginId === 'google_docs' ||
      pluginId === 'google_calendar'
    ) {
      const wsConfig = getGoogleWorkspaceOAuthConfig();
      if (!wsConfig.isConfigured) {
        return res.status(400).json({
          error: `${pluginId.replace('_', ' ')} OAuth is not configured (missing PLUGIN_GOOGLE_CLIENT_ID / GOOGLE_CLIENT_ID).`,
          isConfigured: false,
          missingEnvVars: cfg.missingEnvVars,
        });
      }
      if (req.query.mode !== 'redirect') {
        return res.json({
          useNativeIntegration: true,
          isConfigured: true,
          service: pluginId,
          clientId: wsConfig.clientId,
          authDomain: wsConfig.authDomain,
          message: 'Use client-side Firebase Auth sign-in with Google.',
        });
      }
    }

    if (!cfg.authUrlConfigured) {
      return res.status(400).json({
        error: `${cfg.label} OAuth is not configured (${cfg.missingEnvVars.join(', ')}).`,
        missingEnvVars: cfg.missingEnvVars,
      });
    }

    try {
      const issued = await issuePersistentOAuthState({
        userId: caller.userId,
        pluginId,
        redirectUri,
        usePkce: true,
      });

      if (pluginId === 'github') {
        const scope = encodeURIComponent('repo read:user user:email');
        const url = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(cfg.clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scope}&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri, environment: envInfo.environment });
      }

      if (
        pluginId === 'gmail' ||
        pluginId === 'google_drive' ||
        pluginId === 'google_sheets' ||
        pluginId === 'google_docs' ||
        pluginId === 'google_calendar'
      ) {
        const scopeMap: Record<string, string> = {
          gmail: 'https://www.googleapis.com/auth/gmail.modify',
          google_drive: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly',
          google_sheets: 'https://www.googleapis.com/auth/spreadsheets',
          google_docs: 'https://www.googleapis.com/auth/documents',
          google_calendar: 'https://www.googleapis.com/auth/calendar.events',
        };
        const scopes = [
          'openid',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/userinfo.profile',
          scopeMap[pluginId] || '',
        ]
          .filter(Boolean)
          .join(' ');
        const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(cfg.clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(scopes)}&access_type=offline&prompt=consent&code_challenge=${encodeURIComponent(issued.codeChallenge || '')}&code_challenge_method=S256&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri, environment: envInfo.environment, useNativeIntegration: false });
      }

      if (pluginId === 'slack') {
        const scope = encodeURIComponent('channels:read,chat:write,search:read');
        const url = `https://slack.com/oauth/v2/authorize?client_id=${encodeURIComponent(cfg.clientId)}&scope=${scope}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri });
      }

      if (pluginId === 'notion') {
        const url = `https://api.notion.com/v1/oauth/authorize?client_id=${encodeURIComponent(cfg.clientId)}&response_type=code&owner=user&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri });
      }

      if (pluginId === 'dropbox') {
        const url = `https://www.dropbox.com/oauth2/authorize?client_id=${encodeURIComponent(cfg.clientId)}&response_type=code&token_access_type=offline&code_challenge=${encodeURIComponent(issued.codeChallenge || '')}&code_challenge_method=S256&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri });
      }

      if (pluginId === 'linear') {
        const url = `https://linear.app/oauth/authorize?client_id=${encodeURIComponent(cfg.clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent('read,write,issues:create')}&code_challenge=${encodeURIComponent(issued.codeChallenge || '')}&code_challenge_method=S256&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri });
      }

      if (pluginId === 'jira') {
        const url = `https://auth.atlassian.com/authorize?audience=api.atlassian.com&client_id=${encodeURIComponent(cfg.clientId)}&scope=${encodeURIComponent('read:jira-work write:jira-work read:me offline_access')}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(issued.state)}&response_type=code&prompt=consent`;
        return res.json({ url, redirectUri });
      }

      if (pluginId === 'outlook' || pluginId === 'onedrive') {
        const scope =
          pluginId === 'outlook'
            ? 'offline_access User.Read Mail.Read'
            : 'offline_access User.Read Files.Read';
        const url = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${encodeURIComponent(cfg.clientId)}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scope)}&code_challenge=${encodeURIComponent(issued.codeChallenge || '')}&code_challenge_method=S256&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri });
      }

      if (pluginId === 'canva') {
        const url = `https://www.canva.com/api/oauth/authorize?code_challenge=${encodeURIComponent(issued.codeChallenge || '')}&code_challenge_method=S256&scope=${encodeURIComponent('design:meta:read profile:read')}&response_type=code&client_id=${encodeURIComponent(cfg.clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(issued.state)}`;
        return res.json({ url, redirectUri });
      }

      return res.status(400).json({ error: `OAuth not configured for plugin ${pluginId}.` });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to issue OAuth state.' });
    }
  });

  // 3. Handle OAuth Callback / Code Exchange (strictly verified persistent HMAC state + atomic nonce + PKCE)
  router.post('/api/plugins/:pluginId/callback', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;

    const { pluginId } = req.params;
    const { code, state, redirectUri } = req.body || {};

    if (!code || typeof code !== 'string') {
      return res.status(400).json({ error: 'Missing authorization code' });
    }

    const stateCheck = await verifyAndConsumePersistentOAuthState({
      rawState: String(state || ''),
      expectedUserId: caller.userId,
      expectedPluginId: pluginId,
      expectedRedirectUri: typeof redirectUri === 'string' && redirectUri ? redirectUri : undefined,
    });
    if (!stateCheck.valid) {
      return res.status(403).json({ error: stateCheck.reason || 'Invalid OAuth state.' });
    }

    const effectiveRedirectUri = stateCheck.redirectUri || String(redirectUri || detectServerEnvironment(req).redirectUri);
    const cfg = resolveOAuthProviderConfig(pluginId);

    try {
      if (pluginId === 'github') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'GitHub OAuth server credentials missing.' });
        }
        const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            redirect_uri: effectiveRedirectUri,
          }),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || tokenData.error || 'GitHub did not return an access token.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          grantedPermissions: ['github:read', 'github:issues:read'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (
        pluginId === 'gmail' ||
        pluginId === 'google_drive' ||
        pluginId === 'google_sheets' ||
        pluginId === 'google_docs' ||
        pluginId === 'google_calendar'
      ) {
        if (!cfg?.clientId || !cfg?.clientSecret) {
          return res.status(503).json({ error: 'Google Workspace OAuth server credentials missing (PLUGIN_GOOGLE_CLIENT_ID / PLUGIN_GOOGLE_CLIENT_SECRET).' });
        }
        const form = new URLSearchParams({
          code,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: effectiveRedirectUri,
          grant_type: 'authorization_code',
        });
        if (stateCheck.codeVerifier) form.set('code_verifier', stateCheck.codeVerifier);
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || tokenData.error || 'Google OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : undefined,
          grantedPermissions: [`${pluginId}:read`, `${pluginId}:write`],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'slack') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Slack OAuth server credentials missing.' });
        }
        const tokenRes = await fetch('https://slack.com/api/oauth.v2.access', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            redirect_uri: effectiveRedirectUri,
          }).toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.ok || !tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error || 'Slack OAuth token exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          grantedPermissions: ['slack:read', 'slack:write'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'dropbox') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Dropbox OAuth server credentials missing.' });
        }
        const form = new URLSearchParams({
          code,
          grant_type: 'authorization_code',
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: effectiveRedirectUri,
        });
        if (stateCheck.codeVerifier) form.set('code_verifier', stateCheck.codeVerifier);
        const tokenRes = await fetch('https://api.dropboxapi.com/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || 'Dropbox OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : undefined,
          grantedPermissions: ['dropbox:read'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'notion') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Notion OAuth server credentials missing.' });
        }
        const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, 'utf8').toString('base64');
        const tokenRes = await fetch('https://api.notion.com/v1/oauth/token', {
          method: 'POST',
          headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: effectiveRedirectUri }),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error || 'Notion OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          grantedPermissions: ['notion:read', 'notion:write'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'linear') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Linear OAuth server credentials missing.' });
        }
        const form = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code,
          redirect_uri: effectiveRedirectUri,
        });
        if (stateCheck.codeVerifier) form.set('code_verifier', stateCheck.codeVerifier);
        const tokenRes = await fetch('https://api.linear.app/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || 'Linear OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : undefined,
          grantedPermissions: ['linear:read', 'linear:write'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'jira') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Jira OAuth server credentials missing.' });
        }
        const tokenRes = await fetch('https://auth.atlassian.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            redirect_uri: effectiveRedirectUri,
          }),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || 'Jira OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : undefined,
          grantedPermissions: ['jira:read', 'jira:write'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'outlook' || pluginId === 'onedrive') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Microsoft OAuth server credentials missing.' });
        }
        const form = new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code,
          redirect_uri: effectiveRedirectUri,
          grant_type: 'authorization_code',
        });
        if (stateCheck.codeVerifier) form.set('code_verifier', stateCheck.codeVerifier);
        const tokenRes = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || 'Microsoft OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : undefined,
          grantedPermissions: [pluginId === 'outlook' ? 'outlook:read' : 'onedrive:read'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      if (pluginId === 'canva') {
        if (!cfg?.oauthConfigured) {
          return res.status(503).json({ error: 'Canva OAuth server credentials missing.' });
        }
        const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, 'utf8').toString('base64');
        const form = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: effectiveRedirectUri,
        });
        if (stateCheck.codeVerifier) form.set('code_verifier', stateCheck.codeVerifier);
        const tokenRes = await fetch('https://api.canva.com/rest/v1/oauth/token', {
          method: 'POST',
          headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenData.access_token) {
          return res.status(400).json({ error: tokenData.error_description || 'Canva OAuth exchange failed.' });
        }
        await savePluginCredentialsAsync(caller.userId, pluginId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : undefined,
          grantedPermissions: ['canva:read'],
        });
        const verifiedConn = await testPluginConnection(caller.userId, pluginId);
        if (!verifiedConn.success) {
          await removePluginCredentialsAsync(caller.userId, pluginId);
          return res.status(400).json({ error: verifiedConn.message });
        }
        return res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
      }

      return res.status(400).json({
        error: `OAuth code exchange for ${pluginId} requires configured server OAuth credentials or client-side Workspace auth.`,
      });
    } catch (err: any) {
      console.error('OAuth exchange error:', err);
      return res.status(500).json({ error: err?.message || 'OAuth exchange failed' });
    }
  });

  // 4. Connect via API Key / Personal Access Token (NEVER marks invalid tokens as connected)
  router.post('/api/plugins/:pluginId/connect-token', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { pluginId } = req.params;
    const { token, apiKey, accountName, accountEmail, accountAvatar, endpointUrl, permissions } = req.body || {};

    if (!token && !apiKey) {
      return res.status(400).json({ error: 'Token or API key is required' });
    }

    try {
      await savePluginCredentialsAsync(caller.userId, pluginId, {
        accessToken: token,
        apiKey: apiKey || token,
        accountName: accountName || 'User Token',
        accountEmail,
        accountAvatar,
        grantedPermissions: Array.isArray(permissions) ? permissions : ['*'],
        metadata: endpointUrl ? { endpointUrl } : undefined,
      });

      const test = await testPluginConnection(caller.userId, pluginId);
      if (!test.success) {
        await removePluginCredentialsAsync(caller.userId, pluginId);
        return res.status(400).json({
          success: false,
          error: test.message || 'Provider rejected credentials during verification.',
          status: getSafePluginStatus(caller.userId, pluginId),
        });
      }

      return res.json({
        success: true,
        message: test.message,
        status: getSafePluginStatus(caller.userId, pluginId),
      });
    } catch (err: any) {
      await removePluginCredentialsAsync(caller.userId, pluginId);
      return res.status(500).json({ error: err?.message || 'Failed to verify and store plugin credentials securely.' });
    }
  });

  // 5. Disconnect Plugin (revokes upstream token when supported before deleting vault record)
  router.post('/api/plugins/:pluginId/disconnect', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { pluginId } = req.params;
    await revokePluginTokenUpstream(caller.userId, pluginId);
    await removePluginCredentialsAsync(caller.userId, pluginId);
    res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
  });

  // 6. Update Permissions
  router.post('/api/plugins/:pluginId/permissions', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { pluginId } = req.params;
    const { permissions } = req.body || {};
    if (!Array.isArray(permissions)) {
      return res.status(400).json({ error: 'Permissions must be an array' });
    }
    await updatePluginPermissionsAsync(caller.userId, pluginId, permissions);
    res.json({ success: true, status: getSafePluginStatus(caller.userId, pluginId) });
  });

  // 7. Test Connection Health
  router.post('/api/plugins/:pluginId/test', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const { pluginId } = req.params;
    const result = await testPluginConnection(caller.userId, pluginId);
    res.json(result);
  });

  // 8. Execute Tool Securely on Backend
  router.post('/api/plugins/execute-tool', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;

    const rate = checkUserRateLimit(`plugin:${caller.userId}`, 40, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Rate limit exceeded. Retry in ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const { pluginId, toolName, args, confirmed } = req.body || {};
    if (!pluginId || !toolName) {
      return res.status(400).json({ error: 'pluginId and toolName are required' });
    }

    const catalogPlugin = OFFICIAL_PLUGINS.find((p) => p.id === pluginId);
    const toolDef = catalogPlugin?.tools.find(
      (t) => t.name === toolName || t.name.replace(/_/g, '.') === toolName
    );
    const headerConfirmed = req.headers['x-adi-confirmed'] === 'true';
    if ((toolDef?.requiresConfirmation || toolDef?.isDestructive) && confirmed !== true && !headerConfirmed) {
      return res.status(409).json({
        error: `Confirmation required to execute "${toolDef.displayName}".`,
        code: 'CONFIRMATION_REQUIRED',
      });
    }

    const result = await executePluginToolOnBackend(caller.userId, pluginId, toolName, args || {});
    return res.json({
      toolName,
      pluginId,
      ...result,
    });
  });

  return router;
}
