-- ==============================================================================
-- Kunlik Yordamchi - PostgreSQL / Supabase Migration
-- File: 20261211_save_user_snapshot_insert_race.sql
--
-- MIGRATSIYA TARTIBI: 20261101 -> 20261102 -> ushbu fayl (3-qadam).
--
-- Muammo: foydalanuvchi uchun birinchi saqlash bir vaqtda ikki marta kelsa
-- (masalan, ikki qurilma yoki tarmoq qayta urinishi), "SELECT ... FOR UPDATE"
-- hali mavjud bo'lmagan qatorni qulflay olmaydi. Ikkala so'rov ham INSERT ga
-- yetib boradi, ikkinchisi unique_violation bilan yiqilib, server 500 qaytaradi.
--
-- Yechim: INSERT unique_violation bersa, endi mavjud qatorni o'qib, oddiy
-- "conflict" (yoki bir xil operation_id bo'lsa "idempotent_replay") qaytariladi.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.save_user_snapshot(
    p_user_id TEXT,
    p_expected_revision BIGINT,
    p_operation_id TEXT,
    p_snapshot JSONB,
    p_schema_version INTEGER DEFAULT 1,
    p_username TEXT DEFAULT NULL,
    p_first_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existing public.user_snapshots%ROWTYPE;
    v_updated public.user_snapshots%ROWTYPE;
BEGIN
    IF p_user_id IS NULL OR length(trim(p_user_id)) = 0 THEN
        RAISE EXCEPTION 'p_user_id bo''sh bo''lishi mumkin emas.';
    END IF;

    SELECT * INTO v_existing
    FROM public.user_snapshots
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF FOUND THEN
        IF p_operation_id IS NOT NULL AND v_existing.last_operation_id = p_operation_id THEN
            RETURN jsonb_build_object('status', 'idempotent_replay', 'record', to_jsonb(v_existing));
        END IF;

        IF v_existing.revision != p_expected_revision THEN
            RETURN jsonb_build_object(
                'status', 'conflict',
                'currentRevision', v_existing.revision,
                'serverRecord', to_jsonb(v_existing)
            );
        END IF;

        UPDATE public.user_snapshots
        SET
            snapshot = p_snapshot,
            revision = v_existing.revision + 1,
            schema_version = p_schema_version,
            last_operation_id = p_operation_id,
            telegram_username = COALESCE(p_username, v_existing.telegram_username),
            telegram_first_name = COALESCE(p_first_name, v_existing.telegram_first_name),
            updated_at = NOW()
        WHERE user_id = p_user_id
        RETURNING * INTO v_updated;

        RETURN jsonb_build_object('status', 'saved', 'record', to_jsonb(v_updated));
    END IF;

    -- First-time write for this user
    IF p_expected_revision IS NOT NULL AND p_expected_revision != 0 THEN
        RETURN jsonb_build_object('status', 'conflict', 'currentRevision', 0, 'serverRecord', NULL);
    END IF;

    BEGIN
        INSERT INTO public.user_snapshots (
            user_id, telegram_username, telegram_first_name, schema_version,
            revision, last_operation_id, snapshot, created_at, updated_at
        ) VALUES (
            p_user_id, p_username, p_first_name, p_schema_version,
            1, p_operation_id, p_snapshot, NOW(), NOW()
        )
        RETURNING * INTO v_updated;
    EXCEPTION WHEN unique_violation THEN
        -- A concurrent request created the row first: report it instead of failing with 500.
        SELECT * INTO v_existing FROM public.user_snapshots WHERE user_id = p_user_id;
        IF p_operation_id IS NOT NULL AND v_existing.last_operation_id = p_operation_id THEN
            RETURN jsonb_build_object('status', 'idempotent_replay', 'record', to_jsonb(v_existing));
        END IF;
        RETURN jsonb_build_object(
            'status', 'conflict',
            'currentRevision', v_existing.revision,
            'serverRecord', to_jsonb(v_existing)
        );
    END;

    RETURN jsonb_build_object('status', 'saved', 'record', to_jsonb(v_updated));
END;
$$;

REVOKE ALL ON FUNCTION public.save_user_snapshot(TEXT, BIGINT, TEXT, JSONB, INTEGER, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_user_snapshot(TEXT, BIGINT, TEXT, JSONB, INTEGER, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.save_user_snapshot(TEXT, BIGINT, TEXT, JSONB, INTEGER, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.save_user_snapshot(TEXT, BIGINT, TEXT, JSONB, INTEGER, TEXT, TEXT) TO service_role;
