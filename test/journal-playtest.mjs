// Journal entries, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael writes one for nobody else, leaves
// halfway and picks it up again, saves it with a photo, and Riley's phone never hears of it; then Yael shares it.
// Run: node test/journal-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const browser = await chromium.launch();
const errors = [];
const page = async (name) => {
  const p = await (await browser.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce' })).newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  return p;
};
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
const store = (p, fn, arg) => p.evaluate(`import('/js/store.js').then((S) => (${fn})(S, ${JSON.stringify(arg ?? null)}))`);
const settled = async (p) => { for (let i = 0; i < 100 && await store(p, (S) => S.state.pending || S.state.syncing); i++) await p.waitForTimeout(100); await store(p, (S) => S.sync()); };
const words = (p) => p.evaluate(() => import('/js/journal.js').then((J) => J.written())); // as it will be saved
const titles = (p) => store(p, (S) => Object.values(S.state.moments).filter((m) => !m.deleted).map((m) => m.title));
const photo = { name: 'p.png', mimeType: 'image/png', buffer: readFileSync(new URL('../public/icon-512.png', import.meta.url)) };
const [Y, R] = [await page('Yael'), await page('Riley')];

await Y.goto(`${BASE}/app`);
await Y.fill('input[name=me]', 'Yael');
await Y.fill('input[name=other]', 'Riley');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.textContent('.code')).replace(/-/g, '');
await R.goto(`${BASE}/app#/join/${code}`);
await R.check('input[name=of_age]');
await R.click('text=Join as Riley');
await R.waitForSelector('text=Almost in');
await Y.goto(`${BASE}/app#/home`);
await store(Y, (S) => S.sync());
await Y.click('[data-act="req-approve"]');
await R.waitForSelector('#tabs:not([hidden])');

// A blank page
await Y.click('.fab');
await Y.click('[data-k="journal"]');
ok(await Y.isDisabled('.journal .save'), 'nothing to save yet');
ok((await Y.textContent('.jmeta')).includes('Only me'), 'it starts as Only me');
await shot(Y, 'journal-1-blank');
await Y.click('text=Another');
await Y.fill('.jnote', 'We drove out just before five and the whole lake was orange.\n\nI keep thinking about how quiet it got.');
await Y.waitForSelector('.jbar .st:has-text("Draft saved")');
ok(!(await Y.isVisible('.journal > .chips')) && !(await Y.isVisible('.jnudge')), 'the kinds and the nudge make room for the words');
await shot(Y, 'journal-2-writing');

// Leaving halfway, right after a word, and coming back later (a fresh start of the app)
await Y.locator('.jnote').press('End');
await Y.locator('.jnote').pressSequentially(' Still.');
await Y.click('.journal [data-act="back"]');
await Y.waitForSelector('#sheet', { state: 'hidden' });
await Y.reload();
await Y.click('.fab');
await Y.fill('#f-title', 'Typed first');
await Y.click('[data-k="journal"]');
ok((await words(Y)).endsWith('Still.') && (await Y.inputValue('.jtitle')) === 'Typed first', `the draft is back, with what was typed before: ${JSON.stringify([await words(Y), await Y.inputValue('.jtitle')])}`);
await Y.click('[data-k="date"]');
ok((await Y.inputValue('textarea[name=note]')).endsWith('Still.') && await Y.isChecked('input[name=sees][value=me]'), 'as another kind the words stay, and stay Only me');
await Y.click('[data-k="journal"]');
ok((await words(Y)).split('Still.').length === 2, 'back again: not doubled');
await Y.fill('.jtitle', 'The quiet part of the lake');
await Y.locator('.jtitle').press('Enter');
ok(await Y.evaluate(() => document.activeElement.matches('.jnote')), 'Enter in the title goes on to the words');

// Formatting: from the buttons, from the keyboard, and pasted
const line = async (text, key = 'Enter') => { await Y.keyboard.type(text); if (key) await Y.keyboard.press(key); };
await Y.click('.jbar .aa');
await line('', 'Enter');
await Y.click('[data-f="h"]');
ok(await Y.evaluate(() => document.activeElement.matches('.jnote')), 'the buttons leave the cursor in the words');
await line('What I saw');
await Y.click('[data-f="b"]'); await line('orange', null); await Y.click('[data-f="b"]'); await line(' and ', null);
await Y.click('[data-f="i"]'); await Y.click('[data-f="u"]'); await line('still', null); await Y.click('[data-f="i"]'); await Y.click('[data-f="u"]');
await line('');
await Y.click('[data-f="ul"]'); await line('ducks'); await line('one * boat');
ok(await Y.getAttribute('[data-f="ul"]', 'aria-pressed') === 'true', 'the button shows it’s a list');
await line('');
await Y.click('[data-f="ol"]'); await line('first'); await line('second'); await line('');
await Y.click('[data-f="q"]'); await line('Stay a while'); await line('');
await line('Done.', null);
const formatted = '## What I saw\n**orange** and *<u>still</u>*\n- ducks\n- one \\* boat\n1. first\n2. second\n> Stay a while\nDone.';
ok((await words(Y)).endsWith(formatted), `formatting is written down: ${JSON.stringify(await words(Y))}`);
await shot(Y, 'journal-2-formatting');
await Y.click('[data-f="h"]'); await Y.click('[data-f="q"]'); await Y.click('[data-f="ul"]'); await Y.click('[data-f="ul"]');
ok((await words(Y)).endsWith(formatted), 'heading, quote, list and back to plain');
const paste = (type, data) => Y.evaluate(([type, data]) => { const d = new DataTransfer(); d.setData(type, data); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [type, data]);
await paste('text/html', '<meta><b style="font-weight:normal"><span style="font-weight:700">Big</span>\n <a href="https://x.test">link</a><img src=x onerror="window.bad=1"><script>window.bad=1</script></b>');
ok((await words(Y)).endsWith('Done.**Big** link') && !(await Y.evaluate(() => window.bad || document.querySelector('.jnote img, .jnote a, .jnote script'))), `pasting keeps words and formatting, nothing else: ${JSON.stringify((await words(Y)).slice(-60))}`);
await paste('text/plain', ' *as is*');
ok((await words(Y)).endsWith('link \\*as is\\*'), 'plain text stays as it is');
const full = await words(Y);
await Y.evaluate(() => document.activeElement.blur());
await Y.click('[data-k="date"]');
ok(!(await Y.inputValue('textarea[name=note]')).includes('**'), 'another kind gets the words without marks');
await Y.click('[data-k="journal"]');
ok((await words(Y)) === full, 'and Journal gets the formatting back');

// The bar and its panels
await Y.click('.jbar [data-p="sticker"]');
await Y.click('.jpanel [data-s="cozy"]');
await Y.click('[data-act="j-done"]');
await Y.click('.jbar [data-p="with"]');
await Y.click('.jpanel .chip:has-text("Riley")');
await Y.click('[data-act="j-done"]');
await Y.click('.jbar [data-p="place"]');
await Y.waitForSelector('.jpanel #place-q');
await Y.click('.jpanel', { position: { x: 20, y: 20 } });
ok(!(await Y.isVisible('.jpanel')), 'a tap outside closes a panel');
await Y.click('.jmeta [data-p="who"]');
ok(await Y.isChecked('input[name=sees][value=me]'), 'Only me is picked');
await shot(Y, 'journal-3-who');
await Y.click('[data-act="j-done"]');
await Y.setInputFiles('.jbar input[type=file]', photo);
await Y.waitForSelector('#f-photos .ph');
await shot(Y, 'journal-4-extras');
await Y.click('.journal .save');
await Y.waitForSelector('.jread');
await settled(Y);
await shot(Y, 'journal-5-read');
ok(await Y.isVisible('.jread h3') && await Y.isVisible('.jread ul li') && await Y.isVisible('.jread blockquote') && !(await Y.textContent('.jread')).includes('**'), 'the formatting shows when reading');
ok((await store(Y, (S) => S.moments()[0].note)) === full, 'and is saved as it was written');
ok((await Y.textContent('.facts')).includes('Only you can see this') && !(await Y.isVisible('form[data-form="comment"]')), 'read back: only you, no comments');
ok(await Y.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith('heartmap-draft'))), 'no draft left behind');
await settled(R);
ok((await titles(R)).length === 0, 'Riley’s phone has nothing, though Riley was there');
await Y.goto(`${BASE}/app#/calendar`);
await shot(Y, 'journal-6-calendar');
await store(Y, (S) => S.setPresenting(true));
ok((await store(Y, (S) => S.moments().length)) === 0, 'out of view while presenting');
await store(Y, (S) => S.setPresenting(false));

// Editing: halfway changes come back, or go
const id = await store(Y, (S) => S.moments()[0].id);
await Y.goto(`${BASE}/app#/log/${id}`);
await Y.fill('.jnote', 'Changed my mind');
await Y.click('.journal [data-act="back"]');
await Y.goto(`${BASE}/app#/log/${id}`);
ok((await words(Y)) === 'Changed my mind', 'an unsaved edit is kept');
await Y.click('text=Start over');
ok((await words(Y)).startsWith('We drove'), 'Start over brings back what was saved');
await Y.click('.jmeta [data-p="who"]');
await Y.check('input[name=sees][value=all]');
await Y.click('[data-act="j-done"]');
await Y.click('.journal .save');
await Y.waitForSelector('.jread');
await settled(Y); await settled(R);
ok((await titles(R)).join() === 'The quiet part of the lake', 'shared: Riley can read it');
await R.goto(`${BASE}/app#/moment/${id}`);
await R.waitForSelector('.jread');
ok((await R.textContent('#sheet')).includes('shared it here') && await R.isVisible('form[data-form="comment"]'), 'Riley sees it was shared, and can comment');
await R.goto(`${BASE}/app#/log/${id}`);
await R.click('.jmeta [data-p="who"]');
ok(!(await R.isVisible('input[name=sees][value=me]')), 'Riley can’t make it Only me');

// Without a title it's called by how it starts, and that isn't shown twice
await Y.goto(`${BASE}/app#/log`);
await Y.click('[data-k="journal"]');
await Y.fill('.jnote', 'Just a thought.\nAnd another.');
await Y.click('.journal .save');
await Y.waitForSelector('.jread');
ok(!(await Y.isVisible('#sheet h2')) && (await titles(Y)).includes('Just a thought.'), 'no title needed');

ok(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close();
