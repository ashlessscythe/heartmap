// Several spaces playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael and Riley pair up, Yael
// starts a family space, Mum joins it, and Yael goes back and forth: nothing leaks between the two, unsent changes and
// photos land where they were made, hearts from the other space show up, notifications open the right space, presenting
// hides the switcher, a private space's key is only used for that space, and leaving one keeps the other.
// Run: node test/spaces-playtest.mjs [base-url] [screenshot-dir]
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
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
// Asked again until it's true (waitForFunction takes the promise itself for a yes).
const until = async (p, fn, arg, timeout = 15000) => {
  for (const end = Date.now() + timeout; ;) {
    if (await store(p, fn, arg)) return;
    if (Date.now() > end) throw new Error(`Timed out: ${fn}`);
    await p.waitForTimeout(100);
  }
};
const photo = { name: 'p.png', mimeType: 'image/png', buffer: readFileSync(new URL('../public/icon-512.png', import.meta.url)) };
const [Y, R, M] = [await page('Yael'), await page('Riley'), await page('Mum')];
async function letIn(joiner, approver) {
  await joiner.waitForSelector('text=Almost in');
  const check = (await joiner.locator('.code').textContent()).trim();
  await store(approver, (S) => S.sync());
  await approver.click(`.request:has-text("${check}") [data-act="req-approve"]`);
}
async function pick(p, name) {
  await p.click('.space-pill');
  await p.click(`.space-menu [data-act="open-space"]:has-text("${name}")`);
  await until(p, (S, n) => S.spaceName(S.state.spaceId) === n && !S.state.syncing && S.state.space?.id === S.state.spaceId, name);
}
async function log(p, title, withPhoto) {
  await p.click('.fab');
  await p.fill('#f-title', title);
  if (withPhoto) await p.setInputFiles('input[data-act="pick-photos"]', photo);
  await p.click('text=Save to our story');
  await p.waitForSelector(`#sheet:has-text("${title}") .top [data-act="back"]`);
}

await Y.goto(`${BASE}/app`);
await Y.fill('input[name=me]', 'Yael');
await Y.fill('input[name=other]', 'Riley');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.textContent('.code')).replace(/-/g, '');
await R.goto(`${BASE}/app#/join/${code}`);
await R.locator('input[name=of_age]').check();
await R.click('text=Join as Riley');
await Y.goto(`${BASE}/app#/home`);
await letIn(R, Y);
await R.waitForSelector('#tabs:not([hidden])');
ok(await Y.locator('.space-pill').count() === 0, 'with one space there is no switcher');
await log(Y, 'Rooftop dinner', true);
await Y.goto(`${BASE}/app#/us`);
ok((await Y.locator('.seg button').allTextContents()).join() === 'Our space,You', 'settings: our space, and you');
await shot(Y, 's1-us-one-space');
await Y.click('[data-act="settings-side"][data-k="you"]');
await Y.waitForSelector('.me-row');
await shot(Y, 's1-you');
await Y.click('a[href="#/you/spaces"]');

// A second space, from Us.
await Y.click('#spaces-card a[href="#/new"]');
await Y.waitForSelector('text=Who is this space for?');
ok(await Y.getAttribute('[data-shape="family"]', 'aria-pressed') === 'true', 'after the couple, Family is offered first');
ok(await Y.inputValue('input[name=me]') === 'Yael', 'my name is filled in');
await Y.fill('input[name=title]', 'Family');
await Y.click('[data-shape="circle"]');
await Y.click('[data-shape="family"]');
ok(await Y.inputValue('input[name=title]') === 'Family', 'the space name survives picking a shape');
await Y.locator('input[name=other]').nth(0).fill('Mum');
await Y.locator('input[name=other]').nth(1).fill('Dan');
await shot(Y, 's2-new-space');
await Y.click('text=Start this space');
await Y.waitForSelector('.space-pill:has-text("Family")');
ok((await store(Y, (S) => S.moments().length)) === 0, 'the new space starts empty');
const mumCode = (await Y.locator('.card:has-text("Invite Mum") .code').textContent()).replace(/-/g, '');
await M.goto(`${BASE}/app#/join/${mumCode}`);
await M.locator('input[name=of_age]').check();
await M.click('text=Join as Mum');
await Y.goto(`${BASE}/app#/home`);
await letIn(M, Y);
await M.waitForSelector('#tabs:not([hidden])');
await log(Y, 'Sunday lunch');
await Y.goto(`${BASE}/app#/home`);
await shot(Y, 's3-home-family');
await M.waitForSelector('text=Sunday lunch');
ok(!(await M.content()).includes('Rooftop'), 'Mum sees the family moment and nothing of the couple');

// Back and forth, across the tabs.
await pick(Y, 'Yael & Riley');
await Y.waitForSelector('text=Rooftop dinner');
ok(!(await Y.locator('#app').innerText()).includes('Sunday lunch'), 'the couple space shows only its own');
for (const t of ['calendar', 'gallery', 'map', 'us']) { await Y.goto(`${BASE}/app#/${t}`); await Y.waitForSelector('.space-pill:has-text("Yael & Riley")'); await Y.waitForTimeout(300); await shot(Y, `s4-${t}`); }
await Y.reload();
await Y.waitForSelector('.space-pill:has-text("Yael & Riley")');
ok(true, 'the open space is remembered after a reload');

// A theme of its own: only the space it was picked for wears it, also after a restart.
const look = (p) => p.evaluate(() => document.documentElement.dataset.theme);
await Y.goto(`${BASE}/app#/us/theme`);
await Y.click('[data-act="theme"][data-t="mint"]');
await Y.click('[data-act="theme-for"][data-k="own"]');
await Y.click('[data-act="theme"][data-t="night"]');
await Y.evaluate(() => document.querySelector('.themes-for').scrollIntoView({ block: 'center' }));
await shot(Y, 's4-theme');
await pick(Y, 'Family');
ok(await look(Y) === 'mint', 'the other space keeps the usual theme');
await pick(Y, 'Yael & Riley');
await Y.waitForTimeout(600); // the open space is saved shortly after
await Y.reload();
await Y.waitForSelector('.space-pill:has-text("Yael & Riley")');
ok(await look(Y) === 'night', 'a space wears its own theme, also after a reload');
await Y.goto(`${BASE}/app#/us/theme`);
await Y.click('[data-act="theme-for"][data-k="all"]');
ok(await look(Y) === 'mint', 'back to the usual theme');
await Y.click('[data-act="theme"][data-t="blush"]');

// Hearts and news from the space that isn't open.
await Y.goto(`${BASE}/app#/home`);
await M.goto(`${BASE}/app#/home`);
await Y.waitForTimeout(1500);
await M.click('[data-act="quick"]:has-text("Big hug")');
await Y.waitForSelector('.tap-burst .from:has-text("Family")');
await shot(Y, 's5-heart-from-family');
await Y.waitForSelector('.space-pill .news');
await Y.click('.space-pill');
await Y.waitForSelector('.space-menu button:has-text("Family") .new');
await Y.waitForTimeout(3500);
await shot(Y, 's6-menu');
await Y.click('.space-menu', { position: { x: 5, y: 600 } });
await pick(Y, 'Family');
await Y.waitForSelector('.space-pill');
ok(await Y.locator('.space-pill .news').count() === 0, 'opening the space clears its dot');

// Offline: a change in each space, then switch away before they are sent.
await Y.context().setOffline(true);
await store(Y, (S) => S.saveMoment({ kind: 'date', title: 'Family, offline', starts_at: '2026-03-01' }));
await store(Y, async (S) => S.switchSpace(S.state.spaces.find((s) => s.name !== 'Family').id));
ok((await store(Y, (S) => S.moments().map((m) => m.title).join())) === 'Rooftop dinner', 'switching works offline, from the copy on the phone');
await store(Y, (S) => S.saveMoment({ kind: 'date', title: 'Couple, offline', starts_at: '2026-03-02' }));
await Y.context().setOffline(false);
await store(Y, (S) => S.flush());
await until(Y, (S) => S.state.pending === 0);
await until(R, (S) => S.moments().some((m) => m.title === 'Couple, offline'));
await until(M, (S) => S.moments().some((m) => m.title === 'Family, offline'));
ok(!(await store(R, (S) => S.moments().some((m) => m.title.startsWith('Family')))) && !(await store(M, (S) => S.moments().some((m) => m.title.startsWith('Couple')))), 'offline changes each go to the space they were made in');

// A photo still being read when the space changes.
const switchPhoto = `photo-${Date.now()}`;
await store(Y, async (S, pid) => {
  const fam = S.state.spaces.find((s) => s.name === 'Family').id, id = S.moments()[0].id;
  const c = document.createElement('canvas'); c.width = 1200; c.height = 900; c.getContext('2d').fillRect(0, 0, 900, 900);
  const f = new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'x.png', { type: 'image/png' });
  const job = S.addPhoto(id, f, pid);
  await S.switchSpace(fam);
  await job; await S.flush();
}, switchPhoto);
await until(R, (S, id) => S.allPhotos().some((p) => p.id === id), switchPhoto);
ok(!(await store(Y, (S, id) => !!S.state.photos[id], switchPhoto)), 'a photo added just before switching stays with its moment');
// Rapid switching ends on the last one asked for, with its own data.
await store(Y, async (S) => { const [a, b] = S.state.spaces.map((s) => s.id); await Promise.all([S.switchSpace(a), S.switchSpace(b), S.switchSpace(a), S.sync()]); });
await Y.waitForTimeout(800);
ok(await store(Y, (S) => S.state.space.id === S.state.spaceId && S.moments().every((m) => !m.title.startsWith(S.spaceName(S.state.spaceId) === 'Family' ? 'Couple' : 'Family'))), 'switching quickly never mixes two spaces');

// A notification opens its space.
const famId = await store(Y, (S) => S.state.spaces.find((s) => s.name === 'Family').id);
await store(Y, (S) => S.switchSpace(S.state.spaces.find((s) => s.name !== 'Family').id));
await Y.evaluate((id) => { location.hash = `#/in/${id}/calendar`; }, famId);
await Y.waitForSelector('.space-pill:has-text("Family")');
ok(new URL(Y.url()).hash === '#/calendar', 'a notification link opens its space and tab');

// Presenting: no switcher, no names of other spaces.
await store(Y, (S) => S.setPresenting(true));
await Y.goto(`${BASE}/app#/us`);
await Y.waitForSelector('.presenting');
ok(await Y.locator('.space-pill, #spaces-card').count() === 0 && !(await Y.locator('#app').innerText()).includes('Riley'), 'presenting hides that there are other spaces');
await Y.goto(`${BASE}/app#/you`);
await Y.waitForSelector('.me-row');
ok(await Y.locator('a[href="#/you/spaces"]').count() === 0, 'nor under You');
await store(Y, (S) => S.setPresenting(false));
await Y.goto(`${BASE}/app#/home`);

// Private in one space only. Its key isn't used for, or lost by, going to the other.
await pick(Y, 'Yael & Riley');
await store(Y, (S) => S.votePrivacy('on'));
await store(R, async (S) => { await S.sync(); await S.votePrivacy('on'); });
await store(Y, async (S) => { await S.sync(); await S.startPrivate(); });
await store(Y, (S) => S.switchSpace(S.state.spaces.find((s) => s.name === 'Family').id));
await store(Y, (S) => S.saveMoment({ kind: 'date', title: 'Family, not locked', starts_at: '2026-03-03' }));
await store(Y, (S) => S.flush());
await until(M, (S) => S.moments().some((m) => m.title === 'Family, not locked'));
await Y.context().setOffline(true);
await store(Y, (S) => S.switchSpace(S.state.spaces.find((s) => s.name !== 'Family').id));
await store(Y, (S) => S.saveMoment({ kind: 'date', title: 'Locked words', starts_at: '2026-03-04' }));
await store(Y, (S) => S.switchSpace(S.state.spaces.find((s) => s.name === 'Family').id));
await Y.context().setOffline(false);
await store(Y, (S) => S.flush());
await until(Y, (S) => S.state.pending === 0);
await store(R, (S) => S.sync());
ok(await store(R, (S) => S.moments().some((m) => m.locked && m.starts_at === '2026-03-04')), 'a change sent while the other space is open is still locked for its own');
await pick(Y, 'Yael & Riley');
ok(await store(Y, (S) => S.state.hasKey && S.moments().some((m) => m.title === 'Locked words' && !m.locked)), 'the private space opens again with its key');
// Riley has no key: its own unsent change waits, without holding up another space.
await store(R, (S) => S.saveMoment({ kind: 'date', title: 'No key yet', starts_at: '2026-03-05' }));
await store(R, async (S) => { await S.createSpace({ myName: 'Riley', names: [], title: 'Diary' }); await S.saveMoment({ kind: 'date', title: 'Diary entry', starts_at: '2026-03-05' }); await S.flush(); });
ok(await store(R, async (S) => { const r = await S.api('GET', `/api/spaces/${S.state.spaceId}/sync?since=0`); return S.state.pending === 1 && r.moments.length === 1; }), 'a change waiting for a key does not hold up another space');

// Someone already using Heartmap joins with a link and keeps using it while waiting.
await store(Y, (S) => S.switchSpace(S.state.spaces.find((s) => s.name === 'Family').id));
ok(await store(Y, (S) => S.state.space.family), 'the space is marked as a family');
const dan = await store(Y, async (S) => (await S.api('POST', `/api/spaces/${S.state.spaceId}/invite`, { person: S.others().find((p) => p.display_name === 'Dan').id })).code);
await R.click('.space-pill');
await shot(R, 's6-menu-riley');
await R.click('.space-menu a:has-text("Join with a code")');
await R.fill('input[name=code]', dan);
await R.click('form[data-form="invite"] button');
await R.waitForSelector('text=becomes another space');
await R.fill('input[name=nick]', 'Her family');
await shot(R, 's7-join');
ok(!(await R.locator('input[name=of_age]').count()), 'someone already signed in isn’t asked their age again');
await R.click('text=Join as Dan');
await R.click('text=Keep using Heartmap meanwhile');
await R.waitForSelector('text=Waiting for someone in');
await shot(R, 's8-waiting');
await Y.goto(`${BASE}/app#/home`);
await store(Y, (S) => S.sync());
await Y.click('.request [data-act="req-approve"]');
await R.waitForSelector("text=You're in Her family", { timeout: 15000 });
ok((await store(R, (S) => S.spaceName(S.state.spaceId))) === 'Diary', 'joining in the background does not pull you out of the open space');
await R.click('.space-pill');
await R.waitForSelector('.space-menu button:has-text("Her family") small:text-is("Family")');
await shot(R, 's9-menu-own-name');
await R.click('.space-menu', { position: { x: 5, y: 600 } });
await pick(R, 'Her family');
await R.waitForSelector('text=Sunday lunch');

// Your own name for a space: changed on Us, seen by nobody else, and out of sight while presenting.
await R.goto(`${BASE}/app#/us`);
await R.waitForSelector('.space-name:has-text("Her family")');
await shot(R, 's10-us-own-name');
await R.click('[data-act="rename-space"]');
ok(await R.inputValue('form[data-form="space-names"] input[name=name]') === 'Family' && await R.inputValue('input[name=nick]') === 'Her family', 'the pencil shows both names');
await shot(R, 's11-names');
await R.fill('input[name=nick]', 'The in-laws');
await store(R, (S) => S.sync());
ok(await R.inputValue('input[name=nick]') === 'The in-laws', 'a sync does not wipe what is being typed');
await R.click('form[data-form="space-names"] >> text=Save');
await R.waitForSelector('.space-pill:has-text("The in-laws")');
await R.reload();
await R.waitForSelector('.space-name:has-text("The in-laws")');
await store(M, (S) => S.sync());
ok(await store(M, (S) => !JSON.stringify(S.state).match(/in-laws|Her family/) && S.spaceName() === 'Family'), 'nobody else sees it');
await store(R, (S) => S.setPresenting(true));
await R.reload();
await R.waitForSelector('.presenting');
ok(!(await R.locator('#app').innerText()).includes('in-laws'), 'presenting shows the shared name');
await store(R, (S) => S.setPresenting(false));
await R.reload();
await R.waitForSelector('.space-name:has-text("The in-laws")');

// Leaving one, and being the only one in another.
await R.goto(`${BASE}/app#/us`);
await R.click('[data-act="leave"]');
await until(R, (S) => S.state.spaces.length === 2 && S.state.spaces.some((s) => s.id === S.state.spaceId));
ok(!(await R.locator('#app').innerText()).includes('Mum'), 'after leaving, another space opens');
await pick(R, 'Diary');
await R.goto(`${BASE}/app#/us`);
await R.click('[data-act="leave"][data-erase]');
await until(R, (S) => S.state.spaces.length === 1 && S.spaceName(S.state.spaceId) === 'Yael & Riley');
ok(await store(R, async (S) => { const db = await new Promise((r) => { const q = indexedDB.open('heartmap'); q.onsuccess = () => r(q.result); }); const keys = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => r(q.result); }); return keys.filter((k) => k.startsWith('space:')).length === 1; }), 'nothing of the spaces left is kept on the phone');

// Upgrading from 1.19: the one space saved the old way opens as it was, with its unsent change.
await M.evaluate(async () => {
  const S = await import('/js/store.js');
  const { account, spaceId, meId, rev, space, people, moments, photos, edits, comments, notes } = S.state;
  await new Promise((r) => setTimeout(r, 400));
  await S.kvSet('state', { account, spaceId, meId, rev, space, people, moments, photos, edits, comments, notes });
  await S.kvSet(`space:${spaceId}`, undefined);
});
await M.reload();
await M.waitForSelector('text=Sunday lunch');
ok(await store(M, (S) => S.state.spaces.length === 1 && S.state.meId), 'a phone upgrading from 1.19 keeps its space');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
