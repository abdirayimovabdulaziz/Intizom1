import assert from 'assert';
import { decideStartupSync, stableStringify } from '../services/syncService';

console.log('--- Sinxronlash qaror mantig‘i testlari ---');

const base = {
  hasCloudRecord: true,
  cloudRevision: 5,
  localItems: 3,
  boundAccountId: '42',
  currentAccountId: '42',
  storedRevision: 5,
  localDirty: false,
  snapshotsEqual: false,
};

// 1. JSONB kalit tartibi farqi "farq" deb hisoblanmaydi
{
  const a = { tasks: [{ id: 't1', title: 'A', meta: { x: 1, y: 2 } }], settings: { name: 'N', timezone: 'Asia/Tashkent' } };
  const b = { settings: { timezone: 'Asia/Tashkent', name: 'N' }, tasks: [{ meta: { y: 2, x: 1 }, title: 'A', id: 't1' }] };
  assert.notStrictEqual(JSON.stringify(a), JSON.stringify(b));
  assert.strictEqual(stableStringify(a), stableStringify(b));
  assert.strictEqual(stableStringify({ a: undefined, b: 1 }), stableStringify({ b: 1 }));
  console.log('✅ PASS: 1) stableStringify kalit tartibiga bog‘liq emas');
}

// 2. Bulut o'zgarmagan, lokal o'zgarishsiz → ziddiyat EMAS
{
  assert.strictEqual(decideStartupSync(base), 'in_sync');
  console.log('✅ PASS: 2) Bulut o‘zgarmagan va lokal o‘zgarishsiz bo‘lsa oyna chiqmaydi');
}

// 3. Bulut o'zgarmagan, lokalda saqlanmagan o'zgarish → yuklash (ziddiyat emas)
{
  assert.strictEqual(decideStartupSync({ ...base, localDirty: true }), 'push_local');
  console.log('✅ PASS: 3) Ilova yopilishidan oldingi saqlanmagan o‘zgarish bulutga yuboriladi');
}

// 4. Boshqa qurilma bulutni yangilagan, lokal toza → bulutni jim yuklash
{
  assert.strictEqual(decideStartupSync({ ...base, storedRevision: 3 }), 'import_cloud');
  console.log('✅ PASS: 4) Boshqa qurilmadagi yangilanish avtomatik yuklandi');
}

// 5. Ikkala tomon ham o'zgargan → haqiqiy ziddiyat
{
  assert.strictEqual(decideStartupSync({ ...base, storedRevision: 3, localDirty: true }), 'conflict');
  console.log('✅ PASS: 5) Ikkala tomonda o‘zgarish bo‘lsa foydalanuvchidan so‘raladi');
}

// 6. Revision ma'lum emas yoki boshqa akkaunt → ehtiyotkorlik bilan ziddiyat
{
  assert.strictEqual(decideStartupSync({ ...base, storedRevision: null }), 'conflict');
  assert.strictEqual(decideStartupSync({ ...base, boundAccountId: '7' }), 'conflict');
  assert.strictEqual(decideStartupSync({ ...base, storedRevision: null, snapshotsEqual: true }), 'in_sync');
  console.log('✅ PASS: 6) Noma’lum holatda ma’lumot jimgina ustiga yozilmaydi');
}

// 7. Bo'sh holatlar
{
  assert.strictEqual(decideStartupSync({ ...base, localItems: 0 }), 'import_cloud');
  assert.strictEqual(decideStartupSync({ ...base, hasCloudRecord: false }), 'offer_migration');
  assert.strictEqual(decideStartupSync({ ...base, hasCloudRecord: false, localItems: 0 }), 'both_empty');
  console.log('✅ PASS: 7) Bo‘sh lokal / bo‘sh bulut holatlari to‘g‘ri hal qilindi');
}

// 8. Lokalda hammasi o'chirilgan, lekin bulutga yetib bormagan → o'chirish qaytarilmaydi
{
  assert.strictEqual(decideStartupSync({ ...base, localItems: 0, localDirty: true }), 'push_local');
  assert.strictEqual(decideStartupSync({ ...base, localItems: 0, localDirty: true, storedRevision: 3 }), 'conflict');
  assert.strictEqual(decideStartupSync({ ...base, localItems: 0, localDirty: true, storedRevision: null }), 'import_cloud');
  console.log('✅ PASS: 8) Saqlanmagan o‘chirishlar bulutdan qayta tiklanmaydi');
}

console.log('\nSinxronlash mantig‘i testlari muvaffaqiyatli yakunlandi!\n');
