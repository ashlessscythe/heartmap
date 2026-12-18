// Automatic backups (public/js/backup.js): when one is due, file names, and which old ones are deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';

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
  assert.equal(B.fileName(new Date(2026, 0, 5, 7, 3)), 'heartmap-backup-2026-01-05-0703.json');
  assert.ok(B.fileName(new Date(2026, 0, 5, 7, 3)) < B.fileName(new Date(2026, 10, 1, 0, 0)));
});

test('only the newest backups are kept, and other files are left alone', () => {
  const names = ['heartmap-backup-2026-12-03-0900.json', 'notes.txt', 'heartmap-backup-2026-12-01-0900.json',
    'heartmap-backup-2026-12-02-0900.json', 'heartmap-2026-12-01.json'];
  assert.deepEqual(B.toPrune(names, 2), ['heartmap-backup-2026-12-01-0900.json']);
  assert.deepEqual(B.toPrune(names, 5), []);
});

test('settings are saved on this device', () => {
  B.saveSettings({ every: 'weekly', keep: 5 });
  assert.equal(B.settings().every, 'weekly');
  assert.equal(B.settings().keep, 5);
  assert.equal(B.settings().last, 0);
});
