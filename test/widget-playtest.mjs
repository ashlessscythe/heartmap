// Home Screen widget playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): the web app with a stand-in
// for the iPhone side (HeartmapNative.widget) that keeps what it is handed. What's logged reaches the widget, what's
// hidden or limited doesn't, a lock takes titles and photos off, two spaces stay apart, a tap opens the moment in the
// right space, and signing out leaves nothing.
// Run: node test/widget-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const p = await (await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, bypassCSP: true })).newPage();
p.on('pageerror', (e) => errors.push(e.message));
p.on('dialog', (d) => d.accept());
// The stand-in lives in localStorage, so it outlasts a reload like the Keychain does.
await p.addInitScript(() => {
  const get = () => JSON.parse(localStorage.getItem('test-widget') || '{"data":null,"photos":{}}');
  const put = (v) => localStorage.setItem('test-widget', JSON.stringify(v));
  globalThis.HeartmapNative = { api: '', web: location.origin, widget: {
    photos: async () => Object.keys(get().photos),
    set: async ({ data, photos, keep }) => { const all = { ...get().photos, ...photos }; put({ data, photos: Object.fromEntries(Object.entries(all).filter(([k]) => keep.includes(k))) }); },
    clear: async () => put({ data: null, photos: {} }),
  } };
});
const store = (fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const kept = () => p.evaluate(() => { const v = JSON.parse(localStorage.getItem('test-widget') || 'null'); return { data: v?.data ? JSON.parse(v.data) : null, text: v?.data || '', photos: v?.photos || {} }; });
const until = async (test, msg) => { for (let i = 0; i < 100; i++) { const k = await kept(); if (test(k)) { ok(true, msg); return k; } await p.waitForTimeout(150); } console.log((await kept()).text.slice(0, 800)); throw new Error('FAIL: ' + msg); };
const days = (n, years = 0) => { const d = new Date(); return new Date(d.getFullYear() - years, d.getMonth(), d.getDate() + n, 12).toLocaleDateString('en-CA'); };
const now = days(0);
const space = (k, i = 0) => k.data?.spaces[i]?.days[now] || {};

await p.goto(`${BASE}/app`);
await p.fill('input[name=me]', 'Yael');
await p.fill('input[name=other]', 'Riley');
await p.check('input[name=of_age]');
await p.click('text=Start our story');
await p.waitForSelector('.code');
const plan = await store((S, day) => S.saveMoment({ kind: 'plan', title: 'Lake weekend', starts_at: day }), days(3));
const old = await store((S, day) => S.saveMoment({ kind: 'date', title: 'First snow', starts_at: day }), days(0, 2));
await store((S, day) => S.saveMoment({ kind: 'plan', title: 'Secret party', starts_at: day, discreet: true }), days(1));
await store((S, day) => S.saveMoment({ kind: 'plan', title: 'Limited thing', starts_at: day, private: true }), days(2));
await store(async (S, [id, b64]) => { const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await S.addPhoto(id, new File([b], 'p.png', { type: 'image/png' })); await S.flush(); }, [old, readFileSync(new URL('../public/icon-512.png', import.meta.url)).toString('base64')]);
let k = await until((x) => space(x).next?.title === 'Lake weekend' && space(x).memory?.photo && x.photos[space(x).memory.photo], 'the plan, and the memory with its photo, reach the widget');
ok(space(k).next.big === '3' && space(k).memory.title === 'First snow' && space(k).memory.when === '2 years ago', 'three days to go, two years ago');
ok(!/Secret party|Limited thing/.test(k.text), 'a hidden and a limited moment do not');
ok(Buffer.from(Object.values(k.photos)[0], 'base64').subarray(0, 2).toString('hex') === 'ffd8', 'the photo is a readable JPEG');

await p.goto(`${BASE}/app#/you/widgets`);
await p.locator('#widget-card').scrollIntoViewIfNeeded();
await p.locator('#widget-card').screenshot({ path: `${OUT}/w1-card.png` });
ok(await p.isChecked('[data-act="widget-words"]'), 'titles and photos are on without a lock');
await p.goto(`${BASE}/app#/you/lock`);
await p.click('[data-act="lock-set"]');
await p.fill('input[name=code]', '2468'); await p.fill('input[name=again]', '2468');
await p.click('text=Save passcode');
k = await until((x) => x.data && !/Lake weekend|First snow|Us/.test(JSON.stringify(space(x))) && !Object.keys(x.photos).length && !x.text.includes('Lake'), 'setting a passcode takes titles and photos off');
await p.goto(`${BASE}/app#/you/widgets`);
ok(space(k).next.big === '3' && !(await p.isChecked('[data-act="widget-words"]')), 'the countdown stays, and the switch shows off');
await p.locator('label.switch:has([data-act="widget-words"])').click();
await until((x) => x.text.includes('Lake weekend') && Object.keys(x.photos).length === 1, 'switching it on brings them back');
await p.goto(`${BASE}/app#/you/lock`);
await p.click('[data-act="lock-off"]');
await p.fill('input[name=old]', '2468');
await p.click('#lock-form .btn.primary');

// A second space, on screen; the widget keeps the first one too, and a tap on it opens it.
const first = await store((S) => S.state.spaceId);
await store((S) => S.createSpace({ myName: 'Yael', names: ['Mum'], title: 'Family', family: true, ofAge: true }).then(() => 1));
await store((S, day) => S.saveMoment({ kind: 'plan', title: 'Sunday roast', starts_at: day }), days(5));
k = await until((x) => x.data?.spaces.length === 2 && x.text.includes('Sunday roast') && x.text.includes('Lake weekend'), 'both spaces are there');
const of = (id) => k.data.spaces.find((s) => s.id === id).days[now].next.title;
ok(of(first) === 'Lake weekend' && k.data.current !== first && of(k.data.current) === 'Sunday roast', 'each with its own plan');
await p.evaluate(([s, m]) => { location.hash = `#/in/${s}/moment/${m}`; }, [first, plan]);
await p.waitForSelector('#sheet:has-text("Lake weekend")');
ok(await store((S) => S.state.spaceId) === first && (await p.evaluate(() => location.hash)) === `#/moment/${plan}`, 'a tap opens the moment in its own space');
await p.evaluate(([s]) => { location.hash = `#/in/${s}/moment/nothere`; }, [first]);
await p.waitForSelector('.page .wordmark');
ok(await p.evaluate(() => location.hash) === '#/home', 'a moment that is gone opens Home');
await store((S, id) => S.deleteMoment(id), plan);
await until((x) => !x.text.includes('Lake weekend'), 'a deleted plan leaves the widget');

await store((S) => { S.signOutHere(); });
await p.waitForURL((u) => u.pathname === '/'); // the app's own page there; the website's landing page here
await p.goto(`${BASE}/app`);
await p.waitForSelector('input[name=me]');
await p.waitForTimeout(2500);
k = await kept();
ok(!k.data && !Object.keys(k.photos).length, 'signing out leaves nothing');
if (errors.length) throw new Error(errors.join('\n'));
await browser.close();
console.log('widget playtest passed');
