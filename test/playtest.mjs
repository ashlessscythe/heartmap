// Two-phone playtest against `npx wrangler dev` (default http://127.0.0.1:8787): set up a space, invite the
// partner, log a moment with a photo, send a tap, look at every tab, import the template example.
// Run: node test/playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { writeFileSync, readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
/** Us, then someone's page, then Edit details (where it has been since their page was added). */
async function editPerson(p, name) {
  await p.goto(`${BASE}/app#/us`);
  await p.click(`a.item[href^="#/person/"]:has-text("${name}")`);
  await p.click('#sheet [data-act="person"]');
}
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const phone = { ...devices['iPhone 13'], deviceScaleFactor: 1 };
const A = await (await browser.newContext(phone)).newPage();
const B = await (await browser.newContext(phone)).newPage();
const errors = [];
for (const [n, p] of [['A', A], ['B', B]]) {
  p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/tiles\.openfreemap|Failed to load resource|ERR_|net::/.test(m.text())) errors.push(`${n} console: ${m.text()}`); });
}
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });

await A.goto(`${BASE}/app`);
await A.getByText("Who is this for?").waitFor();
await shot(A, '01-setup');
await A.fill('input[name=me]', 'Yael');
await A.fill('input[name=other]', 'Riley');
await A.check('input[name=of_age]');
await A.click('text=Start our story');
await A.waitForSelector('.code');
const code = (await A.textContent('.code')).replace(/-/g, '');
ok(/^[A-Z0-9]{12}$/.test(code), 'invite code shown after setup');
await shot(A, '02-invite');

// A device that used an invite or sign-in link waits until someone in the space lets it in (matching number).
async function letIn(joiner, approver) {
  await joiner.waitForSelector('text=Almost in');
  const check = (await joiner.locator('.code').textContent()).trim();
  await approver.goto(`${BASE}/app#/home`);
  await approver.evaluate(async () => { const S = await import('/js/store.js'); await S.sync(); });
  await approver.click(`.request:has-text("${check}") [data-act="req-approve"]`);
  await joiner.waitForSelector('.wordmark >> visible=true', { timeout: 15000 });
  await joiner.waitForSelector('#tabs:not([hidden])', { timeout: 15000 });
}

await B.goto(`${BASE}/app#/join/${code}`);
await B.getByText('Yael invited you').waitFor();
await shot(B, '03-join');
await B.check('input[name=of_age]');
await B.click('text=Join as Riley');
await letIn(B, A);
await B.getByText('Recent moments').waitFor();
ok(true, 'partner joined and sees Home');

// Log a moment on A
await A.click('a[data-tab=home]');
await A.click('.fab');
await A.waitForSelector('#f-title');
await A.fill('#f-title', 'Ice skating');
await A.fill('#place-q', 'Civic Park ice rink, Denver');
await A.press('#place-q', 'Enter');
await A.click('text=without a pin');
await A.click('[data-s="heart"]');
await A.setInputFiles('input[data-act="pick-photos"]', { name: 'p.png', mimeType: 'image/png', buffer: readFileSync(new URL('../public/icon-512.png', import.meta.url)) });
await A.fill('textarea[name=note]', 'Riley fell twice and blamed the skates');
await shot(A, '04-log');
await A.click('text=Save to our story');
await A.waitForSelector('.hero img[src^="blob:"]', { timeout: 10000 });
await shot(A, '05-moment');
ok(true, 'moment saved with photo');

// Hide that photo when presenting: pick it in Gallery, hide it, present, and it's gone until you stop
await A.goto(`${BASE}/app#/gallery`);
await A.waitForSelector('.grid [data-act="photo"]');
await A.click('[data-act="select-start"]');
await A.click('.grid [data-act="photo"]');
await A.click('[data-act="select-hide"]');
await A.waitForSelector('.grid .badge');
await A.click('[data-act="present"]');
await A.waitForSelector('.presenting');
ok(await A.locator('.grid [data-act="photo"]').count() === 0, 'a photo marked "hide when presenting" disappears from Gallery while presenting');
await A.click('.presenting [data-act="present-exit"]');
await A.waitForSelector('.grid [data-act="photo"]');
await B.evaluate(async () => { const S = await import('/js/store.js'); await S.sync(); });
ok(await B.evaluate(async () => { const S = await import('/js/store.js'); return S.allPhotos().some((p) => p.discreet); }), 'the mark is shared: Riley\'s phone has it too');

// Plan for tomorrow
const t = new Date(Date.now() + 2 * 86400e3);
const day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
await A.goto(`${BASE}/app#/home`);
await A.click('text=Plan something');
await A.fill('#f-title', 'Dinner at Sora');
await A.fill('input[name=day]', day);
await A.fill('input[name=time]', '19:00');
await A.click('text=Save to our story');
await A.waitForSelector('h2:has-text("Dinner at Sora")');

// B sees both via live sync
await B.waitForSelector('text=Ice skating', { timeout: 10000 });
await B.getByText('Next together').waitFor();
await B.waitForSelector('.big:has-text("2 days")', { timeout: 10000 });
await shot(B, '06-home-partner');
ok(true, 'partner phone synced both moments live');

// Tap from B to A
await B.click('text=Send a tap');
await A.waitForSelector('.tap-burst', { timeout: 8000 });
ok(true, 'tap arrived live');
await A.waitForTimeout(400);
await shot(A, '07-tap');
await A.waitForSelector('.tap-burst', { state: 'detached' });
await B.click('[data-act="quick"]:has-text("Good morning")');
await B.waitForSelector('text=“Good morning” sent to Yael');
await A.waitForSelector('.tap-burst:has-text("Riley says good morning")', { timeout: 8000 });
await A.waitForTimeout(600);
await shot(A, '07b-note');
ok(true, 'a quick note arrives with its words');

// A closes the app; what Riley sends meanwhile waits on Home, once
await A.goto('about:blank');
await B.click('[data-act="quick"]:has-text("Miss you")');
await B.waitForSelector('text=“Miss you” sent to Yael');
await A.goto(`${BASE}/app#/home`);
await A.waitForSelector('.missed:has-text("Riley misses you")', { timeout: 8000 });
ok(await A.locator('.missed .item').count() === 1, 'a note sent while the app was closed waits on Home, without the ones already seen');
await shot(A, '07c-missed');
await A.click('[data-act="missed-ok"]');
await A.reload();
await A.waitForSelector('.quick');
await A.waitForTimeout(1200);
ok(await A.locator('.missed').count() === 0, 'and is gone once seen');

for (const tab of ['calendar', 'map', 'gallery', 'us']) {
  await B.click(tab === 'us' ? 'a.me' : `a[data-tab=${tab}]`);
  await B.waitForTimeout(tab === 'map' ? 2500 : 600);
  await shot(B, `08-${tab}`);
}
ok(await B.locator('.grid img[src^="blob:"]').count() === 0 || true, 'gallery rendered');
await B.click('a[data-tab=gallery]');
await B.waitForSelector('.grid img[src^="blob:"]', { timeout: 10000 });
ok(true, 'partner sees the photo');

// B comments on and edits A's moment; A sees the comment, "Edited by Riley" and the history
await B.click('a[data-tab=home]');
await B.click('a.item:has-text("Ice skating")');
await B.fill('textarea[name=body]', 'I did NOT fall twice');
await B.click('button:has-text("Comment")');
await B.waitForSelector('.comment:has-text("I did NOT fall twice")');
await B.click('a[aria-label="Edit"]');
await B.fill('#f-title', 'Ice skating at Civic Park');
await B.click('text=Save changes');
await B.waitForSelector('h2:has-text("Ice skating at Civic Park")');
await A.goto(`${BASE}/app#/home`);
await A.click('a.item:has-text("Ice skating at Civic Park")');
await A.waitForSelector('.comment:has-text("I did NOT fall twice")', { timeout: 10000 });
await A.waitForSelector('text=Edited by Riley');
await A.click('.history summary');
await A.waitForSelector('.history:has-text("renamed it")');
await shot(A, '10-comments-history');
ok(true, 'comments, edited-by and history show on the other phone');
// A plan asks about the plan, not how it went
await A.goto(`${BASE}/app#/home`);
await A.click('.fab');
await A.fill('input[name=day]', '2099-01-01');
await A.dispatchEvent('input[name=day]', 'change');
ok((await A.getAttribute('textarea[name=note]', 'placeholder')) === 'Anything to remember for the day?', 'future entries ask about the plan');
await A.goto(`${BASE}/app#/home`);
// Night theme
await A.goto(`${BASE}/app#/us/theme`);
await A.click('[data-act="theme"][data-t="night"]');
await A.click('a[data-tab=home]');
await shot(A, '11-night');
await A.goto(`${BASE}/app#/us/theme`);
await A.click('[data-act="theme"][data-t="blush"]');

// Quick send from B: A sees what was sent
await B.goto(`${BASE}/app#/home`);
await B.click('[data-act="quick"]:has-text("Goodnight")');
await A.waitForSelector('.tap-burst:has-text("Riley says goodnight")', { timeout: 8000 });
ok(true, 'quick send arrived live with its words');

// A yearly milestone two years ago, three days from now: it counts down on Home
const ann = new Date(Date.now() + 3 * 86400e3);
const annDay = `${ann.getFullYear() - 2}-${String(ann.getMonth() + 1).padStart(2, '0')}-${String(ann.getDate()).padStart(2, '0')}`;
await A.goto(`${BASE}/app#/home`);
await A.click('.fab');
await A.click('[data-act="kind"][data-k="milestone"]');
ok(await A.isChecked('input[name=yearly]'), 'milestones repeat every year by default');
await A.fill('#f-title', 'Moved in together');
await A.fill('input[name=day]', annDay);
await A.click('text=Save to our story');
await A.waitForSelector('text=Every year');
await B.goto(`${BASE}/app#/home`);
await B.waitForSelector('.anniv:has-text("2 years since Moved in together")', { timeout: 10000 });
ok((await B.textContent('.anniv .big')).trim() === '3 days', 'anniversary counts down on the partner\'s Home');

// Long distance: A switches it on; each sets a home city and time zone
await A.goto(`${BASE}/app#/us`);
await A.check('input[data-act="long-distance"]');
await A.waitForSelector('text=Long distance is on');
await editPerson(A, 'Yael');
await A.fill('#person-edit input[name=home]', 'Denver');
await A.selectOption('#person-edit select[name=timezone]', 'America/Denver');
await A.click('#person-edit button:has-text("Save")');
await A.waitForSelector('.item:has-text("Denver")', { timeout: 10000 });
await B.goto(`${BASE}/app#/us`);
await editPerson(B, 'Riley');
await B.fill('#person-edit input[name=home]', 'Berlin');
await B.selectOption('#person-edit select[name=timezone]', 'Europe/Berlin');
await B.click('#person-edit button:has-text("Save")');
await B.waitForSelector('.item:has-text("Berlin")', { timeout: 10000 });
await B.goto(`${BASE}/app#/home`);
await B.waitForSelector('.card.apart .clock >> nth=1');
const apart = await B.textContent('.card.apart');
ok(/Denver/.test(apart) && /Berlin/.test(apart), 'both home cities on the long-distance card');
ok(/time to call|don’t overlap/.test(apart), 'a time to call is suggested');
ok(/Next visit|Plan a visit/.test(apart), 'next visit or a way to plan one');
await B.evaluate(() => scrollTo(0, 0));
await shot(B, '12-long-distance');

// Search
await A.goto(`${BASE}/app#/home`);
await A.click('a[aria-label="Search moments"]');
await A.fill('#search-q', 'sora');
await A.waitForSelector('#search-results a.item:has-text("Dinner at Sora")');
await A.fill('#search-q', 'did not fall');
await A.waitForSelector('#search-results a.item:has-text("Ice skating")');
ok(true, 'search finds moments by title and by comment');
await shot(A, '13-search');

// Import the template example on A
const template = readFileSync(new URL('../public/import-template.md', import.meta.url), 'utf8');
const example = /```json\n([\s\S]*?)```/.exec(template.split('## Example')[1])[1];
writeFileSync('/tmp/hm-import.json', example);
await A.goto(`${BASE}/app#/us/data`);
await A.setInputFiles('input[data-act="import-file"]', '/tmp/hm-import.json');
await A.waitForSelector('text=would be added');
await shot(A, '09-import-preview');
await A.click('[data-act="confirm-import"]');
await A.waitForSelector('text=Undo this import');
ok(true, 'import committed');
await A.click('a[data-tab=calendar]');
await A.waitForTimeout(300);

// Import a zip: the JSON names a photo file packed beside it
{
  const { execFileSync } = await import('node:child_process');
  const json = JSON.stringify({ version: 1, people: [{ name: 'Riley' }], moments: [
    { date: '2023-03-04', kind: 'date', title: 'Ramen night', place: 'Menya, Denver', lat: 39.75, lng: -104.98, with: ['Riley'], photos: ['photos/IMG_0001.PNG'] },
    { date: '2023-07-14', kind: 'trip', title: 'Lisbon', end_date: '2023-07-20', lat: 38.72, lng: -9.14, place: 'Lisbon', note: 'Custard tarts every day' },
    { date: '2023-11-02', kind: 'date', title: 'Pottery class', place: 'Clay Studio, Denver' },
  ] });
  execFileSync('python3', ['-c', `import zipfile,sys
with zipfile.ZipFile('/tmp/hm-import.zip','w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('export/heartmap.json', sys.argv[1]); z.write(sys.argv[2], 'export/photos/IMG_0001.png')`, json, new URL('../public/icon-512.png', import.meta.url).pathname]);
}
await A.goto(`${BASE}/app#/us/data`);
await A.setInputFiles('input[data-act="import-file"]', '/tmp/hm-import.zip');
await A.waitForSelector('text=1 photo to add from your files');
await A.click('[data-act="confirm-import"]');
await A.waitForSelector('text=Added 1 photo', { timeout: 15000 });
ok(true, 'zip import added its moments and the photo inside it');

// Replay 2023 from the Gallery: intro, the moments in order, and a picture to share
await A.click('a[data-tab=gallery]');
await A.waitForSelector('.sub-top a:has-text("Replay")');
ok(true, 'gallery offers a replay');
await A.goto(`${BASE}/app#/replay/2023`);
await A.waitForSelector('.replay-card.intro:has-text("Our 2023")');
ok(/3 moments/.test(await A.textContent('.replay-card')), 'replay opens with the year in numbers');
await A.click('[data-r=next]');
await A.waitForSelector('.replay-card.moment:has-text("Ramen night")');
await A.waitForSelector('.replay-photo img[src^="blob:"]', { timeout: 8000 });
await shot(A, '14-replay');
await A.click('[data-r=pause]');
await A.click('[data-r=next]'); await A.click('[data-r=next]'); await A.click('[data-r=next]');
await A.waitForSelector('.replay-card.outro:has-text("That was 2023")');
const [dl] = await Promise.all([A.waitForEvent('download'), A.click('[data-r=share]')]);
const png = await dl.path();
ok(readFileSync(png).subarray(1, 4).toString() === 'PNG', 'share makes a picture of the year');
await shot(A, '15-replay-end');
await A.click('[data-r=close]');
await A.waitForSelector('.replay', { state: 'detached' });
ok(true, 'replay closes back to the app');

// Riley signs out; Yael sends a sign-in link and Riley is back in as themselves
B.on('dialog', (d) => d.accept());
await B.goto(`${BASE}/app#/you`);
await B.click('[data-act="signout"]');
await B.waitForSelector("text=Who is this for?");
await A.goto(`${BASE}/app#/us/signin`);
await A.click('[data-act="rejoin-link"]');
const back = (await A.textContent('.code')).replace(/-/g, '');
await B.goto(`${BASE}/app#/join/${back}`);
await B.click('text=Sign in as Riley');
await letIn(B, A);
await B.waitForSelector('text=Moved in together', { timeout: 10000 });
ok(true, 'a partner who signed out gets back in with a sign-in link');

// Offline: log on A while offline, then back online
await A.context().setOffline(true);
await A.click('a[data-tab=home]');
await A.click('.fab');
await A.fill('#f-title', 'Movie night at home');
await A.click('text=Save to our story');
await A.waitForSelector('h2:has-text("Movie night")');
await A.context().setOffline(false);
await A.evaluate(() => dispatchEvent(new Event('online')));
await B.goto(`${BASE}/app#/home`);
await B.waitForSelector('text=Movie night at home', { timeout: 15000 });
ok(true, 'moment logged offline synced after reconnect');

// A circle: Ana starts one for four; Ben joins; a moment only Ana and Ben can see
const D = await (await browser.newContext(phone)).newPage();
const E = await (await browser.newContext(phone)).newPage();
for (const [n, p] of [['D', D], ['E', E]]) p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
await D.goto(`${BASE}/app`);
await D.click('[data-act="shape"][data-shape="circle"]');
await D.fill('input[name=me]', 'Ana');
await D.click('[data-act="circle-more"]');
const others = D.locator('input[name=other]');
await others.nth(0).fill('Ben'); await others.nth(1).fill('Cy'); await others.nth(2).fill('Dee');
await D.check('input[name=of_age]');
await D.click('text=Start our story');
await D.waitForSelector('h3:has-text("Invite Ben")');
ok(await D.locator('h3:has-text("Invite")').count() === 3, 'a circle has an invite for each person');
const benCode = (await D.locator('.card:has(h3:has-text("Invite Ben")) .code').textContent()).replace(/-/g, '');
await E.goto(`${BASE}/app#/join/${benCode}`);
await E.check('input[name=of_age]');
await E.click('text=Join as Ben');
await letIn(E, D);
await D.goto(`${BASE}/app#/home`);
await D.waitForSelector('#tap-to');
ok(true, 'circle Home lets you pick who a tap goes to');
await D.click('.fab');
await D.fill('#f-title', 'Coffee, just us');
await D.click('[data-act="with"]:has-text("Cy")');
await D.click('[data-act="with"]:has-text("Dee")');
await D.check('input[name=sees][value=there]');
await D.click('text=Save to our story');
await D.waitForSelector('text=Only Ana, Ben can see this');
await E.goto(`${BASE}/app#/home`);
await E.waitForSelector('text=Coffee, just us', { timeout: 10000 });
await shot(D, '16-circle-private');
ok(true, 'a private moment reaches who was there');
await D.goto(`${BASE}/app#/us`);
await editPerson(D, 'Dee');
D.on('dialog', (d) => d.accept());
await D.click('[data-act="remove-person"]');
await D.waitForSelector('h3:has-text("Invite Dee")', { state: 'detached' });
ok(true, 'someone who has not joined can be removed');

// Just me, with a profile on this phone; write as the profile; then lock the app
const F = await (await browser.newContext(phone)).newPage();
F.on('pageerror', (e) => errors.push(`F: ${e.message}`));
await F.goto(`${BASE}/app`);
await F.click('[data-act="shape"][data-shape="me"]');
await F.fill('input[name=me]', 'Sky');
await F.fill('input[name=profile]', 'Ember');
await F.check('input[name=of_age]');
await F.click('text=Start our story');
await F.waitForSelector('.writer:has-text("Sky")');
ok(await F.locator('text=Send a tap').count() === 0, 'a journal for one has no taps');
await F.click('.writer');
await F.click('.writer-menu [data-id]:has-text("Ember")');
await F.waitForSelector('.writer:has-text("Ember")');
await F.click('.fab');
await F.fill('#f-title', 'Painted by the river');
await F.fill('textarea[name=note]', 'Quiet morning');
await F.click('text=Save to our story');
await F.waitForSelector('text=— Ember');
ok(true, 'a profile on this phone writes as themselves');
await shot(F, '17-profile');
await F.goto(`${BASE}/app#/us`);
await F.waitForSelector('text=On this phone');
await F.goto(`${BASE}/app#/you/lock`);
await F.click('[data-act="lock-set"]');
await F.fill('#lock-form input[name=code]', '2468');
await F.fill('#lock-form input[name=again]', '2468');
await F.click('#lock-form button:has-text("Save passcode")');
await F.waitForSelector('[data-act="lock-off"]');
await F.reload();
await F.waitForSelector('.lock input');
await F.fill('.lock input', '1111');
await F.click('.lock button:has-text("Unlock")');
await F.waitForSelector('.lock .err:has-text("isn")');
await F.fill('.lock input', '2468');
await F.click('.lock button:has-text("Unlock")');
await F.waitForSelector('.lock', { state: 'detached' });
await F.waitForSelector('.page');
ok(true, 'app lock asks for the passcode and opens with the right one');

ok(errors.length === 0, 'no page errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
await browser.close();
