-- ============================================================================
-- ADI AI — SUPABASE POSTGRESQL DATABASE & STORAGE SCHEMA
-- Production Migration for Chat, Media Assets, Settings, and User Memories
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS public.profiles (
    id TEXT PRIMARY KEY,
    display_name TEXT,
    avatar_url TEXT,
    email TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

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

CREATE TABLE IF NOT EXISTS public.media_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    session_id TEXT REFERENCES public.chat_sessions(id) ON DELETE SET NULL,
    message_id TEXT REFERENCES public.messages(id) ON DELETE SET NULL,
    storage_path TEXT NOT NULL,
    public_url TEXT NOT NULL,
    file_name TEXT,
    mime_type TEXT,
    file_size BIGINT,
    media_type TEXT DEFAULT 'image',
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id TEXT PRIMARY KEY,
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_memories (
    user_id TEXT PRIMARY KEY,
    summary TEXT DEFAULT '',
    memories JSONB DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON public.chat_sessions(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_session_created ON public.messages(session_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_user ON public.messages(user_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_user ON public.media_assets(user_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_session ON public.media_assets(session_id);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_memories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow individual user profile read"
    ON public.profiles FOR SELECT
    USING (true);

CREATE POLICY "Allow individual user profile write"
    ON public.profiles FOR ALL
    USING (auth.uid()::text = id OR auth.role() = 'anon');

CREATE POLICY "Users can access their own sessions"
    ON public.chat_sessions FOR ALL
    USING (auth.uid()::text = user_id OR auth.role() = 'anon')
    WITH CHECK (auth.uid()::text = user_id OR auth.role() = 'anon');

CREATE POLICY "Users can access their own messages"
    ON public.messages FOR ALL
    USING (auth.uid()::text = user_id OR auth.role() = 'anon')
    WITH CHECK (auth.uid()::text = user_id OR auth.role() = 'anon');

CREATE POLICY "Users can access their own media assets"
    ON public.media_assets FOR ALL
    USING (auth.uid()::text = user_id OR auth.role() = 'anon')
    WITH CHECK (auth.uid()::text = user_id OR auth.role() = 'anon');

CREATE POLICY "Users can access their own settings"
    ON public.user_settings FOR ALL
    USING (auth.uid()::text = user_id OR auth.role() = 'anon')
    WITH CHECK (auth.uid()::text = user_id OR auth.role() = 'anon');

CREATE POLICY "Users can access their own memories"
    ON public.user_memories FOR ALL
    USING (auth.uid()::text = user_id OR auth.role() = 'anon')
    WITH CHECK (auth.uid()::text = user_id OR auth.role() = 'anon');

INSERT INTO storage.buckets (id, name, public)
VALUES ('adi-media', 'adi-media', true)
ON CONFLICT (id) DO UPDATE SET public = true;

CREATE POLICY "Allow public read access to adi-media"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'adi-media');

CREATE POLICY "Allow upload to adi-media"
    ON storage.objects FOR INSERT
    WITH CHECK (bucket_id = 'adi-media');

CREATE POLICY "Allow update and delete in adi-media"
    ON storage.objects FOR ALL
    USING (bucket_id = 'adi-media');
