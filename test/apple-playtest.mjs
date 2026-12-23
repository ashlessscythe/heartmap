// Sign in with Apple in a real browser. Needs no wrangler: it serves public/ and the real worker itself, on an
// in-memory database, with a stand-in for Apple (fake-apple.mjs), since Apple's own sign-in can't run in a test.
// Run: node test/apple-playtest.mjs [screenshot-dir]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from '../src/worker.js';
import { fakeD1 } from './fake-d1.mjs';
import { fakeFetch, idToken, apple, P8 } from './fake-apple.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const OUT = process.argv[2] || '/tmp';
const PUB = path.join(import.meta.dirname, '..', 'public');
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
fakeFetch({ others: true });
const env = {
  DB: fakeD1(), HEARTMAP_DATA_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))), APNS_KEY: P8, APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456',
  PHOTOS: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} }, HUB: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('{}') }) },
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, ...(chunks.length && { body: Buffer.concat(chunks) }) }), env, { waitUntil: () => {} });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  const file = path.join(PUB, url.pathname === '/app' ? 'app.html' : path.normalize(url.pathname));
  if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  const csp = fs.readFileSync(path.join(PUB, '_headers'), 'utf8').match(/Content-Security-Policy: (.*)/)[1];
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'content-security-policy': csp }); res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
env.PUBLIC_ORIGIN = BASE;

const browser = await chromium.launch();
const errors = [];
/** A phone or computer. `who` is the Apple Account it is signed in to; app: true is the iPhone app. */
async function device(name, who, { app = false, theme = null } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.who = who;
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  if (theme) await p.addInitScript((t) => localStorage.setItem('heartmap-theme', t), theme);
  if (app) {
    await p.exposeFunction('appleSheet', async (nonce) => {
      if (!p.who) return null;
      const code = `sheet-${Math.random()}`, client = 'info.tonysapps.heartmap';
      apple.codes.set(code, { sub: p.who, client, nonce });
      return { id_token: await idToken(p.who, nonce, client), code };
    });
    await p.addInitScript(() => { globalThis.HeartmapNative = { api: '', web: location.origin, platform: 'ios', apple: { signIn: (n) => globalThis.appleSheet(n) } }; });
  }
  // Apple's page: says yes as `who` (or no), and sends the browser back with the answer in the fragment.
  await p.route('https://appleid.apple.com/**', async (route) => {
    const q = new URL(route.request().url()).searchParams;
    ok(q.get('response_mode') === 'fragment' && q.get('response_type') === 'code id_token' && !q.has('scope') && /^[0-9a-f]{64}$/.test(q.get('nonce')), `${name}: asks Apple for no name or email`);
    let back;
    if (!p.who) back = new URLSearchParams({ state: q.get('state'), error: 'user_cancelled_authorize' });
    else {
      const code = `web-${Math.random()}`;
      apple.codes.set(code, { sub: p.who, client: q.get('client_id'), nonce: q.get('nonce'), redirect: q.get('redirect_uri') });
      back = new URLSearchParams({ state: p.badState || q.get('state'), code, id_token: await idToken(p.who, q.get('nonce'), q.get('client_id')) });
    }
    await route.fulfill({ status: 200, contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(`${q.get('redirect_uri')}#${back}`)})</script>` });
  });
  return p;
}
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const S = (p, expr) => p.evaluate(`import('/js/store.js').then((S) => ${expr})`);
async function start(p, me, other) {
  await p.fill('input[name=me]', me);
  await p.fill('input[name=other]', other);
  await p.check('input[name=of_age]');
  await p.click('text=Start our story');
  await p.waitForSelector('#tabs:not([hidden])');
}
const spaces = async (p) => (await S(p, 'S.state.spaces.map((s) => s.name)')).sort().join();

// Ana has Heartmap in a browser already, and links Apple from Us.
const ana = await device('Ana', 'apple-ana');
await ana.goto(`${BASE}/app`);
await start(ana, 'Ana', 'Ben');
await S(ana, "S.createSpace({ myName: 'Ana', names: ['Mum'], title: 'Family' }).then(() => 0)");
await ana.goto(`${BASE}/app#/us`);
await ana.waitForSelector('#apple-card .btn.apple');
await ana.locator('#apple-card').scrollIntoViewIfNeeded();
await shot(ana, 'a1-us-link');
ana.who = null;
await ana.click('[data-act="apple-link"]');
await ana.waitForURL(/#\/us$/); await ana.waitForSelector('#apple-card .btn.apple');
ok(await S(ana, 'S.state.apple') === null, 'closing Apple\'s page changes nothing');
ana.who = 'apple-ana'; ana.badState = 'forged';
await ana.click('[data-act="apple-link"]');
await ana.waitForSelector('text=didn’t come back from Apple');
ok(await S(ana, 'S.state.apple') === null, 'an answer to a question this page didn\'t ask is refused');
ana.badState = null;
await ana.click('[data-act="apple-link"]');
await ana.waitForSelector('text=Linked since');
ok(!/id_token|code=/.test(ana.url()), 'Apple\'s answer is gone from the address');
await ana.locator('#apple-card').scrollIntoViewIfNeeded();
await shot(ana, 'a2-us-linked');

// A new iPhone, and another browser: everything is back.
for (const [name, opts] of [['new iPhone', { app: true }], ['laptop', {}]]) {
  const p = await device(name, 'apple-ana', opts);
  await p.goto(`${BASE}/app`);
  await p.waitForSelector('#apple-setup .btn.apple');
  await shot(p, `a3-welcome-${opts.app ? 'app' : 'web'}`);
  await p.click('[data-act="apple-signin"]');
  await p.waitForSelector('#tabs:not([hidden])');
  ok(await spaces(p) === 'Ana & Ben,Family', `${name}: both spaces are back`);
}

// Someone new taps it first: nothing is there yet, and it's linked once they start.
const cy = await device('Cy', 'apple-cy', { app: true });
await cy.goto(`${BASE}/app`);
await cy.click('[data-act="apple-signin"]');
await cy.waitForSelector('text=isn’t linked to a Heartmap yet');
await shot(cy, 'a4-not-linked');
await start(cy, 'Cy', 'Dee');
await cy.goto(`${BASE}/app#/us`);
await cy.waitForSelector('text=Linked since');
ok(true, 'someone new is linked by starting a space');
const cy2 = await device('Cy again', 'apple-cy', { app: true });
await cy2.goto(`${BASE}/app`);
await cy2.click('[data-act="apple-signin"]');
await cy2.waitForSelector('#tabs:not([hidden])');
ok(await spaces(cy2) === 'Cy & Dee', 'and gets back in');

// Closing the sheet in the app; unlinking.
const shy = await device('Shy', null, { app: true, theme: 'night' });
await shy.goto(`${BASE}/app`);
await shy.click('[data-act="apple-signin"]');
await shy.waitForSelector('#apple-setup .btn.apple:not([disabled])');
await shot(shy, 'a5-welcome-night');
await cy.click('[data-act="apple-unlink"]');
await cy.waitForSelector('#apple-card .btn.apple');
ok(apple.revoked.length === 1, 'unlinking tells Apple');

// Where it isn't set up, nothing shows.
apple.enabled = new Set();
env.DB.raw.exec("DELETE FROM config WHERE k = 'apple_ready'"); (await import('../src/worker.js')).resetSchemaCache();
const none = await device('None', 'x');
await none.goto(`${BASE}/app`);
await none.waitForSelector('text=Who is this for?'); await none.waitForTimeout(500);
ok(await none.locator('.btn.apple').count() === 0, 'not offered while it isn\'t set up');

ok(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close(); server.close();
