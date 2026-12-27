// Private space playtest, two phones against `npx wrangler dev` (default http://127.0.0.1:8787): pair, log a moment
// with a photo and a comment, both agree to make the space private, Yael sets it up (recovery key), each phone
// locks what it can see, Riley's new device gets the key handed over (or types the recovery key), and the local D1
// holds no plain text afterwards. Run: node test/private-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const phone = { ...devices['iPhone 13'], deviceScaleFactor: 1 };
const page = async (name) => {
  const p = await (await browser.newContext({ ...phone, bypassCSP: true })).newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const errors = [];
const A = await page('A'), B = await page('B');
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const syncBoth = async () => { for (const p of [A, B]) await store(p, (S) => S.sync()); };

await A.goto(`${BASE}/app`);
await A.getByText("Who is this for?").waitFor();
await A.fill('input[name=me]', 'Yael');
await A.fill('input[name=other]', 'Riley');
await A.check('input[name=of_age]');
await A.click('text=Start our story');
await A.waitForSelector('.code');
const code = (await A.textContent('.code')).replace(/-/g, '');
async function letIn(joiner, approver) {
  await joiner.waitForSelector('text=Almost in');
  const check = (await joiner.locator('.code').textContent()).trim();
  await approver.goto(`${BASE}/app#/home`);
  await store(approver, (S) => S.sync());
  await approver.click(`.request:has-text("${check}") [data-act="req-approve"]`);
  await joiner.waitForSelector('#tabs:not([hidden])', { timeout: 15000 });
}
await B.goto(`${BASE}/app#/join/${code}`);
await B.locator('input[name=of_age]').check();
await B.click('text=Join as Riley');
await letIn(B, A);
ok(true, 'paired');

await A.click('.fab');
await A.fill('#f-title', 'Ice skating');
await A.fill('#place-q', 'Civic Park ice rink');
await A.press('#place-q', 'Enter');
await A.click('text=without a pin');
await A.setInputFiles('input[data-act="pick-photos"]', { name: 'p.png', mimeType: 'image/png', buffer: readFileSync(new URL('../public/icon-512.png', import.meta.url)) });
await A.fill('textarea[name=note]', 'Riley fell twice and blamed the skates');
await A.click('text=Save to our story');
await A.waitForSelector('.hero img[src^="blob:"]', { timeout: 10000 });
await store(A, (S) => S.flush());
await B.waitForSelector('text=Ice skating', { timeout: 10000 });
const mid = await store(B, (S) => S.moments()[0].id);
await store(B, (S, id) => S.saveComment(id, 'The skates were clearly broken'), mid);
await store(B, (S) => S.flush());
await store(A, (S) => S.saveNote({ kind: 'gift', about: S.others()[0].id, body: 'New skates' }));
await store(A, (S) => S.flush());
ok(true, 'moment, photo, comment and a gift idea logged in Standard');

// Yael asks; Riley agrees on Home; Yael sets it up and gets the recovery key.
await A.goto(`${BASE}/app#/us/private`);
await A.click('[data-act="privacy-ask"]');
await A.waitForSelector('text=You asked to make this space private');
await shot(A, 'p1-asked');
await B.goto(`${BASE}/app#/home`);
await store(B, (S) => S.sync());
await B.waitForSelector('[data-act="privacy-agree"]');
await shot(B, 'p2-vote');
await B.click('[data-act="privacy-agree"]');
await A.goto(`${BASE}/app#/home`);
await store(A, (S) => S.sync());
await A.click('[data-act="privacy-start"]');
await A.waitForSelector('[aria-label="Recovery key"]');
const recovery = (await A.textContent('[aria-label="Recovery key"]')).trim();
ok(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/.test(recovery), 'recovery key shown after setup');
await shot(A, 'p3-recovery');

// Riley's phone has no key yet: everything shows locked; it asks, Yael hands it over after comparing numbers.
await store(B, (S) => S.sync());
await B.goto(`${BASE}/app#/home`);
await B.waitForSelector('#need-key');
await B.click('[data-act="key-ask"]');
const check = (await B.locator('#need-key .code').textContent()).trim();
ok(/^\d{6}$/.test(check), 'Riley\'s phone shows a 6-digit number to compare');
await shot(B, 'p4-need-key');
await A.goto(`${BASE}/app#/home`);
await store(A, (S) => S.sync());
await A.waitForSelector(`.card:has-text("${check}") [data-act="key-approve"]`);
await shot(A, 'p5-hand-over');
await A.click(`.card:has-text("${check}") [data-act="key-approve"]`);
await store(B, (S) => S.sync());
ok(await store(B, (S) => S.state.hasKey), 'Riley\'s phone got the key');

// Each phone locks what it can see; then nothing plain is left on the server.
for (let i = 0; i < 20; i++) {
  await syncBoth();
  if (!(await store(A, (S) => S.state.space.unconverted))) break;
  await A.waitForTimeout(1500);
}
ok((await store(A, (S) => S.state.space.unconverted)) === 0, 'every row and photo is locked');
const d1 = (sql) => execSync(`npx --yes wrangler@4 d1 execute heartmap --local --json --command "${sql}"`, { cwd: new URL('..', import.meta.url).pathname, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
const sp = await store(A, (S) => S.state.spaceId);
const rows = d1(`SELECT title, place_name, note, e2e FROM moments WHERE space_id = '${sp}'; SELECT body, e2e FROM comments WHERE space_id = '${sp}'; SELECT body, e2e FROM notes WHERE space_id = '${sp}'; SELECT e2e FROM photos WHERE space_id = '${sp}'`);
ok(!/Ice skating|Civic Park|blamed|broken|New skates/.test(rows), 'the local database holds no plain text (it is sealed twice: by the phones, then at rest)');
ok(/"e2e": ?1/.test(rows) && !/"e2e": ?0/.test(rows), 'every row is marked end-to-end');

// Both phones still read everything, photo included.
await store(B, (S) => { S.state.rev = 0; return S.sync(); });
await B.goto(`${BASE}/app#/moment/${mid}`);
await B.waitForSelector('text=Riley fell twice', { timeout: 10000 });
await B.waitForSelector('.hero img[src^="blob:"]', { timeout: 10000 });
await B.waitForSelector('text=The skates were clearly broken');
await shot(B, 'p6-moment-after');
ok(true, 'Riley reads the moment, its photo and the comment after the change-over');
// A new edit on Riley's phone is sealed on the way out, and Yael sees it.
await store(B, (S, id) => S.saveMoment({ ...S.state.moments[id], title: 'Ice skating (again)' }), mid);
await store(B, (S) => S.flush());
await store(A, (S) => S.sync());
ok((await store(A, (S, id) => S.state.moments[id].title, mid)) === 'Ice skating (again)', 'an edit after the change-over reaches the other phone');
const hist = await store(A, (S, id) => S.editsOf(id).map((e) => e.changes), mid);
ok(hist.some((c) => c.title?.[1] === 'Ice skating (again)'), 'the edit history shows the title change, worked out on the phone');

// A third device with the recovery key: signed in as Yael by a device code, unlocked by typing the key.
const linkCode = (await store(A, (S) => S.api('POST', '/api/link'))).code;
const C = await page('C');
await C.goto(`${BASE}/app`);
await store(C, (S, c) => S.claimLink(c), linkCode);
await C.goto(`${BASE}/app#/home`);
await C.waitForSelector('#need-key');
await C.click('[data-act="recovery-use"]');
await C.fill('form[data-form="recovery"] input', recovery.toLowerCase());
await C.click('form[data-form="recovery"] button');
const unlocked = await C.waitForFunction(async (id) => (await import('/js/store.js')).state.moments[id]?.title === 'Ice skating (again)', mid, { timeout: 10000 }).then(() => true, () => false);
ok(unlocked, 'the recovery key unlocks a new device');
await C.goto(`${BASE}/app#/us/private`);
await C.waitForSelector('[data-act="recovery-show"]');
await C.click('[data-act="recovery-show"]');
await C.waitForTimeout(300);
await shot(C, 'p7-us-private');

// Export opens the words on the phone.
const exp = await store(A, (S) => S.exportFile());
ok(exp.moments.some((m) => m.title === 'Ice skating (again)' && m.note?.includes('blamed')), 'export has the words in the clear');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
