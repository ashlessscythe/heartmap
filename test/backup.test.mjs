// Automatic backups (public/js/backup.js): when one is due, file names, and which old ones are deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZip } from '../public/js/unzip.js';
import { toExport } from '../src/importer.js';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const B = await import('../public/js/backup.js');

test('backups are off until turned on, and only in the app', () => {
  assert.equal(B.settings().every, 'off');
  assert.equal(B.due(), false);
  assert.equal(B.available(), false);
});

test('a backup is due a little before its full period has passed', () => {
  const now = Date.UTC(2026, 11, 18, 9, 0);
  const h = 3600e3;
  assert.equal(B.due({ every: 'daily', last: 0 }, now), true);
  assert.equal(B.due({ every: 'daily', last: now - 24 * h + 5 * 60e3 }, now), true);
  assert.equal(B.due({ every: 'daily', last: now - 2 * h }, now), false);
  assert.equal(B.due({ every: 'weekly', last: now - 3 * 24 * h }, now), false);
  assert.equal(B.due({ every: 'weekly', last: now - 7 * 24 * h + h }, now), true);
  assert.equal(B.due({ every: 'monthly', last: now - 20 * 24 * h }, now), false);
  assert.equal(B.due({ every: 'off', last: 0 }, now), false);
});

test('file names sort oldest to newest', () => {
  assert.equal(B.fileName(new Date(2026, 0, 5, 7, 3)), 'heartmap-backup-2026-01-05-0703.zip');
  assert.ok(B.fileName(new Date(2026, 0, 5, 7, 3)) < B.fileName(new Date(2026, 10, 1, 0, 0)));
});

test('only the newest backups are kept, and other files are left alone', () => {
  const names = ['heartmap-backup-2026-12-03-0900.zip', 'notes.txt', 'heartmap-backup-2026-12-01-0900.json',
    'heartmap-backup-2026-12-02-0900.zip', 'heartmap-2026-12-01.json', '.heartmap-backup-2026-12-04-0900.zip.part'];
  assert.deepEqual(B.toPrune(names, 2), ['heartmap-backup-2026-12-01-0900.json']);
  assert.deepEqual(B.toPrune(names, 5), []);
});

test('in several spaces each has its own file, and one run counts as one backup', () => {
  const at = new Date(2026, 0, 5, 7, 3);
  const fam = B.fileName(at, { id: 'ab-cd1234', name: 'Our Familia ♥ Peña' }), us = B.fileName(at, { id: 'zzzz9999', name: 'Tú & yo' });
  assert.equal(fam, 'heartmap-backup-2026-01-05-0703-Our-Familia-Pena-abcd.zip');
  assert.notEqual(B.fileName(at, { id: 'yyyy9999', name: 'Tú & yo' }), us);
  const old = 'heartmap-backup-2026-01-04-0703.zip', older = 'heartmap-backup-2026-01-03-0703-X-abcd.zip';
  assert.deepEqual(B.toPrune([fam, us, old, older], 2), [older]);
  assert.deepEqual(B.toPrune([fam, us, old], 1), [old]);
});

test('settings are saved on this device', () => {
  B.saveSettings({ every: 'weekly', keep: 5 });
  assert.equal(B.settings().every, 'weekly');
  assert.equal(B.settings().keep, 5);
  assert.equal(B.settings().last, 0);
});

test('the backup zip holds the export and every stored photo, and reads back', async () => {
  const data = toExport({
    space: { name: 'Us', shape: 'two' }, people: [{ id: 'a', display_name: 'Yael', color: '#E0607E' }],
    moments: [{ id: 'm1', starts_at: '2026-12-01', kind: 'date', title: 'Pizza', with_ids: 'a' }, { id: 'm2', starts_at: '2026-12-02', kind: 'date', title: 'Walk' }],
    photos: [{ id: 'p1', moment_id: 'm1', r2_key: 's/p1.jpg' }, { id: 'p2', moment_id: 'm1', url: 'https://example.com/x.jpg' },
      { id: 'p3', moment_id: 'm2', r2_key: 's/p3.jpg' }, { id: 'gone', moment_id: 'm2', r2_key: 's/gone.jpg' }],
  }, { files: true });
  assert.deepEqual(data.moments[0].photos, ['photos/p1.jpg', 'https://example.com/x.jpg']);
  assert.deepEqual(B.photoFiles(data), ['photos/p1.jpg', 'photos/p3.jpg', 'photos/gone.jpg']);
  const jpeg = (id) => new Blob([new Uint8Array([0xff, 0xd8, ...new TextEncoder().encode(id), 0xff, 0xd9])], { type: 'image/jpeg' });
  const stats = {};
  const parts = [];
  for await (const b of B.zipParts(JSON.stringify(data), async (id) => { if (id === 'gone') throw new Error('404'); return jpeg(id); }, stats, 10)) parts.push(b);
  assert.ok(parts.length > 1, 'written in pieces');
  assert.deepEqual(stats, { photos: 2, missing: 1 });
  const files = await readZip(new Blob(parts));
  assert.deepEqual([...files.keys()].sort(), ['heartmap.json', 'photos/p1.jpg', 'photos/p3.jpg']);
  assert.equal(JSON.parse(await (await files.get('heartmap.json')()).text()).moments[1].title, 'Walk');
  assert.deepEqual(new Uint8Array(await (await files.get('photos/p3.jpg')()).arrayBuffer()), new Uint8Array(await jpeg('p3').arrayBuffer()));
});

test('the plain export still lists only photo links', () => {
  const data = toExport({ space: { name: 'Us', shape: 'two' }, people: [], moments: [{ id: 'm1', starts_at: '2026-12-01', kind: 'date', title: 'Pizza' }],
    photos: [{ id: 'p1', moment_id: 'm1', r2_key: 's/p1.jpg' }] });
  assert.equal(data.moments[0].photos, undefined);
});

test('profile pictures go into the backup too', () => {
  assert.deepEqual(B.photoFiles({ moments: [{ photos: ['photos/p1.jpg'] }], people: [{ name: 'Yael', picture: 'photos/pic.jpg' }, { name: 'Bo' }] }), ['photos/p1.jpg', 'photos/pic.jpg']);
});

test('a locked backup of a Private space keeps everything encrypted and opens with the recovery key', async () => {
  const E = await import('../public/js/e2e.js');
  const S = await import('../public/js/store.js');
  const key = await E.newSpaceKey(), other = await E.newSpaceKey();
  const space = 'sp1', enc = new TextEncoder();
  const sealed = await E.sealRow(key, 'moment', { title: 'Our secret picnic', place_name: 'The lake', note: 'Bring the blue blanket', lat: 1, lng: 2 });
  const comment = await E.sealRow(key, 'comment', { body: 'Best day' });
  const data = {
    version: 1, app: 'heartmap', space: { name: 'Us', shape: 'two' }, people: [],
    moments: [{ date: '2026-12-01', kind: 'date', title: sealed.title, photos: ['photos/p1.jpg', 'photos/v1.mp4'], comments: [{ by: 'Yael', text: comment.body }] }],
    locked: { version: 1, space },
  };
  const jpeg = enc.encode('\xff\xd8jpeg-bytes\xff\xd9');
  const video = [enc.encode('first-piece-'), enc.encode('second-piece')];
  const sealedPhoto = new Blob([await E.sealBytes(key, jpeg)]);
  const sealedPieces = await Promise.all(video.map(async (b, i) => new Blob([await E.sealBytes(key, b, S.videoAad(space, 'v1', i, 2))])));
  const json = JSON.stringify(data);
  assert.ok(!json.includes('picnic') && !json.includes('blanket'), 'no words in the clear');

  const parts = [];
  for await (const b of B.zipParts(json, async (id, isVideo) => (isVideo ? { parts: sealedPieces } : sealedPhoto))) parts.push(b);
  const files = await readZip(new Blob(parts));
  assert.deepEqual([...files.keys()].sort(), ['heartmap.json', 'photos/p1.jpg', 'photos/v1.mp4.0', 'photos/v1.mp4.1']);
  const back = JSON.parse(await (await files.get('heartmap.json')()).text());

  assert.equal(await B.keyOpens(back, other), false);
  await assert.rejects(B.keyFromRecovery(back, await E.recoveryCode(other)), /doesn.t open this backup/);
  const k = await B.keyFromRecovery(back, (await E.recoveryCode(key)).toLowerCase());
  const { data: open, files: media } = await B.unlock(back, files, k);
  assert.equal(open.locked, undefined);
  assert.equal(open.moments[0].title, 'Our secret picnic');
  assert.equal(open.moments[0].place, 'The lake');
  assert.equal(open.moments[0].note, 'Bring the blue blanket');
  assert.equal(open.moments[0].comments[0].text, 'Best day');
  assert.deepEqual(new Uint8Array(await (await media.get('photos/p1.jpg')()).arrayBuffer()), jpeg);
  assert.equal(await (await media.get('photos/v1.mp4')()).text(), 'first-piece-second-piece');
  assert.ok(![...media.keys()].some((n) => /\.mp4\.\d$/.test(n)), 'video pieces become one video');
});
