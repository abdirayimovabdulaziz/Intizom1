// Telegram bot: vaqt zonasi, takror yubormaslik, maxfiy kalitlar, bloklagan foydalanuvchi, chatdan yozuv qo'shish.
import assert from 'assert';
import http from 'http';

process.env.NODE_ENV = 'test';

const { default: express } = await import('express');
const { InMemoryUserStateRepository, setTestRepository } = await import('../../server/repository');
const { InMemoryBotStore, setTestBotStore } = await import('../../server/bot/store');
const { buildReminderText, dueReminders, runReminders } = await import('../../server/bot/reminders');
const { handleUpdate } = await import('../../server/bot/chat');
const { createBotRouter, deriveWebhookSecret } = await import('../../server/bot/routes');
const { classifyTelegramError, clip, createTelegramClient } = await import('../../server/bot/telegramApi');
const { validateServerConfig } = await import('../../server/config');
const { validateDomainSnapshot } = await import('../../server/validateSnapshot');

console.log('--- Telegram bot testlari ---');

const APP_URL = 'https://example.test';
const settings = (over: Record<string, unknown> = {}): any => ({
  name: 'Ali <b>',
  username: 'ali',
  timezone: 'Asia/Tashkent (UTC+5)',
  morningTime: '08:00',
  eveningTime: '21:00',
  reminderSound: true,
  aiEnabled: true,
  ...over,
});
const task = (id: string, over: Record<string, unknown> = {}): any => ({
  id, title: `Vazifa ${id}`, category: 'vazifa', date: '2026-12-12', status: 'pending', priority: 'medium', source: 'miniapp', ...over,
});
const snapshot = (over: Record<string, unknown> = {}): any => ({
  tasks: [task('t1')], habits: [], goals: [], expenses: [], activities: [], settings: settings(), ...over,
});

type Call = { method: string; payload: any };
function fakeTelegram(respond: (c: Call) => any = () => ({ ok: true, result: { message_id: 1 } })) {
  const calls: Call[] = [];
  return {
    calls,
    sent: () => calls.filter(c => c.method === 'sendMessage'),
    call: async (method: string, payload: any) => {
      calls.push({ method, payload });
      await new Promise(r => setTimeout(r, 1));
      return respond({ method, payload });
    },
  };
}
async function setup(users: Record<string, any>) {
  const repo = new InMemoryUserStateRepository();
  for (const [id, snap] of Object.entries(users)) {
    await repo.save(id, { expectedRevision: 0, operationId: `seed-${id}`, snapshot: snap });
  }
  return { repo, store: new InMemoryBotStore(repo) };
}
const kinds = (s: any, iso: string) => dueReminders(s, new Date(iso)).map(d => `${d.kind}:${d.localDate}`);
// 08:00 Toshkent = 03:00 UTC
const MORNING = new Date('2026-12-12T03:00:20Z');

// 1. Vaqt zonasi
{
  const s = settings();
  assert.deepStrictEqual(kinds(s, '2026-12-12T02:59:59Z'), []);
  assert.deepStrictEqual(kinds(s, '2026-12-12T03:00:00Z'), ['morning:2026-12-12']);
  assert.deepStrictEqual(kinds(s, '2026-12-12T03:29:59Z'), ['morning:2026-12-12']);
  assert.deepStrictEqual(kinds(s, '2026-12-12T03:30:00Z'), [], '30 daqiqadan keyin kechikkan eslatma yuborilmaydi');
  assert.deepStrictEqual(kinds(s, '2026-12-12T16:00:00Z'), ['evening:2026-12-12']);
  // Toshkentda allaqachon ertangi kun: sana UTC bo'yicha emas, foydalanuvchi bo'yicha
  assert.deepStrictEqual(kinds(settings({ morningTime: '02:00' }), '2026-12-11T21:05:00Z'), ['morning:2026-12-12']);

  // Nyu-York: yozda UTC-4, qishda UTC-5 (yorliqdagi "(UTC-4)" ga ishonilmaydi)
  const ny = settings({ timezone: 'America/New_York (UTC-4)' });
  assert.deepStrictEqual(kinds(ny, '2026-07-01T12:00:00Z'), ['morning:2026-07-01']);
  assert.deepStrictEqual(kinds(ny, '2026-12-12T12:00:00Z'), []);
  assert.deepStrictEqual(kinds(ny, '2026-12-12T13:00:00Z'), ['morning:2026-12-12']);

  // Yarim tundan oshgan kechki eslatma tugagan kunga tegishli
  const late = settings({ eveningTime: '23:50' });
  assert.deepStrictEqual(kinds(late, '2026-12-12T18:50:00Z'), ['evening:2026-12-12']);
  assert.deepStrictEqual(kinds(late, '2026-12-12T19:05:00Z'), ['evening:2026-12-12']);

  assert.deepStrictEqual(kinds(settings({ botReminders: false }), '2026-12-12T03:00:00Z'), []);
  assert.deepStrictEqual(kinds(settings({ morningTime: '99:99' }), '2026-12-12T03:00:00Z'), []);
  console.log('✅ PASS: 1) Eslatma vaqti foydalanuvchining vaqt zonasi bo‘yicha (yozgi vaqt va yarim tun bilan)');
}

// 2. Matnlar
{
  const habit = (id: string, over = {}): any => ({
    id, title: `Odat ${id}`, category: 'odat', frequency: 'daily', daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    hasQuantity: false, streak: 0, bestStreak: 0, history: {}, ...over,
  });
  // 2026-12-12 shanba (6)
  const snap = snapshot({
    tasks: [
      task('kech', { time: '18:00', title: 'A & B <script>' }), task('erta', { time: '09:00' }),
      task('bajarildi', { status: 'completed' }), task('bekor', { status: 'cancelled' }),
      task('arxiv', { isArchived: true }), task('eski', { date: '2026-12-10' }), task('ertaga', { date: '2026-12-13' }),
    ],
    habits: [
      habit('har-kuni'), habit('dushanba', { frequency: 'specific_days', daysOfWeek: [1] }),
      habit('qilingan', { history: { '2026-12-12': { completed: true } } }),
    ],
    expenses: [
      { id: 'e1', title: 'x', amount: 45000, currency: 'UZS', category: 'boshqa', date: '2026-12-12', source: 'bot' },
      { id: 'e2', title: 'y', amount: 5, currency: 'USD', category: 'boshqa', date: '2026-12-12', source: 'bot' },
      { id: 'e3', title: 'z', amount: 999, currency: 'UZS', category: 'boshqa', date: '2026-12-11', source: 'bot' },
    ],
  });
  const morning = buildReminderText('morning', snap, '2026-12-12')!;
  assert.ok(morning.includes('Bugungi vazifalar: 2 ta'));
  assert.ok(morning.indexOf('Vazifa erta') < morning.indexOf('A &amp; B &lt;script&gt;'), 'vaqt bo‘yicha tartib va HTML himoyasi');
  assert.ok(morning.includes('Ali &lt;b&gt;'));
  assert.ok(morning.includes('Odatlar: 1 ta') && morning.includes('Odat har-kuni'));
  assert.ok(!/dushanba|qilingan|bekor|arxiv|Vazifa ertaga/.test(morning));
  assert.ok(morning.includes("Muddati o'tgan vazifalar: 1 ta"));

  const evening = buildReminderText('evening', snap, '2026-12-12')!;
  assert.ok(evening.includes('Bajarilgan vazifalar: 1/3'));
  assert.ok(evening.includes('Bajarilgan odatlar: 1/2'));
  assert.ok(/45\D?000 so'm \+ 5 \$/.test(evening), evening);
  assert.ok(evening.includes('Ertaga: 1 ta vazifa'));

  assert.strictEqual(buildReminderText('morning', snapshot({ tasks: [] }), '2026-12-12'), null);
  assert.strictEqual(buildReminderText('evening', snapshot({ tasks: [] }), '2026-12-12'), null);

  const many = Array.from({ length: 300 }, (_, i) => task(`n${i}`, { title: '😀'.repeat(300) }));
  assert.ok(buildReminderText('morning', snapshot({ tasks: many }), '2026-12-12')!.length < 4096);
  assert.strictEqual(clip('😀😀😀', 2), '😀…');
  console.log('✅ PASS: 2) Ertalabki va kechki matn to‘g‘ri, HTML himoyalangan, bo‘sh kunda xabar yo‘q');
}

// 3. Bitta eslatma ikki marta yuborilmaydi
{
  const { repo, store } = await setup({
    '1': snapshot(), '2': snapshot(), 'demo-x': snapshot(), '3': snapshot({ settings: settings({ botReminders: false }) }),
  });
  const tg = fakeTelegram();
  const deps = { store, repo, telegram: tg as any, appUrl: APP_URL, now: MORNING, batchIntervalMs: 0 };
  await Promise.all([runReminders(deps), runReminders(deps), runReminders(deps)]);
  await runReminders({ ...deps, now: new Date('2026-12-12T03:07:00Z') });
  assert.deepStrictEqual(tg.sent().map(c => c.payload.chat_id).sort(), ['1', '2']);
  assert.strictEqual(tg.sent()[0].payload.reply_markup.inline_keyboard[0][0].web_app.url, APP_URL);
  // Vaqt keyinga surilsa ham o'sha kuni qayta yuborilmaydi; ertasi kuni yuboriladi
  const rec = (await repo.get('1'))!;
  await repo.save('1', {
    expectedRevision: 1, operationId: 'x', snapshot: { ...rec.snapshot, settings: settings({ morningTime: '09:00' }) },
  });
  await runReminders({ ...deps, now: new Date('2026-12-12T04:00:00Z') });
  assert.strictEqual(tg.sent().length, 2);
  await runReminders({ ...deps, now: new Date('2026-12-13T04:00:00Z') });
  assert.strictEqual(tg.sent().length, 3);
  console.log('✅ PASS: 3) Parallel va takroriy ishga tushishda har bir eslatma bir marta yuborildi; o‘chirgan odamga yuborilmadi');
}

// 4. Xatolar: blok, limit, noaniq javob
{
  const { repo, store } = await setup({ '1': snapshot() });
  const base = { store, repo, appUrl: APP_URL, batchIntervalMs: 0 };
  const fail = (reason: string) => fakeTelegram(() => ({ ok: false, reason, description: reason })) as any;

  assert.strictEqual((await runReminders({ ...base, telegram: fail('rate_limited'), now: MORNING })).retryLater, 1);
  const ok = fakeTelegram();
  const chatDeps = { repo, store, telegram: ok as any, appUrl: APP_URL };
  assert.strictEqual((await runReminders({ ...base, telegram: ok as any, now: MORNING })).sent, 1, 'limitdan keyin qayta uriniladi');

  const nextDay = new Date('2026-12-13T03:00:00Z');
  assert.strictEqual((await runReminders({ ...base, telegram: fail('unknown'), now: nextDay })).failed, 1);
  assert.strictEqual((await runReminders({ ...base, telegram: ok as any, now: nextDay })).sent, 0, 'noaniq javobdan keyin takror yuborilmaydi');

  const evening = new Date('2026-12-12T16:00:00Z');
  assert.strictEqual((await runReminders({ ...base, telegram: fail('blocked'), now: evening })).blocked, 1);
  assert.deepStrictEqual(await store.listReminderUsers(), [], 'bloklagan foydalanuvchi ro‘yxatdan chiqadi');
  // Blokdan chiqarish yoki /start eslatmani qaytaradi
  const member = (status: string) => ({ my_chat_member: { chat: { id: 1, type: 'private' }, new_chat_member: { status } } });
  await handleUpdate(member('member'), chatDeps);
  assert.strictEqual((await store.listReminderUsers()).length, 1);
  await handleUpdate(member('kicked'), chatDeps);
  assert.strictEqual((await store.listReminderUsers()).length, 0);
  await handleUpdate(
    { message: { message_id: 1, date: 1, chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'A<b>' }, text: '/start' } },
    chatDeps
  );
  assert.strictEqual((await store.listReminderUsers()).length, 1);
  const greeting = ok.sent().pop()!.payload;
  assert.ok(greeting.text.includes('A&lt;b&gt;') && greeting.reply_markup.inline_keyboard[0][0].web_app.url === APP_URL);

  // Baza o'qishda xato bersa, hech narsa yuborilmagan: keyingi safar qayta uriniladi
  const broken = { get: async () => { throw new Error('db'); }, save: repo.save.bind(repo), isLiveDatabase: () => false };
  const day3 = new Date('2026-12-14T03:00:00Z');
  assert.strictEqual((await runReminders({ ...base, repo: broken as any, telegram: ok as any, now: day3 })).retryLater, 1);
  assert.strictEqual((await runReminders({ ...base, telegram: ok as any, now: day3 })).sent, 1);

  assert.strictEqual(classifyTelegramError(403, 'Forbidden: bot was blocked by the user'), 'blocked');
  assert.strictEqual(classifyTelegramError(400, 'Bad Request: chat not found'), 'blocked');
  assert.strictEqual(classifyTelegramError(400, "Bad Request: can't parse entities"), 'rejected');
  assert.strictEqual(classifyTelegramError(429, 'Too Many Requests'), 'rate_limited');
  assert.strictEqual(classifyTelegramError(502, ''), 'unknown');
  const leaky = createTelegramClient('123:TOKEN', (async () => {
    throw new TypeError('failed https://api.telegram.org/bot123:TOKEN/x');
  }) as any);
  assert.ok(!JSON.stringify(await leaky.call('getMe', {})).includes('TOKEN'), 'xato matnida token bo‘lmasligi kerak');
  console.log('✅ PASS: 4) Bloklaganlar o‘tkazib yuboriladi, limitda qayta uriniladi, noaniq javobda takrorlanmaydi');
}

// 5. Chatdan yozuv: faqat "Saqlash" bosilganda, ikki marta bosilsa ham bitta
{
  const { repo, store } = await setup({ '7': snapshot() });
  const tg = fakeTelegram();
  const deps = { repo, store, telegram: tg as any, appUrl: APP_URL };
  const sentAt = Date.parse('2026-12-12T09:00:00Z') / 1000;
  const msg = (id: number, text: string, from = 7) => ({
    message_id: id, date: sentAt, chat: { id: from, type: 'private' }, from: { id: from }, text,
  });
  const press = (data: string, original: any, from = 7) => ({
    callback_query: {
      id: 'q', from: { id: from }, data,
      message: { message_id: 900, chat: { id: 7, type: 'private' }, reply_to_message: original },
    },
  });
  const ask = async (m: any) => {
    await handleUpdate({ message: m }, deps);
    return tg.sent().pop()!.payload;
  };
  const saveData = (p: any) => p.reply_markup.inline_keyboard[0][0].callback_data as string;
  const revision = async () => (await repo.get('7'))!.revision;

  const lunch = msg(10, 'tushlik 45000');
  const prompt = await ask(lunch);
  assert.ok(/45\D?000 so'm/.test(prompt.text) && prompt.text.includes('Saqlaymi?'), prompt.text);
  const save = saveData(prompt);
  assert.ok(Buffer.byteLength(save) <= 64);
  assert.strictEqual(await revision(), 1, 'tasdiqlamasdan yozilmaydi');

  await handleUpdate(press('cancel', lunch), deps);
  await handleUpdate(press(save, { ...lunch, text: 'tushlik 99000' }), deps);
  await handleUpdate(press(save, undefined), deps);
  assert.strictEqual(await revision(), 1, 'bekor qilingan, tahrirlangan yoki o‘chirilgan xabar saqlanmaydi');

  await handleUpdate(press(save, lunch), deps);
  await handleUpdate(press(save, lunch), deps);
  let rec = (await repo.get('7'))!;
  assert.strictEqual(rec.snapshot.expenses.length, 1);
  const { amount, currency, date, source } = rec.snapshot.expenses[0];
  assert.deepStrictEqual({ amount, currency, date, source }, { amount: 45000, currency: 'UZS', date: '2026-12-12', source: 'bot' });
  assert.ok(validateDomainSnapshot(rec.snapshot).isValid);

  const meet = msg(11, 'vazifa: ertaga soat 15:30 hisobot yuborish');
  await handleUpdate(press(saveData(await ask(meet)), meet), deps);
  rec = (await repo.get('7'))!;
  assert.ok(rec.snapshot.tasks.some(t => t.date === '2026-12-13' && t.time === '15:30'));
  assert.strictEqual(rec.snapshot.tasks.length, 2, 'oldingi vazifa saqlanib qoladi');

  // Saqlash paytida boshqa qurilma yozib ulgursa: ikkala o'zgarish ham qoladi
  const taxi = msg(12, 'taksi 20000');
  const taxiSave = saveData(await ask(taxi));
  let raced = false;
  const racing = {
    isLiveDatabase: () => false,
    get: repo.get.bind(repo),
    save: async (id: string, input: any) => {
      if (!raced) {
        raced = true;
        const cur = (await repo.get(id))!;
        await repo.save(id, {
          expectedRevision: cur.revision,
          operationId: 'other-device',
          snapshot: { ...cur.snapshot, tasks: [task('boshqa'), ...cur.snapshot.tasks] },
        });
      }
      return repo.save(id, input);
    },
  };
  await handleUpdate(press(taxiSave, taxi), { ...deps, repo: racing as any });
  rec = (await repo.get('7'))!;
  assert.ok(raced && rec.snapshot.tasks.some(t => t.id === 'boshqa') && rec.snapshot.expenses.some(e => e.amount === 20000));

  // Begona odam tugmani bosa olmaydi; guruhda jim; hisobi yo'q odamga ilovani ochish aytiladi
  const before = await revision();
  await handleUpdate(press(save, lunch, 8), deps);
  assert.strictEqual(await revision(), before);
  const n = tg.calls.length;
  await handleUpdate({ message: { ...lunch, chat: { id: -100, type: 'group' } } }, deps);
  assert.strictEqual(tg.calls.length, n);
  assert.ok((await ask(msg(1, 'tushlik 45000', 55))).text.includes('Avval ilovani'));
  assert.strictEqual(await repo.get('55'), null);

  // Qo'llab-quvvatlanmagan yozuvlar tugmasiz, tushuntirish bilan
  for (const text of ['5g kreatin', 'odat: har kuni 20 sahifa kitob', 'daromad: 500000 ish haqi']) {
    const r = await ask(msg(20, text));
    assert.ok(!JSON.stringify(r.reply_markup).includes('save:'), `${text} -> ${r.text}`);
  }
  console.log('✅ PASS: 5) Chat yozuvi faqat tasdiqdan keyin, bir marta, boshqa qurilma o‘zgarishini yo‘qotmasdan saqlandi');
}

// 6. Maxfiy kalitlar
{
  const TOKEN = '123456:TEST-TOKEN';
  const CRON = 'c'.repeat(40);
  const { repo, store } = await setup({});
  setTestRepository(repo);
  setTestBotStore(store);
  const serve = async (
    handler: any,
    fn: (post: (path: string, headers?: any, body?: any) => Promise<Response>) => Promise<void>
  ) => {
    const server = http.createServer(handler);
    await new Promise<void>(r => server.listen(0, () => r()));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    try {
      await fn((path, headers = {}, body = {}) =>
        fetch(base + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
        })
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>(r => server.close(() => r()));
    }
  };

  let currentHook = '';
  const tg = fakeTelegram(c => ({ ok: true, result: c.method === 'getWebhookInfo' ? { url: currentHook } : true }));
  const botApp = (over: Record<string, unknown> = {}) => {
    const app = express();
    app.use(express.json());
    app.use(createBotRouter({ botToken: TOKEN, cronSecret: CRON, appUrl: APP_URL, telegram: tg as any, ...over }));
    return app;
  };
  const start = { message: { message_id: 1, date: 1, chat: { id: 5, type: 'private' }, from: { id: 5 }, text: '/start' } };
  const hook = 'X-Telegram-Bot-Api-Secret-Token';
  const auth = { Authorization: `Bearer ${CRON}` };

  await serve(botApp(), async post => {
    for (const path of ['/api/cron/reminders', '/api/telegram/setup']) {
      for (const h of [{}, { Authorization: 'Bearer wrong' }, { Authorization: CRON }, { Authorization: 'Bearer ' }]) {
        assert.strictEqual((await post(path, h)).status, 401, path);
      }
    }
    for (const h of [{}, { [hook]: 'wrong' }, { [hook]: TOKEN }, { [hook]: CRON }]) {
      assert.strictEqual((await post('/api/telegram/webhook', h, start)).status, 401);
    }
    assert.strictEqual(tg.calls.length, 0, 'kalitsiz so‘rov hech narsa yubormaydi');

    const cron = await post('/api/cron/reminders', auth);
    assert.strictEqual(cron.status, 200);
    assert.strictEqual((await cron.json()).due, 0);
    assert.strictEqual((await post('/api/telegram/webhook', { [hook]: deriveWebhookSecret(TOKEN) }, start)).status, 200);
    assert.strictEqual(tg.sent().length, 1);

    currentHook = 'https://other.example/hook';
    assert.strictEqual((await post('/api/telegram/setup', auth)).status, 409, 'begona webhook bosib yozilmaydi');
    assert.ok(!tg.calls.some(c => c.method === 'setWebhook'));
    currentHook = '';
    const setupRes = await post('/api/telegram/setup', auth);
    assert.strictEqual(setupRes.status, 200);
    const set = tg.calls.find(c => c.method === 'setWebhook')!.payload;
    assert.strictEqual(set.url, `${APP_URL}/api/telegram/webhook`);
    assert.strictEqual(set.secret_token, deriveWebhookSecret(TOKEN));
    assert.ok(/^[A-Za-z0-9_-]{1,256}$/.test(set.secret_token));
    assert.ok(!JSON.stringify(await setupRes.json()).includes(set.secret_token));
  });

  await serve(botApp({ cronSecret: undefined }), async post => {
    assert.strictEqual((await post('/api/cron/reminders', { Authorization: 'Bearer undefined' })).status, 503);
  });
  await serve(botApp({ botToken: '' }), async post => {
    assert.strictEqual((await post('/api/telegram/webhook', { [hook]: deriveWebhookSecret('') }, start)).status, 503);
  });
  assert.strictEqual(validateServerConfig({ NODE_ENV: 'test', CRON_SECRET: 'short' }).cronSecret, undefined);
  assert.strictEqual(validateServerConfig({ NODE_ENV: 'test', CRON_SECRET: CRON }).cronSecret, CRON);
  assert.notStrictEqual(deriveWebhookSecret(TOKEN), deriveWebhookSecret('999:OTHER'));

  // Haqiqiy server (Vercel handler) orqali ham yopiq
  const { default: handler } = await import('../../server/vercelHandler');
  await serve(handler, async post => {
    for (const path of ['cron/reminders', 'telegram/setup', 'telegram/webhook']) {
      const { status } = await post(`/api?__path=${path}`);
      assert.ok([401, 503].includes(status), `${path}: ${status}`);
    }
  });
  setTestRepository(null);
  setTestBotStore(null);
  console.log('✅ PASS: 6) Webhook, cron va setup manzillari kalitsiz yopiq');
}

// 7. Yoqish/o'chirish sozlamasi bulutga saqlanadi
{
  const off = validateDomainSnapshot(snapshot({ settings: settings({ botReminders: false }) }));
  assert.strictEqual(off.sanitizedSnapshot?.settings?.botReminders, false);
  const old = validateDomainSnapshot(snapshot());
  assert.ok(old.isValid && !('botReminders' in old.sanitizedSnapshot!.settings!));
  assert.strictEqual(validateDomainSnapshot(snapshot({ settings: settings({ botReminders: 'no' }) })).isValid, false);
  console.log('✅ PASS: 7) botReminders sozlamasi tekshiruvdan o‘tib saqlanadi, eski ma’lumotlar o‘zgarmaydi');
}

console.log('🎉 Telegram bot testlari muvaffaqiyatli o‘tdi');
