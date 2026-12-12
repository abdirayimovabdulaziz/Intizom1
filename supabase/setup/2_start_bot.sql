-- 2-QADAM. CRON_SECRET Vercel ga qo'yilib, sayt qayta deploy bo'lgandan KEYIN ishga tushiring.
-- Telegram webhook'ini ulaydi va har daqiqada eslatmalarni tekshiradigan jadvalni yoqadi.
-- Qayta ishga tushirish xavfsiz: jadval nomi bir xil bo'lsa, eskisi almashtiriladi.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Har daqiqada: vaqti kelgan eslatmalarni yuborish
SELECT cron.schedule(
    'reja-reminders',
    '* * * * *',
    $$
    SELECT net.http_post(
        url := 'https://intizom1.vercel.app/api/cron/reminders',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'reja_cron_secret')
        ),
        timeout_milliseconds := 55000
    );
    $$
);

-- Har kuni: eski jurnallarni tozalash (aks holda baza asta-sekin to'ladi)
SELECT cron.schedule(
    'reja-cleanup',
    '30 20 * * *',
    $$
    DELETE FROM public.reminder_log WHERE created_at < now() - interval '30 days';
    DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';
    $$
);

-- Bir marta: webhook, buyruqlar ro'yxati va "Ilova" menyu tugmasi
SELECT net.http_post(
    url := 'https://intizom1.vercel.app/api/telegram/setup',
    headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'reja_cron_secret')
    ),
    timeout_milliseconds := 55000
);
