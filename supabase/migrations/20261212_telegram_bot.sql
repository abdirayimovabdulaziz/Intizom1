-- ==============================================================================
-- Reja Intizom - Telegram bot (eslatmalar)
-- File: 20261212_telegram_bot.sql
--
-- MIGRATSIYA TARTIBI: 20261101 -> 20261102 -> 20261211 -> ushbu fayl (4-qadam).
-- Mavjud ma'lumotlarni o'zgartirmaydi; qayta ishga tushirish xavfsiz.
-- ==============================================================================

-- 1. Botni bloklagan foydalanuvchilar (blocked_at to'ldirilgan bo'lsa, eslatma yuborilmaydi)
CREATE TABLE IF NOT EXISTS public.bot_chats (
    user_id TEXT PRIMARY KEY,
    blocked_at TIMESTAMPTZ
);

-- 2. Yuborilgan eslatmalar jurnali. PRIMARY KEY bitta eslatma ikki marta yuborilishining oldini oladi:
--    server avval shu yerga yozib "band qiladi", keyingina xabar yuboradi.
CREATE TABLE IF NOT EXISTS public.reminder_log (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('morning', 'evening')),
    local_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'sending'
        CHECK (status IN ('sending', 'sent', 'skipped', 'blocked', 'failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, kind, local_date)
);

-- 3. Faqat server (service_role) kira oladi
ALTER TABLE public.bot_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bot_chats, public.reminder_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.bot_chats, public.reminder_log TO service_role;

-- 4. Eslatma yoqilgan, botni bloklamagan haqiqiy foydalanuvchilar va ularning vaqt sozlamalari
CREATE OR REPLACE FUNCTION public.list_reminder_users(p_after TEXT DEFAULT '', p_limit INTEGER DEFAULT 500)
RETURNS TABLE (user_id TEXT, timezone TEXT, morning_time TEXT, evening_time TEXT)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT s.user_id,
           s.snapshot->'settings'->>'timezone',
           s.snapshot->'settings'->>'morningTime',
           s.snapshot->'settings'->>'eveningTime'
    FROM public.user_snapshots s
    LEFT JOIN public.bot_chats c ON c.user_id = s.user_id
    WHERE s.user_id > p_after
      AND s.user_id ~ '^[0-9]+$'
      AND c.blocked_at IS NULL
      AND jsonb_typeof(s.snapshot->'settings') = 'object'
      AND COALESCE(s.snapshot->'settings'->>'botReminders', 'true') <> 'false'
    ORDER BY s.user_id
    LIMIT p_limit;
$$;

REVOKE ALL ON FUNCTION public.list_reminder_users(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_reminder_users(TEXT, INTEGER) TO service_role;
