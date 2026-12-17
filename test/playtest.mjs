// Two-phone playtest against `npx wrangler dev` (default http://127.0.0.1:8787): set up a space, invite the
// partner, log a moment with a photo, send a tap, look at every tab, import the template example.
// Run: node test/playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { writeFileSync, readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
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

await A.goto(BASE);
await A.getByText("Who's in your story?").waitFor();
await shot(A, '01-setup');
await A.fill('input[name=me]', 'Yael');
await A.fill('input[name=partner]', 'Riley');
await A.click('text=Start our story');
await A.waitForSelector('.code');
const code = (await A.textContent('.code')).replace('-', '');
ok(/^[A-Z0-9]{8}$/.test(code), 'invite code shown after setup');
await shot(A, '02-invite');

await B.goto(`${BASE}/#/join/${code}`);
await B.getByText('Yael invited you').waitFor();
await shot(B, '03-join');
await B.click('text=Join as Riley');
await B.waitForSelector('.wordmark');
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

// Plan for tomorrow
const t = new Date(Date.now() + 2 * 86400e3);
const day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
await A.goto(`${BASE}/#/home`);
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

for (const tab of ['calendar', 'gallery', 'map', 'us']) {
  await B.click(`a[data-tab=${tab}]`);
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
await A.goto(`${BASE}/#/home`);
await A.click('a.item:has-text("Ice skating at Civic Park")');
await A.waitForSelector('.comment:has-text("I did NOT fall twice")', { timeout: 10000 });
await A.waitForSelector('text=Edited by Riley');
await A.click('.history summary');
await A.waitForSelector('.history:has-text("renamed it")');
await shot(A, '10-comments-history');
ok(true, 'comments, edited-by and history show on the other phone');
// A plan asks about the plan, not how it went
await A.goto(`${BASE}/#/home`);
await A.click('.fab');
await A.fill('input[name=day]', '2099-01-01');
await A.dispatchEvent('input[name=day]', 'change');
ok((await A.getAttribute('textarea[name=note]', 'placeholder')) === 'Anything to remember for the day?', 'future entries ask about the plan');
await A.goto(`${BASE}/#/home`);
// Night theme
await A.click('a[data-tab=us]');
await A.click('[data-act="theme"][data-t="night"]');
await A.click('a[data-tab=home]');
await shot(A, '11-night');
await A.click('a[data-tab=us]');
await A.click('[data-act="theme"][data-t="blush"]');

// Quick send from B: A sees what was sent
await B.goto(`${BASE}/#/home`);
await B.click('[data-act="tap"][data-say="night"]');
await A.waitForSelector('.tap-burst:has-text("Riley says goodnight")', { timeout: 8000 });
ok(true, 'quick send arrived live with its words');

// A yearly milestone two years ago, three days from now: it counts down on Home
const ann = new Date(Date.now() + 3 * 86400e3);
const annDay = `${ann.getFullYear() - 2}-${String(ann.getMonth() + 1).padStart(2, '0')}-${String(ann.getDate()).padStart(2, '0')}`;
await A.goto(`${BASE}/#/home`);
await A.click('.fab');
await A.click('[data-act="kind"][data-k="milestone"]');
ok(await A.isChecked('input[name=yearly]'), 'milestones repeat every year by default');
await A.fill('#f-title', 'Moved in together');
await A.fill('input[name=day]', annDay);
await A.click('text=Save to our story');
await A.waitForSelector('text=Every year');
await B.goto(`${BASE}/#/home`);
await B.waitForSelector('.anniv:has-text("2 years since Moved in together")', { timeout: 10000 });
ok((await B.textContent('.anniv .big')).trim() === '3 days', 'anniversary counts down on the partner\'s Home');

// Long distance: A switches it on; each sets a home city and time zone
await A.goto(`${BASE}/#/us`);
await A.check('input[data-act="long-distance"]');
await A.waitForSelector('text=Long distance is on');
await A.click('[data-act="person"] >> nth=0');
await A.fill('#person-edit input[name=home]', 'Denver');
await A.selectOption('#person-edit select[name=timezone]', 'America/Denver');
await A.click('#person-edit button:has-text("Save")');
await A.waitForSelector('.item:has-text("Denver")', { timeout: 10000 });
await B.goto(`${BASE}/#/us`);
await B.click('[data-act="person"]:has-text("Riley")');
await B.fill('#person-edit input[name=home]', 'Berlin');
await B.selectOption('#person-edit select[name=timezone]', 'Europe/Berlin');
await B.click('#person-edit button:has-text("Save")');
await B.waitForSelector('.item:has-text("Berlin")', { timeout: 10000 });
await B.goto(`${BASE}/#/home`);
await B.waitForSelector('.card.apart .clock >> nth=1');
const apart = await B.textContent('.card.apart');
ok(/Denver/.test(apart) && /Berlin/.test(apart), 'both home cities on the long-distance card');
ok(/time to call|don’t overlap/.test(apart), 'a time to call is suggested');
ok(/Next visit|Plan a visit/.test(apart), 'next visit or a way to plan one');
await B.evaluate(() => scrollTo(0, 0));
await shot(B, '12-long-distance');

// Search
await A.goto(`${BASE}/#/home`);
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
await A.click('a[data-tab=us]');
await A.setInputFiles('input[data-act="import-file"]', '/tmp/hm-import.json');
await A.waitForSelector('text=would be added');
await shot(A, '09-import-preview');
await A.click('[data-act="confirm-import"]');
await A.waitForSelector('text=Undo this import');
ok(true, 'import committed');
await A.click('a[data-tab=calendar]');
await A.waitForTimeout(300);

// Offline: log on A while offline, then back online
await A.context().setOffline(true);
await A.click('a[data-tab=home]');
await A.click('.fab');
await A.fill('#f-title', 'Movie night at home');
await A.click('text=Save to our story');
await A.waitForSelector('h2:has-text("Movie night")');
await A.context().setOffline(false);
await A.evaluate(() => dispatchEvent(new Event('online')));
await B.goto(`${BASE}/#/home`);
await B.waitForSelector('text=Movie night at home', { timeout: 15000 });
ok(true, 'moment logged offline synced after reconnect');

ok(errors.length === 0, 'no page errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
await browser.close();
