// App Store screenshots for Heartmap, made from the real app against `npx wrangler dev`.
// It sets up a fictional couple (Maya and Jordan) and a fictional family, imports a year of demo moments with
// illustrated "photos" (store/scenes.js, no real people or stock photos), then captures each screen and frames it
// with a caption at the sizes App Store Connect asks for:
//   iPhone 6.1"/6.3" ("iPhone with Dynamic Island, medium display")  1206 x 2622   (store/out/iphone-63/)
//   (iPhone only: the app doesn't target iPad, TARGETED_DEVICE_FAMILY 1, so no iPad set is needed)
// Raw captures go to store/out/raw/. The map needs tiles.openfreemap.org, so run it somewhere with internet access
// (the "Heartmap store screenshots" workflow does).
// Run: node store/shots.mjs [base-url]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const HERE = new URL('.', import.meta.url).pathname;
const OUT = join(HERE, 'out');
for (const d of ['raw', 'iphone-63', 'tmp']) rmSync(join(OUT, d), { recursive: true, force: true });
for (const d of ['raw', 'iphone-63', 'tmp']) mkdirSync(join(OUT, d), { recursive: true });
const sceneSrc = readFileSync(join(HERE, 'scenes.js'), 'utf8');

// ---- Demo data, dated around today so countdowns, "on this day" and the anniversary all show ----
const today = new Date(); today.setHours(12, 0, 0, 0);
const ymd = (offset, yearsBack = 0) => {
  const d = new Date(today.getTime() + offset * 86400e3); d.setFullYear(d.getFullYear() - yearsBack);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const both = ['Maya', 'Jordan'];
const moments = [
  { date: ymd(12, 2), kind: 'milestone', title: 'First date', place: 'Menya Ramen, Denver', lat: 39.7527, lng: -104.9967, with: both, sticker: 'spicy', favorite: true, note: 'We both ordered the spicy one and pretended it was fine.', photos: ['ramen.jpg'] },
  { date: ymd(-300), kind: 'milestone', title: 'Moved in together', place: 'Highland, Denver', lat: 39.7613, lng: -105.0117, with: both, sticker: 'cozy', yearly: true },
  { date: ymd(-365), time: '18:30', kind: 'date', title: "Sunset at Sloan's Lake", place: "Sloan's Lake Park, Denver", lat: 39.7489, lng: -105.0466, with: both, sticker: 'heart', favorite: true, note: 'Brought the good blanket. Stayed until the geese went to bed.', photos: ['sunset-lake.jpg'] },
  { date: ymd(-6), time: '19:00', kind: 'date', title: 'Ice skating downtown', place: 'Skyline Park, Denver', lat: 39.7475, lng: -104.9966, with: both, sticker: 'laugh', favorite: true, note: 'Jordan fell twice and blamed the skates.', photos: ['skating.jpg'] },
  { date: ymd(-13), time: '09:30', kind: 'date', title: 'Slow Sunday coffee', place: 'Huckleberry Roasters, Denver', lat: 39.7596, lng: -104.9859, with: both, sticker: 'coffee', photos: ['coffee.jpg'] },
  { date: ymd(-48), kind: 'date', title: 'Ramen night', place: 'Uncle, Denver', lat: 39.7656, lng: -105.0237, with: both, sticker: 'spicy', photos: ['ramen.jpg'] },
  { date: ymd(-82), end_date: ymd(-79), kind: 'trip', title: 'Weekend in Santa Fe', place: 'Santa Fe, New Mexico', lat: 35.687, lng: -105.9378, with: both, sticker: 'sparkle', favorite: true, note: 'Green chile on everything. Canyon Road at golden hour.', photos: ['desert.jpg'] },
  { date: ymd(-110), kind: 'date', title: 'Hike at Mount Falcon', place: 'Mount Falcon Park, Morrison', lat: 39.6378, lng: -105.2394, with: both, sticker: 'star', photos: ['mountains.jpg'] },
  { date: ymd(-135), kind: 'date', title: 'Botanic Gardens', place: 'Denver Botanic Gardens', lat: 39.7323, lng: -104.9595, with: both, sticker: 'flower', photos: ['flowers.jpg'] },
  { date: ymd(-158), end_date: ymd(-153), kind: 'trip', title: 'San Diego by the sea', place: 'La Jolla Shores, San Diego', lat: 32.8571, lng: -117.2567, with: both, sticker: 'heart', favorite: true, photos: ['beach.jpg'] },
  { date: ymd(-176), kind: 'date', title: 'Picnic in Wash Park', place: 'Washington Park, Denver', lat: 39.7003, lng: -104.9707, with: both, sticker: 'flower', photos: ['picnic.jpg'] },
  { date: ymd(-215), end_date: ymd(-212), kind: 'trip', title: 'Chicago lights', place: 'Chicago, Illinois', lat: 41.8826, lng: -87.6233, with: both, sticker: 'sparkle', photos: ['city-night.jpg'] },
  { date: ymd(-240), kind: 'date', title: 'Bookshop crawl', place: 'Tattered Cover, Denver', lat: 39.7402, lng: -104.9781, with: both, sticker: 'cozy' },
  { date: ymd(3), time: '19:30', kind: 'plan', title: 'Dinner at Sora', place: 'Sora, Denver', lat: 39.7545, lng: -104.9886, with: both, sticker: 'heart' },
  { date: ymd(24), end_date: ymd(26), kind: 'plan', title: 'Cabin weekend', place: 'Estes Park, Colorado', lat: 40.3772, lng: -105.5217, with: both, sticker: 'cozy' },
];
const photoNames = [...new Set(moments.flatMap((m) => m.photos || []))];

const browser = await chromium.launch();
const phone = { ...devices['iPhone 15 Pro Max'], viewport: { width: 402, height: 874 }, deviceScaleFactor: 3 };
const ctxA = await browser.newContext({ ...phone, timezoneId: 'America/Denver' });
const ctxB = await browser.newContext({ ...phone, timezoneId: 'America/Denver' });
let A = await ctxA.newPage();
const B = await ctxB.newPage();
const errors = [];
for (const [n, p] of [['A', A], ['B', B]]) p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));

// Illustrated photos, drawn in the browser and zipped with the import file
const zipDir = join(OUT, 'tmp', 'import');
rmSync(zipDir, { recursive: true, force: true }); mkdirSync(zipDir, { recursive: true });
await A.goto(`${BASE}/app`);
const urls = await A.evaluate(`(() => { ${sceneSrc}; return ${JSON.stringify(photoNames)}.map((f) => scene(f.replace('.jpg', ''), 1600, 1200)); })()`);
photoNames.forEach((f, i) => writeFileSync(join(zipDir, f), Buffer.from(urls[i].split(',')[1], 'base64')));
writeFileSync(join(zipDir, 'heartmap.json'), JSON.stringify({ version: 1, people: both.map((name) => ({ name })), moments }));
const zipPath = join(OUT, 'tmp', 'demo.zip');
execFileSync('python3', ['-c', 'import zipfile,sys,os\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor f in os.listdir(sys.argv[2]): z.write(os.path.join(sys.argv[2],f),f)\nz.close()', zipPath, zipDir]);

// ---- Maya sets up, Jordan joins ----
await A.getByText("Who is this for?").waitFor();
await A.fill('input[name=me]', 'Maya');
await A.fill('input[name=other]', 'Jordan');
await A.check('input[name=of_age]');
await A.click('text=Start our story');
await A.waitForSelector('.code');
const code = (await A.textContent('.code')).replace(/-/g, '');
await B.goto(`${BASE}/app#/join/${code}`);
await B.check('input[name=of_age]');
await B.click('text=Join as Jordan');
// Joining waits until someone in the space lets the device in (matching number)
await B.waitForSelector('text=Almost in');
const check = (await B.locator('.code').textContent()).trim();
await A.goto(`${BASE}/app#/home`);
await A.evaluate(async () => { const S = await import('/js/store.js'); await S.sync(); });
await A.click(`.request:has-text("${check}") [data-act="req-approve"]`);
await B.waitForSelector('#tabs:not([hidden])', { timeout: 15000 });

await A.goto(`${BASE}/app#/us/data`);
await A.setInputFiles('input[data-act="import-file"]', zipPath);
await A.waitForSelector('[data-act="confirm-import"]', { timeout: 20000 });
await A.click('[data-act="confirm-import"]');
await A.waitForSelector('text=Undo this import', { timeout: 30000 });

// A little back and forth on the skating date
await B.goto(`${BASE}/app#/home`);
await B.waitForSelector('a.item:has-text("Ice skating downtown")', { timeout: 15000 });
await B.click('a.item:has-text("Ice skating downtown")');
await B.fill('textarea[name=body]', 'For the record, the left skate was definitely broken');
await B.click('button:has-text("Comment")');
await B.waitForSelector('.comment');
await A.goto(`${BASE}/app#/home`);
await A.click('a.item:has-text("Ice skating downtown")');
await A.waitForSelector('.comment', { timeout: 10000 });
await A.fill('textarea[name=body]', 'Same time next week? I\'ll hold your hand this time');
await A.click('button:has-text("Comment")');
await A.waitForSelector('.comment >> nth=1');

// A few posts on the wall: Jordan's is new to Maya, Maya's own is not
const write = async (p) => { await p.goto(`${BASE}/app#/wall`); await p.waitForSelector('#sheet', { state: 'hidden' }); await p.locator('a[href="#/write"]').filter({ visible: true }).first().click({ force: true }); await p.waitForSelector('#sheet .composer'); };
for (const [p, words, pics] of [
  [A, 'Found the good blanket in the closet. Picnic season can’t come soon enough.', ['picnic.jpg']],
  [B, 'Snow on the mountains this morning. Cabin weekend is going to be so cozy.', ['mountains.jpg', 'coffee.jpg']],
]) {
  await write(p);
  await p.fill('[data-form="post"] textarea', words);
  await p.setInputFiles('[data-act="wall-files"]', pics.map((f) => join(zipDir, f)));
  await p.waitForSelector(`.composer .ph >> nth=${pics.length - 1}`);
  await p.locator('[data-form="post"] button.primary').click({ force: true });
  await p.waitForSelector(`.wrow:has-text("${words.slice(0, 12)}")`, { timeout: 20000 });
  await p.waitForTimeout(1500);
}

// ---- Capture ----
const settle = (p, ms = 900) => p.waitForTimeout(ms);
const raw = async (p, name, size) => { await p.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); scrollTo(0, 0); document.querySelectorAll('.sheet').forEach((el) => { el.scrollTop = 0; }); }); await settle(p, 300); const f = join(OUT, 'raw', `${size}-${name}.png`); await p.screenshot({ path: f }); return f; };
const SIZES = { iphone: { width: 402, height: 874 }, ipad: { width: 1032, height: 1376 } };
const shots = { iphone: {}, ipad: {} };

async function captureCouple(size) {
  for (const p of [A, B]) await p.setViewportSize(SIZES[size]);
  await A.goto(`${BASE}/app#/home`); await A.waitForSelector('text=Next together');
  await A.waitForFunction(() => !/Saving/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {}); await settle(A);
  shots[size].home = await raw(A, 'home', size);
  await A.click('a.item:has-text("Ice skating downtown")'); await A.waitForSelector('.hero img'); await settle(A, 1200);
  shots[size].moment = await raw(A, 'moment', size);
  await A.goto(`${BASE}/app#/wall`); await A.waitForSelector('.wrow:has-text("Snow on the mountains")', { timeout: 20000 });
  await A.waitForFunction(() => [...document.querySelectorAll('.wrow img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 20000 }).catch(() => {}); await settle(A);
  shots[size].wall = await raw(A, 'wall', size);
  await A.goto(`${BASE}/app#/map`); await settle(A, 5000);
  shots[size].map = await raw(A, 'map', size);
  await A.goto(`${BASE}/app#/gallery`); await A.waitForSelector('.grid img'); await settle(A, 1500);
  shots[size].gallery = await raw(A, 'gallery', size);
  await A.goto(`${BASE}/app#/calendar`); await settle(A);
  await A.click(`[data-act="day"][data-day="${moments.find((m) => m.title === 'Dinner at Sora').date}"]`); await settle(A, 400);
  shots[size].calendar = await raw(A, 'calendar', size);
  // Three of the themes, for the "make it yours" frame
  shots[size].themes = [];
  for (const t of ['neon', 'apothecary', 'lavender']) {
    await A.evaluate((t) => localStorage.setItem('heartmap-theme', t), t);
    await A.goto(`${BASE}/app#/home`); await A.reload(); await A.waitForSelector('text=Next together'); await A.evaluate(() => document.fonts.ready); await settle(A);
    shots[size].themes.push(await raw(A, `theme-${t}`, size));
  }
  await A.evaluate(() => localStorage.setItem('heartmap-theme', 'blush')); await A.reload(); await settle(A);
}
await captureCouple('iphone');

// Little things and gift ideas about Jordan, on Maya's phone (gift ideas are only ever seen by who wrote them)
await A.setViewportSize(SIZES.iphone);
await A.goto(`${BASE}/app#/us`);
await A.locator('a.item:has-text("Jordan")').filter({ visible: true }).first().click({ force: true });
await A.waitForSelector('form[data-form="note"][data-kind="thing"]');
for (const [label, body] of [['Coffee order', 'Oat flat white, extra hot'], ['Favorite flowers', 'Ranunculus, the peach ones'], ['Comfort food', 'Green chile stew when it snows']]) {
  const f = A.locator('form[data-form="note"][data-kind="thing"]:not([data-id])');
  await f.locator('input[name=label]').fill(label);
  await f.locator('textarea').fill(body);
  await f.locator('button:has-text("Add")').click({ force: true });
  await A.waitForSelector(`.note:has-text("${body}")`);
}
for (const body of ['The cast iron pan from the Santa Fe market', 'Tickets to the planetarium night']) {
  const f = A.locator('form[data-form="note"][data-kind="gift"]:not([data-id])');
  await f.locator('textarea').fill(body);
  await f.locator('button:has-text("Tuck it away")').click({ force: true });
  await A.waitForSelector(`.note:has-text("${body}")`);
}
await A.waitForFunction(() => !/saving/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
// Tuck the empty "add" forms away so both cards fit on one screen
await A.addStyleTag({ content: 'form[data-form="note"]:not([data-id]){display:none!important}' });
shots.iphone.person = await raw(A, 'person', 'iphone');
await A.reload();

// A journal entry, mid-writing (only Maya sees it until she shares it)
await A.goto(`${BASE}/app#/home`); await A.waitForSelector('text=Next together');
await A.locator('.fab').filter({ visible: true }).first().click({ force: true });
await A.click('[data-k="journal"]');
await A.fill('.jtitle', 'The quiet part of the lake');
await A.click('.jnote');
const line = async (text, key = 'Enter') => { await A.keyboard.type(text); if (key) await A.keyboard.press(key); };
await A.click('.jbar .aa');
await line('We drove out just before five and the whole lake turned ', null);
await A.click('[data-f="b"]'); await line('orange', null); await A.click('[data-f="b"]'); await line('. I keep thinking about how ', null);
await A.click('[data-f="i"]'); await line('still', null); await A.click('[data-f="i"]'); await line(' it got.');
await line('');
await A.click('[data-f="h"]'); await line('Things I want to remember');
await A.click('[data-f="ul"]'); await line('Jordan humming the whole drive'); await line('Two herons, one very brave duck'); await line('Hot cider from the thermos'); await line('');
await A.click('[data-f="q"]'); await line('“Five more minutes.” Said four times.', null);
await A.evaluate(() => document.activeElement.blur());
await A.waitForSelector('.jbar .st:has-text("Draft saved")', { timeout: 10000 }).catch(() => {});
await settle(A, 600);
await A.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); });
shots.iphone.journal = join(OUT, 'raw', 'iphone-journal.png');
await A.screenshot({ path: shots.iphone.journal });
await A.click('.journal [data-act="back"]').catch(() => {});

// Long distance: Maya in Denver, Jordan in Lisbon (shown on Jordan's phone). Clicks are forced: on CI's slow
// software rendering the Us list never counts as "stable".
await A.setViewportSize(SIZES.iphone);
await A.goto(`${BASE}/app#/us`);
await A.waitForSelector('input[data-act="long-distance"]');
await A.check('input[data-act="long-distance"]', { force: true });
await A.waitForSelector('text=Long distance is on');
// Each person's details are edited on their own page (tap them on Us, then Edit details).
await A.locator('a.item:has-text("Maya")').filter({ visible: true }).first().click({ force: true });
await A.locator('[data-act="person"]:has-text("Edit details")').filter({ visible: true }).first().click({ force: true });
await A.fill('#person-edit input[name=home]', 'Denver');
await A.selectOption('#person-edit select[name=timezone]', 'America/Denver');
await A.click('#person-edit button:has-text("Save")', { force: true });
await A.waitForSelector('.item:has-text("Denver")', { timeout: 10000 });
await B.goto(`${BASE}/app#/us`);
await B.locator('a.item:has-text("Jordan")').filter({ visible: true }).first().click({ force: true });
await B.locator('[data-act="person"]:has-text("Edit details")').filter({ visible: true }).first().click({ force: true });
await B.fill('#person-edit input[name=home]', 'Lisbon');
await B.selectOption('#person-edit select[name=timezone]', 'Europe/Lisbon');
await B.click('#person-edit button:has-text("Save")', { force: true });
await B.waitForSelector('.item:has-text("Lisbon")', { timeout: 10000 });
for (const size of ['iphone']) {
  await B.setViewportSize(SIZES[size]);
  await B.goto(`${BASE}/app#/home`); await B.waitForSelector('.card.apart .clock >> nth=1'); await settle(B);
  shots[size].apart = await raw(B, 'apart', size);
}

// A family (only Rosa has Heartmap so far: everyone else gets their own invite)
const ctxC = await browser.newContext({ ...phone, timezoneId: 'America/Denver' });
const C = await ctxC.newPage();
C.on('pageerror', (e) => errors.push(`C: ${e.message}`));
await C.goto(`${BASE}/app`);
await C.getByText("Who is this for?").waitFor();
await C.click('[data-act="shape"][data-shape="family"]');
const family = [['Mum', 'Mom'], ['Dad', 'Dad'], ['Leo', 'Brother'], ['Abuela Rosa', 'Grandma'], ['Tía Inés', 'Aunt']];
while (await C.locator('input[name=other]').count() < family.length) await C.click('[data-act="circle-more"]');
await C.fill('input[name=title]', 'The Ortiz family');
await C.fill('input[name=me]', 'Camila');
for (let i = 0; i < family.length; i++) {
  await C.locator('input[name=other]').nth(i).fill(family[i][0]);
  await C.locator('select[name=rel]').nth(i).selectOption(family[i][1]);
}
await C.check('input[name=of_age]');
await C.click('text=Start our story');
await C.waitForSelector('#tabs:not([hidden])');
for (const size of ['iphone']) {
  await C.setViewportSize(SIZES[size]);
  await C.goto(`${BASE}/app#/us`); await settle(C);
  shots[size].family = await raw(C, 'family', size);
}
C.on('dialog', (d) => d.accept());
await C.goto(`${BASE}/app#/us/private`);
await C.locator('[data-act="privacy-ask"][data-want="on"]').click({ force: true });
await C.goto(`${BASE}/app#/home`);
await C.locator('[data-act="privacy-start"]').click({ force: true, timeout: 15000 });
await C.waitForSelector('text=Private space 🔒', { timeout: 20000 });
await C.locator('[data-act="recovery-hide"]').click({ force: true, timeout: 5000 }).catch(() => {});
await settle(C);
await C.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); });
const card = C.locator('.card:has(h3:has-text("Private space"))').first();
await card.evaluate((el) => { el.scrollIntoView({ block: 'start' }); scrollBy(0, -90); });
await settle(C, 400);
shots.iphone.private = join(OUT, 'raw', 'iphone-private.png');
await C.screenshot({ path: shots.iphone.private });

await browser.close();

// ---- Frame each capture with a caption ----
const fontCss = ['fredoka-latin-600-normal', 'nunito-latin-700-normal'].map((f) => `data:font/woff2;base64,${readFileSync(join(HERE, '..', 'public', 'fonts', `${f}.woff2`)).toString('base64')}`);
const FRAMES = [
  ['home', 'Your story, together', 'Dates, trips and milestones, shared'],
  ['wall', 'A wall for your people', 'Posts, photos and videos, new ones in bold'],
  ['moment', 'Photos, notes and little replies', 'Comment, reply and react to each other'],
  ['map', 'Every place you’ve been', 'A map of all your moments, pin by pin'],
  ['calendar', 'Count down to the next date', 'Plans, anniversaries and your photos by day'],
  ['journal', 'Write it down', 'Journal entries, just for you or to share'],
  ['person', 'Remember the little things', 'Coffee orders, favorite flowers, secret gift ideas'],
  ['family', 'For relationships of any shape', 'Couples, families, friends, or just you'],
  ['private', 'Private, if you want it', 'End-to-end encrypted: not even Heartmap can see it'],
  ['themes', 'Make it yours', '13 themes, from cozy to neon'],
];
const OUTPUT = { iphone: { dir: 'iphone-63', w: 402, h: 874, scale: 3 }, ipad: { dir: 'ipad-13', w: 1032, h: 1376, scale: 2 } };
const browser2 = await chromium.launch();
const framer = await browser2.newContext({ deviceScaleFactor: 1 });
const F = await framer.newPage();
for (const size of ['iphone']) {
  const o = OUTPUT[size];
  await F.setViewportSize({ width: o.w * o.scale, height: o.h * o.scale });
  let n = 0;
  for (const [key, title, sub] of FRAMES) {
    if (!shots[size][key]) continue;
    const src = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
    const img = key === 'themes' ? null : src(shots[size][key]);
    const s = o.scale, phoneW = size === 'iphone' ? 0.8 : 0.78;
    await F.setContent(`<!doctype html><style>
      @font-face{font-family:F;src:url(${fontCss[0]})} @font-face{font-family:N;src:url(${fontCss[1]})}
      html,body{margin:0;width:${o.w * s}px;height:${o.h * s}px;overflow:hidden}
      body{background:linear-gradient(170deg,#FFF7F4 0%,#FCE3E8 55%,#F6C7D2 100%);display:flex;flex-direction:column;align-items:center;font-family:N}
      h1{font-family:F;color:#3A2E39;font-size:${(size === 'iphone' ? 31 : 52) * s}px;line-height:1.08;margin:${(size === 'iphone' ? 64 : 70) * s}px ${28 * s}px 0;text-align:center;letter-spacing:-.01em}
      p{color:#E0607E;font-size:${(size === 'iphone' ? 17 : 24) * s}px;margin:${12 * s}px ${30 * s}px 0;text-align:center;font-weight:700}
      .shot{margin-top:${(size === 'iphone' ? 34 : 40) * s}px;width:${phoneW * 100}%;border-radius:${(size === 'iphone' ? 42 : 30) * s}px;overflow:hidden;
        box-shadow:0 ${18 * s}px ${50 * s}px rgba(58,46,57,.22),0 0 0 ${7 * s}px #3A2E39;flex:none}
      .shot img{display:block;width:100%}
      .fan{position:relative;width:100%;flex:1}
      .fan .shot{position:absolute;left:50%;top:0;width:${size === 'iphone' ? 58 : 46}%;
        transform:translateX(calc(-50% + var(--i) * ${size === 'iphone' ? 31 : 27}%)) rotate(calc(var(--i) * 5deg)) translateY(calc(var(--i) * var(--i) * ${30 * s}px));z-index:calc(2 - var(--i) * var(--i))}
      .heart{position:absolute;color:#E0607E;opacity:.25;font-size:${40 * s}px}
    </style><span class="heart" style="left:5%;top:1%">♥</span><span class="heart" style="right:6%;top:2.5%;font-size:${26 * s}px">♥</span>
    <h1>${title}</h1><p>${sub}</p>${img ? `<div class="shot"><img src="${img}"></div>`
      : `<div class="fan">${shots[size].themes.map((f, i) => `<div class="shot" style="--i:${i - 1}"><img src="${src(f)}"></div>`).join('')}</div>`}`);
    await F.evaluate(() => document.fonts.ready);
    n += 1;
    await F.screenshot({ path: join(OUT, o.dir, `${String(n).padStart(2, '0')}-${key}.png`) });
  }
}

await browser2.close();
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
console.log(`Screenshots in ${OUT}/iphone-63`);
