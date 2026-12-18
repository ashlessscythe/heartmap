// The phone's side of private spaces (public/js/e2e.js), on Node's Web Crypto.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../public/js/e2e.js';
import { pubCheck as serverPubCheck } from '../src/worker.js';

test('rows: packed and sealed into the first field, opened back; plain rows pass; no key or the wrong key gives null', async () => {
  const key = await E.newSpaceKey();
  const m = { kind: 'date', title: 'Picnic', place_name: 'Liberty Park', note: 'Ants', lat: 40.7, lng: -111.8, starts_at: '2026-06-01' };
  const s = await E.sealRow(key, 'moment', m);
  assert.ok(E.isE2E(s.title));
  assert.deepEqual([s.place_name, s.note, s.lat, s.lng, s.kind, s.starts_at], [null, null, null, null, 'date', '2026-06-01']);
  assert.deepEqual(await E.openRow(key, 'moment', s), m);
  assert.equal(await E.openRow(key, 'moment', m), m, 'plain rows pass through');
  assert.equal(await E.openRow(null, 'moment', s), null);
  assert.equal(await E.openRow(await E.newSpaceKey(), 'moment', s), null);
  // Bound to the kind: a sealed comment can't pass as a moment.
  const c = await E.sealRow(key, 'comment', { body: 'hi', moment_id: 'x' });
  assert.equal(await E.openRow(key, 'moment', { title: c.body }), null);
  const n = await E.sealRow(key, 'note', { body: 'oat flat white', label: 'Coffee', kind: 'thing' });
  assert.equal(n.label, null);
  assert.deepEqual(await E.openRow(key, 'note', n), { body: 'oat flat white', label: 'Coffee', kind: 'thing' });
});

test('photos: sealed bytes are marked and open back; plain bytes pass', async () => {
  const key = await E.newSpaceKey();
  const img = new Uint8Array(5000).map((_, i) => i % 251);
  const s = await E.sealBytes(key, img);
  assert.ok(E.isSealedBytes(s));
  assert.deepEqual(new Uint8Array(await E.openBytes(key, s.buffer)), img);
  assert.deepEqual(new Uint8Array(await E.openBytes(key, img.buffer)), img);
  await assert.rejects(E.openBytes(null, s.buffer));
});

test('recovery key: 52 characters in groups of four, reads back the same key, forgiving of case and look-alikes', async () => {
  const key = await E.newSpaceKey();
  const code = await E.recoveryCode(key);
  assert.match(code, /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
  const back = await E.fromRecoveryCode(code.toLowerCase().replace(/-/g, ' '));
  assert.equal(await E.keyCheck(back), await E.keyCheck(key));
  await assert.rejects(E.fromRecoveryCode('ABCD'));
  assert.match(await E.keyCheck(key), /^[0-9a-f]{32}$/);
});

test('handing over: the key wrapped for a device opens only with that device, and both sides agree on the check number', async () => {
  const key = await E.newSpaceKey();
  const dev = await E.newDeviceKeys(), other = await E.newDeviceKeys();
  assert.match(dev.pub, /^[A-Za-z0-9+/]{87}=$/);
  const w = await E.wrapFor(key, dev.pub);
  assert.equal(await E.keyCheck(await E.unwrap(w, dev.privateKey, dev.pub)), await E.keyCheck(key));
  await assert.rejects(E.unwrap(w, other.privateKey, other.pub));
  for (const d of [4, 6]) assert.equal(await E.pubCheck(dev.pub, d), await serverPubCheck(dev.pub, d));
  assert.match(await E.pubCheck(dev.pub, 6), /^\d{6}$/);
});
