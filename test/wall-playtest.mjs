// Wall playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael and Mum in a family post, react,
// comment, answer the question of the day, save a post as a moment, report and hide, post offline, and do it all
// again once the space is private.
// Run: node test/wall-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, readdirSync } from 'node:fs';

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
const shot = (p, name, full = false) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const until = async (p, fn, arg) => { for (const end = Date.now() + 10000; ;) { if (await store(p, fn, arg)) return; if (Date.now() > end) throw new Error(`Timed out: ${fn}`); await p.waitForTimeout(100); } };
const tab = (p, t) => p.evaluate((x) => { location.hash = `#/${x}`; }, t);
const write = async (p) => { await tab(p, 'wall'); await p.waitForSelector('#sheet', { state: 'hidden' }); await p.click('a[href="#/write"]'); await p.waitForSelector('#sheet .composer'); };
const pics = readdirSync(new URL('../public/welcome/', import.meta.url)).filter((f) => f.endsWith('.webp')).slice(0, 3)
  .map((f) => ({ name: f, mimeType: 'image/webp', buffer: readFileSync(new URL(`../public/welcome/${f}`, import.meta.url)) }));
const [Y, M] = [await page('Yael'), await page('Mum')];

await Y.goto(`${BASE}/app`);
await Y.click('[data-shape="family"]');
await Y.fill('input[name=me]', 'Yael');
await Y.locator('input[name=other]').nth(0).fill('Mum');
await Y.locator('select[name=rel]').nth(0).selectOption('Parent');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.textContent('.code')).replace(/-/g, '');
await M.goto(`${BASE}/app#/join/${code}`);
await M.locator('input[name=of_age]').check();
await M.click('text=Join as Mum');
await M.waitForSelector('text=Almost in');
await store(Y, (S) => S.sync());
await tab(Y, 'home');
await Y.click('.request [data-act="req-approve"]');
await M.waitForSelector('#tabs:not([hidden])');
const day = await Y.evaluate(() => new Date().toLocaleDateString('en-CA'));
await store(Y, (S, d) => S.saveMoment({ kind: 'date', title: 'First snow at the cabin', place_name: 'Aspen', starts_at: `${Number(d.slice(0, 4)) - 3}${d.slice(4)}`, with: S.people().map((p) => p.id) }), day);

// Question of the day.
await Y.click('#tabs [data-tab="wall"]');
const q = await Y.textContent('.question b');
await Y.click('a.question');
await Y.fill('[data-form="answer"] textarea', 'Grandma falling asleep in the soup');
await Y.click('[data-form="answer"] button');
await Y.waitForSelector('text=You’re the first');
await until(M, (S) => S.posts().length === 1);
ok(await M.locator('#tabs [data-tab="wall"].news').count() === 1, 'a dot on the Wall tab says something is new');
await tab(M, 'wall');
await M.waitForSelector('text=Yael answered. Add yours to see it.');
await M.click('a.question');
await M.waitForSelector('#sheet >> text=Yael answered. Add yours to see it.');
ok(await M.textContent('#sheet .question h2') === q && !(await M.locator('body').innerText()).includes('soup'), 'the same question for both, and the answer stays covered');
await shot(M, 'w1-question', true);
await M.fill('[data-form="answer"] textarea', 'The dog stealing a whole pizza');
await M.click('[data-form="answer"] button');
await M.waitForSelector('text=Grandma falling asleep');
ok(true, 'answering uncovers the others');
await M.click('#sheet [data-act="back"]');
await M.waitForSelector('a.question:has-text("You answered")');
ok(await M.locator('.otd:has-text("3 years ago"):has-text("First snow at the cabin")').count() === 1, 'on this day comes back on the wall');

// A post with photos; reactions; comments.
await write(Y);
await Y.fill('[data-form="post"] textarea', 'Snow day! School is closed and nobody is getting out of pajamas.');
await Y.setInputFiles('[data-act="wall-files"]', pics);
await Y.waitForSelector('.composer .ph >> nth=2');
ok(await Y.inputValue('[data-form="post"] textarea') !== '', 'picking photos keeps the words');
await Y.click('[data-form="post"] button.primary');
await Y.waitForSelector('.wrow.read:has-text("Snow day!")');
await until(M, (S) => S.posts().some((p) => p.kind === 'post' && S.photosOfPost(p.id).filter((x) => !x.pending).length === 3));
const post = await store(M, (S) => S.posts().find((p) => p.kind === 'post').id);
const card = `[data-post="${post}"]`;
await M.waitForSelector(`${card}.new:not(.read)`);
await shot(M, 'w2-new');
ok(await M.locator('.caught-up').textContent() === 'That’s everything', 'a new post stands out, and the wall doesn’t claim you’re caught up');
await M.click(card);
await M.click('#sheet [data-act="react-open"]');
await M.click('#sheet .react-pick [data-e="🥹"]');
await until(Y, (S, p) => S.reactionsOn(p).length === 1, post);
ok(await store(Y, (S, p) => !S.newsOn(p), post), 'a reaction alone doesn’t make a post new');
await M.fill('#sheet [data-form="comment"] textarea', 'Send more pictures');
await M.click('#sheet [data-form="comment"] button');
await Y.waitForSelector(`${card}.new.read:has-text("New comment from Mum")`);
await Y.waitForFunction((s) => [...document.querySelectorAll(`${s} .im img`)].every((i) => i.naturalWidth > 0), card);
await shot(Y, 'w3-list', true);
ok(await store(M, (S, p) => !S.newsOn(p), post), 'opening it settles it for whoever read it');
await M.waitForSelector('#sheet .comment:has-text("Send more pictures")');
await shot(M, 'w4-post', true);
ok(await M.inputValue('#sheet [data-form="comment"] textarea') === '', 'a sent comment leaves the box empty');

// Replies, three levels deep, and a reaction on a comment.
const reply = async (p, to, text) => {
  await p.click(`#sheet .comment:has(> .body:text-is("${to}")) [data-act="comment-reply"]`);
  await p.fill('#sheet form[data-parent] textarea', text);
  await p.click('#sheet form[data-parent] .btn.primary');
  await p.waitForSelector(`#sheet .comment:has-text("${text}")`);
};
const sees = (p, text) => p.waitForSelector(`#sheet .comment:has(> .body:text-is("${text}"))`);
await Y.click(card);
await Y.fill('#sheet form[data-form="comment"]:not([data-parent]) textarea', 'Half a thought');
await reply(Y, 'Send more pictures', 'There are only three');
ok(await Y.inputValue('#sheet form[data-form="comment"] textarea') === 'Half a thought', 'replying leaves what was being written below alone');
await sees(M, 'There are only three');
await reply(M, 'There are only three', 'Then take more');
await sees(Y, 'Then take more');
await reply(Y, 'Then take more', 'My hands are cold');
await sees(M, 'My hands are cold');
const at = (p, text) => p.locator(`#sheet .comment:has(> .body:text-is("${text}"))`);
const deep = (p, text) => at(p, text).evaluate((e) => { let n = 1; while ((e = e.parentElement.closest('.replies'))) n++; return n; });
ok((await Promise.all(['Send more pictures', 'There are only three', 'Then take more', 'My hands are cold'].map((t) => deep(M, t)))).join() === '1,2,3,3', 'replies step in, up to three levels');
ok((await at(M, 'My hands are cold').innerText()).includes('to you'), 'past that, a reply says whose comment it is to');
await at(M, 'My hands are cold').locator('[data-act="react-open"]').click();
await shot(M, 'w4-replies', true);
await M.click('#sheet .comment .react-pick [data-e="❤️"]');
await at(Y, 'My hands are cold').locator('.react:has-text("Mum")').waitFor();
ok(true, 'a comment takes a reaction');

// The menu: held on a phone, a right click or the dots elsewhere.
const holdOn = async (p, text) => {
  const b = await at(p, text).locator('.body').boundingBox(), cdp = await p.context().newCDPSession(p), pt = { x: b.x + 30, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await p.waitForSelector('.comment-menu');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(100);
};
await at(M, 'My hands are cold').scrollIntoViewIfNeeded();
await holdOn(M, 'My hands are cold');
ok((await M.locator('.comment-menu [role="menuitem"]').allInnerTexts()).join() === 'Reply,Copy,Select text,Report', 'holding a comment opens its menu, and letting go leaves it open');
await shot(M, 'w4-menu');
await M.click('.comment-menu [data-e="👏"]');
await at(Y, 'My hands are cold').locator('.react:has-text("👏")').waitFor();
ok(await M.locator('.comment-menu').count() === 0, 'a reaction from the menu lands, and closes it');
await M.context().grantPermissions(['clipboard-read', 'clipboard-write']);
await at(M, 'My hands are cold').locator('.body').click({ button: 'right' });
await M.click('.comment-menu [data-act="comment-copy"]');
await M.waitForSelector('text=Copied');
ok(await M.evaluate(() => navigator.clipboard.readText()) === 'My hands are cold', 'Copy takes the words');
const canSelect = (p, text) => at(p, text).locator('.body').evaluate((e) => getComputedStyle(e).userSelect);
ok(await canSelect(M, 'My hands are cold') === 'none', 'comments can’t be selected by accident');
await at(M, 'My hands are cold').locator('[data-act="comment-menu"]').click();
await M.click('.comment-menu [data-act="comment-select"]');
ok(await canSelect(M, 'My hands are cold') === 'text' && await M.evaluate(() => getSelection().toString().trim()) === 'My hands are cold', 'Select text selects them');
await reply(Y, 'Send more pictures', 'Look, a new one');
await until(M, (S) => Object.values(S.state.comments).some((c) => c.body === 'Look, a new one'));
await M.waitForTimeout(400);
ok(await M.evaluate(() => getSelection().toString().trim()) === 'My hands are cold', 'a new comment coming in doesn’t let go of them');
await M.click('#sheet h3');
await sees(M, 'Look, a new one');
ok(await canSelect(M, 'My hands are cold') === 'none', 'touching elsewhere ends it');
await at(M, 'Then take more').locator('[data-act="comment-menu"]').click();
ok((await M.locator('.comment-menu [role="menuitem"]').allInnerTexts()).join() === 'Reply,Copy,Select text,Edit,Delete', 'your own can be edited and deleted there');
await M.keyboard.press('Escape');
ok(await M.locator('.comment-menu').count() === 0 && await M.locator('#sheet').isVisible(), 'Escape closes only the menu');
await at(M, 'Then take more').locator('[data-act="comment-menu"]').click();
await M.click('.comment-menu [data-act="comment-delete"]');
await Y.waitForSelector('#sheet .comment.gone:has-text("Comment deleted")');
ok(await at(Y, 'My hands are cold').count() === 1, 'deleting a comment keeps the replies to it');
await shot(Y, 'w4-deleted', true);
await Y.click('#sheet [data-act="back"]');
await Y.waitForSelector('#sheet', { state: 'hidden' });
await M.click('#sheet .post-ph button');
await M.waitForSelector('.viewer img');
await M.click('.viewer [data-close]');

// Save as a moment: words, photos, and reactions on the moment.
await M.click('[data-act="post-keep"]');
await M.waitForSelector('#sheet #f-title');
ok((await M.inputValue('#f-title')).startsWith('Snow day! School'), 'saving a post opens the moment to finish');
await until(Y, (S) => S.moments().some((m) => m.title.startsWith('Snow day!') && S.photosOf(m.id).length === 3));
const mid = await store(Y, (S) => S.moments().find((m) => m.title.startsWith('Snow day!')).id);
await tab(Y, `moment/${mid}`);
await Y.click('#sheet [data-act="react-open"]');
await Y.click('#sheet .react-pick [data-e="❤️"]');
await until(M, (S, id) => S.reactionsOn(id).length === 1, mid);
await shot(Y, 'w5-moment', true);
ok(true, 'moments take reactions too');

// Offline: a post and a reaction wait, and arrive.
await tab(Y, 'wall');
await write(Y);
await Y.context().setOffline(true);
await Y.fill('[data-form="post"] textarea', 'Written in the tunnel');
await Y.click('[data-form="post"] button.primary');
await Y.waitForSelector('.wrow:has-text("tunnel"):has-text("sending")');
await store(Y, (S, p) => S.react('post', p, '👏'), post);
await Y.context().setOffline(false);
await store(Y, (S) => S.flush());
await until(M, (S, p) => S.posts().some((x) => x.body === 'Written in the tunnel') && S.reactionsOn(p).length === 2, post);
ok(true, 'offline posts and reactions arrive later');

// New and seen: in order, on another device, left as new, hidden, on Home and Calendar.
const post2 = async (p, body) => { await store(p, (S, b) => S.savePost({ body: b }), body); };
await tab(M, 'wall');
await store(M, (S) => S.markSeen([...S.allNews().keys()]));
for (const t of ['First new one', 'Second new one', 'Third new one']) { await post2(Y, t); await until(M, (S, b) => S.posts().some((p) => p.body === b), t); }
await M.waitForSelector('.wrow.new >> nth=2');
await shot(M, 'w8-new-and-seen', true);
await M.click('[data-act="wall-hide-seen"]');
ok(await M.locator('.wrow').count() === 3 && await M.locator('.caught-up').textContent() === 'That’s everything new', 'the eye leaves only what’s new');
await shot(M, 'w9-hidden');
await M.click('.wrow:has-text("Third new one")');
await M.click('[data-act="wall-next"]');
await M.waitForSelector('#sheet >> text=Second new one');
await shot(M, 'w10-next');
await M.click('[data-act="wall-keep"]');
await M.waitForSelector('#sheet', { state: 'hidden' });
ok((await M.locator('.wrow .tx').allTextContents()).join() === 'Second new one,First new one', 'Next goes on to the next one, Back to the list, and one can be kept as new');
const { body: code2 } = { body: await store(M, async (S) => (await S.api('POST', '/api/link')).code) };
const M2 = await page('Mum’s laptop');
await M2.goto(`${BASE}/app`);
await M2.evaluate(async (c) => { const S = await import('/js/store.js'); await S.claimLink(c); location.hash = '#/wall'; }, code2);
await M2.reload();
await M2.waitForSelector('.wrow >> nth=3');
ok((await M2.locator('.wrow.new .tx').allTextContents()).join() === 'Second new one,First new one', 'what was opened on the phone is seen on the laptop too');
await M2.click('.wrow:has-text("First new one")');
await M2.waitForSelector('#sheet .nextbar');
await M2.waitForTimeout(600);
await store(M, (S) => S.sync());
await M.waitForFunction(() => document.querySelectorAll('.wrow').length === 1);
ok(!(await store(Y, async (S) => JSON.stringify(await S.api('GET', `/api/spaces/${S.state.spaceId}/sync?since=0&seen=0`)))).includes('"at":0'), 'and nobody else is told');
await M.click('[data-act="wall-hide-seen"] >> nth=0');
const old = await store(Y, (S) => S.saveMoment({ kind: 'trip', title: 'That week in Oaxaca', starts_at: '2019-03-02', with: S.people().map((p) => p.id) }));
await store(Y, (S, d) => S.saveMoment({ kind: 'date', title: 'Pancakes for dinner', starts_at: d, with: S.people().map((p) => p.id) }), day);
await until(M, (S) => S.moments().some((m) => m.title.startsWith('Pancakes')));
await tab(M, 'home');
await M.waitForSelector('.item.new:has-text("Oaxaca"):has-text("New")');
await shot(M, 'w11-home', true);
await M.click('[data-act="home-hide-seen"]');
ok(await M.locator('.item.read').count() === 0 && await M.locator('.item.new').count() >= 2, 'Home can leave out what’s been seen too');
await M.click('[data-act="home-hide-seen"]');
await tab(M, 'calendar');
await M.waitForSelector('.cal .fresh');
await shot(M, 'w12-calendar', true);
await store(M, (S, i) => { location.hash = `#/moment/${S.moments().find((m) => m.title.startsWith('Pancakes')).id}`; }, old);
await M.waitForSelector('#sheet >> text=Pancakes');
await tab(M, 'calendar');
await M.waitForSelector('#sheet', { state: 'hidden' });
ok(await M.locator('.cal .fresh').count() === 0, 'a day with something new has a ring until it’s opened');

// The bell, and Us behind your picture.
await store(M, async (S, p) => { await S.saveComment(null, 'Look at the bell', undefined, p); }, post);
await Y.waitForSelector('#tabs [data-tab="bell"].news');
await Y.click('#tabs [data-tab="bell"]');
await Y.waitForSelector('.bell-row.new:has-text("Mum commented on your post")');
await shot(Y, 'w13-bell', true);
ok(await Y.locator('#tabs [data-tab="bell"].news').count() === 0, 'opening the notifications takes the dot away');
await Y.click('.bell-row:has-text("Look at the bell")');
await Y.waitForSelector('#sheet .comment:has-text("Look at the bell")');
ok(true, 'and one leads to what it’s about');
await Y.click('#sheet [data-act="back"]');
await Y.waitForSelector('.bell-row');
await tab(Y, 'wall');
await Y.waitForSelector('.bell-row', { state: 'detached' });
await tab(Y, 'bell');
await Y.waitForSelector('.bell-row');
ok(await Y.locator('.bell-row.new').count() === 0, 'the next time they’re all seen');
ok(await Y.locator('#tabs a').count() === 6 && await Y.locator('#tabs [data-tab="us"]').count() === 0, 'Us has left the bar');
await Y.click('a.me');
await Y.waitForSelector('h2:text-is("Settings")');
await shot(Y, 'w14-us');
await Y.click('.top [data-act="back"]');
await Y.waitForSelector('.bell-row');
ok(true, 'it opens from your picture, and Back leaves it');
await M2.context().close();

// Report, decide, hide, mute, blocked words, presenting.
await tab(M, 'wall');
await write(M);
await M.fill('[data-form="post"] textarea', 'kill yourself');
await M.click('[data-form="post"] button.primary');
await M.waitForSelector('text=aren’t allowed here');
await M.fill('[data-form="post"] textarea', 'Someone ate my yogurt and I know who');
await M.click('[data-form="post"] button.primary');
await until(Y, (S) => S.posts().some((x) => x.body?.includes('yogurt')));
const yogurt = await store(Y, (S) => S.posts().find((x) => x.body?.includes('yogurt')).id);
await store(M, async (S) => { const c = S.posts().find((p) => p.body === 'Written in the tunnel'); await S.report('post', c.id); });
await until(M, (S) => !S.posts().some((p) => p.body === 'Written in the tunnel'));
ok(true, 'a reported post is gone for whoever reported it');
await tab(Y, `post/${yogurt}`);
await Y.click('#sheet [data-act="hide-person"]');
await Y.waitForFunction(() => location.hash === '#/bell' && document.querySelector('#sheet').hidden);
ok(true, 'hiding someone from their post leads back to where it was opened');
await tab(Y, 'wall');
ok(!(await Y.locator('#app').innerText()).includes('yogurt'), 'hiding someone takes their posts away');
await store(Y, async (S) => S.hidePerson(S.others()[0].id, false));
await Y.waitForSelector('text=yogurt');
await store(Y, (S) => S.setPresenting(true));
ok(await Y.locator('#tabs [data-tab="wall"]').isHidden() && !(await Y.locator('#app').innerText()).includes('yogurt'), 'the wall is out of view when presenting');
await store(Y, (S) => S.setPresenting(false));
await tab(Y, 'us');
await Y.click('[data-act="quiet"]');
await Y.waitForSelector('text=Muted');
await store(Y, (S) => S.setQuiet(false));

// Private: what's on the wall is locked, new posts too, and the server only has ciphertext.
await store(Y, (S) => S.votePrivacy('on'));
await store(M, async (S) => { await S.sync(); await S.votePrivacy('on'); });
await store(Y, async (S) => { await S.sync(); await S.startPrivate(); });
await tab(Y, 'wall');
for (let i = 0; i < 12 && await store(Y, (S) => S.state.space.unconverted); i++) { await Y.waitForTimeout(1500); await store(Y, (S) => S.sync()); }
ok(await store(Y, (S) => S.state.space.unconverted) === 0, 'the wall changes over with everything else');
await tab(M, 'wall');
await M.waitForSelector('text=needs the key first');
const asked = await store(M, (S) => S.askForKey());
await store(Y, async (S) => { await S.sync(); await S.answerKeyRequest(S.keyRequests()[0].id, true); });
await store(M, (S) => S.sync());
await M.waitForSelector('text=yogurt');
await write(M);
await M.fill('[data-form="post"] textarea', 'A secret just for us');
await M.setInputFiles('[data-act="wall-files"]', pics[0]);
await M.waitForSelector('.composer .ph');
await M.click('[data-form="post"] button.primary');
await until(Y, (S) => S.posts().some((p) => p.body === 'A secret just for us' && S.photosOfPost(p.id).length === 1));
const secret = await store(Y, (S) => S.posts().find((p) => p.body === 'A secret just for us').id);
await tab(Y, `post/${secret}`);
await Y.fill('#sheet form[data-form="comment"] textarea', 'Our secret');
await Y.click('#sheet form[data-form="comment"] .btn.primary');
await tab(M, `post/${secret}`);
await sees(M, 'Our secret');
await reply(M, 'Our secret', 'Not a word');
await sees(Y, 'Not a word');
ok(await deep(Y, 'Not a word') === 2, 'replies work in a private space too');
await tab(Y, 'wall'); await tab(M, 'wall');
const raw = await store(Y, async (S) => { const r = await S.api('GET', `/api/spaces/${S.state.spaceId}/sync?since=0`); return { posts: r.posts.map((p) => p.body), comments: r.post_comments.filter((c) => !c.deleted).map((c) => c.body), photos: r.post_photos.map((p) => p.e2e) }; });
ok(raw.posts.every((b) => b.startsWith('e2e1:')) && raw.comments.every((b) => b.startsWith('e2e1:')) && raw.photos.every(Boolean), 'the server holds only locked posts, comments and photos');
ok(asked.check && (await store(Y, async (S) => (await S.exportFile()).wall.map((p) => p.text))).includes('A secret just for us'), 'the export opens the wall');
await Y.waitForFunction(() => [...document.querySelectorAll('.wrow .im img')].every((i) => i.naturalWidth > 0));
await store(Y, (S) => S.posts().length);

// Dark theme, and a phone that skipped the wall in an older version.
await tab(Y, 'us/theme'); await Y.click('[data-t="night"]'); await tab(Y, 'wall');
await Y.waitForTimeout(400);
await shot(Y, 'w6-night', true);
await store(M, async (S) => { await new Promise((r) => setTimeout(r, 400)); const k = `space:${S.state.spaceId}`, o = await S.kvGet(k); for (const x of ['posts', 'reactions', 'hides', 'reports']) delete o[x]; o.format = 2; await S.kvSet(k, o); });
await M.goto('about:blank'); await M.goto(`${BASE}/app#/wall`);
await M.waitForSelector('text=yogurt');
ok(true, 'a phone upgrading from an older version gets the whole wall');
await M.setViewportSize({ width: 320, height: 640 }); await M.waitForTimeout(200);
await shot(M, 'w7-small');
ok(await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a small phone');

ok(!errors.length, 'no page errors' + (errors.length ? `: ${errors.join(' | ')}` : ''));
await browser.close();
