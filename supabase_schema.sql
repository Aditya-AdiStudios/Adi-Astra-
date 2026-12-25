-- ============================================================================
-- ADI AI — SUPABASE POSTGRESQL DATABASE & STORAGE SCHEMA
-- Production Migration: Strict User Isolation, Row Level Security,
-- Private Media Storage, Idempotent Policy Setup & Updated-At Triggers
-- ============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================================
-- 2. TABLE DEFINITIONS (NON-DESTRUCTIVE: CREATE IF NOT EXISTS)
-- Supports Firebase UIDs ('user_...', Google UIDs) and Supabase UUIDs
-- ============================================================================

-- PROFILES TABLE
CREATE TABLE IF NOT EXISTS public.profiles (
    id TEXT PRIMARY KEY,
    display_name TEXT,
    avatar_url TEXT,
    email TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- CHAT SESSIONS TABLE
CREATE TABLE IF NOT EXISTS public.chat_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT 'New Chat',
    model TEXT DEFAULT 'auto',
    is_pinned BOOLEAN DEFAULT FALSE,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    last_message_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- MESSAGES TABLE
CREATE TABLE IF NOT EXISTS public.messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'model')),
    content TEXT DEFAULT '',
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- MEDIA ASSETS TABLE
CREATE TABLE IF NOT EXISTS public.media_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    session_id TEXT REFERENCES public.chat_sessions(id) ON DELETE SET NULL,
    message_id TEXT REFERENCES public.messages(id) ON DELETE SET NULL,
    storage_path TEXT NOT NULL,
    public_url TEXT DEFAULT '',
    file_name TEXT,
    mime_type TEXT,
    file_size BIGINT,
    media_type TEXT DEFAULT 'image',
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- USER SETTINGS TABLE
CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id TEXT PRIMARY KEY,
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- USER MEMORIES TABLE
CREATE TABLE IF NOT EXISTS public.user_memories (
    user_id TEXT PRIMARY KEY,
    summary TEXT DEFAULT '',
    memories JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- Add updated_at columns if tables were created previously without them
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'media_assets' AND column_name = 'updated_at') THEN
        ALTER TABLE public.media_assets ADD COLUMN updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_settings' AND column_name = 'created_at') THEN
        ALTER TABLE public.user_settings ADD COLUMN created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_memories' AND column_name = 'created_at') THEN
        ALTER TABLE public.user_memories ADD COLUMN created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL;
    END IF;
END $$;

-- ============================================================================
-- 3. AUTOMATIC UPDATED_AT TIMESTAMP FUNCTION & TRIGGERS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_current_timestamp_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = TIMEZONE('utc'::text, NOW());
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_profiles_updated_at ON public.profiles;
CREATE TRIGGER trigger_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_chat_sessions_updated_at ON public.chat_sessions;
CREATE TRIGGER trigger_chat_sessions_updated_at
    BEFORE UPDATE ON public.chat_sessions
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_messages_updated_at ON public.messages;
CREATE TRIGGER trigger_messages_updated_at
    BEFORE UPDATE ON public.messages
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_media_assets_updated_at ON public.media_assets;
CREATE TRIGGER trigger_media_assets_updated_at
    BEFORE UPDATE ON public.media_assets
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_user_settings_updated_at ON public.user_settings;
CREATE TRIGGER trigger_user_settings_updated_at
    BEFORE UPDATE ON public.user_settings
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_user_memories_updated_at ON public.user_memories;
CREATE TRIGGER trigger_user_memories_updated_at
    BEFORE UPDATE ON public.user_memories
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

-- ============================================================================
-- 4. PERFORMANCE INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON public.chat_sessions(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_session_created ON public.messages(session_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_user ON public.messages(user_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_user ON public.media_assets(user_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_session ON public.media_assets(session_id);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);

-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS) ACTIVATION
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_memories ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 6. IDEMPOTENT RLS POLICIES WITH STRICT USER ISOLATION
--
-- Security Model:
-- - Supabase Service Role (backend server proxy after verifying Firebase token)
--   has full bypass access via service_role.
-- - Authenticated users (via Supabase Auth if migrated or Supabase JWT) can
--   ONLY read and write their own records matching auth.uid()::text.
-- - Anonymous / unauthenticated clients CANNOT read or modify any arbitrary
--   user's profiles, chat sessions, messages, media assets, settings, or memories.
-- ============================================================================

-- Clean up any previous / insecure policies idempotently
DROP POLICY IF EXISTS "Allow individual user profile read" ON public.profiles;
DROP POLICY IF EXISTS "Allow individual user profile write" ON public.profiles;
DROP POLICY IF EXISTS "Public Read Profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users Update Profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;

DROP POLICY IF EXISTS "Users can access their own sessions" ON public.chat_sessions;
DROP POLICY IF EXISTS "User Chat Sessions" ON public.chat_sessions;
DROP POLICY IF EXISTS "Users can view own chat sessions" ON public.chat_sessions;
DROP POLICY IF EXISTS "Users can insert own chat sessions" ON public.chat_sessions;
DROP POLICY IF EXISTS "Users can update own chat sessions" ON public.chat_sessions;
DROP POLICY IF EXISTS "Users can delete own chat sessions" ON public.chat_sessions;

DROP POLICY IF EXISTS "Users can access their own messages" ON public.messages;
DROP POLICY IF EXISTS "User Messages" ON public.messages;
DROP POLICY IF EXISTS "Users can view own messages" ON public.messages;
DROP POLICY IF EXISTS "Users can insert own messages" ON public.messages;
DROP POLICY IF EXISTS "Users can update own messages" ON public.messages;
DROP POLICY IF EXISTS "Users can delete own messages" ON public.messages;

DROP POLICY IF EXISTS "Users can access their own media assets" ON public.media_assets;
DROP POLICY IF EXISTS "User Media Assets" ON public.media_assets;
DROP POLICY IF EXISTS "Users can view own media assets" ON public.media_assets;
DROP POLICY IF EXISTS "Users can insert own media assets" ON public.media_assets;
DROP POLICY IF EXISTS "Users can update own media assets" ON public.media_assets;
DROP POLICY IF EXISTS "Users can delete own media assets" ON public.media_assets;

DROP POLICY IF EXISTS "Users can access their own settings" ON public.user_settings;
DROP POLICY IF EXISTS "User Settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can view own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can insert own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can update own settings" ON public.user_settings;

DROP POLICY IF EXISTS "Users can access their own memories" ON public.user_memories;
DROP POLICY IF EXISTS "User Memories" ON public.user_memories;
DROP POLICY IF EXISTS "Users can view own memories" ON public.user_memories;
DROP POLICY IF EXISTS "Users can insert own memories" ON public.user_memories;
DROP POLICY IF EXISTS "Users can update own memories" ON public.user_memories;

-- ----------------------------------------------------------------------------
-- PROFILES POLICIES
-- ----------------------------------------------------------------------------
CREATE POLICY "Users can read own profile"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (auth.uid()::text = id);

CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid()::text = id);

CREATE POLICY "Users can update own profile"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (auth.uid()::text = id)
    WITH CHECK (auth.uid()::text = id);

-- ----------------------------------------------------------------------------
-- CHAT SESSIONS POLICIES
-- ----------------------------------------------------------------------------
CREATE POLICY "Users can view own chat sessions"
    ON public.chat_sessions FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

CREATE POLICY "Users can insert own chat sessions"
    ON public.chat_sessions FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can update own chat sessions"
    ON public.chat_sessions FOR UPDATE
    TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can delete own chat sessions"
    ON public.chat_sessions FOR DELETE
    TO authenticated
    USING (auth.uid()::text = user_id);

-- ----------------------------------------------------------------------------
-- MESSAGES POLICIES
-- ----------------------------------------------------------------------------
CREATE POLICY "Users can view own messages"
    ON public.messages FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

CREATE POLICY "Users can insert own messages"
    ON public.messages FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can update own messages"
    ON public.messages FOR UPDATE
    TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can delete own messages"
    ON public.messages FOR DELETE
    TO authenticated
    USING (auth.uid()::text = user_id);

-- ----------------------------------------------------------------------------
-- MEDIA ASSETS POLICIES
-- ----------------------------------------------------------------------------
CREATE POLICY "Users can view own media assets"
    ON public.media_assets FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

CREATE POLICY "Users can insert own media assets"
    ON public.media_assets FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can update own media assets"
    ON public.media_assets FOR UPDATE
    TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can delete own media assets"
    ON public.media_assets FOR DELETE
    TO authenticated
    USING (auth.uid()::text = user_id);

-- ----------------------------------------------------------------------------
-- USER SETTINGS POLICIES
-- ----------------------------------------------------------------------------
CREATE POLICY "Users can view own settings"
    ON public.user_settings FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

CREATE POLICY "Users can insert own settings"
    ON public.user_settings FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can update own settings"
    ON public.user_settings FOR UPDATE
    TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

-- ----------------------------------------------------------------------------
-- USER MEMORIES POLICIES
-- ----------------------------------------------------------------------------
CREATE POLICY "Users can view own memories"
    ON public.user_memories FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

CREATE POLICY "Users can insert own memories"
    ON public.user_memories FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY "Users can update own memories"
    ON public.user_memories FOR UPDATE
    TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

-- ============================================================================
-- 7. PRIVATE SUPABASE STORAGE BUCKET & ROW LEVEL SECURITY
--
-- The 'adi-media' bucket is configured as PRIVATE (public = false).
-- Files are stored strictly in user-partitioned paths: '{userId}/{fileName}'.
-- Access via signed URLs or authenticated user policy.
-- Anonymous users cannot read, list, or download other users' media.
-- ============================================================================

-- Ensure bucket exists and is marked PRIVATE
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('adi-media', 'adi-media', false, 104857600, NULL) -- 100MB limit
ON CONFLICT (id) DO UPDATE SET public = false;

-- Clean up any existing storage policies idempotently
DROP POLICY IF EXISTS "Allow public read access to adi-media" ON storage.objects;
DROP POLICY IF EXISTS "Allow upload to adi-media" ON storage.objects;
DROP POLICY IF EXISTS "Allow update and delete in adi-media" ON storage.objects;
DROP POLICY IF EXISTS "Public Bucket Read" ON storage.objects;
DROP POLICY IF EXISTS "Public Bucket Insert" ON storage.objects;
DROP POLICY IF EXISTS "Public Bucket Update" ON storage.objects;
DROP POLICY IF EXISTS "Public Bucket Delete" ON storage.objects;
DROP POLICY IF EXISTS "Users can read own media in adi-media" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload own media to adi-media" ON storage.objects;
DROP POLICY IF EXISTS "Users can update own media in adi-media" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete own media in adi-media" ON storage.objects;

-- Storage Policy: Users can only read objects in their own user directory
CREATE POLICY "Users can read own media in adi-media"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'adi-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- Storage Policy: Users can only upload objects into their own user directory
CREATE POLICY "Users can upload own media to adi-media"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'adi-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- Storage Policy: Users can only update objects in their own user directory
CREATE POLICY "Users can update own media in adi-media"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'adi-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'adi-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- Storage Policy: Users can only delete objects in their own user directory
CREATE POLICY "Users can delete own media in adi-media"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'adi-media'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- ============================================================================
-- 8. ADI API KEYS & USAGE ANALYTICS TABLES
--
-- Security Model:
-- - Plaintext API keys (astra_live_...) are NEVER stored in the database.
-- - Only SHA-256 key_hash and masked key_prefix are persisted.
-- - Server backend uses SUPABASE_SERVICE_ROLE_KEY (bypasses RLS) for all
--   key issuance, gateway authentication, rate limiting, and usage logging.
-- - Authenticated users may only SELECT their own non-secret metadata rows.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.adi_api_keys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    project_id TEXT,
    project_name TEXT,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
    rate_limit JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at BIGINT NOT NULL,
    last_used_at BIGINT,
    expires_at BIGINT,
    revoked_at BIGINT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_api_usage (
    id TEXT PRIMARY KEY,
    api_key_id TEXT NOT NULL REFERENCES public.adi_api_keys(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    media_type TEXT NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 1,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    status_code INTEGER NOT NULL,
    success BOOLEAN NOT NULL DEFAULT TRUE,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    created_at BIGINT NOT NULL
);

DROP TRIGGER IF EXISTS trigger_adi_api_keys_updated_at ON public.adi_api_keys;
CREATE TRIGGER trigger_adi_api_keys_updated_at
    BEFORE UPDATE ON public.adi_api_keys
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

CREATE INDEX IF NOT EXISTS idx_adi_api_keys_key_hash ON public.adi_api_keys(key_hash);
CREATE INDEX IF NOT EXISTS idx_adi_api_keys_user_created ON public.adi_api_keys(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_api_keys_status ON public.adi_api_keys(status);
CREATE INDEX IF NOT EXISTS idx_adi_api_usage_user_created ON public.adi_api_usage(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_api_usage_key_created ON public.adi_api_usage(api_key_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_api_usage_model ON public.adi_api_usage(model_id);

ALTER TABLE public.adi_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_api_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own api keys" ON public.adi_api_keys;
CREATE POLICY "Users can view own api keys"
    ON public.adi_api_keys FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own api usage" ON public.adi_api_usage;
CREATE POLICY "Users can view own api usage"
    ON public.adi_api_usage FOR SELECT
    TO authenticated
    USING (auth.uid()::text = user_id);

-- ============================================================================
-- 9. AUTE, OAUTH, MCP, AUTOMATION, PERMISSIONS, MEMORY & CUSTOM TOOLS STORAGE
--
-- Security Model:
-- - Sensitive tokens (adi_plugin_credentials, adi_oauth_states, MCP auth headers)
--   are encrypted at rest by the backend using AES-256-GCM before storage.
-- - Backend server routes operate via SUPABASE_SERVICE_ROLE_KEY.
-- - Client RLS prevents cross-user data access and blocks direct client reads
--   of encrypted credentials or OAuth nonces.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.adi_plugin_credentials (
    user_id TEXT NOT NULL,
    plugin_id TEXT NOT NULL,
    encrypted_payload TEXT NOT NULL,
    auth_mode TEXT NOT NULL DEFAULT 'oauth',
    account_label TEXT,
    expires_at BIGINT,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, plugin_id)
);

CREATE TABLE IF NOT EXISTS public.adi_oauth_states (
    nonce TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    plugin_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_verifier TEXT,
    state_hmac TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    consumed_at BIGINT,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_mcp_servers (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    transport TEXT NOT NULL,
    endpoint_url TEXT,
    command TEXT,
    args JSONB NOT NULL DEFAULT '[]'::jsonb,
    encrypted_auth_headers TEXT,
    approved BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    allowed_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
    discovered_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
    discovered_resources JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_connected_at BIGINT,
    last_error TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_automation_workflows (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    trigger_type TEXT NOT NULL,
    trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'active',
    requires_external_authorization BOOLEAN NOT NULL DEFAULT FALSE,
    external_actions_authorized BOOLEAN NOT NULL DEFAULT FALSE,
    webhook_secret TEXT,
    max_runs INTEGER,
    run_count INTEGER NOT NULL DEFAULT 0,
    next_run_at BIGINT,
    last_run_at BIGINT,
    lock_owner TEXT,
    locked_until BIGINT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_automation_runs (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES public.adi_automation_workflows(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    trigger_source TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at BIGINT NOT NULL,
    completed_at BIGINT,
    steps_executed INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    step_results JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS public.adi_user_permissions (
    user_id TEXT PRIMARY KEY,
    policy JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_aute_audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tool_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    args_summary TEXT,
    error TEXT,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_user_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    category TEXT NOT NULL,
    project_id TEXT,
    key TEXT,
    content TEXT NOT NULL,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    explicitly_approved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.adi_custom_tools (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    method TEXT NOT NULL DEFAULT 'POST',
    endpoint_url TEXT NOT NULL,
    encrypted_headers TEXT,
    input_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_adi_oauth_states_expires ON public.adi_oauth_states(expires_at);
CREATE INDEX IF NOT EXISTS idx_adi_mcp_servers_user ON public.adi_mcp_servers(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_automation_wf_user ON public.adi_automation_workflows(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_automation_wf_due ON public.adi_automation_workflows(status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_adi_automation_runs_wf ON public.adi_automation_runs(workflow_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_automation_runs_user ON public.adi_automation_runs(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_aute_audit_user ON public.adi_aute_audit_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_user_memories_user ON public.adi_user_memories(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_custom_tools_user ON public.adi_custom_tools(user_id, updated_at DESC);

ALTER TABLE public.adi_plugin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_mcp_servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_automation_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_automation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_user_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_aute_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_user_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adi_custom_tools ENABLE ROW LEVEL SECURITY;

-- Restrict client direct access; backend service role performs server-side reads/writes
DROP POLICY IF EXISTS "Users can view own mcp metadata" ON public.adi_mcp_servers;
CREATE POLICY "Users can view own mcp metadata"
    ON public.adi_mcp_servers FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own workflows" ON public.adi_automation_workflows;
CREATE POLICY "Users can view own workflows"
    ON public.adi_automation_workflows FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own workflow runs" ON public.adi_automation_runs;
CREATE POLICY "Users can view own workflow runs"
    ON public.adi_automation_runs FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own permissions" ON public.adi_user_permissions;
CREATE POLICY "Users can view own permissions"
    ON public.adi_user_permissions FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own audit logs" ON public.adi_aute_audit_logs;
CREATE POLICY "Users can view own audit logs"
    ON public.adi_aute_audit_logs FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own memories" ON public.adi_user_memories;
CREATE POLICY "Users can view own memories"
    ON public.adi_user_memories FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own custom tools" ON public.adi_custom_tools;
CREATE POLICY "Users can view own custom tools"
    ON public.adi_custom_tools FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

-- ============================================================================
-- 10. ADI AI 3D STUDIO MODELS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.adi_3d_models (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '3D Asset',
    prompt TEXT NOT NULL DEFAULT '',
    enhanced_prompt TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'fal.ai',
    model_id TEXT NOT NULL DEFAULT '',
    quality TEXT NOT NULL DEFAULT 'high',
    mode TEXT NOT NULL DEFAULT 'text-to-3d',
    format TEXT NOT NULL DEFAULT 'glb',
    storage_path TEXT NOT NULL,
    thumbnail_path TEXT,
    file_size BIGINT NOT NULL DEFAULT 0,
    vertex_count INTEGER,
    face_count INTEGER,
    gemini_spec JSONB DEFAULT '{}'::jsonb,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

DROP TRIGGER IF EXISTS trigger_adi_3d_models_updated_at ON public.adi_3d_models;
CREATE TRIGGER trigger_adi_3d_models_updated_at
    BEFORE UPDATE ON public.adi_3d_models
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

CREATE INDEX IF NOT EXISTS idx_adi_3d_models_user_created ON public.adi_3d_models(user_id, created_at DESC);

ALTER TABLE public.adi_3d_models ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own 3d models" ON public.adi_3d_models;
CREATE POLICY "Users can view own 3d models"
    ON public.adi_3d_models FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can insert own 3d models" ON public.adi_3d_models;
CREATE POLICY "Users can insert own 3d models"
    ON public.adi_3d_models FOR INSERT TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own 3d models" ON public.adi_3d_models;
CREATE POLICY "Users can delete own 3d models"
    ON public.adi_3d_models FOR DELETE TO authenticated
    USING (auth.uid()::text = user_id);

-- ============================================================================
-- 11. ADI AI 3D STUDIO PROJECTS & ASYNC JOBS TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.adi_3d_projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT 'Untitled 3D Project',
    description TEXT,
    folder TEXT,
    active_model_id TEXT,
    model_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    thumbnail_url TEXT,
    scene_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

DROP TRIGGER IF EXISTS trigger_adi_3d_projects_updated_at ON public.adi_3d_projects;
CREATE TRIGGER trigger_adi_3d_projects_updated_at
    BEFORE UPDATE ON public.adi_3d_projects
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

CREATE INDEX IF NOT EXISTS idx_adi_3d_projects_user_updated ON public.adi_3d_projects(user_id, updated_at DESC);

ALTER TABLE public.adi_3d_projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own 3d projects" ON public.adi_3d_projects;
CREATE POLICY "Users can view own 3d projects"
    ON public.adi_3d_projects FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can insert own 3d projects" ON public.adi_3d_projects;
CREATE POLICY "Users can insert own 3d projects"
    ON public.adi_3d_projects FOR INSERT TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can update own 3d projects" ON public.adi_3d_projects;
CREATE POLICY "Users can update own 3d projects"
    ON public.adi_3d_projects FOR UPDATE TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own 3d projects" ON public.adi_3d_projects;
CREATE POLICY "Users can delete own 3d projects"
    ON public.adi_3d_projects FOR DELETE TO authenticated
    USING (auth.uid()::text = user_id);

CREATE TABLE IF NOT EXISTS public.adi_3d_jobs (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    dedup_key TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    provider_requested TEXT NOT NULL DEFAULT 'auto',
    provider_used TEXT NOT NULL DEFAULT 'astra-procedural',
    mode TEXT NOT NULL DEFAULT 'text-to-3d',
    quality TEXT NOT NULL DEFAULT 'high',
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_adi_3d_jobs_user_updated ON public.adi_3d_jobs(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_adi_3d_jobs_dedup ON public.adi_3d_jobs(user_id, dedup_key, updated_at DESC);

ALTER TABLE public.adi_3d_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own 3d jobs" ON public.adi_3d_jobs;
CREATE POLICY "Users can view own 3d jobs"
    ON public.adi_3d_jobs FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

-- ============================================================================
-- 12. ADI AI ADVANCED PUSH NOTIFICATION SYSTEM (FCM WEB PUSH)
--
-- Security Model:
-- - Every table is scoped strictly to `user_id` (Firebase UID or Supabase UID).
-- - Raw FCM device tokens are stored encrypted at rest (`token_encrypted`) by
--   the backend with a SHA-256 `token_hash` for deduplication. Client policies
--   never expose another user's records or raw credentials.
-- - Backend operates via SUPABASE_SERVICE_ROLE_KEY after cryptographically
--   verifying the caller's Firebase ID token.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.notification_preferences (
    user_id TEXT PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    dnd_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    quiet_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
    quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    vibration_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    categories JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.notification_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    token_encrypted TEXT NOT NULL,
    token_preview TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT 'web',
    browser TEXT NOT NULL DEFAULT 'unknown',
    device_label TEXT NOT NULL DEFAULT 'Web Browser',
    user_agent TEXT DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_seen_at BIGINT NOT NULL,
    last_error TEXT,
    invalid_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    UNIQUE (user_id, token_hash)
);

CREATE TABLE IF NOT EXISTS public.notification_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    category TEXT NOT NULL,
    event_type TEXT NOT NULL DEFAULT 'general',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    deep_link TEXT NOT NULL DEFAULT '/',
    icon TEXT NOT NULL DEFAULT '/astra-icon-192.png',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'sent', 'delivered', 'suppressed', 'failed', 'expired')),
    read_at BIGINT,
    delivery_attempts INTEGER NOT NULL DEFAULT 0,
    delivery_error TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    expires_at BIGINT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    UNIQUE (user_id, event_id)
);

CREATE TABLE IF NOT EXISTS public.scheduled_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    category TEXT NOT NULL,
    event_type TEXT NOT NULL DEFAULT 'reminder',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    deep_link TEXT NOT NULL DEFAULT '/',
    scheduled_for BIGINT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'processing', 'sent', 'cancelled', 'failed', 'expired')),
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    next_retry_at BIGINT,
    last_error TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    UNIQUE (user_id, event_id)
);

DROP TRIGGER IF EXISTS trigger_notification_preferences_updated_at ON public.notification_preferences;
CREATE TRIGGER trigger_notification_preferences_updated_at
    BEFORE UPDATE ON public.notification_preferences
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_notification_devices_updated_at ON public.notification_devices;
CREATE TRIGGER trigger_notification_devices_updated_at
    BEFORE UPDATE ON public.notification_devices
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_notification_history_updated_at ON public.notification_history;
CREATE TRIGGER trigger_notification_history_updated_at
    BEFORE UPDATE ON public.notification_history
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

DROP TRIGGER IF EXISTS trigger_scheduled_notifications_updated_at ON public.scheduled_notifications;
CREATE TRIGGER trigger_scheduled_notifications_updated_at
    BEFORE UPDATE ON public.scheduled_notifications
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

CREATE INDEX IF NOT EXISTS idx_notification_devices_user_enabled ON public.notification_devices(user_id, enabled);
CREATE INDEX IF NOT EXISTS idx_notification_devices_token_hash ON public.notification_devices(token_hash);
CREATE INDEX IF NOT EXISTS idx_notification_history_user_created ON public.notification_history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_history_user_unread ON public.notification_history(user_id, read_at) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notification_history_user_category ON public.notification_history(user_id, category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scheduled_notifications_due ON public.scheduled_notifications(status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_scheduled_notifications_user ON public.scheduled_notifications(user_id, scheduled_for ASC);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can view own notification preferences"
    ON public.notification_preferences FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can insert own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can insert own notification preferences"
    ON public.notification_preferences FOR INSERT TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can update own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can update own notification preferences"
    ON public.notification_preferences FOR UPDATE TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

-- Devices: users can view metadata & delete their own devices via backend;
-- token_encrypted is never readable by arbitrary users.
DROP POLICY IF EXISTS "Users can view own notification devices" ON public.notification_devices;
CREATE POLICY "Users can view own notification devices"
    ON public.notification_devices FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own notification devices" ON public.notification_devices;
CREATE POLICY "Users can delete own notification devices"
    ON public.notification_devices FOR DELETE TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own notification history" ON public.notification_history;
CREATE POLICY "Users can view own notification history"
    ON public.notification_history FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can update own notification history" ON public.notification_history;
CREATE POLICY "Users can update own notification history"
    ON public.notification_history FOR UPDATE TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own notification history" ON public.notification_history;
CREATE POLICY "Users can delete own notification history"
    ON public.notification_history FOR DELETE TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can view own scheduled notifications" ON public.scheduled_notifications;
CREATE POLICY "Users can view own scheduled notifications"
    ON public.scheduled_notifications FOR SELECT TO authenticated
    USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can insert own scheduled notifications" ON public.scheduled_notifications;
CREATE POLICY "Users can insert own scheduled notifications"
    ON public.scheduled_notifications FOR INSERT TO authenticated
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can update own scheduled notifications" ON public.scheduled_notifications;
CREATE POLICY "Users can update own scheduled notifications"
    ON public.scheduled_notifications FOR UPDATE TO authenticated
    USING (auth.uid()::text = user_id)
    WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own scheduled notifications" ON public.scheduled_notifications;
CREATE POLICY "Users can delete own scheduled notifications"
    ON public.scheduled_notifications FOR DELETE TO authenticated
    USING (auth.uid()::text = user_id);





