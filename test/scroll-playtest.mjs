// Scrolling playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): news that arrives mid-flick waits for the
// page to come to rest, each tab keeps its place, and tapping the open tab goes back to the top. (The spring at the ends
// is iOS's own: check it on an iPhone.)
// Run: node test/scroll-playtest.mjs [base-url]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const p = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
const errors = [];
p.setDefaultTimeout(10000);
p.on('pageerror', (e) => errors.push(e.message));
const cdp = await p.context().newCDPSession(p);
const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at == null ? [] : [{ x: 180, y: at }] });
const flick = async () => {
  await touch('touchStart', 560);
  for (let at = 540; at >= 200; at -= 20) { await touch('touchMove', at); await p.waitForTimeout(8); }
  await touch('touchEnd');
};
const y = () => p.evaluate(() => Math.round(scrollY));
const save = (title) => p.evaluate((t) => import('/js/store.js').then((S) => S.saveMoment({ kind: 'date', title: t, starts_at: new Date().toISOString().slice(0, 10) })), title);

await p.goto(`${BASE}/app`);
await p.fill('input[name=me]', 'Yael');
await p.fill('input[name=other]', 'Riley');
await p.check('input[name=of_age]');
await p.click('text=Start our story');
await p.waitForSelector('.code');
await p.goto(`${BASE}/app#/us`);
await p.waitForSelector('.page');
await p.waitForTimeout(1500); // the first sync

// News in the middle of a flick
await p.evaluate(() => {
  document.querySelector('#app .page').dataset.old = '1';
  window.seen = { moving: 0, replaced: 0 }; let last = scrollY, at = 0;
  addEventListener('scroll', () => { if (scrollY !== last) { last = scrollY; at = performance.now(); } });
  new MutationObserver(() => { if (!document.querySelector('[data-old]') && !window.seen.replaced) window.seen.replaced = performance.now() - at; }).observe(document.querySelector('#app'), { childList: true });
});
const going = flick();
await p.waitForFunction(() => scrollY > 40);
await save('Mid-flick');
ok(await p.evaluate(() => !!document.querySelector('[data-old]')), 'news in the middle of a flick leaves the page alone');
await going;
await p.waitForFunction(() => !document.querySelector('[data-old]'));
ok(await p.evaluate(() => window.seen.replaced) >= 100, 'and it shows once the page is still');
await p.waitForTimeout(300);
const us = await y();
ok(us > 200, `the page stayed where the flick took it (${us})`);

// Tabs
await p.click('[data-tab="calendar"]');
await p.waitForSelector('.cal');
ok(await y() === 0, 'another tab opens at its top');
await p.evaluate(() => { location.hash = '#/us'; });
await p.waitForFunction((n) => Math.abs(scrollY - n) < 3, us);
ok(true, 'coming back finds the same place');
await p.click('[data-tab="calendar"]');
await p.waitForSelector('.cal');
await p.evaluate(() => scrollTo(0, 60));
await p.waitForFunction(() => scrollY > 0);
await p.click('[data-tab="calendar"]');
await p.waitForFunction(() => scrollY === 0);
ok(true, 'tapping the open tab goes back to the top');

// A sheet, even a short one, has something to spring
await p.evaluate(() => import('/js/store.js').then((S) => { location.hash = `#/moment/${Object.keys(S.state.moments)[0]}`; }));
await p.waitForSelector('#sheet .inner');
ok(await p.evaluate(() => { const s = document.querySelector('#sheet'); return s.scrollHeight > s.clientHeight && s.scrollWidth <= s.clientWidth; }), 'an open moment scrolls up and down only');
ok(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close();
