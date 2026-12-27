// Heartmap's JSON format, shared by import and export (an export is always a valid import file).
// Pure functions: no D1, no fetch. The browser never runs this; the worker checks files and builds the preview.

import { autoTitle } from '../public/js/rich.js';

export const FORMAT_VERSION = 1;
export const KINDS = ['date', 'happening', 'journal', 'trip', 'milestone', 'plan'];
export const STICKERS = ['heart', 'star', 'laugh', 'cozy', 'spicy', 'sparkle', 'flower', 'coffee'];
export const MAX_MOMENTS = 2000;
export const MAX_NOTES = 500;
export const LIMITS = { title: 120, place: 160, note: 20000, name: 40, noteLabel: 60, noteBody: 1000, relation: 24 };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : null);
export const normName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
export const normPlace = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** "photos/IMG_0012.JPG" or "IMG_0012.jpg" → "img_0012.jpg": how files in an import are matched (folders and case ignored). */
export function fileName(s) {
  const base = String(s || '').split(/[\\/]/).pop().trim().toLowerCase();
  return /^[^\u0000-\u001f]{1,120}\.(jpe?g|png|gif|webp|heic|heif|avif|mp4|mov|m4v|webm)$/.test(base) ? base : null;
}

export function validDate(s) {
  if (!DATE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Checks one parsed file. Returns { people, moments, errors, warnings } where moments are clean rows
 * ({ date, time, endDate, kind, title, place, lat, lng, with: [names], note, sticker, favorite, photos: [urls] })
 * and errors are { row, field, msg } (row is the index in moments[], or null for the file itself).
 * Rows with errors are left out; the rest can still be imported.
 */
export function checkFile(data) {
  const errors = [], warnings = [], people = [], moments = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { people, moments, errors: [{ row: null, field: 'file', msg: 'The file must be one JSON object, starting with {.' }], warnings };
  }
  if (data.version !== FORMAT_VERSION) {
    errors.push({ row: null, field: 'version', msg: `version must be ${FORMAT_VERSION}.` });
    return { people, moments, errors, warnings };
  }
  const seen = new Set();
  for (const p of Array.isArray(data.people) ? data.people : []) {
    const name = str(p?.name);
    if (!name) { warnings.push({ row: null, field: 'people', msg: 'A person without a name was skipped.' }); continue; }
    if (seen.has(normName(name))) continue;
    seen.add(normName(name));
    people.push({ name: name.slice(0, LIMITS.name), color: /^#[0-9a-fA-F]{6}$/.test(p.color || '') ? p.color : null });
  }
  const notes = checkNotes(data, warnings);
  // A file may hold only little things or gift ideas.
  const list = Array.isArray(data.moments) ? data.moments : data.moments == null && notes.length ? [] : null;
  if (!list) { errors.push({ row: null, field: 'moments', msg: 'moments must be a list.' }); return { people, moments, notes, errors, warnings }; }
  if (list.length > MAX_MOMENTS) errors.push({ row: null, field: 'moments', msg: `Only the first ${MAX_MOMENTS} moments are read.` });
  list.slice(0, MAX_MOMENTS).forEach((m, row) => {
    const bad = (field, msg) => errors.push({ row, field, msg });
    if (!m || typeof m !== 'object') return bad('moment', 'Each moment must be an object.');
    const date = str(m.date);
    if (!date || !validDate(date)) return bad('date', 'date must be a real day written YYYY-MM-DD.');
    const kind = str(m.kind) || 'date';
    if (!KINDS.includes(kind)) return bad('kind', `kind must be one of ${KINDS.join(', ')}.`);
    // A journal entry can do without a title: its first words stand in.
    const title = str(m.title) || (kind === 'journal' ? autoTitle(str(m.note)) : '');
    if (!title) return bad('title', kind === 'journal' ? 'A journal entry needs a note (what you wrote) or a title.' : 'title is required.');
    const time = str(m.time);
    if (time && !TIME.test(time)) return bad('time', 'time must be HH:MM (24-hour) or left out.');
    const endDate = str(m.end_date);
    if (endDate && (!validDate(endDate) || endDate < date)) return bad('end_date', 'end_date must be YYYY-MM-DD, on or after date.');
    let lat = m.lat ?? null, lng = m.lng ?? null;
    if (lat != null || lng != null) {
      if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        warnings.push({ row, field: 'lat', msg: 'lat/lng were not valid numbers and were dropped.' });
        lat = lng = null;
      }
    }
    const withNames = (Array.isArray(m.with) ? m.with : []).map(str).filter(Boolean).map((n) => n.slice(0, LIMITS.name));
    // A photo is a link (https only) or the name of a file sent along with the JSON (a zip, or picked together).
    const photos = [], files = [];
    for (const u of (Array.isArray(m.photos) ? m.photos : []).map(str).filter(Boolean)) {
      let url = null;
      try { url = new URL(u); } catch { /* not a link */ }
      if (url?.protocol === 'https:') photos.push(u);
      else if (!url && fileName(u)) files.push(fileName(u));
      else warnings.push({ row, field: 'photos', msg: `Left out "${u.slice(0, 60)}": only https links or file names.` });
    }
    const sticker = STICKERS.includes(m.sticker) ? m.sticker : null;
    moments.push({
      row, date, time: time || null, endDate: endDate || null, kind, title: title.slice(0, LIMITS.title),
      place: (str(m.place) || '').slice(0, LIMITS.place) || null, lat, lng, with: withNames,
      note: (str(m.note) || '').slice(0, LIMITS.note) || null, sticker, favorite: m.favorite === true, photos: photos.slice(0, 20), files: [...new Set(files)].slice(0, 20),
      // Milestones repeat each year unless the file says "yearly": false.
      yearly: kind === 'milestone' && m.yearly !== false,
      // Journal entries are only for whoever imports them unless the file says who else may see them.
      ...who(m, kind),
      discreet: m.hide_when_presenting === true,
      postponed: kind === 'plan' && m.postponed === true,
    });
  });
  return { people, moments, notes, errors, warnings };
}

/** Who can see a moment: "only_me", "parents_only" or "private" (only who was there); everyone when none is true. */
function who(m, kind) {
  const parents = m.parents_only === true, there = m.private === true;
  const mine = m.only_me === true || (kind === 'journal' && m.only_me !== false && !parents && !there);
  return { mine, parents: parents && !mine, private: there && !parents && !mine };
}

/** little_things [{ about, label, text }] and gift_ideas [{ for, text, given }] to { kind, name, label, body, done }. */
function checkNotes(data, warnings) {
  const out = [];
  const read = (key, kind, nameKey) => {
    const list = data[key];
    if (list == null) return;
    if (!Array.isArray(list)) { warnings.push({ row: null, field: key, msg: `${key} must be a list; it was left out.` }); return; }
    let skipped = 0;
    for (const n of list.slice(0, MAX_NOTES)) {
      const name = str(n?.[nameKey]), body = str(n?.text);
      if (!name || !body) { skipped++; continue; }
      out.push({ kind, name: name.slice(0, LIMITS.name), label: kind === 'thing' ? (str(n.label) || '').slice(0, LIMITS.noteLabel) || null : null,
        body: body.slice(0, LIMITS.noteBody), done: kind === 'gift' && n.given === true });
    }
    if (skipped) warnings.push({ row: null, field: key, msg: `${skipped} in ${key} had no "${nameKey}" or "text" and were left out.` });
  };
  read('little_things', 'thing', 'about');
  read('gift_ideas', 'gift', 'for');
  return out;
}
/** Same note about the same person = already there. */
export const noteKey = (kind, about, body) => [kind, about, normName(body)].join('|');

/** Same date, same place and the same people = the same moment. `withIds` must be sorted person ids. A day can have
 *  several journal entries, so those (`m.kind`) are the same only if they say the same. */
export const dedupeKey = (date, place, withIds, m = null) =>
  [date, normPlace(place), withIds.join(','), ...(m?.kind === 'journal' ? ['journal', normName(m.title), normName(m.note)] : [])].join('|');

/**
 * Matches names in the file to people in the space (case-insensitive). Returns { byName: Map(norm -> person id),
 * unmatched: [names] }. Unmatched names are not created; those moments keep the people that did match.
 */
export function matchPeople(names, spacePeople) {
  const byName = new Map(), unmatched = [];
  const known = new Map(spacePeople.map((p) => [normName(p.display_name), p.id]));
  for (const n of names) {
    const k = normName(n);
    if (byName.has(k)) continue;
    if (known.has(k)) byName.set(k, known.get(k));
    else if (!unmatched.some((u) => normName(u) === k)) unmatched.push(n);
  }
  return { byName, unmatched };
}

/**
 * Builds the import plan: which moments are new, which are duplicates, and which places have no pin yet.
 * `existingKeys` is a Set of dedupeKey()s already in the space.
 */
export function planImport(checked, spacePeople, existingKeys, existingNotes = new Set(), meId = null) {
  const notes = checked.notes || [];
  const allNames = [...checked.people.map((p) => p.name), ...checked.moments.flatMap((m) => m.with), ...notes.map((n) => n.name)];
  const { byName, unmatched } = matchPeople(allNames, spacePeople);
  const add = [], duplicates = [];
  const keys = new Set(existingKeys);
  for (const m of checked.moments) {
    const withIds = [...new Set(m.with.map((n) => byName.get(normName(n))).filter(Boolean))].sort();
    const key = dedupeKey(m.date, m.place, withIds, m);
    if (keys.has(key)) { duplicates.push(m); continue; }
    keys.add(key);
    add.push({ ...m, withIds });
  }
  const toGeocode = [...new Set(add.filter((m) => m.place && m.lat == null).map((m) => m.place))];
  // Little things and gift ideas go to people already in the space; a gift idea can't be about yourself.
  const addNotes = [], seenNotes = new Set(existingNotes);
  let noteDuplicates = 0;
  for (const n of notes) {
    const about = byName.get(normName(n.name));
    if (!about || (n.kind === 'gift' && about === meId)) continue;
    const key = noteKey(n.kind, about, n.body);
    if (seenNotes.has(key)) { noteDuplicates++; continue; }
    seenNotes.add(key);
    addNotes.push({ ...n, about });
  }
  return {
    add, duplicates, toGeocode, addNotes, noteDuplicates,
    matched: [...byName.entries()].map(([name, id]) => ({ name, id })),
    unmatched,
  };
}

/** The file name a stored photo has inside a backup zip. */
export const photoFile = (id, video = false) => `photos/${id}.${video ? 'mp4' : 'jpg'}`;

/**
 * Rows from D1 (moments with a `with_ids` comma list, people, photos) to the file format. Photos are their https links;
 * with `files`, photos stored in Heartmap are listed by file name too (photoFile), for a zip that carries them.
 */
export function toExport({ space, people, moments, photos, comments = [], notes = [], posts = [] }, { files = false } = {}) {
  const nameOf = new Map(people.map((p) => [p.id, p.display_name]));
  const photosOf = new Map(), pictureOf = new Map();
  for (const ph of photos) {
    if (ph.person_id) { if (files && ph.r2_key) pictureOf.set(ph.person_id, photoFile(ph.id)); continue; }
    const ref = ph.url || (files && ph.r2_key && ph.id ? photoFile(ph.id, !!ph.video) : null);
    if (ref && ph.post_id) (photosOf.get(ph.post_id) || photosOf.set(ph.post_id, []).get(ph.post_id)).push(ref);
    if (ref && ph.moment_id) (photosOf.get(ph.moment_id) || photosOf.set(ph.moment_id, []).get(ph.moment_id)).push(ref);
  }
  const commentById = new Map(comments.map((c) => [c.id, c]));
  const said = (c) => ({ by: nameOf.get(c.person_id) || 'Someone', at: new Date(c.created_at).toISOString() });
  // A reply says whose comment it answers, and when that was written.
  const commentOut = (c) => ({ ...said(c), text: c.body, ...(commentById.has(c.parent_id) && { reply_to: said(commentById.get(c.parent_id)) }) });
  return {
    version: FORMAT_VERSION,
    app: 'heartmap',
    exported_at: new Date().toISOString(),
    space: { name: space.name, shape: space.shape },
    people: people.map((p) => ({ name: p.display_name, color: p.color, ...(p.relation && { relation: p.relation }),
      ...(p.birthday && { birthday: p.birth_year ? `${p.birth_year}-${p.birthday}` : p.birthday }),
      ...(pictureOf.has(p.id) && { picture: pictureOf.get(p.id) }) })), // not read back by import: people set their own
    moments: moments.map((m) => {
      const [date, time] = m.starts_at.split('T');
      const o = { date };
      if (time) o.time = time;
      if (m.ends_at) o.end_date = m.ends_at;
      Object.assign(o, { kind: m.kind, title: m.title });
      if (m.place_name) o.place = m.place_name;
      if (m.lat != null) { o.lat = m.lat; o.lng = m.lng; }
      const w = (m.with_ids || '').split(',').filter(Boolean).map((id) => nameOf.get(id)).filter(Boolean);
      if (w.length) o.with = w;
      if (m.note) o.note = m.note;
      if (m.sticker) o.sticker = m.sticker;
      if (m.favorite) o.favorite = true;
      if (m.kind === 'milestone' && !m.yearly) o.yearly = false;
      if (m.private) o.private = true;
      if (m.parents) o.parents_only = true;
      if (m.mine) o.only_me = true;
      else if (m.kind === 'journal' && !m.private && !m.parents) o.only_me = false;
      if (m.discreet) o.hide_when_presenting = true;
      if (m.postponed) o.postponed = true;
      if (photosOf.get(m.id)) o.photos = photosOf.get(m.id);
      const cs = comments.filter((c) => c.moment_id === m.id);
      if (cs.length) o.comments = cs.map(commentOut);
      return o;
    }),
    // Not read back by import: the wall, oldest first.
    ...(posts.length && { wall: posts.map((p) => ({ by: nameOf.get(p.person_id) || 'Someone', at: new Date(p.created_at).toISOString(),
      ...(p.kind === 'answer' && { question: p.q, day: p.day }), ...(p.body && { text: p.body }), ...(photosOf.get(p.id) && { photos: photosOf.get(p.id) }),
      ...(comments.some((c) => c.post_id === p.id) && { comments: comments.filter((c) => c.post_id === p.id).map(commentOut) }) })) }),
    // Not read back by import: little things about each person, and your own gift ideas (nobody else's are in here).
    little_things: notes.filter((n) => n.kind === 'thing' && nameOf.has(n.about))
      .map((n) => ({ about: nameOf.get(n.about), ...(n.label && { label: n.label }), text: n.body })),
    gift_ideas: notes.filter((n) => n.kind === 'gift' && nameOf.has(n.about))
      .map((n) => ({ for: nameOf.get(n.about), text: n.body, ...(n.done && { given: true }) })),
  };
}
