import fs from "fs";
import path from "path";

export interface OAuthProviderSpec {
  id: string;
  pluginIds: string[];
  label: string;
  supportsOAuth: boolean;
  supportsPat: boolean;
  supportsPublic: boolean;
  clientIdEnvKeys: string[];
  clientSecretEnvKeys: string[];
  clientSecretOptionalForAuthUrl?: boolean;
  botTokenEnvKeys?: string[];
}

export interface ResolvedOAuthCredentials {
  providerId: string;
  label: string;
  clientId: string;
  clientSecret: string;
  botToken?: string;
  clientIdSource?: string;
  clientSecretSource?: string;
  oauthConfigured: boolean;
  authUrlConfigured: boolean;
  missingEnvVars: string[];
  supportsOAuth: boolean;
  supportsPat: boolean;
  supportsPublic: boolean;
}

const PROVIDER_SPECS: OAuthProviderSpec[] = [
  {
    id: "github",
    pluginIds: ["github"],
    label: "GitHub",
    supportsOAuth: true,
    supportsPat: true,
    supportsPublic: true,
    clientIdEnvKeys: ["PLUGIN_GITHUB_CLIENT_ID", "GITHUB_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_GITHUB_CLIENT_SECRET", "GITHUB_CLIENT_SECRET"],
  },
  {
    id: "google",
    pluginIds: ["gmail", "google_drive", "google_sheets", "google_docs", "google_calendar"],
    label: "Google Workspace",
    supportsOAuth: true,
    supportsPat: false,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"],
    clientSecretOptionalForAuthUrl: true,
  },
  {
    id: "slack",
    pluginIds: ["slack"],
    label: "Slack",
    supportsOAuth: true,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_SLACK_CLIENT_ID", "SLACK_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_SLACK_CLIENT_SECRET", "SLACK_CLIENT_SECRET"],
    botTokenEnvKeys: ["PLUGIN_SLACK_BOT_TOKEN", "SLACK_BOT_TOKEN"],
  },
  {
    id: "notion",
    pluginIds: ["notion"],
    label: "Notion",
    supportsOAuth: true,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_NOTION_CLIENT_ID", "NOTION_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_NOTION_CLIENT_SECRET", "NOTION_CLIENT_SECRET"],
  },
  {
    id: "dropbox",
    pluginIds: ["dropbox"],
    label: "Dropbox",
    supportsOAuth: true,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_DROPBOX_CLIENT_ID", "DROPBOX_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_DROPBOX_CLIENT_SECRET", "DROPBOX_CLIENT_SECRET"],
  },
  {
    id: "linear",
    pluginIds: ["linear"],
    label: "Linear",
    supportsOAuth: true,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_LINEAR_CLIENT_ID", "LINEAR_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_LINEAR_CLIENT_SECRET", "LINEAR_CLIENT_SECRET"],
  },
  {
    id: "jira",
    pluginIds: ["jira"],
    label: "Jira",
    supportsOAuth: true,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_JIRA_CLIENT_ID", "JIRA_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_JIRA_CLIENT_SECRET", "JIRA_CLIENT_SECRET"],
  },
  {
    id: "microsoft",
    pluginIds: ["outlook", "onedrive"],
    label: "Microsoft 365",
    supportsOAuth: true,
    supportsPat: false,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_MICROSOFT_CLIENT_SECRET", "MICROSOFT_CLIENT_SECRET"],
  },
  {
    id: "canva",
    pluginIds: ["canva"],
    label: "Canva",
    supportsOAuth: true,
    supportsPat: false,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_CANVA_CLIENT_ID", "CANVA_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_CANVA_CLIENT_SECRET", "CANVA_CLIENT_SECRET"],
  },
  {
    id: "discord",
    pluginIds: ["discord"],
    label: "Discord",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_DISCORD_CLIENT_ID", "DISCORD_CLIENT_ID"],
    clientSecretEnvKeys: ["PLUGIN_DISCORD_CLIENT_SECRET", "DISCORD_CLIENT_SECRET"],
    botTokenEnvKeys: ["PLUGIN_DISCORD_BOT_TOKEN", "DISCORD_BOT_TOKEN"],
  },
  {
    id: "trello",
    pluginIds: ["trello"],
    label: "Trello",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: ["PLUGIN_TRELLO_API_KEY", "TRELLO_API_KEY"],
    clientSecretEnvKeys: ["PLUGIN_TRELLO_API_SECRET", "TRELLO_API_SECRET"],
  },
  {
    id: "vercel",
    pluginIds: ["vercel"],
    label: "Vercel",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: [],
    clientSecretEnvKeys: [],
  },
  {
    id: "supabase",
    pluginIds: ["supabase"],
    label: "Supabase",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: [],
    clientSecretEnvKeys: [],
  },
  {
    id: "firebase",
    pluginIds: ["firebase"],
    label: "Firebase",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: [],
    clientSecretEnvKeys: [],
  },
  {
    id: "cloudflare",
    pluginIds: ["cloudflare"],
    label: "Cloudflare",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: [],
    clientSecretEnvKeys: [],
  },
  {
    id: "custom_api",
    pluginIds: ["custom_api"],
    label: "Custom API",
    supportsOAuth: false,
    supportsPat: true,
    supportsPublic: false,
    clientIdEnvKeys: [],
    clientSecretEnvKeys: [],
  },
];

function firstEnvValue(keys: string[]): { value: string; source?: string } {
  for (const key of keys) {
    const val = (process.env[key] || "").trim();
    if (val) return { value: val, source: key };
  }
  return { value: "" };
}

export function getGoogleWorkspaceOAuthConfig(): {
  clientId: string;
  clientSecret: string;
  clientIdSource?: string;
  projectId: string;
  authDomain: string;
  isConfigured: boolean;
  redirectFlowConfigured: boolean;
} {
  const idEnv = firstEnvValue(["PLUGIN_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"]);
  const secretEnv = firstEnvValue(["PLUGIN_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"]);
  let clientId = idEnv.value;
  let clientIdSource = idEnv.source;
  let projectId = "";
  let authDomain = "";

  try {
    const configPath = path.join(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      if (!clientId && typeof parsed?.oAuthClientId === "string" && parsed.oAuthClientId.trim()) {
        clientId = parsed.oAuthClientId.trim();
        clientIdSource = "firebase-applet-config.json:oAuthClientId";
      }
      if (parsed?.projectId) projectId = String(parsed.projectId);
      if (parsed?.authDomain) authDomain = String(parsed.authDomain);
    }
  } catch {}

  const hasValidClientId = Boolean(clientId && (clientId.includes(".apps.googleusercontent.com") || idEnv.value));
  return {
    clientId,
    clientSecret: secretEnv.value,
    clientIdSource,
    projectId,
    authDomain,
    isConfigured: hasValidClientId,
    redirectFlowConfigured: Boolean(hasValidClientId && secretEnv.value),
  };
}

export function resolveOAuthProviderConfig(pluginOrProviderId: string): ResolvedOAuthCredentials | null {
  const spec = PROVIDER_SPECS.find(
    (s) => s.id === pluginOrProviderId || s.pluginIds.includes(pluginOrProviderId)
  );
  if (!spec) return null;

  if (spec.id === "google") {
    const g = getGoogleWorkspaceOAuthConfig();
    const missingEnvVars: string[] = [];
    if (!g.clientId) missingEnvVars.push("PLUGIN_GOOGLE_CLIENT_ID");
    if (!g.clientSecret) missingEnvVars.push("PLUGIN_GOOGLE_CLIENT_SECRET");
    return {
      providerId: spec.id,
      label: spec.label,
      clientId: g.clientId,
      clientSecret: g.clientSecret,
      clientIdSource: g.clientIdSource,
      oauthConfigured: g.isConfigured,
      authUrlConfigured: g.isConfigured,
      missingEnvVars,
      supportsOAuth: true,
      supportsPat: false,
      supportsPublic: false,
    };
  }

  const idRes = firstEnvValue(spec.clientIdEnvKeys);
  const secRes = firstEnvValue(spec.clientSecretEnvKeys);
  const botRes = spec.botTokenEnvKeys ? firstEnvValue(spec.botTokenEnvKeys) : { value: "" };

  const missingEnvVars: string[] = [];
  if (spec.supportsOAuth) {
    if (!idRes.value && spec.clientIdEnvKeys.length > 0) missingEnvVars.push(spec.clientIdEnvKeys[0]);
    if (!secRes.value && spec.clientSecretEnvKeys.length > 0) missingEnvVars.push(spec.clientSecretEnvKeys[0]);
  }

  const oauthConfigured = spec.supportsOAuth && Boolean(idRes.value && secRes.value);
  const authUrlConfigured = spec.supportsOAuth && Boolean(idRes.value);

  return {
    providerId: spec.id,
    label: spec.label,
    clientId: idRes.value,
    clientSecret: secRes.value,
    botToken: botRes.value || undefined,
    clientIdSource: idRes.source,
    clientSecretSource: secRes.source,
    oauthConfigured,
    authUrlConfigured,
    missingEnvVars,
    supportsOAuth: spec.supportsOAuth,
    supportsPat: spec.supportsPat,
    supportsPublic: spec.supportsPublic,
  };
}

export function getAllOAuthConfigurationReport(): {
  oauthStateSecretConfigured: boolean;
  providers: Array<{
    providerId: string;
    label: string;
    pluginIds: string[];
    supportsOAuth: boolean;
    oauthConfigured: boolean;
    supportsPat: boolean;
    supportsPublic: boolean;
    missingEnvVars: string[];
    authModesAvailable: string[];
  }>;
  summary: {
    totalProviders: number;
    oauthConfiguredCount: number;
    oauthMissingCount: number;
  };
} {
  const providers = PROVIDER_SPECS.map((spec) => {
    const resolved = resolveOAuthProviderConfig(spec.id)!;
    const authModesAvailable: string[] = [];
    if (resolved.oauthConfigured) authModesAvailable.push("oauth");
    if (spec.supportsPat) authModesAvailable.push("personal_token");
    if (spec.supportsPublic) authModesAvailable.push("public_read");
    return {
      providerId: spec.id,
      label: spec.label,
      pluginIds: spec.pluginIds,
      supportsOAuth: spec.supportsOAuth,
      oauthConfigured: resolved.oauthConfigured,
      supportsPat: spec.supportsPat,
      supportsPublic: spec.supportsPublic,
      missingEnvVars: resolved.missingEnvVars,
      authModesAvailable,
    };
  });

  const oauthCapable = providers.filter((p) => p.supportsOAuth);
  return {
    oauthStateSecretConfigured: Boolean(
      (process.env.OAUTH_STATE_SECRET || process.env.ADI_VAULT_SECRET || "").trim()
    ),
    providers,
    summary: {
      totalProviders: providers.length,
      oauthConfiguredCount: oauthCapable.filter((p) => p.oauthConfigured).length,
      oauthMissingCount: oauthCapable.filter((p) => !p.oauthConfigured).length,
    },
  };
}
