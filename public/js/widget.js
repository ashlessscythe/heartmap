// The iPhone Home Screen widgets (native/ios/App/Widgets): a countdown to what's next, and "On this day". A widget
// can't open the app's data, so the app works out what each of the coming days should say and leaves that, with a few
// small photos, in the part of the iOS Keychain the two share (WidgetPlugin.swift). It stays on this iPhone.
//
// A Home Screen is easy to look at over someone's shoulder, so some things are never handed over, whoever the phone
// belongs to: anything marked to hide when presenting, moments only some people can see ("only who was there",
// "Parents only"), and what this phone can't read. With an app lock on, titles and photos stay out too unless the
// person switches them on under Us.

import * as S from './store.js';
import { today, dayOf, timeOf, startMs, fmtDay, fmtTime, parseDay, ymd, daysBetween, nextAnniversary, yearsLabel } from './util.js';
import { lockActive } from './lock.js';
import { lookOf } from './look.js';

/** How many days ahead are worked out, and how many of those get a photo, in case the app isn't opened for a while. */
export const DAYS = 45, PHOTO_DAYS = 7;
const WORDS = 'heartmap-widget-words';

const native = () => globalThis.HeartmapNative?.widget;
export const available = () => !!native();
/** Titles and photos show, unless the app is locked and nobody said otherwise. */
export const wordsOn = () => { const v = localStorage.getItem(WORDS); return v ? v === '1' : !lockActive(); };
export function setWords(on) {
  if (on === !lockActive()) localStorage.removeItem(WORDS); else localStorage.setItem(WORDS, on ? '1' : '0');
  refreshSoon(0);
}

/** A lock was turned on or off. Without one, titles show anyway: an earlier "show them" isn't kept for the next lock. */
export function lockChanged() {
  if (!lockActive() && localStorage.getItem(WORDS) === '1') localStorage.removeItem(WORDS);
  refreshSoon(0);
}

const addDays = (day, n) => { const d = parseDay(day); d.setDate(d.getDate() + n); return ymd(d); };
const canShow = (m) => m && !m.deleted && !m.discreet && !m.private && !m.parents && !m.mine && !m.locked;

/**
 * What one space's widgets say on each of the coming days: { 'YYYY-MM-DD': { next, memory } }, either one missing when
 * there is nothing to show. `data` is a space as the app keeps it: { meId, people, moments, photos }.
 */
export function plan(data, { words = true, from = today(), now = Date.now(), days = DAYS } = {}) {
  const all = Object.values(data.moments || {}).filter(canShow).sort((a, b) => startMs(a) - startMs(b));
  const covers = new Map();
  if (words) for (const p of Object.values(data.photos || {})) {
    if (p.deleted || p.discreet || !p.moment_id) continue;
    const c = covers.get(p.moment_id);
    if (!c || (p.pos ?? Infinity) < (c.pos ?? Infinity)) covers.set(p.moment_id, p);
  }
  const alone = !Object.values(data.people || {}).some((p) => p.id !== data.meId && !p.local && !p.deleted && !p.gone);
  // The same rule as Home's "Next together": a plan counts all day, anything else until two hours after it starts.
  const coming = all.filter((m) => !m.postponed && m.kind !== 'journal' && (dayOf(m) > from || (dayOf(m) === from && (m.kind === 'plan' || (timeOf(m) && startMs(m) > now - 2 * 3600e3)))));
  const yearly = all.filter((m) => m.kind === 'milestone' && m.yearly);
  const past = all.filter((m) => m.kind !== 'plan' && dayOf(m) < from).reverse();
  const pool = past.filter((m) => covers.has(m.id));
  const out = {};
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i), entry = {};
    const next = coming.find((m) => dayOf(m) >= day);
    const anniv = yearly.map((m) => ({ m, a: nextAnniversary(m, day) })).filter((x) => x.a).sort((x, y) => x.a.days - y.a.days)[0];
    if (next && !(anniv && anniv.a.day < dayOf(next))) {
      const time = timeOf(next);
      entry.next = { id: next.id, eyebrow: alone ? 'Coming up' : 'Next together', ...count(daysBetween(day, dayOf(next))),
        title: words ? next.title : null, when: `${fmtDay(dayOf(next), { weekday: true })}${time && words ? ` · ${fmtTime(time)}` : ''}` };
    } else if (anniv) {
      entry.next = { id: anniv.m.id, eyebrow: 'Anniversary', ...count(anniv.a.days),
        title: words ? `${yearsLabel(anniv.a.years)} since ${anniv.m.title}` : null, when: fmtDay(anniv.a.day, { weekday: true }) };
    }
    const same = past.filter((m) => dayOf(m).slice(5) === day.slice(5));
    const otd = same.find((m) => covers.has(m.id)) || same[0];
    // Without titles and photos there's nothing to a random memory, so only real "On this day" ones are mentioned.
    const memory = otd || (pool.length ? pool[Math.round(parseDay(day).getTime() / 86400e3) % pool.length] : null);
    if (memory) {
      entry.memory = { id: memory.id, eyebrow: otd ? 'On this day' : 'A memory', title: words ? memory.title : null,
        when: otd ? `${yearsLabel(Number(day.slice(0, 4)) - Number(dayOf(memory).slice(0, 4)))} ago` : fmtDay(dayOf(memory), { year: true }),
        photo: (i < PHOTO_DAYS && covers.get(memory.id)?.id) || null };
    }
    out[day] = entry;
  }
  return out;
}
const count = (n) => (n === 0 ? { big: 'Today', unit: null } : n === 1 ? { big: 'Tomorrow', unit: null } : { big: String(n), unit: 'days' });

/** A space's theme's colours, as Home's own cards use them. */
function colors(space) {
  const probe = Object.assign(document.createElement('i'), { hidden: true });
  probe.dataset.theme = lookOf(space) || 'blush';
  document.documentElement.append(probe);
  const css = getComputedStyle(probe);
  try {
    return Object.fromEntries([['pink', '--pink'], ['pinkInk', '--rose-ink'], ['lav', '--lav'], ['lavInk', '--lav-ink'], ['ink', '--ink'], ['heart', '--rose']].map(([k, v]) => [k, css.getPropertyValue(v).trim()]));
  } finally { probe.remove(); }
}

// ---------- handing it over ----------

// The spaces that aren't on screen are read from their saved copies, once, until they're opened and may have changed.
const others = new Map();
let timer = null, running = null, again = false, last = null;

async function build() {
  const words = wordsOn(), from = today(), spaces = [], photos = new Map();
  for (const s of S.state.spaces) {
    const here = s.id === S.state.spaceId;
    let days, data;
    if (here) data = S.state;
    else {
      const kept = others.get(s.id);
      if (kept?.from === from && kept.words === words) ({ data, days } = kept);
      else data = await S.kvGet(`space:${s.id}`).catch(() => null);
    }
    days ??= data ? plan(data, { words, from }) : {};
    if (!here) others.set(s.id, { from, words, days, data: data && { photos: data.photos } });
    for (const d of Object.values(days)) if (d.memory?.photo) photos.set(d.memory.photo, { space: s.id, photo: data.photos[d.memory.photo] });
    // `name` is what everyone calls the space; `label`, the person's own name for it, shows only while they edit a widget.
    spaces.push({ id: s.id, name: words ? s.name || 'Our space' : null, label: s.nick || s.name || 'Our space', theme: colors(s.id), days });
  }
  return { photos, json: JSON.stringify({ v: 1, words, current: S.state.spaceId, theme: colors(S.state.spaceId), spaces }) };
}

async function refresh() {
  const w = native();
  if (!w) return;
  if (!S.state.token || !S.state.spaces.length) { last = null; others.clear(); if (!S.state.token) localStorage.removeItem(WORDS); return w.clear(); }
  const { json, photos } = await build();
  if (json === last) return;
  const have = new Set(await w.photos()), add = {};
  let missed = false;
  for (const [id, { space, photo }] of photos) {
    if (have.has(id)) continue;
    try { add[id] = await S.photoData(photo, space); } catch { missed = true; } // offline, or not sent yet: next time
  }
  // Fetching took a while: whoever signed out or left a space meanwhile mustn't find it back on the Home Screen.
  const ids = new Set(S.state.spaces.map((s) => s.id));
  if (!S.state.token || JSON.parse(json).spaces.some((s) => !ids.has(s.id))) { again = true; return; }
  await w.set({ data: json, photos: add, keep: [...photos.keys()] });
  last = missed ? null : json;
}

/** Brings the widgets up to date shortly (changes tend to come in bunches). */
export function refreshSoon(ms = 1500) {
  if (!native()) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (running) { again = true; return; }
    running = refresh().catch((e) => console.error(e)).finally(() => { running = null; if (again) { again = false; refreshSoon(); } });
  }, ms);
}

/** Keeps the widgets in step with the app from here on. Call once, after S.init(). */
export function start() {
  if (!native()) return;
  S.on((type) => {
    if (type === 'switched') others.clear();
    if (['change', 'switched', 'forgot', 'spaces'].includes(type)) refreshSoon();
  });
  document.addEventListener('visibilitychange', () => refreshSoon(document.visibilityState === 'hidden' ? 0 : 1500));
  refreshSoon();
}
