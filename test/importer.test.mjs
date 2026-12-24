import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFile, planImport, dedupeKey, toExport, validDate } from '../src/importer.js';

test('checkFile keeps good rows and explains bad ones', () => {
  const r = checkFile({ version: 1, people: [{ name: 'Riley' }, { name: 'riley' }, {}], moments: [
    { date: '2025-12-12', time: '19:00', kind: 'date', title: 'Ice skating', with: ['Riley'], photos: ['https://x.test/a.jpg', 'http://x.test/b.jpg'] },
    { date: '2025-02-29', title: 'Not a day' },
    { date: '2025-03-01', kind: 'party', title: 'x' },
    { date: '2025-03-01', title: '' },
    { date: '2025-03-01', title: 'Trip', kind: 'trip', end_date: '2025-02-01' },
    { date: '2025-03-02', title: 'Bad pin', lat: 'north', lng: 4 },
  ] });
  assert.equal(r.people.length, 1);
  assert.equal(r.moments.length, 2);
  assert.deepEqual(r.moments[0].photos, ['https://x.test/a.jpg']);
  assert.equal(r.moments[1].lat, null);
  assert.deepEqual(r.errors.map((e) => e.field), ['date', 'kind', 'title', 'end_date']);
  assert.equal(checkFile([]).errors[0].field, 'file');
  assert.equal(checkFile({ version: 2, moments: [] }).errors[0].field, 'version');
  assert.equal(validDate('2024-02-29'), true);
});

test('planImport matches names, skips duplicates inside the file and against the space', () => {
  const people = [{ id: 'p1', display_name: 'Yael' }, { id: 'p2', display_name: 'Riley' }];
  const checked = checkFile({ version: 1, moments: [
    { date: '2025-01-01', title: 'A', place: 'Menya Ramen', with: ['riley', 'YAEL'] },
    { date: '2025-01-01', title: 'A again', place: 'menya  ramen!', with: ['Yael', 'Riley'] },
    { date: '2025-01-02', title: 'B', place: 'Park', with: ['Sam'] },
  ] });
  const existing = new Set([dedupeKey('2025-01-02', 'park', [])]);
  const plan = planImport(checked, people, existing);
  assert.equal(plan.add.length, 1);
  assert.deepEqual(plan.add[0].withIds, ['p1', 'p2']);
  assert.equal(plan.duplicates.length, 2);
  assert.deepEqual(plan.unmatched, ['Sam']);
  assert.deepEqual(plan.toGeocode, ['Menya Ramen']);
});

test('toExport writes the import format', () => {
  const out = toExport({
    space: { name: 'Us', shape: 'two' }, people: [{ id: 'p1', display_name: 'Yael', color: '#F29A5B' }],
    moments: [{ id: 'm1', kind: 'trip', title: 'Lisbon', starts_at: '2026-05-01', ends_at: '2026-05-06', place_name: 'Lisbon', lat: 38.7, lng: -9.1, with_ids: 'p1', favorite: 1 }],
    photos: [{ moment_id: 'm1', url: 'https://x.test/a.jpg' }],
  });
  assert.deepEqual(out.moments[0], { date: '2026-05-01', end_date: '2026-05-06', kind: 'trip', title: 'Lisbon', place: 'Lisbon', lat: 38.7, lng: -9.1, with: ['Yael'], favorite: true, photos: ['https://x.test/a.jpg'] });
  assert.equal(checkFile(out).errors.length, 0);
});

test('import: milestones repeat yearly unless the file says no; export keeps that', async () => {
  const { checkFile, toExport } = await import('../src/importer.js');
  const c = checkFile({ version: 1, people: [], moments: [
    { date: '2020-05-01', kind: 'milestone', title: 'First date' },
    { date: '2021-05-01', kind: 'milestone', title: 'Graduated', yearly: false },
    { date: '2021-05-02', kind: 'date', title: 'Skating', yearly: true },
  ] });
  assert.deepEqual(c.moments.map((m) => m.yearly), [true, false, false]);
  const out = toExport({ space: { name: 'x', shape: 'two' }, people: [], photos: [], moments: [
    { id: '1', kind: 'milestone', title: 'A', starts_at: '2020-01-01', yearly: 1 },
    { id: '2', kind: 'milestone', title: 'B', starts_at: '2020-01-01', yearly: 0 },
  ] });
  assert.deepEqual(out.moments.map((m) => m.yearly), [undefined, false]);
});

test('import: photos can be file names sent with the JSON; folders and case are ignored', async () => {
  const { fileName } = await import('../src/importer.js');
  assert.equal(fileName('photos/IMG_0012.JPG'), 'img_0012.jpg');
  assert.equal(fileName('notes.txt'), null);
  const c = checkFile({ version: 1, people: [], moments: [
    { date: '2024-01-01', kind: 'date', title: 'A', photos: ['IMG_1.jpg', 'trip/img_1.JPG', 'https://x.test/a.jpg', 'ftp://x/y.jpg', 'notes.txt'] },
  ] });
  assert.deepEqual(c.moments[0].files, ['img_1.jpg']);
  assert.deepEqual(c.moments[0].photos, ['https://x.test/a.jpg']);
  assert.equal(c.warnings.filter((w) => w.field === 'photos').length, 2);
});

test('journal entries: long notes, no title needed, the example in the template imports', async () => {
  const { readFileSync } = await import('node:fs');
  const long = 'word '.repeat(3000).trim();
  const r = checkFile({ version: 1, moments: [
    { date: '2026-01-01', kind: 'journal', note: long }, { date: '2026-01-01', kind: 'journal' },
    { date: '2026-01-01', kind: 'journal', title: 'T', parents_only: true }, { date: '2026-01-01', kind: 'date', title: 'T', only_me: true, private: true }] });
  assert.equal(r.moments[0].note, long);
  assert.deepEqual(r.errors.map((e) => e.row), [1]);
  assert.deepEqual(r.moments.map((m) => [m.mine, m.parents, m.private]), [[true, false, false], [false, true, false], [true, false, false]]);
  const md = readFileSync(new URL('../public/import-template.md', import.meta.url), 'utf8');
  const ex = checkFile(JSON.parse(md.match(/```json\n([\s\S]*?)```/)[1]));
  assert.deepEqual([ex.errors.length, ex.moments.filter((m) => m.kind === 'journal').length], [0, 1]);
});

test('journal entries: formatting goes through import and export untouched, and stays out of the title', () => {
  const note = '## A **good** day\n- one\n- *two*\n\n> said <u>she</u>';
  const r = checkFile({ version: 1, moments: [{ date: '2026-01-01', kind: 'journal', note }] });
  assert.deepEqual([r.moments[0].title, r.moments[0].note], ['A good day', note]);
  const out = toExport({ space: { name: 'x', shape: 'two' }, people: [], photos: [], moments: [{ id: '1', kind: 'journal', title: 'A good day', note, starts_at: '2026-01-01', mine: 1 }] });
  assert.equal(out.moments[0].note, note);
});
