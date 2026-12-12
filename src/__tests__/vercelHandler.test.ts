import assert from 'assert';
import fs from 'fs';
import http from 'http';

// Imports are hoisted, so NODE_ENV has to be set before the handler is loaded dynamically
process.env.NODE_ENV = 'test';
const { default: handler, PATH_PARAM, restoreApiUrl } = await import('../../server/vercelHandler');

console.log('--- Vercel funksiyasi testlari ---');

// 1. Asl manzil ikkala holatda ham tiklanadi
assert.strictEqual(restoreApiUrl('/api/health'), '/api/health');
assert.strictEqual(restoreApiUrl('/api/health?__path=health'), '/api/health');
assert.strictEqual(restoreApiUrl('/api?__path=health'), '/api/health');
assert.strictEqual(restoreApiUrl('/api?__path=sync%2Fstate'), '/api/sync/state');
assert.strictEqual(restoreApiUrl('/api/index?__path=sync/state&a=1'), '/api/sync/state?a=1');
assert.strictEqual(restoreApiUrl('/api?__path='), '/api');
assert.strictEqual(restoreApiUrl(undefined), '/');
console.log('✅ PASS: 1) Asl API manzili ikkala rewrite holatida ham tiklanadi');

// 2. vercel.json handler bilan bir xil parametr nomini ishlatadi
const vercelConfig = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
assert.ok(vercelConfig.rewrites[0].destination.includes(`${PATH_PARAM}=$1`));
console.log('✅ PASS: 2) vercel.json va handler parametri mos');

// 3. Express marshrutlari ikkala holatda ham ishlaydi
async function run() {
  const server = http.createServer(handler);
  await new Promise<void>(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    for (const url of ['/api/health?__path=health', '/api?__path=health']) {
      const res = await fetch(base + url);
      assert.strictEqual(res.status, 200, url);
      assert.strictEqual((await res.json()).appName, 'Kunlik Yordamchi API');
    }
    const state = await fetch(`${base}/api?__path=sync/state`);
    assert.strictEqual(state.status, 401);
    console.log('✅ PASS: 3) Express marshrutlari ikkala holatda ham ishladi');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

// 4. NODE_ENV berilmasa ham Vercel funksiyasi dev qoidalariga tushib qolmaydi
async function checkForcedProduction() {
  delete process.env.NODE_ENV;
  await import('../../server/forceProduction?unset' as string);
  assert.strictEqual(process.env.NODE_ENV, 'production');
  process.env.NODE_ENV = 'test';
  console.log('✅ PASS: 4) NODE_ENV berilmasa funksiya production rejimida ishlaydi');
}

await run();
await checkForcedProduction();
