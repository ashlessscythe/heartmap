// Short videos playtest, against `npx wrangler dev` (default http://127.0.0.1:8787): Yael logs a moment with a tall
// video and one over a minute (picks which minute), posts one on the wall, Riley watches them, they turn the space
// private and the videos change over and still play. It makes its own videos with ffmpeg (H.264 and AAC, with a place
// written into one, which must not survive). Run: node test/video-playtest.mjs [base-url] [screenshot-dir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp';
const ok = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const dir = mkdtempSync(path.join(tmpdir(), 'heartmap-video-'));
const make = (name, size, secs, ...extra) => {
  const out = path.join(dir, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${secs}`, '-f', 'lavfi', '-i', `sine=440:duration=${secs}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', ...extra, out]);
  return out;
};
const PLACE = '+40.0000-111.0000/';
const tall = make('tall.mov', '1080x1920', 4, '-b:v', '12M', '-movflags', 'use_metadata_tags', '-metadata', `com.apple.quicktime.location.ISO6709=${PLACE}`);
const long = make('long.mp4', '360x640', 75, '-b:v', '400k');
const wide = make('wide.mp4', '640x360', 3, '-b:v', '400k');

const browser = await chromium.launch();
const errors = [];
const page = async (name) => {
  const p = await (await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, bypassCSP: true })).newPage();
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  p.on('console', (m) => { if (m.type() === 'warning') console.log(name, m.text()); });
  return p;
};
const shot = (p, name) => p.screenshot({ path: `${OUT}/video-${name}.png` });
const store = (p, fn, arg) => p.evaluate(async ([src, a]) => { const S = await import('/js/store.js'); return (0, eval)(src)(S, a); }, [fn.toString(), arg]);
const until = async (p, fn, arg, timeout = 60000) => {
  for (const end = Date.now() + timeout; ;) {
    const got = await store(p, fn, arg);
    if (got) return got;
    if (Date.now() > end) throw new Error(`Timed out: ${fn}; videos: ${JSON.stringify(await store(p, (S) => [S.state.pending, ...Object.values(S.state.photos).filter((x) => x.video)]))}; toasts: ${(await p.locator('.toast').allTextContents()).join(' | ')}`);
    await p.waitForTimeout(150);
  }
};
const playing = (p) => p.waitForFunction(() => { const v = document.querySelector('.viewer video'); return v && v.readyState >= 2 && v.currentTime > 0.2 && !v.paused; });
const [Y, R] = [await page('Yael'), await page('Riley')];

await Y.goto(`${BASE}/app`);
await Y.fill('input[name=me]', 'Yael');
await Y.fill('input[name=other]', 'Riley');
await Y.check('input[name=of_age]');
await Y.click('text=Start our story');
const code = (await Y.locator('.code').first().textContent()).replace(/-/g, '');
await R.goto(`${BASE}/app#/join/${code}`);
await R.locator('input[name=of_age]').check();
await R.click('text=Join as Riley');
await R.waitForSelector('text=Almost in');
await store(Y, (S) => S.sync());
await Y.goto(`${BASE}/app#/home`);
await Y.click('.request [data-act="req-approve"]');
await R.waitForSelector('#tabs:not([hidden])');

// A moment with a tall video and a long one.
await Y.goto(`${BASE}/app#/log`);
await Y.fill('#f-title', 'Day at the lake');
await Y.setInputFiles('#sheet [data-act="pick-photos"]', [tall, long]);
await Y.waitForSelector('.trim video');
await Y.locator('.trim input').fill('12');
ok((await Y.locator('.trim [role=status]').textContent()) === '0:12 to 1:12', 'a video over a minute asks which minute to keep');
await shot(Y, 'trim');
await Y.click('.trim .btn');
await Y.waitForFunction(() => [...document.querySelectorAll('#f-photos .vid')].map((x) => x.textContent).join() === '0:04,1:00');
await shot(Y, 'form');
await Y.click('#sheet form button.primary');
await Y.waitForSelector('.toast.working');
await shot(Y, 'working');
const rows = await until(Y, (S) => { const l = Object.values(S.state.photos).filter((p) => p.video); return l.length === 2 && l.every((p) => !p.pending) && !S.state.pending && l.map((p) => ({ ...p })); });
const [t, l] = [rows.find((p) => p.duration < 10000), rows.find((p) => p.duration > 10000)];
ok(t.width === 720 && t.height === 1280 && Math.abs(t.duration - 4000) < 150, `the tall one is 720 by 1280 (${t.duration} ms)`);
ok(l.duration <= 60000 && l.duration > 58000, `the long one is a minute (${l.duration} ms)`);
await store(R, (S) => S.sync());
const bytes = Buffer.from(await store(R, async (S, id) => {
  const buf = await (await fetch(await S.videoUrl(S.state.photos[id]))).arrayBuffer();
  let s = ''; const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return btoa(s);
}, t.id), 'base64');
const file = path.join(dir, 'out.mp4');
writeFileSync(file, bytes);
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
ok(probe.streams.some((s) => s.codec_type === 'audio'), `it has its sound (${probe.streams.map((s) => s.codec_name).join(', ')}, ${Math.round(bytes.length / 1000)} kB)`);
ok(!bytes.includes(PLACE) && !JSON.stringify(probe.format).includes('location'), 'where it was taken is gone from the file');

// Riley watches.
const mid = t.moment_id;
await R.goto(`${BASE}/app#/moment/${mid}`);
await R.waitForSelector('.hero .tall img[src^="blob:"]');
await R.waitForTimeout(400);
await shot(R, 'moment');
await R.locator('.hero button').first().click();
await playing(R);
await shot(R, 'playing');
await R.mouse.click(195, 300);
await R.waitForSelector('.viewer.paused');
await shot(R, 'paused');
await R.mouse.click(195, 420);
await playing(R);
await R.mouse.move(195, 420); await R.mouse.down(); await R.mouse.move(195, 200, { steps: 5 }); await R.mouse.up();
await R.waitForFunction(() => { const v = document.querySelector('.viewer video'); return v?.duration > 50 && v.currentTime > 0.1; });
ok(true, 'swiping up plays the next one');
await R.click('.viewer [data-close]');
ok(!(await R.locator('.viewer').count()), 'and it closes');
await R.goto(`${BASE}/app#/gallery`);
await R.click('[data-g="videos"]');
await R.waitForSelector('.grid.upright img[src^="blob:"]');
await R.waitForTimeout(400);
await shot(R, 'gallery');

// On the wall.
await Y.goto(`${BASE}/app#/write`);
await Y.setInputFiles('[data-act="wall-files"]', wide);
await Y.waitForSelector('.composer .vid');
await shot(Y, 'composer');
await Y.locator('[data-form="post"] button.primary').click();
const post = await until(Y, (S) => { const p = Object.values(S.state.photos).find((x) => x.post_id && x.video); return p && !p.pending && !S.state.pending && { ...p }; });
await store(R, (S) => S.sync());
await R.goto(`${BASE}/app#/wall`);
await R.waitForSelector('.wrow .im img[src^="blob:"]');
await R.waitForTimeout(300);
await shot(R, 'wall');
await R.locator('.wrow').first().click();
await R.click('[data-act="wall-photo"]');
await playing(R);
ok(true, 'a video on the wall plays');
await R.click('.viewer [data-close]');

// Private: the videos change over, and play from the server's copy.
await store(Y, (S) => S.votePrivacy('on'));
await store(R, (S) => S.votePrivacy('on'));
await store(Y, async (S) => { await S.sync(); await S.startPrivate(); });
await until(Y, (S) => S.state.space.e2e && Object.values(S.state.photos).filter((p) => p.video).every((p) => p.e2e));
ok(true, 'the videos changed over when the space turned private');
const magic = (id) => store(Y, async (S, id) => { const r = await S.api('GET', `/api/spaces/${S.state.spaceId}/photos/${id}/video/0`, undefined, { raw: true }); return String.fromCharCode(...new Uint8Array(await r.arrayBuffer()).subarray(0, 4)); }, id);
ok((await magic(t.id)) === 'HME2', 'the server only has them encrypted');
await Y.evaluate(() => caches.delete('heartmap-videos'));
await Y.goto('about:blank');
await Y.goto(`${BASE}/app#/moment/${mid}`);
await Y.locator('.hero button').first().click();
await playing(Y);
ok(true, 'and they play from there');
await Y.click('.viewer [data-close]');
// A new one in a private space.
await Y.setInputFiles('#sheet [data-act="add-photos"]', wide);
const added = await until(Y, (S) => { const p = Object.values(S.state.photos).filter((x) => x.video && x.moment_id); return p.length === 3 && p.every((x) => !x.pending) && !S.state.pending && p.at(-1).id; });
ok((await magic(added)) === 'HME2', 'a new video goes in encrypted');
// The page's own rules allow playing them (the pages above skip those rules so the test can look inside).
const csp = (await (await fetch(`${BASE}/app`)).headers.get('content-security-policy')) || '';
ok(/media-src 'self' blob:/.test(csp), 'the page may play them');
ok(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close();
