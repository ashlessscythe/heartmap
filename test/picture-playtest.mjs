// Profile pictures playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael crops and sets a picture,
// in both spaces at once, Riley sees it and can't change it, Yael picks one for a kid who doesn't use Heartmap, and the
// pictures change over when the space turns private. Run: node test/picture-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const page = async (name) => {
  const p = await (await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, bypassCSP: true })).newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const until = async (p, fn, arg, timeout = 15000) => {
  for (const end = Date.now() + timeout; ;) {
    if (await store(p, fn, arg)) return;
    if (Date.now() > end) throw new Error(`Timed out: ${fn}`);
    await p.waitForTimeout(100);
  }
};
const photo = { name: 'p.jpg', mimeType: 'image/jpeg', buffer: readFileSync(new URL('../native/tools/widget-preview/photo.jpg', import.meta.url)) };
const [Y, R] = [await page('Yael'), await page('Riley')];

await Y.goto(`${BASE}/app`);
await Y.click('[data-shape="family"]');
await Y.fill('input[name=me]', 'Yael');
await Y.locator('input[name=other]').nth(0).fill('Riley');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.locator('.card:has-text("Invite Riley") .code').textContent()).replace(/-/g, '');
await R.goto(`${BASE}/app#/join/${code}`);
await R.locator('input[name=of_age]').check();
await R.click('text=Join as Riley');
await R.waitForSelector('text=Almost in');
await store(Y, (S) => S.sync());
await Y.goto(`${BASE}/app#/home`);
await Y.click('.request [data-act="req-approve"]');
await R.waitForSelector('#tabs:not([hidden])');
const ids = await store(Y, async (S) => {
  const home = S.state.spaceId;
  await S.api('POST', `/api/spaces/${home}/people`, { name: 'Bo', kid: true, parents: Object.keys(S.state.people) });
  await S.api('POST', '/api/spaces', { me: { name: 'Yael' }, name: 'Friends' });
  await S.refreshSpaces(); await S.sync();
  return { home, me: S.state.meId, other: S.state.spaces.find((s) => s.id !== home).id, bo: S.people().find((p) => p.kid).id };
});

// Yael's own, dragged and zoomed, in both spaces.
await Y.goto(`${BASE}/app#/person/${ids.me}`);
await Y.setInputFiles('#sheet [data-act="pick-picture"]', photo);
await Y.waitForSelector('.crop canvas');
const px = () => Y.evaluate(() => [...document.querySelector('.crop canvas').getContext('2d').getImageData(200, 320, 1, 1).data].join());
const middle = await px();
await Y.locator('.space-menu input[type=range]').fill('1.6');
const b = await Y.locator('.crop').boundingBox();
await Y.mouse.move(b.x + 140, b.y + 140); await Y.mouse.down(); await Y.mouse.move(b.x + 200, b.y + 170, { steps: 4 }); await Y.mouse.up();
ok(await px() !== middle, 'the photo moves under the circle');
await shot(Y, 'p1-crop');
await Y.check('.space-menu [name=everywhere]');
await Y.click('[data-act="picture-save"]');
await Y.waitForSelector('#sheet .avatar.xl img[src^="blob:"]');
ok(!(await Y.locator('.space-menu').count()), 'saved, and it shows on the page at once');
await shot(Y, 'p2-me');

// Bo doesn't use Heartmap: whoever added them picks.
await Y.goto(`${BASE}/app#/person/${ids.bo}`);
await Y.setInputFiles('#sheet [data-act="pick-picture"]', photo);
await Y.click('[data-act="picture-save"]');
await Y.waitForSelector('#sheet .avatar.xl img[src^="blob:"]');
await shot(Y, 'p3-kid');

await R.goto(`${BASE}/app#/us`);
await R.waitForSelector('.item:has-text("Yael") .avatar img[src^="blob:"]');
await R.waitForSelector('.item:has-text("Bo") .avatar img[src^="blob:"]');
await shot(R, 'p4-us');
for (const id of [ids.me, ids.bo]) {
  await R.goto(`${BASE}/app#/person/${id}`);
  await R.waitForSelector('#sheet .avatar.xl img[src^="blob:"]');
  ok(!(await R.locator('#sheet [data-act="pick-picture"], #sheet [data-act="picture-remove"]').count()), 'Riley has no buttons to change it');
}
await R.goto(`${BASE}/app#/person/${await store(R, (S) => S.state.meId)}`);
await R.waitForSelector('#sheet:has-text("Add a picture")');

// Turning private: the pictures change over too, and both phones still show them.
for (const p of [Y, R]) { await store(p, (S) => S.sync()); await store(p, (S) => S.votePrivacy('on')); }
await store(Y, async (S) => { await S.sync(); await S.startPrivate(); });
await until(Y, (S) => S.state.space.e2e && S.state.space.unconverted === 0); // it syncs by itself; asking for more would keep putting it off
const raw = await store(Y, async (S, id) => { const r = await S.api('GET', `/api/spaces/${S.state.spaceId}/photos/${S.state.people[id].picture}?fresh=1`, undefined, { raw: true }); return [r.headers.get('content-type'), [...new Uint8Array(await r.arrayBuffer()).slice(0, 2)].join()]; }, ids.me);
ok(raw[0] === 'application/octet-stream' && raw[1] !== '255,216', 'the server only has the picture encrypted');
await Y.goto('about:blank'); await Y.goto(`${BASE}/app#/person/${ids.me}`);
await Y.evaluate(() => caches.delete('heartmap-photos'));
await Y.setInputFiles('#sheet [data-act="pick-picture"]', photo);
await Y.click('[data-act="picture-save"]');
await Y.waitForSelector('text=Picture saved');
await Y.waitForSelector('#sheet .avatar.xl img[src^="blob:"]');
ok(await store(Y, (S) => S.pictureOf(S.me()).e2e), 'a new one is encrypted from the start');

// The other space has its own copy; taking it away here leaves that one.
await Y.click('[data-act="picture-remove"]');
await Y.waitForSelector('#sheet:has-text("Add a picture")');
await store(Y, (S, id) => S.switchSpace(id), ids.other);
await until(Y, (S) => S.sync().then(() => !!S.pictureOf(S.me())));
ok(true, 'the other space keeps the picture it was given');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
