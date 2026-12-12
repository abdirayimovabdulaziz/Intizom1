// Server security regression tests (config fallback, AI endpoint auth, headers, dev secret, demo isolation).
// The server module reads its configuration at import time, so env is prepared BEFORE importing it.
process.env.NODE_ENV = 'production';
delete process.env.SESSION_SECRET;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.GEMINI_API_KEY;

import assert from 'assert';
import http from 'http';
import { createSessionToken } from '../../server/telegramAuth';
import { validateServerConfig, DEV_DEFAULT_SESSION_SECRET } from '../../server/config';
import { isDemoUserId } from '../../server/repository';

console.log('--- Server xavfsizlik regressiya testlari ---');

// 1. Dev/test rejimida SESSION_SECRET berilmasa, repodagi ma'lum kalit emas, tasodifiy kalit ishlatiladi
{
  const a = validateServerConfig({ NODE_ENV: 'development' });
  const b = validateServerConfig({ NODE_ENV: 'development' });
  assert.notStrictEqual(a.sessionSecret, DEV_DEFAULT_SESSION_SECRET);
  assert.ok(a.sessionSecret.length >= 32);
  assert.notStrictEqual(a.sessionSecret, b.sessionSecret, 'Har bir jarayon o‘z tasodifiy kalitiga ega bo‘lishi kerak');
  console.log('✅ PASS: 1) Dev rejimda ochiq standart kalit o‘rniga tasodifiy SESSION_SECRET ishlatildi');
}

// 2. Demo identifikatorlari real Telegram ID lari bilan to'qnashmaydi
{
  assert.strictEqual(isDemoUserId('demo-1b2c'), true);
  assert.strictEqual(isDemoUserId('demo-preview-user'), true);
  assert.strictEqual(isDemoUserId('123456789'), false);
  console.log('✅ PASS: 2) Demo foydalanuvchi ID lari real akkauntlardan ajratildi');
}

async function withServer(fn: (base: string) => Promise<void>) {
  const { app } = await import('../../server');
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, resolve));
  const port = (server.address() as any).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

async function run() {
  await withServer(async base => {
    // 3. Productionda konfiguratsiya to'liq bo'lmasa: health "degraded", tafsilot oshkor qilinmaydi
    const health = await fetch(`${base}/api/health`);
    assert.strictEqual(health.status, 200);
    const h = await health.json();
    assert.strictEqual(h.configValid, false);
    assert.strictEqual(h.status, 'degraded');
    assert.ok(!('warning' in h), 'Health javobi konfiguratsiya xato matnini oshkor qilmasligi kerak');
    console.log('✅ PASS: 3) Noto‘g‘ri konfiguratsiyada /api/health "degraded" qaytardi, tafsilot oshkor qilinmadi');

    // 4. Eski kodda ishlatilgan ochiq fallback kalit bilan soxtalashtirilgan token endi ishlamaydi
    const forged = createSessionToken(
      { id: '777000', firstName: 'Victim', isDemo: false },
      'kunlik-prod-unconfigured-session-secret-min32ch'
    );
    const stateRes = await fetch(`${base}/api/sync/state`, {
      headers: { Authorization: `Bearer ${forged}` },
    });
    assert.strictEqual(stateRes.status, 503, 'Konfiguratsiya to‘liq bo‘lmaganda sync yopiq bo‘lishi kerak');
    const meRes = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${forged}` } });
    assert.strictEqual(meRes.status, 503);
    console.log('✅ PASS: 4) Soxta sessiya tokeni bilan boshqa foydalanuvchi ma’lumotiga kirib bo‘lmadi (503)');

    // 5. AI endpointlari sessiyasiz ishlamaydi (Gemini kvotasini begona sarflay olmaydi)
    const nlp = await fetch(`${base}/api/parse-nlp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'tushlik 45000' }),
    });
    assert.strictEqual(nlp.status, 401);
    const review = await fetch(`${base}/api/weekly-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(review.status, 401);
    console.log('✅ PASS: 5) /api/parse-nlp va /api/weekly-review autentifikatsiya talab qildi');

    // 6. Xavfsizlik headerlari: CSP frame-ancestors, eskirgan ALLOW-FROM yo'q
    const csp = health.headers.get('content-security-policy') || '';
    assert.ok(csp.includes('frame-ancestors'), 'CSP frame-ancestors bo‘lishi kerak');
    assert.ok(csp.includes('https://web.telegram.org'));
    assert.strictEqual(health.headers.get('x-frame-options'), null);
    assert.strictEqual(health.headers.get('x-content-type-options'), 'nosniff');
    console.log('✅ PASS: 6) CSP frame-ancestors headeri o‘rnatildi');
  });
}

run()
  .then(() => {
    console.log('\nServer xavfsizlik testlari muvaffaqiyatli yakunlandi!\n');
  })
  .catch(err => {
    console.error('Server xavfsizlik testida xatolik:', err);
    process.exit(1);
  });
