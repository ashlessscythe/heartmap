// Quick taps playtest, two phones against `npx wrangler dev` (default http://127.0.0.1:8787): Yael makes the buttons
// their own, sends one, changes the order, keeps the same ones in a second space, and does it again once the space is
// private, where the server never sees the words. Run: node test/taps-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const page = async (name) => {
  const p = await (await browser.newContext({ ...devices['iPhone 13'], bypassCSP: true })).newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const shot = async (p, name) => { await p.waitForTimeout(400); await p.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove())); return p.screenshot({ path: `${OUT}/taps-${name}.png` }); };
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const until = async (p, fn, arg) => { for (const end = Date.now() + 10000; ;) { if (await store(p, fn, arg)) return; if (Date.now() > end) throw new Error(`Timed out: ${fn}`); await p.waitForTimeout(100); } };
const tab = (p, t) => p.evaluate((x) => { location.hash = `#/${x}`; }, t);
const labels = (p) => p.locator('.chips.quick .chip:not(.edit)').evaluateAll((l) => l.map((e) => e.lastChild.textContent));
const rows = (p) => p.locator('#tap-list .tap-line .t').allTextContents();
const [Y, R] = [await page('Yael'), await page('Riley')];

await Y.goto(`${BASE}/app`);
await Y.fill('input[name=me]', 'Yael');
await Y.fill('input[name=other]', 'Riley');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.textContent('.code')).replace(/-/g, '');
await R.goto(`${BASE}/app#/join/${code}`);
await R.locator('input[name=of_age]').check();
await R.click('text=Join as Riley');
await R.waitForSelector('text=Almost in');
await store(Y, (S) => S.sync());
await tab(Y, 'home');
await Y.click('.request [data-act="req-approve"]');
await R.waitForSelector('#tabs:not([hidden])');
await tab(Y, 'home');
await Y.waitForSelector('.chips.quick');
ok((await labels(Y)).join() === 'Miss you,Big hug,Good morning,Goodnight', 'the usual four to start with');

// A new one, written by hand.
await Y.click('.chips.quick .edit');
await Y.waitForSelector('#tap-list');
await Y.click('a[href="#/tap/new"]');
await Y.click('[data-act="tap-save"]');
await Y.waitForSelector('text=Give it a few words');
await Y.click('[data-p="🌮"]');
await Y.fill('[data-tap="label"]', 'Tacos?');
ok((await Y.textContent('#tap-preview')).includes('Yael says Tacos?'), 'without words of its own it says what’s on the button');
await Y.fill('[data-tap="line"]', 'wants tacos');
ok((await Y.textContent('#tap-preview')).includes('Yael wants tacos 🌮'), 'shows how it arrives');
await shot(Y, 'edit');
await Y.click('[data-act="tap-save"]');
await Y.waitForSelector('#tap-list .t:text-is("Tacos?")');
await Y.click('[data-act="tap-idea"][aria-label="Add Heading home"]');
await Y.waitForSelector('#tap-list .t:text-is("Heading home")');

// The order: drag the last to the top, then arrow keys.
const grip = Y.locator('.grip').nth(5), box = await grip.boundingBox(), top = await Y.locator('.grip').first().boundingBox();
await Y.mouse.move(box.x + 20, box.y + 20);
await Y.mouse.down();
for (let y = box.y; y > top.y - 10; y -= 12) await Y.mouse.move(box.x + 20, y);
await Y.mouse.up();
await until(Y, (S) => S.state.taps.list[0].label === 'Heading home');
await Y.locator('.grip').nth(5).focus();
await Y.keyboard.press('ArrowUp');
await until(Y, (S) => S.state.taps.list[4].label === 'Tacos?');
ok((await rows(Y)).join() === 'Heading home,Miss you,Big hug,Good morning,Tacos?,Goodnight', 'dragged and moved with the keyboard');
await shot(Y, 'list');

// Change one of the usual ones, delete another.
await Y.click('#tap-list .t:text-is("Miss you")');
await Y.fill('[data-tap="label"]', 'Missing you');
await Y.click('[data-act="tap-save"]');
await Y.waitForSelector('#tap-list .t:text-is("Missing you")');
ok(await store(Y, (S) => S.state.taps.list[1].say === 'miss'), 'a new name on the button keeps the usual words');
await Y.click('#tap-list .t:text-is("Good morning")');
await Y.click('[data-act="tap-delete"]');
await Y.waitForSelector('#tap-list .t:text-is("Good morning")', { state: 'detached' });
await Y.click('[data-act="back"]');
await Y.waitForSelector('#sheet', { state: 'hidden' });
ok((await labels(Y)).join() === 'Heading home,Missing you,Big hug,Tacos?,Goodnight', 'Home has the new buttons');
await shot(Y, 'home');
ok((await store(R, async (S) => { await S.sync(); return S.state.taps; })) === null, 'Riley’s list is their own');

// Sent: live, then missed.
await tab(R, 'home');
await Y.click('.chips.quick .chip:has-text("Tacos?")');
await R.waitForSelector('.tap-burst:has-text("Yael wants tacos")');
ok((await R.textContent('.tap-burst')).trim() === '🌮Yael wants tacos', 'the taco fills Riley’s screen');
await R.waitForTimeout(500);
await shot(R, 'arrives');
const since = await store(Y, async (S) => (await S.api('GET', `/api/spaces/${S.state.spaceId}/taps`)).now);
await R.goto('about:blank');
await Y.click('.chips.quick .chip:has-text("Heading home")');
await until(Y, async () => document.body.textContent.includes('“Heading home” sent to Riley'));
await R.goto(`${BASE}/app#/home`);
await R.waitForSelector('.missed:has-text("Yael is heading home"):has-text("🏠")');
ok(since > 0, 'one that came while the app was closed waits on Home');
await tab(R, 'bell');
await R.waitForSelector('.bell-row:has-text("Yael wants tacos 🌮")');

// A second space with the same ones, then on its own again.
const first = await store(Y, (S) => S.state.spaceId);
await store(Y, async (S) => { await S.createSpace({ myName: 'Yael', names: ['Mum'], title: 'Mum and me', ofAge: true }); await S.sync(); });
const second = await store(Y, (S) => S.state.spaceId);
ok(first !== second && await store(Y, (S) => S.state.taps === null), 'a new space starts with the usual four');
await store(Y, (S, id) => S.switchSpace(id), first);
await store(Y, (S) => S.sync());
await tab(Y, 'taps');
await Y.waitForSelector('[data-tap-same]');
await Y.check('[data-tap-same]');
await Y.waitForSelector('text=A change here changes them everywhere');
await shot(Y, 'same');
await store(Y, async (S, id) => { await S.switchSpace(id); await S.sync(); }, second);
ok(await store(Y, (S) => S.state.taps?.same && S.state.taps.list.some((t) => t.label === 'Tacos?')), 'the same taps in the other space');
await store(Y, async (S, id) => { await S.switchSpace(id); await S.sync(); }, first);

// Private: the list is saved again, encrypted, and the server only knows that there was a tap.
await store(Y, (S) => S.votePrivacy('on'));
await store(R, (S) => S.votePrivacy('on'));
await store(Y, async (S) => { await S.sync(); await S.startPrivate(); await S.sync(); });
const raw = (p) => store(p, async (S) => (await S.api('GET', `/api/spaces/${S.state.spaceId}/sync?journals=1&since=0`)).taps);
for (let i = 0; !String(await raw(Y)).startsWith('e2e1:'); i++) { if (i > 50) throw new Error('The list was not encrypted.'); await Y.waitForTimeout(100); }
ok(await store(Y, async (S) => { await S.sync(); return S.state.taps.list.some((t) => t.label === 'Tacos?'); }), 'the list is encrypted and still opens here');
await store(R, async (S) => { await S.sync(); await S.askForKey(); });
await store(Y, async (S) => { await S.sync(); await S.answerKeyRequest(S.keyRequests()[0].id, true); });
await until(R, async (S) => { await S.sync(); return S.state.hasKey; });
await R.reload();
await R.waitForSelector('.page');
await tab(R, 'home');
await tab(Y, 'home');
await Y.click('.chips.quick .chip:has-text("Tacos?")');
// Live, or on Home if the phone wasn't connected again yet.
await R.locator('.tap-burst:has-text("Yael wants tacos"), .missed:has-text("Yael wants tacos")').first().waitFor();
const notice = await store(R, async (S) => (await S.api('GET', '/api/bell')).list.find((n) => n.words));
ok(notice.title === 'Yael sent you a tap' && !JSON.stringify(notice).includes('taco'), 'the notification doesn’t say what it was');
await tab(R, 'bell');
await R.waitForSelector('.bell-row:has-text("Yael wants tacos 🌮")');
ok(true, 'the app does');
await tab(Y, 'tap/3');
await Y.waitForSelector('#tap-preview:has-text("Yael sent you a tap")');
await shot(Y, 'private');

// Back to the usual ones, everywhere.
await tab(Y, 'taps');
await Y.click('[data-act="tap-usual"]');
await until(Y, (S) => S.state.taps.list.length === 4);
await Y.waitForFunction(() => document.querySelectorAll('#tap-list .tap-line').length === 4);
ok((await rows(Y)).join() === 'Miss you,Big hug,Good morning,Goodnight', 'back to the first four');
ok(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close();
