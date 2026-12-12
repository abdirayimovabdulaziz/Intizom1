-- 1-QADAM. Supabase -> SQL Editor da ishga tushiring.
-- Tasodifiy maxfiy kalit yaratadi va uni Supabase Vault da shifrlangan holda saqlaydi.
-- Natijada chiqqan qiymatni Vercel -> Settings -> Environment Variables ga
-- CRON_SECRET nomi bilan (Production) qo'ying. Uni chatga yoki GitHub ga yozmang.
-- Qayta ishga tushirilsa, yangi kalit yaratilmaydi, mavjudi ko'rsatiladi.

SELECT vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'reja_cron_secret')
WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'reja_cron_secret');

SELECT decrypted_secret AS "CRON_SECRET"
FROM vault.decrypted_secrets
WHERE name = 'reja_cron_secret';
