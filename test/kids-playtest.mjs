// Kids playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael starts a family with Dan, Mum and two
// kids they write about. Theo (8) never uses the app; Nora (14) joins like anyone else. Parents-only moments, the shared
// gift list, the age question, and a phone that was in 1.23's kid mode when it updated.
// Run: node test/kids-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const page = async (name) => {
  const p = await (await browser.newContext({ ...devices['iPhone 13'], bypassCSP: true })).newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const shot = (p, name, full = true) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const settle = async (p) => { await store(p, async (S) => { await S.flush(); await S.sync(); }); };
const text = (p) => p.locator('body').innerText();
const [Y, D, M, N] = [await page('Yael'), await page('Dan'), await page('Mum'), await page('Nora')];

await Y.goto(`${BASE}/app`);
await Y.click('[data-shape="family"]');
await Y.fill('input[name=me]', 'Yael');
await Y.click('[data-act="circle-more"]');
for (const [i, [name, rel]] of [['Dan', 'Partner'], ['Mum', 'Grandparent'], ['Theo', 'Kid']].entries()) {
  await Y.locator('input[name=other]').nth(i).fill(name);
  await Y.locator('select[name=rel]').nth(i).selectOption(rel);
}
await Y.waitForSelector('[data-kid]:not([hidden]) input:checked');
await shot(Y, 'k1-setup');
await Y.click('text=Start our story');
await Y.waitForSelector('.err:has-text("ages 13 and up")');
ok(!(await store(Y, (S) => S.state.token)), 'nobody starts without saying they’re 13 or older');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
await Y.waitForSelector('.eyebrow:has-text("Kids")');
ok(!(await text(Y)).includes('Invite Theo'), 'a kid gets no invite');
await shot(Y, 'k2-us');

const code = async (n) => (await Y.locator(`.card:has-text("Invite ${n}") .code`).textContent()).replace(/-/g, '');
async function join(p, name, c, by = Y) {
  await p.goto(`${BASE}/app#/join/${c}`);
  await p.click(`text=Join as ${name}`);
  await p.waitForSelector('.err:has-text("ages 13 and up")');
  await p.check('input[name=of_age]');
  await p.click(`text=Join as ${name}`);
  await p.waitForSelector('text=Almost in');
  await by.goto(`${BASE}/app#/home`);
  await store(by, (S) => S.sync());
  await by.click('.request [data-act="req-approve"]');
  await p.waitForSelector('#tabs:not([hidden])');
}
const [dan, mum] = [await code('Dan'), await code('Mum')];
await join(D, 'Dan', dan);
await join(M, 'Mum', mum);

// Theo's page: Dan is added as the other parent, and Mum can look but not touch.
await Y.goto(`${BASE}/app#/us`);
await Y.click('.item:has-text("Theo")');
await Y.waitForSelector('text=Theo’s parents');
await Y.click('[data-act="kid-parent"]:has-text("Dan")');
await Y.waitForSelector('text=You and Dan keep this page together');
await Y.fill('form[data-kind="gift"] textarea', 'A real telescope');
await Y.click('text=Tuck it away');
await settle(Y);
await shot(Y, 'k3-kid-page');
await Y.evaluate(() => { const s = document.querySelector('#sheet'); s.scrollTop = 1e5; });
await shot(Y, 'k3b-kid-page', false);
await settle(D); await D.goto(`${BASE}/app#/us`); await D.click('.item:has-text("Theo")');
await D.waitForSelector('text=A real telescope');
ok((await text(D)).includes('Yael’s idea') && (await text(D)).includes('You and Yael share this list'), 'both parents share the gift list');
await settle(M); await M.goto(`${BASE}/app#/us`); await M.click('.item:has-text("Theo")');
await M.waitForSelector('text=Only Theo’s parents can change');
ok(!(await text(M)).includes('telescope') && !(await M.locator('[data-act="kid-parent"], [data-act="kid-remove"], [data-act="person"]').count()), 'Mum can’t change the page and sees no parents’ gift list');
await shot(M, 'k4-mum');

// Parents only.
await Y.goto(`${BASE}/app#/log`);
await Y.fill('#f-title', 'Dinner, just us two');
await Y.locator('input[name=sees][value=parents]').check();
await Y.locator('input[name=sees][value=parents]').scrollIntoViewIfNeeded();
await shot(Y, 'k5-form', false);
await Y.click('text=Save to our story');
await Y.waitForSelector('text=Parents only: you and Dan');
await store(Y, (S) => S.saveMoment({ kind: 'happening', title: 'Zoo lights', starts_at: '2026-01-05', place_name: 'City Zoo', lat: 1, lng: 2, with: S.people().map((p) => p.id) }));
await settle(Y);
await D.goto(`${BASE}/app#/home`); await settle(D);
ok((await text(D)).includes('Dinner, just us two') && (await text(D)).includes('Parents only'), 'the other parent sees it, marked');
await M.goto(`${BASE}/app#/home`); await settle(M);
ok((await text(M)).includes('Zoo lights') && !(await text(M)).includes('Dinner, just'), 'their grandmother doesn’t');
await shot(D, 'k6-dan-home');

// A second space of Yael's, which must not show before the passcode.
await store(Y, async (S) => { const fam = S.state.spaceId; await S.createSpace({ myName: 'Yael', names: ['Riley'] }); await S.saveMoment({ kind: 'date', title: 'Secret date', starts_at: '2026-02-02', with: [] }); await S.flush(); await S.switchSpace(fam); });

// Yael's phone is as 1.23 left it while Theo had it: the flag, the parents' passcode, his copy, a change not sent yet.
await store(Y, async (S) => {
  const te = new TextEncoder(), space = S.state.spaceId, id = S.myKids()[0].id;
  const k = await crypto.subtle.importKey('raw', te.encode('4711'), 'PBKDF2', false, ['deriveBits']);
  const hash = [...new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('ab'), iterations: 1000 }, k, 256))].map((x) => x.toString(16).padStart(2, '0')).join('');
  await S.kvSet(`space:${space}#${id}`, { meId: id, rev: 1, format: 3, people: {}, moments: {} });
  await new Promise((res) => { const r = indexedDB.open('heartmap', 1); r.onsuccess = () => { const t = r.result.transaction('outbox', 'readwrite'); t.objectStore('outbox').add({ type: 'moment', id: 'kidmoment-1', space, as: id, body: { kind: 'happening', title: 'I lost a tooth', starts_at: '2026-01-06', with: [] } }); t.oncomplete = res; }; });
  localStorage.setItem('heartmap-kid-lock', JSON.stringify({ salt: 'ab', iter: 1000, hash }));
  localStorage.setItem('heartmap-kid', JSON.stringify({ space, id, name: 'Theo' }));
  localStorage.setItem('heartmap-handed', 'on');
});
await Y.waitForTimeout(400); // the space on screen is saved a moment after a switch
await Y.goto(`${BASE}/app#/home`); await Y.reload();
await Y.waitForSelector('.lock:has-text("Give the phone to a parent")');
ok(!/Dinner, just|Zoo lights|Secret date/.test(await text(Y)), 'nothing of the parent’s shows before the passcode');
await shot(Y, 'k7-updated', false);
await Y.fill('.lock input', '0000'); await Y.click('.lock button:has-text("Unlock")');
await Y.waitForSelector('text=That isn');
await Y.reload(); await Y.waitForSelector('.lock');
await Y.fill('.lock input', '4711'); await Y.click('.lock button:has-text("Unlock")');
await Y.waitForSelector('text=Dinner, just us two');
await Y.waitForSelector('text=I lost a tooth');
await settle(Y);
const after = await store(Y, async (S) => ({ who: S.me().display_name, by: S.state.moments['kidmoment-1'].written_by === S.state.meId, copy: !!(await S.kvGet(`space:${S.state.spaceId}#${S.myKids()[0].id}`)), left: Object.keys(localStorage).filter((k) => /^heartmap-(kid|handed)/.test(k)), pending: S.state.pending }));
ok(after.who === 'Yael' && after.by && !after.copy && !after.left.length && !after.pending, `then it’s the parent’s phone, and what Theo wrote is kept (${JSON.stringify(after)})`);
await Y.reload(); await Y.waitForSelector('text=Dinner, just us two');
ok(!(await Y.locator('.lock').count()), 'and it asks only once');
ok(!(await Y.locator('[data-act="switch-writer"], [data-act="hand-over"]').count()), 'no way to hand the phone to a kid');

// Nora, 14, joins on her own phone.
await Y.goto(`${BASE}/app#/us`);
await Y.click('[data-act="add-person"]');
await Y.fill('[data-form="add-person"] input[name=name]', 'Nora');
await Y.click('[data-form="add-person"] [data-r="Kid"]');
await Y.selectOption('select[name=bmonth]', '1'); await Y.selectOption('select[name=bday]', '1');
await Y.fill('input[name=byear]', String(new Date().getFullYear() - 14));
await Y.locator('[data-form="add-person"] .chip:has-text("Dan") input').check();
await shot(Y, 'k15-add');
await Y.click('[data-form="add-person"] button.primary');
await Y.click('.item:has-text("Nora")');
await Y.click('#sheet [data-act="invite"]');
await Y.waitForSelector('#sheet .code');
await join(N, 'Nora', (await Y.locator('#sheet .code').textContent()).replace(/-/g, ''), D);
await N.waitForSelector('text=Zoo lights');
ok(!(await text(N)).includes('Dinner, just'), 'Nora doesn’t see what’s for parents');
await N.goto(`${BASE}/app#/us`);
ok(/Import and export/.test(await text(N)), 'Nora is a member like anyone else');
await shot(N, 'k16-nora-us');
await Y.goto(`${BASE}/app#/us`); await settle(Y); await Y.click('.item:has-text("Dan")');
await Y.click('[data-act="person"]');
ok(!(await Y.locator('[data-act="propose-remove"]').count()), 'neither parent can remove the other');

// A parent alone with a kid they write about: nobody to share with yet, so no wall.
const P = await page('Pat');
await P.goto(`${BASE}/app`);
await P.click('[data-shape="family"]');
await P.fill('input[name=me]', 'Pat');
await P.locator('input[name=other]').first().fill('Bo');
await P.locator('select[name=rel]').first().selectOption('Kid');
await P.check('input[name=of_age]');
await P.click('text=Start our story');
await P.waitForSelector('.item:has-text("Bo")');
ok(!(await P.locator('[data-tab="wall"]').isVisible()), 'no wall with only a kid’s page');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
