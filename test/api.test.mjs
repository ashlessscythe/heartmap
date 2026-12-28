// End-to-end tests of the API: the real worker against an in-memory SQLite stand-in for D1, a Map for R2 and a
// stub hub. Run: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.mjs';
import { readFileSync } from 'node:fs';
import worker, { sendReminders, sealOldData, localNow, normCode, resetSchemaCache, QUOTA, sniffImage, notify, logPath, safeLinkUrl, fetchLinkPhoto, cleanVideoParts } from '../src/worker.js';
import { generateVapid } from '../src/push.js';

function fakeR2() {
  const m = new Map();
  return {
    m,
    async put(k, v, o) { m.set(k, { bytes: v, httpMetadata: o?.httpMetadata, customMetadata: o?.customMetadata }); },
    async get(k) { const o = m.get(k); return o ? { body: new Blob([o.bytes]).stream(), arrayBuffer: async () => new Blob([o.bytes]).arrayBuffer(), httpMetadata: o.httpMetadata, customMetadata: o.customMetadata } : null; },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); },
    async list({ prefix = '' } = {}) { return { objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; },
  };
}
function fakeHub() {
  const pokes = [];
  return {
    pokes,
    idFromName: (n) => n,
    get: (id) => ({ fetch: async (u, init) => { pokes.push({ space: id, ...JSON.parse(init.body) }); return new Response('{}'); } }),
  };
}
// Every test runs with encryption at rest on, as in production (HEARTMAP_TEST_PLAIN=1 runs them without).
const TEST_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const fresh = () => { resetSchemaCache(); return { DB: fakeD1(), PHOTOS: fakeR2(), HUB: fakeHub(), ASSETS: { fetch: async () => new Response('asset') }, ...(!process.env.HEARTMAP_TEST_PLAIN && { HEARTMAP_DATA_KEY: TEST_KEY }) }; };
const ctx = { waitUntil: () => {} };
/** Bytes that start like a JPEG (photos are sniffed), `n` long, the rest filled with `fill`. */
const jpg = (n, fill = 0) => { const u = new Uint8Array(Math.max(n, 3)).fill(fill); u.set([0xff, 0xd8, 0xff]); return u; };

function client(env) {
  let token = null;
  const c = {
    get token() { return token; },
    set token(t) { token = t; },
    async req(method, path, data, headers = {}) {
      const init = { method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...headers } };
      if (data instanceof FormData) init.body = data;
      else if (data !== undefined) { init.body = JSON.stringify(data); init.headers['content-type'] = 'application/json'; }
      const r = await worker.fetch(new Request('https://heartmap.test' + path, init), env, ctx);
      const type = r.headers.get('content-type') || '';
      return { status: r.status, body: type.includes('json') ? await r.json() : await r.arrayBuffer(), r };
    },
    get: (p) => c.req('GET', p), post: (p, d = {}) => c.req('POST', p, d), put: (p, d) => c.req('PUT', p, d), del: (p) => c.req('DELETE', p),
    async signUp() { const r = await c.post('/api/account', { label: 'Test phone', of_age: true }); assert.equal(r.status, 201); token = r.body.token; return r.body; },
  };
  return c;
}

/** Joins with an invite: the new device asks, `approver` (someone in the space) approves, the device polls. */
async function join(cl, code, approver, space, data = {}) {
  const r = await cl.post(`/api/invites/${code}/accept`, data);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  // The app sends the secret in a header (apps up to 1.16 used ?s=, still accepted; see the test below).
  const poll = () => cl.req('GET', `/api/requests/${r.body.request}`, undefined, { 'x-heartmap-secret': r.body.secret });
  assert.equal((await poll()).body.status, 'pending');
  assert.equal((await approver.post(`/api/spaces/${space}/requests/${r.body.request}`, { approve: true })).status, 200);
  const done = await poll();
  assert.equal(done.body.status, 'approved');
  return { status: 200, body: done.body };
}

async function couple(env = fresh()) {
  const a = client(env), b = client(env);
  await a.signUp();
  const s = await a.post('/api/spaces', { me: { name: 'Yael', timezone: 'America/Denver' }, partner: { name: 'Riley' } });
  assert.equal(s.status, 201);
  assert.match(s.body.invite, /^[A-Z0-9]{12}$/);
  await b.signUp();
  const peek = await b.get(`/api/invites/${s.body.invite.toLowerCase()}`);
  assert.deepEqual(peek.body, { space: 'Yael & Riley', as: 'Riley', from: 'Yael' });
  const j = await join(b, s.body.invite, a, s.body.space, { timezone: 'Europe/Berlin' });
  assert.equal(j.status, 200);
  return { env, a, b, space: s.body.space, yael: s.body.me, riley: j.body.me };
}

test('static files go to assets; unknown api is 404; no token is 401', async () => {
  const env = fresh();
  const c = client(env);
  assert.equal(await (await worker.fetch(new Request('https://heartmap.test/'), env, ctx)).text(), 'asset');
  assert.equal((await c.get('/api/me')).status, 401);
  await c.signUp();
  assert.equal((await c.get('/api/nope')).status, 404);
  c.token = 'bogus';
  assert.equal((await c.get('/api/me')).status, 401);
});

test('pairing: create a space, invite the partner, both see it; the invite works once', async () => {
  const { env, a, b, space, riley } = await couple();
  for (const c of [a, b]) {
    const me = await c.get('/api/me');
    assert.equal(me.body.spaces.length, 1);
    assert.equal(me.body.spaces[0].id, space);
  }
  const s = await b.get(`/api/spaces/${space}/sync?since=0`);
  assert.equal(s.body.people.length, 2);
  assert.ok(s.body.people.find((p) => p.id === riley).joined);
  assert.equal(s.body.people.find((p) => p.id === riley).timezone, 'Europe/Berlin');
  const stranger = client(env);
  await stranger.signUp();
  assert.equal((await stranger.get(`/api/spaces/${space}/sync`)).status, 403);
  const again = await a.post(`/api/spaces/${space}/invite`, { person: riley });
  assert.equal(again.body.rejoin, true, 'inviting someone who joined makes a sign-back-in link instead');
});

test('sign back in: a partner who signed out gets back in with a link from the other person, once', async () => {
  const { env, a, b, space, yael, riley } = await couple();
  const rileyAccount = (await b.get('/api/me')).body.account;
  await b.del('/api/devices/this');
  assert.equal((await b.get('/api/me')).status, 401);
  assert.equal((await a.post(`/api/spaces/${space}/invite`, { person: yael })).status, 400, 'not for yourself');
  const inv = await a.post(`/api/spaces/${space}/invite`, { person: riley });
  assert.equal(inv.status, 200);
  const peek = await client(env).get(`/api/invites/${inv.body.code}`);
  assert.deepEqual(peek.body, { space: 'Yael & Riley', as: 'Riley', from: 'Yael', rejoin: true, mine: false });
  const fresh2 = client(env);
  const ask = await fresh2.post(`/api/invites/${inv.body.code}/rejoin`, { label: 'New phone' });
  assert.equal(ask.status, 202);
  assert.match(ask.body.check, /^\d{4}$/);
  // Nothing until someone approves; the request shows up for them with the same check number
  assert.equal((await fresh2.get(`/api/requests/${ask.body.request}?s=${ask.body.secret}`)).body.status, 'pending');
  assert.equal((await fresh2.get(`/api/requests/${ask.body.request}?s=wrong`)).status, 404);
  const pend = (await a.get(`/api/spaces/${space}/sync?since=0`)).body.requests;
  assert.deepEqual(pend.map((x) => [x.person, x.kind, x.label, x.check]), [[riley, 'rejoin', 'New phone', ask.body.check]]);
  await a.post(`/api/spaces/${space}/requests/${ask.body.request}`, { approve: true });
  const r = await fresh2.get(`/api/requests/${ask.body.request}?s=${ask.body.secret}`);
  assert.equal(r.body.account, rileyAccount);
  assert.equal((await fresh2.get(`/api/requests/${ask.body.request}?s=${ask.body.secret}`)).body.status, 'done', 'the token is handed out once');
  fresh2.token = r.body.token;
  const me = await fresh2.get('/api/me');
  assert.equal(me.body.spaces[0].me, riley);
  assert.equal((await client(env).post(`/api/invites/${inv.body.code}/rejoin`, {})).status, 404, 'works once');
});

test('schema: a database already at this version skips the DDL', async () => {
  const env = fresh();
  const a = client(env);
  await a.signUp();
  resetSchemaCache();
  let ddl = 0;
  const prep = env.DB.prepare;
  env.DB.prepare = (sql) => { if (/^\s*(CREATE|ALTER)/i.test(sql)) ddl++; return prep(sql); };
  assert.equal((await a.get('/api/me')).status, 200);
  assert.equal(ddl, 0);
});

test('link another device: the code signs in as the same account, once', async () => {
  const env = fresh();
  const a = client(env), a2 = client(env);
  const acct = await a.signUp();
  const { body } = await a.post('/api/link');
  const claim = await a2.post('/api/link/claim', { code: body.code.slice(0, 4) + '-' + body.code.slice(4), label: 'Laptop' });
  assert.equal(claim.status, 201);
  assert.equal(claim.body.account, acct.account);
  a2.token = claim.body.token;
  assert.equal((await a2.get('/api/me')).body.account, acct.account);
  assert.equal((await client(env).post('/api/link/claim', { code: body.code })).status, 404);
  const devices = (await a.get('/api/devices')).body;
  assert.equal(devices.length, 2);
  await a2.del('/api/devices/this');
  assert.equal((await a2.get('/api/me')).status, 401);
  assert.equal(normCode('abcd-efgh'), 'ABCDEFGH');
});

test('moments: save, edit, sync since a rev, delete; bad input is refused', async () => {
  const { env, a, b, space, yael, riley } = await couple();
  const m = { kind: 'date', title: 'Ice skating', place_name: 'Civic Park ice rink', lat: 39.73, lng: -104.98, starts_at: '2025-12-12T19:00', sticker: 'heart', note: 'Riley fell twice', with: [yael, riley, 'nobody'] };
  const r1 = await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0001`, m);
  assert.equal(r1.status, 200);
  assert.ok(env.HUB.pokes.some((p) => p.rev === r1.body.rev));
  const s1 = await b.get(`/api/spaces/${space}/sync?since=0`);
  assert.equal(s1.body.moments.length, 1);
  assert.deepEqual(s1.body.moments[0].with.sort(), [yael, riley].sort());
  assert.equal(s1.body.moments[0].written_by, yael);
  const r2 = await b.put(`/api/spaces/${space}/moments/mmmmmmmm-0001`, { ...m, title: 'Ice skating!', favorite: true });
  const s2 = await a.get(`/api/spaces/${space}/sync?since=${r1.body.rev}`);
  assert.equal(s2.body.moments.length, 1);
  assert.equal(s2.body.moments[0].title, 'Ice skating!');
  assert.equal(s2.body.moments[0].favorite, true);
  assert.equal(s2.body.moments[0].written_by, yael, 'the writer stays the first author');
  await a.del(`/api/spaces/${space}/moments/mmmmmmmm-0001`);
  const s3 = await b.get(`/api/spaces/${space}/sync?since=${r2.body.rev}`);
  assert.equal(s3.body.moments[0].deleted, true);
  assert.equal((await b.get(`/api/spaces/${space}/sync?since=0`)).body.moments.length, 0);
  for (const bad of [{ ...m, kind: 'party' }, { ...m, title: '  ' }, { ...m, starts_at: '2025-02-30' }, { ...m, lat: 200 }, { ...m, ends_at: '2025-01-01' }]) {
    assert.equal((await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0002`, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await a.put(`/api/spaces/${space}/moments/x`, m)).status, 400);
});

test('photos: upload with thumbnail, fetch, delete; only members can see them', async () => {
  const { env, a, b, space } = await couple();
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0003`, { kind: 'trip', title: 'Lisbon', starts_at: '2026-05-01', ends_at: '2026-05-06' });
  const f = new FormData();
  f.set('id', 'pppppppp-0001'); f.set('moment_id', 'mmmmmmmm-0003'); f.set('width', '1600'); f.set('height', '1200');
  f.set('full', new Blob([jpg(2000)], { type: 'image/jpeg' }), 'p.jpg');
  f.set('thumb', new Blob([jpg(200)], { type: 'image/jpeg' }), 't.jpg');
  const up = await a.req('POST', `/api/spaces/${space}/photos`, f);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(env.PHOTOS.m.size, 2);
  const full = await b.get(`/api/spaces/${space}/photos/pppppppp-0001`);
  assert.equal(full.body.byteLength, 2000);
  assert.equal((await b.get(`/api/spaces/${space}/photos/pppppppp-0001?size=t`)).body.byteLength, 200);
  const s = await b.get(`/api/spaces/${space}/sync?since=0`);
  assert.equal(s.body.photos[0].moment_id, 'mmmmmmmm-0003');
  assert.equal(s.body.photos[0].stored, true);
  await b.del(`/api/spaces/${space}/moments/mmmmmmmm-0003`);
  assert.equal(env.PHOTOS.m.size, 0, 'deleting a moment removes its photos');
});

test('import: preview, commit, skip duplicates, undo; export round-trips', async () => {
  const { a, space } = await couple();
  const template = readFileSync(new URL('../public/import-template.md', import.meta.url), 'utf8');
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(template.split('## Example')[1])[1]);
  const dry = await a.post(`/api/spaces/${space}/import?dry=1`, example);
  assert.equal(dry.status, 200);
  assert.equal(dry.body.batch, null);
  assert.equal(dry.body.add, example.moments.length);
  assert.deepEqual(dry.body.unmatched, []);
  assert.ok(dry.body.toGeocodeCount >= 1);
  const done = await a.post(`/api/spaces/${space}/import`, example);
  assert.ok(done.body.batch);
  assert.equal(done.body.add, example.moments.length);
  const again = await a.post(`/api/spaces/${space}/import`, example);
  assert.equal(again.body.add, 0);
  assert.equal(again.body.duplicates, example.moments.length);
  const exp = await a.get(`/api/spaces/${space}/export`);
  assert.equal(exp.body.version, 1);
  assert.equal(exp.body.moments.length, example.moments.length);
  assert.ok(exp.body.moments.some((m) => m.with?.includes('Riley')));
  assert.equal((await a.post(`/api/spaces/${space}/import?dry=1`, exp.body)).body.duplicates, example.moments.length, 'an export is a valid import');
  await a.post(`/api/spaces/${space}/import/${done.body.batch}/undo`);
  assert.equal((await a.get(`/api/spaces/${space}/sync?since=0`)).body.moments.length, 0);
  const bad = await a.post(`/api/spaces/${space}/import?dry=1`, { version: 1, moments: [{ date: '2025-13-01', title: 'x' }, { date: '2025-01-01', title: 'ok', with: ['Sam'] }] });
  assert.equal(bad.body.errorCount, 1);
  assert.deepEqual(bad.body.unmatched, ['Sam']);
});

test('taps notify the partner and are rate limited; notices are read once', async () => {
  const { env, a, b, space } = await couple();
  const t = await a.post(`/api/spaces/${space}/tap`);
  assert.equal(t.body.to, 1);
  assert.ok(env.HUB.pokes.some((p) => p.type === 'tap' && p.name === 'Yael'));
  const n = await b.get('/api/notices');
  assert.ok(n.body.some((x) => x.kind === 'tap' && /Yael/.test(x.title)));
  assert.ok(n.body.some((x) => x.kind === 'joined') === false, 'joined notice goes to the inviter');
  assert.equal((await b.get('/api/notices')).body.length, 0);
  for (let i = 0; i < 9; i++) await a.post(`/api/spaces/${space}/tap`);
  assert.equal((await a.post(`/api/spaces/${space}/tap`)).status, 429);
});

test('push: key, subscribe to a known service only, reminders at 8 local time', async () => {
  const { env, a, b, space } = await couple();
  const key = await a.get('/api/push/key');
  assert.match(key.body.key, /^[A-Za-z0-9_-]{80,}$/);
  assert.equal((await a.post('/api/push', { endpoint: 'https://evil.example/push' })).status, 400);
  assert.equal((await b.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' })).status, 200);
  // Riley is in Berlin: 07:00 UTC on 2026-12-18 is 08:00 there.
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0009`, { kind: 'plan', title: 'Dinner at Sora', starts_at: '2026-12-18T19:00', place_name: 'Sora' });
  const calls = [];
  const fakeFetch = async (u) => { calls.push(u); return new Response(null, { status: 201 }); };
  const at = Date.parse('2026-12-18T07:00:00Z');
  assert.equal(localNow('Europe/Berlin', at).hour, 8);
  assert.equal(await sendReminders(env, at, fakeFetch), 1);
  assert.equal(calls.length, 1);
  assert.equal(await sendReminders(env, at, fakeFetch), 0, 'once per moment and person');
  const n = await b.get('/api/notices');
  assert.ok(n.body.some((x) => x.title === 'Today: Dinner at Sora' && /19:00/.test(x.body)));
});

test('edit history: who changed what; a save with no change logs nothing', async () => {
  const { a, b, space, yael, riley } = await couple();
  const base = { kind: 'date', title: 'Ramen', place_name: 'Menya', starts_at: '2025-03-01', with: [yael, riley] };
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0100`, base);
  await b.put(`/api/spaces/${space}/moments/mmmmmmmm-0100`, { ...base, title: 'Spicy ramen', note: 'the good one', with: [riley] });
  const same = await b.put(`/api/spaces/${space}/moments/mmmmmmmm-0100`, { ...base, title: 'Spicy ramen', note: 'the good one', with: [riley] });
  const s = await a.get(`/api/spaces/${space}/sync?since=0`);
  assert.equal(s.body.edits.length, 2);
  assert.equal(s.body.edits[0].action, 'created');
  assert.equal(s.body.edits[0].person_id, yael);
  const e = s.body.edits[1];
  assert.equal(e.person_id, riley);
  assert.deepEqual(e.changes.title, ['Ramen', 'Spicy ramen']);
  assert.deepEqual(e.changes.note, [null, 'the good one']);
  assert.deepEqual(e.changes.with[1], [riley]);
  assert.equal(same.body.rev, s.body.moments[0].rev, 'no new rev for an unchanged save');
});

test('comments: anyone in the space comments, only the author edits or deletes; the partner is notified', async () => {
  const { a, b, space } = await couple();
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0200`, { kind: 'date', title: 'Ice skating', starts_at: '2025-12-12' });
  assert.equal((await b.put(`/api/spaces/${space}/comments/cccccccc-0001`, { moment_id: 'mmmmmmmm-0200', body: 'I did NOT fall twice' })).status, 200);
  assert.equal((await a.put(`/api/spaces/${space}/comments/cccccccc-0001`, { moment_id: 'mmmmmmmm-0200', body: 'hijack' })).status, 403);
  assert.equal((await a.del(`/api/spaces/${space}/comments/cccccccc-0001`)).status, 403);
  await b.put(`/api/spaces/${space}/comments/cccccccc-0001`, { moment_id: 'mmmmmmmm-0200', body: 'Okay, twice' });
  const s = await a.get(`/api/spaces/${space}/sync?since=0`);
  assert.equal(s.body.comments.length, 1);
  assert.equal(s.body.comments[0].body, 'Okay, twice');
  assert.equal(s.body.comments[0].edited, true);
  const n = await a.get('/api/notices');
  assert.equal(n.body.filter((x) => x.kind === 'comment').length, 1, 'one notice for a new comment, none for the edit');
  const exp = await a.get(`/api/spaces/${space}/export`);
  assert.equal(exp.body.moments[0].comments[0].text, 'Okay, twice');
  await b.del(`/api/spaces/${space}/comments/cccccccc-0001`);
  assert.equal((await a.get(`/api/spaces/${space}/sync?since=0`)).body.comments.length, 0);
  assert.equal((await b.put(`/api/spaces/${space}/comments/cccccccc-0002`, { moment_id: 'mmmmmmmm-0200', body: '  ' })).status, 400);
});

test('schema: columns added later are created once and a second run is harmless', async () => {
  const env = fresh();
  const a = client(env);
  await a.signUp();
  resetSchemaCache();
  assert.equal((await a.get('/api/me')).status, 200, 'migrations run again without failing');
  const cols = env.DB.raw.prepare('PRAGMA table_info(moments)').all().map((c) => c.name);
  assert.ok(cols.includes('yearly'));
});

test('long distance: switch it on, set home cities and time zones; they sync', async () => {
  const { a, b, space, yael, riley } = await couple();
  assert.equal((await a.req('PATCH', `/api/spaces/${space}`, { long_distance: true })).status, 200);
  await a.put(`/api/spaces/${space}/people/${yael}`, { home: { name: 'Denver', lat: 39.74, lng: -104.99 } });
  await b.put(`/api/spaces/${space}/people/${riley}`, { home: { name: 'Berlin', lat: 52.52, lng: 13.40 }, timezone: 'Europe/Berlin' });
  const s = (await b.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.equal(s.space.long_distance, true);
  assert.equal(s.space.name, 'Yael & Riley', 'name kept when only the mode changes');
  const y = s.people.find((p) => p.id === yael), r = s.people.find((p) => p.id === riley);
  assert.deepEqual([y.home_name, y.home_lat, y.timezone], ['Denver', 39.74, 'America/Denver']);
  assert.deepEqual([r.home_name, r.home_lng, r.timezone], ['Berlin', 13.40, 'Europe/Berlin']);
  // A save without `home` keeps it; home: null clears it; a bad position keeps the name only.
  await a.put(`/api/spaces/${space}/people/${yael}`, { color: '#5B8DEF' });
  await b.put(`/api/spaces/${space}/people/${riley}`, { home: { name: 'Somewhere', lat: 500, lng: 0 } });
  await a.req('PATCH', `/api/spaces/${space}`, { name: 'Us two' });
  const s2 = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.equal(s2.people.find((p) => p.id === yael).home_name, 'Denver');
  assert.deepEqual(['Somewhere', null], [s2.people.find((p) => p.id === riley).home_name, s2.people.find((p) => p.id === riley).home_lat]);
  assert.equal(s2.space.long_distance, true, 'mode kept when only the name changes');
  assert.equal(s2.space.name, 'Us two');
  await a.put(`/api/spaces/${space}/people/${yael}`, { home: null });
  assert.equal((await a.get(`/api/spaces/${space}/sync?since=0`)).body.people.find((p) => p.id === yael).home_name, null);
});

test('quick sends: the partner sees what was sent; an unknown one is a plain tap', async () => {
  const { env, a, b, space } = await couple();
  await a.post(`/api/spaces/${space}/tap`, { say: 'night' });
  assert.ok(env.HUB.pokes.some((p) => p.type === 'tap' && p.say === 'night' && p.text === 'Yael says goodnight'));
  await a.post(`/api/spaces/${space}/tap`, { say: '<script>' });
  const n = (await b.get('/api/notices')).body.map((x) => x.title).sort();
  assert.deepEqual(n, ['Yael is thinking of you', 'Yael says goodnight']);
});

test('yearly milestones: kept, logged when changed, remind on the anniversary at 8 local time', async () => {
  const { env, a, b, space } = await couple();
  const mid = 'mmmmmmmm-0100';
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'milestone', title: 'Moved in together', starts_at: '2023-12-18', yearly: true });
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0101`, { kind: 'date', title: 'Not a milestone', starts_at: '2023-12-18', yearly: true });
  let s = (await b.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.equal(s.moments.find((m) => m.id === mid).yearly, true);
  assert.equal(s.moments.find((m) => m.id === 'mmmmmmmm-0101').yearly, false, 'only milestones repeat');
  await b.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  const fakeFetch = async () => new Response(null, { status: 201 });
  // 07:00 UTC Dec 18 2026 is 08:00 in Berlin (Riley) and midnight in Denver (Yael).
  assert.equal(await sendReminders(env, Date.parse('2026-12-18T07:00:00Z'), fakeFetch), 1);
  assert.equal(await sendReminders(env, Date.parse('2026-12-18T07:00:00Z'), fakeFetch), 0, 'once a year');
  const n = (await b.get('/api/notices')).body;
  assert.ok(n.some((x) => x.title === 'Happy anniversary ♥' && x.body === '3 years since Moved in together'));
  // The same day, its first year: no anniversary yet.
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0102`, { kind: 'milestone', title: 'Got a cat', starts_at: '2026-12-19', yearly: true });
  assert.equal(await sendReminders(env, Date.parse('2026-12-19T07:00:00Z'), fakeFetch), 0);
  // A leap-day anniversary comes on Feb 28 in other years.
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0103`, { kind: 'milestone', title: 'Leap wedding', starts_at: '2024-02-29', yearly: true });
  assert.equal(await sendReminders(env, Date.parse('2027-02-28T07:00:00Z'), fakeFetch), 1);
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'milestone', title: 'Moved in together', starts_at: '2023-12-18', yearly: false });
  s = (await b.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.ok(s.edits.some((e) => e.moment_id === mid && e.changes.yearly?.[0] === true && e.changes.yearly?.[1] === false));
});

test('import with photo files: the commit says which new moments want which files; undo removes uploaded photos', async () => {
  const { a, space, env } = await couple();
  const file = { version: 1, people: [{ name: 'Riley' }], moments: [
    { date: '2022-06-01', kind: 'trip', title: 'Lisbon', photos: ['IMG_1.jpg', 'IMG_2.jpg'] },
    { date: '2022-07-01', kind: 'date', title: 'Picnic' },
  ] };
  const dry = await a.post(`/api/spaces/${space}/import?dry=1`, file);
  assert.deepEqual(dry.body.files, ['img_1.jpg', 'img_2.jpg']);
  const r = await a.post(`/api/spaces/${space}/import`, file);
  assert.equal(r.body.added.length, 1);
  assert.deepEqual(r.body.added[0].files, ['img_1.jpg', 'img_2.jpg']);
  const fd = new FormData();
  fd.set('id', 'pppppppp-0001'); fd.set('moment_id', r.body.added[0].id);
  fd.set('full', new Blob([jpg(4)], { type: 'image/jpeg' }), 'f.jpg');
  fd.set('thumb', new Blob([jpg(4)], { type: 'image/jpeg' }), 't.jpg');
  assert.equal((await a.req('POST', `/api/spaces/${space}/photos`, fd)).status, 200);
  assert.equal(env.PHOTOS.m.size, 2);
  await a.post(`/api/spaces/${space}/import/${r.body.batch}/undo`);
  assert.equal(env.PHOTOS.m.size, 0, 'uploaded photos of an undone import are removed from storage');
});

test('codes: no biased letters, invites are long, and wrong guesses are limited per network', async () => {
  const { makeCode } = await import('../src/worker.js');
  const counts = new Map();
  for (let i = 0; i < 3000; i++) for (const ch of makeCode(10)) counts.set(ch, (counts.get(ch) || 0) + 1);
  assert.equal(counts.size, 30);
  assert.ok(Math.max(...counts.values()) / Math.min(...counts.values()) < 1.3, 'letters come up about equally');
  const env = fresh();
  const a = client(env);
  await a.signUp();
  const link = (await a.post('/api/link')).body.code;
  assert.equal(link.length, 8);
  const guesser = client(env);
  for (let i = 0; i < 20; i++) assert.equal((await guesser.post('/api/link/claim', { code: `WRONG${i}` })).status, 404);
  assert.equal((await guesser.post('/api/link/claim', { code: link })).status, 429, 'even the right code, once the limit is hit');
  assert.equal((await guesser.get('/api/invites/ABCDABCDABCD')).status, 429);
});

test('circle: a space for several people, one invite each; a private moment is only for who was there', async () => {
  const env = fresh();
  const [a, b, c] = [client(env), client(env), client(env)];
  await a.signUp();
  const s = await a.post('/api/spaces', { me: { name: 'Ana', timezone: 'UTC' }, others: [{ name: 'Ben' }, { name: 'Cy' }] });
  assert.equal(s.status, 201);
  assert.equal(s.body.shape, 'circle');
  assert.deepEqual(s.body.invites.map((i) => i.name), ['Ben', 'Cy']);
  const space = s.body.space;
  for (const [cl, inv] of [[b, s.body.invites[0]], [c, s.body.invites[1]]]) {
    await cl.signUp();
    assert.equal((await join(cl, inv.code, a, space)).status, 200);
  }
  const [ana, ben, cy] = [s.body.me, s.body.invites[0].person, s.body.invites[1].person];
  // Ana and Ben only
  const mid = 'mmmmmmmm-0200';
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Just us', starts_at: '2026-01-02', with: [ana, ben], private: true });
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0201`, { kind: 'date', title: 'All of us', starts_at: '2026-01-03', with: [ana, ben, cy] });
  const titles = async (cl) => (await cl.get(`/api/spaces/${space}/sync?since=0`)).body.moments.filter((m) => !m.deleted).map((m) => m.title).sort();
  assert.deepEqual(await titles(b), ['All of us', 'Just us']);
  assert.deepEqual(await titles(c), ['All of us']);
  // Cy can't reach it by id either
  assert.equal((await c.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Mine now', starts_at: '2026-01-02' })).status, 404);
  assert.equal((await c.put(`/api/spaces/${space}/comments/cccccccc-0001`, { moment_id: mid, body: 'hi' })).status, 404);
  assert.equal((await c.del(`/api/spaces/${space}/moments/${mid}`)).status, 200);
  assert.deepEqual(await titles(b), ['All of us', 'Just us'], 'a delete from someone who cannot see it does nothing');
  // A comment from Ben notifies Ana only
  await b.put(`/api/spaces/${space}/comments/cccccccc-0002`, { moment_id: mid, body: 'best day' });
  assert.equal((await a.get('/api/notices')).body.filter((n) => n.kind === 'comment').length, 1);
  assert.equal((await c.get('/api/notices')).body.filter((n) => n.kind === 'comment').length, 0);
  // Cy keeps a rev; when the moment opens up, Cy gets it and its comment; when it closes again, they're gone
  const r0 = (await c.get(`/api/spaces/${space}/sync?since=0`)).body.rev;
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Just us', starts_at: '2026-01-02', with: [ana, ben], private: false });
  const open = (await c.get(`/api/spaces/${space}/sync?since=${r0}`)).body;
  assert.equal(open.moments.find((m) => m.id === mid).title, 'Just us');
  assert.equal(open.comments.find((x) => x.moment_id === mid).body, 'best day');
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Just us', starts_at: '2026-01-02', with: [ana, ben], private: true });
  const shut = (await c.get(`/api/spaces/${space}/sync?since=${open.rev}`)).body;
  assert.equal(shut.moments.find((m) => m.id === mid).deleted, true);
  assert.equal(shut.moments.find((m) => m.id === mid).title, undefined, 'nothing about it leaks');
  assert.equal(shut.comments.find((x) => x.moment_id === mid).deleted, true);
  // Export has only what you can see
  const ex = (await c.get(`/api/spaces/${space}/export`)).body;
  assert.deepEqual(ex.moments.map((m) => m.title), ['All of us']);
  // A tap to one person reaches only them
  await a.post(`/api/spaces/${space}/tap`, { to: cy });
  assert.equal((await c.get('/api/notices')).body.filter((n) => n.kind === 'tap').length, 1);
  assert.equal((await b.get('/api/notices')).body.filter((n) => n.kind === 'tap').length, 0);
  assert.ok(env.HUB.pokes.some((p) => p.type === 'tap' && p.only));
});

test('people: adding a third makes it a circle; someone who has not joined can be removed', async () => {
  const { a, space, riley } = await couple();
  await a.req('PATCH', `/api/spaces/${space}`, { long_distance: true });
  const add = await a.post(`/api/spaces/${space}/people`, { name: 'Sam' });
  assert.equal(add.status, 201);
  let s = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.equal(s.space.shape, 'circle');
  assert.equal(s.space.long_distance, false, 'long distance is for two');
  assert.equal((await a.del(`/api/spaces/${space}/people/${riley}`)).status, 409);
  assert.equal((await a.del(`/api/spaces/${space}/people/${add.body.id}`)).status, 200);
  s = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.deepEqual(s.people.map((p) => p.display_name).sort(), ['Riley', 'Yael']);
});

test('profiles on one phone: a solo journal with profiles; write as a profile; no invites for them', async () => {
  const env = fresh();
  const a = client(env);
  await a.signUp();
  const s = await a.post('/api/spaces', { me: { name: 'Sky', timezone: 'UTC' }, others: [{ name: 'Ember', local: true }, { name: 'Moss', local: true }] });
  assert.equal(s.body.shape, 'solo');
  assert.deepEqual(s.body.invites, []);
  const space = s.body.space;
  let sy = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  const ember = sy.people.find((p) => p.display_name === 'Ember');
  assert.equal(ember.local, true);
  assert.equal(sy.space.name, "Sky's journal");
  assert.equal((await a.post(`/api/spaces/${space}/invite`, { person: ember.id })).status, 400);
  // Write as Ember
  const as = { 'x-heartmap-as': ember.id };
  assert.equal((await a.req('PUT', `/api/spaces/${space}/moments/mmmmmmmm-0300`, { kind: 'date', title: 'Painted', starts_at: '2026-02-01' }, as)).status, 200);
  assert.equal((await a.req('PUT', `/api/spaces/${space}/comments/cccccccc-0300`, { moment_id: 'mmmmmmmm-0300', body: 'so calm' }, as)).status, 200);
  sy = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.equal(sy.moments[0].written_by, ember.id);
  assert.equal(sy.comments[0].person_id, ember.id);
  assert.equal(sy.edits[0].person_id, ember.id);
  // Only Ember can change Ember's comment; a member can't be impersonated
  assert.equal((await a.req('PUT', `/api/spaces/${space}/comments/cccccccc-0300`, { moment_id: 'mmmmmmmm-0300', body: 'edit' })).status, 403);
  assert.equal((await a.req('PUT', `/api/spaces/${space}/moments/mmmmmmmm-0301`, { kind: 'date', title: 'x', starts_at: '2026-02-01' }, { 'x-heartmap-as': s.body.me + 'x' })).status, 403);
  // A profile with moments can't be removed; one without can
  const moss = sy.people.find((p) => p.display_name === 'Moss');
  assert.equal((await a.del(`/api/spaces/${space}/people/${ember.id}`)).status, 409);
  assert.equal((await a.del(`/api/spaces/${space}/people/${moss.id}`)).status, 200);
  // Adding a real person makes it a space of two
  await a.post(`/api/spaces/${space}/people`, { name: 'River' });
  assert.equal((await a.get(`/api/spaces/${space}/sync?since=0`)).body.space.shape, 'two');
});

async function circleOf(n) {
  const env = fresh();
  const cls = Array.from({ length: n }, () => client(env));
  await cls[0].signUp();
  const names = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli'].slice(0, n);
  const s = await cls[0].post('/api/spaces', { me: { name: 'Ana', timezone: 'UTC' }, others: names.slice(1).map((name) => ({ name })) });
  const ids = [s.body.me];
  for (const [i, inv] of s.body.invites.entries()) {
    await cls[i + 1].signUp();
    assert.equal((await join(cls[i + 1], inv.code, cls[0], s.body.space)).status, 200);
    ids.push(inv.person);
  }
  return { env, cls, ids, space: s.body.space, url: (p) => `/api/spaces/${s.body.space}${p}` };
}

test('leaving: anyone can leave; their moments and name stay, the space is gone for them', async () => {
  const { cls: [a, b, c], ids: [, ben], url } = await circleOf(3);
  await b.put(url('/moments/mmmmmmmm-0300'), { kind: 'date', title: 'Ben was here', starts_at: '2026-01-02' });
  assert.equal((await b.post(url('/leave'))).status, 200);
  assert.equal((await b.get(url('/sync?since=0'))).status, 403);
  assert.deepEqual((await b.get('/api/me')).body.spaces, []);
  const s = (await a.get(url('/sync?since=0'))).body;
  assert.equal(s.people.find((p) => p.id === ben).gone, true);
  assert.equal(s.space.shape, 'two');
  assert.ok(s.moments.some((m) => m.title === 'Ben was here'));
  assert.equal((await a.post(url('/invite'), { person: ben })).status, 404);
  assert.ok((await c.get('/api/notices')).body.some((n) => n.title.startsWith('Ben left')));
});

test('delete my data: a shared space keeps its moments but loses my comments; a space only I joined is erased', async () => {
  const { env, a, b, space, riley } = await couple();
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0900`, { kind: 'date', title: 'Picnic', starts_at: '2026-04-02' });
  await b.put(`/api/spaces/${space}/comments/cccccccc-0900`, { moment_id: 'mmmmmmmm-0900', body: 'So sunny' });
  // Riley also keeps a journal nobody else joined, with a photo
  const solo = (await b.post('/api/spaces', { me: { name: 'Riley', timezone: 'Europe/Berlin' } })).body.space;
  await b.put(`/api/spaces/${solo}/moments/mmmmmmmm-0901`, { kind: 'date', title: 'Alone time', starts_at: '2026-04-03' });
  const f = new FormData();
  f.set('id', 'pppppppp-0901'); f.set('moment_id', 'mmmmmmmm-0901'); f.set('width', '10'); f.set('height', '10');
  f.set('full', new Blob([jpg(20)], { type: 'image/jpeg' }), 'p.jpg');
  f.set('thumb', new Blob([jpg(5)], { type: 'image/jpeg' }), 't.jpg');
  assert.equal((await b.req('POST', `/api/spaces/${solo}/photos`, f)).status, 200);
  assert.ok([...env.PHOTOS.m.keys()].some((k) => k.startsWith(`s/${solo}/`)));

  assert.equal((await b.del('/api/me')).status, 200);
  assert.equal((await b.get('/api/me')).status, 401, 'every device is signed out');
  const s = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.ok(s.moments.some((m) => m.title === 'Picnic' && !m.deleted), 'shared moments stay');
  assert.ok(!s.comments.some((c) => c.id === 'cccccccc-0900' && !c.deleted), 'my comments go');
  assert.equal(env.DB.raw.prepare("SELECT body FROM comments WHERE id = 'cccccccc-0900'").get().body, '', 'and their words with them');
  assert.equal(s.people.find((p) => p.id === riley).gone, true);
  assert.ok(![...env.PHOTOS.m.keys()].some((k) => k.startsWith(`s/${solo}/`)), 'photos of the erased space are gone');
  for (const t of ['spaces', 'moments', 'people', 'photos']) {
    assert.equal(env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${t === 'spaces' ? 'id' : 'space_id'} = ?`).get(solo).n, 0, `${t} erased`);
  }
});

test('removing someone who joined: majority by default, votes are hidden from them, and expire', async () => {
  const { env, cls: [a, b, c, d, e], ids: [, ben, cy, dee, eli], url } = await circleOf(5);
  // Removing Eli: 4 others vote, 3 needed.
  let r = await a.post(url(`/people/${eli}/remove`));
  assert.deepEqual([r.body.removed, r.body.votes, r.body.needed], [false, 1, 3]);
  assert.ok((await b.get('/api/notices')).body.some((n) => n.title === 'Ana wants to remove Eli'));
  assert.equal((await e.get('/api/notices')).body.length, 0);
  assert.deepEqual((await e.get(url('/sync?since=0'))).body.removals, []);
  assert.deepEqual((await b.get(url('/sync?since=0'))).body.removals.map((x) => [x.person, x.voters.length, x.needed]), [[eli, 1, 3]]);
  assert.equal((await e.post(url(`/people/${eli}/remove`))).status, 400); // not yourself
  assert.equal((await b.post(url(`/people/${eli}/remove`))).body.votes, 2);
  await b.del(url(`/people/${eli}/remove`));
  assert.equal((await c.post(url(`/people/${eli}/remove`))).body.votes, 2);
  r = await d.post(url(`/people/${eli}/remove`));
  assert.equal(r.body.removed, true);
  assert.equal((await e.get(url('/sync?since=0'))).status, 403);
  assert.ok((await e.get('/api/notices')).body.some((n) => n.title.startsWith("You're no longer in")));
  // A vote older than 7 days no longer counts.
  await a.post(url(`/people/${dee}/remove`));
  env.DB.raw.prepare('UPDATE removal_votes SET at = at - ?').run(8 * 86400e3);
  assert.deepEqual((await b.get(url('/sync?since=0'))).body.removals, []);
  assert.equal((await b.post(url(`/people/${dee}/remove`))).body.votes, 1);
  void ben; void cy;
});

test('removal rules: unanimous needs everyone else; creator decides alone and only the creator changes the rule', async () => {
  const { cls: [a, b, c, d], ids: [ana, ben, cy, dee], url } = await circleOf(4);
  assert.equal((await b.req('PATCH', url(''), { remove_rule: 'all' })).status, 403);
  assert.equal((await a.req('PATCH', url(''), { remove_rule: 'nope' })).status, 400);
  assert.equal((await a.req('PATCH', url(''), { remove_rule: 'all' })).status, 200);
  assert.equal((await b.get(url('/sync?since=0'))).body.space.remove_rule, 'all');
  assert.equal((await a.post(url(`/people/${dee}/remove`))).body.needed, 3);
  await b.post(url(`/people/${dee}/remove`));
  assert.equal((await d.get(url('/sync?since=0'))).status, 200);
  assert.equal((await c.post(url(`/people/${dee}/remove`))).body.removed, true);
  // Creator rule: only Ana can remove, at once.
  await a.req('PATCH', url(''), { remove_rule: 'creator' });
  assert.equal((await b.post(url(`/people/${cy}/remove`))).status, 403);
  assert.equal((await a.post(url(`/people/${cy}/remove`))).body.removed, true);
  // When the creator leaves, the rule falls back to the majority and anyone can change it.
  await a.post(url('/leave'));
  const s = (await b.get(url('/sync?since=0'))).body;
  assert.equal(s.space.creator, null);
  assert.equal(s.space.shape, 'solo');
  void ana; void ben;
});

test('the iPhone app origin may call the API; other sites get no CORS headers', async () => {
  const env = fresh();
  const pre = await worker.fetch(new Request('https://heartmap.test/api/me', { method: 'OPTIONS', headers: { origin: 'capacitor://localhost' } }), env, ctx);
  assert.equal(pre.status, 204);
  // Every header the app sends must be allowed, or the iPhone app's requests fail as if offline.
  const allowed = pre.headers.get('access-control-allow-headers').split(',').map((h) => h.trim());
  const sent = [...readFileSync(new URL('../public/js/store.js', import.meta.url), 'utf8').matchAll(/'(x-heartmap-[a-z0-9-]+)'/g)].map((m) => m[1]);
  assert.ok(sent.length >= 2, 'found the headers store.js sends');
  for (const h of ['authorization', 'content-type', ...sent]) assert.ok(allowed.includes(h), `CORS allows ${h}`);
  const r = await worker.fetch(new Request('https://heartmap.test/api/me', { headers: { origin: 'capacitor://localhost' } }), env, ctx);
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  const other = await worker.fetch(new Request('https://heartmap.test/api/me', { headers: { origin: 'https://evil.example' } }), env, ctx);
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test('asking to get in: a denied or expired request gets nothing; an invite joins only after approval', async () => {
  const env = fresh();
  const [a, b, c] = [client(env), client(env), client(env)];
  await a.signUp();
  const s = await a.post('/api/spaces', { me: { name: 'Ana', timezone: 'UTC' }, others: [{ name: 'Ben' }, { name: 'Cy' }] });
  const space = s.body.space;
  await b.signUp();
  const ask = await b.post(`/api/invites/${s.body.invites[0].code}/accept`, {});
  assert.equal(ask.status, 202);
  assert.equal((await b.get(`/api/spaces/${space}/sync?since=0`)).status, 403, 'not in until approved');
  assert.equal((await b.post(`/api/invites/${s.body.invites[0].code}/accept`, {})).status, 404, 'the invite is used up');
  assert.ok((await a.get('/api/notices')).body.some((n) => n.title === 'Ben wants to join' && n.body.includes(ask.body.check)));
  await a.post(`/api/spaces/${space}/requests/${ask.body.request}`, { approve: false });
  assert.equal((await b.get(`/api/requests/${ask.body.request}?s=${ask.body.secret}`)).body.status, 'denied');
  assert.equal((await b.get(`/api/spaces/${space}/sync?since=0`)).status, 403);
  assert.equal((await a.get(`/api/spaces/${space}/sync?since=0`)).body.people.find((p) => p.display_name === 'Ben').joined, false);
  // Expired
  await c.signUp();
  const ask2 = await c.post(`/api/invites/${s.body.invites[1].code}/accept`, {});
  env.DB.raw.prepare('UPDATE join_requests SET expires_at = 0').run();
  assert.equal((await c.get(`/api/requests/${ask2.body.request}?s=${ask2.body.secret}`)).body.status, 'expired');
  assert.equal((await a.post(`/api/spaces/${space}/requests/${ask2.body.request}`, { approve: true })).status, 404);
  assert.deepEqual((await a.get(`/api/spaces/${space}/sync?since=0`)).body.requests, []);
});

test('presentation mode: moments and photos can be marked to hide; anyone in the space can mark them', async () => {
  const { a, b, space } = await couple();
  const mid = 'mmmmmmmm-0400';
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Spicy', starts_at: '2026-02-14', discreet: true });
  let m = (await b.get(`/api/spaces/${space}/sync?since=0`)).body.moments.find((x) => x.id === mid);
  assert.equal(m.discreet, true);
  const f = new FormData();
  f.set('id', 'pppppppp-0400'); f.set('moment_id', mid);
  f.set('full', new Blob([jpg(4)], { type: 'image/jpeg' }), 'f.jpg');
  f.set('thumb', new Blob([jpg(4)], { type: 'image/jpeg' }), 't.jpg');
  assert.equal((await a.req('POST', `/api/spaces/${space}/photos`, f)).status, 200);
  assert.equal((await b.post(`/api/spaces/${space}/photos/discreet`, { ids: ['pppppppp-0400'], discreet: true })).status, 200);
  const p = (await a.get(`/api/spaces/${space}/sync?since=0`)).body.photos.find((x) => x.id === 'pppppppp-0400');
  assert.equal(p.discreet, true);
  const edits = (await a.get(`/api/spaces/${space}/sync?since=0`)).body.edits;
  assert.ok(edits.some((e) => e.action === 'created'));
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Spicy', starts_at: '2026-02-14', discreet: false });
  m = (await b.get(`/api/spaces/${space}/sync?since=0`)).body.moments.find((x) => x.id === mid);
  assert.equal(m.discreet, false);
});

test('photo order: anyone in the space can reorder a moment\'s photos; it syncs, is logged, and leaves out unknown ids', async () => {
  const { a, b, space } = await couple();
  const mid = 'mmmmmmmm-0500';
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Beach', starts_at: '2026-03-01' });
  const ids = ['pppppppp-0501', 'pppppppp-0502', 'pppppppp-0503'];
  for (const id of ids) {
    const f = new FormData();
    f.set('id', id); f.set('moment_id', mid);
    f.set('full', new Blob([jpg(4)], { type: 'image/jpeg' }), 'f.jpg');
    f.set('thumb', new Blob([jpg(4)], { type: 'image/jpeg' }), 't.jpg');
    assert.equal((await a.req('POST', `/api/spaces/${space}/photos`, f)).status, 200);
  }
  let s = (await b.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.ok(s.photos.every((p) => p.pos === null), 'no order until someone sets one');
  const since = s.rev;
  assert.equal((await b.post(`/api/spaces/${space}/photos/order`, { moment_id: mid, ids: ['pppppppp-0503', 'pppppppp-0501', 'pppppppp-0502', 'nope-not-here'] })).status, 200);
  s = (await a.get(`/api/spaces/${space}/sync?since=${since}`)).body;
  const pos = Object.fromEntries(s.photos.map((p) => [p.id, p.pos]));
  assert.deepEqual(pos, { 'pppppppp-0503': 0, 'pppppppp-0501': 1, 'pppppppp-0502': 2 });
  assert.ok(s.edits.some((e) => e.action === 'photos_reordered' && e.moment_id === mid));
  // A shorter list puts the rest after, back in the order they were added.
  await a.post(`/api/spaces/${space}/photos/order`, { moment_id: mid, ids: ['pppppppp-0502'] });
  s = (await a.get(`/api/spaces/${space}/sync?since=0`)).body;
  assert.deepEqual(Object.fromEntries(s.photos.map((p) => [p.id, p.pos])), { 'pppppppp-0501': null, 'pppppppp-0502': 0, 'pppppppp-0503': null });
  assert.equal((await a.post(`/api/spaces/${space}/photos/order`, { moment_id: mid, ids: [] })).status, 400);
});

test('postponed plans: only a plan can be postponed, it syncs and exports, and it gets no morning-of reminder', async () => {
  const { env, a, b, space } = await couple();
  const mid = 'mmmmmmmm-0500';
  await b.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'plan', title: 'Hot springs', starts_at: '2026-12-18', postponed: true });
  let m = (await b.get(`/api/spaces/${space}/sync?since=0`)).body.moments.find((x) => x.id === mid);
  assert.equal(m.postponed, true);
  const fakeFetch = async () => new Response(null, { status: 201 });
  assert.equal(await sendReminders(env, Date.parse('2026-12-18T07:00:00Z'), fakeFetch), 0, 'no reminder for a postponed plan');
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'plan', title: 'Hot springs', starts_at: '2026-12-18', postponed: false });
  assert.ok(await sendReminders(env, Date.parse('2026-12-18T07:00:00Z'), fakeFetch) >= 1, 'back on: it reminds again');
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'plan', title: 'Hot springs', starts_at: '2026-12-18', postponed: true });
  const ex = await a.get(`/api/spaces/${space}/export`);
  assert.equal(ex.body.moments.find((x) => x.title === 'Hot springs').postponed, true);
  // Done: it becomes a date, and a date is never postponed.
  await a.put(`/api/spaces/${space}/moments/${mid}`, { kind: 'date', title: 'Hot springs', starts_at: '2026-12-18', postponed: true });
  m = (await b.get(`/api/spaces/${space}/sync?since=0`)).body.moments.find((x) => x.id === mid);
  assert.equal(m.kind, 'date');
  assert.equal(m.postponed, false);
});

test('little things: anyone in the space adds and edits them about anyone; they sync and export', async () => {
  const { a, b, space, yael, riley } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  assert.equal((await a.put(url('/notes/nnnnnnnn-0001'), { kind: 'thing', about: riley, label: 'Coffee order', body: 'Oat flat white, extra hot' })).status, 200);
  assert.equal((await b.put(url('/notes/nnnnnnnn-0002'), { kind: 'thing', about: riley, body: 'Hates cilantro' })).status, 200);
  // Riley fixes the coffee order Yael wrote; Yael stays its author
  assert.equal((await b.put(url('/notes/nnnnnnnn-0001'), { kind: 'thing', about: riley, label: 'Coffee order', body: 'Oat cortado' })).status, 200);
  const s = (await a.get(url('/sync?since=0'))).body;
  assert.equal(s.notes.length, 2);
  const coffee = s.notes.find((n) => n.id === 'nnnnnnnn-0001');
  assert.equal(coffee.body, 'Oat cortado');
  assert.equal(coffee.author, yael);
  assert.equal(coffee.label, 'Coffee order');
  const exp = (await a.get(url('/export'))).body;
  assert.deepEqual(exp.little_things.map((n) => n.text).sort(), ['Hates cilantro', 'Oat cortado']);
  assert.equal(exp.little_things.find((n) => n.label).about, 'Riley');
  // bad input
  assert.equal((await a.put(url('/notes/nnnnnnnn-0003'), { kind: 'thing', about: riley, body: '  ' })).status, 400);
  assert.equal((await a.put(url('/notes/nnnnnnnn-0003'), { kind: 'secret', about: riley, body: 'x' })).status, 400);
  assert.equal((await a.put(url('/notes/nnnnnnnn-0003'), { kind: 'thing', about: 'nobody-123', body: 'x' })).status, 404);
  assert.equal((await a.put(url('/notes/nnnnnnnn-0002'), { kind: 'gift', about: riley, body: 'x' })).status, 400, 'a note keeps its kind');
  // anyone deletes one; the deletion syncs
  const before = s.rev;
  assert.equal((await a.del(url('/notes/nnnnnnnn-0002'))).status, 200);
  const later = (await b.get(url(`/sync?since=${before}`))).body;
  assert.deepEqual(later.notes.map((n) => [n.id, n.deleted]), [['nnnnnnnn-0002', true]]);
  assert.equal((await a.get(url('/sync?since=0'))).body.notes.length, 1);
});

test('gift ideas: only the author ever sees one, never the person it is about; it goes when the author leaves', async () => {
  const { env, a, b, space, yael, riley } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  const pokes = env.HUB.pokes.length;
  assert.equal((await a.put(url('/notes/gggggggg-0001'), { kind: 'gift', about: riley, body: 'That green ceramic mug from the market' })).status, 200);
  const yaelAccount = env.DB.raw.prepare('SELECT account_id FROM people WHERE id = ?').get(yael).account_id;
  assert.deepEqual(env.HUB.pokes.slice(pokes).map((p) => p.only), [yaelAccount], 'only my own devices are poked');
  assert.equal((await a.put(url('/notes/gggggggg-0002'), { kind: 'gift', about: yael, body: 'for me' })).status, 400, 'not about yourself');
  const mine = (await a.get(url('/sync?since=0'))).body.notes;
  assert.deepEqual(mine.map((n) => [n.id, n.kind, n.done]), [['gggggggg-0001', 'gift', false]]);
  // Riley sees nothing: not in a full sync, not in a sync since an earlier rev, not in the export
  assert.equal((await b.get(url('/sync?since=0'))).body.notes.length, 0);
  assert.equal((await b.get(url('/sync?since=1'))).body.notes.length, 0);
  assert.equal((await b.get(url('/export'))).body.gift_ideas.length, 0);
  // ...and can't change, delete or probe it
  assert.equal((await b.put(url('/notes/gggggggg-0001'), { kind: 'gift', about: yael, body: 'mine now' })).status, 404);
  assert.equal((await b.del(url('/notes/gggggggg-0001'))).body.rev, null);
  assert.equal((await a.get(url('/sync?since=0'))).body.notes.find((n) => n.id === 'gggggggg-0001').body, 'That green ceramic mug from the market');
  // given
  assert.equal((await a.put(url('/notes/gggggggg-0001'), { kind: 'gift', about: riley, body: 'That green ceramic mug from the market', done: true })).status, 200);
  const exp = (await a.get(url('/export'))).body;
  assert.deepEqual(exp.gift_ideas, [{ for: 'Riley', text: 'That green ceramic mug from the market', given: true }]);
  // Riley's own idea about Yael stays Riley's
  await b.put(url('/notes/gggggggg-0003'), { kind: 'gift', about: yael, body: 'Concert tickets' });
  assert.ok(!(await a.get(url('/sync?since=0'))).body.notes.some((n) => n.id === 'gggggggg-0003'));
  // Riley deletes their data: their gift ideas are erased, Yael's stay
  assert.equal((await b.del('/api/me')).status, 200);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notes WHERE id = 'gggggggg-0003'").get().n, 0);
  assert.equal((await a.get(url('/sync?since=0'))).body.notes.length, 1);
});

test('import: little things and gift ideas come in, skip repeats, gift ideas stay mine, and undo takes them out', async () => {
  const { a, b, space, yael, riley } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  await a.put(url('/notes/nnnnnnnn-0100'), { kind: 'thing', about: riley, label: 'Coffee order', body: 'Oat cortado' });
  const file = { version: 1, people: [{ name: 'Riley' }],
    little_things: [{ about: 'Riley', label: 'Coffee order', text: 'oat  cortado' }, { about: 'riley', text: 'Hates cilantro' }, { about: 'Nobody', text: 'x' }, { about: 'Riley' }],
    gift_ideas: [{ for: 'Riley', text: 'Green mug', given: true }, { for: 'Yael', text: 'about myself' }] };
  const dry = (await a.post(url('/import?dry=1'), file)).body;
  assert.deepEqual([dry.things, dry.gifts, dry.noteDuplicates, dry.batch], [1, 1, 1, null]);
  assert.ok(dry.warnings.some((w) => w.field === 'little_things'));
  const done = (await a.post(url('/import'), file)).body;
  assert.ok(done.batch);
  const mine = (await a.get(url('/sync?since=0'))).body.notes;
  assert.deepEqual(mine.map((n) => [n.kind, n.body, n.done]).sort(), [['gift', 'Green mug', true], ['thing', 'Hates cilantro', false], ['thing', 'Oat cortado', false]]);
  assert.ok(!(await b.get(url('/sync?since=0'))).body.notes.some((n) => n.kind === 'gift'), 'Riley never sees the imported gift idea');
  // an export imports back as all repeats
  const again = (await a.post(url('/import?dry=1'), (await a.get(url('/export'))).body)).body;
  assert.deepEqual([again.things, again.gifts], [0, 0]);
  assert.equal((await a.post(url(`/import/${done.batch}/undo`))).status, 200);
  assert.deepEqual((await a.get(url('/sync?since=0'))).body.notes.map((n) => n.body), ['Oat cortado']);
});

test('encryption at rest: text and photos are stored sealed, read back plain; old plain data gets sealed by the cron', async () => {
  if (process.env.HEARTMAP_TEST_PLAIN) return;
  // Written before the key existed: plain.
  const env = fresh();
  const key = env.HEARTMAP_DATA_KEY;
  delete env.HEARTMAP_DATA_KEY;
  const { a, b, space, riley } = await couple(env);
  const url = (p) => `/api/spaces/${space}${p}`;
  await a.put(url('/moments/mmmmmmmm-0101'), { kind: 'date', title: 'Old picnic', place_name: 'Liberty Park', lat: 40.74, lng: -111.87, starts_at: '2024-06-01', note: 'Ants everywhere' });
  const raw = (sql) => env.DB.raw.prepare(sql).get();
  assert.equal(raw("SELECT title FROM moments WHERE id = 'mmmmmmmm-0101'").title, 'Old picnic');
  const photo = (id, mid) => { const f = new FormData(); f.set('id', id); f.set('moment_id', mid);
    f.set('full', new Blob([jpg(3000, 9)], { type: 'image/jpeg' }), 'p.jpg'); f.set('thumb', new Blob([jpg(300, 8)], { type: 'image/jpeg' }), 't.jpg'); return f; };
  assert.equal((await a.req('POST', url('/photos'), photo('pppppppp-0101', 'mmmmmmmm-0101'))).status, 200);
  assert.equal(new Uint8Array(env.PHOTOS.m.get(`s/${space}/pppppppp-0101.jpg`).bytes)[3], 9);

  // The key arrives: new writes are sealed.
  env.HEARTMAP_DATA_KEY = key;
  await a.put(url('/moments/mmmmmmmm-0102'), { kind: 'trip', title: 'Lisbon', place_name: 'Alfama', lat: 38.71, lng: -9.13, starts_at: '2026-05-01', note: 'Pastéis every day' });
  await b.put(url('/comments/cccccccc-0101'), { moment_id: 'mmmmmmmm-0102', body: 'Best trip ever' });
  await a.put(url('/notes/gggggggg-0101'), { kind: 'gift', about: riley, body: 'A tiny tram model' });
  await a.put(url('/notes/tttttttt-0101'), { kind: 'thing', about: riley, label: 'Coffee', body: 'oat flat white' });
  assert.equal((await a.req('POST', url('/photos'), photo('pppppppp-0102', 'mmmmmmmm-0102'))).status, 200);
  const m = raw("SELECT title, place_name, note, lat, lng FROM moments WHERE id = 'mmmmmmmm-0102'");
  assert.match(m.title, /^hm2:/);
  assert.equal(m.place_name, null); assert.equal(m.note, null); assert.equal(m.lat, null);
  assert.doesNotMatch(JSON.stringify([env.DB.raw.prepare('SELECT * FROM moments').all(), env.DB.raw.prepare('SELECT * FROM comments').all()]), /Lisbon|Best trip/);
  assert.match(raw("SELECT body FROM comments WHERE id = 'cccccccc-0101'").body, /^hm2:/);
  assert.match(raw("SELECT body FROM notes WHERE id = 'gggggggg-0101'").body, /^hm2:/);
  assert.equal(raw("SELECT label FROM notes WHERE id = 'tttttttt-0101'").label, null);
  assert.doesNotMatch(JSON.stringify(env.DB.raw.prepare('SELECT changes FROM moment_edits').all()), /Lisbon/);
  assert.doesNotMatch(JSON.stringify(env.DB.raw.prepare('SELECT title, body FROM notices').all()), /Best trip|Lisbon/);
  const stored = env.PHOTOS.m.get(`s/${space}/pppppppp-0102.jpg`);
  assert.equal(stored.customMetadata.sealed, '2');
  assert.equal(stored.bytes.byteLength, 3000 + 28, 'iv and tag around the sealed bytes');
  assert.ok(new Uint8Array(stored.bytes).filter((x) => x === 9).length < 100, 'the stored bytes are scrambled');

  // Everyone still sees plain text and photos.
  const s = await b.get(url('/sync?since=0'));
  const lis = s.body.moments.find((x) => x.id === 'mmmmmmmm-0102');
  assert.deepEqual([lis.title, lis.place_name, lis.note, lis.lat, lis.lng], ['Lisbon', 'Alfama', 'Pastéis every day', 38.71, -9.13]);
  assert.equal(s.body.comments[0].body, 'Best trip ever');
  assert.equal(s.body.notes.find((n) => n.id === 'tttttttt-0101').label, 'Coffee');
  const got = new Uint8Array((await b.get(url('/photos/pppppppp-0102'))).body);
  assert.equal(got.length, 3000); assert.equal(got[3], 9);
  assert.equal(new Uint8Array((await b.get(url('/photos/pppppppp-0102?size=t'))).body)[3], 8);
  const notices = (await a.get('/api/notices')).body;
  assert.ok(notices.some((n) => n.title === 'Riley commented on Lisbon' && n.body === 'Best trip ever'), JSON.stringify(notices));
  const exp = (await a.get(url('/export'))).body;
  assert.ok(JSON.stringify(exp).includes('Pastéis every day') && JSON.stringify(exp).includes('Best trip ever'));
  // An edit is diffed against the plain old value and logged sealed.
  await a.put(url('/moments/mmmmmmmm-0102'), { kind: 'trip', title: 'Lisbon & Porto', place_name: 'Alfama', lat: 38.71, lng: -9.13, starts_at: '2026-05-01', note: 'Pastéis every day' });
  const edit = (await a.get(url('/sync?since=0'))).body.edits.find((e) => e.action === 'edited');
  assert.deepEqual(edit.changes, { title: ['Lisbon', 'Lisbon & Porto'] });

  // The cron seals what was written before the key.
  assert.ok(await sealOldData(env) > 0);
  assert.match(raw("SELECT title FROM moments WHERE id = 'mmmmmmmm-0101'").title, /^hm2:/);
  assert.equal(env.PHOTOS.m.get(`s/${space}/pppppppp-0101.jpg`).customMetadata.sealed, '2');
  assert.equal(await sealOldData(env), 0, 'nothing left to seal');
  const old = (await a.get(url('/sync?since=0'))).body.moments.find((x) => x.id === 'mmmmmmmm-0101');
  assert.deepEqual([old.title, old.place_name, old.note, old.lat], ['Old picnic', 'Liberty Park', 'Ants everywhere', 40.74]);
  assert.equal(new Uint8Array((await a.get(url('/photos/pppppppp-0101'))).body)[3], 9);

  // A different key is refused rather than mixing data nobody could read.
  resetSchemaCache();
  env.HEARTMAP_DATA_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)));
  assert.equal((await a.get(url('/sync?since=0'))).status, 503);
});

test('private spaces: everyone agrees, the key never reaches the server, plain writes are refused, the key is handed over, and it turns off again', async () => {
  const E = await import('../public/js/e2e.js');
  const { env, a, b, space, yael, riley } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  const NEW = { 'x-heartmap-e2e': '1' };
  const sync = async (cl, since = 0) => (await cl.req('GET', url(`/sync?since=${since}`), undefined, NEW)).body;
  await a.put(url('/moments/mmmmmmmm-0201'), { kind: 'date', title: 'First date', place_name: 'Cafe Lune', starts_at: '2025-02-14', note: 'Rain' });
  await b.put(url('/comments/cccccccc-0201'), { moment_id: 'mmmmmmmm-0201', body: 'I was so nervous' });

  // Turning on takes everyone; a "no" ends the vote.
  assert.equal((await a.post(url('/privacy/start'), { key_check: 'a'.repeat(32) })).status, 409, 'not before everyone agreed');
  assert.equal((await a.post(url('/privacy'), { want: 'on' })).status, 200);
  let s = await sync(a);
  assert.deepEqual([s.space.e2e, s.space.e2e_ready, s.space.votes.map((v) => v.voter)], [false, null, [yael]]);
  assert.equal((await b.del(url('/privacy'))).status, 200);
  assert.equal((await sync(a)).space.votes.length, 0);
  await a.post(url('/privacy'), { want: 'on' });
  await b.post(url('/privacy'), { want: 'on' });
  assert.equal((await sync(b)).space.e2e_ready, 'on');

  const key = await E.newSpaceKey();
  const check = await E.keyCheck(key);
  assert.equal((await a.post(url('/privacy/start'), { key_check: check })).status, 200);
  assert.equal((await b.post(url('/privacy/start'), { key_check: check })).status, 409, 'only once');
  s = await sync(b);
  assert.deepEqual([s.space.e2e, s.space.key_check, s.space.unconverted], [true, check, 2]);
  assert.deepEqual(s.edits.map((e) => e.changes), [{}], 'old words in the edit history are gone');

  // Plain text is refused now; sealed text is stored as it is and goes out as it is.
  assert.equal((await a.put(url('/moments/mmmmmmmm-0202'), { kind: 'trip', title: 'Lisbon', starts_at: '2026-05-01' })).status, 409);
  const trip = await E.sealRow(key, 'moment', { kind: 'trip', title: 'Lisbon', place_name: 'Alfama', note: 'Tiles', lat: 38.7, lng: -9.1, starts_at: '2026-05-01' });
  assert.equal((await a.put(url('/moments/mmmmmmmm-0202'), { ...trip, place_name: 'leak', note: 'leak', lat: 1, lng: 1 })).status, 200);
  const raw = env.DB.raw.prepare("SELECT title, place_name, note, lat, e2e FROM moments WHERE id = 'mmmmmmmm-0202'").get();
  assert.deepEqual([raw.place_name, raw.note, raw.lat, raw.e2e], [null, null, null, 1], 'nothing plain sneaks in beside the sealed title');
  s = await sync(b);
  const got = s.moments.find((m) => m.id === 'mmmmmmmm-0202');
  assert.equal(got.title, trip.title);
  assert.equal((await E.openRow(key, 'moment', got)).note, 'Tiles');
  // An older app gets a placeholder rather than gibberish.
  assert.equal((await b.get(url('/sync?since=0'))).body.moments.find((m) => m.id === 'mmmmmmmm-0202').title, '🔒 Update Heartmap to see this');
  // An edit is history with both sealed titles whole, for the phones to compare.
  const trip2 = await E.sealRow(key, 'moment', { kind: 'trip', title: 'Lisbon & Porto', place_name: 'Alfama', note: 'Tiles', lat: 38.7, lng: -9.1, starts_at: '2026-05-01' });
  await a.put(url('/moments/mmmmmmmm-0202'), trip2);
  const edit = (await sync(b)).edits.find((e) => e.action === 'edited');
  assert.deepEqual(edit.changes.title, [trip.title, trip2.title]);

  // Comments: sealed, and the notification doesn't say what was written or on what.
  assert.equal((await b.put(url('/comments/cccccccc-0202'), { moment_id: 'mmmmmmmm-0202', body: 'yay' })).status, 409);
  const cm = await E.sealRow(key, 'comment', { body: 'Best trip' });
  assert.equal((await b.put(url('/comments/cccccccc-0202'), { moment_id: 'mmmmmmmm-0202', body: cm.body })).status, 200);
  const notices = (await a.get('/api/notices')).body;
  assert.ok(notices.some((n) => n.title === 'Riley commented on a moment' && n.body == null), JSON.stringify(notices));
  // Changing over: Yael locks Riley's old plain comment (a reseal), which counts as no edit.
  const old = await E.sealRow(key, 'comment', { body: 'I was so nervous' });
  assert.equal((await a.put(url('/comments/cccccccc-0201'), { moment_id: 'mmmmmmmm-0201', body: old.body })).status, 403, 'not without reseal');
  assert.equal((await a.put(url('/comments/cccccccc-0201'), { moment_id: 'mmmmmmmm-0201', body: old.body, reseal: true })).status, 200);
  assert.equal((await a.put(url('/comments/cccccccc-0201'), { moment_id: 'mmmmmmmm-0201', body: old.body, reseal: true })).status, 200, 'already locked: a second reseal does nothing');
  const again = await E.sealRow(key, 'comment', { body: 'rewritten by someone else' });
  assert.equal((await a.put(url('/comments/cccccccc-0201'), { moment_id: 'mmmmmmmm-0201', body: again.body })).status, 403, 'once locked, only its author changes it');
  const c1 = (await sync(b)).comments.find((c) => c.id === 'cccccccc-0201');
  assert.deepEqual([c1.person_id, c1.edited], [riley, false]);
  const first = await E.sealRow(key, 'moment', { kind: 'date', title: 'First date', place_name: 'Cafe Lune', note: 'Rain', starts_at: '2025-02-14' });
  assert.equal((await a.put(url('/moments/mmmmmmmm-0201'), { ...first, reseal: true })).status, 200);
  s = await sync(b);
  assert.equal(s.space.unconverted, 0);
  assert.equal(s.edits.filter((e) => e.moment_id === 'mmmmmmmm-0201').length, 1, 'a reseal adds no history');

  // Photos must arrive encrypted; import waits.
  const ph = (type) => { const f = new FormData(); f.set('id', 'pppppppp-0201'); f.set('moment_id', 'mmmmmmmm-0202');
    f.set('full', new Blob([new Uint8Array(900)], { type }), 'p'); f.set('thumb', new Blob([new Uint8Array(90)], { type }), 't'); return f; };
  assert.equal((await a.req('POST', url('/photos'), ph('image/jpeg'))).status, 409);
  assert.equal((await a.req('POST', url('/photos'), ph('application/octet-stream'))).status, 200);
  assert.equal((await sync(b)).photos[0].e2e, true);
  assert.equal((await a.post(url('/import'), { moments: [] })).status, 409);

  // A new device of Riley's asks for the key; Yael's phone wraps it for that device's public key.
  const b2 = client(env); b2.token = b.token;
  const dev = await E.newDeviceKeys();
  const kr = await b2.post(url('/privacy/keys'), { pub: dev.pub });
  assert.equal(kr.status, 200);
  assert.equal(kr.body.check, await E.pubCheck(dev.pub, 6));
  const seen = (await sync(a)).key_requests;
  assert.deepEqual(seen.map((k) => [k.person, k.pub]), [[riley, dev.pub]]);
  assert.equal((await b2.post(url(`/privacy/keys/${kr.body.id}`), { wrapped: 'x' })).status, 400, 'not by itself');
  assert.equal((await a.post(url(`/privacy/keys/${kr.body.id}`), { wrapped: await E.wrapFor(key, dev.pub) })).status, 200);
  const mine = (await sync(b2)).my_key;
  assert.equal(await E.keyCheck(await E.unwrap(mine.wrapped, dev.privateKey, mine.pub)), check);

  // Turning off takes everyone too; then plain text is accepted again.
  await a.post(url('/privacy'), { want: 'off' });
  assert.equal((await a.post(url('/privacy/stop'))).status, 409);
  await b.post(url('/privacy'), { want: 'off' });
  assert.equal((await a.post(url('/privacy/stop'))).status, 200);
  s = await sync(a);
  assert.deepEqual([s.space.e2e, s.space.key_check, s.space.unconverted > 0], [false, null, true]);
  assert.equal((await a.put(url('/moments/mmmmmmmm-0202'), { kind: 'trip', title: 'Lisbon', starts_at: '2026-05-01', reseal: true })).status, 200);
  assert.equal((await a.put(url('/moments/mmmmmmmm-0203'), trip)).status, 409, 'sealed text is refused once it is off');
});

test('private spaces: a device joining sends its public key; the check number comes from it and the approval carries the wrapped key', async () => {
  const E = await import('../public/js/e2e.js');
  const env = fresh();
  const a = client(env), b = client(env);
  await a.signUp();
  const s = await a.post('/api/spaces', { me: { name: 'Yael' }, partner: { name: 'Riley' } });
  const space = s.body.space;
  await a.post(`/api/spaces/${space}/privacy`, { want: 'on' });
  const key = await E.newSpaceKey();
  assert.equal((await a.post(`/api/spaces/${space}/privacy/start`, { key_check: await E.keyCheck(key) })).status, 200, 'alone, one vote is everyone');
  await b.signUp();
  const dev = await E.newDeviceKeys();
  const r = await b.post(`/api/invites/${s.body.invite}/accept`, { pub: dev.pub });
  assert.equal(r.body.check, await E.pubCheck(dev.pub));
  const req = (await a.req('GET', `/api/spaces/${space}/sync?since=0`, undefined, { 'x-heartmap-e2e': '1' })).body.requests[0];
  assert.equal(req.pub, dev.pub);
  assert.equal(await E.pubCheck(req.pub), req.check, 'the approving phone can work the number out itself');
  assert.equal((await a.post(`/api/spaces/${space}/requests/${req.id}`, { approve: true, wrapped: await E.wrapFor(key, req.pub) })).status, 200);
  const done = await b.get(`/api/requests/${r.body.request}?s=${r.body.secret}`);
  assert.equal(done.body.status, 'approved');
  assert.equal(await E.keyCheck(await E.unwrap(done.body.key.wrapped, dev.privateKey, dev.pub)), await E.keyCheck(key));
});

// ---------- abuse limits and photo types (security audit, Dec 2026) ----------

/** Runs `fn` with some QUOTA values lowered, then puts them back. */
async function withQuota(over, fn) {
  const was = { ...QUOTA };
  Object.assign(QUOTA, over);
  try { return await fn(); } finally { Object.assign(QUOTA, was); }
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const photoForm = (id, mid, full = jpg(400), thumb = jpg(40), type = 'image/jpeg') => {
  const f = new FormData(); f.set('id', id); f.set('moment_id', mid);
  f.set('full', new Blob([full], { type }), 'p.jpg'); f.set('thumb', new Blob([thumb], { type }), 't.jpg'); return f;
};

test('limits: new accounts are rate limited per network, kept only as a hash', async () => {
  const env = fresh();
  const make = (ip) => worker.fetch(new Request('https://heartmap.test/api/account', { method: 'POST', body: '{"of_age":true}', headers: { 'cf-connecting-ip': ip } }), env, ctx);
  await withQuota({ accountsPerHour: 3 }, async () => {
    for (let i = 0; i < 3; i++) assert.equal((await make('203.0.113.9')).status, 201);
    const over = await make('203.0.113.9');
    assert.equal(over.status, 429);
    assert.match((await over.json()).error, /Too many new accounts/);
    assert.equal((await make('198.51.100.4')).status, 201, 'another network is unaffected');
  });
  assert.doesNotMatch(JSON.stringify(env.DB.raw.prepare('SELECT * FROM hits').all()), /203\.0\.113/, 'the address itself is never stored');
});

test('limits: spaces per account, moments per space, and imports past the cap are refused whole', async () => {
  const { a, space } = await couple();
  await withQuota({ spacesPerAccount: 2 }, async () => {
    assert.equal((await a.post('/api/spaces', { me: { name: 'Yael' } })).status, 201);
    const over = await a.post('/api/spaces', { me: { name: 'Yael' } });
    assert.equal(over.status, 403);
    assert.match(over.body.error, /2 spaces/);
  });
  await withQuota({ momentsPerSpace: 3 }, async () => {
    for (const i of [1, 2]) assert.equal((await a.put(`/api/spaces/${space}/moments/mmmmmmmm-c00${i}`, { kind: 'date', title: `M${i}`, starts_at: '2026-01-0' + i })).status, 200);
    const file = { version: 1, moments: [{ date: '2022-06-01', kind: 'date', title: 'A' }, { date: '2022-06-02', kind: 'date', title: 'B' }] };
    for (const q of ['?dry=1', '']) {
      const r = await a.post(`/api/spaces/${space}/import${q}`, file);
      assert.equal(r.status, 413);
      assert.match(r.body.error, /past 3 moments \(it has 2\)\. Nothing was imported/);
    }
    assert.equal((await a.get(`/api/spaces/${space}/sync?since=0`)).body.moments.length, 2, 'nothing imported');
    assert.equal((await a.put(`/api/spaces/${space}/moments/mmmmmmmm-c003`, { kind: 'date', title: 'M3', starts_at: '2026-01-03' })).status, 200);
    const full = await a.put(`/api/spaces/${space}/moments/mmmmmmmm-c004`, { kind: 'date', title: 'M4', starts_at: '2026-01-04' });
    assert.equal(full.status, 413);
    assert.match(full.body.error, /up to 3 moments/);
    assert.equal((await a.put(`/api/spaces/${space}/moments/mmmmmmmm-c001`, { kind: 'date', title: 'M1 edited', starts_at: '2026-01-01' })).status, 200, 'editing is fine at the cap');
  });
});

test('limits: photos per space, storage per space and photos per hour; existing photos are untouched', async () => {
  const { a, space, env } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  await a.put(url('/moments/mmmmmmmm-p001'), { kind: 'date', title: 'Zoo', starts_at: '2026-02-01' });
  await withQuota({ photosPerSpace: 2 }, async () => {
    for (const id of ['pppppppp-c001', 'pppppppp-c002']) assert.equal((await a.req('POST', url('/photos'), photoForm(id, 'mmmmmmmm-p001'))).status, 200);
    const over = await a.req('POST', url('/photos'), photoForm('pppppppp-c003', 'mmmmmmmm-p001'));
    assert.equal(over.status, 403);
    assert.match(over.body.error, /up to 2 photos/);
    assert.equal(env.PHOTOS.m.size, 4, 'nothing new stored');
    assert.equal((await a.get(url('/photos/pppppppp-c001'))).status, 200, 'existing photos still there');
    assert.equal((await a.req('POST', url('/photos'), photoForm('pppppppp-c001', 'mmmmmmmm-p001'))).status, 200, 're-sending a photo already there is fine');
  });
  await withQuota({ bytesPerSpace: 1000 }, async () => {
    const over = await a.req('POST', url('/photos'), photoForm('pppppppp-c004', 'mmmmmmmm-p001', jpg(600)));
    assert.equal(over.status, 413);
    assert.match(over.body.error, /out of storage/);
  });
  await withQuota({ photosPerHour: 3 }, async () => {
    // Two uploads already counted this hour, plus this one.
    assert.equal((await a.req('POST', url('/photos'), photoForm('pppppppp-c005', 'mmmmmmmm-p001'))).status, 200);
    const busy = await a.req('POST', url('/photos'), photoForm('pppppppp-c006', 'mmmmmmmm-p001'));
    assert.equal(busy.status, 429, 'the app keeps it and tries again later');
  });
});

test('limits: place searches that reach the search service are limited per account', async () => {
  const { a } = await couple();
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify([{ display_name: 'Lisbon, Portugal', lat: '38.7', lon: '-9.1' }])); };
  try {
    await withQuota({ geoPerHour: 2 }, async () => {
      assert.equal((await a.get('/api/geo?q=lisbon')).status, 200);
      assert.equal((await a.get('/api/geo?q=porto')).status, 200);
      const over = await a.get('/api/geo?q=faro');
      assert.equal(over.status, 429);
      assert.match(over.body.error, /breather/);
      assert.equal(calls, 2);
    });
  } finally { globalThis.fetch = real; }
});

test('photo types: bytes are sniffed, stored and served as what they are, never rendered as a page', async () => {
  const { a, b, space, env } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  await a.put(url('/moments/mmmmmmmm-s001'), { kind: 'date', title: 'Zoo', starts_at: '2026-02-01' });
  assert.equal(sniffImage(jpg(4)), 'image/jpeg');
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
  const bad = await a.req('POST', url('/photos'), photoForm('pppppppp-s001', 'mmmmmmmm-s001', html, html, 'image/png'));
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /JPEG, WebP or PNG/);
  assert.equal(env.PHOTOS.m.size, 0);
  const badThumb = await a.req('POST', url('/photos'), photoForm('pppppppp-s001', 'mmmmmmmm-s001', jpg(40), html));
  assert.equal(badThumb.status, 400, 'the thumbnail is checked too');
  // A real PNG labelled as a JPEG is kept as a PNG.
  assert.equal((await a.req('POST', url('/photos'), photoForm('pppppppp-s002', 'mmmmmmmm-s001', PNG, PNG, 'image/jpeg'))).status, 200);
  const got = await b.get(url('/photos/pppppppp-s002'));
  assert.equal(got.r.headers.get('content-type'), 'image/png');
  assert.equal(got.r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(got.r.headers.get('content-security-policy'), /sandbox/);
  assert.equal(got.r.headers.get('content-disposition'), null);
  // Stored before sniffing with a type that isn't an image: a download, never a page.
  const k = `s/${space}/pppppppp-s002.jpg`;
  env.PHOTOS.m.get(k).httpMetadata = { contentType: 'text/html' };
  const old = await b.get(url('/photos/pppppppp-s002'));
  assert.equal(old.r.headers.get('content-type'), 'application/octet-stream');
  assert.equal(old.r.headers.get('content-disposition'), 'attachment');
  // JSON answers carry nosniff too.
  assert.equal((await a.get('/api/me')).r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await a.get('/api/nope')).r.headers.get('x-content-type-options'), 'nosniff');
});

test('join requests: the waiting device polls with its secret in a header, or in ?s= from older apps; a wrong one is 404', async () => {
  const env = fresh();
  const a = client(env), b = client(env);
  await a.signUp(); await b.signUp();
  const s = await a.post('/api/spaces', { me: { name: 'Yael' }, partner: { name: 'Riley' } });
  const r = await b.post(`/api/invites/${s.body.invite}/accept`, {});
  const id = r.body.request;
  assert.equal((await b.req('GET', `/api/requests/${id}`, undefined, { 'x-heartmap-secret': r.body.secret })).body.status, 'pending');
  assert.equal((await b.get(`/api/requests/${id}?s=${r.body.secret}`)).body.status, 'pending', 'older apps still work');
  assert.equal((await b.req('GET', `/api/requests/${id}`, undefined, { 'x-heartmap-secret': 'wrong' })).status, 404);
  assert.equal((await b.get(`/api/requests/${id}`)).status, 404);
  // The iPhone app may send the header cross-origin.
  const pre = await worker.fetch(new Request('https://heartmap.test/api/requests/x', { method: 'OPTIONS', headers: { origin: 'capacitor://localhost' } }), env, ctx);
  assert.match(pre.headers.get('access-control-allow-headers'), /x-heartmap-secret/);
});

test('logs: errors never carry headers, query strings or codes; invocation logs (which record headers) are off', async () => {
  const src = readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8') + readFileSync(new URL('../src/seal.js', import.meta.url), 'utf8')
    + readFileSync(new URL('../src/hub.js', import.meta.url), 'utf8') + readFileSync(new URL('../src/push.js', import.meta.url), 'utf8') + readFileSync(new URL('../src/apple.js', import.meta.url), 'utf8');
  const calls = src.match(/console\.(log|warn|error|info|debug)\([^\n]*/g) || [];
  assert.ok(calls.length >= 1);
  for (const c of calls) assert.doesNotMatch(c, /headers|request\.url|searchParams|url\.search|\burl\b(?!\.pathname)|token|secret|authorization/i, c);
  assert.equal(logPath('/api/invites/ABCDEFGH2345/accept'), '/api/invites/…/accept');
  assert.equal(logPath('/api/spaces/x/sync'), '/api/spaces/x/sync');
  const cfg = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(cfg.observability.logs.invocation_logs, false);
  assert.equal(cfg.observability.redact_query_string, true);
});

test('VAPID key pair: sealed at rest with the data key; a plain one from before is kept (not replaced) and sealed in place', async () => {
  if (process.env.HEARTMAP_TEST_PLAIN) return;
  const env = fresh();
  const pushes = [];
  const fakeFetch = async (u, init) => { pushes.push(init.headers.Authorization); return new Response(null, { status: 201 }); };
  const a = client(env);
  await a.signUp();
  await a.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  const acct = (await a.get('/api/me')).body.account;
  // A pair stored plain before the key existed.
  const legacy = await generateVapid();
  env.DB.raw.prepare("INSERT OR REPLACE INTO config (k, v) VALUES ('vapid', ?)").run(JSON.stringify(legacy));
  assert.equal((await a.get('/api/push/key')).body.key, legacy.pub, 'the same public key: existing subscriptions keep working');
  const row = () => env.DB.raw.prepare("SELECT v FROM config WHERE k = 'vapid'").get().v;
  assert.match(row(), /^hm2:/, 'rewritten sealed');
  assert.doesNotMatch(row(), /"d"/, 'no private key in the clear');
  assert.equal(await notify(env, [acct], { kind: 'tap', title: 'hi' }, fakeFetch), 1);
  assert.match(pushes[0], new RegExp(`k=${legacy.pub}$`), 'pushes are still signed with the same pair');
  // Sealed rows round-trip; a fresh database makes the pair sealed from the start.
  assert.equal((await a.get('/api/push/key')).body.key, legacy.pub);
  const env2 = fresh();
  const c = client(env2); await c.signUp();
  const k2 = (await c.get('/api/push/key')).body.key;
  assert.match(env2.DB.raw.prepare("SELECT v FROM config WHERE k = 'vapid'").get().v, /^hm2:/);
  assert.equal((await c.get('/api/push/key')).body.key, k2);
  // Without a data key nothing changes: plain, as before.
  const env3 = fresh(); delete env3.HEARTMAP_DATA_KEY;
  const d = client(env3); await d.signUp();
  await d.get('/api/push/key');
  assert.ok(JSON.parse(env3.DB.raw.prepare("SELECT v FROM config WHERE k = 'vapid'").get().v).priv);
});

test('encryption at rest is bound to each row: a sealed value copied to another row, space or account does not open; legacy rows still open and get re-sealed', async () => {
  if (process.env.HEARTMAP_TEST_PLAIN) return;
  const { env, a, b, space } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`;
  const raw = env.DB.raw;
  await a.put(url('/moments/mmmmmmmm-b001'), { kind: 'date', title: 'Secret picnic', starts_at: '2026-03-01', note: 'shh' });
  await a.put(url('/moments/mmmmmmmm-b002'), { kind: 'date', title: 'Bowling', starts_at: '2026-03-02' });
  await a.req('POST', url('/photos'), photoForm('pppppppp-b001', 'mmmmmmmm-b001', jpg(500, 5)));
  await a.req('POST', url('/photos'), photoForm('pppppppp-b002', 'mmmmmmmm-b002', jpg(500, 6)));
  const title = (id) => raw.prepare('SELECT title FROM moments WHERE id = ?').get(id).title;
  assert.match(title('mmmmmmmm-b001'), /^hm2:/);
  assert.equal(env.PHOTOS.m.get(`s/${space}/pppppppp-b001.jpg`).customMetadata.sealed, '2');
  assert.equal(raw.prepare("SELECT sealed FROM photos WHERE id = 'pppppppp-b001'").get().sealed, 2);

  // Someone with write access to the database copies one moment's sealed text onto another: it won't open there.
  raw.prepare('UPDATE moments SET title = ? WHERE id = ?').run(title('mmmmmmmm-b001'), 'mmmmmmmm-b002');
  assert.equal((await b.get(url('/sync?since=0'))).status, 500);
  raw.prepare('UPDATE moments SET title = ? WHERE id = ?').run('Bowling', 'mmmmmmmm-b002');
  assert.equal((await b.get(url('/sync?since=0'))).status, 200);
  // Same for photos: one photo's sealed bytes under another photo's id don't open.
  const p1 = env.PHOTOS.m.get(`s/${space}/pppppppp-b001.jpg`);
  env.PHOTOS.m.set(`s/${space}/pppppppp-b002.jpg`, { ...p1 });
  assert.equal((await b.get(url('/photos/pppppppp-b002'))).status, 500);
  assert.equal(new Uint8Array((await b.get(url('/photos/pppppppp-b001'))).body)[3], 5, 'the original still opens');
  // Notices are bound to their account.
  const [n1] = raw.prepare("SELECT id, account_id, title FROM notices WHERE title LIKE 'hm2:%' LIMIT 1").all();
  assert.ok(n1, 'notices are sealed');

  // Legacy (hm1, AAD = table only, and photos sealed '1') rows still open, and the cron re-seals them bound.
  const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), 'AES-GCM', false, ['encrypt']);
  const legacy = async (bytes, aad) => {
    const iv = new Uint8Array(12).fill(1);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, bytes));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
  };
  const b64 = (u) => btoa(String.fromCharCode(...u));
  const packed = new TextEncoder().encode(JSON.stringify(['Old picnic', 'Liberty Park', 'Ants', 40.7, -111.8]));
  await a.put(url('/moments/mmmmmmmm-b003'), { kind: 'date', title: 'placeholder', starts_at: '2024-06-01' });
  raw.prepare('UPDATE moments SET title = ?, place_name = NULL, note = NULL, lat = NULL, lng = NULL WHERE id = ?').run('hm1:' + b64(await legacy(packed, 'moments')), 'mmmmmmmm-b003');
  env.PHOTOS.m.set(`s/${space}/pppppppp-b001.jpg`, { bytes: await legacy(jpg(400, 4), 'photo'), httpMetadata: { contentType: 'image/jpeg' }, customMetadata: { sealed: '1' } });
  raw.prepare("UPDATE photos SET sealed = 1 WHERE id = 'pppppppp-b001'").run();
  const s1 = await b.get(url('/sync?since=0'));
  const old = s1.body.moments.find((m) => m.id === 'mmmmmmmm-b003');
  assert.deepEqual([old.title, old.place_name, old.note, old.lat], ['Old picnic', 'Liberty Park', 'Ants', 40.7], 'legacy rows open');
  assert.equal(new Uint8Array((await b.get(url('/photos/pppppppp-b001'))).body)[3], 4, 'legacy photos open');
  assert.match(title('mmmmmmmm-b003'), /^hm1:/, 'reading never rewrites');
  // An edit seals it afresh, bound; the cron re-seals the rest.
  env.PHOTOS.m.delete(`s/${space}/pppppppp-b002.jpg`); raw.prepare("UPDATE photos SET deleted = 1 WHERE id = 'pppppppp-b002'").run();
  assert.ok(await sealOldData(env) > 0);
  assert.match(title('mmmmmmmm-b003'), /^hm2:/);
  assert.equal(env.PHOTOS.m.get(`s/${space}/pppppppp-b001.jpg`).customMetadata.sealed, '2');
  assert.equal(raw.prepare("SELECT sealed FROM photos WHERE id = 'pppppppp-b001'").get().sealed, 2);
  assert.equal(await sealOldData(env), 0, 'nothing legacy left');
  assert.equal((await b.get(url('/sync?since=0'))).body.moments.find((m) => m.id === 'mmmmmmmm-b003').title, 'Old picnic');
  assert.equal(new Uint8Array((await b.get(url('/photos/pppppppp-b001'))).body)[3], 4);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM moments WHERE title LIKE 'hm1:%'").get().n, 0);
});

test('link photos: the worker fetches them for members, so the other site never sees the phone', async () => {
  const { a, space, env } = await couple();
  const stranger = client(env);
  const file = { version: 1, moments: [{ date: '2022-06-01', kind: 'trip', title: 'Lisbon', photos: ['https://img.example.com/lisbon.png', 'https://127.0.0.1/x.png'] }] };
  const dry = await a.post(`/api/spaces/${space}/import?dry=1`, file);
  assert.equal(dry.body.links, 2, 'the preview counts link photos');
  await a.post(`/api/spaces/${space}/import`, file);
  const photos = (await a.get(`/api/spaces/${space}/sync?since=0`)).body.photos;
  const id = (u) => photos.find((p) => p.url === u).id;
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (u, init) => {
    seen.push(u);
    assert.equal(init.redirect, 'manual');
    if (u === 'https://img.example.com/lisbon.png') return new Response(PNG, { headers: { 'content-type': 'text/html' } });
    return new Response('nope', { status: 500 });
  };
  try {
    const r = await a.get(`/api/spaces/${space}/photos/${id('https://img.example.com/lisbon.png')}/link`);
    assert.equal(r.status, 200);
    assert.deepEqual(new Uint8Array(r.body), PNG);
    assert.equal(r.r.headers.get('content-type'), 'image/png', 'sniffed, not what the site said');
    assert.equal(r.r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.r.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await a.get(`/api/spaces/${space}/photos/${id('https://127.0.0.1/x.png')}/link`)).status, 404);
    assert.deepEqual(seen, ['https://img.example.com/lisbon.png'], 'an IP address is never fetched');
    await stranger.signUp();
    assert.equal((await stranger.get(`/api/spaces/${space}/photos/${id('https://img.example.com/lisbon.png')}/link`)).status, 403);
  } finally { globalThis.fetch = real; }
});

test('link photos: SSRF guards on the address, every redirect, size and type', async () => {
  for (const bad of ['http://img.example.com/a.png', 'https://localhost/a.png', 'https://printer.local/a.png', 'https://10.0.0.1/a.png',
    'https://0x7f.1/a.png', 'https://[::1]/a.png', 'https://user:pw@img.example.com/a.png', 'https://img.example.com:8443/a.png', 'https://intranet/a.png', 'not a url']) {
    assert.equal(safeLinkUrl(bad), null, bad);
  }
  assert.ok(safeLinkUrl('https://img.example.com/a.png'));
  const jpeg = jpg(100);
  const site = (routes) => async (u) => { const r = routes[u]; return typeof r === 'function' ? r() : r ?? new Response('', { status: 404 }); };
  const redirect = (to) => () => new Response(null, { status: 302, headers: { location: to } });
  // A redirect to a fine host is followed; to a private one, or plain http, is not.
  assert.ok(await fetchLinkPhoto('https://a.example.com/p', site({ 'https://a.example.com/p': redirect('/q'), 'https://a.example.com/q': () => new Response(jpeg) })));
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', site({ 'https://a.example.com/p': redirect('https://127.0.0.1/x') })), null);
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', site({ 'https://a.example.com/p': redirect('http://a.example.com/x') })), null);
  // Endless redirects stop.
  let hops = 0;
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', async () => { hops++; return new Response(null, { status: 301, headers: { location: 'https://a.example.com/p' } }); }), null);
  assert.equal(hops, 4);
  // Not an image, or too big (by header or by what actually arrives).
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', site({ 'https://a.example.com/p': () => new Response('<html>hi</html>', { headers: { 'content-type': 'image/png' } }) })), null);
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', site({ 'https://a.example.com/p': () => new Response(jpeg, { headers: { 'content-length': '20000000' } }) })), null);
  const huge = new ReadableStream({ start(c) { c.enqueue(jpg(6e6)); c.enqueue(new Uint8Array(6e6)); c.close(); } });
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', site({ 'https://a.example.com/p': () => new Response(huge) })), null);
  assert.equal(await fetchLinkPhoto('https://a.example.com/p', async () => { throw new Error('down'); }), null);
});

test('taps since: a phone that was asleep gets what it missed, per device, without touching the notices', async () => {
  const { a, b, space } = await couple();
  const start = (await b.get(`/api/spaces/${space}/taps`)).body;
  assert.deepEqual(start.taps, [], 'a device that never asked starts from now');
  await new Promise((r) => setTimeout(r, 3));
  await a.post(`/api/spaces/${space}/tap`, { say: 'morning' });
  await new Promise((r) => setTimeout(r, 3));
  await a.post(`/api/spaces/${space}/tap`);
  const got = (await b.get(`/api/spaces/${space}/taps?since=${start.now}`)).body.taps;
  assert.deepEqual(got.map((t) => [t.say, t.text]), [['tap', 'Yael is thinking of you'], ['morning', 'Yael says good morning']]);
  assert.equal((await b.get(`/api/spaces/${space}/taps?since=${got[0].at}`)).body.taps.length, 0);
  assert.equal((await a.get(`/api/spaces/${space}/taps?since=${start.now}`)).body.taps.length, 0, 'not your own');
  assert.equal((await b.get('/api/notices')).body.length, 2, 'still there for the service worker');
});

const p8 = async () => {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const b = Buffer.from(await crypto.subtle.exportKey('pkcs8', k.privateKey)).toString('base64');
  return { pem: `-----BEGIN PRIVATE KEY-----\n${b.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`, pub: k.publicKey };
};
test('iPhone notifications: refused until set up, then encrypted for the phone, signed for Apple, and dead tokens forgotten', async () => {
  const { env, a, b, space } = await couple();
  const token = 'ab'.repeat(32), pushKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  assert.equal((await b.get('/api/me')).body.apns, false);
  assert.equal((await b.post('/api/push', { endpoint: `apns:${token}`, key: pushKey })).status, 409);
  const { pem, pub } = await p8();
  Object.assign(env, { APNS_KEY: pem, APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456' });
  assert.equal((await b.get('/api/me')).body.apns, true);
  assert.equal((await b.post('/api/push', { endpoint: `apns:${token}` })).status, 400, 'no key, no words');
  assert.equal((await b.post('/api/push', { endpoint: 'apns:../../x', key: pushKey })).status, 400);
  assert.equal((await b.post('/api/push', { endpoint: `apns:${token}`, key: pushKey })).status, 200);
  assert.equal((await b.get('/api/me')).body.push, true);
  if (!process.env.HEARTMAP_TEST_PLAIN) assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM devices').all()).includes(pushKey), 'the key is sealed at rest');

  const acct = (await b.get('/api/me')).body.account, calls = [];
  const apple = (status, reason) => async (u, init) => { calls.push({ u, ...init }); return new Response(reason ? JSON.stringify({ reason }) : null, { status }); };
  const notice = { space_id: space, kind: 'tap', title: 'Yael misses you', body: 'Send one back?' };
  assert.equal(await notify(env, [acct], notice, apple(200)), 1);
  const c = calls[0];
  assert.equal(c.u, `https://api.push.apple.com/3/device/${token}`);
  assert.equal(c.headers['apns-topic'], 'info.tonysapps.heartmap');
  assert.ok(!/Yael|misses/.test(c.body), 'Apple never sees the words');
  const sent = JSON.parse(c.body);
  assert.equal(sent.aps['mutable-content'], 1);
  // What NotifyExtension does: CryptoKit's combined box is iv + ciphertext + tag.
  const box = Buffer.from(sent.e, 'base64'), key = await crypto.subtle.importKey('raw', Buffer.from(pushKey, 'base64'), 'AES-GCM', false, ['decrypt']);
  const words = JSON.parse(Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12) }, key, box.subarray(12))).toString());
  assert.deepEqual(words, { title: 'Yael misses you', body: 'Send one back?', route: '#/home' });
  const jwt = c.headers.authorization.replace('bearer ', ''), [h, p, sig] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'KEY1234567' });
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).iss, 'TEAM123456');
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(sig, 'base64url'), Buffer.from(`${h}.${p}`)));

  await notify(env, [acct], notice, apple(200));
  assert.equal(calls[1].headers.authorization, c.headers.authorization, 'the provider token is reused');
  // The same iPhone signed in as someone else: only the newest sign-in is notified.
  await a.post('/api/push', { endpoint: `apns:${token}`, key: pushKey });
  assert.equal((await b.get('/api/me')).body.push, false);
  const other = (await a.get('/api/me')).body.account;
  assert.equal(await notify(env, [other], notice, apple(410, 'Unregistered')), 0);
  assert.equal((await a.get('/api/me')).body.push, false, 'a dead token is forgotten');
});

test('a broken Apple key does not stop browser notifications', async () => {
  const { env, a, b } = await couple();
  Object.assign(env, { APNS_KEY: 'nonsense', APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' });
  await a.post('/api/push', { endpoint: `apns:${'cd'.repeat(32)}`, key: Buffer.alloc(32, 1).toString('base64') });
  await b.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  const accts = await Promise.all([a, b].map(async (c) => (await c.get('/api/me')).body.account));
  const err = console.error; console.error = () => {};
  try { assert.equal(await notify(env, accts, { kind: 'tap', title: 'hi' }, async () => new Response(null, { status: 201 })), 1); } finally { console.error = err; }
});

// ---------- several spaces ----------

/** Yael and Riley as a couple, plus Yael's family with Mum in it. Yael is in both. */
async function twoSpaces() {
  const c = await couple();
  const fam = await c.a.post('/api/spaces', { name: 'Family', me: { name: 'Yael', timezone: 'America/Denver' }, others: [{ name: 'Mum' }, { name: 'Dan' }] });
  assert.equal(fam.status, 201);
  const mum = client(c.env);
  await mum.signUp();
  await join(mum, fam.body.invites[0].code, c.a, fam.body.space);
  return { ...c, fam: fam.body.space, mum, mumId: fam.body.invites[0].person, yaelInFam: fam.body.me };
}
/** Someone in `space` makes a sign-in link for `person`, a device uses it, and `approver` lets it in. */
async function signInLink(dev, maker, approver, space, person) {
  const { code } = (await maker.post(`/api/spaces/${space}/invite`, { person })).body;
  const ask = (await dev.post(`/api/invites/${code}/rejoin`, { label: 'Another phone' })).body;
  assert.equal((await approver.post(`/api/spaces/${space}/requests/${ask.request}`, { approve: true })).status, 200);
  return (await dev.req('GET', `/api/requests/${ask.request}`, undefined, { 'x-heartmap-secret': ask.secret })).body;
}
const names = async (c) => (await c.get('/api/me')).body.spaces.map((s) => s.name);

test('several spaces: one person in two; the others see only theirs', async () => {
  const { a, b, mum, space, fam } = await twoSpaces();
  assert.deepEqual(await names(a), ['Yael & Riley', 'Family']);
  assert.deepEqual(await names(b), ['Yael & Riley']);
  assert.deepEqual(await names(mum), ['Family']);
  await a.put(`/api/spaces/${space}/moments/mmmmmmmm-0900`, { kind: 'date', title: 'Just us', starts_at: '2026-02-14' });
  assert.equal((await mum.get(`/api/spaces/${space}/sync?since=0`)).status, 403);
  assert.ok(!JSON.stringify((await mum.get(`/api/spaces/${fam}/sync?since=0`)).body).includes('Just us'));
  // The same id can't be written into the other space.
  assert.notEqual((await a.put(`/api/spaces/${fam}/moments/mmmmmmmm-0900`, { kind: 'date', title: 'Moved', starts_at: '2026-02-14' })).status, 200);
});

test('several spaces: news in a space is what others did there, never a private moment or a gift idea', async () => {
  const { a, mum, fam, yaelInFam, mumId } = await twoSpaces();
  const news = async (c) => (await c.get('/api/me')).body.spaces.find((s) => s.id === fam).news_at;
  const before = await news(a), wait = () => new Promise((r) => setTimeout(r, 5));
  await wait();
  await a.put(`/api/spaces/${fam}/moments/mmmmmmmm-0910`, { kind: 'date', title: 'Mine', starts_at: '2026-01-01' });
  assert.equal(await news(a), before, 'my own changes are not news to me');
  await mum.put(`/api/spaces/${fam}/moments/mmmmmmmm-0911`, { kind: 'date', title: 'Secret party', starts_at: '2026-01-02', private: true, with: [mumId] });
  await mum.put(`/api/spaces/${fam}/notes/nnnnnnnn-0911`, { kind: 'gift', about: yaelInFam, body: 'A kite' });
  assert.equal(await news(a), before, 'nothing I can\'t see shows as news');
  await wait();
  await mum.put(`/api/spaces/${fam}/moments/mmmmmmmm-0912`, { kind: 'date', title: 'Sunday lunch', starts_at: '2026-01-03' });
  assert.ok(await news(a) > before);
});

test('several spaces: notifications name the space for whoever is in more than one, and open it', async () => {
  const { env, a, b, space, fam, mum } = await twoSpaces();
  await a.get('/api/notices'); await mum.get('/api/notices');
  await mum.post(`/api/spaces/${fam}/tap`, { say: 'hug' });
  const [n] = (await a.get('/api/notices')).body;
  assert.match(n.body, /^Family( · |$)/);
  assert.equal(n.space_id, fam);
  await a.post(`/api/spaces/${fam}/tap`);
  assert.doesNotMatch((await mum.get('/api/notices')).body[0].body || '', /Family/, 'Mum is only in one');
  // To the iPhone: the words carry the space, and the route opens it.
  const { pem } = await p8();
  Object.assign(env, { APNS_KEY: pem, APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456' });
  const pushKey = Buffer.alloc(32, 9).toString('base64');
  await a.post('/api/push', { endpoint: `apns:${'ef'.repeat(32)}`, key: pushKey });
  await b.post('/api/push', { endpoint: `apns:${'ab'.repeat(32)}`, key: pushKey });
  const accts = await Promise.all([a, b].map(async (c) => (await c.get('/api/me')).body.account)), sent = {};
  await notify(env, accts, { space_id: space, kind: 'reminder', title: 'Today: Dinner', body: 'at 19:00' }, async (u, init) => {
    const box = Buffer.from(JSON.parse(init.body).e, 'base64'), key = await crypto.subtle.importKey('raw', Buffer.alloc(32, 9), 'AES-GCM', false, ['decrypt']);
    sent[u.split('/').pop().slice(0, 2)] = JSON.parse(Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12) }, key, box.subarray(12))).toString());
    return new Response(null, { status: 200 });
  });
  assert.deepEqual(sent.ef, { title: 'Today: Dinner', body: 'Yael & Riley · at 19:00', route: `#/in/${space}/calendar` });
  assert.deepEqual(sent.ab, { title: 'Today: Dinner', body: 'at 19:00', route: '#/calendar' });
});

test('your own name for a space: only you see it, in your list, sync and notifications', async () => {
  const { env, a, b, mum, space, fam, yaelInFam } = await twoSpaces();
  const mine = async (c, id) => (await c.get('/api/me')).body.spaces.find((s) => s.id === id).nick;
  const rev = (await mum.get(`/api/spaces/${fam}/sync?since=0`)).body.rev;
  assert.equal(await mine(a, fam), null);
  assert.deepEqual((await a.put(`/api/spaces/${fam}/nick`, { nick: '  The zoo ' })).body, { nick: 'The zoo' });
  assert.equal(await mine(a, fam), 'The zoo');
  assert.equal((await a.get(`/api/spaces/${fam}/sync?since=0`)).body.nick, 'The zoo');
  assert.deepEqual(await names(a), ['Yael & Riley', 'Family'], 'the shared name stays');
  // Nobody else gets it, or even hears that something changed.
  const theirs = (await mum.get(`/api/spaces/${fam}/sync?since=0`)).body;
  assert.equal(theirs.rev, rev);
  assert.equal(theirs.nick, null);
  assert.ok(!JSON.stringify([theirs, (await mum.get('/api/me')).body, (await mum.get(`/api/spaces/${fam}/export`)).body]).includes('zoo'));
  assert.equal((await b.put(`/api/spaces/${fam}/nick`, { nick: 'x' })).status, 403);
  if (env.HEARTMAP_DATA_KEY) assert.match(env.DB.raw.prepare('SELECT nick FROM people WHERE id = ?').get(yaelInFam).nick, /^hm2:/, 'sealed at rest');
  // Notifications: mine say my name for it. Someone else's, about the same thing, never do.
  await b.post('/api/spaces', { name: 'Diary', me: { name: 'Riley' }, others: [] });
  await a.put(`/api/spaces/${space}/nick`, { nick: 'My love' });
  await a.get('/api/notices'); await b.get('/api/notices');
  const accts = await Promise.all([a, b].map(async (c) => (await c.get('/api/me')).body.account));
  await notify(env, accts, { space_id: space, kind: 'reminder', title: 'Today: Dinner', body: 'at 19:00' });
  assert.equal((await a.get('/api/notices')).body[0].body, 'My love · at 19:00');
  assert.equal((await b.get('/api/notices')).body[0].body, 'Yael & Riley · at 19:00');
  // Empty, or the same as the shared name: back to the shared one.
  for (const nick of ['', 'Family', null]) {
    await a.put(`/api/spaces/${fam}/nick`, { nick: 'The zoo' });
    assert.equal((await a.put(`/api/spaces/${fam}/nick`, { nick })).body.nick, null);
  }
  // It goes when you leave.
  await a.put(`/api/spaces/${fam}/nick`, { nick: 'The zoo' });
  await a.post(`/api/spaces/${fam}/leave`);
  assert.equal(env.DB.raw.prepare('SELECT nick FROM people WHERE id = ?').get(yaelInFam).nick, null);
});

test('your own name for a space can be given while joining, and is yours once someone lets you in', async () => {
  const { a, b, mum, fam } = await twoSpaces();
  const dan = (await a.get(`/api/spaces/${fam}/sync?since=0`)).body.people.find((p) => p.display_name === 'Dan').id;
  const { code } = (await a.post(`/api/spaces/${fam}/invite`, { person: dan })).body;
  const ask = (await b.post(`/api/invites/${code}/accept`, { nick: 'Her family' })).body;
  assert.ok(!JSON.stringify((await mum.get(`/api/spaces/${fam}/sync?since=0`)).body).includes('Her family'), 'the one letting them in does not see it');
  assert.equal((await mum.post(`/api/spaces/${fam}/requests/${ask.request}`, { approve: true })).status, 200);
  assert.equal((await b.get('/api/me')).body.spaces.find((s) => s.id === fam).nick, 'Her family');
  assert.ok(!JSON.stringify((await a.get(`/api/spaces/${fam}/sync?since=0`)).body).includes('Her family'));
});

test('a sign-in link approved by someone in one space never opens the person\'s other spaces', async () => {
  const { env, a, b, mum, space, fam, yaelInFam, yael } = await twoSpaces();
  // Mum makes a link for Yael and lets the device in herself.
  const dev = client(env);
  const got = await signInLink(dev, mum, mum, fam, yaelInFam);
  dev.token = got.token;
  const me = (await dev.get('/api/me')).body;
  assert.deepEqual(me.spaces.map((s) => s.name), ['Family']);
  assert.equal(me.limited, true);
  assert.equal((await dev.get(`/api/spaces/${space}/sync?since=0`)).status, 403);
  assert.equal((await dev.post(`/api/spaces/${space}/tap`)).status, 403);
  assert.equal((await dev.req('GET', `/api/spaces/${space}/live`, undefined, { 'sec-websocket-protocol': `heartmap, ${dev.token}`, upgrade: 'websocket' })).status, 403);
  // Nor by way of a device code made there, notices, or deleting the account.
  const dev2 = client(env);
  dev2.token = (await dev2.post('/api/link/claim', { code: (await dev.post('/api/link')).body.code })).body.token;
  assert.deepEqual(await names(dev2), ['Family']);
  await b.post(`/api/spaces/${space}/tap`, { say: 'miss' });
  assert.ok(!(await dev.get('/api/notices')).body.some((n) => n.space_id !== fam));
  assert.ok((await a.get('/api/notices')).body.some((n) => n.space_id === space), 'and it is still unseen for the real one');
  assert.equal((await dev.del('/api/me')).status, 403);
  assert.deepEqual(await names(a), ['Yael & Riley', 'Family']);
  // Pushes about the other space don't go there either.
  await dev.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/limited' });
  const acct = me.account, urls = [];
  await notify(env, [acct], { space_id: space, kind: 'tap', title: 'x' }, async (u) => { urls.push(u); return new Response(null, { status: 201 }); });
  assert.deepEqual(urls, []);
  // Riley letting the same device in adds the couple's space, on the sign-in it already has.
  const more = await signInLink(dev, b, b, space, yael);
  assert.equal(more.same, true);
  assert.equal(more.token, undefined);
  assert.deepEqual(await names(dev), ['Yael & Riley', 'Family']);
  // A space started on a limited device opens there.
  await dev.post('/api/spaces', { name: 'Friends', me: { name: 'Yael' }, others: [{ name: 'Sam' }] });
  assert.deepEqual(await names(dev), ['Yael & Riley', 'Family', 'Friends']);
});

test('a sign-in approved on your own device, or a device code from it, opens everything', async () => {
  const { env, a, mum, fam, yaelInFam } = await twoSpaces();
  const dev = client(env);
  dev.token = (await signInLink(dev, mum, a, fam, yaelInFam)).token;
  assert.deepEqual(await names(dev), ['Yael & Riley', 'Family']);
  const lim = client(env);
  lim.token = (await signInLink(lim, mum, mum, fam, yaelInFam)).token;
  assert.deepEqual(await names(lim), ['Family']);
  const claim = (await lim.post('/api/link/claim', { code: (await a.post('/api/link')).body.code })).body;
  assert.equal(claim.same, true);
  assert.deepEqual(await names(lim), ['Yael & Riley', 'Family']);
  assert.equal((await lim.get('/api/me')).body.limited, false);
});

test('leaving a space nobody else joined erases it; the other spaces stay', async () => {
  const { env, a, space } = await couple();
  const s = (await a.post('/api/spaces', { name: 'Oops', me: { name: 'Yael' }, others: [{ name: 'Nobody' }] })).body;
  await a.put(`/api/spaces/${s.space}/moments/mmmmmmmm-0950`, { kind: 'date', title: 'x', starts_at: '2026-01-01' });
  assert.deepEqual((await a.post(`/api/spaces/${s.space}/leave`)).body, { rev: null, erased: true });
  assert.deepEqual((await a.get('/api/me')).body.spaces.map((x) => x.id), [space]);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM moments WHERE space_id = ?').get(s.space).n, 0);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM spaces').get().n, 1);
});

test('a family space: the choice is kept, names the space, and changes nothing about who is in it', async () => {
  const env = fresh(), a = client(env);
  await a.signUp();
  const s = (await a.post('/api/spaces', { family: true, me: { name: 'Yael' }, others: [{ name: 'Mum' }, { name: 'Dan' }] })).body;
  assert.equal(s.shape, 'circle');
  const { space } = (await a.get(`/api/spaces/${s.space}/sync?since=0`)).body;
  assert.equal(space.name, "Yael's family");
  assert.equal(space.family, true);
  assert.equal((await a.get('/api/me')).body.spaces[0].family, true);
  const two = (await a.post('/api/spaces', { me: { name: 'Yael' }, partner: { name: 'Riley' } })).body;
  assert.equal((await a.get(`/api/spaces/${two.space}/sync?since=0`)).body.space.family, false);
});

test('family: labels and birthdays are stored sealed, shown to everyone, kept when an older app saves without them', async () => {
  const env = fresh(), a = client(env);
  await a.signUp();
  const s = (await a.post('/api/spaces', { family: true, me: { name: 'Yael', timezone: 'UTC' }, others: [{ name: 'Mum', relation: 'Grandma' }, { name: 'Dan' }] })).body;
  const b = `/api/spaces/${s.space}`;
  const ppl = async () => Object.fromEntries((await a.get(`${b}/sync?since=0`)).body.people.map((p) => [p.display_name, p]));
  assert.equal((await ppl()).Mum.relation, 'Grandma');
  const mum = (await ppl()).Mum.id;
  assert.equal((await a.put(`${b}/people/${mum}`, { birthday: '1961-02-29' })).status, 400);
  assert.equal((await a.put(`${b}/people/${mum}`, { birthday: '2999-02-20' })).status, 400);
  assert.equal((await a.put(`${b}/people/${mum}`, { birthday: '1960-02-29' })).status, 200);
  assert.equal((await a.put(`${b}/people/${mum}`, { name: 'Mama' })).status, 200);
  const m = (await ppl()).Mama;
  assert.deepEqual([m.relation, m.birthday, m.birth_year], ['Grandma', '02-29', 1960]);
  if (!process.env.HEARTMAP_TEST_PLAIN) {
    const raw = env.DB.raw.prepare('SELECT * FROM people WHERE id = ?').get(mum);
    assert.ok(raw.home_name.startsWith('hm2:') && raw.relation == null && raw.birth_year == null);
  }
  const kid = (await a.post(`${b}/people`, { name: 'Bo', local: true, relation: 'Kid', birthday: '06-01' })).body;
  assert.equal(kid.id && (await ppl()).Bo.relation, 'Kid');
  assert.equal((await a.get(`${b}/export`)).body.people.find((p) => p.name === 'Mama').birthday, '1960-02-29');
  await a.put(`${b}/people/${mum}`, { birthday: null, relation: null });
  assert.deepEqual([(await ppl()).Mama.birthday, (await ppl()).Mama.relation], [null, null]);
});

test('birthdays: a reminder at 8 for the others, once even when two spaces are shared, never for the person', async () => {
  const { env, a, b, space, riley } = await couple();
  // The same two people in a second space.
  const s2 = (await a.post('/api/spaces', { family: true, me: { name: 'Yael', timezone: 'America/Denver' }, others: [{ name: 'Riley' }] })).body;
  const r2 = (await join(b, s2.invite, a, s2.space)).body.me;
  await a.put(`/api/spaces/${space}/people/${riley}`, { birthday: '1990-02-29' });
  await a.put(`/api/spaces/${s2.space}/people/${r2}`, { birthday: '02-29' });
  await sendReminders(env, Date.parse('2027-02-28T15:05:00Z')); // 8 in Denver, not a leap year
  await sendReminders(env, Date.parse('2027-02-28T07:05:00Z')); // 8 in Berlin, where Riley is
  const titles = async (c) => (await c.get('/api/notices')).body.filter((n) => /birthday/.test(n.title)).map((n) => n.title);
  assert.deepEqual(await titles(a), ["It's Riley's birthday today 🎂"]);
  assert.deepEqual(await titles(b), []);
});

test('birthdays: a heads-up a week before, across a new year and for Feb 29, once even when two spaces are shared', async () => {
  const { env, a, b, space, riley } = await couple();
  const s2 = (await a.post('/api/spaces', { family: true, me: { name: 'Yael', timezone: 'America/Denver' }, others: [{ name: 'Riley' }] })).body;
  const r2 = (await join(b, s2.invite, a, s2.space)).body.me;
  const set = async (birthday) => { await a.put(`/api/spaces/${space}/people/${riley}`, { birthday }); await a.put(`/api/spaces/${s2.space}/people/${r2}`, { birthday }); };
  const got = async (c) => (await c.get('/api/notices')).body.filter((n) => /birthday/.test(n.title)).map((n) => [n.title, n.body]);
  await set('01-03');
  await sendReminders(env, Date.parse('2026-12-26T15:05:00Z')); // eight days before
  await sendReminders(env, Date.parse('2026-12-27T14:05:00Z')); // 7 in Denver
  await sendReminders(env, Date.parse('2026-12-27T15:05:00Z')); // 8 in Denver, a week before
  await sendReminders(env, Date.parse('2026-12-27T15:35:00Z')); // the same hour again
  await sendReminders(env, Date.parse('2027-01-03T15:05:00Z')); // the day itself
  await set('02-29');
  await sendReminders(env, Date.parse('2029-02-21T15:05:00Z')); // a week before Feb 28, which stands in
  await sendReminders(env, Date.parse('2029-02-22T15:05:00Z'));
  await sendReminders(env, Date.parse('2029-02-21T07:05:00Z')); // 8 in Berlin, where Riley is
  const sent = [];
  for (let l; (l = await got(a)).length;) sent.push(...l); // fetching marks them seen
  assert.deepEqual(sent.map((x) => x.join(' | ')).sort(), [
    "It's Riley's birthday today 🎂 | Yael & Riley · Send them some love.",
    "Riley's birthday is in a week 🎁 | Yael & Riley · Sunday, January 3. Time to plan something nice.",
    "Riley's birthday is in a week 🎁 | Yael & Riley · Wednesday, February 28. Time to plan something nice.",
  ]);
  assert.deepEqual(await got(b), []);
});

test('family: whoever starts it runs it and picks admins, who can remove people but not the one who started it', async () => {
  const env = fresh(), a = client(env), m = client(env), d = client(env);
  await a.signUp(); await m.signUp(); await d.signUp();
  const s = (await a.post('/api/spaces', { family: true, me: { name: 'Yael' }, others: [{ name: 'Mum' }, { name: 'Dan' }] })).body;
  const b = `/api/spaces/${s.space}`, [mum, dan] = s.invites.map((i) => i.person);
  assert.equal((await a.post(`${b}/people/${mum}/admin`, { admin: true })).status, 400, 'not before joining');
  await join(m, s.invites[0].code, a, s.space); await join(d, s.invites[1].code, a, s.space);
  assert.equal((await m.post(`${b}/people/${dan}/remove`)).status, 403);
  assert.equal((await m.post(`${b}/people/${mum}/admin`, { admin: true })).status, 403);
  assert.equal((await a.post(`${b}/people/${mum}/admin`, { admin: true })).status, 200);
  const sp = (await d.get(`${b}/sync?since=0`)).body.space;
  assert.deepEqual([sp.remove_rule, sp.admins], ['creator', [s.me, mum]]);
  assert.equal((await m.post(`${b}/people/${s.me}/remove`)).status, 403);
  assert.equal((await m.post(`${b}/people/${dan}/remove`)).body.removed, true);
  // The creator leaves: the admin runs it.
  await a.post(`${b}/leave`);
  assert.deepEqual((await m.get(`${b}/sync?since=0`)).body.space.admins, [mum]);
});

test('a space holds 25 people', async () => {
  const env = fresh(), a = client(env);
  await a.signUp();
  const s = (await a.post('/api/spaces', { family: true, me: { name: 'Yael' }, others: Array.from({ length: 30 }, (_, i) => ({ name: `P${i}` })) })).body;
  assert.equal(s.invites.length, 24);
  assert.equal((await a.post(`/api/spaces/${s.space}/people`, { name: 'One more' })).status, 400);
});

/** A family of three who have all joined: Yael (started it), Mum and Dan. */
async function family3(env = fresh()) {
  const a = client(env), m = client(env), d = client(env);
  await a.signUp(); await m.signUp(); await d.signUp();
  const s = (await a.post('/api/spaces', { family: true, me: { name: 'Yael' }, others: [{ name: 'Mum' }, { name: 'Dan' }] })).body;
  await join(m, s.invites[0].code, a, s.space); await join(d, s.invites[1].code, a, s.space);
  for (const c of [a, m, d]) await c.get('/api/notices');
  return { env, a, m, d, space: s.space, b: `/api/spaces/${s.space}`, yael: s.me, mum: s.invites[0].person, dan: s.invites[1].person };
}
const wallPhoto = (id, post) => { const f = new FormData(); f.set('id', id); f.set('post_id', post); f.set('full', new Blob([jpg(900)], { type: 'image/jpeg' })); f.set('thumb', new Blob([jpg(90)], { type: 'image/jpeg' })); return f; };
const titles = async (c) => (await c.get('/api/notices')).body.map((n) => n.title);

test('wall: posts, photos, comments and reactions reach everyone, sealed at rest; only the writer edits', async () => {
  const { env, a, m, d, b, space, mum } = await family3();
  const outsider = client(env); await outsider.signUp();
  assert.equal((await a.put(`${b}/posts/post-0001`, { body: 'Snow day!', photos: 1 })).status, 200);
  assert.equal((await a.post(`${b}/photos`, wallPhoto('wallpic-01', 'post-0001'))).status, 200);
  assert.equal((await m.post(`${b}/photos`, wallPhoto('wallpic-02', 'post-0001'))).status, 403, 'not on someone else\'s post');
  assert.deepEqual(await titles(m), ['Yael posted on the wall']);
  assert.equal((await outsider.put(`${b}/posts/post-0002`, { body: 'x' })).status, 403);
  assert.equal((await outsider.get(`${b}/photos/wallpic-01`)).status, 403);
  assert.equal((await d.get(`${b}/photos/wallpic-01`)).status, 200);
  assert.equal((await m.put(`${b}/posts/post-0001`, { body: 'mine now' })).status, 403);
  assert.equal((await m.put(`${b}/comments/wcomment-1`, { post_id: 'post-0001', body: 'So pretty' })).status, 200);
  assert.equal((await m.put(`${b}/reactions/post/post-0001`, { emoji: '❤️' })).status, 200);
  assert.equal((await m.put(`${b}/reactions/post/post-0001`, { emoji: '🎉' })).status, 200);
  assert.equal((await m.put(`${b}/reactions/post/post-0001`, { emoji: 'x' })).status, 400);
  assert.deepEqual((await titles(a)).sort(), ['Mum commented on your post', 'Mum reacted ❤️'], 'one notice per person who reacts');
  assert.deepEqual(await titles(d), ['Yael posted on the wall'], 'a comment does not wake the whole family');
  const s = (await d.get(`${b}/sync?since=0`)).body;
  assert.deepEqual([s.posts[0].body, s.post_photos[0].post_id, s.post_comments[0].body], ['Snow day!', 'post-0001', 'So pretty']);
  assert.deepEqual(s.reactions.map((r) => [r.person, r.emoji]), [[mum, '🎉']]);
  // Older apps read these lists: nothing of the wall is in them.
  assert.deepEqual([s.photos.length, s.comments.length], [0, 0]);
  if (!process.env.HEARTMAP_TEST_PLAIN) assert.ok(env.DB.raw.prepare('SELECT body FROM posts').get().body.startsWith('hm2:'));
  const x = (await a.get(`${b}/export?files=1`)).body;
  assert.deepEqual([x.wall[0].by, x.wall[0].text, x.wall[0].photos, x.wall[0].comments[0].text], ['Yael', 'Snow day!', ['photos/wallpic-01.jpg'], 'So pretty']);
  assert.equal((await a.post(`${b}/import?dry=1`, x)).status, 200);
  await m.put(`${b}/reactions/post/post-0001`, { emoji: null });
  assert.equal((await d.get(`${b}/sync?since=${s.rev}`)).body.reactions[0].deleted, true);
  // Deleting takes all of it, photo files too.
  assert.equal((await m.del(`${b}/posts/post-0001`)).status, 403);
  assert.equal((await a.del(`${b}/posts/post-0001`)).status, 200);
  const after = (await d.get(`${b}/sync?since=${s.rev}`)).body;
  assert.ok(after.posts[0].deleted && after.post_photos[0].deleted && after.post_comments[0].deleted);
  assert.equal([...env.PHOTOS.m.keys()].filter((k) => k.includes('wallpic')).length, 0);
  assert.equal((await a.put(`${b}/posts/post-0001`, { body: 'back?' })).status, 404);
  assert.ok(space);
});

test('wall: a post saved as a moment shares its photos, and each can go without taking the other\'s', async () => {
  const { env, a, m, b } = await family3();
  const files = () => [...env.PHOTOS.m.keys()].length;
  for (const n of [1, 2]) {
    await a.put(`${b}/posts/post-000${n}`, { photos: 1 });
    await a.post(`${b}/photos`, wallPhoto(`wallpic-0${n}`, `post-000${n}`));
    await m.put(`${b}/moments/moment-0${n}`, { kind: 'happening', title: 'Snow', starts_at: '2026-01-05', with: [] });
    assert.equal((await m.post(`${b}/posts/post-000${n}/keep`, { moment_id: `moment-0${n}` })).status, 200);
  }
  let s = (await m.get(`${b}/sync?since=0`)).body;
  assert.equal(s.posts[0].moment_id, 'moment-01');
  assert.equal(s.photos.find((p) => p.id === 'wallpic-01').moment_id, 'moment-01', 'older apps see it in the moment');
  await a.del(`${b}/posts/post-0001`);
  await m.del(`${b}/moments/moment-02`);
  assert.equal(files(), 4);
  s = (await m.get(`${b}/sync?since=0`)).body;
  assert.deepEqual(s.photos.map((p) => [p.id, p.post_id]), [['wallpic-01', null]]);
  assert.deepEqual(s.post_photos.map((p) => [p.id, p.moment_id]), [['wallpic-02', '']]);
  assert.equal(s.posts[0].moment_id, null);
  await m.del(`${b}/moments/moment-01`); await a.del(`${b}/posts/post-0002`);
  assert.equal(files(), 0);
});

test('question of the day: one answer per person per day, and it notifies nobody', async () => {
  const { a, m, b } = await family3();
  const day = new Date().toISOString().slice(0, 10);
  assert.equal((await a.put(`${b}/posts/answer-01`, { kind: 'answer', body: 'Tacos', day, q: 'g8' })).status, 200);
  assert.equal((await a.put(`${b}/posts/answer-02`, { kind: 'answer', body: 'Soup', day, q: 'g8' })).status, 400);
  assert.equal((await m.put(`${b}/posts/answer-03`, { kind: 'answer', body: 'Soup', day: '2020-01-01', q: 'g8' })).status, 400);
  assert.equal((await m.put(`${b}/posts/answer-03`, { kind: 'answer', body: 'Soup', day, q: 'g8' })).status, 200);
  assert.deepEqual([await titles(a), await titles(m)], [[], []]);
  assert.ok((await m.get('/api/me')).body.spaces[0].news_at > 0);
});

test('replies: they keep what they answer, whoever wrote it hears, and a deleted comment holds its replies up', async () => {
  const { env, a, m, d, b } = await family3();
  await a.put(`${b}/posts/post-0001`, { body: 'Snow day!' });
  await a.put(`${b}/posts/post-0002`, { body: 'Thaw' });
  await m.put(`${b}/comments/wcomment-1`, { post_id: 'post-0001', body: 'So pretty' });
  assert.equal((await d.put(`${b}/comments/wcomment-2`, { post_id: 'post-0001', parent_id: 'wcomment-1', body: 'So cold' })).status, 200);
  assert.ok((await titles(m)).includes('Dan replied to your comment'), JSON.stringify(await titles(m)));
  assert.ok((await titles(a)).includes('Dan commented on your post'));
  await a.put(`${b}/comments/wcomment-3`, { post_id: 'post-0001', parent_id: 'wcomment-2', body: 'Bring a hat' });
  await a.put(`${b}/comments/wcomment-4`, { post_id: 'post-0002', parent_id: 'wcomment-1', body: 'Another post' });
  assert.equal((await a.put(`${b}/comments/wcomment-5`, { post_id: 'post-0001', parent_id: 'no!', body: 'x' })).status, 400);
  // An app that doesn't know replies edits one: it stays where it was.
  await d.put(`${b}/comments/wcomment-2`, { post_id: 'post-0001', body: 'Very cold' });
  const up = async (c) => Object.fromEntries((await c.get(`${b}/sync?since=0`)).body.post_comments.map((x) => [x.id, x.parent_id]));
  assert.deepEqual(await up(m), { 'wcomment-1': null, 'wcomment-2': 'wcomment-1', 'wcomment-3': 'wcomment-2', 'wcomment-4': null }, 'only a comment on the same post can be answered');
  const said = (await a.get(`${b}/export`)).body.wall[0].comments;
  assert.equal(said[1].reply_to.by, 'Mum');
  await m.del(`${b}/comments/wcomment-1`);
  const gone = (await d.get(`${b}/sync?since=0`)).body.post_comments.find((x) => x.id === 'wcomment-1');
  assert.deepEqual([gone.deleted, gone.body], [true, ''], 'it still comes along, without its words');
  assert.equal(env.DB.raw.prepare("SELECT body FROM comments WHERE id = 'wcomment-1'").get().body, '');
  await a.del(`${b}/comments/wcomment-4`);
  assert.ok(!('wcomment-4' in await up(d)), 'one nobody answered just goes');
  await a.del(`${b}/posts/post-0001`);
  assert.deepEqual(await up(d), {}, 'and with the post, all of it');
});

test('reactions on a comment: its writer hears, only who can see it reacts, and they go with it', async () => {
  const { a, m, d, b, yael, mum } = await family3();
  const mo = { kind: 'date', title: 'Surprise', starts_at: '2026-02-02', with: [yael, mum] };
  await a.put(`${b}/moments/moment-01`, { ...mo, private: true });
  await m.put(`${b}/comments/mcomment-1`, { moment_id: 'moment-01', body: 'I knew it' });
  await a.put(`${b}/comments/mcomment-2`, { moment_id: 'moment-01', parent_id: 'mcomment-1', body: 'You did not' });
  assert.ok((await titles(m)).includes('Yael replied to your comment on Surprise'));
  assert.equal((await d.put(`${b}/reactions/comment/mcomment-1`, { emoji: '👏' })).status, 404);
  assert.equal((await a.put(`${b}/reactions/comment/mcomment-1`, { emoji: '😂' })).status, 200);
  assert.ok((await titles(m)).includes('Yael reacted 😂'));
  const seen = async (c) => (await c.get(`${b}/sync?since=0`)).body.reactions.map((r) => [r.kind, r.target, r.emoji]);
  assert.deepEqual([await seen(m), await seen(d)], [[['comment', 'mcomment-1', '😂']], []]);
  const { rev } = (await d.get(`${b}/sync?since=0`)).body;
  await a.put(`${b}/moments/moment-01`, { ...mo, private: false });
  assert.equal((await d.get(`${b}/sync?since=${rev}`)).body.reactions.length, 1, 'opening the moment up brings them along');
  await a.put(`${b}/posts/post-0001`, { body: 'Snow day!' });
  await m.put(`${b}/comments/wcomment-1`, { post_id: 'post-0001', body: 'So pretty' });
  assert.equal((await d.put(`${b}/reactions/comment/wcomment-1`, { emoji: '❤️' })).status, 200);
  assert.equal((await seen(a)).length, 2);
  await m.del(`${b}/comments/mcomment-1`);
  await a.del(`${b}/posts/post-0001`);
  assert.deepEqual(await seen(d), []);
  assert.equal((await a.put(`${b}/reactions/comment/mcomment-1`, { emoji: '❤️' })).status, 404);
});

test('reactions on a moment: only who can see it, and hidden again when it turns private', async () => {
  const { a, m, d, b, yael, mum } = await family3();
  const mo = { kind: 'date', title: 'Surprise', starts_at: '2026-02-02', with: [yael, mum] };
  await a.put(`${b}/moments/moment-01`, { ...mo, private: true });
  assert.equal((await d.put(`${b}/reactions/moment/moment-01`, { emoji: '👏' })).status, 404);
  assert.equal((await m.put(`${b}/reactions/moment/moment-01`, { emoji: '👏' })).status, 200);
  assert.equal((await d.get(`${b}/sync?since=0`)).body.reactions.length, 0);
  await a.put(`${b}/moments/moment-01`, { ...mo, private: false });
  assert.equal((await d.get(`${b}/sync?since=0`)).body.reactions.length, 1);
});

test('wall: reporting hides it for you and asks whoever runs the space, without saying who; hiding someone and muting stop notifications', async () => {
  const { a, m, d, b, mum, dan } = await family3();
  await m.put(`${b}/posts/post-0001`, { body: 'Rude' });
  await titles(a); await titles(d);
  assert.equal((await d.post(`${b}/reports/post/post-0001`)).body.to, 1);
  assert.deepEqual((await d.get(`${b}/sync?since=0`)).body.hides, [{ kind: 'post', target: 'post-0001' }]);
  assert.deepEqual(await titles(a), ['A post on the wall was reported']);
  assert.deepEqual((await a.get(`${b}/sync?since=0`)).body.reports, [{ kind: 'post', target: 'post-0001', n: 1 }]);
  assert.deepEqual((await m.get(`${b}/sync?since=0`)).body.reports, []);
  assert.equal((await d.req('DELETE', `${b}/reports/post/post-0001`)).status, 403);
  assert.equal((await a.del(`${b}/posts/post-0001`)).status, 200, 'whoever runs the space can remove it');
  assert.deepEqual((await a.get(`${b}/sync?since=0`)).body.reports, []);
  // A report about the only one who runs it goes to nobody here.
  await a.put(`${b}/posts/post-0002`, { body: 'Hmm' });
  assert.equal((await d.post(`${b}/reports/post/post-0002`)).body.to, 0);
  assert.deepEqual((await a.get(`${b}/sync?since=0`)).body.reports, []);
  // Hiding a person.
  await titles(d);
  assert.equal((await d.put(`${b}/hides/${mum}`, { on: true })).status, 200);
  await m.put(`${b}/posts/post-0003`, { body: 'Again' });
  await m.post(`${b}/tap`, { to: dan });
  assert.deepEqual(await titles(d), []);
  await d.put(`${b}/hides/${mum}`, { on: false });
  // Muting: no push, but a heart still waits in the app.
  await d.post(`${b}/quiet`, { on: true });
  await m.post(`${b}/tap`, { to: dan });
  assert.deepEqual(await titles(d), []);
  assert.equal((await d.get(`${b}/taps?since=1`)).body.taps.length, 1);
  assert.equal((await d.get(`${b}/sync?since=0`)).body.quiet, true);
});

test('wall: deleting your data takes your posts and reactions from a shared space; leaving keeps them', async () => {
  const { env, a, m, d, b } = await family3();
  await m.put(`${b}/posts/post-0001`, { body: 'Mine' });
  await d.put(`${b}/posts/post-0002`, { body: 'Stays' });
  await m.put(`${b}/reactions/post/post-0002`, { emoji: '😂' });
  await m.del('/api/me');
  await d.post(`${b}/leave`);
  const s = (await a.get(`${b}/sync?since=0`)).body;
  assert.deepEqual([s.posts.map((p) => p.body), s.reactions], [['Stays'], []]);
  await a.post(`${b}/leave`);
  for (const t of ['posts', 'reactions', 'hides', 'reports']) assert.equal(env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
});

// ---------- kids and their parents ----------

const as = (cl, id) => ({
  get: (p) => cl.req('GET', p, undefined, { 'x-heartmap-as': id }), post: (p, d = {}) => cl.req('POST', p, d, { 'x-heartmap-as': id }),
  put: (p, d) => cl.req('PUT', p, d, { 'x-heartmap-as': id }), del: (p) => cl.req('DELETE', p, undefined, { 'x-heartmap-as': id }),
});
const born = (years) => `${new Date().getUTCFullYear() - years}-01-01`;
/** Yael and Dan are Theo's parents; Mum is Theo's grandmother. */
async function withKid() {
  const f = await family3();
  const theo = (await f.a.post(`${f.b}/people`, { name: 'Theo', kid: true, relation: 'Kid', birthday: born(8), parents: [f.yael, f.dan] })).body.id;
  return { ...f, theo, t: as(f.a, theo) };
}
const seen = async (cl, b) => (await cl.get(`${b}/sync?since=0`)).body;
const mom = (o = {}) => ({ kind: 'date', title: 'Dinner', starts_at: '2026-02-02', with: [], ...o });

test('sign-up needs to hear that someone is 13 or older', async () => {
  const c = client(fresh());
  const r = await c.post('/api/account', { label: 'An older app' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /13 and up/);
  assert.equal((await c.post('/api/account', { of_age: 'no' })).status, 400);
  assert.equal((await c.post('/api/account', { of_age: true })).status, 201);
});

test('kids: nothing is answered as a kid, so a phone still handed over on 1.23 gets no further', async () => {
  const { a, d, m, b, theo, t, yael, dan } = await withKid();
  await a.put(`${b}/moments/moment-01`, mom({ parents: true, with: [yael, dan, theo] }));
  for (const [method, path] of [['GET', '/sync?since=0'], ['GET', '/export'], ['PUT', '/moments/moment-02'], ['PUT', '/comments/comment-1'], ['PUT', '/posts/post-0001'],
    ['PUT', '/reactions/moment/moment-01'], ['PUT', '/notes/note-00001'], ['POST', '/tap'], ['GET', '/taps'], ['POST', '/asks'], ['DELETE', '/moments/moment-01'], ['POST', '/leave']]) {
    const r = await a.req(method, b + path, method === 'GET' ? undefined : mom({ body: 'x', emoji: '❤️' }), { 'x-heartmap-as': theo });
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.match(r.body.error, /13 and up/);
  }
  assert.equal((await as(d, theo).get(`${b}/sync?since=0`)).status, 403);
  assert.equal((await as(m, theo).get(`${b}/sync?since=0`)).status, 403);
  // What a parent's 1.23 still offers: the switches and the questions. Taking the phone back works.
  assert.equal((await a.post(`${b}/people/${theo}/can`, { can: { delete: true } })).status, 410);
  assert.equal((await a.post(`${b}/asks/x`, { yes: true })).status, 410);
  assert.equal((await a.post('/api/handed', { on: false })).status, 200);
  const s = await seen(a, b);
  assert.deepEqual([s.moments.length, s.asks, s.people.find((p) => p.id === theo).can], [1, undefined, undefined]);
});

test('kids: "Parents only" is seen by the two parents, and by nobody else, also when edited by an older app', async () => {
  const { a, m, d, b, yael, mum } = await withKid();
  await titles(m); await titles(d);
  assert.equal((await m.put(`${b}/moments/moment-09`, mom({ parents: true }))).status, 403, 'only a parent can mark one');
  await a.put(`${b}/moments/moment-01`, mom({ parents: true, private: true, with: [yael, mum] }));
  assert.equal((await d.put(`${b}/comments/comment-1`, { moment_id: 'moment-01', body: 'Us two' })).status, 200);
  assert.equal((await m.put(`${b}/comments/comment-2`, { moment_id: 'moment-01', body: 'Hm' })).status, 404);
  assert.deepEqual([await titles(m), await titles(d)], [[], []]);
  assert.equal((await seen(d, b)).moments[0].parents, true);
  assert.deepEqual([(await seen(m, b)).moments, (await seen(m, b)).comments], [[], []], 'being there does not show it');
  // An app that doesn't know "Parents only" leaves it out: it stays.
  await d.put(`${b}/moments/moment-01`, mom({ title: 'Dinner at Sora' }));
  assert.deepEqual((await seen(m, b)).moments, []);
  const file = (await a.get(`${b}/export`)).body;
  assert.equal(file.moments[0].parents_only, true);
  assert.deepEqual((await m.get(`${b}/export`)).body.moments, []);
  // Made for everyone, then for parents again: other phones get it, then drop it.
  const rev = (await seen(m, b)).rev;
  await d.put(`${b}/moments/moment-01`, mom({ parents: false }));
  assert.equal((await seen(m, b)).moments.length, 1);
  await d.put(`${b}/moments/moment-01`, mom({ parents: true }));
  const x = (await m.get(`${b}/sync?since=${rev}`)).body.moments[0];
  assert.deepEqual([x.deleted, x.title], [true, undefined]);
  // Someone else's moment can't be marked: whoever marked it would lose it.
  await m.put(`${b}/moments/moment-02`, mom());
  assert.equal((await a.put(`${b}/moments/moment-02`, mom({ parents: true }))).status, 403);
  await a.del(`${b}/moments/moment-01`); await a.del(`${b}/moments/moment-02`);
  await a.post(`${b}/import`, file);
  assert.deepEqual([(await seen(m, b)).moments.length, (await seen(d, b)).moments.length], [0, 1], 'an import keeps it');
});

test('kids: a page is kept by the parents, who still decide about what was written as the kid', async () => {
  const { env, a, m, b, theo, yael, mum } = await withKid();
  assert.equal((await m.put(`${b}/people/${theo}`, { name: 'T' })).status, 403);
  assert.equal((await a.put(`${b}/people/${theo}`, { name: 'Theo B' })).status, 200);
  // From 1.23, when a kid could write.
  await a.put(`${b}/moments/moment-01`, mom({ title: 'I lost a tooth' }));
  await a.put(`${b}/posts/post-0001`, { body: 'Hi' });
  env.DB.raw.prepare('UPDATE moments SET written_by = ?').run(theo);
  env.DB.raw.prepare('UPDATE posts SET person_id = ?').run(theo);
  const s = await seen(m, b);
  assert.deepEqual([s.moments[0].written_by, s.posts[0].person_id], [theo, theo], 'it stays, for everyone');
  assert.equal((await a.put(`${b}/moments/moment-01`, mom({ title: 'Lost a tooth' }))).status, 200);
  assert.equal((await m.del(`${b}/posts/post-0001`)).status, 403);
  assert.equal((await a.del(`${b}/posts/post-0001`)).status, 200);
  // Under 13 the page can't turn into someone who writes here.
  assert.match((await a.post(`${b}/people/${theo}/kid`, { kid: false })).body.error, /13 and up/);
  await a.put(`${b}/people/${theo}`, { birthday: born(15) });
  assert.equal((await a.post(`${b}/people/${theo}/kid`, { kid: false })).status, 200);
  assert.equal((await as(a, theo).put(`${b}/moments/moment-02`, mom())).status, 200, 'a profile on this phone now');
  assert.equal((await m.post(`${b}/people/${theo}/kid`, { kid: true, parents: [mum] })).status, 403, 'nobody joins the parents that way');
  assert.equal((await a.post(`${b}/people/${theo}/kid`, { kid: true, parents: [yael] })).status, 200);
  assert.equal((await a.post(`${b}/people/${mum}/kid`, { kid: true })).status, 400, 'she has joined');
});

test('kids: a grown son or daughter added as a kid becomes someone to invite', async () => {
  const { a, m, b, theo } = await withKid();
  await a.put(`${b}/people/${theo}`, { birthday: born(12) });
  assert.match((await a.post(`${b}/people/${theo}/kid`, { kid: false, phone: true })).body.error, /13 and up/);
  await a.put(`${b}/people/${theo}`, { birthday: null });
  assert.equal((await a.post(`${b}/invite`, { person: theo })).status, 400, 'a kid without a birthday has no invite');
  assert.equal((await m.post(`${b}/people/${theo}/kid`, { kid: false, phone: true })).status, 403, 'only a parent says so');
  assert.equal((await a.post(`${b}/people/${theo}/kid`, { kid: false, phone: true })).status, 200);
  const p = (await a.get(`${b}/sync?since=0`)).body.people.find((x) => x.id === theo);
  assert.deepEqual([!!p.kid, p.local], [false, false]);
  assert.ok((await a.post(`${b}/invite`, { person: theo })).body.code);
});

test('kids: parents share gift ideas for their kid', async () => {
  const { a, m, d, b, theo, dan } = await withKid();
  await a.put(`${b}/notes/giftnote-1`, { kind: 'gift', about: theo, body: 'Telescope' });
  await m.put(`${b}/notes/giftnote-2`, { kind: 'gift', about: theo, body: 'Scarf' });
  const gifts = async (cl) => (await seen(cl, b)).notes.map((n) => n.body);
  assert.deepEqual([await gifts(a), await gifts(d), await gifts(m)], [['Telescope'], ['Telescope'], ['Scarf']]);
  assert.equal((await d.put(`${b}/notes/giftnote-1`, { kind: 'gift', about: theo, body: 'Telescope', done: true })).status, 200);
  assert.equal((await m.del(`${b}/notes/giftnote-1`)).body.rev, null);
  // Someone who steps down loses the list; the last parent can't.
  assert.equal((await a.post(`${b}/people/${theo}/parents`, { person: dan, on: false })).status, 403);
  await d.post(`${b}/people/${theo}/parents`, { person: dan, on: false });
  assert.deepEqual(await gifts(d), []);
  assert.equal((await a.post(`${b}/people/${theo}/parents`, { person: (await seen(a, b)).people.find((p) => p.display_name === 'Yael').id, on: false })).status, 400);
});

test('kids: from 13, with a birthday, they join as a member like anyone else', async () => {
  const { env, a, m, d, b, theo, dan, yael } = await withKid();
  assert.match((await a.post(`${b}/invite`, { person: theo })).body.error, /13 and up/);
  await a.put(`${b}/people/${theo}`, { birthday: '01-01' });
  assert.match((await a.post(`${b}/invite`, { person: theo })).body.error, /with the year/);
  await a.put(`${b}/people/${theo}`, { birthday: born(14) });
  assert.equal((await m.post(`${b}/invite`, { person: theo })).status, 403);
  await a.put(`${b}/moments/moment-01`, mom({ title: 'Parents', parents: true, with: [theo] }));
  await a.put(`${b}/moments/moment-02`, mom({ title: 'Zoo' }));
  await a.put(`${b}/notes/giftnote-1`, { kind: 'gift', about: theo, body: 'Telescope' });
  const { code } = (await a.post(`${b}/invite`, { person: theo })).body;
  const k = client(env); await k.signUp();
  const ask = (await k.post(`/api/invites/${code}/accept`)).body;
  assert.equal((await m.post(`${b}/requests/${ask.request}`, { approve: true })).status, 403);
  assert.deepEqual((await seen(m, b)).requests, []);
  // A birthday put right in the meantime counts.
  await a.put(`${b}/people/${theo}`, { birthday: born(12) });
  assert.equal((await d.post(`${b}/requests/${ask.request}`, { approve: true })).status, 400);
  await a.put(`${b}/people/${theo}`, { birthday: born(14) });
  assert.equal((await d.post(`${b}/requests/${ask.request}`, { approve: true })).status, 200);
  const s = await seen(k, b);
  assert.deepEqual([s.moments.map((x) => x.title), s.notes, s.view, s.people.find((p) => p.id === theo).kid], [['Zoo'], [], '', undefined]);
  assert.equal((await k.get(`${b}/export`)).status, 200);
  assert.equal((await k.put(`${b}/moments/moment-02`, mom({ title: 'Zoo!' }))).status, 200);
  // Their parents still share what they shared, still can't remove each other, and nobody else gets in on it.
  assert.deepEqual((await seen(d, b)).moments.map((x) => x.title).sort(), ['Parents', 'Zoo!']);
  assert.deepEqual((await seen(d, b)).notes.map((n) => n.body), ['Telescope']);
  assert.deepEqual((await seen(m, b)).moments.map((x) => x.title), ['Zoo!']);
  assert.deepEqual((await seen(m, b)).people.find((p) => p.id === theo).parents, [yael, dan]);
  assert.equal((await a.post(`${b}/people/${dan}/remove`)).status, 403);
  assert.equal((await a.post(`${b}/people/${theo}/kid`, { kid: true })).status, 400);
  assert.equal((await d.post(`${b}/people/${theo}/parents`, { person: (await seen(m, b)).people.find((p) => p.display_name === 'Mum').id, on: true })).status, 400, 'no new parents for a member');
  // Making it Private needs everyone who joined.
  for (const c of [a, m, d]) await c.post(`${b}/privacy`, { want: 'on' });
  assert.notEqual((await seen(a, b)).space.e2e_ready, 'on');
  await k.post(`${b}/privacy`, { want: 'on' });
  assert.equal((await seen(a, b)).space.e2e_ready, 'on');
  // Stepping down still works.
  assert.equal((await d.post(`${b}/people/${theo}/parents`, { person: dan, on: false })).status, 200);
  assert.deepEqual((await seen(d, b)).moments.map((x) => x.title), ['Zoo!']);
});

test('nobody known to be under 13 is invited or let in', async () => {
  const { env, a, b } = await withKid();
  const zed = (await a.post(`${b}/people`, { name: 'Zed' })).body.id;
  const { code } = (await a.post(`${b}/invite`, { person: zed })).body;
  await a.put(`${b}/people/${zed}`, { birthday: born(9) });
  assert.match((await a.post(`${b}/invite`, { person: zed })).body.error, /13 and up/);
  const k = client(env); await k.signUp();
  const ask = (await k.post(`/api/invites/${code}/accept`)).body;
  if (ask.request) assert.equal((await a.post(`${b}/requests/${ask.request}`, { approve: true })).status, 400);
});

test('kids: a database from 1.23 comes over with everything in it', async () => {
  const { env, a, m, d, b, theo, dan } = await withKid();
  await a.put(`${b}/moments/moment-01`, mom({ parents: true }));
  await a.put(`${b}/moments/moment-02`, mom({ title: 'Zoo' }));
  const raw = env.DB.raw;
  const zoe = (await a.post(`${b}/people`, { name: 'Zoe', kid: true, birthday: born(15) })).body.id;
  const { code } = (await a.post(`${b}/invite`, { person: zoe })).body;
  const k = client(env); await k.signUp();
  await join(k, code, a, b.split('/').pop());
  raw.exec("CREATE TABLE kid_asks (id TEXT NOT NULL UNIQUE, space_id TEXT NOT NULL, kid_id TEXT NOT NULL, what TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kid_id, what, target))");
  raw.exec("UPDATE people SET kid = 1, can = 'log' WHERE display_name IN ('Zoe', 'Theo'); UPDATE devices SET handed = 1; UPDATE config SET v = '20' WHERE k = 'schema_version'");
  raw.prepare("UPDATE moments SET written_by = ? WHERE id = 'moment-02'").run(theo);
  resetSchemaCache();
  const s = await seen(a, b);
  assert.deepEqual([s.moments.length, s.people.find((p) => p.id === zoe).kid, s.people.find((p) => p.id === theo).kid, s.kids], [2, undefined, true, [theo]]);
  assert.deepEqual((await seen(k, b)).moments.map((x) => x.title), ['Zoo']);
  assert.deepEqual([(await seen(m, b)).moments.length, (await seen(d, b)).moments.length], [1, 2]);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM devices WHERE handed = 1').get().n, 0);
  assert.ok(dan);
});

test('kids: removing one with everything they wrote, and a parent deleting their own data', async () => {
  const { env, a, m, d, b, theo } = await withKid();
  await a.put(`${b}/moments/moment-01`, mom());
  await a.put(`${b}/posts/post-0001`, { body: 'Hi' });
  env.DB.raw.prepare('UPDATE moments SET written_by = ?').run(theo);
  env.DB.raw.prepare('UPDATE posts SET person_id = ?').run(theo);
  await a.del('/api/me');
  let s = await seen(d, b);
  assert.deepEqual([s.people.some((p) => p.id === theo), s.posts.length], [true, 1], 'Theo has another parent here');
  assert.equal((await m.del(`${b}/people/${theo}?all=1`)).status, 403);
  assert.equal((await d.del(`${b}/people/${theo}?all=1`)).status, 200);
  s = await seen(d, b);
  assert.deepEqual([s.people.some((p) => p.id === theo), s.posts, s.moments], [false, [], []]);
});

test('kids: a phone left handed over on 1.23 gets its notifications', async () => {
  const { a, env, b } = await withKid();
  const sent = [];
  await a.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  await a.post('/api/handed', { on: true });
  await notify(env, [(await a.get('/api/me')).body.account], { id: 'n1', space_id: b.split('/').pop(), kind: 'tap', title: 'x' }, async (u) => { sent.push(u); return new Response('', { status: 201 }); });
  assert.equal(sent.length, 1);
});

// ---------- one moment in several spaces ----------

const trip = (over = {}) => ({ kind: 'trip', title: 'Lisbon', starts_at: '2026-05-01', ends_at: '2026-05-04', ...over });
/** Yael's couple trip, shared into the family as 'linkcopy-01'. */
async function sharedTrip(over = {}) {
  const c = await twoSpaces();
  const home = `/api/spaces/${c.space}`, fam = `/api/spaces/${c.fam}`;
  await c.a.put(`${home}/moments/linktrip-01`, trip({ with: [c.yael, c.riley].filter(Boolean), note: 'Just for us', ...over }));
  const r = await c.a.put(`${fam}/moments/linkcopy-01`, trip({ from: { space: c.space, moment: 'linktrip-01' } }));
  return { ...c, home, famId: c.fam, fam, r };
}

test('sharing: a post goes on another wall as its own copy; only its writer can do it and is told where', async () => {
  const c = await twoSpaces(), { a, b, mum, space, fam } = c;
  const home = `/api/spaces/${space}`, there = `/api/spaces/${fam}`, from = { space, post: 'lpost-0001' };
  assert.equal((await a.put(`${home}/posts/lpost-0001`, { body: 'Puppy!' })).status, 200);
  assert.equal((await b.put(`${home}/posts/lpost-0002`, { body: 'x', from })).status, 400, 'not onto the same wall');
  assert.equal((await mum.put(`${there}/posts/lcopy-0009`, { body: 'x', from })).status, 403, 'not from a space you aren’t in');
  assert.equal((await a.put(`${there}/posts/lcopy-0001`, { body: 'Puppy!', from })).status, 200);
  assert.equal((await a.put(`${there}/posts/lcopy-0001`, { body: 'Puppy!', from })).status, 200, 'sent again after a lost answer');
  assert.equal((await a.put(`${there}/posts/lcopy-0002`, { body: 'Puppy!', from })).status, 409, 'once per wall');
  assert.deepEqual((await seen(a, home)).post_links, [{ id: 'lpost-0001', space: fam, post: 'lcopy-0001' }]);
  assert.deepEqual((await seen(a, there)).post_links, [{ id: 'lcopy-0001', space, post: 'lpost-0001' }]);
  assert.deepEqual([(await seen(b, home)).post_links, (await seen(mum, there)).post_links], [[], []]);
  assert.ok(!JSON.stringify(await seen(mum, there)).includes('lpost-0001'));
  // Mum hears that the copy came from another space (not which); on the first wall nothing is marked.
  assert.deepEqual([(await seen(mum, there)).posts[0].crossed, (await seen(b, home)).posts[0].crossed], [true, undefined]);
  // Riley's own post can't be moved on by Yael.
  await b.put(`${home}/posts/lpost-0003`, { body: 'Riley says' });
  assert.equal((await a.put(`${there}/posts/lcopy-0003`, { body: 'Riley says', from: { space, post: 'lpost-0003' } })).status, 403);
  // Each goes on its own.
  assert.equal((await a.del(`${home}/posts/lpost-0001`)).status, 200);
  const s = await seen(mum, there);
  assert.deepEqual([s.posts.map((p) => p.id), (await seen(a, there)).post_links], [['lcopy-0001'], []]);
});

test('sharing: someone on both walls hears of a post once, unless they muted the first', async () => {
  const { a, m, b: one, space } = await family3();
  const two = (await a.post('/api/spaces', { me: { name: 'Yael' }, others: [{ name: 'Mum' }] })).body;
  await join(m, two.invite, a, two.space);
  const other = `/api/spaces/${two.space}`, count = async () => (await titles(m)).filter((t) => t === 'Yael posted on the wall').length;
  await a.put(`${one}/posts/lpost-0001`, { body: 'Hi' });
  await a.put(`${other}/posts/lcopy-0001`, { body: 'Hi', from: { space, post: 'lpost-0001' } });
  assert.equal(await count(), 1);
  assert.equal((await seen(m, other)).posts[0].crossed, undefined, 'she is in both, so to her it is no crosspost');
  await m.post(`${one}/quiet`, { on: true });
  await a.put(`${one}/posts/lpost-0002`, { body: 'Hello' });
  const before = await count();
  await a.put(`${other}/posts/lcopy-0002`, { body: 'Hello', from: { space, post: 'lpost-0002' } });
  assert.equal(await count(), before + 1);
});

test('sharing: a moment goes into another space as its own copy; only someone in both is told where else it is', async () => {
  const { a, b, mum, home, fam, space, famId, r } = await sharedTrip();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual((await seen(a, home)).links, [{ id: 'linktrip-01', space: famId, moment: 'linkcopy-01' }]);
  assert.deepEqual((await seen(a, fam)).links, [{ id: 'linkcopy-01', space, moment: 'linktrip-01' }]);
  const riley = await seen(b, home), m = await seen(mum, fam);
  assert.deepEqual([riley.links, m.links], [[], []]);
  assert.equal(riley.edits.at(-1).action, 'shared', 'the couple sees that it was shared');
  assert.ok(!JSON.stringify(riley).includes(famId) && !JSON.stringify(riley).includes('Family'), 'but not where to');
  assert.ok(!JSON.stringify(m).includes(space) && !JSON.stringify(m).includes('Just for us') && !JSON.stringify(m).includes('linktrip-01'));
  assert.deepEqual(m.edits.map((e) => e.action), ['created']);
  // Sent again after a lost answer: nothing new. A second copy is refused.
  assert.equal((await a.put(`${fam}/moments/linkcopy-01`, trip({ from: { space, moment: 'linktrip-01' } }))).status, 200);
  assert.equal((await a.put(`${fam}/moments/linkcopy-02`, trip({ from: { space, moment: 'linktrip-01' } }))).status, 409);
  assert.equal((await seen(b, home)).edits.filter((e) => e.action === 'shared').length, 1);
});

test('sharing: who is in both spaces, and which photos are there already', async () => {
  const { a, b, mum, home, fam, famId, env } = await sharedTrip();
  const photo = async (base, id, moment, link) => {
    const f = new FormData();
    f.set('id', id); f.set('moment_id', moment); if (link) f.set('link', link);
    f.set('full', new Blob([jpg(50)], { type: 'image/jpeg' }), 'p.jpg'); f.set('thumb', new Blob([jpg(20)], { type: 'image/jpeg' }), 't.jpg');
    assert.equal((await a.req('POST', `${base}/photos`, f)).status, 200);
  };
  await photo(home, 'photo-home1', 'linktrip-01');
  await photo(home, 'photo-home2', 'linktrip-01');
  await photo(fam, 'photo-copy1', 'linkcopy-01', 'photo-home1');
  await a.put(`${home}/moments/linktrip-01`, trip({ with: (await seen(a, home)).people.map((p) => p.id) }));
  const { spaces } = (await a.get(`${home}/moments/linktrip-01/share`)).body;
  assert.equal(spaces.length, 1);
  const people = env.DB.raw.prepare('SELECT id, space_id FROM people WHERE account_id = (SELECT account_id FROM people WHERE id = ?)').all(spaces[0].with[0].there);
  assert.equal(people.length, 2, 'the same person on both sides');
  assert.deepEqual([spaces[0].space, spaces[0].moment, spaces[0].photos, spaces[0].with.length], [famId, 'linkcopy-01', ['photo-home1'], 1]);
  assert.deepEqual((await b.get(`${home}/moments/linktrip-01/share`)).body.spaces, []);
  assert.equal((await mum.get(`${home}/moments/linktrip-01/share`)).status, 403);
  // Deleting the photo in one space leaves the other's.
  await a.del(`${home}/photos/photo-home1`);
  assert.equal((await mum.get(`${fam}/photos/photo-copy1`)).status, 200);
});

test('sharing: not from a space you are not in, nor what only some people can see', async () => {
  const { a, b, mum, home, fam, space, famId, r } = await sharedTrip();
  assert.equal(r.status, 200);
  assert.equal((await mum.put(`${fam}/moments/linkcopy-03`, trip({ from: { space, moment: 'linktrip-01' } }))).status, 403);
  assert.equal((await b.put(`${fam}/moments/linkcopy-03`, trip({ from: { space, moment: 'linktrip-01' } }))).status, 403);
  assert.equal((await a.put(`${home}/moments/linkcopy-03`, trip({ from: { space, moment: 'linktrip-01' } }))).status, 400);
  await a.put(`${home}/moments/linktrip-02`, trip({ private: true }));
  assert.equal((await a.put(`${fam}/moments/linkcopy-03`, trip({ from: { space, moment: 'linktrip-02' } }))).status, 403);
  assert.deepEqual((await seen(mum, fam)).moments.map((m) => m.id), ['linkcopy-01']);
  // A copy someone made private in the family isn't given away to a person who can't see it there.
  await mum.put(`${fam}/moments/linkcopy-01`, trip({ private: true }));
  assert.equal((await seen(a, home)).links.length, 1, 'Yael wrote it, so she still sees it');
  const mine = (await seen(mum, fam)).people.map((p) => p.id);
  await mum.put(`${fam}/moments/mumstrip-01`, trip({ title: 'Mum only' }));
  await a.put(`${home}/moments/linkcopy-09`, trip({ title: 'Mum only', from: { space: famId, moment: 'mumstrip-01' } }));
  await mum.put(`${fam}/moments/mumstrip-01`, trip({ title: 'Mum only', private: true }));
  assert.ok(mine.length && !(await seen(a, home)).links.some((l) => l.moment === 'mumstrip-01'));
});

test('sharing: each side is edited and deleted on its own', async () => {
  const { a, mum, home, fam } = await sharedTrip();
  await mum.put(`${fam}/moments/linkcopy-01`, trip({ title: 'Lisbon with the kids' }));
  assert.equal((await a.get(`${home}/moments/linktrip-01`)).body.title, 'Lisbon');
  assert.equal((await a.get(`${fam}/moments/linkcopy-01`)).body.title, 'Lisbon with the kids');
  await mum.del(`${fam}/moments/linkcopy-01`);
  const s = await seen(a, home);
  assert.deepEqual([s.moments.map((m) => m.id), s.links], [['linktrip-01'], []]);
  // Taken out, it can go in again.
  assert.equal((await a.put(`${fam}/moments/linkcopy-04`, trip({ from: { space: home.split('/').pop(), moment: 'linktrip-01' } }))).status, 200);
});

test('sharing: a device let into one space never hears about the other', async () => {
  const { env, a, b, home, space } = await sharedTrip();
  const me = (await a.get('/api/me')).body.spaces.find((s) => s.id === space).me;
  const phone = client(env);
  phone.token = (await signInLink(phone, b, b, space, me)).token;
  assert.deepEqual((await seen(phone, home)).links, []);
  assert.deepEqual((await phone.get(`${home}/moments/linktrip-01/share`)).body.spaces, []);
  assert.equal((await phone.del(`${home}/moments/linktrip-01`)).status, 200);
});

test('sharing: one reminder in the morning for someone in both spaces, also when they muted one', async () => {
  for (const mute of [null, 'home', 'fam']) {
    const c = await sharedTrip({ starts_at: '2026-05-01' });
    if (mute) await c.a.post(`${c[mute]}/quiet`, { on: true });
    c.env.DB.raw.exec("UPDATE people SET timezone = 'UTC'; DELETE FROM notices");
    await sendReminders(c.env, Date.parse('2026-05-01T08:00:00Z'), async () => new Response('', { status: 201 }));
    assert.deepEqual([(await titles(c.a)).length, (await titles(c.mum)).length], [1, 1], `muted: ${mute}`);
  }
});

// ---------- profile pictures ----------

let shotN = 0;
/** Sends a profile picture for `person`; resolves { id, status, body }. */
async function picture(cl, space, person, { fill = 1, headers = {}, ...fields } = {}) {
  const f = new FormData(), id = fields.id || `pic-000${++shotN}-0000`;
  for (const [k, v] of Object.entries({ id, person_id: person, width: 640, height: 640, ...fields })) f.set(k, String(v));
  for (const k of ['full', 'thumb']) f.set(k, new Blob([jpg(40, fill)], { type: 'image/jpeg' }), `${k}.jpg`);
  return { id, ...(await cl.req('POST', `/api/spaces/${space}/photos`, f, headers)) };
}
const who = async (cl, space, id) => (await cl.get(`/api/spaces/${space}/sync?since=0`)).body.people.find((p) => p.id === id);

test('profile pictures: only you set yours; a new one replaces the old, and everyone in the space sees it', async () => {
  const { env, a, b, space, yael: me, riley: partner } = await couple();
  const one = await picture(a, space, me);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal((await who(b, space, me)).picture, one.id);
  assert.equal((await b.get(`/api/spaces/${space}/photos/${one.id}?size=t`)).status, 200);
  assert.equal((await picture(a, space, partner)).status, 403, 'not someone else\'s');
  assert.equal((await b.del(`/api/spaces/${space}/people/${me}/picture`)).status, 403);
  // Nor by sending something else under the picture's id.
  const m = (await a.put(`/api/spaces/${space}/moments/moment-pic-1`, { kind: 'date', title: 'Tea', starts_at: '2026-01-02', with: [] }));
  assert.equal(m.status, 200);
  assert.equal((await picture(b, space, partner, { id: one.id })).status, 403);
  const f = new FormData(); f.set('id', one.id); f.set('moment_id', 'moment-pic-1');
  for (const k of ['full', 'thumb']) f.set(k, new Blob([jpg(40, 9)], { type: 'image/jpeg' }), 'x.jpg');
  assert.equal((await b.req('POST', `/api/spaces/${space}/photos`, f)).status, 403);
  assert.equal((await picture(b, space, me, { id: one.id, reseal: 1 })).status, 200, 'nothing to change over: accepted and ignored');
  assert.deepEqual(new Uint8Array((await a.get(`/api/spaces/${space}/photos/${one.id}`)).body), jpg(40, 1));

  const before = (await b.get(`/api/spaces/${space}/sync?since=0`)).body.rev;
  const two = await picture(a, space, me, { fill: 2 });
  const s = (await b.get(`/api/spaces/${space}/sync?since=${before}`)).body;
  assert.equal(s.people.find((p) => p.id === me).picture, two.id);
  assert.equal(s.person_photos.find((p) => p.id === one.id).deleted, true);
  assert.ok(![...s.photos, ...s.post_photos].length, 'older apps are not told about it');
  assert.equal((await b.get(`/api/spaces/${space}/photos/${one.id}`)).status, 404);
  assert.equal([...env.PHOTOS.m.keys()].length, 2, 'the old one is erased');

  assert.equal((await a.del(`/api/spaces/${space}/people/${me}/picture`)).status, 200);
  assert.equal((await who(b, space, me)).picture, null);
  assert.equal(env.PHOTOS.m.size, 0);
  // Leaving takes it along.
  await picture(b, space, partner);
  assert.equal(env.PHOTOS.m.size, 2);
  await b.post(`/api/spaces/${space}/leave`);
  assert.equal((await who(a, space, partner)).picture, null);
  assert.equal(env.PHOTOS.m.size, 0);
  // Someone not in the space sees none of it.
  const c = client(env); await c.signUp();
  assert.equal((await picture(c, space, me)).status, 403);
});

test('profile pictures: whoever added someone who doesn\'t use Heartmap sets theirs, and a kid\'s parents', async () => {
  const { env, a, b, space, yael, riley } = await couple();
  const ids = { Yael: yael, Riley: riley };
  const kid = (await a.post(`/api/spaces/${space}/people`, { name: 'Bo', kid: true, parents: [ids.Yael, ids.Riley], birthday: '2010-01-02' })).body.id;
  const sets = async (cl) => (await cl.get(`/api/spaces/${space}/sync?since=0`)).body.pictures;
  assert.deepEqual(await sets(a), [ids.Yael, kid]);
  assert.deepEqual(await sets(b), [ids.Riley, kid], 'the other parent too');
  assert.equal((await picture(b, space, kid)).status, 200);
  const moody = (await a.post(`/api/spaces/${space}/people`, { name: 'Moody', local: true })).body.id;
  assert.equal((await picture(b, space, moody)).status, 403, 'a profile on someone\'s phone is theirs');
  assert.equal((await picture(a, space, moody)).status, 200);
  await a.del(`/api/spaces/${space}/people/${moody}`);
  assert.equal((await picture(a, space, kid)).status, 200);
  // Someone invited picks their own once they've joined.
  const anna = (await a.post(`/api/spaces/${space}/people`, { name: 'Anna' })).body.id;
  assert.equal((await picture(a, space, anna)).status, 403);
  // Added before this was recorded: whoever keeps the page, here both parents.
  env.DB.raw.prepare('UPDATE people SET added_by = NULL WHERE id = ?').run(kid);
  assert.deepEqual(await sets(b), [ids.Riley, kid]);
  env.DB.raw.prepare('UPDATE people SET added_by = ? WHERE id = ?').run(ids.Yael, kid);
  // Once they join, it's theirs alone.
  const code = (await a.post(`/api/spaces/${space}/invite`, { person: kid })).body.code;
  const k = client(env); await k.signUp();
  await join(k, code, a, space);
  assert.ok((await who(a, space, kid)).picture, 'it stays until they change it');
  assert.equal((await picture(a, space, kid)).status, 403);
  assert.equal((await picture(k, space, kid)).status, 200);
  // In a backup, by file name.
  const file = (await a.get(`/api/spaces/${space}/export?files=1`)).body;
  assert.match(file.people.find((p) => p.name === 'Bo').picture, /^photos\/pic-.*\.jpg$/);
  assert.equal((await a.get(`/api/spaces/${space}/export`)).body.people.find((p) => p.name === 'Bo').picture, undefined);
  // When whoever added a kid leaves, whoever keeps the page takes over.
  const eve = (await a.post(`/api/spaces/${space}/people`, { name: 'Eve', kid: true, parents: [ids.Yael, ids.Riley] })).body.id;
  await a.post(`/api/spaces/${space}/leave`);
  assert.equal((await picture(b, space, eve)).status, 200);
  await b.del(`/api/spaces/${space}/people/${eve}`);
  assert.equal(env.PHOTOS.m.size, 2, 'removing someone erases theirs');
});

test('profile pictures: yours is the same in all your spaces, except where you said otherwise', async () => {
  const { env, a, b, space, yael, riley } = await couple();
  const other = (await a.post('/api/spaces', { me: { name: 'Yael' }, name: 'Friends' })).body;
  const mine = async (id) => (await a.get('/api/me')).body.spaces.find((s) => s.id === id).picture;
  const one = await picture(a, space, yael), src = await mine(space);
  assert.equal(src.key, one.id); assert.equal(src.own, false);
  assert.deepEqual(await mine(other.space), { own: false }, 'the phone sees it is missing there');
  const copy = (c) => picture(a, other.space, other.me, { link: c.key, taken_at: c.at, copy: 1 });
  assert.equal((await copy(src)).status, 200);
  assert.equal((await mine(other.space)).key, one.id);
  // A late copy of an older one never replaces a newer one.
  await new Promise((r) => setTimeout(r, 5));
  const two = await picture(a, other.space, other.me);
  await copy(src);
  assert.equal((await mine(other.space)).id, two.id);
  // One only for a space is left alone, there and elsewhere.
  const only = await picture(a, other.space, other.me, { only_here: 1 });
  assert.equal((await mine(other.space)).own, true);
  await copy(await mine(space));
  assert.equal((await mine(other.space)).id, only.id);
  // Taking the usual one away everywhere leaves that one; going back to the usual one makes room for it.
  await a.del(`/api/spaces/${space}/people/${yael}/picture?all=1`);
  assert.deepEqual(await mine(space), { own: false });
  assert.equal((await mine(other.space)).id, only.id);
  await picture(a, space, yael);
  await a.del(`/api/spaces/${other.space}/people/${other.me}/picture?back=1`);
  assert.deepEqual(await mine(other.space), { own: false });
  await copy(await mine(space));
  await a.del(`/api/spaces/${space}/people/${yael}/picture?all=1`);
  assert.equal(env.PHOTOS.m.size, 0, 'gone from both');
  // Going without one in a space sticks.
  await a.del(`/api/spaces/${space}/people/${yael}/picture`);
  await picture(a, space, yael, { link: 'some-other-key', taken_at: '2099-01-01', copy: 1 });
  assert.deepEqual(await mine(space), { own: true });
  // A device let into one space can't change the picture in the others.
  await picture(a, other.space, other.me);
  env.DB.raw.prepare('UPDATE devices SET scope = ? WHERE account_id = (SELECT account_id FROM people WHERE id = ?)').run(JSON.stringify([space]), yael);
  await picture(a, space, yael);
  assert.equal((await mine(space)).own, true);
  await a.del(`/api/spaces/${space}/people/${yael}/picture?all=1`);
  assert.equal(env.PHOTOS.m.size, 2, 'the other space keeps its picture');
  void b; void riley;
});

test('profile pictures: an admin hides one from the space, and can\'t choose it', async () => {
  const { a, b, space, yael, riley } = await couple();
  const path = (id) => `/api/spaces/${space}/people/${id}/picture/hidden`;
  await picture(a, space, yael);
  let pic = await picture(b, space, riley);
  assert.equal((await b.post(path(yael), { on: true })).status, 403, 'only an admin');
  const before = (await a.get(`/api/spaces/${space}/sync?since=0`)).body.rev;
  assert.equal((await a.post(path(riley), { on: true })).status, 200);
  const s = (await a.get(`/api/spaces/${space}/sync?since=${before}`)).body;
  assert.equal(s.people.find((p) => p.id === riley).picture, null);
  assert.equal(s.person_photos.find((p) => p.id === pic.id).deleted, true, 'phones drop it');
  assert.deepEqual(s.pictures_hidden, [riley]);
  assert.equal((await a.get(`/api/spaces/${space}/photos/${pic.id}`)).status, 404);
  assert.equal((await b.get(`/api/spaces/${space}/photos/${pic.id}`)).status, 200, 'its owner still sees it');
  pic = await picture(b, space, riley);
  assert.equal((await who(a, space, riley)).picture, null, 'a new one stays hidden');
  assert.deepEqual((await b.get(`/api/spaces/${space}/sync?since=0`)).body.pictures_hidden, [riley], 'and they know');
  assert.equal((await b.post(path(riley), { on: false })).status, 403);
  assert.equal((await a.post(path(riley), { on: false })).status, 200);
  assert.equal((await who(a, space, riley)).picture, pic.id);
  assert.equal((await picture(a, space, riley)).status, 403);
});

test('journal: "Only me" is sent to nobody but whoever wrote it, by any road', async () => {
  const { env, a, b, space, yael, riley } = await couple();
  const u = `/api/spaces/${space}`, id = 'journal--001';
  const entry = { kind: 'journal', title: 'The quiet part', note: 'x'.repeat(15000), starts_at: '2026-12-19', with: [yael, riley], mine: true };
  assert.equal((await a.put(`${u}/moments/${id}`, entry)).status, 200);
  const fd = new FormData();
  fd.set('id', 'jphoto---001'); fd.set('moment_id', id);
  for (const k of ['full', 'thumb']) fd.set(k, new Blob([jpg(4)], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await a.req('POST', `${u}/photos`, fd)).status, 200);
  const mine = (await a.get(`${u}/sync?since=0&journals=1`)).body;
  assert.deepEqual([mine.moments[0].kind, mine.moments[0].mine, mine.moments[0].note.length, mine.photos.length], ['journal', true, 15000, 1]);
  assert.equal((await a.get(`${u}/sync?since=0`)).body.moments[0].kind, 'happening', 'an app from before it can draw it');
  // Riley, though the entry says Riley was there.
  const all = (await b.get(`${u}/sync?since=0&journals=1`)).body;
  assert.deepEqual([all.moments, all.photos, all.edits], [[], [], []]);
  assert.doesNotMatch(JSON.stringify((await b.get(`${u}/sync?since=1&journals=1`)).body), /quiet part|xxx/);
  assert.equal((await b.get(`${u}/moments/${id}`)).status, 404);
  assert.equal((await b.get(`${u}/photos/jphoto---001`)).status, 404);
  assert.equal((await b.put(`${u}/moments/${id}`, { ...entry, mine: false })).status, 404);
  assert.equal((await b.put(`${u}/comments/jcomment-001`, { moment_id: id, body: 'hi' })).status, 404);
  assert.equal((await b.get(`${u}/export`)).body.moments.length, 0);
  assert.equal((await a.get(`${u}/export`)).body.moments[0].only_me, true);
  await b.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  await a.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abd' });
  assert.equal(await sendReminders(env, Date.parse('2026-12-19T15:00:00Z'), async () => new Response(null, { status: 201 })), 0, 'nothing to be reminded of');
  // An older app edits it: still a journal entry, still only Yael's.
  const { mine: _, ...old } = entry;
  await a.put(`${u}/moments/${id}`, { ...old, kind: 'happening', note: 'My secret first draft' });
  const kept = (await a.get(`${u}/sync?since=0&journals=1`)).body;
  assert.deepEqual([kept.moments[0].kind, kept.moments[0].mine, kept.edits.length], ['journal', true, 2], 'and its words are not kept as history');
  // Shared: Riley gets it, and nothing about what it said before.
  await a.put(`${u}/moments/${id}`, { ...entry, note: 'For both of us', mine: false });
  const shared = (await b.get(`${u}/sync?since=0&journals=1`)).body;
  assert.deepEqual([shared.moments[0].note, shared.photos.length, shared.edits.map((e) => e.changes)], ['For both of us', 1, [{ mine: [true, false] }]]);
  assert.doesNotMatch(JSON.stringify(shared), /secret/);
  assert.equal((await b.put(`${u}/moments/${id}`, { ...entry, mine: true })).status, 403, 'only the writer can take it back');
  await a.put(`${u}/moments/${id}`, entry);
  assert.equal((await b.get(`${u}/sync?since=${shared.rev}&journals=1`)).body.moments[0].deleted, true);
});

test('journal: "Only me" entries go, words and photos, when their writer leaves; shared ones stay', async () => {
  const { env, a, b, space } = await couple();
  const u = `/api/spaces/${space}`;
  await b.put(`${u}/moments/journal--011`, { kind: 'journal', title: 'Mine alone', note: 'Secret', starts_at: '2026-12-19', mine: true });
  await b.put(`${u}/moments/journal--012`, { kind: 'journal', title: 'For us', note: 'Open', starts_at: '2026-12-19' });
  await b.post(`${u}/leave`);
  const row = await env.DB.prepare("SELECT title, note, deleted FROM moments WHERE id = 'journal--011'").first();
  assert.deepEqual({ ...row }, { title: '', note: null, deleted: 1 });
  assert.deepEqual((await a.get(`${u}/sync?since=0&journals=1`)).body.moments.map((m) => m.title), ['For us']);
});

test('journal: imported entries are the importer\'s alone unless the file says otherwise, and an export reads back the same', async () => {
  const { a, b, space } = await couple();
  const u = `/api/spaces/${space}`;
  const file = { version: 1, moments: [
    { date: '2026-01-01', kind: 'journal', note: 'First words.\n\nMore.' }, { date: '2026-01-01', kind: 'journal', note: 'Later that day.' },
    { date: '2026-01-02', kind: 'journal', title: 'For us', note: 'Open', only_me: false }, { date: '2026-01-03', kind: 'date', title: 'Dinner' }] };
  const r = (await a.post(`${u}/import`, file)).body;
  assert.deepEqual([r.add, r.onlyMe, r.errorCount], [4, 2, 0]);
  assert.deepEqual((await b.get(`${u}/export`)).body.moments.map((m) => m.title), ['For us', 'Dinner']);
  const out = (await a.get(`${u}/export`)).body;
  assert.deepEqual(out.moments.map((m) => [m.kind, m.title, m.only_me]), [['journal', 'First words.', true], ['journal', 'Later that day.', true], ['journal', 'For us', false], ['date', 'Dinner', undefined]]);
  assert.equal(out.moments[0].note, 'First words.\n\nMore.');
  assert.equal((await a.post(`${u}/import?dry=1`, out)).body.duplicates, 4);
  // Riley importing the same file isn't told that Yael already has those.
  assert.deepEqual([(await b.post(`${u}/import?dry=1`, file)).body.duplicates, (await b.post(`${u}/import?dry=1`, file)).body.add], [2, 2]);
});

test('seen: what someone opened is kept for their own devices, and never told to anyone else', async () => {
  const { a, m, d, b, space, env, mum } = await family3();
  await a.put(`${b}/posts/post-0001`, { body: 'Before the app kept track' });
  const start = (await m.get(`${b}/sync?since=0&seen=0`)).body.seen;
  assert.ok(start.from > 0 && !start.rows.length, 'what is there already counts as seen');
  assert.equal((await m.get(`${b}/sync?since=0`)).body.seen, undefined, 'older apps are not sent it');
  assert.equal((await m.get(`${b}/sync?since=0&seen=0`)).body.seen.from, start.from, 'and that moment stays put');
  const rev = (await a.get(`${b}/sync?since=0`)).body.rev, pokes = env.HUB.pokes.length;
  const at = Date.now();
  assert.equal((await m.put(`${b}/seen`, { items: [{ target: 'post-0001', at }, { target: 'q:2026-12-26', at: at - 50 }, { target: '../x', at }, { target: 'post-0002', at: 'soon' }, null] })).status, 200);
  const rows = async (c, since = 0) => Object.fromEntries((await c.get(`${b}/sync?since=0&seen=${since}`)).body.seen.rows.map((r) => [r.target, r.at]));
  assert.deepEqual(await rows(m), { 'post-0001': at, 'q:2026-12-26': at - 50 });
  assert.deepEqual([await rows(a), await rows(d)], [{}, {}]);
  assert.deepEqual([(await a.get(`${b}/sync?since=0`)).body.rev, env.HUB.pokes.length], [rev, pokes], 'looking at something changes nothing for the others');
  assert.deepEqual(await rows(m, Date.now() + 1000), {}, 'only what is newer than asked for');
  await m.put(`${b}/seen`, { items: [{ target: 'post-0001', at: at - 5000 }] });
  assert.equal((await rows(m))['post-0001'], at, 'a phone that was offline does not undo it');
  await m.put(`${b}/seen`, { items: [{ target: 'post-0001', at: 0 }] });
  assert.equal((await rows(m))['post-0001'], 0, 'kept as new');
  const outsider = client(env); await outsider.signUp();
  assert.equal((await outsider.put(`${b}/seen`, { items: [] })).status, 403);
  await a.del(`${b}/posts/post-0001`);
  assert.deepEqual(Object.keys(await rows(m)), ['q:2026-12-26'], 'gone with the post');
  await m.post(`${b}/leave`);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM seen WHERE person_id = ?').get(mum).n, 0, 'and when they leave');
  assert.ok(space);
});

test('bell: the last 30 days of notifications, read on every device, without using up a push', async () => {
  const { env, a, m, b, space } = await family3();
  const first = (await m.get('/api/bell')).body;
  assert.ok(first.at > 0);
  await a.put(`${b}/posts/post-0001`, { body: 'Snow day!' });
  const { list } = (await m.get('/api/bell')).body;
  assert.deepEqual([list[0].title, list[0].body, list[0].space_id, list[0].quiet, list[0].id.split(':').slice(0, 2)], ['Yael posted on the wall', 'Snow day!', space, false, ['post', 'post-0001']]);
  assert.deepEqual(await titles(m), ['Yael posted on the wall'], 'the push still finds its words');
  assert.equal((await m.get('/api/bell')).body.list.length, list.length, 'and the list still has it after');
  assert.ok(!(await a.get('/api/bell')).body.list.some((n) => n.title.includes('posted')));
  await m.put('/api/bell', { at: list[0].created_at });
  await m.put('/api/bell', { at: 5 });
  assert.ok((await m.get('/api/bell')).body.at >= list[0].created_at, 'it only moves forward');
  assert.equal((await m.put('/api/bell', { at: 'x' })).status, 400);
  await m.post(`${b}/quiet`, { on: true });
  assert.equal((await m.get('/api/bell')).body.list[0].quiet, true);
  env.DB.raw.prepare('UPDATE notices SET created_at = ? WHERE id LIKE ?').run(Date.now() - 31 * 86400e3, 'post:%');
  assert.ok(!(await m.get('/api/bell')).body.list.some((n) => n.title.includes('posted')));
  await m.post(`${b}/leave`);
  assert.equal((await m.get('/api/bell')).body.list.filter((n) => n.space_id === space).length, 0);
});

test('quick taps: your own list per space, sent in your own words, and only encrypted ones in a private space', async () => {
  const E = await import('../public/js/e2e.js');
  const { env, a, b, space, riley } = await couple();
  const url = (p) => `/api/spaces/${space}${p}`, NEW = { 'x-heartmap-e2e': '1' };
  const sync = async (cl) => (await cl.req('GET', url('/sync?since=0'), undefined, NEW)).body;
  assert.equal((await sync(a)).taps, null, 'the usual four until you change them');
  const tacos = { icon: '🌮', label: 'Tacos?', line: 'wants  tacos\n' };
  const r = await a.put(url('/quick'), { taps: { same: 1, list: [tacos, { icon: '<b>', label: 'Hug', line: 'sends a big hug', say: 'hug' }, { label: 'x'.repeat(99), line: 'y'.repeat(99), say: 'toString' }] } });
  assert.deepEqual(r.body.taps, { same: true, list: [{ icon: '🌮', label: 'Tacos?', line: 'wants tacos' }, { icon: null, label: 'Hug', line: 'sends a big hug', say: 'hug' }, { icon: null, label: 'x'.repeat(24), line: 'y'.repeat(60) }] });
  assert.deepEqual((await sync(a)).taps, r.body.taps);
  assert.equal((await sync(b)).taps, null, 'nobody else gets it');
  assert.doesNotMatch(JSON.stringify([await sync(b), (await b.get(url('/export'))).body, (await a.get(url('/export'))).body]), /tacos/i);
  if (!process.env.HEARTMAP_TEST_PLAIN) assert.doesNotMatch((await env.DB.prepare('SELECT taps FROM people WHERE taps IS NOT NULL').first()).taps, /tacos/);
  assert.equal((await a.put(url('/quick'), { taps: { list: Array(13).fill(tacos) } })).status, 400);
  assert.equal((await a.put(url('/quick'), { taps: { list: [{ label: 'No words' }] } })).status, 400);

  const start = (await b.get(url('/taps'))).body.now;
  await new Promise((done) => setTimeout(done, 3));
  await a.post(url('/tap'), tacos);
  const p = env.HUB.pokes.findLast((x) => x.type === 'tap');
  assert.deepEqual([p.say, p.text, p.icon], ['tap', 'Yael wants tacos', '🌮'], 'an older app shows the words with a heart');
  let n = (await b.get('/api/notices')).body.find((x) => x.kind === 'tap');
  assert.deepEqual([n.title, n.icon, n.extra], ['Yael wants tacos 🌮', '🌮', undefined]);
  const t = (await b.get(url(`/taps?since=${start}`))).body.taps[0];
  assert.deepEqual([t.text, t.icon, t.say], ['Yael wants tacos 🌮', '🌮', 'tap']);
  assert.equal((await a.post(url('/tap'), { words: 'e2e1:AAAA' })).status, 409, 'not in a space that isn’t private');

  await a.post(url('/privacy'), { want: 'on' }); await b.post(url('/privacy'), { want: 'on' });
  const key = await E.newSpaceKey();
  assert.equal((await a.post(url('/privacy/start'), { key_check: await E.keyCheck(key) })).status, 200);
  assert.equal((await a.put(url('/quick'), { taps: { list: [tacos] } })).status, 409, 'nor plain words in a private one');
  assert.equal((await a.post(url('/tap'), tacos)).status, 409);
  const sealed = (await E.sealRow(key, 'taps', { taps: { same: false, list: [tacos] } })).taps;
  assert.equal((await a.put(url('/quick'), { taps: sealed })).status, 200);
  assert.deepEqual((await E.openRow(key, 'taps', { taps: (await sync(a)).taps })).taps.list, [tacos]);
  await a.post(url('/tap'), await E.sealRow(key, 'tap', { words: 'wants tacos', icon: '🌮' }));
  n = (await b.get('/api/notices')).body.find((x) => x.kind === 'tap');
  assert.deepEqual([n.title, n.body], ['Yael sent you a tap', 'Open Heartmap to see it.']);
  assert.equal((await E.openRow(key, 'tap', n)).words, 'wants tacos');
  assert.ok((await b.get('/api/bell')).body.list.some((x) => x.words === n.words));
  await a.post(url('/tap'), { say: 'miss', to: riley });
  assert.equal(env.HUB.pokes.findLast((x) => x.type === 'tap').text, 'Yael misses you', 'the usual ones work as before');

  assert.equal((await a.post(url('/leave'))).status, 200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM people WHERE taps IS NOT NULL').first()).n, 0, 'gone with whoever leaves');
});

// ---------- short videos ----------

/** Bytes that start like an MP4. */
const mp4 = (n, fill = 1) => { const u = new Uint8Array(Math.max(n, 12)).fill(fill); u.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); return u; };
const piece = (c, base, id, i, bytes, type = 'video/mp4') => worker.fetch(new Request(`https://heartmap.test${base}/photos/${id}/video/${i}`, { method: 'PUT', body: bytes, headers: { authorization: `Bearer ${c.token}`, 'content-type': type } }), c.env, ctx);
const still = (id, on, extra = {}, type = 'image/jpeg') => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ id, ...on, width: 720, height: 1280, ...extra })) f.set(k, String(v));
  f.set('full', new Blob([jpg(100)], { type })); f.set('thumb', new Blob([jpg(50)], { type }));
  return f;
};
const M = { kind: 'date', title: 'Beach', starts_at: '2026-12-01', with: [] };

test('videos: pieces, then the photo; watching, limits, export, and everything goes with the moment', async () => {
  const { a, b, space, env } = await couple();
  a.env = b.env = env;
  const base = `/api/spaces/${space}`, id = 'vid-aaaaaaaa', mid = 'mom-aaaaaaaa';
  assert.equal((await a.put(`${base}/moments/${mid}`, M)).status, 200);
  // Without its pieces, or with some missing, it isn't taken.
  assert.equal((await a.req('POST', `${base}/photos`, still(id, { moment_id: mid }, { video: 2, duration: 9000 }))).status, 412);
  assert.equal((await piece(a, base, id, 0, jpg(500))).status, 400, 'not an MP4');
  const one = mp4(4e6), two = new Uint8Array(1234).fill(9);
  assert.equal((await piece(a, base, id, 0, one)).status, 200);
  assert.equal((await a.req('POST', `${base}/photos`, still(id, { moment_id: mid }, { video: 2, duration: 9000 }))).status, 412);
  assert.equal((await b.get(`${base}/photos/${id}/video/0`)).status, 404, 'not there for anyone until it is whole');
  assert.equal((await piece(a, base, id, 1, two)).status, 200);
  assert.equal((await piece(a, base, id, 12, two)).status, 400);
  assert.equal((await piece(a, base, id, 2, new Uint8Array(4e6 + 100))).status, 413);
  assert.equal((await a.req('POST', `${base}/photos`, still(id, { moment_id: mid }, { video: 2, duration: 90000 }))).status, 400, 'over a minute');
  assert.equal((await a.req('POST', `${base}/photos`, still(id, { moment_id: mid }, { video: 2, duration: 9000 }))).status, 200);
  const row = (await b.get(`${base}/sync?since=0`)).body.photos.find((p) => p.id === id);
  assert.deepEqual([row.video, row.duration, row.width, row.height], [2, 9000, 720, 1280]);
  assert.equal(env.DB.raw.prepare('SELECT bytes FROM photos WHERE id = ?').get(id).bytes, 4e6 + 1234 + 150);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM video_parts').get().n, 0);
  const got = await b.get(`${base}/photos/${id}/video/1`);
  assert.deepEqual(new Uint8Array(got.body), two);
  assert.equal(got.r.headers.get('content-type'), 'application/octet-stream');
  assert.equal((await b.get(`${base}/photos/${id}/video/2`)).status, 404);
  if (!process.env.HEARTMAP_TEST_PLAIN) assert.notDeepEqual([...env.PHOTOS.m.get(`s/${space}/${id}-v1`).bytes.slice(-20)], [...two.slice(-20)], 'sealed at rest');
  // The answer got lost and the phone sends it all again: nothing changes. A photo can't take its place.
  assert.equal((await piece(b, base, id, 0, mp4(20, 7))).status, 200);
  assert.deepEqual(new Uint8Array((await a.get(`${base}/photos/${id}/video/0`)).body).slice(0, 40), one.slice(0, 40));
  assert.equal((await a.req('POST', `${base}/photos`, still(id, { moment_id: mid }, { video: 2, duration: 9000 }))).status, 200);
  // History says video; the backup lists it as one, and an import takes it back.
  assert.ok((await b.get(`${base}/sync?since=0`)).body.edits.some((e) => e.action === 'photo_added' && e.changes.video));
  const file = (await a.get(`${base}/export?files=1`)).body;
  assert.deepEqual(file.moments[0].photos, [`photos/${id}.mp4`]);
  file.moments[0].date = '2026-12-02'; // the same day, place and people would be skipped as there already
  assert.deepEqual((await a.post(`${base}/import?dry=1`, file)).body.files, [`${id}.mp4`]);
  // Someone who isn't in the space gets nowhere.
  const c = client(env); c.env = env; await c.signUp();
  assert.notEqual((await piece(c, base, 'vid-cccccccc', 0, mp4(20))).status, 200);
  assert.notEqual((await c.get(`${base}/photos/${id}/video/0`)).status, 200);
  assert.equal((await a.del(`${base}/moments/${mid}`)).status, 200);
  assert.deepEqual([...env.PHOTOS.m.keys()], [], 'no file is left behind');
});

test('videos: storage counts pieces on their way, unfinished ones are cleaned up, a profile picture is never one', async () => {
  const { a, space, env } = await couple();
  a.env = env;
  const base = `/api/spaces/${space}`, was = QUOTA.bytesPerSpace;
  try {
    QUOTA.bytesPerSpace = 1000;
    assert.equal((await piece(a, base, 'vid-aaaaaaaa', 0, mp4(600))).status, 200);
    assert.equal((await piece(a, base, 'vid-bbbbbbbb', 0, mp4(600))).status, 413);
  } finally { QUOTA.bytesPerSpace = was; }
  const me = (await a.get(`${base}/sync?since=0`)).body.people[0].id;
  assert.equal((await a.req('POST', `${base}/photos`, still('vid-aaaaaaaa', { person_id: me }, { video: 1, duration: 900 }))).status, 400);
  await cleanVideoParts(env);
  assert.equal(env.PHOTOS.m.size, 1, 'recent ones stay');
  await cleanVideoParts(env, Date.now() + 3 * 86400e3);
  assert.equal(env.PHOTOS.m.size, 0);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM video_parts').get().n, 0);
});

test('videos on the wall: only its writer adds one, and it goes with the post', async () => {
  const { a, b, space, env } = await couple();
  a.env = b.env = env;
  const base = `/api/spaces/${space}`, id = 'vid-aaaaaaaa';
  assert.equal((await a.put(`${base}/posts/post-aaaaaaa`, { kind: 'post', body: null, photos: 1, videos: 1 })).status, 200);
  assert.equal((await piece(a, base, id, 0, mp4(300))).status, 200);
  assert.equal((await b.req('POST', `${base}/photos`, still(id, { post_id: 'post-aaaaaaa' }, { video: 1, duration: 900 }))).status, 403);
  assert.equal((await a.req('POST', `${base}/photos`, still(id, { post_id: 'post-aaaaaaa' }, { video: 1, duration: 900 }))).status, 200);
  assert.equal((await b.get(`${base}/sync?since=0`)).body.post_photos[0].video, 1);
  assert.equal((await b.get(`${base}/photos/${id}/video/0`)).status, 200);
  assert.equal((await a.del(`${base}/posts/post-aaaaaaa`)).status, 200);
  assert.equal(env.PHOTOS.m.size, 0);
});
