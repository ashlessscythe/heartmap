// One moment in several spaces, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael shares a trip from the
// couple space into the family (some of its photos, not the note), edits it in both, adds a photo later, shares
// into a private space that this device can lock for, and takes it out again. Riley and Mum only see their own side.
// Run: node test/share-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const page = async (name) => {
  // The real CSP stays on: reading photos back must work under it.
  const p = await (await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2 })).newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const store = (p, fn, arg) => p.evaluate(`import('/js/store.js').then((S) => (${fn})(S, ${JSON.stringify(arg ?? null)}))`);
const until = async (p, fn, arg, timeout = 15000) => {
  for (const end = Date.now() + timeout; ;) {
    if (await store(p, fn, arg)) return;
    if (Date.now() > end) throw new Error(`Timed out: ${fn}`);
    await p.waitForTimeout(100);
  }
};
const png = (f, name) => ({ name, mimeType: 'image/png', buffer: readFileSync(new URL(`../public/${f}`, import.meta.url)) });
const [Y, R, M] = [await page('Yael'), await page('Riley'), await page('Mum')];
async function letIn(joiner, approver) {
  await joiner.waitForSelector('text=Almost in');
  const check = (await joiner.locator('.code').textContent()).trim();
  await store(approver, (S) => S.sync());
  await approver.click(`.request:has-text("${check}") [data-act="req-approve"]`);
  await joiner.waitForSelector('#tabs:not([hidden])');
}
async function joinWith(p, code, name) {
  await p.goto(`${BASE}/app#/join/${code}`);
  await p.locator('input[name=of_age]').check();
  await p.click(`text=Join as ${name}`);
}
const open = (p, name) => store(p, async (S, n) => { await S.switchSpace(S.state.spaces.find((s) => s.name === n).id); await S.sync(); }, name);
const find = (p, title) => store(p, (S, t) => S.moments().find((m) => m.title === t)?.id || null, title);
const settled = (p) => until(p, (S) => !S.state.pending && !S.state.syncing);

await Y.goto(`${BASE}/app`);
await Y.fill('input[name=me]', 'Yael');
await Y.fill('input[name=other]', 'Riley');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.textContent('.code')).replace(/-/g, '');
await joinWith(R, code, 'Riley');
await Y.goto(`${BASE}/app#/home`);
await letIn(R, Y);

// The trip, with three photos and a note, logged before there's anywhere to share it.
await Y.click('.fab');
await Y.fill('#f-title', 'Weekend in Lisbon');
await Y.setInputFiles('input[data-act="pick-photos"]', [png('icon-512.png', 'a.png'), png('icon-192.png', 'b.png'), png('icon-180.png', 'c.png')]);
await Y.fill('textarea[name=note]', 'You looked so lovely by the river.');
await Y.click('text=Save to our story');
await Y.waitForSelector('#sheet .hero');
await settled(Y);
ok(await Y.locator('[data-act="share"]').count() === 0, 'with one space there is nothing to share into');
const tripId = await find(Y, 'Weekend in Lisbon');

const fam = await store(Y, async (S) => { const r = await S.createSpace({ myName: 'Yael', names: ['Mum'], title: 'Family', family: true }); return r.invites[0].code; });
await Y.goto(`${BASE}/app#/home`);
await joinWith(M, fam, 'Mum');
await letIn(M, Y);
await open(Y, 'Yael & Riley');

// Share it: two of the three photos, not the note.
await Y.goto(`${BASE}/app#/moment/${tripId}`);
await Y.click('[data-act="share"]');
await Y.waitForSelector('.share-menu .photos .ph');
await Y.waitForTimeout(400);
await shot(Y, 'sh1-sheet');
ok((await Y.textContent('.share-menu')).includes('Marked as there: you'), 'the sheet says who is marked as there');
ok(!(await Y.isChecked('input[name=share-note]')), 'the note is left out unless picked');
await Y.locator('.share-menu .ph').nth(2).click();
await Y.click('[data-act="share-go"]');
await Y.waitForSelector('text=Also in Family');
await Y.waitForTimeout(300);
await shot(Y, 'sh2-moment');
await until(M, (S) => S.moments().length === 1 && S.allPhotos().length === 2);
const copy = await find(M, 'Weekend in Lisbon');
await M.goto(`${BASE}/app#/moment/${copy}`);
await M.waitForSelector('#sheet .hero img[src^="blob:"]');
await shot(M, 'sh3-mum');
const mum = await M.textContent('#sheet');
ok(!mum.includes('lovely') && !mum.includes('Also in') && !mum.includes('Riley'), 'Mum sees the trip, not the note, Riley, or where it came from');
ok(mum.includes('Yael shared this from another space'), 'but that it came from another space');
await R.goto(`${BASE}/app#/moment/${tripId}`);
await until(R, (S) => Object.values(S.state.edits).some((e) => e.action === 'shared'));
await R.waitForSelector('text=Shared into another space by Yael');
ok(!(await R.content()).includes('Family'), 'Riley sees it was shared, not where');

// An edit goes to both, or just here.
const edit = async (title, both) => {
  await Y.goto(`${BASE}/app#/log/${tripId}`);
  await Y.fill('#f-title', title);
  if (!both) await Y.uncheck('input[name=also]');
  if (both) { await Y.locator('input[name=also]').scrollIntoViewIfNeeded(); await shot(Y, 'sh4-edit'); }
  await Y.click('text=Save changes');
  await Y.waitForSelector(`#sheet h2:has-text("${title}")`);
  await settled(Y);
};
await edit('Lisbon!', true);
await until(M, (S) => S.moments()[0].title === 'Lisbon!');
ok(await store(M, (S) => S.moments()[0].with.length === 1 && !S.moments()[0].note), 'the new title reached the family; its people and note are its own');
await edit('Our Lisbon', false);
await M.waitForTimeout(800);
await store(M, (S) => S.sync());
ok(await find(M, 'Lisbon!'), 'a change kept here stays here');
await store(M, async (S) => { await S.saveMoment({ ...S.moments()[0], title: 'Yael in Lisbon' }); });
await settled(M);
await store(Y, (S) => S.sync());
ok(await find(Y, 'Our Lisbon'), 'Mum changes only the family side');

// Offline: the change waits, then reaches both. The title there is Mum's, and stays.
await Y.context().setOffline(true);
await store(Y, (S, id) => S.saveMoment({ ...S.state.moments[id], sticker: 'heart' }), tripId);
await Y.context().setOffline(false);
await store(Y, (S) => S.flush());
await until(M, (S) => S.moments()[0].sticker === 'heart');
ok(await find(M, 'Yael in Lisbon'), 'only what changed is carried over');

// Another photo later.
await Y.goto(`${BASE}/app#/moment/${tripId}`);
await Y.click('[data-act="share"]');
await Y.waitForSelector('.share-menu .ph');
ok(await Y.locator('.share-menu .ph').count() === 1 && await Y.isDisabled('[data-act="share-go"]'), 'only the photo that is not there yet is offered, unpicked');
await Y.click('.share-menu .ph');
await shot(Y, 'sh5-more');
await Y.click('[data-act="share-go"]');
await until(M, (S) => S.allPhotos().length === 3);
ok(true, 'a photo added later');

// Open goes there; presenting hides it all.
await Y.click('[data-act="share-open"]');
await Y.waitForSelector('text=Also in Yael & Riley');
ok(await store(Y, (S) => S.spaceName(S.state.spaceId)) === 'Family', 'Open leads to the other side');
await store(Y, (S) => S.setPresenting(true));
await Y.waitForSelector('[data-act="share-open"]', { state: 'detached' });
ok(await Y.locator('[data-act="share"]').count() === 0, 'presenting hides the other spaces');
await store(Y, (S) => S.setPresenting(false));

// A private space: what's shared there is locked by this phone, and an edit still gets there.
await store(Y, async (S) => { await S.createSpace({ myName: 'Yael', names: [], title: 'Diary' }); await S.votePrivacy('on'); await S.startPrivate(); });
await until(Y, (S) => S.isPrivate() && S.canRead());
await open(Y, 'Yael & Riley');
await Y.goto(`${BASE}/app#/moment/${tripId}`);
await Y.click('[data-act="share"]');
await Y.waitForSelector('.share-menu input[value]');
await Y.click('.share-menu .radio:has-text("Diary")');
await Y.check('input[name=share-note]');
await Y.click('[data-act="share-go"]');
await Y.waitForSelector('text=Also in Diary');
const raw = await store(Y, async (S, id) => { const l = S.linksOf(id).find((x) => S.spaceName(x.space) === 'Diary'); return S.api('GET', `/api/spaces/${l.space}/moments/${l.moment}`); }, tripId);
ok(raw.title.startsWith('e2e1:') && !raw.note && !raw.place_name, 'the server gets only locked text for the private space');
await store(Y, (S, id) => S.saveMoment({ ...S.state.moments[id], title: 'Lisbon forever' }), tripId);
await settled(Y);
await open(Y, 'Diary');
await until(Y, (S) => S.moments()[0]?.title === 'Lisbon forever' && S.moments()[0].note?.includes('lovely') && S.allPhotos().length === 3);
await Y.goto(`${BASE}/app#/moment/${await find(Y, 'Lisbon forever')}`);
await Y.waitForFunction(() => { const i = document.querySelector('#sheet .hero img'); return i?.naturalWidth > 0; });
ok(true, 'it opens in the private space, photos too, and the edit kept its note');
const own = await store(Y, (S) => S.saveMoment({ kind: 'date', title: 'Diary day', starts_at: '2026-02-01', with: [] }));
await settled(Y);
await Y.goto(`${BASE}/app#/moment/${own}`);
await Y.click('[data-act="share"]');
await Y.click('.share-menu .radio:has-text("Family")');
ok((await Y.textContent('.share-menu')).includes('no longer end-to-end encrypted'), 'leaving a private space is said plainly');
await shot(Y, 'sh6-private');
await Y.click('[data-act="share-close"]');

// Picked while logging, offline: into the family and the private diary at once.
await open(Y, 'Yael & Riley');
await Y.goto(`${BASE}/app#/home`);
await Y.click('.fab');
await Y.fill('#f-title', 'Beach day');
await Y.setInputFiles('input[data-act="pick-photos"]', [png('icon-512.png', 'a.png'), png('icon-192.png', 'b.png')]);
await Y.fill('textarea[name=note]', 'Sand everywhere.');
ok(await Y.locator('[data-act="into"][aria-pressed="true"]').count() === 0, 'no other space is picked to begin with');
await Y.click('[data-act="into"]:has-text("Family")');
await Y.click('[data-act="into"]:has-text("Diary")');
ok(await Y.inputValue('#f-title') === 'Beach day' && await Y.inputValue('textarea[name=note]') === 'Sand everywhere.', 'picking keeps what was typed');
await Y.locator('[data-act="into"]').first().scrollIntoViewIfNeeded();
await shot(Y, 'sh7-log');
await Y.context().setOffline(true);
await Y.click('text=Save to our story');
await Y.waitForSelector('text=On its way to Family');
const beach = await find(Y, 'Beach day');
await until(Y, (S, id) => S.goingTo(id).length === 2, beach);
await store(Y, (S, id) => S.saveMoment({ ...S.state.moments[id], title: 'Beach day!' }), beach);
await Y.context().setOffline(false);
await store(Y, (S) => S.flush());
await until(M, (S) => { const m = S.moments().find((x) => x.title === 'Beach day!'); return m && S.photosOf(m.id).length === 2; });
ok(await store(M, (S) => { const m = S.moments().find((x) => x.title === 'Beach day!'); return !m.note && m.with.length === 1; }), 'it reached the family with its photos and the later title, not the note');
await settled(Y);
await Y.waitForSelector('text=Also in Diary');
ok(await store(Y, (S, id) => S.linksOf(id).length === 2 && !S.goingTo(id).length, beach), 'and the private diary');
await open(Y, 'Diary');
await until(Y, (S) => { const m = S.moments().find((x) => x.title === 'Beach day!'); return m?.e2e && S.photosOf(m.id).length === 2; });
await store(M, (S) => S.deleteMoment(S.moments().find((x) => x.title === 'Beach day!').id));
await settled(M);

// Taking it out of the family leaves the couple's.
await open(Y, 'Yael & Riley');
await Y.goto(`${BASE}/app#/moment/${tripId}`);
await Y.click('[data-act="share"]');
await Y.waitForSelector('.share-menu .radio');
await Y.click('.share-menu .radio:has-text("Family")');
await Y.click('[data-act="share-undo"]');
await until(M, (S) => S.moments().length === 0);
ok(await find(Y, 'Lisbon forever') && await store(Y, (S, id) => S.photosOf(id).length === 3, tripId), 'taken out of the family; the couple keeps it and its photos');

// The wall: one post on two walls, picked while writing it, offline.
await Y.goto(`${BASE}/app#/wall`);
await Y.click('a[href="#/write"]');
await Y.waitForSelector('.composer .into');
ok(await Y.locator('[data-act="wall-into"]').count() === 1 && await Y.locator('[data-act="wall-into"][aria-pressed="true"]').count() === 0, 'only spaces with someone else in them are offered, none picked');
await Y.fill('[data-form="post"] textarea', 'We got a puppy!');
await Y.setInputFiles('[data-act="wall-files"]', [png('icon-512.png', 'a.png'), png('icon-192.png', 'b.png')]);
await Y.click('[data-act="wall-into"]:has-text("Family")');
ok(await Y.inputValue('[data-form="post"] textarea') === 'We got a puppy!', 'picking a wall keeps the words');
await Y.waitForTimeout(300);
await shot(Y, 'sh8-composer');
await Y.context().setOffline(true);
await Y.click('[data-form="post"] button.primary');
await Y.waitForSelector('.wrow:has-text("puppy"):has-text("also in Family")');
await Y.context().setOffline(false);
await store(Y, (S) => S.flush());
const onWall = (S, t) => { const p = S.posts().find((x) => x.body === t); return p && S.photosOfPost(p.id).length === 2; };
await Promise.all([until(R, onWall, 'We got a puppy!'), until(M, onWall, 'We got a puppy!')]);
await M.goto(`${BASE}/app#/wall`);
await M.waitForSelector('.wrow:has-text("puppy")');
ok(!(await M.locator('#app').innerText()).includes('also in') && await store(M, (S) => !S.state.postLinks.length), 'it reached both with its photos; Mum isn’t told where else it is');
ok(await M.locator('.wrow:has-text("puppy") .cross-tag').count() === 1 && await R.evaluate(() => import('/js/store.js').then((S) => !S.posts().some(S.crossed))) && await store(Y, (S) => !S.posts().some(S.crossed)), 'Mum sees it is a crosspost; the original isn’t marked');
await shot(M, 'sh11-tag');
await M.click('.wrow:has-text("puppy")');
await M.waitForSelector('#sheet >> text=Yael posted this from another space');
await shot(M, 'sh12-line');
await settled(Y);
await Y.click('.wrow:has-text("puppy")');
await Y.waitForSelector('#sheet >> text=Also in Family');
await Y.click('[data-act="post-edit"]');
await Y.fill('[data-form="post-edit"] textarea', 'Her name is Biscuit');
await Y.click('[data-form="post-edit"] button.primary');
await until(M, onWall, 'Her name is Biscuit');
await shot(Y, 'sh9-post');
await Y.click('[data-act="share-open"][data-post]');
await Y.waitForSelector('#sheet >> text=Also in Yael & Riley');
ok(true, 'an edit goes to both, and Open leads to the other wall');

// An older post, put on another wall later; then deleted everywhere.
await open(Y, 'Yael & Riley');
await Y.goto(`${BASE}/app#/wall`);
await Y.click('a[href="#/write"]');
await Y.fill('[data-form="post"] textarea', 'Grandma’s soup recipe');
await Y.setInputFiles('[data-act="wall-files"]', [png('icon-512.png', 'a.png'), png('icon-192.png', 'b.png')]);
await Y.waitForSelector('.composer .ph >> nth=1');
await Y.click('[data-form="post"] button.primary');
await settled(Y);
await Y.click('.wrow:has-text("soup")');
await Y.click('[data-act="post-share"]');
await Y.click('[data-act="post-share-to"]:has-text("Family")');
await shot(Y, 'sh10-later');
await Y.click('[data-act="post-share-go"]');
await until(M, onWall, 'Grandma’s soup recipe');
await Y.waitForSelector('#sheet >> text=Also in Family');
await R.goto(`${BASE}/app#/wall`);
await R.click('.wrow:has-text("soup")');
await R.waitForSelector('#sheet [data-act="wall-report"]');
ok(await R.locator('[data-act="post-share"]').count() === 0, 'only its writer can put a post on another wall');
await Y.click('[data-act="post-delete"]');
await until(M, (S) => !S.posts().some((p) => p.body?.includes('soup')));
ok(true, 'deleting can take it off both');

ok(!errors.length, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
await browser.close();
