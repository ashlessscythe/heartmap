// Heartmap: a shared log of time together, as a calendar, a gallery and a map of every place you've been.
// This worker is the only API: device accounts, spaces and people, moments, photos (R2), sync, taps and reminders
// (Web Push, and Apple's for the iPhone app), import and export. Everything else is the PWA in public/, served as static assets.

import { SCHEMA, MIGRATIONS } from './schema.js';
import { SpaceHub } from './hub.js';
import { generateVapid, sendPush, validEndpoint } from './push.js';
import { apnsReady, apnsJwt, sendApns, validApns, validPushKey, APNS_PREFIX, JWT_FRESH } from './apns.js';
import { APPLE_CLIENTS, appleConfigured, appleReady, tradeCode, revoke, openToken } from './apple.js';
import { seal, open, openAll, sealBytes, openBytes, convertSome, dataKey, sealText, openText, isSealed } from './seal.js';
import { checkFile, planImport, toExport, dedupeKey, noteKey, KINDS, STICKERS, LIMITS, validDate } from './importer.js';
import { MIN_AGE, NOT_FOR_KIDS, ageOf } from './kids.js';

export { SpaceHub };

const MAX_PEOPLE = 25;
const LINK_TTL = 10 * 60e3;
// Invites and sign-in links only ask to get in: someone already in the space approves the device (REQUEST_TTL to do it).
const INVITE_TTL = 2 * 86400e3;
const REJOIN_TTL = 15 * 60e3;
const REQUEST_TTL = 60 * 60e3;
const COLORS = ['#F29A5B', '#F2A3B5', '#8E7CE0', '#3FA39A', '#E9A23B', '#5B8DEF', '#C76BB8', '#6FAF5B', '#E58B7B', '#5BB8D4', '#B39A5E', '#A9A3F0'];
const ID = /^[A-Za-z0-9_-]{8,40}$/;
const NOTE_KINDS = ['thing', 'gift'];
const REACTIONS = ['❤️', '😂', '🥹', '😮', '👏', '🎉'];
// Private spaces: text a phone encrypted ('e2e1:' + base64) is stored and passed on, never read. Photos arrive as
// encrypted bytes (application/octet-stream). See public/js/e2e.js for the phone's side.
const E2E_RE = /^e2e1:[A-Za-z0-9+/]+=*$/;
const E2E_MAX = 16000;
const E2E_MOMENT_MAX = 120e3; // a journal entry's words, encrypted
const MOMENT_BODY = 256e3;
export const isE2E = (v) => typeof v === 'string' && v.startsWith('e2e1:');
const PRIVATE_NOW = 'This space is private now. Update Heartmap to keep writing here.';
const NOT_PRIVATE = 'This space is not private any more. Refresh and try again.';
/** Encrypted text when the space is private, plain text when it isn't; the wrong one is refused. */
function cleanOr(v, e2e, max, e2eMax = E2E_MAX) {
  if (e2e) {
    if (!isE2E(v)) fail(409, PRIVATE_NOW);
    if (v.length > e2eMax || !E2E_RE.test(v)) fail(400, 'That encrypted text is malformed.');
    return v;
  }
  if (isE2E(v)) fail(409, NOT_PRIVATE);
  return cleanText(v, max);
}
/** What an older app (that can't decrypt) shows in place of encrypted text. */
const LOCKED = '🔒 Update Heartmap to see this';
const PUB_RE = /^[A-Za-z0-9+/]{80,100}=*$/; // a raw P-256 public key (65 bytes), base64
const VOTE_TTL_PRIVACY = 7 * 86400e3;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
/** Quick sends beside "Send a tap": what the other phone shows. */
export const SAYS = {
  tap: ['is thinking of you', 'Tap to send one back.'],
  miss: ['misses you', 'Send one back?'],
  hug: ['sends a big hug', 'Squeeze ♥'],
  morning: ['says good morning', 'Have a lovely day.'],
  night: ['says goodnight', 'Sleep well ♥'],
};
/** What the server says for a tap whose words it can't read. The app puts the words in its place (store.js). */
const SENT_TAP = 'sent you a tap';

export class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const fail = (status, msg) => { throw new HttpError(status, msg); };
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

const te = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomToken = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));
export async function sha256(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** The check number both screens show for a device's public key: 4 digits for joining, 6 for handing over a key. */
export async function pubCheck(pub, digits = 4) {
  const n = new DataView((await crypto.subtle.digest('SHA-256', te.encode(pub))).slice(0, 4)).getUint32(0);
  return String(digits === 4 ? 1000 + (n % 9000) : 100000 + (n % 900000));
}
/** Random code from CODE_ALPHABET, every letter equally likely (bytes past the last whole multiple are redrawn). */
export function makeCode(len = 8) {
  const n = CODE_ALPHABET.length, top = 256 - (256 % n);
  let out = '';
  while (out.length < len) {
    for (const b of crypto.getRandomValues(new Uint8Array(len * 2))) if (b < top && out.length < len) out += CODE_ALPHABET[b % n];
  }
  return out;
}
export const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').slice(0, 16);
const uid = () => crypto.randomUUID();

export function validTimezone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}
/** { date: 'YYYY-MM-DD', hour: 0-23 } in a time zone. */
export function localNow(tz, now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

// ---------- database ----------

// Bump when SCHEMA or MIGRATIONS change. A database already at this version skips the DDL: one read per isolate.
const SCHEMA_VERSION = '32';
let schemaReady = null;
function ensureSchema(env) {
  schemaReady ??= (async () => {
    const v = await env.DB.prepare("SELECT v FROM config WHERE k = 'schema_version'").first().catch(() => null);
    if (v?.v === SCHEMA_VERSION) return;
    const stmts = SCHEMA.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await env.DB.prepare(s).run();
    for (const s of MIGRATIONS) {
      try { await env.DB.prepare(s).run(); } catch (e) { if (!/duplicate column/i.test(String(e?.message || e) + String(e?.cause?.message || ''))) throw e; }
    }
    await env.DB.prepare("INSERT OR REPLACE INTO config (k, v) VALUES ('schema_version', ?)").bind(SCHEMA_VERSION).run();
  })().catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}
export const resetSchemaCache = () => { schemaReady = null; keyChecked = null; };

const q = (env, sql, ...args) => env.DB.prepare(sql).bind(...args);
const first = (env, sql, ...args) => q(env, sql, ...args).first();
const all = async (env, sql, ...args) => (await q(env, sql, ...args).all()).results;
const run = (env, sql, ...args) => q(env, sql, ...args).run();

async function bump(env, spaceId) {
  const r = await first(env, 'UPDATE spaces SET rev = rev + 1 WHERE id = ? RETURNING rev', spaceId);
  if (!r) fail(404, 'No such space.');
  return r.rev;
}

async function auth(request, env, token) {
  token ??= (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token.length > 100) fail(401, 'Sign in first.');
  const d = await first(env, 'SELECT id, account_id, last_used, scope, apple FROM devices WHERE token_hash = ?', await sha256(token));
  if (!d) fail(401, 'This device is signed out.');
  const now = Date.now();
  if (now - d.last_used > 3600e3) await run(env, 'UPDATE devices SET last_used = ? WHERE id = ?', now, d.id);
  return { deviceId: d.id, accountId: d.account_id, scope: readScope(d.scope), apple: !!d.apple };
}

// Which of the account's spaces a device may open: null is all of them, else a list. Someone in one space can let a
// device sign in as you there (a sign-in link), and that must not open your other spaces to them, or name them.
// A device gets a list when a sign-in link let it in, and it grows with each space it is let into,
// starts or joins. A device code passes on what the device that made it can open.
const readScope = (v) => { if (v == null) return null; try { const l = JSON.parse(v); return Array.isArray(l) ? l : []; } catch { return []; } };
const inScope = (scope, space) => !scope || scope.includes(space);
const scopeText = (scope) => (scope ? JSON.stringify(scope) : null);
const joinScopes = (a, b) => (a && b ? [...new Set([...a, ...b])] : null);
/** Lets this device open more of its account's spaces. */
async function widen(env, me, scope) {
  if (!me.scope) return;
  me.scope = joinScopes(me.scope, scope);
  await run(env, 'UPDATE devices SET scope = ? WHERE id = ?', me.scope && JSON.stringify(me.scope), me.deviceId);
  if (!me.apple) return;
  const link = await first(env, 'SELECT scope FROM apple_links WHERE account_id = ?', me.accountId);
  if (link?.scope) await run(env, 'UPDATE apple_links SET scope = ? WHERE account_id = ?', scopeText(joinScopes(readScope(link.scope), scope)), me.accountId);
}
/** Who is asking, on routes that also work signed out; null when nobody (or a stale sign-in) is. */
const maybeAuth = (request, env) => (request.headers.get('authorization') ? auth(request, env).catch((e) => { if (e instanceof HttpError) return null; throw e; }) : null);

/** The caller's person in a space, or 403. */
async function member(env, { accountId, scope }, spaceId) {
  if (!ID.test(spaceId || '')) fail(404, 'No such space.');
  const p = inScope(scope, spaceId) && await first(env, 'SELECT * FROM people WHERE space_id = ? AND account_id = ? AND deleted = 0', spaceId, accountId);
  if (!p) fail(403, 'You are not in this space.');
  return p;
}

async function newDevice(env, accountId, label, scope = null, apple = false) {
  const token = randomToken();
  const now = Date.now();
  await run(env, 'INSERT INTO devices (id, account_id, token_hash, label, created_at, last_used, scope, apple) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    uid(), accountId, await sha256(token), cleanText(label, 60) || 'A device', now, now, scope && JSON.stringify(scope), apple ? 1 : 0);
  return token;
}

function cleanText(v, max) {
  if (v == null) return null;
  if (typeof v !== 'string') fail(400, 'Expected text.');
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  return s ? s.slice(0, max) : null;
}
/** A home city: { name, lat, lng } with an optional position, or null to clear it. */
function cleanHome(h) {
  if (h == null) return { name: null, lat: null, lng: null };
  const name = cleanText(h.name, LIMITS.place);
  if (!name) return { name: null, lat: null, lng: null };
  const ok = typeof h.lat === 'number' && typeof h.lng === 'number' && Math.abs(h.lat) <= 90 && Math.abs(h.lng) <= 180;
  return { name, lat: ok ? h.lat : null, lng: ok ? h.lng : null };
}
/** A birthday: 'YYYY-MM-DD', or 'MM-DD' when the year isn't said. { md, year }, both null to clear it. */
export function cleanBirthday(v, now = Date.now()) {
  if (v == null || v === '') return { md: null, year: null };
  const m = /^(?:(\d{4})-)?(\d{2}-\d{2})$/.exec(String(v));
  if (!m || !validDate(`${m[1] || '2000'}-${m[2]}`)) fail(400, 'Pick a real day for the birthday.');
  const year = m[1] ? Number(m[1]) : null;
  if (year && (year < 1900 || `${year}-${m[2]}` > new Date(now + 86400e3).toISOString().slice(0, 10))) fail(400, 'Check the year of the birthday.');
  return { md: m[2], year };
}
const cleanColor = (c, fallback) => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c.toUpperCase() : fallback);

async function body(request, max = 64e3) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > max) fail(413, 'Too big.');
  const text = await request.text();
  if (text.length > max) fail(413, 'Too big.');
  if (!text) return {};
  try { return JSON.parse(text); } catch { fail(400, 'Expected JSON.'); }
}

// Device codes are typed, so they stay at 8 letters (30^8, about 6.6e11) and live 10 minutes. Invites and sign-in
// links are shared as links and live longer, so they get 12 (about 5e17). Wrong tries are limited per network.
const CODE_LEN = { link: 8, invite: 12, rejoin: 12 };
const MISS_LIMIT = 20, MISS_WINDOW = 15 * 60e3;
async function newCode(env, kind, fields, ttl) {
  for (let i = 0; i < 5; i++) {
    const code = makeCode(CODE_LEN[kind] || 12);
    const r = await run(env, 'INSERT OR IGNORE INTO codes (code, kind, account_id, space_id, person_id, expires_at, scope) VALUES (?, ?, ?, ?, ?, ?, ?)',
      code, kind, fields.account_id ?? null, fields.space_id ?? null, fields.person_id ?? null, Date.now() + ttl, fields.scope ? JSON.stringify(fields.scope) : null);
    if (r.meta.changes) return code;
  }
  fail(500, 'Could not make a code, try again.');
}
const clientIp = (request) => request.headers.get('cf-connecting-ip') || 'local';
/** Looks a code up. With `ip`, too many wrong codes from one network in 15 minutes are refused, and a miss counts. */
async function takeCode(env, kind, raw, { consume = true, ip = null } = {}) {
  const now = Date.now();
  if (ip) {
    const m = await first(env, 'SELECT COUNT(*) AS n FROM code_misses WHERE ip = ? AND at > ?', ip, now - MISS_WINDOW);
    if (m.n >= MISS_LIMIT) fail(429, 'Too many wrong codes. Try again in a few minutes.');
  }
  const code = normCode(raw);
  const c = code && await first(env, 'SELECT * FROM codes WHERE code = ? AND kind = ?', code, kind);
  if (!c || c.expires_at < now) {
    if (ip) await env.DB.batch([q(env, 'INSERT INTO code_misses (ip, at) VALUES (?, ?)', ip, now), q(env, 'DELETE FROM code_misses WHERE at < ?', now - 86400e3)]);
    fail(404, 'That code is wrong or has expired.');
  }
  if (consume) await run(env, 'DELETE FROM codes WHERE code = ?', code);
  return c;
}

// ---------- abuse limits ----------

// Generous for real people, finite for scripts: creating accounts and uploading photos cost storage, and place search
// leans on a free service. The app shows these messages as they are. Exported so tests can lower them.
export const QUOTA = {
  accountsPerHour: 20,     // new accounts from one network (hashed, kept an hour)
  spacesPerAccount: 10,    // spaces one account is in
  momentsPerSpace: 20000,
  photosPerSpace: 5000,
  bytesPerSpace: 2e9,      // full + thumbnail, as uploaded
  postsPerSpace: 20000,
  seenPerPerson: 50000,    // posts and moments someone has looked at, per space
  postsPerHour: 120,       // new posts and wall comments from one account
  photosPerHour: 1000,     // new photos from one account (high enough to restore a backup)
  videoPartsPerHour: 1000, // pieces of videos (up to 4 MB each) from one account
  geoPerHour: 500,         // place searches that miss the cache, per account ("Find pins" goes about one a second)
  applePerHour: 60,        // Sign in with Apple tries from one network
  linksPerHour: 600,       // photo links fetched for an account that weren't cached
};
const HOUR = 3600e3;
/** Counts one action in `bucket`, or refuses with 429 once `max` happened in the last hour. Older rows go. */
async function rateLimit(env, bucket, max, msg) {
  const now = Date.now();
  const r = await first(env, 'SELECT COUNT(*) AS n FROM hits WHERE bucket = ? AND at > ?', bucket, now - HOUR);
  if (r.n >= max) fail(429, msg);
  await env.DB.batch([q(env, 'INSERT INTO hits (bucket, at) VALUES (?, ?)', bucket, now), q(env, 'DELETE FROM hits WHERE bucket = ? AND at <= ?', bucket, now - HOUR)]);
}
/** A network, as stored for rate limits: never the address itself. */
const netKey = async (request) => (await sha256('heartmap-net:' + clientIp(request))).slice(0, 32);
const n0 = (n) => n.toLocaleString('en-US');

/** The first bytes of a photo say what it really is: JPEG, PNG or WebP, else null. */
export function sniffImage(u8) {
  if (u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg';
  if (u8.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => u8[i] === b)) return 'image/png';
  const ascii = (a, b) => String.fromCharCode(...u8.subarray(a, b));
  if (u8.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Whether a video's first piece looks like an MP4 (the app makes every clip one): a file type box comes first. */
export const sniffMp4 = (u8) => u8.length >= 12 && String.fromCharCode(...u8.subarray(4, 8)) === 'ftyp';

// ---------- photos given as links ----------

// An import can list photos as https links. Phones never load those themselves (the other site would see who is
// looking): they ask GET /api/spaces/<space>/photos/<id>/link and the worker fetches it. Guards: https on the default
// port, a host name (no IP addresses, no localhost or .local/.internal names), every redirect checked the same way,
// at most 4 hops, 10 MB, 8 seconds, and the bytes must be a JPEG, PNG or WebP. Fetched copies are cached a day.
const LINK_MAX = 10e6;
const LOCAL_NAME = /(^|\.)(localhost|local|internal|lan|home|intranet|corp)$/i;
/** The URL if the worker may fetch it, else null. */
export function safeLinkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') || LOCAL_NAME.test(h)) return null;
  if (h.startsWith('[') || /^[\d.]+$/.test(h)) return null; // IP addresses (the URL parser already turned 0x7f.1 into 127.0.0.1)
  return u;
}
/** Fetches a photo link with the guards above: { bytes, type } or null. */
export async function fetchLinkPhoto(raw, fetchImpl = fetch) {
  let u = safeLinkUrl(raw);
  for (let hop = 0; u && hop < 4; hop++) {
    const r = await fetchImpl(u.href, { redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'user-agent': 'Heartmap/1.0 (photo link)', accept: 'image/jpeg,image/png,image/webp' } }).catch(() => null);
    if (!r) return null;
    const drop = () => { try { r.body?.cancel(); } catch { /* nothing to drain */ } };
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const loc = r.headers.get('location');
      drop();
      try { u = loc ? safeLinkUrl(new URL(loc, u).href) : null; } catch { u = null; }
      continue;
    }
    if (!r.ok || Number(r.headers.get('content-length') || 0) > LINK_MAX || !r.body) { drop(); return null; }
    const reader = r.body.getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > LINK_MAX) { try { await reader.cancel(); } catch { /* gone */ } return null; }
      parts.push(value);
    }
    const bytes = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { bytes.set(p, at); at += p.length; }
    const type = sniffImage(bytes);
    return type ? { bytes, type } : null;
  }
  return null;
}
const imageHeaders = (type, extra = {}) => ({ 'content-type': type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", ...extra });

// ---------- live sync and push ----------

function poke(env, ctx, spaceId, msg) {
  if (!env.HUB) return;
  const stub = env.HUB.get(env.HUB.idFromName(spaceId));
  const p = stub.fetch('https://hub/poke', { method: 'POST', body: JSON.stringify(msg) }).catch(() => {});
  ctx?.waitUntil ? ctx.waitUntil(p) : p;
}

/** The VAPID key pair, made on first use. With HEARTMAP_DATA_KEY it's stored sealed (AAD 'vapid'); a pair stored plain
 *  before the key existed is read as it is and sealed in place, never replaced, so existing push subscriptions keep working. */
async function vapidKeys(env) {
  let row = await first(env, "SELECT v FROM config WHERE k = 'vapid'");
  if (!row) {
    await run(env, "INSERT OR IGNORE INTO config (k, v) VALUES ('vapid', ?)", await sealText(env, 'vapid', JSON.stringify(await generateVapid())));
    row = await first(env, "SELECT v FROM config WHERE k = 'vapid'");
  }
  const text = await openText(env, 'vapid', row.v);
  if (!isSealed(row.v) && await dataKey(env)) {
    await run(env, "UPDATE config SET v = ? WHERE k = 'vapid' AND v = ?", await sealText(env, 'vapid', text), row.v);
  }
  return JSON.parse(text);
}

/** Apple's provider token, shared by every isolate through D1: Apple refuses ones that change too often. */
async function apnsAuth(env) {
  const row = await first(env, "SELECT v FROM config WHERE k = 'apns_jwt'");
  if (row) {
    try {
      const t = JSON.parse(await openText(env, 'apns_jwt', row.v));
      if (t.kid === env.APNS_KEY_ID && Date.now() - t.at < JWT_FRESH) return t.jwt;
    } catch { /* made afresh below */ }
  }
  const t = { kid: env.APNS_KEY_ID, at: Date.now(), jwt: await apnsJwt(env) };
  await run(env, "INSERT OR REPLACE INTO config (k, v) VALUES ('apns_jwt', ?)", await sealText(env, 'apns_jwt', JSON.stringify(t)));
  return t.jwt;
}

const pushKeyAad = (deviceId) => `push_key:${deviceId}`;
/** Sends one device its push: the words (encrypted for that phone) to the iPhone app, an empty one to a browser. */
async function pushTo(env, d, notice, keys, fetchImpl) {
  let ok, gone;
  if (d.push_endpoint.startsWith(APNS_PREFIX)) {
    const r = await sendApns(d.push_endpoint, await openText(env, pushKeyAad(d.id), d.push_key), keys.apns, notice, fetchImpl);
    ({ gone } = r);
    ok = r.status === 200;
    if (!ok) console.error(`apns ${r.status} ${r.reason}`);
    // A refused provider token (a key just replaced): make a new one next time.
    if (/ProviderToken$/.test(r.reason || '') && r.status === 403) await run(env, "DELETE FROM config WHERE k = 'apns_jwt'");
  } else {
    const status = await sendPush(d.push_endpoint, keys.vapid, env.PUBLIC_ORIGIN || 'https://heartmap.tonysapps.info', fetchImpl);
    gone = status === 404 || status === 410;
    ok = status >= 200 && status < 300;
  }
  if (gone) await run(env, 'UPDATE devices SET push_endpoint = NULL, push_key = NULL WHERE id = ? AND push_endpoint = ?', d.id, d.push_endpoint);
  return ok;
}

// A person's own name for a space. It is theirs alone: it goes out in /api/me, their own sync and their own notices,
// never in the people everyone gets, an export or an answer to anyone else.
const nickAad = (space, personId) => `nick:${space}:${personId}`;
const NAME_MAX = 60;
/** What to store for a name someone typed: null when it's empty or just the name everyone sees. */
async function sealNick(env, space, personId, text) {
  const nick = cleanText(text, NAME_MAX);
  if (!nick || nick === (await first(env, 'SELECT name FROM spaces WHERE id = ?', space))?.name) return null;
  return sealText(env, nickAad(space, personId), nick);
}
const openNick = (env, space, personId, v) => (v ? openText(env, nickAad(space, personId), v) : null);

// A person's own quick taps in a space, theirs alone like their name for it (only their own sync has them). NULL means
// the ones the app comes with. In a private space the list is text the phone encrypted.
const TAPS_MAX = 12, TAP_ICON = 16, TAP_LABEL = 24, TAP_LINE = 60;
const tapsAad = (space, personId) => `taps:${space}:${personId}`;
const oneLine = (v, max) => cleanText(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max);
/** One emoji (or a few), never words: anything else is left out and the app shows a heart. */
function cleanIcon(v) {
  const t = oneLine(v, 40);
  return t && t.length <= TAP_ICON && !/[\p{L}<>&]/u.test(t) && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(t) ? t : null;
}
async function sealTaps(env, space, personId, v, e2e) {
  if (v == null) return null;
  if (e2e || isE2E(v)) return sealText(env, tapsAad(space, personId), cleanOr(v, e2e, 0));
  if (!Array.isArray(v.list) || v.list.length > TAPS_MAX) fail(400, `Up to ${TAPS_MAX} quick taps.`);
  const list = v.list.map((t) => {
    const label = oneLine(t?.label, TAP_LABEL), line = oneLine(t?.line, TAP_LINE);
    if (!label || !line) fail(400, 'A quick tap needs a name and words.');
    return { icon: cleanIcon(t.icon), label, line, ...(Object.hasOwn(SAYS, t.say) && { say: t.say }) };
  });
  return sealText(env, tapsAad(space, personId), JSON.stringify({ same: !!v.same, list }));
}
async function openTaps(env, space, personId, v) {
  if (!v) return null;
  const t = await openText(env, tapsAad(space, personId), v);
  return isE2E(t) ? t : JSON.parse(t);
}
/** What a tap's notice carries besides its words: the picture, and in a private space the encrypted words. */
const withExtra = ({ extra, ...n }) => ({ ...n, ...(extra && JSON.parse(extra)) });

/** For someone in several spaces, a notice says which one it's from, by their own name for it if they gave it one
 *  (unless its title already does). */
async function naming(env, notice) {
  if (!notice.space_id) return () => notice;
  const s = await first(env, 'SELECT name FROM spaces WHERE id = ?', notice.space_id);
  const many = new Set((await all(env, `SELECT account_id FROM people WHERE deleted = 0 AND account_id IN
    (SELECT account_id FROM people WHERE space_id = ? AND deleted = 0 AND account_id IS NOT NULL) GROUP BY account_id HAVING COUNT(*) > 1`, notice.space_id)).map((r) => r.account_id));
  const nicks = new Map(await Promise.all((await all(env, 'SELECT id, account_id, nick FROM people WHERE space_id = ? AND deleted = 0 AND account_id IS NOT NULL AND nick IS NOT NULL', notice.space_id))
    .map(async (p) => [p.account_id, await openNick(env, notice.space_id, p.id, p.nick)])));
  return (account) => {
    if (!s || !many.has(account)) return notice;
    const name = nicks.get(account) || s.name;
    const named = notice.title.includes(name) ? notice.body : [name, notice.body].filter(Boolean).join(' · ');
    return { ...notice, body: named, space: notice.space_id };
  };
}

/** Stores a notice for each account and sends each of their devices a push. Never throws. */
export async function notify(env, accountIds, notice, fetchImpl = fetch, ctx = null) {
  try {
    const now = notice.at || Date.now();
    const fresh = [];
    const wordsFor = await naming(env, notice);
    // Someone who hid the person this is from (notice.from) isn't told. Someone who muted the space isn't either, but
    // the notice is kept as already seen, so a heart still waits for them in the app.
    const quiet = new Set(), hid = new Set();
    if (notice.space_id) {
      for (const r of await all(env, 'SELECT account_id FROM people WHERE space_id = ? AND quiet = 1 AND deleted = 0', notice.space_id)) quiet.add(r.account_id);
      if (notice.from) for (const r of await all(env, "SELECT p.account_id FROM hides h JOIN people p ON p.id = h.person_id WHERE h.kind = 'person' AND h.target = ? AND h.space_id = ?", notice.from, notice.space_id)) hid.add(r.account_id);
    }
    accountIds = accountIds.filter((a) => !hid.has(a));
    for (const a of accountIds) {
      const id = notice.id ? `${notice.id}:${a}` : uid();
      const t = await seal(env, 'notices', wordsFor(a), a, id);
      const r = await run(env, 'INSERT OR IGNORE INTO notices (id, account_id, space_id, kind, title, body, extra, created_at, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, a, notice.space_id ?? null, notice.kind, t.title, t.body, t.extra, now, quiet.has(a) ? 1 : 0);
      if (r.meta.changes && !quiet.has(a)) fresh.push(a);
    }
    if (!fresh.length) return 0;
    const devices = (await all(env, `SELECT id, account_id, push_endpoint, push_key, scope FROM devices WHERE push_endpoint IS NOT NULL AND account_id IN (${fresh.map(() => '?').join(',')})`, ...fresh))
      .filter((d) => (!d.push_endpoint.startsWith(APNS_PREFIX) || (apnsReady(env) && d.push_key)) && inScope(readScope(d.scope), notice.space_id));
    if (!devices.length) return 0;
    const native = (d) => d.push_endpoint.startsWith(APNS_PREFIX);
    // One kind failing (say, a mistyped Apple key) must not stop the other.
    const keys = {
      vapid: devices.some((d) => !native(d)) ? await vapidKeys(env) : null,
      apns: devices.some(native) ? await apnsAuth(env).catch((e) => { console.error(`apns key: ${e?.message}`); return null; }) : null,
    };
    let sent = 0;
    const pushes = Promise.all(devices.filter((d) => !native(d) || keys.apns).map((d) => pushTo(env, d, wordsFor(d.account_id), keys, fetchImpl)
      .then((ok) => { if (ok) sent++; }, (e) => console.error(`push: ${e?.message}`))));
    // With a ctx, the notices are stored before this returns and the pushes finish in the background.
    if (ctx?.waitUntil) { ctx.waitUntil(pushes); return devices.length; }
    await pushes;
    return sent;
  } catch { return 0; }
}

/** Refuses (403) a new space or join once an account is in QUOTA.spacesPerAccount spaces. */
async function spaceRoom(env, accountId) {
  const n = (await first(env, 'SELECT COUNT(*) AS n FROM people WHERE account_id = ? AND deleted = 0 AND gone = 0', accountId)).n;
  if (n >= QUOTA.spacesPerAccount) fail(403, `You're in ${QUOTA.spacesPerAccount} spaces, the most one account can have. Leave one to start or join another.`);
}

const otherAccounts = async (env, spaceId, exceptAccount) =>
  (await all(env, 'SELECT DISTINCT account_id FROM people WHERE space_id = ? AND deleted = 0 AND account_id IS NOT NULL AND account_id != ?', spaceId, exceptAccount))
    .map((r) => r.account_id);

/** When something last happened in a space that this person can see and didn't do: the app marks spaces with news. */
async function newsAt(env, { id, me }, accountId) {
  const [edit, note, post] = await Promise.all([
    first(env, `SELECT e.at FROM moment_edits e JOIN moments m ON m.id = e.moment_id WHERE e.space_id = ? AND e.person_id != ? AND m.deleted = 0 AND ${VISIBLE}
      ORDER BY e.rev DESC LIMIT 1`, id, me, me, me),
    first(env, 'SELECT MAX(created_at) AS at FROM notices WHERE account_id = ? AND space_id = ?', accountId, id),
    first(env, "SELECT MAX(created_at) AS at FROM posts WHERE space_id = ? AND person_id != ? AND deleted = 0 AND person_id NOT IN (SELECT target FROM hides WHERE person_id = ? AND kind = 'person')", id, me, me),
  ]);
  return Math.max(edit?.at || 0, note?.at || 0, post?.at || 0);
}

/** Joined people (account and time zone) who can see a moment. */
const peopleSeeing = (env, m) => all(env, `SELECT p.account_id, p.timezone, p.quiet FROM people p, moments m WHERE p.space_id = ? AND p.deleted = 0
  AND p.account_id IS NOT NULL AND m.id = ? AND ${visibleTo('p.id')}`,
m.space_id, m.id);

/** A moment shared into two of someone's spaces reminds them once: the same id in both. In a space they muted it keeps
 *  its own, so the muted one can't use up the reminder of the other. */
const remindKey = (m, p) => (m.link && !p.quiet ? m.link : m.id);

/** Hourly: a reminder at 8 in the morning, each person's own time, for anything planned that day. */
export async function sendReminders(env, now = Date.now(), fetchImpl = fetch) {
  await ensureSchema(env);
  const day = (o) => new Date(now + o * 86400e3).toISOString().slice(0, 10);
  const moments = await all(env, "SELECT id, space_id, title, place_name, starts_at, link FROM moments WHERE deleted = 0 AND postponed = 0 AND kind NOT IN ('milestone', 'journal') AND substr(starts_at, 1, 10) BETWEEN ? AND ?", day(-1), day(1));
  await openAll(env, 'moments', moments);
  let sent = 0;
  for (const m of moments) {
    const people = await peopleSeeing(env, m);
    for (const p of people) {
      const { date, hour } = localNow(validTimezone(p.timezone) ? p.timezone : 'UTC', now);
      if (date !== m.starts_at.slice(0, 10) || hour !== 8) continue;
      const time = m.starts_at.slice(11, 16);
      sent += await notify(env, [p.account_id], {
        id: `remind:${remindKey(m, p)}`, space_id: m.space_id, kind: 'reminder', title: isE2E(m.title) ? 'Something planned for today ♥' : `Today: ${m.title}`,
        body: [time && `at ${time}`, m.place_name].filter(Boolean).join(' · ') || 'Have a lovely time.',
      }, fetchImpl);
    }
  }
  // Anniversaries: yearly milestones, on the same month and day, from the first year after.
  const mds = [-1, 0, 1].map((o) => day(o).slice(5));
  const yearly = await all(env, `SELECT id, space_id, title, starts_at, link FROM moments WHERE deleted = 0 AND kind = 'milestone' AND yearly = 1
    AND (substr(starts_at, 6, 5) IN (?, ?, ?) OR substr(starts_at, 6, 5) = '02-29')`, ...mds);
  await openAll(env, 'moments', yearly);
  for (const m of yearly) {
    const people = await peopleSeeing(env, m);
    for (const p of people) {
      const { date, hour } = localNow(validTimezone(p.timezone) ? p.timezone : 'UTC', now);
      const years = Number(date.slice(0, 4)) - Number(m.starts_at.slice(0, 4));
      const y = Number(date.slice(0, 4)), leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      const md = m.starts_at.slice(5, 10) === '02-29' && !leap ? '02-28' : m.starts_at.slice(5, 10);
      if (hour !== 8 || years < 1 || date.slice(5) !== md) continue;
      sent += await notify(env, [p.account_id], {
        id: `remind:${remindKey(m, p)}:${date.slice(0, 4)}`, space_id: m.space_id, kind: 'reminder', title: 'Happy anniversary ♥',
        body: `${years === 1 ? '1 year' : `${years} years`} ${isE2E(m.title) ? 'today' : `since ${m.title}`}`,
      }, fetchImpl);
    }
  }
  return sent + await sendBirthdays(env, now, fetchImpl);
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** Birthdays: on the day and a week before, at 8 in the morning, each person's own time, to everyone in the space but
 * the person themselves. */
async function sendBirthdays(env, now, fetchImpl) {
  const mds = [-1, 0, 1, 6, 7, 8].map((o) => new Date(now + o * 86400e3).toISOString().slice(5, 10));
  const born = await all(env, `SELECT id, space_id, display_name, birthday, account_id FROM people
    WHERE deleted = 0 AND gone = 0 AND (birthday IN (?, ?, ?, ?, ?, ?) OR birthday = '02-29')`, ...mds);
  let sent = 0;
  for (const b of born) {
    const people = await all(env, 'SELECT account_id, timezone FROM people WHERE space_id = ? AND deleted = 0 AND id != ? AND account_id IS NOT NULL', b.space_id, b.id);
    // Someone you share two spaces with has one birthday: the same id in both, so you hear about it once.
    const who = b.account_id ? (await sha256(`heartmap-bday:${b.account_id}`)).slice(0, 24) : b.id;
    for (const p of people) {
      const { date, hour } = localNow(validTimezone(p.timezone) ? p.timezone : 'UTC', now);
      if (hour !== 8 || p.account_id === b.account_id) continue;
      const falls = (day) => day.slice(5) === (b.birthday === '02-29' && !isLeap(Number(day.slice(0, 4))) ? '02-28' : b.birthday);
      const week = new Date(Date.parse(`${date}T00:00:00Z`) + 7 * 86400e3), later = week.toISOString().slice(0, 10);
      const note = falls(date) ? { id: `bday:${who}:${date.slice(0, 4)}`, title: `It's ${b.display_name}'s birthday today 🎂`, body: 'Send them some love.' }
        : falls(later) ? { id: `bday7:${who}:${later.slice(0, 4)}`, title: `${b.display_name}'s birthday is in a week 🎁`,
          body: `${week.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}. Time to plan something nice.` } : null;
      if (note) sent += await notify(env, [p.account_id], { ...note, space_id: b.space_id, kind: 'reminder' }, fetchImpl);
    }
  }
  return sent;
}

/** solo, two or circle, by how many real people (not profiles on a phone) are in the space. Long distance is for two. */
const reshape = (env, space) => q(env, `UPDATE spaces SET
  shape = CASE (SELECT COUNT(*) FROM people WHERE space_id = ?1 AND deleted = 0 AND gone = 0 AND local = 0) WHEN 1 THEN 'solo' WHEN 2 THEN 'two' ELSE 'circle' END,
  long_distance = CASE (SELECT COUNT(*) FROM people WHERE space_id = ?1 AND deleted = 0 AND gone = 0 AND local = 0) WHEN 2 THEN long_distance ELSE 0 END
  WHERE id = ?1`, space);

// ---------- leaving and removing ----------

/** Erases one space completely: every row and every stored photo. */
async function wipeSpace(env, space) {
  let cursor;
  do {
    const page = await env.PHOTOS.list({ prefix: `s/${space}/`, cursor });
    if (page.objects.length) await env.PHOTOS.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  await env.DB.batch([
    q(env, 'DELETE FROM moment_people WHERE moment_id IN (SELECT id FROM moments WHERE space_id = ?)', space),
    ...['photos', 'video_parts', 'posts', 'seen', 'reactions', 'hides', 'reports', 'moment_edits', 'comments', 'notes', 'moments', 'import_batches', 'removal_votes', 'privacy_votes', 'key_requests', 'guardians', 'join_requests', 'codes', 'people', 'notices']
      .map((t) => q(env, `DELETE FROM ${t} WHERE space_id = ?`, space)),
    q(env, 'DELETE FROM spaces WHERE id = ?', space),
  ]);
}

/** "Delete my data": a space nobody else joined is erased; from a shared space the person leaves and their comments
 *  go (moments stay: they're part of the others' story too). Then the account, its devices and notices are erased. */
async function deleteAccount(env, ctx, accountId) {
  await unlinkApple(env, ctx, accountId);
  const mine = await all(env, 'SELECT * FROM people WHERE account_id = ? AND deleted = 0', accountId);
  for (const p of mine) {
    const others = await first(env, `SELECT COUNT(*) AS n FROM people WHERE space_id = ? AND id != ? AND deleted = 0 AND gone = 0
      AND account_id IS NOT NULL AND account_id != ?`, p.space_id, p.id, accountId);
    if (!others.n) { await wipeSpace(env, p.space_id); continue; }
    const rev = await bump(env, p.space_id);
    // A kid goes with their only parent here; with another parent, or if they're someone else's kid, they stay.
    const local = await all(env, `SELECT id FROM people k WHERE space_id = ?1 AND local = 1 AND deleted = 0 AND (kid = 0 OR (EXISTS (SELECT 1 FROM guardians WHERE kid_id = k.id AND person_id = ?2)
      AND NOT EXISTS (SELECT 1 FROM guardians g JOIN people o ON o.id = g.person_id WHERE g.kid_id = k.id AND o.id != ?2 AND o.deleted = 0 AND o.gone = 0 AND o.account_id IS NOT NULL)))`, p.space_id, p.id);
    const authors = [p.id, ...local.map((l) => l.id)];   // profiles on this phone are this person's too
    for (const post of await all(env, `SELECT id FROM posts WHERE space_id = ? AND deleted = 0 AND person_id IN (${authors.map(() => '?').join(',')})`, p.space_id, ...authors)) await erasePost(env, p.space_id, post.id, rev);
    for (const l of local) await erasePicture(env, l.id, rev);
    await env.DB.batch([
      ...authors.map((id) => q(env, "UPDATE comments SET body = '', deleted = 1, rev = ?, updated_at = ? WHERE space_id = ? AND person_id = ? AND deleted = 0", rev, Date.now(), p.space_id, id)),
      ...authors.map((id) => q(env, 'UPDATE reactions SET deleted = 1, rev = ?, updated_at = ? WHERE space_id = ? AND person_id = ? AND deleted = 0', rev, Date.now(), p.space_id, id)),
      ...local.map((l) => q(env, 'UPDATE people SET deleted = 1, rev = ?, updated_at = ? WHERE id = ?', rev, Date.now(), l.id)),
    ]);
    await removePerson(env, ctx, p.space_id, p, 'left', accountId);
  }
  await env.DB.batch([
    q(env, 'DELETE FROM devices WHERE account_id = ?', accountId),
    q(env, 'DELETE FROM notices WHERE account_id = ?', accountId),
    q(env, 'DELETE FROM codes WHERE account_id = ?', accountId),
    q(env, 'DELETE FROM join_requests WHERE account_id = ?', accountId),
    q(env, 'DELETE FROM import_batches WHERE account_id = ?', accountId),
    q(env, 'DELETE FROM accounts WHERE id = ?', accountId),
  ]);
}

const REMOVE_RULES = ['creator', 'majority', 'all'];
const VOTE_TTL = 7 * 86400e3;
/** Who started the space (still in it and joined), or null. A creator who left hands the rule to the majority. */
async function creatorOf(env, space) {
  const s = await first(env, 'SELECT created_by FROM spaces WHERE id = ?', space);
  const id = s?.created_by || (await first(env, 'SELECT id FROM people WHERE space_id = ? AND local = 0 ORDER BY rowid LIMIT 1', space))?.id;
  return id ? first(env, 'SELECT * FROM people WHERE id = ? AND deleted = 0 AND gone = 0 AND account_id IS NOT NULL', id) : null;
}
/** Who runs the space: whoever started it, and the admins they picked. Empty once they have all left. */
async function adminsOf(env, space) {
  const [creator, rest] = await Promise.all([creatorOf(env, space),
    all(env, 'SELECT * FROM people WHERE space_id = ? AND admin = 1 AND deleted = 0 AND gone = 0 AND account_id IS NOT NULL ORDER BY rowid', space)]);
  return [...(creator ? [creator] : []), ...rest.filter((p) => p.id !== creator?.id)];
}
/** Everyone else who has joined. */
const joinedBut = (env, space, target) => all(env, `SELECT id, account_id, display_name FROM people WHERE space_id = ? AND id != ?
  AND deleted = 0 AND gone = 0 AND local = 0 AND account_id IS NOT NULL`, space, target);
/** The people who vote on removing `target`: everyone else who has joined, but not someone they share a kid with. */
const votersOn = (env, space, target) => all(env, `SELECT id, account_id, display_name FROM people WHERE space_id = ? AND id != ?
  AND deleted = 0 AND gone = 0 AND local = 0 AND account_id IS NOT NULL AND id NOT IN (${SHARE_A_KID})`, space, target, target);
const votesNeeded = (rule, n) => (rule === 'all' ? n : Math.floor(n / 2) + 1);

/** Takes someone out of a space. They keep nothing: no account on the person, no codes, no votes, no picture. Their words stay. */
async function removePerson(env, ctx, space, p, how, by) {
  const s = await first(env, 'SELECT name FROM spaces WHERE id = ?', space);
  await eraseMine(env, space, p);
  const rev = await bump(env, space);
  await erasePicture(env, p.id, rev);
  await env.DB.batch([
    q(env, 'UPDATE people SET account_id = NULL, gone = 1, admin = 0, quiet = 0, nick = NULL, taps = NULL, rev = ?, updated_at = ? WHERE id = ?', rev, Date.now(), p.id),
    q(env, 'DELETE FROM codes WHERE person_id = ?', p.id),
    q(env, 'DELETE FROM removal_votes WHERE space_id = ? AND (target = ? OR voter = ?)', space, p.id, p.id),
    q(env, 'DELETE FROM privacy_votes WHERE space_id = ? AND voter = ?', space, p.id),
    q(env, 'DELETE FROM key_requests WHERE space_id = ? AND person_id = ?', space, p.id),
    q(env, 'DELETE FROM hides WHERE space_id = ? AND (person_id = ? OR target = ?)', space, p.id, p.id),
    q(env, 'DELETE FROM seen WHERE person_id = ?', p.id),
    q(env, 'DELETE FROM reports WHERE space_id = ? AND person_id = ?', space, p.id),
    // Gift ideas were only ever theirs to see: nobody can read them now, so they go.
    q(env, "DELETE FROM notes WHERE space_id = ? AND author = ? AND kind = 'gift'", space, p.id),
    reshape(env, space),
  ]);
  poke(env, ctx, space, { type: 'changed', rev });
  const rest = (await joinedBut(env, space, p.id)).map((r) => r.account_id).filter((a) => a !== by);
  if (how === 'left') {
    await notify(env, rest, { space_id: space, kind: 'left', title: `${p.display_name} left ${s.name}` }, fetch, ctx);
  } else {
    if (p.account_id) await notify(env, [p.account_id], { space_id: null, kind: 'removed', title: `You're no longer in ${await openNick(env, space, p.id, p.nick) || s.name}`, body: how }, fetch, ctx);
    await notify(env, rest, { space_id: space, kind: 'removed', title: `${p.display_name} was removed from ${s.name}`, body: how }, fetch, ctx);
  }
  await settleVotes(env, ctx, space);
  await settlePrivacy(env, space);
  return rev;
}
/** "Only me" moments of someone going: like their gift ideas, nobody could read them any more, so they go, words and all. */
async function eraseMine(env, space, p) {
  for (const { id } of await all(env, 'SELECT id FROM moments WHERE space_id = ? AND written_by = ? AND mine = 1 AND deleted = 0', space, p.id)) await deleteMoment(env, space, p, id);
  const theirs = "(SELECT id FROM moments WHERE space_id = ? AND written_by = ? AND mine = 1)";
  await env.DB.batch([
    q(env, `DELETE FROM moment_edits WHERE moment_id IN ${theirs}`, space, p.id),
    q(env, `UPDATE comments SET body = '' WHERE moment_id IN ${theirs}`, space, p.id),
    q(env, "UPDATE moments SET title = '', note = NULL, place_name = NULL, lat = NULL, lng = NULL WHERE space_id = ? AND written_by = ? AND mine = 1", space, p.id),
  ]);
}
/** Fewer voters can mean a vote already has enough: carry those out. */
async function settleVotes(env, ctx, space) {
  for (let i = 0; i < 8; i++) {
    const s = await first(env, 'SELECT remove_rule FROM spaces WHERE id = ?', space);
    const open = await all(env, 'SELECT DISTINCT target FROM removal_votes WHERE space_id = ? AND at > ?', space, Date.now() - VOTE_TTL);
    let done = false;
    for (const { target } of open) {
      const t = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', target, space);
      if (!t) continue;
      const voters = await votersOn(env, space, target);
      const votes = await first(env, `SELECT COUNT(*) AS n FROM removal_votes WHERE space_id = ? AND target = ? AND at > ?
        AND voter IN (${voters.map(() => '?').join(',') || "''"})`, space, target, Date.now() - VOTE_TTL, ...voters.map((v) => v.id));
      if (voters.length && votes.n >= votesNeeded(s.remove_rule, voters.length)) {
        await removePerson(env, ctx, space, t, s.remove_rule === 'all' ? 'Everyone else agreed.' : 'Most of the circle agreed.');
        done = true; break;
      }
    }
    if (!done) return;
  }
}
/** Open votes, for everyone but the person they're about. */
async function openRemovals(env, space, me) {
  const s = await first(env, 'SELECT remove_rule FROM spaces WHERE id = ?', space);
  const rows = await all(env, `SELECT target, voter, at FROM removal_votes WHERE space_id = ? AND target != ? AND at > ? ORDER BY at`, space, me, Date.now() - VOTE_TTL);
  const by = {};
  for (const r of rows) (by[r.target] ??= { person: r.target, voters: [], started_at: r.at }).voters.push(r.voter);
  const out = [];
  for (const r of Object.values(by)) out.push({ ...r, needed: votesNeeded(s.remove_rule, (await votersOn(env, space, r.person)).length), expires_at: r.started_at + VOTE_TTL });
  return out;
}

// ---------- who can see a moment ----------

/** SQL true when person `id` (an SQL expression, used twice) can see moment `m`: it's for everyone, they wrote it, they
 *  were there (a private one), or they share a kid with whoever wrote it (a "Parents only" one). An "Only me" one
 *  (m.mine) is seen by whoever wrote it and nobody else, even if it says someone else was there. */
function visibleTo(id) {
  return `((m.private = 0 AND m.parents = 0 AND m.mine = 0) OR m.written_by = ${id} OR ${id} IN (
    SELECT mp.person_id FROM moment_people mp WHERE m.parents = 0 AND m.mine = 0 AND mp.moment_id = m.id
    UNION ALL SELECT gb.person_id FROM guardians ga JOIN guardians gb ON gb.kid_id = ga.kid_id WHERE m.parents = 1 AND m.mine = 0 AND ga.person_id = m.written_by))`;
}
const VISIBLE = visibleTo('?');
/** The moment if this person can see it, else null (a private moment someone else wasn't at doesn't exist for them). */
const visibleMoment = (env, space, personId, mid) =>
  first(env, `SELECT m.* FROM moments m WHERE m.id = ? AND m.space_id = ? AND m.deleted = 0 AND ${VISIBLE}`, mid, space, personId, personId);
/** Accounts, other than `except`, of the people who can see a moment. */
const accountsSeeing = async (env, space, mid, except) => (await all(env, `SELECT DISTINCT p.account_id FROM people p, moments m
  WHERE p.space_id = ? AND p.deleted = 0 AND p.account_id IS NOT NULL AND p.account_id != ? AND m.id = ? AND ${visibleTo('p.id')}`,
space, except || '', mid)).map((r) => r.account_id);

// ---------- kids and their parents ----------

/** Everyone who shares a kid (one still here, or one who has since joined) with person `?`. */
const SHARE_A_KID = `SELECT gb.person_id FROM guardians ga JOIN guardians gb ON gb.kid_id = ga.kid_id JOIN people k ON k.id = ga.kid_id
  WHERE ga.person_id = ? AND k.deleted = 0 AND k.gone = 0`;
/** Who keeps a kid's page: their parents who have joined; if none has, whoever runs the space; if nobody does, anyone who joined. */
async function inCharge(env, space, kidId) {
  const parents = await all(env, `SELECT p.* FROM guardians g JOIN people p ON p.id = g.person_id WHERE g.kid_id = ? AND p.space_id = ?
    AND p.deleted = 0 AND p.gone = 0 AND p.account_id IS NOT NULL ORDER BY g.at`, kidId, space);
  if (parents.length) return parents;
  const admins = await adminsOf(env, space);
  return admins.length ? admins : all(env, 'SELECT * FROM people WHERE space_id = ? AND deleted = 0 AND gone = 0 AND local = 0 AND account_id IS NOT NULL', space);
}
const looksAfter = async (env, space, person, kidId) => (await inCharge(env, space, kidId)).some((p) => p.id === person.id);
/** Named as this kid's parent (unlike looksAfter, not someone standing in). */
const isParentOf = async (env, person, kidId) => !!(await first(env, 'SELECT 1 FROM guardians WHERE kid_id = ? AND person_id = ?', kidId, person.id));
async function mustLookAfter(env, space, person, p) {
  if (!(await looksAfter(env, space, person, p.id))) fail(403, `Only ${p.display_name}'s parents can do that.`);
}
/** The kids whose page this person keeps. */
async function kidsOf(env, space, person) {
  const out = [];
  for (const k of await all(env, 'SELECT id FROM people WHERE space_id = ? AND kid = 1 AND deleted = 0 AND gone = 0 ORDER BY rowid', space)) if (await looksAfter(env, space, person, k.id)) out.push(k.id);
  return out;
}
/**
 * Nobody under MIN_AGE gets a sign-in. A kid's birthday, with the year, has to say they're old enough before their
 * parents can invite them; for anyone else only a birthday that says they aren't stands in the way.
 */
async function oldEnough(env, p) {
  await open(env, 'people', p);
  const age = ageOf(p.birthday, p.birth_year);
  if (age == null && p.kid) fail(400, `Heartmap is for ages ${MIN_AGE} and up. Add ${p.display_name}'s birthday, with the year, first.`);
  if (age != null && age < MIN_AGE) fail(400, `Heartmap is for ages ${MIN_AGE} and up. ${p.display_name} can join from their birthday that year.`);
}
/** The people a new kid's parents can be: anyone in the space with (or invited to) a phone of their own. */
async function parentsFrom(env, space, ids, adder) {
  const want = Array.isArray(ids) ? ids : [];
  const ok = (await all(env, 'SELECT id FROM people WHERE space_id = ? AND deleted = 0 AND gone = 0 AND kid = 0 AND local = 0', space)).map((p) => p.id).filter((id) => want.includes(id));
  return ok.length ? ok : [adder];
}
const addGuardian = (env, space, kid, id) => q(env, 'INSERT OR IGNORE INTO guardians (kid_id, person_id, space_id, at) VALUES (?, ?, ?, ?)', kid, id, space, Date.now());
/** Gift ideas person `?`, `?` can see: their own, and for a kid of theirs, the other parents' too. */
const GIFT = "(author = ? OR (shared = 1 AND about IN (SELECT kid_id FROM guardians WHERE person_id = ?)))";

/**
 * A kid's page: someone their parents write about, who doesn't use Heartmap.
 * /people/<id>/kid      POST {kid: true, parents?} makes someone who hasn't joined a kid; {kid: false} ends that, as a
 *                       profile on this phone, or with {phone: true} as someone to invite.
 * /people/<id>/parents  POST {person, on}: a parent adds another; stepping down is only for yourself.
 */
async function kidRoute(env, ctx, { request, space, person, actor, p, what, changed }) {
  if (actor !== person) fail(400, 'Switch back to yourself first.');
  const b = await body(request);
  const touch = (rev, set = '', ...args) => q(env, `UPDATE people SET ${set}rev = ?, updated_at = ? WHERE id = ?`, ...args, rev, Date.now(), p.id);
  if (what === 'kid' && b.kid) {
    if (p.kid) return changed((await first(env, 'SELECT rev FROM spaces WHERE id = ?', space)).rev);
    if (p.id === person.id) fail(400, 'Someone else has to do that for you.');
    if (p.account_id) fail(400, `${p.display_name} has joined, so they keep their own page.`);
    // Someone who was a kid before: their parents still share what's "Parents only", so only they can bring it back.
    const had = await all(env, 'SELECT person_id FROM guardians WHERE kid_id = ?', p.id);
    if (had.length && !had.some((g) => g.person_id === person.id)) fail(403, `Only ${p.display_name}'s parents can do that.`);
    if (await first(env, `SELECT 1 FROM guardians g JOIN people k ON k.id = g.kid_id WHERE g.person_id = ? AND k.deleted = 0 AND k.gone = 0`, p.id)) fail(400, `${p.display_name} is a parent here.`);
    const parents = (await parentsFrom(env, space, b.parents, person.id)).filter((id) => id !== p.id);
    const rev = await bump(env, space);
    await env.DB.batch([
      touch(rev, 'kid = 1, local = 1, '),
      ...(parents.length ? parents : [person.id]).map((id) => addGuardian(env, space, p.id, id)),
      // A kid has no invite waiting (one they were sent before stops working).
      q(env, "DELETE FROM codes WHERE person_id = ? AND kind = 'invite'", p.id),
      q(env, "UPDATE join_requests SET status = 'denied' WHERE person_id = ? AND kind = 'invite' AND status = 'pending'", p.id),
      reshape(env, space),
    ]);
    return changed(rev);
  }
  // The kid of a parent who steps down may have joined since: they're nobody's to look after, but the tie is still there.
  const stepsDown = what === 'parents' && !b.on && b.person === person.id && await isParentOf(env, person, p.id);
  if (!p.kid && !stepsDown) fail(400, `${p.display_name}'s page isn't kept by parents.`);
  if (p.kid) await mustLookAfter(env, space, person, p);
  if (what === 'kid') {
    // Off, they'd be someone who can write on this phone, or be invited.
    await open(env, 'people', p);
    const age = ageOf(p.birthday, p.birth_year);
    if (age != null && age < MIN_AGE) fail(400, `Heartmap is for ages ${MIN_AGE} and up, so ${p.display_name}'s page stays with their parents.`);
    const rev = await bump(env, space);
    await env.DB.batch([touch(rev, b.phone ? 'kid = 0, local = 0, ' : 'kid = 0, '), reshape(env, space)]);
    return changed(rev);
  }
  // parents
  const other = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', b.person, space);
  if (!other) fail(404, 'No such person.');
  if (b.on) {
    if (other.kid || other.local) fail(400, `${other.display_name} needs a phone of their own to be ${p.display_name}'s parent here.`);
    const rev = await bump(env, space);
    await env.DB.batch([addGuardian(env, space, p.id, other.id), touch(rev)]);
    if (other.account_id && other.id !== person.id) await notify(env, [other.account_id], { space_id: space, kind: 'kid', title: `${person.display_name} added you as ${p.display_name}'s parent`, body: `You both keep ${p.display_name}'s page, and see what's marked “Parents only”.` }, fetch, ctx);
    return changed(rev);
  }
  if (other.id !== person.id) fail(403, 'Neither parent can remove the other. They can step down themselves.');
  if (p.kid && !(await inCharge(env, space, p.id)).some((x) => x.id !== person.id)) fail(400, `You're the only parent ${p.display_name} has here. Add another first.`);
  const rev = await bump(env, space);
  await env.DB.batch([q(env, 'DELETE FROM guardians WHERE kid_id = ? AND person_id = ?', p.id, person.id), touch(rev)]);
  return changed(rev);
}

/** Everything written as a kid (apps up to 1.23 let them), for a parent who removes them with their data. */
async function eraseKid(env, space, person, kid) {
  for (const m of await all(env, 'SELECT id FROM moments WHERE space_id = ? AND written_by = ? AND deleted = 0', space, kid.id)) await deleteMoment(env, space, person, m.id);
  const rev = await bump(env, space), now = Date.now();
  for (const p of await all(env, 'SELECT id FROM posts WHERE space_id = ? AND person_id = ? AND deleted = 0', space, kid.id)) await erasePost(env, space, p.id, rev);
  await env.DB.batch([
    q(env, "UPDATE comments SET body = '', deleted = 1, rev = ?, updated_at = ? WHERE space_id = ? AND person_id = ? AND deleted = 0", rev, now, space, kid.id),
    q(env, 'UPDATE reactions SET deleted = 1, rev = ?, updated_at = ? WHERE space_id = ? AND person_id = ? AND deleted = 0', rev, now, space, kid.id),
    q(env, "UPDATE notes SET body = '', label = NULL, deleted = 1, rev = ?, updated_at = ? WHERE space_id = ? AND author = ? AND deleted = 0", rev, now, space, kid.id),
  ]);
}

// ---------- profile pictures ----------

/**
 * Who sets someone's picture: only they do, once they've joined. For someone who doesn't use Heartmap it's whoever
 * added them: for a kid their parents too, and for anyone, if that isn't known or they've left, whoever keeps their page.
 */
async function mayPicture(env, space, person, p) {
  if (p.account_id) return p.id === person.id;
  const by = p.added_by && await first(env, 'SELECT id FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0 AND account_id IS NOT NULL', p.added_by, space);
  return by?.id === person.id || ((!by || !!p.kid) && looksAfter(env, space, person, p.id));
}
const pictureNo = (p) => (p.account_id ? `Only ${p.display_name} can change their picture.` : p.kid ? `Only ${p.display_name}'s parents can change their picture.` : `Only whoever added ${p.display_name} can change their picture.`);
/** The people whose picture this person sets. Someone invited sets their own once they join; one they were given before can go. */
async function picturesOf(env, space, person) {
  const out = [person.id];
  for (const p of await all(env, `SELECT * FROM people p WHERE space_id = ? AND account_id IS NULL AND deleted = 0 AND gone = 0
    AND (local = 1 OR EXISTS (SELECT 1 FROM photos WHERE person_id = p.id AND deleted = 0))`, space)) if (await mayPicture(env, space, person, p)) out.push(p.id);
  return out;
}
/** This device opens every space its account is in. One let into some of them must not reach the rest, not even with a picture. */
const opensAll = async (env, me) => !me.scope || (await all(env, 'SELECT space_id FROM people WHERE account_id = ? AND deleted = 0', me.accountId)).every((p) => me.scope.includes(p.space_id));
/** What /api/me says about your picture in a space, for your phone to bring the usual one where it's missing. `given`:
 *  someone else picked it, before you joined. */
const GIVEN = 'given';
async function myPicture(env, personId, own) {
  const p = await first(env, 'SELECT id, link, taken_at, updated_at FROM photos WHERE person_id = ? AND deleted = 0 ORDER BY rev DESC LIMIT 1', personId);
  return { own: !!own, ...(p && { id: p.id, key: p.link || p.id, at: p.taken_at || new Date(p.updated_at).toISOString(), given: p.link === GIVEN }) };
}
/** Deletes someone's picture, or with `keep` (a photo id) the ones before it. */
async function erasePicture(env, personId, rev, keep = '') {
  const old = await all(env, 'SELECT r2_key FROM photos WHERE person_id = ? AND id != ? AND deleted = 0', personId, keep);
  if (!old.length) return;
  await run(env, 'UPDATE photos SET deleted = 1, rev = ?, updated_at = ? WHERE person_id = ? AND id != ? AND deleted = 0', rev, Date.now(), personId, keep);
  await dropFiles(env, old);
}

// ---------- moments and photos ----------

function cleanMoment(b, people, e2e = false) {
  const kind = KINDS.includes(b.kind) ? b.kind : fail(400, 'Pick a kind of moment.');
  // In a private space the title carries the title, place, pin and note, encrypted together.
  const title = cleanOr(b.title, e2e, LIMITS.title, E2E_MOMENT_MAX) || fail(400, 'Give it a title.');
  const starts = typeof b.starts_at === 'string' ? b.starts_at : '';
  const m = /^(\d{4}-\d{2}-\d{2})(?:T([01]\d|2[0-3]):([0-5]\d))?$/.exec(starts);
  if (!m || !validDate(m[1])) fail(400, 'Pick a day.');
  const ends = b.ends_at ? String(b.ends_at) : null;
  if (ends && (!validDate(ends) || ends < m[1])) fail(400, 'The end day must be on or after the start.');
  let lat = e2e ? null : b.lat ?? null, lng = e2e ? null : b.lng ?? null;
  if (lat != null || lng != null) {
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) fail(400, 'That place has a bad position.');
  }
  const ids = new Set(people.map((p) => p.id));
  const withIds = [...new Set(Array.isArray(b.with) ? b.with : [])].filter((id) => ids.has(id));
  return {
    kind, title, starts_at: starts, ends_at: ends, lat, lng,
    place_name: e2e ? null : cleanText(b.place_name, LIMITS.place), note: e2e ? null : cleanText(b.note, LIMITS.note),
    sticker: STICKERS.includes(b.sticker) ? b.sticker : null, favorite: b.favorite ? 1 : 0, with: withIds,
    yearly: kind === 'milestone' && b.yearly ? 1 : 0, private: b.private && !b.parents && !b.mine ? 1 : 0, parents: b.parents && !b.mine ? 1 : 0, mine: b.mine ? 1 : 0, discreet: b.discreet ? 1 : 0,
    postponed: kind === 'plan' && b.postponed ? 1 : 0,
  };
}

const EDIT_FIELDS = ['kind', 'title', 'place_name', 'starts_at', 'ends_at', 'sticker', 'note', 'favorite', 'yearly', 'private', 'parents', 'mine', 'discreet', 'postponed'];
const FLAGS = ['favorite', 'yearly', 'private', 'parents', 'mine', 'discreet', 'postponed'];
const clip = (v) => (typeof v === 'string' && v.length > 200 && !isE2E(v) ? v.slice(0, 199) + '…' : v);
/** {field: [old, new]} for what a save changes. Who was there is compared as a set; a moved pin counts as place. */
export function diffMoment(old, m) {
  const out = {};
  for (const f of EDIT_FIELDS) {
    const flag = FLAGS.includes(f);
    const a = flag ? !!old[f] : old[f] ?? null, b = flag ? !!m[f] : m[f] ?? null;
    if (a !== b) out[f] = [clip(a), clip(b)];
  }
  if (!out.place_name && (old.lat !== m.lat || old.lng !== m.lng)) out.pin = [old.lat != null, m.lat != null];
  const w0 = (old.with_ids || '').split(',').filter(Boolean).sort().join(','), w1 = [...m.with].sort().join(',');
  if (w0 !== w1) out.with = [w0 ? w0.split(',') : [], w1 ? w1.split(',') : []];
  return out;
}
const logEdit = async (env, space, mid, person, action, changes, at, rev, id = uid()) =>
  q(env, 'INSERT INTO moment_edits (id, space_id, moment_id, person_id, action, changes, at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, space, mid, person, action, (await seal(env, 'moment_edits', { changes: JSON.stringify(changes) }, space, id)).changes, at, rev);

// ---------- one moment in several spaces ----------

// A trip can belong to a couple and to a family. Each space has its own row, with its own people, note, photos,
// comments and reactions; rows with the same moments.link are the same moment. Everything here is asked by one person
// who is in both spaces, on a device that opens both, and only about moments they can see there: nobody else learns
// which other space it is. Copying and keeping titles and days in step is done by that person's phone (store.js),
// because in a private space only phones can read them.

/** The moment behind `from` ({space, moment}) if this device may share it into `space`, with the person sharing it. */
async function shareSource(env, me, space, from) {
  if (!ID.test(from?.moment || '') || from.space === space) fail(400, 'Pick another space.');
  const person = await member(env, me, from.space);
  const m = await visibleMoment(env, from.space, person.id, from.moment);
  if (!m) fail(404, 'That moment is gone.');
  if (m.private || m.parents || m.mine) fail(403, 'Only some people can see this moment, so it stays in its space.');
  if (m.link && (await linkedTo(env, me, from.space, person, m.id)).some((l) => l.space === space)) fail(409, 'This moment is already in that space.');
  return { m, person };
}
/** Where else this person's linked moments are, for what they can open: [{id (here), space, moment (there)}]. */
async function linkedTo(env, { accountId, scope }, space, person, mid = null) {
  const rows = await all(env, `SELECT m.id, o.space_id AS space, o.id AS moment, p.id AS pid FROM moments m
    JOIN moments o ON o.link = m.link AND o.space_id != m.space_id AND o.deleted = 0
    JOIN people p ON p.space_id = o.space_id AND p.account_id = ? AND p.deleted = 0
    WHERE m.space_id = ? AND m.link IS NOT NULL AND m.deleted = 0${mid ? ' AND m.id = ?' : ''} AND ${VISIBLE}
      AND EXISTS (SELECT 1 FROM moments m WHERE m.id = o.id AND ${visibleTo('p.id')})
    ORDER BY o.space_id, o.id`, accountId, space, ...(mid ? [mid] : []), person.id, person.id);
  return rows.filter((r) => inScope(scope, r.space)).map(({ pid, ...r }) => r);
}
/** What sharing a moment would do, for each other space this device opens: whether it's there already (and which of
 *  its photos), and who of the people who were there is in that space too. */
async function shareInfo(env, me, space, person, m) {
  const mine = (await all(env, 'SELECT id, space_id FROM people WHERE account_id = ? AND space_id != ? AND deleted = 0 AND gone = 0', me.accountId, space)).filter((p) => inScope(me.scope, p.space_id));
  const there = await linkedTo(env, me, space, person, m.id);
  return Promise.all(mine.map(async (p) => {
    const at = there.find((l) => l.space === p.space_id);
    const [photos, people] = await Promise.all([
      at ? all(env, 'SELECT COALESCE(link, id) AS k FROM photos WHERE moment_id = ? AND deleted = 0', at.moment) : [],
      all(env, `SELECT h.id AS here, o.id AS there FROM moment_people mp JOIN people h ON h.id = mp.person_id JOIN people o ON o.account_id = h.account_id
        WHERE mp.moment_id = ? AND o.space_id = ? AND o.deleted = 0 AND o.gone = 0 ORDER BY o.rowid`, m.id, p.space_id),
    ]);
    return { space: p.space_id, moment: at?.moment || null, photos: photos.map((x) => x.k), with: people };
  }));
}

async function saveMoment(env, space, me, mid, b, actor = me, e2e = false, from = null) {
  if (!ID.test(mid)) fail(400, 'Bad id.');
  const people = await all(env, 'SELECT id FROM people WHERE space_id = ? AND deleted = 0', space);
  const m = cleanMoment(b, people, e2e);
  const existing = await first(env, `SELECT m.*, (SELECT group_concat(person_id) FROM moment_people WHERE moment_id = m.id) AS with_ids
    FROM moments m WHERE m.id = ?`, mid);
  await open(env, 'moments', existing);
  if (existing && existing.space_id !== space) fail(409, 'That id is taken.');
  if (existing && !existing.deleted && !(await visibleMoment(env, space, me.id, mid))) fail(404, 'No such moment.');
  // Another phone already changed this one over: nothing to do.
  if (b.reseal && existing && !existing.deleted && !!existing.e2e === e2e) return existing.rev;
  const live = existing && !existing.deleted ? existing : null;
  // Apps from before "Parents only" don't send it: what they save stays as it was.
  if (!('parents' in b) && live?.parents) { m.parents = 1; m.private = 0; }
  // Nor do ones from before journal entries send "Only me": they were given an entry as a happening, and it stays one.
  if (!('mine' in b) && live) {
    if (live.mine) { m.mine = 1; m.private = m.parents = 0; }
    if (live.kind === 'journal' && m.kind === 'happening') m.kind = 'journal';
  }
  // Only whoever wrote it could see it afterwards, and a profile on this phone has no sign-in to see it with.
  if (m.mine && !live?.mine && (live?.written_by || actor.id) !== me.id) fail(403, 'Only whoever wrote it can keep it to themselves.');
  if (m.parents && !live?.parents) {
    // It's seen by whoever wrote it and the people they share a kid with, so it has to be one of theirs.
    const by = live?.written_by || actor.id;
    const share = [me.id, ...(await all(env, SHARE_A_KID, me.id)).map((r) => r.person_id)];
    if (!share.includes(by) || !(await first(env, 'SELECT 1 FROM guardians WHERE person_id = ?', me.id))) fail(403, 'Only parents can mark a moment “Parents only”, and only one a parent logged.');
  }
  // You can't hide a moment from yourself: whoever makes it private stays on it.
  if (m.private && !m.with.includes(me.id) && (existing?.written_by || me.id) !== me.id) m.with.push(me.id);
  // Re-saving a moment locked (or unlocked) for a private space changing over isn't an edit: no history line.
  const reseal = !!b.reseal && existing && !existing.deleted && !!existing.e2e !== e2e;
  const changes = existing && !existing.deleted ? diffMoment(existing, m) : null;
  if (changes && !Object.keys(changes).length) return existing.rev; // nothing changed: no rev, no log line
  if (!existing || existing.deleted) await momentRoom(env, space, 1);
  const rev = await bump(env, space);
  const now = Date.now();
  // Shared from another space: both rows get the link, and that space's history says it was shared (not where to).
  const link = from ? from.m.link || uid() : null;
  const fromRev = from ? await bump(env, from.m.space_id) : 0;
  const t = await seal(env, 'moments', m, space, mid);
  // "Only me" keeps no history of its own words. Once it's shared, the history starts there: what it said before isn't
  // for the others.
  const kept = m.mine && live?.mine, opened = live?.mine && !m.mine;
  await env.DB.batch([
    ...(opened ? [q(env, 'DELETE FROM moment_edits WHERE moment_id = ?', mid)] : []),
    ...(reseal || kept ? [] : [await logEdit(env, space, mid, actor.id, changes ? 'edited' : 'created', opened ? { mine: [true, false] } : changes || {}, now, rev)]),
    q(env, `INSERT INTO moments (id, space_id, kind, title, place_name, lat, lng, starts_at, ends_at, sticker, note, favorite, yearly, private, parents, mine, discreet, postponed, written_by, e2e, rev, updated_at, deleted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, title = excluded.title, place_name = excluded.place_name, lat = excluded.lat,
        lng = excluded.lng, starts_at = excluded.starts_at, ends_at = excluded.ends_at, sticker = excluded.sticker, note = excluded.note,
        favorite = excluded.favorite, yearly = excluded.yearly, private = excluded.private, parents = excluded.parents, mine = excluded.mine, discreet = excluded.discreet, postponed = excluded.postponed, e2e = excluded.e2e, rev = excluded.rev, updated_at = excluded.updated_at, deleted = 0`,
    mid, space, m.kind, t.title, t.place_name, t.lat, t.lng, m.starts_at, m.ends_at, m.sticker, t.note, m.favorite, m.yearly, m.private, m.parents, m.mine, m.discreet, m.postponed, existing?.written_by || actor.id, e2e ? 1 : 0, rev, now),
    q(env, 'DELETE FROM moment_people WHERE moment_id = ?', mid),
    ...m.with.map((p) => q(env, 'INSERT INTO moment_people (moment_id, person_id) VALUES (?, ?)', mid, p)),
    // Who can see it may have changed: send its photos and comments again so phones add or drop them.
    ...(changes && (changes.private || changes.parents || changes.mine || changes.with) ? [
      q(env, 'UPDATE photos SET rev = ? WHERE moment_id = ?', rev, mid),
      q(env, 'UPDATE comments SET rev = ? WHERE moment_id = ?', rev, mid),
      q(env, `UPDATE reactions SET rev = ? WHERE ${ON_MOMENT}`, rev, mid, mid),
    ] : []),
    ...(from ? [
      q(env, 'UPDATE moments SET link = ?, crossed = 1 WHERE id = ?', link, mid),
      q(env, 'UPDATE moments SET link = ? WHERE id = ? AND link IS NULL', link, from.m.id),
      await logEdit(env, from.m.space_id, from.m.id, from.person.id, 'shared', {}, now, fromRev),
    ] : []),
  ]);
  if (from) from.rev = fromRev;
  return rev;
}

/** Refuses (413) when `adding` more moments would take the space past its cap. */
async function momentRoom(env, space, adding) {
  const n = (await first(env, 'SELECT COUNT(*) AS n FROM moments WHERE space_id = ? AND deleted = 0', space)).n;
  if (n + adding > QUOTA.momentsPerSpace) {
    fail(413, adding === 1 ? `This space holds up to ${n0(QUOTA.momentsPerSpace)} moments. Delete some to add more.`
      : `This import would take the space past ${n0(QUOTA.momentsPerSpace)} moments (it has ${n0(n)}). Nothing was imported; import fewer at a time.`);
  }
}

/** SQL for the reactions on a moment and on its comments. Takes the moment's id twice. */
const ON_MOMENT = "(target = ? OR kind = 'comment' AND target IN (SELECT id FROM comments WHERE moment_id = ?))";

async function deleteMoment(env, space, me, mid) {
  const m = await visibleMoment(env, space, me.id, mid);
  if (!m) return null;
  const rev = await bump(env, space);
  const photos = await all(env, 'SELECT r2_key, video FROM photos WHERE moment_id = ? AND post_id IS NULL AND deleted = 0 AND r2_key IS NOT NULL', mid);
  await env.DB.batch([
    // Photos that are also on the wall stay there.
    q(env, "UPDATE photos SET moment_id = '', pos = NULL, rev = ?, updated_at = ? WHERE moment_id = ? AND post_id IS NOT NULL AND deleted = 0", rev, Date.now(), mid),
    q(env, 'UPDATE posts SET moment_id = NULL, rev = ?, updated_at = ? WHERE space_id = ? AND moment_id = ?', rev, Date.now(), space, mid),
    q(env, `UPDATE reactions SET deleted = 1, rev = ?, updated_at = ? WHERE ${ON_MOMENT} AND deleted = 0`, rev, Date.now(), mid, mid),
    q(env, 'UPDATE moments SET deleted = 1, rev = ?, updated_at = ? WHERE id = ?', rev, Date.now(), mid),
    q(env, 'DELETE FROM seen WHERE space_id = ? AND target = ?', space, mid),
    q(env, 'UPDATE photos SET deleted = 1, rev = ?, updated_at = ? WHERE moment_id = ? AND deleted = 0', rev, Date.now(), mid),
    q(env, 'UPDATE comments SET deleted = 1, rev = ?, updated_at = ? WHERE moment_id = ? AND deleted = 0', rev, Date.now(), mid),
  ]);
  await dropFiles(env, photos);
  return rev;
}

const POST_PHOTOS = 6;
const VIDEO = { part: 4e6, parts: 12, ms: 61e3 };
const partKey = (space, id, i) => `s/${space}/${id}-v${i}`;
/** Deletes the stored files of these photos: both sizes, and for a video its pieces. Rows need r2_key and video. */
async function dropFiles(env, photos) {
  const keys = photos.filter((p) => p.r2_key).flatMap((p) => [p.r2_key, p.r2_key.replace(/\.jpg$/, '-t.jpg'),
    ...Array.from({ length: p.video || 0 }, (_, i) => p.r2_key.replace(/\.jpg$/, `-v${i}`))]);
  for (let i = 0; i < keys.length; i += 1000) await env.PHOTOS.delete(keys.slice(i, i + 1000)); // R2 takes 1000 at a time
}
/** Bytes a space stores, with the pieces of videos on their way. */
const usedBytes = async (env, space) => (await first(env, `SELECT (SELECT COALESCE(SUM(bytes), 0) FROM photos WHERE space_id = ?1 AND deleted = 0 AND r2_key IS NOT NULL)
  + (SELECT COALESCE(SUM(bytes), 0) FROM video_parts WHERE space_id = ?1) AS b`, space)).b;
const FULL = () => `This space is out of storage (${Math.round(QUOTA.bytesPerSpace / 1e9)} GB). Delete some photos or videos to add more.`;
/**
 * One piece of a video, sent before its photo (savePhoto), which then says how many there are. Pieces keep every
 * request small, so a dropped connection costs one piece and the worker never holds a whole clip.
 */
async function saveVideoPart(env, space, me, request, id, i, e2e) {
  if (!ID.test(id) || !(Number.isInteger(i) && i >= 0 && i < VIDEO.parts)) fail(400, 'Bad id.');
  if (e2e !== (request.headers.get('content-type') === 'application/octet-stream')) fail(409, e2e ? PRIVATE_NOW : NOT_PRIVATE);
  const max = VIDEO.part + 64; // encrypted ones are a little longer
  if (Number(request.headers.get('content-length') || 0) > max) fail(413, 'That piece is too big.');
  const old = await first(env, 'SELECT space_id, moment_id, post_id, e2e, video, deleted FROM photos WHERE id = ?', id);
  if (old && old.space_id !== space) fail(409, 'That id is taken.');
  const live = old && !old.deleted;
  if (live && !old.video) fail(409, 'That id is taken.');
  if (live && !!old.e2e === e2e) return; // it's all here already: the answer to the last try got lost
  // What's left is a new video, or one changing over for a private space.
  if (live && !old.post_id && !(await visibleMoment(env, space, me.id, old.moment_id))) fail(404, 'That moment is gone.');
  const other = await first(env, 'SELECT 1 FROM video_parts WHERE photo_id = ? AND space_id != ?', id, space);
  if (other) fail(409, 'That id is taken.');
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > max) fail(413, 'That piece is too big.');
  if (!e2e && i === 0 && !sniffMp4(new Uint8Array(buf))) fail(400, 'Send an MP4 video.');
  if (!live) {
    if (await usedBytes(env, space) + buf.byteLength > QUOTA.bytesPerSpace) fail(413, FULL());
    await rateLimit(env, `video:${me.account_id || me.id}`, QUOTA.videoPartsPerHour, 'That\u2019s a lot of videos at once. The rest will upload in a while.');
  }
  // The row first: if storing fails halfway, the clean-up still knows of the piece.
  await run(env, `INSERT INTO video_parts (photo_id, i, space_id, bytes, e2e, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(photo_id, i) DO UPDATE SET bytes = excluded.bytes, e2e = excluded.e2e, at = excluded.at`, id, i, space, buf.byteLength, e2e ? 1 : 0, Date.now());
  const { data, meta } = await sealBytes(env, buf, space, `${id}-v${i}`);
  await env.PHOTOS.put(partKey(space, id, i), data, { httpMetadata: { contentType: 'application/octet-stream' }, customMetadata: meta });
}
/** Hourly: pieces of videos that were never finished go after two days. */
export async function cleanVideoParts(env, now = Date.now()) {
  const old = await all(env, `SELECT v.photo_id, v.i, v.space_id, EXISTS (SELECT 1 FROM photos p WHERE p.id = v.photo_id AND p.deleted = 0) AS live
    FROM video_parts v WHERE v.at < ? LIMIT 500`, now - 2 * 86400e3);
  const gone = old.filter((v) => !v.live).map((v) => partKey(v.space_id, v.photo_id, v.i));
  if (gone.length) await env.PHOTOS.delete(gone);
  for (let i = 0; i < old.length; i += 80) await env.DB.batch(old.slice(i, i + 80).map((v) => q(env, 'DELETE FROM video_parts WHERE photo_id = ? AND i = ?', v.photo_id, v.i)));
}
const PHOTO_TYPES = ['image/jpeg', 'image/webp', 'image/png'];
async function savePhoto(env, space, me, request, actor = me, e2e = false, device = null) {
  // Photos are sniffed, never trusted by their label: what is stored (and served back) is the type the bytes are.
  // Private spaces send ciphertext, which is stored and served as application/octet-stream.
  if (Number(request.headers.get('content-length') || 0) > 6e6) fail(413, 'That photo is too big.');
  const form = await request.formData();
  const id = String(form.get('id') || ''), moment = String(form.get('moment_id') || ''), post = String(form.get('post_id') || '');
  const whose = String(form.get('person_id') || ''); // a profile picture
  let own = null; // for one: whether it's only for this space
  if (!ID.test(id) || !(whose ? ID.test(whose) && !moment && !post : ID.test(moment) || (!moment && ID.test(post)))) fail(400, 'Bad id.');
  const full = form.get('full'), thumb = form.get('thumb');
  for (const [f, max] of [[full, 5e6], [thumb, 8e5]]) {
    if (f && typeof f !== 'string' && e2e !== (f.type === 'application/octet-stream')) fail(409, e2e ? PRIVATE_NOW : NOT_PRIVATE);
    if (!f || typeof f === 'string' || !(e2e || PHOTO_TYPES.includes(f.type)) || f.size > max) fail(400, 'Send a JPEG, WebP or PNG photo, shrunk first.');
  }
  if (moment && !(await visibleMoment(env, space, me.id, moment))) fail(404, 'That moment is gone.');
  const existing = await first(env, 'SELECT space_id, e2e, deleted, moment_id, post_id, person_id, video FROM photos WHERE id = ?', id);
  if (existing && existing.space_id !== space) fail(409, 'That id is taken.');
  // A picture's id only ever holds that person's picture: nobody writes over it as a photo of something else.
  if (existing && (existing.person_id || '') !== whose) fail(403, 'That id is taken.');
  if (whose) {
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', whose, space);
    if (!p) fail(404, 'No such person.');
    if (form.get('reseal')) { // changing over for a private space: anyone's phone does it, but only for the picture there now
      if (!existing || existing.deleted) fail(404, 'That picture is gone.');
    } else {
      if (!p.account_id && !p.local) fail(403, `${p.display_name} can pick a picture once they join.`);
      if (!(await mayPicture(env, space, me, p))) fail(403, pictureNo(p));
      own = p.id !== me.id ? p.picture_own : form.get('only_here') || !(await opensAll(env, device)) ? 1 : 0;
      if (form.get('copy')) { // the usual one, brought from another space: never over one of this space's own, or a newer one
        const now = await myPicture(env, p.id, p.picture_own);
        if (p.id !== me.id || own || now.own || (now.id && !now.given && (now.key === form.get('link') || now.at > String(form.get('taken_at'))))) return (await first(env, 'SELECT rev FROM spaces WHERE id = ?', space)).rev;
      }
    }
  } else if (!moment) {
    const on = await first(env, "SELECT person_id FROM posts WHERE id = ? AND space_id = ? AND kind = 'post' AND deleted = 0", post, space);
    if (!on) fail(404, 'That post is gone.');
    // Only whoever wrote a post adds photos to it; changing one over for a private space is open to anyone.
    if (on.person_id !== actor.id && !(form.get('reseal') && existing?.post_id === post)) fail(403, 'Only the person who wrote a post can add photos to it.');
    const n = await first(env, 'SELECT COUNT(*) AS n FROM photos WHERE post_id = ? AND id != ? AND deleted = 0', post, id);
    if (n.n >= POST_PHOTOS) fail(400, `A post holds up to ${POST_PHOTOS} photos.`);
  }
  const live = existing && !existing.deleted;
  if ((form.get('reseal') || existing?.video) && live && !!existing.e2e === e2e) return (await first(env, 'SELECT rev FROM spaces WHERE id = ?', space)).rev;
  // A video: its pieces came first (saveVideoPart), and this makes them a photo.
  const video = Number(form.get('video')) || null, ms = Math.round(Number(form.get('duration'))) || 0;
  let clip = 0;
  if (live && (existing.video || null) !== video) fail(400, existing.video ? 'Update Heartmap to change this video over.' : 'That id is taken.');
  if (video) {
    if (whose || !Number.isInteger(video) || video < 1 || video > VIDEO.parts || ms < 1 || ms > VIDEO.ms) fail(400, 'Videos can be up to a minute long.');
    const got = await first(env, 'SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM video_parts WHERE photo_id = ? AND space_id = ? AND i < ? AND e2e = ?', id, space, video, e2e ? 1 : 0);
    if (got.n !== video) fail(412, 'Part of the video is missing. Try again.');
    clip = got.b;
  }
  const fullBuf = await full.arrayBuffer(), thumbBuf = await thumb.arrayBuffer();
  const types = e2e ? ['application/octet-stream', 'application/octet-stream'] : [sniffImage(new Uint8Array(fullBuf)), sniffImage(new Uint8Array(thumbBuf))];
  if (!types[0] || !types[1]) fail(400, 'Send a JPEG, WebP or PNG photo, shrunk first.');
  const bytes = full.size + thumb.size + clip;
  // A new photo (not one changing over for a private space) counts against the hourly limit and the space's storage.
  if (!existing || existing.deleted) {
    const used = await first(env, 'SELECT COUNT(*) AS n FROM photos WHERE space_id = ? AND deleted = 0 AND r2_key IS NOT NULL', space);
    if (used.n >= QUOTA.photosPerSpace) fail(403, `This space holds up to ${n0(QUOTA.photosPerSpace)} photos. Delete some to add more.`);
    if (await usedBytes(env, space) + full.size + thumb.size > QUOTA.bytesPerSpace) fail(413, FULL());
    await rateLimit(env, `photo:${me.account_id || me.id}`, QUOTA.photosPerHour, 'That\u2019s a lot of photos at once. The rest will upload in a while.');
  }
  const key = `s/${space}/${id}.jpg`;
  const f = await sealBytes(env, fullBuf, space, id), t = await sealBytes(env, thumbBuf, space, id);
  await env.PHOTOS.put(key, f.data, { httpMetadata: { contentType: types[0] }, customMetadata: f.meta });
  await env.PHOTOS.put(key.replace(/\.jpg$/, '-t.jpg'), t.data, { httpMetadata: { contentType: types[1] }, customMetadata: t.meta });
  const int = (k) => Math.max(0, Math.min(20000, parseInt(form.get(k), 10) || 0)) || null;
  const link = whose && whose !== me.id ? GIVEN : ID.test(form.get('link') || '') ? form.get('link') : null; // the photo it was copied from, in another space
  const taken = whose && !form.get('copy') ? new Date().toISOString() : String(form.get('taken_at') || '').slice(0, 25) || null; // a picture: when it was set
  const rev = await bump(env, space);
  await env.DB.batch([
    q(env, `INSERT INTO photos (id, space_id, moment_id, post_id, person_id, r2_key, width, height, taken_at, link, sealed, e2e, bytes, video, duration, rev, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(id) DO UPDATE SET moment_id = CASE WHEN excluded.moment_id = '' THEN photos.moment_id ELSE excluded.moment_id END, sealed = excluded.sealed, e2e = excluded.e2e, bytes = excluded.bytes, video = excluded.video, duration = excluded.duration, rev = excluded.rev, updated_at = excluded.updated_at, deleted = 0`,
    id, space, moment, moment || whose ? null : post, whose || null, key, int('width'), int('height'), taken, link, f.meta ? 2 : 0, e2e ? 1 : 0, bytes, video, video ? ms : null, rev, Date.now()),
    ...(video ? [q(env, 'DELETE FROM video_parts WHERE photo_id = ? AND i < ?', id, video)] : []),
    ...(existing || !moment ? [] : [await logEdit(env, space, moment, actor.id, 'photo_added', video ? { video: true } : {}, Date.now(), rev)]),
    ...(whose ? [q(env, 'UPDATE people SET picture_own = COALESCE(?, picture_own), rev = ?, updated_at = ? WHERE id = ?', own, rev, Date.now(), whose)] : []),
  ]);
  if (whose) await erasePicture(env, whose, rev, id);
  return rev;
}

/** What this person has looked at since `since` (0: everything), for their own devices only. `now` is what to ask with next time. */
async function seenBy(env, me, since) {
  const now = Date.now();
  // The first app that asks starts it off: a wall full of old posts shouldn't turn up as new.
  if (me.seen_from == null) await run(env, 'UPDATE people SET seen_from = ? WHERE id = ? AND seen_from IS NULL', now, me.id);
  const from = me.seen_from ?? (await first(env, 'SELECT seen_from FROM people WHERE id = ?', me.id)).seen_from;
  // Asked again from a little earlier, in case one was still being written.
  return { from, now: now - 5000, rows: await all(env, 'SELECT target, at FROM seen WHERE person_id = ? AND updated_at >= ?', me.id, since) };
}
const SEEN_MAX = 200;
/** PUT /seen { items: [{ target, at }] }. Nobody else is told, so nothing is poked: other devices of theirs hear at their next sync. */
async function saveSeen(env, space, person, b) {
  const now = Date.now(), items = Array.isArray(b.items) ? b.items.slice(0, SEEN_MAX) : [];
  const ok = items.filter((i) => i && typeof i.target === 'string' && (ID.test(i.target) || /^q:\d{4}-\d\d-\d\d$/.test(i.target)) && Number.isSafeInteger(i.at) && i.at >= 0);
  const n = await first(env, 'SELECT COUNT(*) AS n FROM seen WHERE person_id = ?', person.id);
  if (n.n + ok.length > QUOTA.seenPerPerson) fail(413, 'That is more than Heartmap keeps track of.');
  // A phone that was offline must not undo what another one has seen since; 0 is someone keeping it as new.
  if (ok.length) await env.DB.batch(ok.map((i) => q(env, `INSERT INTO seen (person_id, target, space_id, at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(person_id, target) DO UPDATE SET at = CASE WHEN excluded.at = 0 THEN 0 ELSE MAX(at, excluded.at) END, updated_at = excluded.updated_at`, person.id, i.target, space, Math.min(i.at, now), now)));
  return json({ ok: true });
}

async function syncSince(env, space, since, me, { device = '', e2eClient = true, who = null, journals = false, seen = null } = {}) {
  const live = since > 0 ? '' : ' AND deleted = 0';
  const pid = me.id;
  const s = await first(env, 'SELECT id, name, shape, family, long_distance, remove_rule, e2e, key_check, e2e_ready, rev, created_at FROM spaces WHERE id = ?', space);
  const [votes, keyRequests, myKey, left] = await Promise.all([
    all(env, 'SELECT voter, want, at FROM privacy_votes WHERE space_id = ? AND at > ? ORDER BY at', space, Date.now() - VOTE_TTL_PRIVACY),
    s.e2e ? all(env, `SELECT id, person_id AS person, label, pub, created_at FROM key_requests WHERE space_id = ? AND status = 'pending'
      AND device_id != ? AND created_at > ? ORDER BY created_at`, space, device, Date.now() - 7 * 86400e3) : [],
    first(env, "SELECT pub, wrapped FROM key_requests WHERE space_id = ? AND device_id = ? AND status = 'approved' ORDER BY created_at DESC LIMIT 1", space, device),
    // Rows still to change over after Private was turned on (or off): each phone does the ones it can see.
    first(env, `SELECT (SELECT COUNT(*) FROM moments WHERE space_id = ?1 AND deleted = 0 AND e2e != ?2)
      + (SELECT COUNT(*) FROM comments WHERE space_id = ?1 AND deleted = 0 AND e2e != ?2)
      + (SELECT COUNT(*) FROM notes WHERE space_id = ?1 AND deleted = 0 AND e2e != ?2)
      + (SELECT COUNT(*) FROM posts WHERE space_id = ?1 AND deleted = 0 AND e2e != ?2)
      + (SELECT COUNT(*) FROM photos WHERE space_id = ?1 AND deleted = 0 AND r2_key IS NOT NULL AND e2e != ?2) AS n`, space, s.e2e),
  ]);
  const [admins, creator, removals, requests] = await Promise.all([adminsOf(env, space), creatorOf(env, space), openRemovals(env, space, pid),
    all(env, `SELECT id, person_id AS person, kind, label, check_code AS "check", pub, created_at, expires_at FROM join_requests
      WHERE space_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at`, space, Date.now())]);
  const runs = admins.some((a) => a.id === pid);
  const [kids, sets, parents, share] = await Promise.all([kidsOf(env, space, me), picturesOf(env, space, me),
    all(env, 'SELECT g.kid_id, g.person_id FROM guardians g JOIN people p ON p.id = g.person_id WHERE g.space_id = ? AND p.deleted = 0 AND p.gone = 0 ORDER BY g.at', space),
    all(env, 'SELECT DISTINCT gb.person_id FROM guardians ga JOIN guardians gb ON gb.kid_id = ga.kid_id WHERE ga.person_id = ? ORDER BY gb.person_id', pid)]);
  const kidIds = new Set((await all(env, 'SELECT id FROM people WHERE space_id = ? AND kid = 1 AND deleted = 0', space)).map((k) => k.id));
  // Pictures an admin hid: whoever runs the space hears of all of them, anyone else only of ones they set.
  const hiddenPics = (await all(env, 'SELECT id FROM people WHERE space_id = ? AND picture_hidden = 1 AND deleted = 0 AND gone = 0', space)).map((p) => p.id);
  // A comment that's gone still comes along, without its words, while it holds up replies (unless what it's on is gone too).
  const liveComment = (on) => (since > 0 ? '' : ` AND (c.deleted = 0 OR EXISTS (SELECT 1 FROM comments k WHERE k.parent_id = c.id) AND ${on})`);
  const [people, moments, photos, edits, comments, notes, posts, postPhotos, pictures, postComments, reactions, hides, reports] = await Promise.all([
    all(env, `SELECT id, display_name, color, account_id IS NOT NULL AS joined, local, gone, timezone, home_name, home_lat, home_lng, relation, birthday, birth_year, kid, rev, deleted,
      (SELECT id FROM photos WHERE person_id = people.id AND deleted = 0 ORDER BY rev DESC LIMIT 1) AS picture FROM people WHERE space_id = ? AND rev > ?${live}`, space, since),
    all(env, `SELECT m.id, m.kind, m.title, m.place_name, m.lat, m.lng, m.starts_at, m.ends_at, m.sticker, m.note, m.favorite, m.yearly, m.private, m.parents, m.mine, m.discreet, m.postponed, m.written_by, m.crossed, m.import_batch, m.rev, m.updated_at, m.deleted,
      ${VISIBLE} AS vis, (SELECT group_concat(person_id) FROM moment_people WHERE moment_id = m.id) AS with_ids FROM moments m WHERE m.space_id = ? AND m.rev > ?${live.replace('deleted', 'm.deleted')}`, pid, pid, space, since),
    all(env, `SELECT p.id, p.moment_id, p.r2_key IS NOT NULL AS stored, p.url, p.width, p.height, p.taken_at, p.pos, p.discreet, p.e2e, p.post_id, p.link, p.video, p.duration, p.rev, p.deleted, ${VISIBLE} AS vis
      FROM photos p JOIN moments m ON m.id = p.moment_id WHERE p.space_id = ? AND p.rev > ?${live.replace('deleted', 'p.deleted')}`, pid, pid, space, since),
    all(env, `SELECT e.id, e.moment_id, e.person_id, e.action, e.changes, e.at, e.rev FROM moment_edits e JOIN moments m ON m.id = e.moment_id
      WHERE e.space_id = ? AND e.rev > ? AND ${VISIBLE} ORDER BY e.at`, space, since, pid, pid),
    all(env, `SELECT c.id, c.moment_id, c.person_id, c.parent_id, c.body, c.created_at, c.edited, c.rev, c.deleted, ${VISIBLE} AS vis
      FROM comments c JOIN moments m ON m.id = c.moment_id WHERE c.space_id = ? AND c.rev > ?${liveComment('EXISTS (SELECT 1 FROM moments WHERE id = c.moment_id AND deleted = 0)')}`, pid, pid, space, since),
    // Gift ideas go only to whoever wrote them, and for a kid to their parents (not even as deletions to anyone else).
    all(env, `SELECT id, about, author, kind, label, body, done, shared, created_at, rev, updated_at, deleted FROM notes
      WHERE space_id = ? AND rev > ? AND (kind = 'thing' OR ${GIFT})${live}`, space, since, pid, pid),
    all(env, `SELECT id, person_id, kind, body, day, q, moment_id, created_at, edited, crossed, rev, deleted FROM posts WHERE space_id = ? AND rev > ?${live}`, space, since),
    // The wall's own photos and comments, apart from the moments' ones: older apps don't know them.
    all(env, `SELECT id, moment_id, post_id, r2_key IS NOT NULL AS stored, width, height, taken_at, pos, discreet, e2e, video, duration, rev, deleted FROM photos WHERE space_id = ? AND rev > ? AND post_id IS NOT NULL${live}`, space, since),
    all(env, `SELECT id, moment_id, person_id, r2_key IS NOT NULL AS stored, width, height, e2e, rev, deleted FROM photos WHERE space_id = ? AND rev > ? AND person_id IS NOT NULL${live}`, space, since),
    all(env, `SELECT c.id, c.post_id, c.person_id, c.parent_id, c.body, c.created_at, c.edited, c.rev, c.deleted FROM comments c WHERE c.space_id = ? AND c.rev > ? AND c.post_id IS NOT NULL${liveComment('EXISTS (SELECT 1 FROM posts WHERE id = c.post_id AND deleted = 0)')}`, space, since),
    all(env, `SELECT r.target, r.kind, r.person_id AS person, r.emoji, r.deleted FROM reactions r LEFT JOIN comments c ON r.kind = 'comment' AND c.id = r.target
      LEFT JOIN moments m ON m.id = CASE r.kind WHEN 'moment' THEN r.target WHEN 'comment' THEN c.moment_id END
      WHERE r.space_id = ? AND r.rev > ? AND (r.kind = 'post' OR c.post_id IS NOT NULL OR m.id IS NOT NULL AND ${VISIBLE})${live.replace('deleted', 'r.deleted')}`, space, since, pid, pid),
    all(env, 'SELECT kind, target FROM hides WHERE space_id = ? AND person_id = ?', space, pid),
    // Who reported something isn't said, not even to whoever runs the space.
    runs ? all(env, `SELECT r.kind, r.target, COUNT(*) AS n FROM reports r LEFT JOIN posts p ON p.id = r.target LEFT JOIN comments c ON c.id = r.target
      WHERE r.space_id = ? AND COALESCE(p.person_id, c.person_id) != ? GROUP BY r.kind, r.target ORDER BY MIN(r.at)`, space, pid) : [],
  ]);
  await Promise.all([openAll(env, 'people', people, space), openAll(env, 'moments', moments, space), openAll(env, 'moment_edits', edits, space),
    openAll(env, 'comments', comments, space), openAll(env, 'notes', notes, space), openAll(env, 'posts', posts, space), openAll(env, 'comments', postComments, space)]);
  if (!e2eClient) {
    for (const m of moments) if (isE2E(m.title)) m.title = LOCKED;
    for (const c of comments) if (isE2E(c.body)) c.body = LOCKED;
    for (const n of notes) if (isE2E(n.body)) n.body = LOCKED;
    for (const e of edits) if (e.changes?.includes('e2e1:')) e.changes = '{}';
  }
  // Apps from before journal entries can't draw one: to them it's a happening.
  if (!journals) for (const m of moments) if (m.kind === 'journal') m.kind = 'happening';
  const hiddenFrom = (id) => !sets.includes(id) && hiddenPics.includes(id); // whoever sets it still sees it
  // A moment this person can't see goes out as deleted (it may have just been made private), with its photos and comments.
  const hidden = (rows) => rows.map((r) => (r.vis ? r : { id: r.id, moment_id: r.moment_id, rev: r.rev, deleted: 1, vis: 0 }))
    .filter((r) => r.vis || since > 0).map(({ vis, ...r }) => r);
  const known = who && posts.some((p) => p.crossed) ? await postsOnMyWalls(env, who, space) : new Set();
  return {
    rev: s.rev, space: { id: s.id, name: s.name, shape: s.shape, family: !!s.family, long_distance: !!s.long_distance, remove_rule: s.remove_rule, creator: creator?.id || null, admins: admins.map((p) => p.id), created_at: s.created_at,
      e2e: !!s.e2e, key_check: s.key_check || null, e2e_ready: s.e2e_ready || null, votes, unconverted: left.n },
    key_requests: keyRequests, my_key: myKey || null,
    // `view` changes when what this person can see does: the app then fetches everything again, so what they can no
    // longer see leaves their device too.
    // An app that just learned about journal entries fetches again too: it may have been given some as happenings.
    view: (journals ? 'j' : '') + (kids.length || share.length ? JSON.stringify([0, kids, share.map((r) => r.person_id)]) : ''),
    // pictures: whose profile picture this person sets. The whole list each time.
    kids, pictures: sets, pictures_hidden: hiddenPics.filter((id) => runs || sets.includes(id)), removals, hides, reports, quiet: !!me.quiet, nick: await openNick(env, space, pid, me.nick), taps: await openTaps(env, space, pid, me.taps),
    // Moments that are also in another space this device opens. The whole list each time, like hides.
    links: who ? await linkedTo(env, who, space, me) : [],
    post_links: who ? await linkedPosts(env, who, space, me) : [],
    ...(seen != null && { seen: await seenBy(env, me, seen) }),
    posts: posts.map(({ crossed, ...p }) => ({ ...p, ...(crossed && !known.has(p.id) && { crossed: true }), edited: !!p.edited, deleted: !!p.deleted })),
    post_photos: postPhotos.map((p) => ({ ...p, stored: !!p.stored, discreet: !!p.discreet, e2e: !!p.e2e, deleted: !!p.deleted })),
    person_photos: pictures.filter((p) => since > 0 || !hiddenFrom(p.person_id)).map((p) => (hiddenFrom(p.person_id) ? { ...p, deleted: 1 } : p)).map((p) => ({ ...p, stored: !!p.stored, e2e: !!p.e2e, deleted: !!p.deleted })),
    post_comments: postComments.map((c) => ({ ...c, ...(c.deleted && { body: '' }), edited: !!c.edited, deleted: !!c.deleted })),
    reactions: reactions.map((r) => ({ ...r, deleted: !!r.deleted })),
    // `parents` stays on someone who has joined since: their gift ideas, and "Parents only", still go by it.
    people: people.map(({ kid, ...p }) => {
      const theirs = parents.filter((g) => g.kid_id === p.id).map((g) => g.person_id);
      return { ...p, picture: hiddenFrom(p.id) ? null : p.picture, joined: !!p.joined, local: !!p.local, gone: !!p.gone, deleted: !!p.deleted, ...(kid && { kid: true }), ...((kid || theirs.length) && { parents: theirs }) };
    }),
    moments: hidden(moments).map(({ with_ids, crossed, ...m }) => ({ ...m, ...(crossed && { crossed: true }), private: !!m.private, parents: !!m.parents, mine: !!m.mine, favorite: !!m.favorite, yearly: !!m.yearly, discreet: !!m.discreet, postponed: !!m.postponed, deleted: !!m.deleted, with: (with_ids || '').split(',').filter(Boolean) })),
    photos: hidden(photos).map((p) => ({ ...p, stored: !!p.stored, discreet: !!p.discreet, e2e: !!p.e2e, deleted: !!p.deleted })),
    requests: requests.filter((r) => !kidIds.has(r.person) || kids.includes(r.person)),
    edits: edits.map((e) => ({ ...e, changes: JSON.parse(e.changes || '{}') })),
    comments: hidden(comments).map((c) => ({ ...c, ...(c.deleted && { body: '' }), edited: !!c.edited, deleted: !!c.deleted })),
    notes: notes.map((n) => ({ ...n, done: !!n.done, shared: !!n.shared, deleted: !!n.deleted })),
  };
}

// ---------- import and export ----------

/** What's already here, as this person knows it: a moment they can't see isn't mentioned by calling theirs a duplicate. */
async function existingKeys(env, space, me) {
  const rows = await all(env, `SELECT m.id, m.kind, m.note, m.starts_at, m.title, m.place_name, (SELECT group_concat(person_id) FROM moment_people WHERE moment_id = m.id) AS with_ids
    FROM moments m WHERE m.space_id = ? AND m.deleted = 0 AND ${VISIBLE}`, space, me.id, me.id);
  await openAll(env, 'moments', rows, space);
  return new Set(rows.map((r) => dedupeKey(r.starts_at.slice(0, 10), r.place_name, (r.with_ids || '').split(',').filter(Boolean).sort(), r)));
}

async function importFile(env, space, me, accountId, data, dry) {
  const checked = checkFile(data);
  const people = await all(env, 'SELECT id, display_name FROM people WHERE space_id = ? AND deleted = 0', space);
  const known = await openAll(env, 'notes', await all(env, "SELECT id, kind, about, body FROM notes WHERE space_id = ? AND deleted = 0 AND (kind = 'thing' OR author = ?)", space, me.id), space);
  const plan = planImport(checked, people, await existingKeys(env, space, me), new Set(known.map((n) => noteKey(n.kind, n.about, n.body))), me.id);
  const summary = {
    found: checked.moments.length, add: plan.add.length, duplicates: plan.duplicates.length,
    matched: plan.matched.map((m) => people.find((p) => p.id === m.id)?.display_name).filter(Boolean),
    unmatched: plan.unmatched, toGeocode: plan.toGeocode.slice(0, 50), toGeocodeCount: plan.toGeocode.length,
    errors: checked.errors.slice(0, 50), errorCount: checked.errors.length, warnings: checked.warnings.slice(0, 20),
    sample: plan.add.slice(0, 5).map((m) => ({ date: m.date, kind: m.kind, title: m.title, place: m.place })),
    files: [...new Set(plan.add.flatMap((m) => m.files))],
    // Photos given as links stay on the site they came from: the app says so before importing.
    links: plan.add.reduce((n, m) => n + m.photos.length, 0),
    things: plan.addNotes.filter((n) => n.kind === 'thing').length, gifts: plan.addNotes.filter((n) => n.kind === 'gift').length,
    noteDuplicates: plan.noteDuplicates, onlyMe: plan.add.filter((m) => m.mine).length,
  };
  // Past the space's moment cap the whole import is refused (preview and commit alike), never cut short silently.
  if (plan.add.length) await momentRoom(env, space, plan.add.length);
  if (dry || !(plan.add.length + plan.addNotes.length)) return { ...summary, batch: null };
  const batch = uid();
  const rev = await bump(env, space);
  const now = Date.now();
  const stmts = [q(env, 'INSERT INTO import_batches (id, space_id, account_id, created_at, count) VALUES (?, ?, ?, ?, ?)', batch, space, accountId, now, plan.add.length + plan.addNotes.length)];
  for (const n of plan.addNotes) {
    const nid = uid();
    const t = await seal(env, 'notes', n, space, nid);
    stmts.push(q(env, `INSERT INTO notes (id, space_id, about, author, kind, label, body, done, created_at, import_batch, rev, updated_at, deleted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, nid, space, n.about, me.id, n.kind, t.label, t.body, n.done ? 1 : 0, now, batch, rev, now));
  }
  const added = [];
  for (const m of plan.add) {
    const mid = uid();
    if (m.files.length) added.push({ id: mid, files: m.files });
    const t = await seal(env, 'moments', { title: m.title, place_name: m.place, note: m.note, lat: m.lat, lng: m.lng }, space, mid);
    stmts.push(q(env, `INSERT INTO moments (id, space_id, kind, title, place_name, lat, lng, starts_at, ends_at, sticker, note, favorite, yearly, private, parents, mine, discreet, postponed, written_by, import_batch, rev, updated_at, deleted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, mid, space, m.kind, t.title, t.place_name, t.lat, t.lng,
    m.time ? `${m.date}T${m.time}` : m.date, m.endDate, m.sticker, t.note, m.favorite ? 1 : 0, m.yearly ? 1 : 0, m.private ? 1 : 0, m.parents ? 1 : 0, m.mine ? 1 : 0, m.discreet ? 1 : 0, m.postponed ? 1 : 0, me.id, batch, rev, now));
    for (const p of m.withIds) stmts.push(q(env, 'INSERT INTO moment_people (moment_id, person_id) VALUES (?, ?)', mid, p));
    for (const url of m.photos) stmts.push(q(env, 'INSERT INTO photos (id, space_id, moment_id, url, rev, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, 0)', uid(), space, mid, url, rev, now));
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  // The phone uploads the photo files for these moments next, the same way as any photo.
  return { ...summary, batch, added };
}

async function undoImport(env, space, batch) {
  const b = await first(env, 'SELECT * FROM import_batches WHERE id = ? AND space_id = ?', batch, space);
  if (!b) fail(404, 'No such import.');
  if (b.undone) return null;
  const rev = await bump(env, space);
  const now = Date.now();
  const stored = await all(env, 'SELECT r2_key, video FROM photos WHERE deleted = 0 AND r2_key IS NOT NULL AND moment_id IN (SELECT id FROM moments WHERE import_batch = ? AND space_id = ?)', batch, space);
  await dropFiles(env, stored);
  await env.DB.batch([
    q(env, 'UPDATE photos SET deleted = 1, rev = ?, updated_at = ? WHERE deleted = 0 AND moment_id IN (SELECT id FROM moments WHERE import_batch = ? AND space_id = ?)', rev, now, batch, space),
    q(env, 'UPDATE moments SET deleted = 1, rev = ?, updated_at = ? WHERE import_batch = ? AND space_id = ? AND deleted = 0', rev, now, batch, space),
    q(env, 'UPDATE notes SET deleted = 1, rev = ?, updated_at = ? WHERE import_batch = ? AND space_id = ? AND deleted = 0', rev, now, batch, space),
    q(env, 'UPDATE import_batches SET undone = 1 WHERE id = ?', batch),
  ]);
  return rev;
}

// ---------- places ----------

async function geo(url, env, accountId) {
  const qs = url.searchParams.get('q');
  const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
  let target;
  if (qs) {
    const term = qs.trim().slice(0, 160);
    if (term.length < 2) return [];
    target = `${NOMINATIM}/search?format=jsonv2&limit=6&addressdetails=0&q=${encodeURIComponent(term)}`;
  } else if (Number.isFinite(lat) && Number.isFinite(lng) && url.searchParams.has('lat')) {
    target = `${NOMINATIM}/reverse?format=jsonv2&zoom=17&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`;
  } else fail(400, 'Search for a place.');
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(target);
  let res = cache && await cache.match(key);
  if (!res) {
    await rateLimit(env, `geo:${accountId}`, QUOTA.geoPerHour, 'Place search needs a breather. Try again in a little while.');
    const r = await fetch(target, { headers: { 'User-Agent': `Heartmap/1.0 (+${env.PUBLIC_ORIGIN || 'https://heartmap.tonysapps.info'})`, 'Accept-Language': 'en' } });
    if (!r.ok) fail(502, 'Place search is busy, try again in a moment.');
    res = new Response(await r.text(), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=604800' } });
    if (cache) await cache.put(key, res.clone());
  }
  const data = await res.json();
  const list = Array.isArray(data) ? data : data && !data.error ? [data] : [];
  return list.map((p) => {
    const parts = String(p.display_name || '').split(', ');
    const name = p.name || parts[0] || 'Pinned place';
    return { name, label: parts.filter((x) => x !== name).slice(0, 3).join(', '), lat: Number(p.lat), lng: Number(p.lon) };
  }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

// ---------- Sign in with Apple (src/apple.js) ----------

const APPLE_TICKET_TTL = 86400e3;
const appleAad = (subHash) => `apple:${subHash}`;

/** Who Apple says is asking: { subHash, client, code }. The nonce ties Apple's answer to the device that asked for it. */
async function applePerson(request, env, b) {
  await rateLimit(env, `apple:${await netKey(request)}`, QUOTA.applePerHour, 'Too many tries from this network. Try again in an hour.');
  const kind = b.client === 'web' ? 'web' : 'app', client = APPLE_CLIENTS[kind];
  if (!appleReady(env)[kind]) fail(409, "Sign in with Apple isn't ready yet. Use a code for now.");
  const no = 'Apple didn\u2019t confirm that. Try again.';
  if (typeof b.nonce !== 'string' || b.nonce.length < 20 || b.nonce.length > 100 || typeof b.code !== 'string' || !b.code || b.code.length > 2000) fail(400, no);
  const who = await openToken(b.id_token, [client]).catch((e) => { console.error(`apple keys: ${e?.message}`); fail(503, "Apple isn't answering. Try again in a minute."); });
  if (!who?.sub || !who.exp || who.nonce !== await sha256(b.nonce)) fail(401, no);
  return { sub: who.sub, subHash: await sha256(`heartmap-apple:${who.sub}`), client, code: b.code };
}
/** Trades the code (once we know it is wanted) and returns the refresh token, sealed for storing. */
async function appleToken(env, who) {
  const t = await tradeCode(env, who.client, who.code, who.client === APPLE_CLIENTS.web ? `${env.PUBLIC_ORIGIN}/app` : null)
    .catch((e) => { console.error(`apple trade: ${e?.message}`); fail(503, "Apple isn't answering. Try again in a minute."); });
  const same = t && await openToken(t.id_token, [who.client]).catch(() => null);
  if (same?.sub !== who.sub) fail(401, 'Apple didn\u2019t confirm that. Try again.');
  return sealText(env, appleAad(who.subHash), t.refresh_token);
}
const saveApple = (env, r) => run(env, `INSERT OR REPLACE INTO apple_links (sub_hash, account_id, client, refresh, scope, ticket_hash, created_at, expires_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, r.sub_hash, r.account_id ?? null, r.client, r.refresh, r.scope ?? null, r.ticket_hash ?? null, r.created_at ?? Date.now(), r.expires_at ?? null);
/** Ties an Apple Account to the caller's account. It opens what this device opens, so a device that someone else let
 *  into one space can't use Apple to get into the others. */
async function linkApple(env, me, row) {
  await saveApple(env, { ...row, account_id: me.accountId, scope: scopeText(me.scope), ticket_hash: null, created_at: Date.now(), expires_at: null });
  await run(env, 'UPDATE devices SET apple = 1 WHERE id = ?', me.deviceId);
}
/** Whether this device may unlink Apple: it opens everything Apple opens. */
const overApple = (me, link) => !me.scope || (!!link.scope && readScope(link.scope).every((s) => me.scope.includes(s)));
const appleState = async (env, me) => {
  const l = await first(env, 'SELECT scope, created_at FROM apple_links WHERE account_id = ?', me.accountId);
  return l ? { at: l.created_at, some: !!l.scope, mine: overApple(me, l) } : null;
};
/** Forgets the account's Apple link at once, then tells Apple. If Apple can't be reached, the hourly job tries again. */
async function unlinkApple(env, ctx, accountId) {
  const row = await first(env, 'UPDATE apple_links SET account_id = NULL, ticket_hash = NULL, scope = NULL, expires_at = ? WHERE account_id = ? RETURNING *', Date.now(), accountId);
  if (!row) return;
  await run(env, 'UPDATE devices SET apple = 0 WHERE account_id = ?', accountId);
  const job = takeBackApple(env, row);
  if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
}
async function takeBackApple(env, row) {
  let done = false;
  try { done = await revoke(env, row.client, await openText(env, appleAad(row.sub_hash), row.refresh)); } catch (e) { console.error(`apple revoke: ${e?.message}`); }
  // Given up after a week. Only this row: signing in with Apple again meanwhile replaces it.
  if (done || Date.now() - row.expires_at > 7 * 86400e3) await run(env, 'DELETE FROM apple_links WHERE sub_hash = ? AND account_id IS NULL AND refresh = ?', row.sub_hash, row.refresh);
}
/** Hourly: links nobody finished setting up, and ones Apple hasn't been told about yet. */
export async function cleanApple(env, now = Date.now()) {
  if (!appleConfigured(env)) return;
  await ensureSchema(env);
  for (const row of await all(env, 'SELECT * FROM apple_links WHERE account_id IS NULL AND expires_at < ? LIMIT 20', now)) await takeBackApple(env, row);
}

async function appleApi(request, env, ctx, act) {
  const method = request.method;
  if (!act && method === 'GET') {
    const r = appleReady(env);
    return json({ app: r.app, web: r.web ? APPLE_CLIENTS.web : null });
  }
  // Apple tells us when someone stops using their Apple Account with Heartmap, or deletes it: the link goes, their
  // Heartmap and its devices stay.
  if (act === 'events' && method === 'POST') {
    const c = await openToken((await body(request, 16e3)).payload, Object.values(APPLE_CLIENTS));
    if (!c) fail(400, 'Not from Apple.');
    let ev = c.events;
    try { if (typeof ev === 'string') ev = JSON.parse(ev); } catch { ev = null; }
    if (['consent-revoked', 'account-deleted', 'account-delete'].includes(ev?.type) && ev.sub) {
      const h = await sha256(`heartmap-apple:${ev.sub}`);
      const l = await first(env, 'SELECT account_id, created_at FROM apple_links WHERE sub_hash = ?', h);
      // A late notice about an earlier link must not undo one made since.
      const when = Number(ev.event_time) || Number(c.iat) || 0;
      if (l && l.created_at <= (when > 1e12 ? when : when * 1000 + 999)) {
        if (l.account_id) await run(env, 'UPDATE devices SET apple = 0 WHERE account_id = ?', l.account_id);
        await run(env, 'DELETE FROM apple_links WHERE sub_hash = ?', h);
      }
    }
    return json({ ok: true });
  }
  if (act === 'signin' && method === 'POST') {
    const b = await body(request), who = await applePerson(request, env, b);
    const link = await first(env, 'SELECT * FROM apple_links WHERE sub_hash = ?', who.subHash);
    const refresh = await appleToken(env, who);
    if (!link?.account_id) {
      // Nobody's yet. The ticket links it once this device has started or joined a space (or signed in another way).
      const ticket = randomToken();
      await saveApple(env, { sub_hash: who.subHash, client: who.client, refresh, ticket_hash: await sha256(ticket), expires_at: Date.now() + APPLE_TICKET_TTL });
      return json({ unknown: true, ticket });
    }
    await run(env, 'UPDATE apple_links SET refresh = ?, client = ? WHERE sub_hash = ? AND account_id = ?', refresh, who.client, who.subHash, link.account_id);
    const me = await maybeAuth(request, env), scope = readScope(link.scope);
    if (me?.accountId === link.account_id) {
      await widen(env, me, scope);
      await run(env, 'UPDATE devices SET apple = 1 WHERE id = ?', me.deviceId);
      return json({ account: link.account_id, same: true });
    }
    return json({ account: link.account_id, token: await newDevice(env, link.account_id, b.label, scope, true) }, 201);
  }
  const me = await auth(request, env);
  if (act === 'link' && method === 'POST') {
    const b = await body(request);
    const ticket = typeof b.ticket === 'string' ? await sha256(b.ticket) : null;
    const who = ticket ? null : await applePerson(request, env, b);
    const row = ticket ? await first(env, 'SELECT * FROM apple_links WHERE ticket_hash = ? AND account_id IS NULL AND expires_at > ?', ticket, Date.now())
      : await first(env, 'SELECT * FROM apple_links WHERE sub_hash = ?', who.subHash);
    if (ticket && !row) fail(404, 'That took too long. Link Apple again.');
    if (row?.account_id && row.account_id !== me.accountId) fail(409, 'That Apple Account already opens another Heartmap. To use it here, unlink it there first.');
    const mine = await first(env, 'SELECT * FROM apple_links WHERE account_id = ?', me.accountId);
    if (mine && mine.sub_hash !== (row?.sub_hash ?? who.subHash)) fail(409, 'Another Apple Account is linked already. Unlink it first.');
    if (mine) {
      // Linked before by the same person: what they can open here and there adds up.
      await widen(env, me, readScope(mine.scope));
      const scope = joinScopes(readScope(mine.scope), me.scope);
      await run(env, 'UPDATE apple_links SET scope = ?, refresh = ?, client = ? WHERE account_id = ?', scopeText(scope), await appleToken(env, who), who.client, me.accountId);
      await run(env, 'UPDATE devices SET apple = 1 WHERE id = ?', me.deviceId);
    } else await linkApple(env, me, ticket ? row : { sub_hash: who.subHash, client: who.client, refresh: await appleToken(env, who) });
    return json({ apple: await appleState(env, me) });
  }
  if (!act && method === 'DELETE') {
    const l = await first(env, 'SELECT scope FROM apple_links WHERE account_id = ?', me.accountId);
    if (l && !overApple(me, l)) fail(403, 'Apple opens more spaces than this device can. Unlink it from a device that has them all.');
    await unlinkApple(env, ctx, me.accountId);
    return json({ apple: null });
  }
  fail(404, 'Not found.');
}

// ---------- asking to get in ----------

/** Records a device asking to join or sign back in as person `p`, and asks everyone already in the space. */
async function askToJoin(env, ctx, space, p, kind, accountId, label, pub, nick = null) {
  // With a public key (for a private space's key), the check number comes from it, so a swapped key would show a
  // different number on the approving phone, which works it out for itself.
  const key = typeof pub === 'string' && PUB_RE.test(pub) ? pub : null;
  const id = uid(), secret = randomToken(), check = key ? await pubCheck(key) : String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  const now = Date.now();
  await run(env, `INSERT INTO join_requests (id, space_id, person_id, kind, account_id, secret_hash, label, check_code, pub, nick, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, space, p.id, kind, accountId, await sha256(secret), cleanText(label, 60) || 'A device', check, key, nick, now, now + REQUEST_TTL);
  const rev = await bump(env, space);
  poke(env, ctx, space, { type: 'changed', rev });
  // A kid is let in by their parents; anyone else by anyone in the space.
  const to = (p.kid ? await inCharge(env, space, p.id) : await all(env, 'SELECT DISTINCT account_id FROM people WHERE space_id = ? AND deleted = 0 AND gone = 0 AND account_id IS NOT NULL', space)).map((r) => r.account_id);
  await notify(env, to, {
    space_id: space, kind: 'request',
    title: kind === 'invite' ? `${p.display_name} wants to join` : `A new device wants to sign in as ${p.display_name}`,
    body: `Open Heartmap to approve it. Their screen shows ${check}.`,
  }, fetch, ctx);
  return { request: id, secret, check, expires_at: now + REQUEST_TTL };
}

// ---------- private spaces (end-to-end) ----------

/** Turns a vote into e2e_ready once everyone who joined wants the same thing. Returns the state. */
async function settlePrivacy(env, space) {
  const s = await first(env, 'SELECT e2e, e2e_ready FROM spaces WHERE id = ?', space);
  if (!s) return null;
  const voters = (await all(env, `SELECT id FROM people WHERE space_id = ? AND deleted = 0 AND gone = 0 AND local = 0 AND account_id IS NOT NULL`, space)).map((p) => p.id);
  const votes = await all(env, 'SELECT voter, want FROM privacy_votes WHERE space_id = ? AND at > ?', space, Date.now() - VOTE_TTL_PRIVACY);
  const want = s.e2e ? 'off' : 'on';
  const ready = voters.length > 0 && voters.every((v) => votes.some((x) => x.voter === v && x.want === want));
  if (ready && s.e2e_ready !== want) await run(env, 'UPDATE spaces SET e2e_ready = ? WHERE id = ?', want, space);
  return ready ? want : s.e2e_ready;
}

/**
 * /privacy        POST {want: 'on'|'off'} votes; DELETE says no (and ends the vote for everyone).
 * /privacy/start  POST {key_check} once everyone agreed to turn it on: the phone that made the key says so.
 * /privacy/stop   POST once everyone agreed to turn it off.
 * /privacy/keys   POST {pub}: this device asks for the key. /privacy/keys/<id> POST {wrapped} or {deny: true}.
 */
async function privacyRoute(env, ctx, request, space, person, me, actor, rest, changed) {
  const method = request.method;
  if (actor !== person) fail(400, 'Switch back to yourself first.');
  const s = await first(env, 'SELECT name, e2e, e2e_ready FROM spaces WHERE id = ?', space);
  if (rest.length === 1 && method === 'POST') {
    const b = await body(request);
    const want = s.e2e ? 'off' : 'on';
    if (b.want !== want) fail(409, s.e2e ? 'This space is already private.' : 'This space is not private.');
    if (person.local) fail(400, 'Profiles on a phone don\u2019t vote.');
    await run(env, 'DELETE FROM privacy_votes WHERE space_id = ? AND (at <= ? OR want != ?)', space, Date.now() - VOTE_TTL_PRIVACY, want);
    const before = await first(env, 'SELECT COUNT(*) AS n FROM privacy_votes WHERE space_id = ?', space);
    await run(env, 'INSERT OR REPLACE INTO privacy_votes (space_id, voter, want, at) VALUES (?, ?, ?, ?)', space, person.id, want, Date.now());
    const ready = await settlePrivacy(env, space);
    const rev = await bump(env, space);
    if (!before.n && ready !== want) {
      const to = (await otherAccounts(env, space, me.accountId));
      await notify(env, to, {
        space_id: space, kind: 'privacy',
        title: want === 'on' ? `${person.display_name} wants to make ${s.name} private` : `${person.display_name} wants to turn off Private for ${s.name}`,
        body: 'Everyone needs to agree within 7 days. Open Heartmap to decide.',
      }, fetch, ctx);
    }
    return changed(rev);
  }
  if (rest.length === 1 && method === 'DELETE') {
    await env.DB.batch([
      q(env, 'DELETE FROM privacy_votes WHERE space_id = ?', space),
      q(env, 'UPDATE spaces SET e2e_ready = NULL WHERE id = ?', space),
    ]);
    return changed(await bump(env, space));
  }
  if (rest[1] === 'start' && method === 'POST') {
    const b = await body(request);
    if (typeof b.key_check !== 'string' || !/^[0-9a-f]{32}$/.test(b.key_check)) fail(400, 'Bad key check.');
    const r = await run(env, "UPDATE spaces SET e2e = 1, key_check = ?, e2e_ready = NULL WHERE id = ? AND e2e = 0 AND e2e_ready = 'on'", b.key_check, space);
    if (!r.meta.changes) fail(409, 'Someone else is already setting this up, or not everyone has agreed.');
    const rev = await bump(env, space);
    // The edit history held old words in the clear, and so did notices: they go. Who changed what, and when, stays.
    await env.DB.batch([
      q(env, 'DELETE FROM privacy_votes WHERE space_id = ?', space),
      q(env, "UPDATE moment_edits SET changes = '{}', rev = ? WHERE space_id = ?", rev, space),
      q(env, 'DELETE FROM notices WHERE space_id = ?', space),
      q(env, 'DELETE FROM key_requests WHERE space_id = ?', space),
    ]);
    return changed(rev);
  }
  if (rest[1] === 'stop' && method === 'POST') {
    const r = await run(env, "UPDATE spaces SET e2e = 0, key_check = NULL, e2e_ready = NULL WHERE id = ? AND e2e = 1 AND e2e_ready = 'off'", space);
    if (!r.meta.changes) fail(409, 'Not everyone has agreed to turn Private off.');
    await run(env, 'DELETE FROM privacy_votes WHERE space_id = ?', space);
    return changed(await bump(env, space));
  }
  if (rest[1] === 'keys' && !rest[2] && method === 'POST') {
    if (!s.e2e) fail(409, NOT_PRIVATE);
    const b = await body(request);
    if (typeof b.pub !== 'string' || !PUB_RE.test(b.pub)) fail(400, 'Bad public key.');
    const d = await first(env, 'SELECT label FROM devices WHERE id = ?', me.deviceId);
    const id = uid();
    await env.DB.batch([
      q(env, "DELETE FROM key_requests WHERE space_id = ? AND device_id = ? AND status = 'pending'", space, me.deviceId),
      q(env, 'INSERT INTO key_requests (id, space_id, device_id, person_id, label, pub, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, space, me.deviceId, person.id, d?.label || 'A device', b.pub, Date.now()),
    ]);
    const rev = await bump(env, space);
    poke(env, ctx, space, { type: 'changed', rev });
    return json({ id, check: await pubCheck(b.pub, 6), rev });
  }
  if (rest[1] === 'keys' && rest[2] && method === 'POST') {
    const b = await body(request, 8e3);
    const k = await first(env, "SELECT * FROM key_requests WHERE id = ? AND space_id = ? AND status = 'pending'", rest[2], space);
    if (!k) fail(404, 'That request has gone.');
    if (k.device_id === me.deviceId) fail(400, 'Another phone has to hand over the key.');
    if (b.deny) await run(env, "UPDATE key_requests SET status = 'denied' WHERE id = ?", k.id);
    else {
      if (typeof b.wrapped !== 'string' || b.wrapped.length > 2000) fail(400, 'Bad key.');
      await run(env, "UPDATE key_requests SET status = 'approved', wrapped = ? WHERE id = ?", b.wrapped, k.id);
    }
    return changed(await bump(env, space));
  }
  fail(404, 'Not found.');
}

// ---------- the wall ----------

const runsIt = async (env, space, person) => (await adminsOf(env, space)).some((a) => a.id === person.id);
/** Takes down someone else's post or comment: whoever runs the space, or a parent when it was written as their kid. */
async function mayTakeDown(env, space, person, author) {
  if (await runsIt(env, space, person)) return true;
  const p = await first(env, 'SELECT kid FROM people WHERE id = ?', author);
  return !!p?.kid && looksAfter(env, space, person, author);
}
const livePost = (env, space, id) => first(env, 'SELECT * FROM posts WHERE id = ? AND space_id = ? AND deleted = 0', id, space);
/** The post behind `from` ({space, post}) if this person wrote it and may put it on `space`'s wall too. */
async function postSource(env, me, space, from) {
  if (!ID.test(from?.post || '') || from.space === space) fail(400, 'Pick another space.');
  const person = await member(env, me, from.space);
  const p = await livePost(env, from.space, from.post);
  if (!p || p.kind !== 'post') fail(404, 'That post is gone.');
  if (p.person_id !== person.id) fail(403, 'Only the person who wrote a post can put it on another wall.');
  if (p.link && await first(env, 'SELECT 1 FROM posts WHERE link = ? AND space_id = ? AND deleted = 0', p.link, space)) fail(409, 'This post is already on that wall.');
  return p;
}
/** The posts here that this person can also see on another wall: to them, those didn't come from a space they aren't in. */
async function postsOnMyWalls(env, { accountId, scope }, space) {
  const rows = await all(env, `SELECT p.id, o.space_id AS space FROM posts p JOIN posts o ON o.link = p.link AND o.space_id != p.space_id AND o.deleted = 0
    JOIN people w ON w.space_id = o.space_id AND w.account_id = ? AND w.deleted = 0 AND w.gone = 0
    WHERE p.space_id = ? AND p.crossed = 1 AND p.deleted = 0`, accountId, space);
  return new Set(rows.filter((r) => inScope(scope, r.space)).map((r) => r.id));
}
/** Where else this person's own posts are, for what they can open: [{id (here), space, post (there)}]. Nobody else is told. */
async function linkedPosts(env, { accountId, scope }, space, person) {
  const rows = await all(env, `SELECT p.id, o.space_id AS space, o.id AS post FROM posts p
    JOIN posts o ON o.link = p.link AND o.space_id != p.space_id AND o.deleted = 0
    JOIN people w ON w.id = o.person_id AND w.account_id = ? AND w.deleted = 0 AND w.gone = 0
    WHERE p.space_id = ? AND p.person_id = ? AND p.link IS NOT NULL AND p.deleted = 0 ORDER BY o.created_at, o.id`, accountId, space, person.id);
  return rows.filter((r) => inScope(scope, r.space));
}
/** Takes a post off the wall, with its comments and reactions. Its photos go too, except ones also in a moment. */
async function erasePost(env, space, id, rev) {
  const now = Date.now();
  const photos = await all(env, "SELECT r2_key, video FROM photos WHERE post_id = ? AND moment_id = '' AND deleted = 0 AND r2_key IS NOT NULL", id);
  await env.DB.batch([
    q(env, 'UPDATE posts SET deleted = 1, body = NULL, rev = ?, updated_at = ? WHERE id = ?', rev, now, id),
    q(env, 'DELETE FROM reports WHERE target = ? OR target IN (SELECT id FROM comments WHERE post_id = ?)', id, id),
    q(env, 'DELETE FROM seen WHERE space_id = ? AND target = ?', space, id),
    q(env, "UPDATE comments SET deleted = 1, body = '', rev = ?, updated_at = ? WHERE post_id = ? AND deleted = 0", rev, now, id),
    q(env, "UPDATE reactions SET deleted = 1, rev = ?, updated_at = ? WHERE (target = ? OR kind = 'comment' AND target IN (SELECT id FROM comments WHERE post_id = ?)) AND deleted = 0", rev, now, id, id),
    q(env, "UPDATE photos SET deleted = 1, rev = ?, updated_at = ? WHERE post_id = ? AND moment_id = '' AND deleted = 0", rev, now, id),
    // A photo kept in a moment leaves the wall: it goes out once more as the moment's own.
    q(env, 'UPDATE photos SET post_id = NULL, rev = ?, updated_at = ? WHERE post_id = ? AND deleted = 0', rev, now, id),
  ]);
  await dropFiles(env, photos);
}
/** On a moment only a kid's comment can be taken down by someone else, a parent; on the wall see mayTakeDown. */
async function mayTakeDownComment(env, space, person, c) {
  if (c.post_id) return mayTakeDown(env, space, person, c.person_id);
  return !!(await first(env, 'SELECT kid FROM people WHERE id = ?', c.person_id))?.kid && looksAfter(env, space, person, c.person_id);
}
const postLimit = (env, me) => rateLimit(env, `post:${me.accountId}`, QUOTA.postsPerHour, 'That\u2019s a lot of posts at once. Try again in a while.');

/** The comment a new one answers, if it's on the same post or moment. A reply to one that's gone for good stands on its own. */
async function repliesTo(env, id, { space, moment = '', post = null }) {
  if (id == null) return null;
  if (!ID.test(id)) fail(400, 'Bad id.');
  return first(env, 'SELECT id, person_id, deleted FROM comments WHERE id = ? AND space_id = ? AND moment_id = ? AND post_id IS ?', id, space, moment, post);
}
/** The account that wrote a comment, to hear of a reply or a reaction; null when it's gone. */
const commenter = async (env, c) => (c && !c.deleted ? (await first(env, 'SELECT account_id FROM people WHERE id = ? AND deleted = 0', c.person_id))?.account_id : null) || null;

async function savePostComment(env, ctx, { space, me, actor, e2e, id, b, changed }) {
  const text = cleanOr(b.body, e2e, 2000) || fail(400, 'Write something first.');
  const post = await livePost(env, space, b.post_id);
  if (!post || post.kind !== 'post') fail(404, 'That post is gone.');
  const old = await open(env, 'comments', await first(env, 'SELECT * FROM comments WHERE id = ?', id));
  const reseal = !!b.reseal && old && !old.deleted && !!old.e2e !== e2e;
  if (b.reseal && old && !old.deleted && !reseal && old.space_id === space) return json({ rev: old.rev });
  if (old && (old.space_id !== space || old.post_id !== post.id || (old.person_id !== actor.id && !reseal))) fail(403, 'Only the person who wrote a comment can change it.');
  if (old?.deleted) fail(404, 'That comment was deleted.');
  if (old && old.body === text) return json({ rev: old.rev });
  if (!old) await postLimit(env, me);
  const parent = old ? null : await repliesTo(env, b.parent_id, { space, post: post.id });
  const rev = await bump(env, space), now = Date.now();
  await run(env, `INSERT INTO comments (id, space_id, moment_id, post_id, person_id, parent_id, body, created_at, edited, e2e, rev, updated_at, deleted) VALUES (?, ?, '', ?, ?, ?, ?, ?, 0, ?, ?, ?, 0)
    ON CONFLICT(id) DO UPDATE SET body = excluded.body, edited = ${reseal ? 'edited' : 1}, e2e = excluded.e2e, rev = excluded.rev, updated_at = excluded.updated_at`,
  id, space, post.id, actor.id, parent?.id ?? null, (await seal(env, 'comments', { body: text }, space, id)).body, now, e2e ? 1 : 0, rev, now);
  if (!old) {
    // Whoever wrote the post, and whoever already joined in. Not the whole family for every comment.
    const to = (await all(env, `SELECT DISTINCT account_id FROM people WHERE space_id = ? AND deleted = 0 AND account_id IS NOT NULL AND account_id != ?
      AND (id = ? OR id IN (SELECT person_id FROM comments WHERE post_id = ? AND deleted = 0))`, space, me.accountId, post.person_id, post.id)).map((r) => r.account_id);
    const author = await first(env, 'SELECT display_name, account_id FROM people WHERE id = ?', post.person_id);
    const answered = await commenter(env, parent);
    const mine = to.filter((a) => a !== answered && a === author?.account_id), rest = to.filter((a) => a !== answered && a !== author?.account_id);
    const n = { id: `comment:${id}`, space_id: space, from: actor.id, kind: 'wall', body: e2e ? null : text.slice(0, 140) };
    if (to.includes(answered)) await notify(env, [answered], { ...n, title: `${actor.display_name} replied to your comment` }, fetch, ctx);
    if (mine.length) await notify(env, mine, { ...n, title: `${actor.display_name} commented on your post` }, fetch, ctx);
    if (rest.length) await notify(env, rest, { ...n, title: `${actor.display_name} commented on ${post.person_id === actor.id ? 'their' : `${author?.display_name || 'a'}'s`} post` }, fetch, ctx);
  }
  return changed(rev);
}

async function wallRoute(env, ctx, { request, method, rest, space, me, person, actor, e2e, changed }) {
  const [what, id, act] = rest;
  if (what === 'posts' && !act && method === 'PUT') {
    const b = await body(request);
    if (!ID.test(id || '')) fail(400, 'Bad id.');
    const old = await open(env, 'posts', await first(env, 'SELECT * FROM posts WHERE id = ?', id));
    if (old && old.space_id !== space) fail(409, 'That id is taken.');
    if (old?.deleted) fail(404, 'That post was deleted.');
    const reseal = !!b.reseal && old && !!old.e2e !== e2e;
    if (b.reseal && old && !reseal) return json({ rev: old.rev });
    if (old && old.person_id !== actor.id && !reseal) fail(403, 'Only the person who wrote a post can change it.');
    const kind = old ? old.kind : b.kind === 'answer' ? 'answer' : 'post';
    // A post can be photos alone (they follow it). An encrypted body is there even when it's empty inside.
    const hasPhotos = old ? !!(await first(env, 'SELECT 1 FROM photos WHERE post_id = ? AND deleted = 0 LIMIT 1', id)) : b.photos > 0;
    const text = !e2e && kind === 'post' && hasPhotos && !b.body ? null : cleanOr(b.body, e2e, 2000) || fail(400, 'Write something first.');
    if (old && old.body === text) return json({ rev: old.rev });
    // Also on another wall of theirs: both rows get the same link. Sent again after a lost answer, it's there already.
    const from = b.from && !old ? await postSource(env, me, space, b.from) : null;
    if (from && (actor.id !== person.id || kind !== 'post')) fail(403, 'Only the person who wrote a post can put it on another wall.');
    const link = from ? from.link || uid() : null;
    let day = old?.day || null, ask = old?.q || null;
    if (!old) {
      if (kind === 'answer') {
        day = String(b.day || ''); ask = String(b.q || '');
        // The day is the writer's own, which can be a day either side of the server's.
        if (!validDate(day) || Math.abs(Date.parse(day) - Date.now()) > 14 * 86400e3 || !/^[a-z]\d{1,3}$/.test(ask)) fail(400, 'That question is from another day.');
        if (await first(env, "SELECT 1 FROM posts WHERE space_id = ? AND person_id = ? AND kind = 'answer' AND day = ? AND deleted = 0", space, actor.id, day)) fail(400, 'You already answered that one.');
      }
      const n = await first(env, 'SELECT COUNT(*) AS n FROM posts WHERE space_id = ? AND deleted = 0', space);
      if (n.n >= QUOTA.postsPerSpace) fail(413, `This wall holds up to ${n0(QUOTA.postsPerSpace)} posts. Delete some to add more.`);
      await postLimit(env, me);
    }
    const rev = await bump(env, space), now = Date.now();
    const put = q(env, `INSERT INTO posts (id, space_id, person_id, kind, body, day, q, created_at, e2e, link, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET body = excluded.body, edited = ${reseal ? 'edited' : 1}, e2e = excluded.e2e, rev = excluded.rev, updated_at = excluded.updated_at`,
    id, space, actor.id, kind, (await seal(env, 'posts', { body: text }, space, id)).body, day, ask, now, e2e ? 1 : 0, link, rev, now);
    await env.DB.batch([put, ...(from ? [q(env, 'UPDATE posts SET crossed = 1 WHERE id = ?', id), q(env, 'UPDATE posts SET link = ? WHERE id = ? AND link IS NULL', link, from.id)] : [])]);
    // Answers don't notify anyone: they wait on the wall.
    if (!old && kind === 'post') {
      const pics = Math.min(POST_PHOTOS, Math.max(0, Number(b.photos) || 0)), vids = Number(b.videos) || 0; // videos count as photos too
      // Someone who has it on another wall already heard of it there, unless they muted that space or hid its writer.
      const heard = new Set(link ? (await all(env, `SELECT p.account_id AS a FROM posts o JOIN people p ON p.space_id = o.space_id AND p.deleted = 0 AND p.gone = 0 AND p.quiet = 0 AND p.account_id IS NOT NULL
        WHERE o.link = ? AND o.space_id != ? AND o.deleted = 0 AND NOT EXISTS (SELECT 1 FROM hides h WHERE h.space_id = o.space_id AND h.person_id = p.id AND h.kind = 'person' AND h.target = o.person_id)`, link, space)).map((r) => r.a) : []);
      await notify(env, (await otherAccounts(env, space, me.accountId)).filter((a) => !heard.has(a)), { id: `post:${id}`, space_id: space, from: actor.id, kind: 'wall', title: `${actor.display_name} posted on the wall`,
        body: e2e ? null : text ? text.slice(0, 140) : pics === 1 ? (vids ? 'A video' : 'A photo') : vids ? `${pics} photos and videos` : `${pics} photos` }, fetch, ctx);
    }
    return changed(rev);
  }
  if (what === 'posts' && !act && method === 'DELETE') {
    const p = await livePost(env, space, id);
    if (!p) return json({ rev: null });
    if (p.person_id !== actor.id && !(await mayTakeDown(env, space, person, p.person_id))) fail(403, 'Only the person who wrote a post, or whoever runs this space, can delete it.');
    const rev = await bump(env, space);
    await erasePost(env, space, id, rev);
    return changed(rev);
  }
  // Save a post as a moment: the moment was just made, and the post's photos join it (staying on the wall too).
  if (what === 'posts' && act === 'keep' && method === 'POST') {
    const b = await body(request);
    const p = await livePost(env, space, id);
    if (!p) fail(404, 'That post is gone.');
    if (!ID.test(b.moment_id || '') || !(await visibleMoment(env, space, person.id, b.moment_id))) fail(404, 'That moment is gone.');
    if (p.moment_id) return json({ rev: p.rev });
    const rev = await bump(env, space), now = Date.now();
    await env.DB.batch([
      q(env, 'UPDATE posts SET moment_id = ?, rev = ?, updated_at = ? WHERE id = ?', b.moment_id, rev, now, id),
      q(env, "UPDATE photos SET moment_id = ?, rev = ?, updated_at = ? WHERE post_id = ? AND moment_id = '' AND deleted = 0", b.moment_id, rev, now, id),
    ]);
    return changed(rev);
  }
  // One reaction each, on a post, a moment or a comment; null takes it back.
  if (what === 'reactions' && ['post', 'moment', 'comment'].includes(id) && act && method === 'PUT') {
    const b = await body(request);
    if (b.emoji != null && !REACTIONS.includes(b.emoji)) fail(400, 'Pick one of the reactions.');
    const c = id === 'comment' ? await first(env, 'SELECT * FROM comments WHERE id = ? AND space_id = ? AND deleted = 0', act, space) || fail(404, 'That comment is gone.') : null;
    const post = id === 'post' ? act : c?.post_id, moment = id === 'moment' ? act : c?.moment_id;
    const on = post ? await livePost(env, space, post) : await open(env, 'moments', await visibleMoment(env, space, person.id, moment));
    if (!on) fail(404, post ? 'That post is gone.' : 'That moment is gone.');
    const old = await first(env, 'SELECT emoji, deleted FROM reactions WHERE target = ? AND person_id = ?', act, actor.id);
    if ((old && !old.deleted ? old.emoji : null) === (b.emoji ?? null)) return json({ rev: null });
    const rev = await bump(env, space), now = Date.now();
    await run(env, `INSERT INTO reactions (target, person_id, space_id, kind, emoji, rev, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(target, person_id) DO UPDATE SET emoji = excluded.emoji, rev = excluded.rev, updated_at = excluded.updated_at, deleted = excluded.deleted`,
    act, actor.id, space, id, b.emoji ?? old.emoji, rev, now, b.emoji ? 0 : 1);
    // Whoever wrote it hears once per person, however often they change their mind.
    if (b.emoji) {
      const by = await first(env, 'SELECT account_id FROM people WHERE id = ? AND deleted = 0', c ? c.person_id : post ? on.person_id : on.written_by);
      // Whoever commented may not see the moment any more.
      if (by?.account_id && by.account_id !== me.accountId && (!c || post || (await accountsSeeing(env, space, moment)).includes(by.account_id))) {
        await notify(env, [by.account_id], { id: `react:${act}:${actor.id}`, space_id: space, from: actor.id, kind: post ? 'wall' : 'reaction',
          title: `${actor.display_name} reacted ${b.emoji}`, body: c ? 'To your comment' : id === 'moment' ? (isE2E(on.title) ? 'To a moment you logged' : on.title) : on.kind === 'answer' ? 'To your answer' : 'To your post' }, fetch, ctx);
      }
    }
    return changed(rev);
  }
  // Hide someone's posts and comments (and stop their notifications), for yourself only. They aren't told.
  if (what === 'hides' && id && method === 'PUT') {
    const b = await body(request);
    const p = await first(env, 'SELECT id FROM people WHERE id = ? AND space_id = ? AND deleted = 0', id, space);
    if (!p || p.id === person.id) fail(404, 'No such person.');
    if (b.on) await run(env, "INSERT OR IGNORE INTO hides (space_id, person_id, kind, target, at) VALUES (?, ?, 'person', ?, ?)", space, person.id, p.id, Date.now());
    else await run(env, "DELETE FROM hides WHERE person_id = ? AND kind = 'person' AND target = ?", person.id, p.id);
    return json({ ok: true });
  }
  // Reporting hides it for you and puts it in front of whoever runs the space. DELETE is them deciding to keep it.
  if (what === 'reports' && ['post', 'comment'].includes(id) && act && method === 'POST') {
    const t = id === 'post' ? await livePost(env, space, act) : await first(env, 'SELECT person_id FROM comments WHERE id = ? AND space_id = ? AND post_id IS NOT NULL AND deleted = 0', act, space);
    if (!t) fail(404, 'That is gone already.');
    if (t.person_id === person.id) fail(400, 'You can delete your own.');
    const now = Date.now(), before = await first(env, 'SELECT 1 FROM reports WHERE target = ?', act);
    await env.DB.batch([
      q(env, 'INSERT OR IGNORE INTO hides (space_id, person_id, kind, target, at) VALUES (?, ?, ?, ?, ?)', space, person.id, id, act, now),
      q(env, 'INSERT OR IGNORE INTO reports (space_id, kind, target, person_id, at) VALUES (?, ?, ?, ?, ?)', space, id, act, person.id, now),
    ]);
    // Never to the one it's about, so a report on the only admin goes to nobody here: the app then points to Heartmap's own contact form.
    const to = (await adminsOf(env, space)).filter((a) => a.id !== t.person_id);
    if (!before) await notify(env, to.filter((a) => a.id !== person.id).map((a) => a.account_id), { id: `report:${act}`, space_id: space, kind: 'wall', title: `A ${id} on the wall was reported`, body: 'Open the wall to remove it or keep it.' }, fetch, ctx);
    const rev = await bump(env, space);
    poke(env, ctx, space, { type: 'changed', rev });
    return json({ rev, to: to.length });
  }
  if (what === 'reports' && act && method === 'DELETE') {
    if (!(await runsIt(env, space, person))) fail(403, 'Only whoever runs this space can do that.');
    await run(env, 'DELETE FROM reports WHERE space_id = ? AND target = ?', space, act);
    return changed(await bump(env, space));
  }
  if (what === 'quiet' && method === 'POST') {
    const b = await body(request);
    await run(env, 'UPDATE people SET quiet = ? WHERE id = ?', b.on ? 1 : 0, person.id);
    return json({ quiet: !!b.on });
  }
  fail(404, 'Not found.');
}

// ---------- routes ----------

async function api(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const seg = path.split('/').slice(2); // after /api
  await ensureSchema(env);
  // A changed data key would write data nobody can read back next to data the new key can't read: stop instead.
  if (env.HEARTMAP_DATA_KEY && !(await keyMatches(env))) fail(503, 'Heartmap is under maintenance. Try again soon.');

  if (path === '/api/account' && method === 'POST') {
    const b = await body(request);
    // Asked on the screen that starts a space or joins one. Apps before 1.24 don't ask, so they can't sign anyone new up.
    if (b.of_age !== true) fail(400, `Heartmap is for ages ${MIN_AGE} and up. Update the app, then confirm your age to start.`);
    await rateLimit(env, `acct:${await netKey(request)}`, QUOTA.accountsPerHour, 'Too many new accounts from this network. Try again in an hour.');
    const id = uid();
    await run(env, 'INSERT INTO accounts (id, created_at) VALUES (?, ?)', id, Date.now());
    return json({ account: id, token: await newDevice(env, id, b.label) }, 201);
  }
  if (seg[0] === 'apple' && seg.length <= 2) return appleApi(request, env, ctx, seg[1]);
  if (path === '/api/link/claim' && method === 'POST') {
    const b = await body(request);
    const c = await takeCode(env, 'link', b.code, { ip: clientIp(request) });
    // A device already signed in as this person keeps its sign-in and can open what the code's device can.
    const me = await maybeAuth(request, env);
    if (me?.accountId === c.account_id) {
      await widen(env, me, readScope(c.scope));
      return json({ account: c.account_id, same: true });
    }
    return json({ account: c.account_id, token: await newDevice(env, c.account_id, b.label, readScope(c.scope)) }, 201);
  }
  // A sign-in link for someone who already joined and then signed out (or lost their phone): made by anyone in
  // the space, it works once and signs this device in as that person's own account.
  // Using a sign-in link only asks to get in: see join_requests. The device polls /api/requests/<id> with its secret.
  if (seg[0] === 'invites' && seg[1] && seg[2] === 'rejoin' && method === 'POST') {
    const b = await body(request);
    const c = await takeCode(env, 'rejoin', seg[1], { ip: clientIp(request) });
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND deleted = 0 AND gone = 0', c.person_id);
    if (!p?.account_id) fail(404, 'That link has already been used.');
    return json(await askToJoin(env, ctx, c.space_id, p, 'rejoin', p.account_id, b.label, b.pub), 202);
  }
  if (seg[0] === 'requests' && seg[1] && seg.length === 2 && method === 'GET') {
    // The waiting device's secret comes in a header, kept out of URLs (and so out of request logs). Apps up to 1.16
    // send it as ?s=; drop that once those versions are gone (TODO: when the minimum app version is 1.17).
    const secret = request.headers.get('x-heartmap-secret') || url.searchParams.get('s') || '';
    const r = await first(env, 'SELECT * FROM join_requests WHERE id = ?', seg[1]);
    if (!r || r.secret_hash !== await sha256(secret)) fail(404, 'No such request.');
    if (r.status === 'pending' && r.expires_at < Date.now()) return json({ status: 'expired' });
    if (r.status !== 'approved') return json({ status: r.status });
    await run(env, "UPDATE join_requests SET status = 'done' WHERE id = ?", r.id);
    const key = r.wrapped ? { wrapped: r.wrapped, pub: r.pub } : null;
    if (r.kind === 'rejoin') {
      const scope = readScope(r.scope), me = await maybeAuth(request, env);
      if (me?.accountId === r.account_id) {
        await widen(env, me, scope);
        return json({ status: 'approved', account: r.account_id, same: true, space: r.space_id, key });
      }
      return json({ status: 'approved', account: r.account_id, token: await newDevice(env, r.account_id, r.label, scope), space: r.space_id, key });
    }
    return json({ status: 'approved', space: r.space_id, me: r.person_id, key });
  }
  if (seg[0] === 'invites' && seg[1] && seg.length === 2 && method === 'GET') {
    const r = await takeCode(env, 'rejoin', seg[1], { consume: false }).catch(() => null);
    if (r) {
      const s = await first(env, 'SELECT name FROM spaces WHERE id = ?', r.space_id);
      const p = await first(env, 'SELECT display_name, account_id FROM people WHERE id = ? AND deleted = 0', r.person_id);
      const from = await first(env, 'SELECT display_name FROM people WHERE space_id = ? AND account_id = ? AND deleted = 0', r.space_id, r.account_id);
      if (!s || !p) fail(404, 'That link has already been used.');
      return json({ space: s.name, as: p.display_name, from: from?.display_name || 'Someone', rejoin: true, mine: !!p.account_id && (await maybeAuth(request, env))?.accountId === p.account_id });
    }
    const c = await takeCode(env, 'invite', seg[1], { consume: false, ip: clientIp(request) });
    const s = await first(env, 'SELECT name FROM spaces WHERE id = ?', c.space_id);
    const p = await first(env, 'SELECT display_name, account_id FROM people WHERE id = ?', c.person_id);
    const from = await first(env, 'SELECT display_name FROM people WHERE space_id = ? AND account_id = ? AND deleted = 0', c.space_id, c.account_id);
    if (!s || !p || p.account_id) fail(404, 'That invite has already been used.');
    return json({ space: s.name, as: p.display_name, from: from?.display_name || 'Someone' });
  }

  const me = await auth(request, env, seg[0] === 'spaces' && seg[2] === 'live'
    ? (request.headers.get('sec-websocket-protocol') || '').split(',').map((s) => s.trim()).find((s) => s !== 'heartmap')
    : undefined);

  if (path === '/api/me' && method === 'GET') {
    const mine = await all(env, `SELECT s.id, s.name, s.shape, s.family, s.e2e, p.id AS me, p.nick, p.picture_own FROM people p JOIN spaces s ON s.id = p.space_id
      WHERE p.account_id = ? AND p.deleted = 0 ORDER BY s.created_at`, me.accountId);
    const spaces = await Promise.all(mine.filter((s) => inScope(me.scope, s.id)).map(async ({ picture_own, ...s }) => ({ ...s, picture: await myPicture(env, s.me, picture_own), nick: await openNick(env, s.id, s.me, s.nick), family: !!s.family, e2e: !!s.e2e, news_at: await newsAt(env, s, me.accountId) })));
    const d = await first(env, 'SELECT push_endpoint IS NOT NULL AS push FROM devices WHERE id = ?', me.deviceId);
    return json({ account: me.accountId, device: me.deviceId, push: !!d?.push, apns: apnsReady(env), spaces, limited: !!me.scope, apple: await appleState(env, me) });
  }
  if (path === '/api/me' && method === 'DELETE') {
    // A device let into some of the spaces can't erase the others, which it isn't shown in full.
    const mine = await all(env, 'SELECT space_id FROM people WHERE account_id = ? AND deleted = 0', me.accountId);
    if (mine.some((p) => !inScope(me.scope, p.space_id))) fail(403, "You're in more spaces than this device can open. Delete your data from a device that has them all.");
    await deleteAccount(env, ctx, me.accountId);
    return json({ ok: true });
  }
  if (path === '/api/link' && method === 'POST') {
    const code = await newCode(env, 'link', { account_id: me.accountId, scope: me.scope }, LINK_TTL);
    return json({ code, expires_at: Date.now() + LINK_TTL });
  }
  if (path === '/api/devices' && method === 'GET') {
    const list = await all(env, 'SELECT id, label, created_at, last_used, push_endpoint IS NOT NULL AS push FROM devices WHERE account_id = ? ORDER BY last_used DESC', me.accountId);
    return json(list.map((d) => ({ ...d, push: !!d.push, current: d.id === me.deviceId })));
  }
  if (seg[0] === 'devices' && seg[1] && method === 'DELETE') {
    const id = seg[1] === 'this' ? me.deviceId : seg[1];
    await run(env, 'DELETE FROM devices WHERE id = ? AND account_id = ?', id, me.accountId);
    return json({ ok: true });
  }
  if (path === '/api/push/key' && method === 'GET') return json({ key: (await vapidKeys(env)).pub });
  if (path === '/api/push' && method === 'POST') {
    const b = await body(request);
    let key = null;
    if (validApns(b.endpoint)) {
      if (!apnsReady(env)) fail(409, "iPhone notifications aren't ready yet. Try again soon.");
      if (!validPushKey(b.key)) fail(400, 'Bad notification key.');
      key = await sealText(env, pushKeyAad(me.deviceId), b.key);
      // One phone, one sign-in: an earlier sign-in on this iPhone stops getting its notifications.
      await run(env, 'UPDATE devices SET push_endpoint = NULL, push_key = NULL WHERE push_endpoint = ? AND id != ?', b.endpoint, me.deviceId);
    } else if (b.endpoint != null && !validEndpoint(b.endpoint)) fail(400, 'That push service is not supported.');
    await run(env, 'UPDATE devices SET push_endpoint = ?, push_key = ? WHERE id = ?', b.endpoint ?? null, key, me.deviceId);
    return json({ ok: true });
  }
  // Apps up to 1.23 could hand the phone to a kid, and pause its notifications meanwhile. Nothing is paused any more.
  if (path === '/api/handed' && method === 'POST') return json({ ok: true });
  if (path === '/api/notices' && method === 'GET') {
    const only = me.scope ? ` AND space_id IN (${me.scope.map(() => '?').join(',')})` : '', ids = me.scope || [];
    const list = await openAll(env, 'notices', await all(env, `SELECT id, space_id, kind, title, body, extra, created_at FROM notices WHERE account_id = ? AND seen = 0${only} ORDER BY created_at DESC LIMIT 10`, me.accountId, ...ids), me.accountId);
    await run(env, `UPDATE notices SET seen = 1 WHERE account_id = ? AND seen = 0${only}`, me.accountId, ...ids);
    await run(env, 'DELETE FROM notices WHERE account_id = ? AND created_at < ?', me.accountId, Date.now() - 30 * 86400e3);
    return json(list.map(withExtra));
  }
  // The app's own list of notifications (the bell): the last 30 days, read or not. Unlike /api/notices, looking here
  // doesn't mark them as shown, so a push on its way still has its words.
  if (path === '/api/bell' && method === 'GET') {
    const only = me.scope ? ` AND (n.space_id IS NULL OR n.space_id IN (${me.scope.map(() => '?').join(',')}))` : '', ids = me.scope || [];
    const now = Date.now();
    await run(env, 'UPDATE accounts SET bell_at = ? WHERE id = ? AND bell_at IS NULL', now, me.accountId);
    // Someone who has left a space, or muted it: gone from the list, and there without a dot.
    const rows = await all(env, `SELECT n.id, n.space_id, n.kind, n.title, n.body, n.extra, n.created_at, p.quiet FROM notices n LEFT JOIN people p ON p.space_id = n.space_id AND p.account_id = n.account_id AND p.deleted = 0
      WHERE n.account_id = ? AND n.created_at > ? AND (n.space_id IS NULL OR p.id IS NOT NULL)${only} ORDER BY n.created_at DESC LIMIT 60`, me.accountId, now - 30 * 86400e3, ...ids);
    const list = (await openAll(env, 'notices', rows, me.accountId)).map(({ quiet, ...n }) => ({ ...withExtra(n), quiet: !!quiet }));
    return json({ at: (await first(env, 'SELECT bell_at FROM accounts WHERE id = ?', me.accountId)).bell_at, list });
  }
  if (path === '/api/bell' && method === 'PUT') {
    const at = Number((await body(request)).at);
    if (!Number.isSafeInteger(at) || at < 0) fail(400, 'Bad time.');
    await run(env, 'UPDATE accounts SET bell_at = MAX(COALESCE(bell_at, 0), ?) WHERE id = ?', Math.min(at, Date.now()), me.accountId);
    return json({ ok: true });
  }
  if (path === '/api/geo' && method === 'GET') return json(await geo(url, env, me.accountId), 200, { 'cache-control': 'private, max-age=3600' });

  if (path === '/api/invites/' + seg[1] + '/accept' && seg[0] === 'invites' && method === 'POST') {
    const b = await body(request);
    const c = await takeCode(env, 'invite', seg[1], { consume: false, ip: clientIp(request) });
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND deleted = 0', c.person_id);
    if (!p || p.account_id || p.gone) fail(404, 'That invite has already been used.');
    if (await first(env, 'SELECT id FROM people WHERE space_id = ? AND account_id = ? AND deleted = 0', c.space_id, me.accountId)) fail(409, 'You are already in this space.');
    await spaceRoom(env, me.accountId);
    await run(env, 'DELETE FROM codes WHERE code = ?', c.code);
    await widen(env, me, [c.space_id]); // it opens nothing until someone approves and the person is this account's
    if (validTimezone(b.timezone)) await run(env, 'UPDATE people SET timezone = ? WHERE id = ?', b.timezone, p.id);
    const d = await first(env, 'SELECT label FROM devices WHERE id = ?', me.deviceId);
    return json(await askToJoin(env, ctx, c.space_id, p, 'invite', me.accountId, b.label || d?.label, b.pub, await sealNick(env, c.space_id, p.id, b.nick)), 202);
  }

  if (path === '/api/spaces' && method === 'POST') {
    const b = await body(request);
    await spaceRoom(env, me.accountId);
    const name = cleanText(b.me?.name, LIMITS.name) || fail(400, 'Tell us your name.');
    // Two people (partner) or a circle (others, up to MAX_PEOPLE in all).
    const others = (Array.isArray(b.others) ? b.others : b.partner ? [b.partner] : [])
      .map((o) => ({ name: cleanText(o?.name, LIMITS.name), color: o?.color, local: o?.local || o?.kid ? 1 : 0, kid: o?.kid ? 1 : 0, relation: cleanText(o?.relation, LIMITS.relation) })).filter((o) => o.name).slice(0, MAX_PEOPLE - 1);
    const members = others.filter((o) => !o.local).length;
    const shape = members > 1 ? 'circle' : members ? 'two' : 'solo';
    const tz = validTimezone(b.me?.timezone) ? b.me.timezone : 'UTC';
    const space = uid(), meId = uid(), now = Date.now();
    const ids = others.map(() => uid());
    const family = b.family ? 1 : 0;
    const title = cleanText(b.name, 60) || (family ? `${name}'s family` : shape === 'circle' ? `${name}'s circle` : shape === 'two' ? `${name} & ${others.find((o) => !o.local).name}` : `${name}'s journal`);
    // A family is run by whoever starts it (and the admins they pick); a circle votes, unless they change it.
    const labels = await Promise.all(others.map((o, i) => (o.relation ? seal(env, 'people', { relation: o.relation }, space, ids[i]) : {})));
    await env.DB.batch([
      q(env, 'INSERT INTO spaces (id, name, shape, family, remove_rule, rev, created_at, created_by) VALUES (?, ?, ?, ?, ?, 1, ?, ?)', space, title, shape, family, family ? 'creator' : 'majority', now, meId),
      q(env, 'INSERT INTO people (id, space_id, display_name, color, account_id, timezone, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)', meId, space, name, cleanColor(b.me?.color, COLORS[0]), me.accountId, tz, now),
      ...others.map((o, i) => q(env, 'INSERT INTO people (id, space_id, display_name, color, account_id, timezone, local, kid, home_name, relation, added_by, rev, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1, ?)', ids[i], space, o.name, cleanColor(o.color, COLORS[(i + 1) % COLORS.length]), tz, o.local, o.kid, labels[i].home_name ?? null, labels[i].relation ?? null, meId, now)),
      ...others.flatMap((o, i) => (o.kid ? [addGuardian(env, space, ids[i], meId)] : [])),
    ]);
    await widen(env, me, [space]);
    const invites = [];
    for (const [i, id] of ids.entries()) if (!others[i].local) invites.push({ person: id, name: others[i].name, code: await newCode(env, 'invite', { account_id: me.accountId, space_id: space, person_id: id }, INVITE_TTL) });
    return json({ space, me: meId, shape, invite: invites[0]?.code || null, invites }, 201);
  }

  if (seg[0] !== 'spaces' || !seg[1]) fail(404, 'Not found.');
  const space = seg[1];
  let person = await member(env, me, space);
  // Writing as a profile on this phone: the header names one; anything else writes as yourself.
  const asId = request.headers.get('x-heartmap-as');
  const actor = asId && asId !== person.id
    ? (await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND local = 1 AND deleted = 0', asId, space)) || fail(403, 'That profile is not in this space.')
    : person;
  const rest = seg.slice(2);
  // Apps up to 1.23 could hand the phone to a kid. Nothing is answered as one now: that phone asks for a parent.
  if (actor.kid) fail(403, NOT_FOR_KIDS);
  const changed = (rev, extra = {}) => { poke(env, ctx, space, { type: 'changed', rev, ...extra }); return json({ rev }); };
  const e2e = !!(await first(env, 'SELECT e2e FROM spaces WHERE id = ?', space))?.e2e;

  if (rest[0] === 'live') {
    if (request.headers.get('upgrade') !== 'websocket') fail(426, 'WebSocket only.');
    const stub = env.HUB.get(env.HUB.idFromName(space));
    const h = new Headers(request.headers);
    h.set('x-account', me.accountId); h.set('x-person', person.id);
    return stub.fetch(new Request(request, { headers: h }));
  }
  if (rest[0] === 'sync' && method === 'GET') {
    return json(await syncSince(env, space, Math.max(0, parseInt(url.searchParams.get('since'), 10) || 0), person,
      { device: me.deviceId, who: me, e2eClient: request.headers.get('x-heartmap-e2e') === '1', journals: url.searchParams.get('journals') === '1',
        seen: url.searchParams.has('seen') ? Math.max(0, parseInt(url.searchParams.get('seen'), 10) || 0) : null }));
  }
  if (rest[0] === 'seen' && method === 'PUT') return saveSeen(env, space, person, await body(request));
  if (rest[0] === 'privacy') return privacyRoute(env, ctx, request, space, person, me, actor, rest, changed);
  if (rest.length === 0 && method === 'PATCH') {
    const b = await body(request);
    const s = await first(env, 'SELECT name, long_distance, remove_rule FROM spaces WHERE id = ?', space);
    const name = 'name' in b ? cleanText(b.name, 60) || fail(400, 'Give your space a name.') : s.name;
    const ld = 'long_distance' in b ? (b.long_distance ? 1 : 0) : s.long_distance;
    let rule = s.remove_rule;
    if ('remove_rule' in b && b.remove_rule !== rule) {
      if (!REMOVE_RULES.includes(b.remove_rule)) fail(400, 'Pick creator, majority or all.');
      const run = await adminsOf(env, space);
      if (run.length && !run.some((c) => c.id === person.id)) fail(403, `Only ${run[0].display_name}${run.length > 1 ? ' and the other admins' : ', who started this space,'} can change how people are removed.`);
      rule = b.remove_rule;
    }
    const rev = await bump(env, space);
    await run(env, 'UPDATE spaces SET name = ?, long_distance = ?, remove_rule = ? WHERE id = ?', name, ld, rule, space);
    if (rule !== s.remove_rule) await settleVotes(env, ctx, space);
    return changed(rev);
  }
  // Your own name for this space; empty goes back to the one everyone sees. Nobody else is told, so nothing is poked.
  if (rest[0] === 'nick' && rest.length === 1 && method === 'PUT') {
    const sealed = await sealNick(env, space, person.id, (await body(request)).nick);
    await run(env, 'UPDATE people SET nick = ? WHERE id = ?', sealed, person.id);
    return json({ nick: await openNick(env, space, person.id, sealed) });
  }
  // Your own quick taps here; null goes back to the usual ones. Nobody else is told, like your name for the space.
  if (rest[0] === 'quick' && rest.length === 1 && method === 'PUT') {
    const sealed = await sealTaps(env, space, person.id, (await body(request)).taps, e2e);
    await run(env, 'UPDATE people SET taps = ? WHERE id = ?', sealed, person.id);
    return json({ taps: await openTaps(env, space, person.id, sealed) });
  }
  if (rest[0] === 'people' && rest[1] && method === 'PUT') {
    const b = await body(request);
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) fail(404, 'No such person.');
    // A kid's page is kept by their parents.
    if (p.kid) await mustLookAfter(env, space, person, p);
    await open(env, 'people', p);
    const relation = 'relation' in b ? cleanText(b.relation, LIMITS.relation) : p.relation;
    const bday = 'birthday' in b ? cleanBirthday(b.birthday) : { md: p.birthday, year: p.birth_year };
    const home = 'home' in b ? cleanHome(b.home) : { name: p.home_name, lat: p.home_lat, lng: p.home_lng };
    const rev = await bump(env, space);
    const t = await seal(env, 'people', { home_name: home.name, home_lat: home.lat, home_lng: home.lng, relation, birth_year: bday.year }, space, p.id);
    await run(env, 'UPDATE people SET display_name = ?, color = ?, timezone = ?, home_name = ?, home_lat = ?, home_lng = ?, relation = ?, birth_year = ?, birthday = ?, rev = ?, updated_at = ? WHERE id = ?',
      cleanText(b.name, LIMITS.name) || p.display_name, cleanColor(b.color, p.color), validTimezone(b.timezone) ? b.timezone : p.timezone,
      t.home_name, t.home_lat, t.home_lng, t.relation, t.birth_year, bday.md, rev, Date.now(), p.id);
    return changed(rev);
  }
  if (rest[0] === 'people' && !rest[1] && method === 'POST') {
    const b = await body(request);
    const n = await first(env, 'SELECT COUNT(*) AS n FROM people WHERE space_id = ? AND deleted = 0 AND gone = 0', space);
    if (n.n >= MAX_PEOPLE) fail(400, `A space holds up to ${MAX_PEOPLE} people.`);
    const id = uid(), name = cleanText(b.name, LIMITS.name) || fail(400, 'Give them a name.');
    const relation = cleanText(b.relation, LIMITS.relation), bday = cleanBirthday(b.birthday);
    const t = relation || bday.year ? await seal(env, 'people', { relation, birth_year: bday.year }, space, id) : {};
    const rev = await bump(env, space);
    await env.DB.batch([
      q(env, 'INSERT INTO people (id, space_id, display_name, color, account_id, timezone, local, kid, home_name, relation, birth_year, birthday, added_by, rev, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, space, name, cleanColor(b.color, COLORS[n.n % COLORS.length]), person.timezone, b.local || b.kid ? 1 : 0, b.kid ? 1 : 0, t.home_name ?? null, t.relation ?? null, t.birth_year ?? null, bday.md, person.id, rev, Date.now()),
      ...(b.kid ? (await parentsFrom(env, space, b.parents, person.id)).map((pid) => addGuardian(env, space, id, pid)) : []),
      reshape(env, space),
    ]);
    poke(env, ctx, space, { type: 'changed', rev });
    return json({ rev, id }, 201);
  }
  if (rest[0] === 'people' && rest[1] && ['kid', 'parents'].includes(rest[2]) && method === 'POST') {
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) fail(404, 'No such person.');
    return kidRoute(env, ctx, { request, space, person, actor, p, what: rest[2], changed });
  }
  // Takes someone's picture away. Setting one is a photo with a person_id (savePhoto).
  if (rest[0] === 'people' && rest[1] && rest[2] === 'picture' && !rest[3] && method === 'DELETE') {
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) fail(404, 'No such person.');
    if (!(await mayPicture(env, space, person, p))) fail(403, pictureNo(p));
    // Your own goes from this space only, and stays away; with ?back=1 your usual one comes back in its place (your
    // phone brings it); with ?all=1 the usual one goes from all your spaces.
    const mine = p.id === person.id, everywhere = mine && url.searchParams.get('all') === '1' && await opensAll(env, me);
    const own = mine && !everywhere && url.searchParams.get('back') !== '1' ? 1 : 0;
    if (everywhere) for (const o of await all(env, 'SELECT id, space_id FROM people WHERE account_id = ? AND id != ? AND deleted = 0 AND picture_own = 0', me.accountId, p.id)) {
      const r = await bump(env, o.space_id);
      await erasePicture(env, o.id, r);
      await run(env, 'UPDATE people SET rev = ?, updated_at = ? WHERE id = ?', r, Date.now(), o.id);
      poke(env, ctx, o.space_id, { type: 'changed', rev: r });
    }
    const rev = await bump(env, space);
    await erasePicture(env, p.id, rev);
    await run(env, 'UPDATE people SET picture_own = ?, rev = ?, updated_at = ? WHERE id = ?', own, rev, Date.now(), p.id);
    return changed(rev);
  }
  // Whoever runs the space can hide someone's picture from everyone else in it (they still see it themselves). It
  // stays hidden when they change it. Once nobody runs the space, anyone can show it again.
  if (rest[0] === 'people' && rest[1] && rest[2] === 'picture' && rest[3] === 'hidden' && method === 'POST') {
    const b = await body(request);
    if (actor !== person) fail(400, 'Switch back to yourself first.');
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) fail(404, 'No such person.');
    const run_ = await adminsOf(env, space);
    if (!run_.some((a) => a.id === person.id) && (b.on || run_.length)) fail(403, 'Only an admin can hide a picture.');
    if (b.on && p.id === person.id) fail(400, 'Remove your own picture instead.');
    if (b.on && p.id === (await creatorOf(env, space))?.id) fail(403, `${p.display_name} started this space, so their picture stays.`);
    const rev = await bump(env, space);
    await env.DB.batch([
      q(env, 'UPDATE people SET picture_hidden = ?, rev = ?, updated_at = ? WHERE id = ?', b.on ? 1 : 0, rev, Date.now(), p.id),
      q(env, 'UPDATE photos SET rev = ? WHERE person_id = ? AND deleted = 0', rev, p.id),
    ]);
    return changed(rev);
  }
  // The switches and questions of apps up to 1.23.
  if (method === 'POST' && (rest[0] === 'asks' || (rest[0] === 'people' && rest[2] === 'can'))) fail(410, NOT_FOR_KIDS);
  // Admins help whoever started the space run it. Whoever started it picks them; once they've left, the admins do.
  if (rest[0] === 'people' && rest[1] && rest[2] === 'admin' && method === 'POST') {
    const b = await body(request);
    if (actor !== person) fail(400, 'Switch back to yourself first.');
    const creator = await creatorOf(env, space), run_ = await adminsOf(env, space);
    if (creator ? creator.id !== person.id : !run_.some((a) => a.id === person.id)) fail(403, creator ? `Only ${creator.display_name}, who started this space, can pick admins.` : 'Only an admin can pick admins.');
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) fail(404, 'No such person.');
    if (p.id === creator?.id) fail(400, 'Whoever started the space always runs it.');
    if (!p.account_id || p.local) fail(400, `${p.display_name} has to join first.`);
    const rev = await bump(env, space);
    await run(env, 'UPDATE people SET admin = ?, rev = ?, updated_at = ? WHERE id = ?', b.admin ? 1 : 0, rev, Date.now(), p.id);
    if (b.admin && !p.admin) {
      const s = await first(env, 'SELECT name FROM spaces WHERE id = ?', space);
      await notify(env, [p.account_id], { space_id: space, kind: 'admin', title: `You're an admin of ${s.name} now`, body: `${person.display_name} asked you to help run it.` }, fetch, ctx);
    }
    return changed(rev);
  }
  // Leaving: always yours to do.
  if (rest[0] === 'leave' && method === 'POST') {
    if (actor !== person) fail(400, 'Switch back to yourself to leave.');
    // Nobody else joined: there is no one to keep it for, so the space goes.
    if (!(await otherAccounts(env, space, me.accountId)).length) { await wipeSpace(env, space); return json({ rev: null, erased: true }); }
    return json({ rev: await removePerson(env, ctx, space, person, 'left', me.accountId) });
  }
  // Removing someone who joined: by the space's rule. A vote (POST) or taking your vote back (DELETE).
  if (rest[0] === 'people' && rest[1] && rest[2] === 'remove' && (method === 'POST' || method === 'DELETE')) {
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) fail(404, 'No such person.');
    if (p.id === person.id) fail(400, 'To go, leave the space instead.');
    if (!p.account_id || p.local) fail(400, `${p.display_name} hasn't joined; remove them from their page instead.`);
    const s = await first(env, 'SELECT remove_rule FROM spaces WHERE id = ?', space);
    // Parents never decide about each other.
    if ((await all(env, SHARE_A_KID, person.id)).some((r) => r.person_id === p.id)) fail(403, `You and ${p.display_name} are parents here. Neither can remove the other.`);
    if (method === 'DELETE') {
      await run(env, 'DELETE FROM removal_votes WHERE space_id = ? AND target = ? AND voter = ?', space, p.id, person.id);
      return changed(await bump(env, space));
    }
    const deciders = s.remove_rule === 'creator' ? await adminsOf(env, space) : [];
    if (deciders.length) {
      if (!deciders.some((a) => a.id === person.id)) fail(403, `In this space only ${deciders.map((a) => a.display_name).join(' or ')} can remove people.`);
      if (p.id === (await creatorOf(env, space))?.id) fail(403, `${p.display_name} started this space and can't be removed.`);
      return json({ removed: true, rev: await removePerson(env, ctx, space, p, `${person.display_name} removed you.`, me.accountId) });
    }
    const now = Date.now();
    await run(env, 'DELETE FROM removal_votes WHERE space_id = ? AND at <= ?', space, now - VOTE_TTL);
    const before = await first(env, 'SELECT COUNT(*) AS n FROM removal_votes WHERE space_id = ? AND target = ?', space, p.id);
    await run(env, 'INSERT OR REPLACE INTO removal_votes (space_id, target, voter, at) VALUES (?, ?, ?, COALESCE((SELECT MIN(at) FROM removal_votes WHERE space_id = ? AND target = ?), ?))',
      space, p.id, person.id, space, p.id, now);
    const voters = await votersOn(env, space, p.id);
    const needed = votesNeeded(s.remove_rule, voters.length);
    const votes = (await all(env, 'SELECT voter FROM removal_votes WHERE space_id = ? AND target = ?', space, p.id)).filter((v) => voters.some((x) => x.id === v.voter)).length;
    if (votes >= needed) {
      return json({ removed: true, rev: await removePerson(env, ctx, space, p, s.remove_rule === 'all' ? 'Everyone else agreed.' : 'Most of the circle agreed.', me.accountId) });
    }
    const rev = await bump(env, space);
    poke(env, ctx, space, { type: 'changed', rev, except: p.account_id });
    if (!before.n) {
      await notify(env, voters.map((v) => v.account_id).filter((a) => a !== me.accountId), {
        space_id: space, kind: 'vote', title: `${person.display_name} wants to remove ${p.display_name}`,
        body: `${needed === voters.length ? 'Everyone else' : `${needed} of ${voters.length}`} need to agree within 7 days. Open Heartmap to decide.`,
      }, fetch, ctx);
    }
    return json({ removed: false, votes, needed, rev });
  }
  if (rest[0] === 'people' && rest[1] && method === 'DELETE') {
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', rest[1], space);
    if (!p) return json({ rev: null });
    if (p.account_id) fail(409, `${p.display_name} has joined; only people who haven't joined yet can be removed.`);
    if (p.kid) {
      await mustLookAfter(env, space, person, p);
      if (url.searchParams.get('all') === '1') await eraseKid(env, space, person, p);
    } else if (p.local && await first(env, 'SELECT 1 FROM moments WHERE written_by = ? AND deleted = 0 LIMIT 1', p.id)) fail(409, `${p.display_name} has written moments. Delete or move those first.`);
    const rev = await bump(env, space);
    await erasePicture(env, p.id, rev);
    await env.DB.batch([
      q(env, 'UPDATE people SET deleted = 1, rev = ?, updated_at = ? WHERE id = ?', rev, Date.now(), p.id),
      q(env, 'DELETE FROM codes WHERE person_id = ?', p.id),
      q(env, 'DELETE FROM moment_people WHERE person_id = ?', p.id),
      q(env, 'UPDATE notes SET deleted = 1, rev = ?, updated_at = ? WHERE about = ? AND deleted = 0', rev, Date.now(), p.id),
      reshape(env, space),
    ]);
    return changed(rev);
  }
  if (rest[0] === 'invite' && method === 'POST') {
    const b = await body(request);
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', b.person, space);
    if (!p) fail(404, 'No such person.');
    if (p.account_id === me.accountId) fail(400, 'To use Heartmap on another device of yours, get a device code.');
    if (p.local && !p.kid) fail(400, `${p.display_name} is a profile on this phone; there is nobody to invite.`);
    if (p.kid) await mustLookAfter(env, space, person, p);
    if (!p.account_id) await oldEnough(env, p);
    const kind = p.account_id ? 'rejoin' : 'invite', ttl = p.account_id ? REJOIN_TTL : INVITE_TTL;
    await run(env, 'DELETE FROM codes WHERE kind = ? AND person_id = ?', kind, p.id);
    const code = await newCode(env, kind, { account_id: me.accountId, space_id: space, person_id: p.id }, ttl);
    return json({ code, expires_at: Date.now() + ttl, rejoin: kind === 'rejoin' });
  }
  if (rest[0] === 'requests' && rest[1] && method === 'POST') {
    const b = await body(request, 8e3);
    const r = await first(env, "SELECT * FROM join_requests WHERE id = ? AND space_id = ? AND status = 'pending'", rest[1], space);
    if (!r || r.expires_at < Date.now()) fail(404, 'That request has expired. Ask them to get a new link.');
    const p = await first(env, 'SELECT * FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', r.person_id, space);
    if (p?.kid) await mustLookAfter(env, space, person, p);
    if (!b.approve || !p) {
      await run(env, "UPDATE join_requests SET status = 'denied', decided_by = ? WHERE id = ?", person.id, r.id);
      return changed(await bump(env, space));
    }
    if (r.kind === 'invite') {
      if (p.account_id) fail(409, `${p.display_name} has already joined.`);
      await oldEnough(env, p);
      if (await first(env, 'SELECT id FROM people WHERE space_id = ? AND account_id = ? AND deleted = 0', space, r.account_id)) fail(409, 'That device is already in this space.');
    } else if (p.account_id !== r.account_id) fail(409, `${p.display_name} isn't in this space any more.`);
    const rev = await bump(env, space);
    await env.DB.batch([
      // In a private space the approving phone sends the space key wrapped for the new device's public key.
      // Approved by your own device, the new one can open what that one can; by anyone else, this space only.
      q(env, "UPDATE join_requests SET status = 'approved', decided_by = ?, wrapped = ?, scope = ? WHERE id = ?", person.id,
        r.pub && typeof b.wrapped === 'string' && b.wrapped.length < 2000 ? b.wrapped : null,
        r.account_id === me.accountId ? me.scope && JSON.stringify(me.scope) : JSON.stringify([space]), r.id),
      ...(r.kind === 'invite' ? [q(env, 'UPDATE people SET account_id = ?, local = 0, kid = 0, nick = ?, rev = ?, updated_at = ? WHERE id = ?', r.account_id, r.nick, rev, Date.now(), p.id), reshape(env, space)] : []),
    ]);
    if (r.kind === 'invite') {
      const others = (await otherAccounts(env, space, r.account_id)).filter((a) => a !== me.accountId);
      await notify(env, others, { space_id: space, kind: 'joined', title: `${p.display_name} joined Heartmap`, body: `${person.display_name} let them in.` }, fetch, ctx);
    }
    return changed(rev);
  }
  // Hide (or show) photos when presenting. Anyone who can see a photo can mark it, for everyone in the space.
  if (rest[0] === 'photos' && rest[1] === 'discreet' && method === 'POST') {
    const b = await body(request);
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter((id) => ID.test(id)).slice(0, 500);
    if (!ids.length) fail(400, 'Pick some photos.');
    const rows = await all(env, `SELECT p.id FROM photos p JOIN moments m ON m.id = p.moment_id WHERE p.space_id = ? AND p.deleted = 0
      AND p.id IN (${ids.map(() => '?').join(',')}) AND ${VISIBLE}`, space, ...ids, person.id, person.id);
    if (!rows.length) return json({ rev: null });
    const rev = await bump(env, space);
    await run(env, `UPDATE photos SET discreet = ?, rev = ?, updated_at = ? WHERE id IN (${rows.map(() => '?').join(',')})`, b.discreet ? 1 : 0, rev, Date.now(), ...rows.map((r) => r.id));
    return changed(rev);
  }
  // Put a moment's photos in a new order (the first one is its cover). Photos not listed keep their place after these.
  if (rest[0] === 'photos' && rest[1] === 'order' && method === 'POST') {
    const b = await body(request);
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter((id) => ID.test(id)).slice(0, 500);
    if (!ID.test(b.moment_id || '') || !ids.length) fail(400, 'Pick a moment and its photos.');
    const on = await visibleMoment(env, space, person.id, b.moment_id);
    if (!on) return json({ rev: null });
    const rows = await all(env, 'SELECT id FROM photos WHERE space_id = ? AND moment_id = ? AND deleted = 0', space, b.moment_id);
    const have = new Set(rows.map((r) => r.id));
    const order = [...new Set(ids)].filter((id) => have.has(id));
    if (!order.length) return json({ rev: null });
    const rev = await bump(env, space), now = Date.now();
    await env.DB.batch([
      ...order.map((id, i) => q(env, 'UPDATE photos SET pos = ?, rev = ?, updated_at = ? WHERE id = ?', i, rev, now, id)),
      // Photos left out (added on another phone meanwhile) go after, in the order they had.
      q(env, `UPDATE photos SET pos = NULL, rev = ?, updated_at = ? WHERE space_id = ? AND moment_id = ? AND deleted = 0 AND pos IS NOT NULL
        AND id NOT IN (${order.map(() => '?').join(',')})`, rev, now, space, b.moment_id, ...order),
      await logEdit(env, space, b.moment_id, actor.id, 'photos_reordered', {}, now, rev),
    ]);
    return changed(rev);
  }
  if (rest[0] === 'moments' && rest[1] && method === 'PUT') {
    const b = await body(request, MOMENT_BODY);
    // `from` shares a moment from another space into this one as a new moment. A retry finds it made already.
    const made = b.from && ID.test(rest[1]) && await first(env, 'SELECT 1 FROM moments WHERE id = ?', rest[1]);
    const from = b.from && !made ? await shareSource(env, me, space, b.from) : null;
    const rev = await saveMoment(env, space, person, rest[1], b, actor, e2e, from);
    if (from) poke(env, ctx, from.m.space_id, { type: 'changed', rev: from.rev });
    return changed(rev);
  }
  if (rest[0] === 'moments' && rest[1] && method === 'GET') {
    const m = await open(env, 'moments', await visibleMoment(env, space, person.id, rest[1]));
    if (!m) fail(404, 'That moment is gone.');
    if (rest[2] === 'share') return json({ spaces: await shareInfo(env, me, space, person, m) });
    if (rest[2]) fail(404, 'Not found.');
    const w = await all(env, 'SELECT person_id FROM moment_people WHERE moment_id = ?', m.id);
    return json({ ...Object.fromEntries(['id', ...EDIT_FIELDS, 'lat', 'lng', 'rev'].map((k) => [k, m[k]])), with: w.map((x) => x.person_id) });
  }
  if (rest[0] === 'moments' && rest[1] && method === 'DELETE') {
    const rev = await deleteMoment(env, space, person, rest[1]);
    return rev ? changed(rev) : json({ rev: null });
  }
  if (rest[0] === 'comments' && rest[1] && method === 'PUT') {
    const b = await body(request);
    if (!ID.test(rest[1]) || !(ID.test(b.moment_id || '') || (!b.moment_id && ID.test(b.post_id || '')))) fail(400, 'Bad id.');
    if (!b.moment_id) return savePostComment(env, ctx, { space, me, person, actor, e2e, id: rest[1], b, changed });
    const text = cleanOr(b.body, e2e, 2000) || fail(400, 'Write something first.');
    const m = await open(env, 'moments', await visibleMoment(env, space, person.id, b.moment_id));
    if (!m) fail(404, 'That moment is gone.');
    const old = await open(env, 'comments', await first(env, 'SELECT * FROM comments WHERE id = ?', rest[1]));
    // Locking (or unlocking) a comment as the space changes over can be done by anyone who sees it; nothing else.
    const reseal = !!b.reseal && old && !old.deleted && !!old.e2e !== e2e;
    if (b.reseal && old && !old.deleted && !reseal && old.space_id === space) return json({ rev: old.rev });
    if (old?.post_id) fail(400, 'That comment is on the wall.');
    if (old && (old.space_id !== space || (old.person_id !== actor.id && !reseal))) fail(403, 'Only the person who wrote a comment can change it.');
    if (old && old.body === text && !old.deleted) return json({ rev: old.rev });
    const parent = old ? null : await repliesTo(env, b.parent_id, { space, moment: b.moment_id });
    const rev = await bump(env, space);
    const now = Date.now();
    await run(env, `INSERT INTO comments (id, space_id, moment_id, person_id, parent_id, body, created_at, edited, e2e, rev, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0)
      ON CONFLICT(id) DO UPDATE SET body = excluded.body, edited = ${reseal ? 'edited' : 1}, e2e = excluded.e2e, rev = excluded.rev, updated_at = excluded.updated_at`,
    rest[1], space, b.moment_id, actor.id, parent?.id ?? null, (await seal(env, 'comments', { body: text }, space, rest[1])).body, now, e2e ? 1 : 0, rev, now);
    if (!old) {
      const to = await accountsSeeing(env, space, b.moment_id, me.accountId), answered = await commenter(env, parent), on = isE2E(m.title) ? 'a moment' : m.title;
      const n = { id: `comment:${rest[1]}`, space_id: space, from: actor.id, kind: 'comment', body: e2e ? null : text.slice(0, 140) };
      if (to.includes(answered)) await notify(env, [answered], { ...n, title: `${actor.display_name} replied to your comment on ${on}` }, fetch, ctx);
      const others = to.filter((a) => a !== answered);
      if (others.length) await notify(env, others, { ...n, title: `${actor.display_name} commented on ${on}` }, fetch, ctx);
    }
    return changed(rev);
  }
  if (rest[0] === 'comments' && rest[1] && method === 'DELETE') {
    const c = await first(env, 'SELECT person_id, post_id FROM comments WHERE id = ? AND space_id = ? AND deleted = 0', rest[1], space);
    if (!c) return json({ rev: null });
    if (c.person_id !== actor.id && !(await mayTakeDownComment(env, space, person, c))) fail(403, 'Only the person who wrote a comment can delete it.');
    const rev = await bump(env, space);
    await env.DB.batch([
      q(env, "UPDATE comments SET deleted = 1, body = '', rev = ?, updated_at = ? WHERE id = ?", rev, Date.now(), rest[1]),
      q(env, 'UPDATE reactions SET deleted = 1, rev = ?, updated_at = ? WHERE target = ? AND deleted = 0', rev, Date.now(), rest[1]),
      q(env, 'DELETE FROM reports WHERE target = ?', rest[1]),
    ]);
    return changed(rev);
  }
  if (['posts', 'reactions', 'hides', 'reports', 'quiet'].includes(rest[0])) return wallRoute(env, ctx, { request, method, rest, space, me, person, actor, e2e, changed });
  // Little things (anyone in the space adds, edits or deletes) and gift ideas (only the author ever sees one).
  const seesGift = async (n) => n.author === person.id || (!!n.shared && await isParentOf(env, person, n.about));
  // A gift idea wakes only the devices of whoever can see it.
  const pokeNote = async (rev, n) => {
    if (n.kind !== 'gift') return poke(env, ctx, space, { type: 'changed', rev });
    const who = n.shared ? (await all(env, 'SELECT p.account_id FROM guardians g JOIN people p ON p.id = g.person_id WHERE g.kid_id = ? AND p.account_id IS NOT NULL', n.about)).map((r) => r.account_id) : [];
    for (const only of new Set([me.accountId, ...who])) poke(env, ctx, space, { type: 'changed', rev, only });
  };
  if (rest[0] === 'notes' && rest[1] && method === 'PUT') {
    const b = await body(request);
    if (!ID.test(rest[1])) fail(400, 'Bad id.');
    const kind = NOTE_KINDS.includes(b.kind) ? b.kind : fail(400, 'kind must be thing or gift.');
    const about = await first(env, 'SELECT id, display_name, kid FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', b.about, space);
    if (!about) fail(404, 'No such person.');
    const old = await first(env, 'SELECT * FROM notes WHERE id = ?', rest[1]);
    // Someone else's gift idea doesn't exist for you.
    if (old && (old.space_id !== space || (old.kind === 'gift' && !(await seesGift(old))))) fail(404, 'No such note.');
    if (old && old.kind !== kind) fail(400, 'A note keeps its kind.');
    if (b.reseal && old && !old.deleted && !!old.e2e === e2e) return json({ rev: old.rev });
    if (kind === 'gift' && about.id === person.id) fail(400, 'Gift ideas are for someone else.');
    // In a private space the body carries the label and the text, encrypted together.
    const text = cleanOr(b.body, e2e, LIMITS.noteBody) || fail(400, 'Write something first.');
    const label = kind === 'thing' && !e2e ? cleanText(b.label, LIMITS.noteLabel) || null : null;
    const done = kind === 'gift' && b.done ? 1 : 0;
    const rev = await bump(env, space);
    const now = Date.now();
    // Gift ideas are written by you, never by a profile on this phone: you're the one who can see them.
    const author = old?.author || (kind === 'gift' ? person.id : actor.id);
    // A parent's idea for their kid is on a list the kid's other parents share.
    const shared = old ? (about.id === old.about ? old.shared : 0) : kind === 'gift' && await isParentOf(env, person, about.id) ? 1 : 0;
    const t = await seal(env, 'notes', { body: text, label }, space, rest[1]);
    await run(env, `INSERT INTO notes (id, space_id, about, author, kind, label, body, done, created_at, e2e, shared, rev, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(id) DO UPDATE SET about = excluded.about, shared = excluded.shared, label = excluded.label, body = excluded.body, done = excluded.done, e2e = excluded.e2e, rev = excluded.rev, updated_at = excluded.updated_at, deleted = 0`,
    rest[1], space, about.id, author, kind, t.label, t.body, done, now, e2e ? 1 : 0, shared, rev, now);
    await pokeNote(rev, { kind, shared, about: about.id });
    return json({ rev });
  }
  if (rest[0] === 'notes' && rest[1] && method === 'DELETE') {
    const n = await first(env, 'SELECT kind, author, about, shared FROM notes WHERE id = ? AND space_id = ? AND deleted = 0', rest[1], space);
    if (!n || (n.kind === 'gift' && !(await seesGift(n)))) return json({ rev: null });
    const rev = await bump(env, space);
    await run(env, "UPDATE notes SET deleted = 1, body = '', label = NULL, rev = ?, updated_at = ? WHERE id = ?", rev, Date.now(), rest[1]);
    await pokeNote(rev, n);
    return json({ rev });
  }
  if (rest[0] === 'photos' && !rest[1] && method === 'POST') return changed(await savePhoto(env, space, person, request, actor, e2e, me));
  if (rest[0] === 'photos' && rest[1] && rest[2] === 'video' && method === 'PUT') {
    await saveVideoPart(env, space, person, request, rest[1], Number(rest[3]), e2e);
    return json({ ok: true });
  }
  if (rest[0] === 'photos' && rest[1] && rest[2] === 'video' && method === 'GET') {
    const p = await first(env, 'SELECT moment_id, post_id, video FROM photos WHERE id = ? AND space_id = ? AND deleted = 0', rest[1], space);
    const i = Number(rest[3]);
    if (!p?.video || !Number.isInteger(i) || i < 0 || i >= p.video || !(p.post_id || await visibleMoment(env, space, person.id, p.moment_id))) fail(404, 'No such video.');
    const obj = await env.PHOTOS.get(partKey(space, rest[1], i));
    if (!obj) fail(404, 'No such video.');
    // A piece is only bytes for the app, which puts them together and keeps its own copy.
    return new Response(await openBytes(env, obj, space, `${rest[1]}-v${i}`), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': 'attachment' } });
  }
  if (rest[0] === 'photos' && rest[1] && rest[2] === 'link' && method === 'GET') {
    const p = await first(env, 'SELECT url, moment_id FROM photos WHERE id = ? AND space_id = ? AND deleted = 0', rest[1], space);
    if (!p?.url || !(await visibleMoment(env, space, person.id, p.moment_id))) fail(404, 'No such photo.');
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const ck = new Request(`https://heartmap-link-cache.invalid/${await sha256(p.url)}`);
    let hit = cache && await cache.match(ck).catch(() => null);
    if (!hit) {
      await rateLimit(env, `link:${me.accountId}`, QUOTA.linksPerHour, 'Too many photo links at once. Try again in a little while.');
      const got = await fetchLinkPhoto(p.url);
      if (!got) fail(404, 'That photo link can\u2019t be loaded.');
      hit = new Response(got.bytes, { headers: imageHeaders(got.type, { 'cache-control': 'public, max-age=86400' }) });
      if (cache) ctx?.waitUntil?.(cache.put(ck, hit.clone()).catch(() => {}));
    }
    return new Response(hit.body, { headers: imageHeaders(hit.headers.get('content-type'), { 'cache-control': 'private, max-age=86400' }) });
  }
  if (rest[0] === 'photos' && rest[1] && method === 'GET') {
    const p = await first(env, 'SELECT r2_key, moment_id, post_id, person_id FROM photos WHERE id = ? AND space_id = ? AND deleted = 0', rest[1], space);
    if (p?.person_id) {
      const whose = await first(env, 'SELECT * FROM people WHERE id = ?', p.person_id);
      if (whose?.picture_hidden && !(await mayPicture(env, space, person, whose))) fail(404, 'No such photo.');
    }
    if (!p?.r2_key || !(p.post_id || p.person_id || await visibleMoment(env, space, person.id, p.moment_id))) fail(404, 'No such photo.');
    const key = url.searchParams.get('size') === 't' ? p.r2_key.replace(/\.jpg$/, '-t.jpg') : p.r2_key;
    const obj = await env.PHOTOS.get(key);
    if (!obj) fail(404, 'No such photo.');
    // Served only as one of the image types it was sniffed as; anything else (encrypted photos, or a photo stored
    // before sniffing with an odd label) as a download. Never rendered as a page, never sniffed by the browser.
    const stored = obj.httpMetadata?.contentType;
    const image = PHOTO_TYPES.includes(stored);
    return new Response(await openBytes(env, obj, space, rest[1]), { headers: {
      'content-type': image ? stored : 'application/octet-stream', 'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox",
      ...(!image && { 'content-disposition': 'attachment' }),
    } });
  }
  if (rest[0] === 'photos' && rest[1] && method === 'DELETE') {
    const p = await first(env, 'SELECT r2_key, video, moment_id, post_id FROM photos WHERE id = ? AND space_id = ? AND deleted = 0', rest[1], space);
    if (!p || !p.moment_id || !(await visibleMoment(env, space, person.id, p.moment_id))) return json({ rev: null });
    const rev = await bump(env, space);
    if (p.post_id) { // still on the wall: it only leaves the moment
      await env.DB.batch([
        q(env, "UPDATE photos SET moment_id = '', pos = NULL, rev = ?, updated_at = ? WHERE id = ?", rev, Date.now(), rest[1]),
        await logEdit(env, space, p.moment_id, actor.id, 'photo_removed', p.video ? { video: true } : {}, Date.now(), rev),
      ]);
      return changed(rev);
    }
    await env.DB.batch([
      q(env, 'UPDATE photos SET deleted = 1, rev = ?, updated_at = ? WHERE id = ?', rev, Date.now(), rest[1]),
      await logEdit(env, space, p.moment_id, actor.id, 'photo_removed', p.video ? { video: true } : {}, Date.now(), rev),
    ]);
    await dropFiles(env, [p]);
    return changed(rev);
  }
  if (rest[0] === 'tap' && method === 'POST') {
    const recent = await first(env, "SELECT COUNT(*) AS n FROM notices WHERE kind = 'tap' AND space_id = ? AND id LIKE ? AND created_at > ?", space, `tap:${person.id}:%`, Date.now() - 60e3);
    if (recent.n >= 10) fail(429, 'Easy, tiger. Try again in a minute.');
    let to = await otherAccounts(env, space, me.accountId);
    const b = await body(request, 2e3);
    let only = null;
    if (b.to) {
      only = await first(env, 'SELECT id, account_id FROM people WHERE id = ? AND space_id = ? AND deleted = 0 AND gone = 0', b.to, space);
      if (!only || only.id === person.id) fail(404, 'No such person.');
      to = only.account_id ? [only.account_id] : [];
    }
    const say = Object.hasOwn(SAYS, b.say) ? b.say : 'tap';
    let [line, sub] = SAYS[say], extra = null;
    // Your own words. In a private space only the phones can read them, so the notification can't say them.
    if (b.words != null) {
      if (!e2e) fail(409, NOT_PRIVATE);
      extra = { words: cleanOr(b.words, true, 0, 1000) };
      [line, sub] = [SENT_TAP, 'Open Heartmap to see it.'];
    } else if (b.line != null) {
      if (e2e) fail(409, PRIVATE_NOW);
      line = oneLine(b.line, TAP_LINE) || line;
      extra = { icon: cleanIcon(b.icon) };
    }
    const text = `${person.display_name} ${line}`, at = Date.now();
    poke(env, ctx, space, { type: 'tap', at, say, from: person.id, name: person.display_name, text, ...extra, except: me.accountId, ...(only && { only: only.account_id || 'nobody' }) });
    await notify(env, to, { id: `tap:${person.id}:${at}:${randomToken(6)}`, at, space_id: space, from: person.id, kind: 'tap', title: extra?.icon ? `${text} ${extra.icon}` : text, body: sub, extra: extra && JSON.stringify(extra) }, fetch, ctx);
    return json({ to: to.length });
  }
  // Taps sent to you after `since` (this server's clock), so a phone that was asleep can show what it missed.
  // Each device keeps its own `since`; the service worker's "seen" marks are left alone.
  if (rest[0] === 'taps' && method === 'GET') {
    const now = Date.now(), since = Number(url.searchParams.get('since')) || now;
    const rows = await all(env, "SELECT id, space_id, kind, title, body, extra, created_at FROM notices WHERE account_id = ? AND space_id = ? AND kind = 'tap' AND created_at > ? ORDER BY created_at DESC LIMIT 20",
      me.accountId, space, Math.max(since, now - 3 * 86400e3));
    const taps = (await openAll(env, 'notices', rows, me.accountId)).map(withExtra).map((n) => ({
      at: n.created_at, text: n.title, ...(n.words && { words: n.words }), ...(n.icon && { icon: n.icon }), say: (n.words || 'icon' in n) ? 'tap' : Object.keys(SAYS).find((k) => n.title.endsWith(` ${SAYS[k][0]}`)) || 'tap',
    }));
    return json({ now, taps });
  }
  if (rest[0] === 'export' && method === 'GET') {
    const [s, people, moments, photos] = await Promise.all([
      first(env, 'SELECT name, shape FROM spaces WHERE id = ?', space),
      all(env, 'SELECT id, display_name, color, home_name, relation, birthday, birth_year FROM people WHERE space_id = ? AND deleted = 0 ORDER BY rev', space),
      all(env, `SELECT m.*, (SELECT group_concat(person_id) FROM moment_people WHERE moment_id = m.id) AS with_ids FROM moments m
        WHERE m.space_id = ? AND m.deleted = 0 AND ${VISIBLE} ORDER BY m.starts_at`, space, person.id, person.id),
      all(env, 'SELECT id, moment_id, post_id, person_id, url, r2_key, video FROM photos WHERE space_id = ? AND deleted = 0 ORDER BY pos IS NULL, pos, rev', space),
    ]);
    const comments = await all(env, 'SELECT id, moment_id, post_id, person_id, parent_id, body, created_at FROM comments WHERE space_id = ? AND deleted = 0 ORDER BY created_at', space);
    const notes = await all(env, "SELECT id, about, kind, label, body, done FROM notes WHERE space_id = ? AND deleted = 0 AND (kind = 'thing' OR " + GIFT + ') ORDER BY created_at', space, person.id, person.id);
    await Promise.all([openAll(env, 'people', people, space), openAll(env, 'moments', moments, space), openAll(env, 'comments', comments, space), openAll(env, 'notes', notes, space)]);
    const posts = await all(env, 'SELECT id, person_id, kind, body, day, q, created_at FROM posts WHERE space_id = ? AND deleted = 0 ORDER BY created_at', space);
    await openAll(env, 'posts', posts, space);
    // ?files=1 (automatic backups): photos stored in Heartmap are listed as photos/<id>.jpg (.mp4 for a video); the app zips the files in.
    const file = toExport({ space: s, people, moments, photos, comments, notes, posts }, { files: url.searchParams.get('files') === '1' });
    return json(file, 200, { 'content-disposition': `attachment; filename="heartmap-${new Date().toISOString().slice(0, 10)}.json"` });
  }
  if (rest[0] === 'import' && !rest[1] && method === 'POST') {
    if (e2e) fail(409, "Import isn't available in a private space yet. Turn Private off, import, then turn it back on.");
    const data = await body(request, 5e6);
    const result = await importFile(env, space, person, me.accountId, data, url.searchParams.get('dry') === '1');
    if (result.batch) {
      const rev = (await first(env, 'SELECT rev FROM spaces WHERE id = ?', space)).rev;
      poke(env, ctx, space, { type: 'changed', rev });
      return json({ ...result, rev });
    }
    return json(result);
  }
  if (rest[0] === 'import' && rest[1] && rest[2] === 'undo' && method === 'POST') {
    const rev = await undoImport(env, space, rest[1]);
    return rev ? changed(rev) : json({ rev: null });
  }
  fail(404, 'Not found.');
}

/** Hourly: seals a batch of data written before encryption at rest, once the key is set and matches. */
export async function sealOldData(env) {
  try {
    await ensureSchema(env);
    if (!(await keyMatches(env))) return 0;
    return await convertSome(env);
  } catch (e) { console.error('seal old data', e?.stack || e); return 0; }
}
/** The first key ever used is remembered (as a hash). A different key would make sealed data unreadable, so writes refuse. */
let keyChecked = null;
async function keyMatches(env) {
  if (!env.HEARTMAP_DATA_KEY) return false;
  if (keyChecked?.raw === env.HEARTMAP_DATA_KEY) return keyChecked.ok;
  await dataKey(env);
  const fp = (await sha256('heartmap-data-key:' + env.HEARTMAP_DATA_KEY)).slice(0, 16);
  await run(env, "INSERT OR IGNORE INTO config (k, v) VALUES ('data_key', ?)", fp);
  const ok = (await first(env, "SELECT v FROM config WHERE k = 'data_key'")).v === fp;
  if (!ok) console.error('HEARTMAP_DATA_KEY does not match the key the data was sealed with.');
  keyChecked = { raw: env.HEARTMAP_DATA_KEY, ok };
  return ok;
}

/** A path safe to log: invite and sign-in codes in it are blanked. */
export const logPath = (p) => p.replace(/^(\/api\/invites\/)[^/]+/, '$1…');

// The iPhone app (capacitor://localhost) and, later, the Android app (https://localhost) load their pages from inside
// the app and call this worker from there. Sign-in is a bearer token, never a cookie, so allowing them is safe.
const APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];
const corsHeaders = (origin) => ({
  'access-control-allow-origin': origin, vary: 'origin',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-heartmap-as, x-heartmap-e2e, x-heartmap-secret',
  'access-control-expose-headers': 'content-disposition',
  'access-control-max-age': '86400',
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const origin = request.headers.get('origin');
    const cors = APP_ORIGINS.includes(origin);
    if (cors && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
    let res;
    try {
      res = await api(request, env, ctx, url);
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.message }, e.status);
      else {
        // Never log headers (tokens), query strings (secrets from older apps) or codes in the path.
        console.error(request.method, logPath(url.pathname), e?.stack || e, e?.cause || '');
        res = json({ error: 'Something went wrong on our side.' }, 500);
      }
    }
    if (!cors || res.status === 101) return res;
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(corsHeaders(origin))) res.headers.set(k, v);
    return res;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendReminders(env, event.scheduledTime || Date.now()));
    ctx.waitUntil(env.DB.prepare('DELETE FROM hits WHERE at < ?').bind(Date.now() - HOUR).run().catch(() => {}));
    ctx.waitUntil(sealOldData(env));
    ctx.waitUntil(ensureSchema(env).then(() => cleanVideoParts(env)).catch((e) => console.error(`video cleanup: ${e?.message}`)));
    ctx.waitUntil(cleanApple(env).catch((e) => console.error(`apple cleanup: ${e?.message}`)));
  },
};
