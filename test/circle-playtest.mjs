// Circle playtest: five people, each in their own browser, against `npx wrangler dev`. Ana starts a circle with
// Ben, Cy, Dee and Eli; three join; then private moments, comments, edits, taps to one or all, changing who can see a
// moment, removing someone who never joined, a sign-in link after someone signs out, a vote to remove someone who
// joined, the removal rule, and leaving.
// Run: node test/circle-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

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
const errors = [];
async function newPhone(name) {
  const p = await (await browser.newContext(phone)).newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/tiles\.openfreemap|Failed to load resource|ERR_|net::/.test(m.text())) errors.push(`${name} console: ${m.text()}`); });
  p.on('dialog', (d) => d.accept());
  return p;
}
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const home = async (p) => { await p.goto(`${BASE}/app#/home`); await p.waitForSelector('.wordmark'); };
const sees = (p, text, timeout = 10000) => p.waitForSelector(`text=${text}`, { timeout });
async function never(p, text, ms = 2500) {
  await p.waitForTimeout(ms);
  return (await p.locator(`text=${text}`).count()) === 0;
}
// A device that used an invite or sign-in link waits until someone in the space lets it in (matching number).
async function letIn(joiner, approver, { deny = false } = {}) {
  await joiner.waitForSelector('text=Almost in');
  const check = (await joiner.locator('.code').textContent()).trim();
  await approver.goto(`${BASE}/app#/home`);
  await sync(approver);
  await approver.click(`.request:has-text("${check}") [data-act="${deny ? 'req-deny' : 'req-approve'}"]`);
  if (deny) return joiner.waitForSelector('text=Not approved', { timeout: 15000 });
  await joiner.waitForSelector('#tabs:not([hidden])', { timeout: 15000 });
}
const sync = (p) => p.evaluate(async () => { const S = await import('/js/store.js'); await S.sync(); });

const [ana, ben, cy, dee] = await Promise.all(['Ana', 'Ben', 'Cy', 'Dee'].map(newPhone));

// 1. Ana starts a circle of five
await ana.goto(`${BASE}/app`);
await ana.click('[data-act="shape"][data-shape="circle"]');
await ana.fill('input[name=me]', 'Ana');
await ana.click('[data-act="circle-more"]');
await ana.click('[data-act="circle-more"]');
const names = ['Ben', 'Cy', 'Dee', 'Eli'];
for (const [i, n] of names.entries()) await ana.locator('input[name=other]').nth(i).fill(n);
await ana.check('input[name=of_age]');
await ana.click('text=Start our story');
await ana.waitForSelector('h3:has-text("Invite Eli")');
ok(await ana.locator('h3:has-text("Invite")').count() === 4, 'a circle of five: Ana sees an invite for each of the other four');
const code = async (n) => (await ana.locator(`.card:has(h3:has-text("Invite ${n}")) .code`).textContent()).replace(/-/g, '');
const codes = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await code(n)])));
ok(new Set(Object.values(codes)).size === 4 && Object.values(codes).every((c) => /^[A-Z0-9]{12}$/.test(c)), 'each invite is its own 12-letter code');
await shot(ana, 'c01-invites');

// 2. Ben, Cy and Dee join from their own browsers; Eli never does
// Someone with Eli's link who isn't Eli: Ana turns them away, and they get nothing
const fake = await newPhone('Not Eli');
await fake.goto(`${BASE}/app#/join/${codes.Eli}`);
await fake.locator('input[name=of_age]').check();
await fake.click('text=Join as Eli');
await letIn(fake, ana, { deny: true });
ok(await fake.locator('#tabs:not([hidden])').count() === 0, 'a device using an invite gets nothing until someone lets it in; turned away, it stays out');
await fake.context().close();
for (const [p, n, by] of [[ben, 'Ben', ana], [cy, 'Cy', ben], [dee, 'Dee', ana]]) {
  await p.goto(`${BASE}/app#/join/${codes[n]}`);
  await p.waitForSelector(`text=Join as ${n}`);
  await p.locator('input[name=of_age]').check();
  await p.click(`text=Join as ${n}`);
  await letIn(p, by);
}
ok(true, 'Ben, Cy and Dee each joined with their own invite, once someone already in let them in (Ben let Cy in)');
// A used invite can't be used again
const reuse = await newPhone('Stranger');
await reuse.goto(`${BASE}/app#/join/${codes.Ben}`);
await reuse.waitForSelector("text=That invite didn't work");
ok(true, 'a used invite does not work a second time');
await reuse.context().close();
await ana.goto(`${BASE}/app#/us`);
await sees(ana, 'Not joined yet');
await sync(ana);
ok(await ana.locator('.item .d').filter({ hasText: /^Joined/ }).count() === 3, 'Ana sees Ben, Cy and Dee as joined and Eli as not yet');

// 3. A moment for everyone; it reaches all three live
await home(ana);
await ana.click('.fab');
await ana.fill('#f-title', 'Game night');
await ana.click('text=Save to our story');
await ana.waitForSelector('h2:has-text("Game night")');
for (const [p, n] of [[ben, 'Ben'], [cy, 'Cy'], [dee, 'Dee']]) { await home(p); await sees(p, 'Game night'); }
ok(true, 'a moment for everyone reaches Ben, Cy and Dee');

// 4. Only who was there: Ana and Ben
await home(ana);
await ana.click('.fab');
await ana.fill('#f-title', 'Our anniversary dinner');
for (const n of ['Cy', 'Dee', 'Eli']) await ana.click(`[data-act="with"]:has-text("${n}")`);
await ana.check('input[name=sees][value=there]');
await ana.click('text=Save to our story');
await sees(ana, 'Only Ana, Ben can see this');
const privateId = decodeURIComponent(new URL(ana.url()).hash.split('/')[2]);
await home(ben); await sees(ben, 'Our anniversary dinner');
ok(true, 'Ben, who was there, sees the private moment');
for (const p of [cy, dee]) { await home(p); await sync(p); }
ok(await never(cy, 'Our anniversary dinner') && await never(dee, 'Our anniversary dinner', 200), 'Cy and Dee never get it');
await cy.goto(`${BASE}/app#/moment/${privateId}`);
await cy.waitForTimeout(800);
ok(await cy.locator('h2:has-text("Our anniversary dinner")').count() === 0, 'Cy can\'t open it by its link either');
const cyState = await cy.evaluate(async (id) => { const S = await import('/js/store.js'); return S.state.moments[id] || null; }, privateId);
ok(!cyState || cyState.deleted, 'nothing about it is stored on Cy\'s phone');
await shot(ben, 'c02-private-for-ben');

// 5. Comments: Ben on the private one (Ana sees it, no one else); Cy on Game night (everyone sees it)
await ben.click('a.item:has-text("Our anniversary dinner")');
await ben.fill('textarea[name=body]', 'Best night of the year');
await ben.click('button:has-text("Comment")');
await ben.waitForSelector('.comment:has-text("Best night of the year")');
await home(cy);
await cy.click('a.item:has-text("Game night")');
await cy.fill('textarea[name=body]', 'I call the blue pieces');
await cy.click('button:has-text("Comment")');
await cy.waitForSelector('.comment:has-text("I call the blue pieces")');
await ana.goto(`${BASE}/app#/moment/${privateId}`);
await ana.waitForSelector('.comment:has-text("Best night of the year")', { timeout: 10000 });
for (const p of [ana, ben, dee]) {
  await home(p);
  await p.click('a.item:has-text("Game night")');
  await p.waitForSelector('.comment:has-text("I call the blue pieces")', { timeout: 10000 });
}
ok(true, 'a comment on a private moment reaches who can see it; a comment on a shared one reaches everyone');
const notices = async (p) => p.evaluate(async () => { const S = await import('/js/store.js'); return (await S.api('GET', '/api/notices')).map((n) => n.title); });
const cyNotices = await notices(cy), deeNotices = await notices(dee), anaNotices = await notices(ana);
ok(!cyNotices.concat(deeNotices).some((t) => /Our anniversary dinner/.test(t)), 'Cy and Dee get no notification about the private moment');
ok(anaNotices.some((t) => t === 'Ben commented on Our anniversary dinner'), 'Ana is notified of Ben\'s comment');

// 6. Dee edits Game night; Ana sees "Edited by Dee" and the history
await home(dee);
await dee.click('a.item:has-text("Game night")');
await dee.click('a[aria-label="Edit"]');
await dee.fill('#f-title', 'Game night at Dee\'s');
await dee.click('text=Save changes');
await dee.waitForSelector('h2:has-text("Game night at Dee")');
await home(ana);
await ana.click('a.item:has-text("Game night at Dee")');
await ana.waitForSelector('text=Edited by Dee');
await ana.click('.history summary');
await ana.waitForSelector('.history:has-text("Dee")');
ok(true, 'Dee\'s edit shows as "Edited by Dee" with history on Ana\'s phone');

// 7. Taps: to Cy only, then to everyone
for (const p of [ana, ben, cy, dee]) await home(p);
await ana.waitForTimeout(1500); // live sockets open
const cyId = await ana.evaluate(async () => { const S = await import('/js/store.js'); return S.others().find((p) => p.display_name === 'Cy').id; });
await ana.selectOption('#tap-to', cyId);
await ana.click('[data-act="tap"]:has-text("Send a tap")');
await cy.waitForSelector('.tap-burst:has-text("Ana is thinking of you")', { timeout: 8000 });
const leaked = await Promise.all([ben, dee].map((p) => p.locator('.tap-burst').count()));
ok(leaked.every((n) => n === 0), 'a tap to Cy reaches Cy and nobody else');
await ana.waitForTimeout(2000);
await ana.selectOption('#tap-to', '');
await ana.click('[data-act="quick"]:has-text("Big hug")');
for (const p of [ben, cy, dee]) await p.waitForSelector('.tap-burst:has-text("Ana sends a big hug")', { timeout: 8000 });
ok(true, 'a quick send to everyone reaches Ben, Cy and Dee');
await shot(dee, 'c03-tap-everyone');

// 8. Changing who can see it: add Cy to the private moment, then take Cy off again
await ana.goto(`${BASE}/app#/log/${privateId}`);
await ana.click('[data-act="with"]:has-text("Cy")');
await ana.click('text=Save changes');
await sees(ana, 'Only Ana, Ben, Cy can see this');
await home(cy); await sync(cy);
await sees(cy, 'Our anniversary dinner');
await cy.click('a.item:has-text("Our anniversary dinner")');
await cy.waitForSelector('.comment:has-text("Best night of the year")', { timeout: 10000 });
ok(true, 'once Cy is added, Cy gets the moment and its earlier comment');
ok(await never(dee, 'Our anniversary dinner', 500), 'Dee still does not');
await ana.goto(`${BASE}/app#/log/${privateId}`);
await ana.click('[data-act="with"]:has-text("Cy")');
await ana.click('text=Save changes');
await sees(ana, 'Only Ana, Ben can see this');
await home(cy); await sync(cy);
ok(await never(cy, 'Our anniversary dinner'), 'taken off again, it disappears from Cy\'s phone');

// 9. Eli never joined: Ana removes Eli; joined people can't be removed
await ana.goto(`${BASE}/app#/us`);
await editPerson(ana, 'Ben');
ok(await ana.locator('[data-act="remove-person"]').count() === 0 && await ana.locator('[data-act="propose-remove"]:has-text("Ask to remove Ben")').count() === 1,
  'someone who joined has no plain Remove, only "Ask to remove"');
await ana.click('[data-act="person-cancel"]');
await editPerson(ana, 'Eli');
await ana.click('[data-act="remove-person"]');
await ana.waitForSelector('h3:has-text("Invite Eli")', { state: 'detached' });
const eli = await newPhone('Eli');
await eli.goto(`${BASE}/app#/join/${codes.Eli}`);
await eli.waitForSelector("text=That invite didn't work");
ok(true, 'Eli is removed and Eli\'s invite stops working');
await eli.context().close();

// 10. Dee signs out; Cy (not the one who started the circle) sends Dee a sign-in link
await dee.goto(`${BASE}/app#/you`);
await dee.click('[data-act="signout"]');
await dee.waitForSelector("text=Who is this for?");
await cy.goto(`${BASE}/app#/us/signin`);
await cy.click('[data-act="rejoin-link"]:has-text("Dee")');
const back = (await cy.locator('.code').first().textContent()).replace(/-/g, '');
const dee2 = await newPhone('Dee (new phone)');
await dee2.goto(`${BASE}/app#/join/${back}`);
await dee2.click('text=Sign in as Dee');
await letIn(dee2, cy);
await sees(dee2, 'Game night at Dee');
ok(await never(dee2, 'Our anniversary dinner', 1500), 'Dee is back in as Dee, with the shared moments and still not the private one');
await shot(dee2, 'c04-dee-back');

// 11. A vote to remove Dee: four joined, so 2 of the other 3 must agree (majority is the default)
await ana.goto(`${BASE}/app#/us`);
await editPerson(ana, 'Dee');
await ana.click('[data-act="propose-remove"]');
await sees(ana, 'Asked. 1 of 2 so far.');
await home(ben); await sync(ben);
await ben.waitForSelector('.vote:has-text("Ana wants to remove Dee")');
await home(cy); await sync(cy);
await cy.waitForSelector('.vote:has-text("Ana wants to remove Dee")');
await home(dee2); await sync(dee2);
ok(await never(dee2, 'wants to remove', 500), 'Ben and Cy get a vote card on Home; Dee does not see the vote');
await shot(ben, 'c05-vote');
await ben.click('[data-act="vote-keep"]');
ok(await ben.locator('.vote').count() === 0, 'Ben chooses to keep Dee and the card goes away for Ben');
await cy.click('[data-act="vote-remove"]');
await sees(cy, 'Dee was removed');
await sync(dee2).catch(() => {});
await dee2.waitForSelector("text=Who is this for?", { timeout: 10000 });
ok(true, 'Cy agrees, Dee is removed, and Dee\'s phone drops the space');
await home(ana); await sync(ana);
await sees(ana, 'Game night at Dee');
await ana.goto(`${BASE}/app#/us`);
ok(await ana.locator('a.item[href^="#/person/"]:has-text("Dee")').count() === 0, 'Dee is gone from People, and the moments from before stay');

// 12. The rule: only Ana, who started the circle, can change it
await ana.goto(`${BASE}/app#/us/remove`);
await ana.click('[data-act="remove-rule"][data-rule="all"]');
await ana.waitForSelector('[data-act="remove-rule"][data-rule="all"][aria-pressed="true"]');
await cy.goto(`${BASE}/app#/us/remove`); await sync(cy);
await sees(cy, 'everyone else agrees');
ok(await cy.locator('[data-act="remove-rule"]').count() === 0, 'Ana sets "everyone else agrees"; Cy sees the rule but cannot change it');

// 13. Cy leaves; the circle becomes two
await cy.goto(`${BASE}/app#/us`);
await cy.click('[data-act="leave"]');
await cy.waitForSelector("text=Who is this for?");
await home(ana); await sync(ana);
ok(await ana.locator('#tap-to').count() === 0, 'Cy leaves; Ana and Ben are a pair now');
await shot(ana, 'c06-after');

// 14. Presentation mode: a moment marked "hide when presenting" disappears until Ana stops (with her passcode)
await home(ana);
await ana.click('.fab');
await ana.fill('#f-title', 'Secret spa day');
await ana.check('input[name=discreet]');
await ana.click('text=Save to our story');
await home(ana); await sees(ana, 'Secret spa day');
await ana.evaluate(async () => { const L = await import('/js/lock.js'); await L.setLock('2468'); });
await ana.goto(`${BASE}/app#/you`);
await ana.click('[data-act="present"]');
await home(ana);
await sees(ana, 'Game night at Dee');
ok(await ana.locator('text=Secret spa day').count() === 0 && await ana.locator('.presenting').count() === 1, 'presenting: the hidden moment is gone from Home and a Presenting pill shows');
const spa = await ana.evaluate(async () => { const S = await import('/js/store.js'); return Object.values(S.state.moments).find((m) => m.title === 'Secret spa day').id; });
await ana.goto(`${BASE}/app#/moment/${spa}`);
await ana.waitForTimeout(500);
ok(await ana.locator('#sheet:not([hidden]) >> text=Secret spa day').count() === 0, 'its direct link doesn\'t open while presenting');
await ana.goto(`${BASE}/app#/search`);
await ana.fill('#search-q', 'spa');
await ana.waitForTimeout(400);
ok(await ana.locator('a.item:has-text("Secret spa day")').count() === 0, 'search doesn\'t find it');
await ana.click('.presenting [data-act="present-exit"]');
await ana.waitForSelector('.lock input');
await ana.click('.lock [data-cancel]');
ok(await ana.locator('.presenting').count() === 1, 'cancelling the passcode keeps presenting');
await ana.click('.presenting [data-act="present-exit"]');
await ana.fill('.lock input', '2468');
await ana.click('.lock >> text=Unlock');
await home(ana);
await sees(ana, 'Secret spa day');
ok(await ana.locator('.presenting').count() === 0, 'with the passcode, presenting stops and everything is back');
await ana.evaluate(async () => { const L = await import('/js/lock.js'); L.clearLock(); });

ok(errors.length === 0, 'no page errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
await browser.close();
