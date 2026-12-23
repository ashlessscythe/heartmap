// Family playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael starts a family with labels, adds a
// kid they write about, with a birthday, Mum joins and becomes an admin.
// Run: node test/family-playtest.mjs [base-url] [screenshot-dir]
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
const shot = (p, name, full = false) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const [Y, M] = [await page('Yael'), await page('Mum')];

await Y.goto(`${BASE}/app`);
await Y.click('[data-shape="family"]');
await Y.fill('input[name=me]', 'Yael');
await Y.locator('input[name=other]').nth(0).fill('Mum');
await Y.locator('select[name=rel]').nth(0).selectOption('Grandparent');
await Y.locator('input[name=other]').nth(1).fill('Dan');
await Y.click('[data-act="circle-more"]');
ok(await Y.locator('select[name=rel]').nth(0).inputValue() === 'Grandparent', 'labels survive adding another row');
await Y.locator('input[name=other]').nth(2).fill('Theo');
await Y.locator('select[name=rel]').nth(2).selectOption('Uncle');
await shot(Y, 'f1-setup', true);
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
await Y.waitForSelector('.rel:has-text("Grandparent")');
const code = (await Y.locator('.card:has-text("Invite Mum") .code').textContent()).replace(/-/g, '');

// A kid without a phone, whose birthday is in three days.
const soon = new Date(Date.now() + 3 * 86400e3);
await Y.click('[data-act="add-person"]');
await Y.fill('[data-form="add-person"] input[name=name]', 'Bo');
await Y.click('[data-form="add-person"] [data-r="Kid"]');
await Y.selectOption('select[name=bmonth]', String(soon.getMonth() + 1));
ok(await Y.locator('[data-form="add-person"] input[value=kid]').isChecked(), 'the Kid label picks a kid\'s page');
await shot(Y, 'f2-add', true);
await Y.click('[data-form="add-person"] button.primary');
await Y.waitForSelector('text=Pick both the month and the day');
await Y.selectOption('select[name=bday]', String(soon.getDate()));
await Y.fill('input[name=byear]', String(soon.getFullYear() - 7));
await Y.click('[data-form="add-person"] button.primary');
await Y.waitForSelector('.item:has-text("Bo"):has-text("Kid"):has-text("Doesn’t use Heartmap")');
await shot(Y, 'f3-us', true);

await M.goto(`${BASE}/app#/join/${code}`);
await M.locator('input[name=of_age]').check();
await M.click('text=Join as Mum');
await M.waitForSelector('text=Almost in');
await store(Y, (S) => S.sync());
await Y.goto(`${BASE}/app#/home`);
await Y.click('.request [data-act="req-approve"]');
await M.waitForSelector('#tabs:not([hidden])');
await M.waitForSelector('text=Bo turns 7');
await shot(M, 'f4-home', true);
await M.goto(`${BASE}/app#/calendar`);
await M.evaluate((d) => document.querySelector(`[data-day="${d}"]`)?.click(), `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`);
await shot(M, 'f5-calendar');
ok(soon.getMonth() !== new Date().getMonth() || (await M.locator('#app').innerText()).includes('Bo turns 7'), 'the birthday is on the calendar');

// Labels and admins from someone's page.
await Y.goto(`${BASE}/app#/us`);
await Y.click('.item:has-text("Mum")');
await Y.click('[data-act="person"]');
await Y.fill('#person-edit input[name=relation]', 'Nana');
await shot(Y, 'f6-edit', true);
await Y.click('#person-edit button.primary');
await Y.waitForSelector('#sheet .rel:has-text("Nana")');
await Y.click('[data-act="person"]');
await Y.click('[data-act="set-admin"]');
await Y.waitForSelector('#sheet:has-text("Admin")');
await shot(Y, 'f7-person');
await M.waitForFunction(async () => (await import('/js/store.js')).isAdmin());
await M.goto(`${BASE}/app#/us`);
ok((await M.locator('#app').innerText()).includes('Whoever runs it decides'), 'an admin can change how people are removed');

// A phone updating from an older version, which had synced past the labels, gets them.
await store(M, async (S) => { await new Promise((r) => setTimeout(r, 400)); const id = S.state.spaceId, k = `space:${id}`, old = await S.kvGet(k); for (const p of Object.values(old.people)) delete p.relation; delete old.format; await S.kvSet(k, old); });
await M.goto('about:blank'); await M.goto(`${BASE}/app#/us`);
await M.waitForSelector('.rel:has-text("Nana")');
ok(true, 'a phone upgrading from an older version fetches the labels it skipped');

// A grown daughter is a member like anyone else; one added as a kid by mistake can become one.
await Y.goto(`${BASE}/app#/us`);
await Y.click('[data-act="add-person"]');
await Y.fill('[data-form="add-person"] input[name=name]', 'Anna');
await Y.click('[data-form="add-person"] [data-r="Daughter"]');
ok(await Y.locator('[data-form="add-person"] input[value=phone]').isChecked(), 'a daughter gets an invite, not a kid\'s page');
await Y.locator('[data-form="add-person"]').scrollIntoViewIfNeeded();
await shot(Y, 'f8-daughter');
await Y.click('[data-form="add-person"] button.primary');
await Y.waitForSelector('.card:has-text("Invite Anna") .code, .card:has-text("Invite Anna") [data-act="invite"]');
await Y.waitForSelector('.item:has-text("Anna") .rel:has-text("Daughter")');
await Y.click('.item:has-text("Anna")');
await Y.waitForSelector('#sheet:has-text("Not joined yet")');
ok(!(await Y.locator('#sheet').innerText()).includes('a kid?'), 'nobody asks whether a daughter is a kid');
await Y.goto(`${BASE}/app#/us`);
await Y.click('[data-act="add-person"]');
await Y.fill('[data-form="add-person"] input[name=name]', 'Sam');
await Y.click('[data-form="add-person"] [data-r="Kid"]');
await Y.click('[data-form="add-person"] button.primary');
await Y.click('.item:has-text("Sam")');
await Y.waitForSelector('#sheet [data-act="kid-grown"]');
await shot(Y, 'f9-grown', true);
await Y.click('#sheet [data-act="kid-grown"]');
await Y.waitForSelector('#sheet:has-text("Not joined yet")');
await shot(Y, 'f10-invite', true);
await Y.click('[data-act="person"]');
await Y.click('#person-edit [data-r="Son"]');
await Y.click('#person-edit button.primary');
await Y.waitForSelector('#sheet .rel:has-text("Son")');
await Y.goto(`${BASE}/app#/us`);
await Y.waitForSelector('.card:has-text("Invite Sam")');
ok(true, 'someone added as a kid by mistake can be invited');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
