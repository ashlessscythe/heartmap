// Sign in with Apple against a stand-in for Apple's servers that signs its tokens with its own key and refuses what
// Apple would (a used code, the wrong client, a wrong redirect address, a bad signature on our side).
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { cleanApple, resetSchemaCache, sha256, QUOTA } from '../src/worker.js';
import { resetAppleKeys, APPLE_CLIENTS } from '../src/apple.js';
import { fakeD1 } from './fake-d1.mjs';
import { apple, resetApple, fakeFetch, proof, signed, idToken, evil, P8 } from './fake-apple.mjs';

let restore;
test.beforeEach(() => { resetApple(); resetAppleKeys(); restore?.(); restore = fakeFetch(); });
test.after(() => restore());

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const fresh = (more = {}) => {
  resetSchemaCache();
  return { DB: fakeD1(), PHOTOS: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} }, HUB: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('{}') }) },
    HEARTMAP_DATA_KEY: KEY, PUBLIC_ORIGIN: 'https://heartmap.test', APNS_KEY: P8, APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', ...more };
};
const jobs = [];
const ctx = { waitUntil: (p) => jobs.push(p) };
const settle = () => Promise.all(jobs.splice(0));

function device(env) {
  const d = {
    token: null,
    async req(method, path, data) {
      const r = await worker.fetch(new Request(`https://heartmap.test${path}`, { method, headers: d.token ? { authorization: `Bearer ${d.token}` } : {}, ...(data && { body: JSON.stringify(data) }) }), env, ctx);
      return { status: r.status, body: await r.json() };
    },
    get: (p) => d.req('GET', p), post: (p, b = {}) => d.req('POST', p, b), del: (p) => d.req('DELETE', p),
    me: async () => (await d.get('/api/me')).body,
    async start(name = 'Ana', other = 'Ben') {
      if (!d.token) d.token = (await d.post('/api/account', { of_age: true })).body.token;
      const r = await d.post('/api/spaces', { me: { name }, others: [{ name: other }] });
      assert.equal(r.status, 201);
      return r.body;
    },
    async link(sub, client) { return d.post('/api/apple/link', await proof(sub, client)); },
    async signIn(sub, client) { const r = await d.post('/api/apple/signin', { ...(await proof(sub, client)), label: 'New phone' }); if (r.body.token) d.token = r.body.token; return r; },
  };
  return d;
}
/** Signs `d` in as person `p` of `space` with a sign-in link, let in by `by`. */
async function rejoin(d, by, space, p) {
  const { body: { code } } = await by.post(`/api/spaces/${space}/invite`, { person: p });
  const ask = (await d.post(`/api/invites/${code}/rejoin`, {})).body;
  assert.ok(ask.request, JSON.stringify(ask));
  await by.post(`/api/spaces/${space}/requests/${ask.request}`, { approve: true });
  d.token = (await d.get(`/api/requests/${ask.request}?s=${ask.secret}`)).body.token;
  assert.ok(d.token);
}
async function join(d, code, by, space) {
  if (!d.token) d.token = (await d.post('/api/account', { of_age: true })).body.token;
  const ask = (await d.post(`/api/invites/${code}/accept`)).body;
  await by.post(`/api/spaces/${space}/requests/${ask.request}`, { approve: true });
  assert.equal((await d.get(`/api/requests/${ask.request}?s=${ask.secret}`)).body.status, 'approved');
}
const ids = (me) => me.spaces.map((s) => s.id).sort();

test('someone who already has Heartmap links Apple, and a new phone gets every space back', async () => {
  const env = fresh(), a = device(env);
  const one = await a.start(), two = await a.start('Ana', 'Mum');
  assert.equal((await a.me()).apple, null);
  const l = await a.link('apple-ana');
  assert.equal(l.status, 200, JSON.stringify(l.body));
  assert.equal(l.body.apple.some, false);
  const phone = device(env), r = await phone.signIn('apple-ana');
  assert.equal(r.status, 201);
  const me = await phone.me();
  assert.deepEqual(ids(me), [one.space, two.space].sort());
  assert.equal(me.limited, false);
  assert.equal(me.account, (await a.me()).account, 'the same account, not a second one');
  // The website is the same person.
  const web = device(env);
  assert.equal((await web.signIn('apple-ana', 'web')).status, 201);
  assert.equal(ids(await web.me()).length, 2);
  const row = env.DB.raw.prepare('SELECT * FROM apple_links').get();
  assert.doesNotMatch(JSON.stringify(row), /apple-ana|refresh-/, 'neither Apple\'s ID nor the token is stored readable');
});

test('Apple answers that are forged, reused, for another app or from another try are refused', async () => {
  const env = fresh(), a = device(env);
  await a.start();
  await a.link('apple-ana');
  const phone = device(env);
  const send = async (change) => { const p = await proof('apple-ana'); return (await phone.post('/api/apple/signin', { ...p, ...(await change(p)) })).status; };
  const h = (p) => sha256(p.nonce), app = APPLE_CLIENTS.app;
  assert.equal(await send(async (p) => ({ id_token: await idToken('apple-ana', await h(p), app, {}, evil.privateKey) })), 401);
  assert.equal(await send(async (p) => ({ id_token: await idToken('apple-ana', await h(p), 'com.other.app') })), 401);
  assert.equal(await send(async (p) => ({ id_token: await idToken('apple-ana', await h(p), app, { exp: 1000 }) })), 401);
  assert.equal(await send(async (p) => ({ id_token: await idToken('apple-ana', await h(p), app, { iss: 'https://evil.test' }) })), 401);
  assert.equal(await send(async () => ({ nonce: 'someone-elses-nonce-123456' })), 401);
  assert.equal(await send(async () => ({ code: 'made-up' })), 401);
  assert.equal(await send(async () => ({ id_token: 'x.y.z' })), 401);
  assert.equal(await send(async () => ({ id_token: null })), 401);
  assert.equal(await send(async () => ({ code: null })), 400);
  // Someone else's code with your own token.
  assert.equal(await send(async () => ({ code: (await proof('apple-eve')).code })), 401);
  const p = await proof('apple-ana');
  assert.equal((await phone.post('/api/apple/signin', p)).status, 201);
  assert.equal((await phone.post('/api/apple/signin', p)).status, 401, 'a second time');
});

test('a device let into one space can link Apple, but it opens only that space', async () => {
  const env = fresh(), a = device(env), b = device(env);
  const one = await a.start();
  await join(b, one.invite, a, one.space);
  const secret = await a.start('Ana', 'Cy');
  const got = device(env);                       // signed in as Ana by Ben, who isn't in the other space
  await rejoin(got, b, one.space, one.me);
  assert.equal((await got.me()).limited, true);
  assert.equal((await got.link('apple-ben')).body.apple.some, true);
  const back = device(env);
  assert.equal((await back.signIn('apple-ben')).status, 201);
  assert.deepEqual(ids(await back.me()), [one.space]);
  assert.equal((await back.get(`/api/spaces/${secret.space}/sync?since=0`)).status, 403);
  // Ana's own device sees it and can take it off, then link her own.
  assert.equal((await a.me()).apple.mine, true);
  assert.equal((await a.link('apple-ana')).status, 409);
  assert.equal((await a.del('/api/apple')).status, 200);
  assert.equal((await a.link('apple-ana')).body.apple.some, false);
  // Now the limited device can neither take hers off nor put its own in.
  assert.equal((await got.me()).apple.mine, false);
  assert.equal((await got.del('/api/apple')).status, 403);
  assert.equal((await got.link('apple-ben')).status, 409);
  assert.equal((await device(env).signIn('apple-ben')).body.unknown, true);
});

test('what a linked device is let into later, Apple opens too; what another device joins, it does not', async () => {
  const env = fresh(), a = device(env), b = device(env);
  const one = await a.start();
  await join(b, one.invite, a, one.space);
  const got = device(env);
  await rejoin(got, b, one.space, one.me);
  await got.link('apple-x');
  const mine = await got.start('Ana', 'Dee');    // started on the linked device
  const theirs = await a.start('Ana', 'Eve');    // started on another one
  const back = device(env);
  await back.signIn('apple-x');
  assert.deepEqual(ids(await back.me()), [one.space, mine.space].sort());
  assert.ok(!ids(await back.me()).includes(theirs.space));
  // A code from a device that opens everything opens everything, through Apple as well.
  const { body: { code } } = await a.post('/api/link');
  await back.post('/api/link/claim', { code });
  const again = device(env);
  await again.signIn('apple-x');
  assert.equal((await again.me()).spaces.length, 3);
  assert.equal((await again.me()).limited, false);
});

test('an Apple Account nobody linked opens nothing; it is linked once they start a space', async () => {
  const env = fresh(), d = device(env);
  const r = await d.signIn('apple-new');
  assert.equal(r.status, 200);
  assert.equal(r.body.unknown, true);
  assert.equal(r.body.token, undefined);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0, 'no account is made');
  const s = await d.start();
  assert.equal((await device(env).post('/api/apple/link', { ticket: r.body.ticket })).status, 401);
  assert.equal((await d.post('/api/apple/link', { ticket: 'wrong' })).status, 404);
  assert.equal((await d.post('/api/apple/link', { ticket: r.body.ticket })).status, 200);
  assert.equal((await d.post('/api/apple/link', { ticket: r.body.ticket })).status, 404, 'once');
  const back = device(env);
  await back.signIn('apple-new');
  assert.deepEqual(ids(await back.me()), [s.space]);
});

test('one Apple Account opens one Heartmap', async () => {
  const env = fresh(), a = device(env), b = device(env);
  await a.start(); await b.start('Ben', 'Ana');
  await a.link('apple-ana');
  assert.equal((await b.link('apple-ana')).status, 409);
  assert.equal((await b.me()).apple, null);
  assert.equal((await a.link('apple-ana')).status, 200, 'linking again is fine');
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM apple_links').get().n, 1);
});

test('signing in where you are already signed in keeps the device; as someone else gives a new sign-in', async () => {
  const env = fresh(), a = device(env), b = device(env);
  await a.start(); await b.start('Ben', 'Cy');
  await a.link('apple-ana');
  const r = await a.post('/api/apple/signin', await proof('apple-ana'));
  assert.equal(r.body.same, true);
  assert.equal(r.body.token, undefined);
  assert.equal((await b.signIn('apple-ana')).status, 201);
  assert.equal((await b.me()).account, (await a.me()).account);
});

test('unlinking and deleting your data take the link back at Apple; if Apple is down, later', async () => {
  const env = fresh(), a = device(env);
  await a.start();
  await a.link('apple-ana');
  const phone = device(env);
  await phone.signIn('apple-ana');
  await a.del('/api/apple'); await settle();
  assert.deepEqual(apple.revoked, ['refresh-2'], 'the newest token');
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM apple_links').get().n, 0);
  assert.equal((await phone.me()).spaces.length, 1, 'devices already signed in stay signed in');
  await a.link('apple-ana');
  apple.up = false;
  assert.equal((await a.del('/api/me')).status, 200, 'deleting never waits for Apple'); await settle();
  assert.equal((await phone.get('/api/me')).status, 401);
  const left = env.DB.raw.prepare('SELECT * FROM apple_links').get();
  assert.equal(left.account_id, null);
  await cleanApple(env, Date.now() + 1000);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM apple_links').get().n, 1, 'still there while Apple is down');
  apple.up = true;
  await cleanApple(env, Date.now() + 1000);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM apple_links').get().n, 0);
  assert.equal(apple.revoked.length, 2);
  assert.equal((await device(env).signIn('apple-ana')).body.unknown, true);
});

test('a link nobody finished setting up is dropped after a day', async () => {
  const env = fresh();
  await device(env).signIn('apple-new');
  await cleanApple(env);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM apple_links').get().n, 1);
  await cleanApple(env, Date.now() + 86400e3 + 1000);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM apple_links').get().n, 0);
  assert.equal(apple.revoked.length, 1);
});

test('Apple saying someone stopped using it unlinks them and nothing else; only Apple can say so', async () => {
  const env = fresh(), a = device(env);
  await a.start();
  await a.link('apple-ana');
  const say = async (type, event_time, key) => device(env).post('/api/apple/events', { payload: await signed({ aud: APPLE_CLIENTS.app, iat: 1, events: JSON.stringify({ type, sub: 'apple-ana', event_time }) }, key) });
  const later = Math.floor(Date.now() / 1000) + 5;
  assert.equal((await say('consent-revoked', later, evil.privateKey)).status, 400);
  assert.equal((await device(env).post('/api/apple/events', {})).status, 400);
  assert.equal((await say('email-disabled', later)).status, 200);
  assert.equal((await say('consent-revoked', 1000)).status, 200, 'an old one');
  assert.ok((await a.me()).apple);
  assert.equal((await say('consent-revoked', later)).status, 200);
  const me = await a.me();
  assert.equal(me.apple, null);
  assert.equal(me.spaces.length, 1);
});

test('it is offered only where Apple accepts our key, and asks Apple rarely', async () => {
  const none = fresh({ APNS_KEY: undefined });
  assert.deepEqual((await device(none).get('/api/apple')).body, { app: false, web: null });
  const env = fresh(), d = device(env);
  apple.enabled = new Set();
  assert.deepEqual((await d.get('/api/apple')).body, { app: false, web: null });
  assert.equal((await d.signIn('apple-ana')).status, 409);
  apple.enabled = new Set([APPLE_CLIENTS.app]);
  assert.equal((await d.get('/api/apple')).body.app, false, 'not asked again yet');
  env.DB.raw.exec("UPDATE config SET v = json_set(v, '$.at', 0) WHERE k = 'apple_ready'"); resetSchemaCache();
  assert.deepEqual((await d.get('/api/apple')).body, { app: true, web: null });
  assert.equal((await d.signIn('apple-ana', 'web')).status, 409);
  const n = apple.probes;
  for (let i = 0; i < 5; i++) await d.get('/api/apple');
  assert.equal(apple.probes, n);
  // Apple being down for a moment doesn't take the button away.
  env.DB.raw.exec("UPDATE config SET v = json_set(v, '$.at', 0) WHERE k = 'apple_ready'"); resetSchemaCache();
  apple.up = false;
  assert.equal((await d.get('/api/apple')).body.app, true);
});

test('tries are limited per network', async () => {
  const env = fresh(), was = QUOTA.applePerHour;
  QUOTA.applePerHour = 2;
  try {
    const d = device(env);
    await d.signIn('apple-1'); await d.signIn('apple-2');
    assert.equal((await d.signIn('apple-3')).status, 429);
  } finally { QUOTA.applePerHour = was; }
});
