-- 3-QADAM. 2-qadamdan 1-2 daqiqa keyin ishga tushiring.
-- Kutilgan natija: status_code = 200 ("success": true va "due": ... yozuvlari).
--   401 -> Vercel dagi CRON_SECRET Vault dagi kalit bilan mos emas
--   409 -> bot boshqa manzilga ulangan (content ichida currentUrl ko'rinadi)
--   503 -> Vercel da CRON_SECRET yo'q yoki u qo'yilgandan keyin qayta deploy qilinmagan
--   500 -> 20261212_telegram_bot.sql migratsiyasi bajarilmagan

SELECT created, status_code, content, error_msg
FROM net._http_response
ORDER BY created DESC
LIMIT 5;

-- Eslatmalarni to'xtatish kerak bo'lsa:  SELECT cron.unschedule('reja-reminders');
