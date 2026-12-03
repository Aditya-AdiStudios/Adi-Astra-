-- ============================================================================
-- ADI API KEYS & USAGE ANALYTICS MIGRATION (SUPABASE POSTGRESQL)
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
