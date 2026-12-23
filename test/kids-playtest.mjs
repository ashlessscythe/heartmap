// Kids playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael starts a family with Dan, Mum and two
// kids. Theo (8) uses Yael's phone and Nora (14) joins on her own. Parents-only moments, the switches, asking, handing
// the phone over and taking it back, and what stays out of a kid's reach.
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
await Y.waitForSelector('.eyebrow:has-text("Kids")');
ok(!(await text(Y)).includes('Invite Theo'), 'a kid gets no invite');
await shot(Y, 'k2-us');

const code = async (n) => (await Y.locator(`.card:has-text("Invite ${n}") .code`).textContent()).replace(/-/g, '');
async function join(p, name, c, by = Y) {
  await p.goto(`${BASE}/app#/join/${c}`);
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
await Y.waitForSelector('text=What Theo can do');
await Y.click('[data-act="kid-parent"]:has-text("Dan")');
await Y.waitForSelector('text=You and Dan have the same controls');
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
ok(!(await text(M)).includes('telescope') && !(await M.locator('[data-act="kid-can"], [data-act="hand-over"], [data-act="person"]').count()), 'Mum sees no switches and no parents’ gift list');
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

// A second space of Yael's, which Theo must not reach.
await store(Y, async (S) => { const fam = S.state.spaceId; await S.createSpace({ myName: 'Yael', names: ['Riley'] }); await S.saveMoment({ kind: 'date', title: 'Secret date', starts_at: '2026-02-02', with: [] }); await S.flush(); globalThis.couple = S.state.spaceId; await S.switchSpace(fam); });
const couple = await Y.evaluate(() => globalThis.couple);

// Hand the phone over, from Home.
await Y.goto(`${BASE}/app#/home`);
await Y.click('[data-act="switch-writer"]');
await shot(Y, 'k7-menu', false);
await Y.click('.writer-menu [data-act="hand-over"]');
await Y.fill('.space-menu input[name=code]', '4711');
await Y.fill('.space-menu input[name=again]', '4711');
await shot(Y, 'k8-passcode', false);
await Y.click('.space-menu button.primary');
await Y.waitForSelector('.space-pill.kid:has-text("Theo")');
await Y.waitForSelector('text=Zoo lights');
await settle(Y);
await shot(Y, 'k9-theo-home');
ok(!(await text(Y)).includes('Dinner, just') && !(await Y.locator('[data-act="spaces"]').count()), 'Theo’s Home: no parents-only moment, no other space');
const held = await store(Y, async (S) => { const copy = await S.kvGet(`space:${S.state.spaceId}#${S.state.meId}`); return JSON.stringify([S.state.spaces, S.state.moments, S.state.notes, copy]); });
ok(!/Dinner, just|Secret date|telescope/.test(held), 'nor anything of them in what the kid’s view holds');
for (const r of [`in/${couple}/home`, 'new', 'join/ABCDEFGHJKMN', 'wait']) {
  await Y.evaluate((h) => { location.hash = h; }, `#/${r}`);
  await Y.waitForFunction(() => location.hash === '#/home');
}
ok(!(await store(Y, (S, id) => S.switchSpace(id), couple)), 'links and switching to another space don’t work');
await Y.reload(); await Y.waitForSelector('.space-pill.kid');
ok(!(await Y.locator('.lock').count()), 'a reload stays with Theo');
await Y.goto(`${BASE}/app#/us`);
await Y.waitForSelector('text=What you can do here');
ok(!/Export|Your devices|App lock|Delete my data|Make this space private/.test(await text(Y)), 'Us has none of the grown-up settings');
await shot(Y, 'k10-theo-us');

// Theo logs something, can't delete it, and asks; also asks to change others' moments.
await Y.click('[data-act="ask-can"][data-k="edit"]');
await Y.waitForSelector('text=Asked');
await Y.goto(`${BASE}/app#/log`);
await Y.fill('#f-title', 'I lost a tooth');
ok(!(await Y.locator('input[name=sees], input[name=discreet]').count()), 'no who-can-see-it for a kid');
await Y.click('text=Save to our story');
await Y.waitForSelector('[data-act="ask-delete"]');
await settle(Y);
await Y.click('[data-act="ask-delete"]');
await Y.waitForSelector('text=You asked to delete this');
await shot(Y, 'k11-theo-moment');
const zoo = await store(Y, (S) => S.moments().find((m) => m.title === 'Zoo lights').id);
await Y.evaluate((id) => { location.hash = `#/moment/${id}`; }, zoo);
await Y.waitForSelector('#sheet:has-text("Zoo lights")');
ok(!(await Y.locator('#sheet [aria-label="Edit"]').count()), 'someone else’s moment can’t be edited');
await Y.goto(`${BASE}/app#/wall`);
await Y.fill('.composer textarea', 'Look at my gap!');
await Y.click('.composer button.primary');
await Y.waitForSelector('.post:has-text("Look at my gap!")');
await settle(Y);
await shot(Y, 'k12-theo-wall');

// Dan answers, and turns the wall and the map off: Theo's screen follows.
await settle(D);
await D.waitForSelector('.ask:has-text("I lost a tooth")');
await shot(D, 'k13-asks');
await D.click('.ask:has-text("I lost a tooth") [data-act="ask-yes"]');
await D.click('.ask:has-text("Can I change other") [data-act="ask-yes"]');
await D.waitForFunction(() => !document.querySelector('.ask'));
await D.goto(`${BASE}/app#/us`); await D.click('.item:has-text("Theo")');
for (const k of ['wall', 'map']) { await D.locator(`[data-act="kid-can"][data-k="${k}"]`).click(); await D.waitForFunction((x) => !document.querySelector(`[data-k="${x}"]`).checked, k); await settle(D); }
await Y.waitForFunction(() => document.querySelector('[data-tab="wall"]').hidden && document.querySelector('[data-tab="map"]').hidden);
await Y.evaluate((id) => { location.hash = `#/moment/${id}`; }, zoo);
await Y.waitForSelector('#sheet [aria-label="Edit"]');
ok(!(await text(Y)).includes('City Zoo') && !JSON.stringify(await store(Y, (S) => S.state.posts)).includes('gap'), 'no places and no wall any more, but Theo may edit now');
ok(!(await store(Y, (S) => S.moments().map((m) => m.title))).includes('I lost a tooth'), 'the moment is gone');

// Theo hides nothing by going offline, and can't get out without the passcode.
await Y.goto(`${BASE}/app#/home`);
await Y.click('[data-act="take-back"]');
await Y.fill('.lock input', '0000'); await Y.click('.lock button:has-text("Unlock")');
await Y.waitForSelector('text=That isn');
await shot(Y, 'k14-lock', false);
await Y.fill('.lock input', '4711'); await Y.click('.lock button:has-text("Unlock")');
await Y.waitForSelector('[data-act="spaces"]');
await Y.waitForSelector('text=Dinner, just us two');
ok(await store(Y, (S) => S.me().display_name) === 'Yael' && (await store(Y, (S) => S.state.spaces.length)) === 2, 'the phone is Yael’s again, other space and all');
ok(await store(Y, (S) => S.moments().find((m) => m.title === 'Zoo lights').place_name) === 'City Zoo', 'and so are the places');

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
await N.waitForSelector('text=Yael and Dan set this');
ok(!/Export|App lock|Give the phone back/.test(await text(N)), 'Nora’s Us has her own settings only');
await shot(N, 'k16-nora-us');
await Y.goto(`${BASE}/app#/us`); await settle(Y); await Y.click('.item:has-text("Dan")');
await Y.click('[data-act="person"]');
ok(!(await Y.locator('[data-act="propose-remove"]').count()), 'neither parent can remove the other');

// A parent alone with a kid, in a private space: the phone itself keeps places from the kid. Then the kid is removed
// from another device while they have the phone.
const P = await page('Pat');
await P.goto(`${BASE}/app`);
await P.click('[data-shape="family"]');
await P.fill('input[name=me]', 'Pat');
await P.locator('input[name=other]').first().fill('Bo');
await P.locator('select[name=rel]').first().selectOption('Kid');
await P.click('text=Start our story');
await P.waitForSelector('.item:has-text("Bo")');
ok(await P.locator('[data-tab="wall"]').isVisible(), 'a parent alone with a kid has a wall');
await store(P, async (S) => { await S.votePrivacy('on'); await S.startPrivate(); });
await store(P, async (S) => { await S.saveMoment({ kind: 'happening', title: 'Picnic', starts_at: '2026-03-03', place_name: 'Hidden Lake', lat: 1, lng: 2, with: [] }); await S.flush(); const k = S.myKids()[0].id; await S.kidPost(k, 'can', { can: { map: false, edit: true } }); });
await P.goto(`${BASE}/app#/us`); await P.click('.item:has-text("Bo")');
await P.click('#sheet [data-act="hand-over"]');
await P.fill('.space-menu input[name=code]', '4711'); await P.fill('.space-menu input[name=again]', '4711');
await P.click('.space-menu button.primary');
await P.waitForSelector('text=Picnic');
ok(!(await text(P)).includes('Hidden Lake'), 'in a private space too, no places for a kid without them');
await store(P, async (S) => { const m = S.moments()[0]; await S.saveMoment({ ...m, title: 'Picnic!' }); await S.flush(); });
await store(P, async (S) => { const { space, id } = S.state.kid; await fetch(`/api/spaces/${space}/people/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${S.state.token}` } }); await S.sync(); });
await P.waitForSelector('text=Give the phone back to a parent');
await P.click('[data-act="take-back"]');
await P.fill('.lock input', '4711'); await P.click('.lock button:has-text("Unlock")');
await P.waitForSelector('text=Picnic!');
ok(await store(P, (S) => S.moments()[0].place_name) === 'Hidden Lake', 'a kid’s edit keeps the place they weren’t shown');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
