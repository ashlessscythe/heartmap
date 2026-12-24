// What the iPhone Home Screen widgets show (public/js/widget.js): the countdown, On this day, and what stays out.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const W = await import('../public/js/widget.js');

const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
const people = byId([{ id: 'me' }, { id: 'them' }]);
const from = '2026-12-23', now = new Date(2026, 11, 23, 12).getTime();
const plan = (moments, photos = [], opts = {}) => W.plan({ meId: 'me', people, moments: byId(moments), photos: byId(photos) }, { from, now, ...opts });
const m = (id, starts_at, kind = 'date', more = {}) => ({ id, title: `T ${id}`, starts_at, kind, ...more });

test('counts down to the next plan, day by day, then moves on to the one after', () => {
  const p = plan([m('b', '2027-01-04', 'plan'), m('a', '2026-12-25T19:00', 'plan'), m('off', '2026-12-24', 'plan', { postponed: true })]);
  assert.deepEqual([p['2026-12-23'].next.id, p['2026-12-23'].next.big, p['2026-12-23'].next.unit], ['a', '2', 'days']);
  assert.equal(p['2026-12-24'].next.big, 'Tomorrow');
  assert.equal(p['2026-12-25'].next.big, 'Today');
  assert.deepEqual([p['2026-12-26'].next.id, p['2026-12-26'].next.big], ['b', '9']);
  assert.equal(p['2027-01-05'].next, undefined);
  assert.equal(p['2026-12-23'].next.eyebrow, 'Next together');
  assert.equal(Object.keys(p).length, W.DAYS);
});

test('today: something logged earlier today is not coming up', () => {
  assert.equal(plan([m('a', '2026-12-23')])[from].next, undefined);
  assert.equal(plan([m('a', '2026-12-23T09:00')])[from].next, undefined);
  assert.equal(plan([m('a', '2026-12-23T19:00')])[from].next.id, 'a');
});

test('an anniversary counts when it comes before the next plan', () => {
  const p = plan([m('y', '2023-12-30', 'milestone', { yearly: true }), m('b', '2027-01-04', 'plan')]);
  assert.deepEqual([p[from].next.id, p[from].next.eyebrow, p[from].next.big, p[from].next.title], ['y', 'Anniversary', '7', '3 years since T y']);
  assert.equal(p['2026-12-31'].next.id, 'b');
  assert.equal(p['2026-12-30'].memory.when, '3 years ago');
});

test('on this day, the one with a photo first; otherwise a memory with a photo; photos only for the first days', () => {
  const moments = [m('x', '2024-12-23'), m('y', '2025-12-23'), m('z', '2025-06-01')];
  const p = plan(moments, [{ id: 'px', moment_id: 'x' }, { id: 'pz2', moment_id: 'z', pos: 1 }, { id: 'pz', moment_id: 'z', pos: 0 }]);
  assert.deepEqual([p[from].memory.id, p[from].memory.eyebrow, p[from].memory.when, p[from].memory.photo], ['x', 'On this day', '2 years ago', 'px']);
  assert.equal(p['2026-12-24'].memory.eyebrow, 'A memory');
  assert.ok(Object.values(p).some((d) => d.memory.photo === 'pz'), 'the cover, not the other one');
  assert.ok(!JSON.stringify(p).includes('pz2'));
  assert.equal(Object.values(p)[W.PHOTO_DAYS].memory.photo, null);
  assert.equal(plan([m('q', '2025-06-01')])[from].memory, undefined);
});

test('hidden, limited, locked and deleted moments never reach a widget, nor hidden photos', () => {
  for (const flag of ['discreet', 'private', 'parents', 'mine', 'locked', 'deleted']) {
    const p = plan([m('a', '2026-12-25', 'plan', { [flag]: true }), m('x', '2024-12-23', 'date', { [flag]: true }), m('y', '2020-12-26', 'milestone', { yearly: true, [flag]: true })], [{ id: 'px', moment_id: 'x' }]);
    assert.ok(Object.values(p).every((d) => !d.next && !d.memory), flag);
  }
  const p = plan([m('x', '2024-12-23')], [{ id: 'px', moment_id: 'x', discreet: true }]);
  assert.equal(p[from].memory.photo, null);
});

test('without titles and photos, nothing that says what it was is handed over', () => {
  const p = plan([m('a', '2026-12-25T19:00', 'plan'), m('x', '2024-12-23'), m('z', '2025-06-01'), m('y', '2020-12-24', 'milestone', { yearly: true })], [{ id: 'px', moment_id: 'x' }, { id: 'pz', moment_id: 'z' }], { words: false });
  const s = JSON.stringify(p);
  assert.ok(!/T [axyz]|px|pz|7:00|19:00/.test(s), s.slice(0, 300));
  assert.equal(p[from].next.big, 'Tomorrow');
  assert.equal(p[from].memory.when, '2 years ago');
  assert.equal(p['2026-12-27'].memory, undefined);
});

test('titles show by default, but not once the app is locked, unless switched on; switching the lock off forgets that', () => {
  assert.equal(W.wordsOn(), true);
  mem.set('heartmap-lock', JSON.stringify({ salt: 's', iter: 1, hash: 'x' }));
  assert.equal(W.wordsOn(), false);
  W.setWords(true);
  assert.equal(W.wordsOn(), true);
  mem.delete('heartmap-lock'); W.lockChanged();
  mem.set('heartmap-lock', JSON.stringify({ salt: 's', iter: 1, hash: 'x' }));
  assert.equal(W.wordsOn(), false);
  mem.clear();
  W.setWords(false);
  assert.equal(W.wordsOn(), false);
  mem.clear();
});
