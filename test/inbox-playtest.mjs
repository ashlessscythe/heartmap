// The iPhone share sheet's other half, against `npx wrangler dev` (default http://127.0.0.1:8787): with a stand-in for
// the native inbox, Yael shares a link to the wall, photos into a moment on the day they were taken, words into a moment
// being written and a link into another space, and cancels one; it waits while presenting and while locked.
// Run: node test/inbox-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const p = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
p.setDefaultTimeout(10000);
p.on('pageerror', (e) => errors.push(e.message));
let asked = [], answer = true;
p.on('dialog', (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
// What native-entry.js offers, with the "Keychain" in localStorage so it outlives a reload like the real one.
await p.addInitScript(() => {
  const list = () => JSON.parse(localStorage.getItem('test-shared') || '[]');
  globalThis.HeartmapNative = { web: location.origin, shared: {
    pending: async () => list(),
    open: async (b) => b.map((x) => ({ ...x, items: x.items.map((it) => (it.data ? { ...it, file: new File([Uint8Array.from(atob(it.data), (c) => c.charCodeAt(0))], 'shared', { type: it.kind === 'video' ? 'video/mp4' : 'image/png' }) } : it)) })),
    discard: async (ids) => localStorage.setItem('test-shared', JSON.stringify(list().filter((x) => !ids.includes(x.id)))),
  } };
});
const share = (items, title = '', tell = true) => p.evaluate(([i, t, now]) => {
  localStorage.setItem('test-shared', JSON.stringify([...JSON.parse(localStorage.getItem('test-shared') || '[]'), { id: crypto.randomUUID(), title: t, items: i }]));
  if (now) dispatchEvent(new Event('heartmap:shared'));
}, [items, title, tell]);
const left = () => p.evaluate(() => JSON.parse(localStorage.getItem('test-shared') || '[]').length);
const store = (fn) => p.evaluate(`import('/js/store.js').then((S) => (${fn})(S))`);
const photo = (f, taken) => ({ kind: 'photo', data: readFileSync(new URL(`../public/${f}`, import.meta.url)).toString('base64'), taken });
const text = (t) => ({ kind: 'text', text: t });
const go = (h) => p.evaluate((x) => { location.hash = `#/${x}`; }, h);
const shot = (n) => p.waitForTimeout(350).then(() => p.screenshot({ path: `${OUT}/inbox-${n}.png` }));
const menu = p.locator('.shared-menu');
const pick = (to) => p.click(`.shared-menu [data-to="${to}"]`);

// Shared before Heartmap is set up: it waits.
await p.goto(`${BASE}/app`);
await share([text('https://a.example/early')]);
await p.waitForSelector('.toast:has-text("Set up Heartmap first")');
await p.fill('input[name=me]', 'Yael');
await p.fill('input[name=other]', 'Riley');
await p.check('input[name=of_age]');
await p.click('text=Start our story');
await menu.waitFor();
ok(await p.locator('input[name="shared-to"]').count() === 0, 'once set up it asks, with no space to pick when there is one');
await p.click('[data-act="shared-drop"]');
ok(await menu.count() === 0 && await left() === 0, 'closing it forgets it');

// A link to the wall.
await go('home');
await share([text('Check this out! https://vm.tiktok.com/ZM8abc123/'), text('https://vm.tiktok.com/ZM8abc123/')]);
await menu.waitFor();
await shot('1-link');
await pick('wall');
const post = p.locator('form[data-form="post"] textarea');
await post.waitFor();
ok(await post.inputValue() === 'Check this out! https://vm.tiktok.com/ZM8abc123/', 'the words and link are in a new post, the link once');
ok(await left() === 0, 'and no longer waiting');
await shot('2-post');
await p.click('form[data-form="post"] button.primary');
await p.locator('.wrow:has-text("Check this out")').click();
const link = p.locator('#sheet .body a.link');
await link.waitFor();
ok(await link.getAttribute('href') === 'https://vm.tiktok.com/ZM8abc123/' && await link.getAttribute('target') === '_blank', 'the posted link can be tapped');
await shot('3-posted');

// Photos into a moment, on the day the first was taken.
await go('home');
await share([photo('icon-512.png', '2026-08-14T19:20:00'), photo('icon-192.png'), photo('icon-180.png'), photo('icon-192.png'), photo('icon-512.png')]);
await menu.waitFor();
await shot('4-photos');
await pick('moment');
await p.waitForSelector('form[data-form="moment"]');
ok(await p.inputValue('input[name=day]') === '2026-08-14' && await p.locator('#f-photos .ph').count() === 5, 'all five photos are in a new moment on the day they were taken');

// A video on the wall.
const clip = path.join(mkdtempSync(path.join(tmpdir(), 'heartmap-inbox-')), 'clip.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', clip]);
const video = { kind: 'video', data: readFileSync(clip).toString('base64') };
await go('home');
await share([video]);
await p.waitForSelector('.shared-menu .ph .vid');
await p.waitForSelector('.shared-menu .ph img');
await shot('5-video');
await pick('wall');
await p.waitForSelector('form[data-form="post"] .photos .vid');
await p.click('form[data-form="post"] button.primary');
await p.waitForSelector('.wrow .im .vid', { timeout: 40000 });
ok(await store((S) => S.posts().some((x) => S.photosOfPost(x.id)[0]?.video)), 'a shared video is posted');

// Something else while that is being written.
await share([photo('icon-512.png'), photo('icon-192.png')]);
await menu.waitFor();
await pick('moment');
await p.waitForSelector('form[data-form="moment"]');
await p.fill('#f-title', 'Beach evening');
answer = false;
await share([text('Remember the sunset')]);
await menu.waitFor();
await pick('wall');
ok(asked.length === 1 && await menu.count() === 1, 'leaving an unsaved moment asks first');
await shot('7-writing');
await pick('form');
ok(await p.inputValue('textarea[name=note]') === 'Remember the sunset' && await p.inputValue('#f-title') === 'Beach evening' && await p.locator('#f-photos .ph').count() === 2, 'or it goes into what is being written');
await p.click('text=Save to our story');
await p.waitForSelector('#sheet .hero');
ok(await store((S) => S.moments().find((m) => m.title === 'Beach evening')?.title) === 'Beach evening', 'saved');
answer = true;

// A web page into another space, as a moment named after it.
await store((S) => S.createSpace({ myName: 'Yael', names: ['Mum'], title: 'Family', family: true }));
await go('home');
await p.waitForSelector('.page');
await store((S) => S.switchSpace(S.state.spaces.find((s) => s.name !== 'Family').id));
await share([text('https://museum.example/night')], 'A night at the museum');
await menu.waitFor();
await p.locator('.shared-menu label:has-text("Family")').click();
await shot('6-spaces');
await pick('moment');
await p.waitForSelector('form[data-form="moment"]');
ok(await p.inputValue('#f-title') === 'A night at the museum' && await p.inputValue('textarea[name=note]') === 'https://museum.example/night', 'the page’s name is the title and its link the note');
ok((await p.textContent('.in-space')).includes('Family'), 'in the space that was picked');

// Presenting, then locked: it waits.
await go('home');
await store((S) => S.setPresenting(true));
await share([text('A secret')]);
await p.waitForSelector('.toast:has-text("Stop presenting")');
ok(await menu.count() === 0 && await left() === 1, 'nothing shows while presenting');
await store((S) => S.setPresenting(false));
await p.evaluate(async () => (await import('/js/lock.js')).setLock('2468'));
await p.reload();
await p.waitForSelector('.lock');
await p.waitForTimeout(500);
ok(await menu.count() === 0, 'or while locked');
await p.fill('.lock input', '2468');
await p.click('.lock button.primary');
await menu.waitFor();
ok((await menu.textContent()).includes('A secret'), 'and asks once unlocked');
await share([text('And another')]);
await p.waitForSelector('.shared-menu .words:has-text("And another")');
ok((await menu.locator('.words').textContent()).includes('A secret'), 'a second share joins the first');
ok(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close();
