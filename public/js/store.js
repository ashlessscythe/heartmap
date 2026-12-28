// The app's data: a copy of the space kept in IndexedDB, an outbox of changes made offline, sync with the worker,
// and the live socket that tells this phone when the other one changed something.

import { shrinkPhoto, uid, timezone } from './util.js';
import { PART, ready } from './video.js';
import * as E from './e2e.js';

const DB_NAME = 'heartmap';
let dbp = null;
function idb() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv');
      r.result.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(storeName, mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(storeName, mode);
    const out = fn(t.objectStore(storeName));
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
export const kvGet = (k) => tx('kv', 'readonly', (s) => s.get(k));
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const kvDel = (k) => tx('kv', 'readwrite', (s) => s.delete(k));
const kvDelPrefix = (p) => tx('kv', 'readwrite', (s) => { s.delete(IDBKeyRange.bound(p, `${p}\uffff`)); });
const outboxAll = () => tx('outbox', 'readonly', (s) => s.getAll());
const outboxAdd = (op) => tx('outbox', 'readwrite', (s) => s.add(op));
const outboxDrop = (space) => tx('outbox', 'readwrite', (s) => { s.openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { if (c.value.space === space) c.delete(); c.continue(); } }; });
const outboxDel = (seq) => tx('outbox', 'readwrite', (s) => s.delete(seq));

// ---------- state ----------

// Someone can be in several spaces. `state` holds the one on screen; the others wait in IndexedDB as they were last
// seen (kv 'space:<id>') and catch up when opened. Changes, photos and keys all carry their space, so work that is
// still going when the person switches ends up where it started.
const blank = () => ({
  meId: null, rev: 0, space: null, people: {}, moments: {}, photos: {}, edits: {}, comments: {}, notes: {}, posts: {}, reactions: {}, hides: [], reports: [], links: [], postLinks: [], quiet: false,
  locked: false, hasKey: false, removals: [], requests: [], keyRequests: [], keyRequest: null, kids: [], pictures: [], hiddenPictures: [], view: '', taps: null,
  seen: {}, seenFrom: null, seenNow: 0, seenOut: {},
});
export const state = {
  token: null, account: null, spaces: [], limited: false, apple: null, bell: null, spaceId: null, ...blank(),
  pending: 0, online: navigator.onLine, syncing: false, loaded: false,
};
// What the copy on this device holds. A phone that updates the app may have skipped over things its older version
// didn't know (it synced past them), so a copy saved in an older format is fetched again from the start.
const FORMAT = 5;
const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (type, data) => { for (const fn of listeners) try { fn(type, data); } catch (e) { console.error(e); } };

/** A saved copy, ready to put in state. What's in it shows at once; an older format syncs from the start. */
function fromSaved(saved) {
  if (!saved) return null;
  const { format, ...rest } = saved;
  return format === FORMAT ? rest : { ...rest, rev: 0 };
}
let saveTimer = null;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(persistNow, 150); }
function persistNow() {
  clearTimeout(saveTimer);
  const { token, account, spaces, limited, apple, spaceId, meId, rev, space, people, moments, photos, edits, comments, notes, posts, reactions, hides, reports, links, postLinks, quiet, locked, kids, pictures, hiddenPictures, view, taps, bell, seen, seenFrom, seenNow, seenOut } = state;
  const saved = [kvSet('state', { account, spaces, limited, apple, bell, spaceId })];
  if (spaceId) saved.push(kvSet(`space:${spaceId}`, { meId, rev, space, people, moments, photos, edits, comments, notes, posts, reactions, hides, reports, links, postLinks, quiet, locked, kids, pictures, hiddenPictures, view, taps, seen, seenFrom, seenNow, seenOut, format: FORMAT }));
  if (token) saved.push(kvSet('token', token));
  return Promise.all(saved).catch(() => {});
}

/** Everyone in the space now. Someone who left stays in state.people so their moments and comments keep a name. */
export const people = () => Object.values(state.people).filter((p) => !p.deleted && !p.gone);
export const me = () => state.people[state.meId];
/** The real people besides you (not profiles on this phone). */
export const others = () => people().filter((p) => p.id !== state.meId && !p.local);
/** You help run this space: you started it, or whoever did made you an admin. */
export const isAdmin = (id = state.meId) => (state.space?.admins || []).includes(id);
/** Profiles that live on this phone: a solo journal's selves, headmates, companions. */
export const profiles = () => people().filter((p) => p.local && !p.kid);

// ---------- kids ----------

// A kid is someone their parents write about: they have a page, and never use the app themselves.
/** The kids whose page you keep. */
export const myKids = () => (state.kids || []).map((id) => state.people[id]).filter((p) => p && !p.deleted && !p.gone);
export const decidesFor = (id) => (state.kids || []).includes(id);
export const parentsOf = (kid) => (kid?.parents || []).map((id) => state.people[id]).filter((p) => p && !p.deleted && !p.gone);
/** Kids you're named a parent of (also one who has joined since), and the other parents you share them with. */
export const isParent = (id = state.meId) => people().some((k) => k.parents?.includes(id));
export const coparents = () => [...new Set(people().filter((k) => k.parents?.includes(state.meId)).flatMap((k) => k.parents))]
  .filter((id) => id !== state.meId).map((id) => state.people[id]).filter((p) => p && !p.deleted && !p.gone);
/** Someone to share with: other people with (or getting) a phone. A wall with something on it already stays, too. */
export const hasCompany = () => others().length > 0 || Object.values(state.posts || {}).some((p) => !p.deleted);
export async function kidPost(id, what, body) { await api('POST', `/api/spaces/${state.spaceId}/people/${id}/${what}`, body); await sync(); }
export async function removeKid(id, all) {
  await api('DELETE', `/api/spaces/${state.spaceId}/people/${id}${all ? '?all=1' : ''}`);
  await sync();
}

/** Who is writing on this device: you, or one of the profiles. */
export function actingId() {
  const id = localStorage.getItem(`heartmap-as:${state.spaceId}`);
  return id && state.people[id]?.local && !state.people[id].kid && !state.people[id].deleted ? id : state.meId;
}
export function setActing(id) {
  if (id && id !== state.meId) localStorage.setItem(`heartmap-as:${state.spaceId}`, id);
  else localStorage.removeItem(`heartmap-as:${state.spaceId}`);
  emit('change');
}
/** The other person, in a space of two; null in a circle. */
export const partner = () => (others().length === 1 ? others()[0] : null);
export const isCircle = () => others().length > 1;
// Presentation mode (this device only): moments and photos marked "hide when presenting" disappear everywhere.
export const presenting = () => localStorage.getItem('heartmap-present') === '1';
export function setPresenting(on) { if (on) localStorage.setItem('heartmap-present', '1'); else localStorage.removeItem('heartmap-present'); emit('change'); }
// "Only me" moments too, and those are also out of view for a profile sharing this phone.
const shown = (m) => m && !m.deleted && !((m.discreet || m.mine) && presenting()) && !(m.mine && m.written_by !== actingId());
const photoShown = (p) => !p.deleted && !(p.discreet && presenting()) && shown(state.moments[p.moment_id]);
export const moments = () => Object.values(state.moments).filter(shown);
export const isShown = shown;
/** A moment's photos in their order: any someone arranged first (the first is the cover), then the rest as added. */
export const photosOf = (mid) => Object.values(state.photos).filter((p) => p.moment_id === mid && photoShown(p)).sort((a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity));
export const editsOf = (mid) => Object.values(state.edits || {}).filter((e) => e.moment_id === mid).sort((a, b) => a.at - b.at);
export const commentsOf = (mid) => Object.values(state.comments || {}).filter((c) => !c.deleted && c.moment_id === mid && !isHidden(c.person_id)).sort((a, b) => a.created_at - b.created_at);
/** Notes about a person, oldest first: kind 'thing' (shared) or 'gift' (yours alone). */
export const notesAbout = (pid, kind) => Object.values(state.notes || {}).filter((n) => !n.deleted && n.about === pid && n.kind === kind)
  .sort((a, b) => a.created_at - b.created_at);

// ---------- the wall ----------

/** You chose not to see this person's posts and comments. */
export const isHidden = (pid) => (state.hides || []).some((h) => h.kind === 'person' && h.target === pid);
const reportedByMe = (id) => (state.hides || []).some((h) => h.kind !== 'person' && h.target === id);
/** Someone who runs the space still sees what was reported, to decide. */
export const reportsOn = (id) => (state.reports || []).find((r) => r.target === id)?.n || 0;
const postShown = (p) => p && !p.deleted && !presenting() && (reportsOn(p.id) || (!isHidden(p.person_id) && !reportedByMe(p.id)));
/** Everything on the wall, newest first: posts and answers to the question of the day. */
export const posts = () => Object.values(state.posts || {}).filter(postShown).sort((a, b) => b.created_at - a.created_at);
export const isPostShown = postShown;
export const photosOfPost = (id) => Object.values(state.photos).filter((p) => p.post_id === id && !p.deleted && !presenting()).sort((a, b) => (a.at || a.rev || Infinity) - (b.at || b.rev || Infinity));
export const commentsOfPost = (id) => Object.values(state.comments || {}).filter((c) => !c.deleted && c.post_id === id && (reportsOn(c.id) || (!isHidden(c.person_id) && !reportedByMe(c.id)))).sort((a, b) => a.created_at - b.created_at);
export const reactionsOn = (target) => Object.values(state.reactions || {}).filter((r) => !r.deleted && r.target === target && !isHidden(r.person));
/** Where journal entries being written in a space are kept (journal.js). */
export const draftsOf = (space) => `heartmap-draft:${space}:`;
// What this device has seen of each wall, by the server's clock.
const wallKey = (id = state.spaceId) => `heartmap-wall:${id}`;
export const wallSeen = () => Number(localStorage.getItem(wallKey())) || 0;
const wallNewest = () => { let at = 0; for (const n of allNews().values()) if (n.on !== 'moment' && n.at > at) at = n.at; return at; };
/** Something came to the wall since it was last open here, and you haven't seen it on another device either. */
export const wallNews = () => wallNewest() > wallSeen();
export function markWallSeen() { const at = wallNewest(); if (at > wallSeen() && document.visibilityState === 'visible') localStorage.setItem(wallKey(), String(at)); }

// ---------- what you haven't seen yet ----------

// Something others wrote stands out until you open it; a new comment brings it back. It is kept per person, so what you
// open on one device settles down on the others. Nobody else is ever told.
const theirs = (pid) => pid !== state.meId && pid !== actingId();
let newsNow = null;
/** What's new to you, by post, moment or 'q:<day>': { on: 'post' | 'question' | 'moment', what: 'new' | 'comment' | 'photo' | 'video', by, at }. */
export function allNews() {
  if (newsNow) return newsNow;
  const out = new Map(), seen = state.seen || {};
  const add = (target, on, what, by, at) => {
    if (!theirs(by) || !(at > (seen[target] ?? state.seenFrom ?? Infinity))) return;
    const n = out.get(target);
    if (!n) out.set(target, { on, what, by, at });
    else if (n.what === 'new') n.at = Math.max(n.at, at);
    else if (what === 'new' || at > n.at) out.set(target, { on, what, by, at: Math.max(n.at, at) });
  };
  for (const p of Object.values(state.posts || {})) if (!p.pending && postShown(p)) add(p.kind === 'answer' ? `q:${p.day}` : p.id, p.kind === 'answer' ? 'question' : 'post', 'new', p.person_id, p.created_at);
  for (const e of Object.values(state.edits || {})) {
    const what = e.action === 'created' || (e.changes?.mine && !e.changes.mine[1]) ? 'new' : e.action === 'photo_added' ? (e.changes?.video ? 'video' : 'photo') : null;
    if (what && shown(state.moments[e.moment_id])) add(e.moment_id, 'moment', what, e.person_id, e.at);
  }
  for (const c of Object.values(state.comments || {})) {
    if (c.deleted || c.pending || isHidden(c.person_id) || reportedByMe(c.id)) continue;
    if (c.post_id ? postShown(state.posts[c.post_id]) : shown(state.moments[c.moment_id])) add(c.post_id || c.moment_id, c.post_id ? 'post' : 'moment', 'comment', c.person_id, c.created_at);
  }
  newsNow = out;
  queueMicrotask(() => { newsNow = null; }); // one drawing of the screen asks many times
  return out;
}
export const newsOn = (target) => allNews().get(target) || null;
/** You looked at these (ids, or 'q:<day>'). True if any of them stood out until now. */
export function markSeen(targets) {
  if (document.visibilityState !== 'visible') return false;
  const news = targets.map((t) => [t, newsOn(t)]).filter(([, n]) => n);
  if (!news.length) return false;
  setSeen(news.map(([t, n]) => [t, n.at]));
  return true;
}
/** Leaves something standing out, to come back to. */
export const keepAsNew = (target) => setSeen([[target, 0]]);
function setSeen(list) {
  for (const [t, at] of list) { state.seen[t] = at; state.seenOut[t] = at; }
  newsNow = null;
  persist();
  sendSeen();
}
/** Sends what was seen. Not through the outbox: it isn't something being saved, and can wait for the next time. */
let sendingSeen = false;
async function sendSeen() {
  const space = state.spaceId, out = state.seenOut, items = Object.entries(out || {}).slice(0, 200).map(([target, at]) => ({ target, at }));
  if (!items.length || !state.token || !state.online || sendingSeen) return;
  sendingSeen = true;
  let ok = false;
  try {
    await api('PUT', `/api/spaces/${space}/seen`, { items });
    ok = true;
  } catch (e) { ok = e.status >= 400 && e.status < 500 && e.status !== 429; } finally { sendingSeen = false; }
  if (!ok) return;
  for (const i of items) if (out[i.target] === i.at) delete out[i.target];
  if (space === state.spaceId) persist();
  sendSeen();
}
/** Whether seen things are left out of a list ('wall' or 'home'), on this device. */
export const hidesSeen = (list) => localStorage.getItem(`heartmap-hide-seen:${list}`) === '1';
export function setHidesSeen(list, on) { if (on) localStorage.setItem(`heartmap-hide-seen:${list}`, '1'); else localStorage.removeItem(`heartmap-hide-seen:${list}`); }

// ---------- the bell: notifications, read in the app ----------

let bellTimer = null;
export async function fetchBell() {
  clearTimeout(bellTimer); bellTimer = null;
  const token = state.token;
  if (!token) return;
  try {
    const r = await api('GET', '/api/bell');
    r.list = await Promise.all(r.list.map(async (n) => { if (!n.words) return n; const t = await openTap({ ...n, text: n.title, space: n.space_id }); return t.words ? n : { ...n, words: null, title: `${t.text}${t.icon ? ` ${t.icon}` : ''}` }; }));
    if (token !== state.token) return;
    state.bell = { ...r, at: Math.max(r.at || 0, state.bell?.at || 0) };
    persist();
    emit('bell');
  } catch { /* next time */ }
}
const bellSoon = () => { bellTimer ??= setTimeout(fetchBell, 1500); };
/** The last 30 days' notifications, newest first, from the spaces this device opens. */
export const bellList = () => (state.bell?.list || []).filter((n) => !n.space_id || state.spaces.some((s) => s.id === n.space_id));
/** The list as it last came from the server, or null before the first time. */
export const bell = () => state.bell;
export const bellAt = () => state.bell?.at || 0;
/** Something came that you haven't seen in the list (a muted space doesn't count). */
export const bellNews = () => bellList().some((n) => !n.quiet && n.created_at > bellAt());
export function markBellSeen() {
  const at = bellList()[0]?.created_at || 0;
  if (at <= bellAt() || document.visibilityState !== 'visible') return;
  state.bell.at = at;
  persist();
  api('PUT', '/api/bell', { at }).catch(() => {});
}

export const allPhotos = () => Object.values(state.photos).filter(photoShown);

// ---------- API ----------

// In the iPhone app (native/), pages load from capacitor://localhost and the worker is elsewhere.
const API = globalThis.HeartmapNative?.api || '';
const wsBase = () => (API ? API.replace(/^http/, 'ws') : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`);

export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
/** A change to a private space this device has no key for yet: it waits, and other spaces' changes go ahead. */
class NoKeyYet extends ApiError { constructor() { super(0, 'This device needs the key for that private space first. Open it to get the key.'); this.key = true; } }
export async function api(method, path, body, { raw = false, as = null, headers: extra = {}, type = null, cache = undefined } = {}) {
  // x-heartmap-e2e: this app can read private spaces (older ones are shown a placeholder instead of encrypted text).
  const headers = { 'x-heartmap-e2e': '1', ...extra };
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  if (as && as !== state.meId) headers['x-heartmap-as'] = as;
  let payload = body;
  if (type) headers['content-type'] = type; // bytes, sent as they are
  else if (body !== undefined && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  let r;
  try { r = await fetch(API + path, { method, headers, body: payload, ...(cache && { cache }) }); } catch { throw new ApiError(0, 'You seem to be offline.'); }
  if (raw && r.ok) return r;
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) {
    if (r.status === 401 && state.token) emit('signedout');
    throw new ApiError(r.status, data?.error || `Something went wrong (${r.status}).`);
  }
  return data;
}

export async function init() {
  state.token = await kvGet('token').catch(() => null) || null;
  const saved = await kvGet('state').catch(() => null);
  await dropKidCopies();
  if (saved && state.token) {
    // Up to 1.19 the one space was saved in 'state' itself.
    Object.assign(state, saved.spaceId && !saved.people ? fromSaved(await kvGet(`space:${saved.spaceId}`).catch(() => null)) : null, saved.people ? fromSaved(saved) : saved);
    state.meId ??= state.spaces?.find((s) => s.id === state.spaceId)?.me || null;
    state.hasKey = !!(await spaceKey());
    if (!state.spaces.length && state.spaceId) state.spaces = [{ id: state.spaceId, me: state.meId, name: state.space?.name || '', e2e: !!state.space?.e2e }];
  }
  await countPending();
  state.loaded = true;
  addEventListener('online', () => { state.online = true; emit('net'); flush(); sync(); });
  addEventListener('offline', () => { state.online = false; emit('net'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.spaceId) { sync(); connectLive(); fetchTaps(); fetchBell(); if (many()) refreshSpaces(); } });
}

/**
 * Up to 1.23 a phone could be handed to a kid, and kept a copy of the space as they saw it ('space:<id>#<kid>').
 * Those copies go. A change the kid made that never got sent goes out in the parent's name.
 */
async function dropKidCopies() {
  const keys = (await tx('kv', 'readonly', (s) => s.getAllKeys()).catch(() => [])).filter((k) => String(k).startsWith('space:') && String(k).includes('#'));
  if (!keys.length) return;
  const kids = new Set(keys.map((k) => k.split('#')[1]));
  for (const op of await outboxAll()) if (kids.has(op.as)) await tx('outbox', 'readwrite', (s) => s.put({ ...op, as: null, moved: true }));
  for (const k of keys) await kvDel(k);
  for (const k of Object.keys(localStorage)) if (/^heartmap-(theme:|wall:.*#)/.test(k)) localStorage.removeItem(k);
}

async function useAccount({ account, token, same }) {
  if (same) return; // already signed in as this person; this device can just open more now
  if (state.account && state.account !== account) await forgetAll();
  state.token = token; state.account = account;
  await kvSet('token', token);
}
/** Heartmap is for ages 13 and up: whoever signs up has said so on the screen that calls this. */
async function newAccount(ofAge) {
  if (state.token) return;
  await useAccount(await api('POST', '/api/account', { label: deviceLabel(), of_age: ofAge === true }));
  await linkAppleTicket();
}
export async function claimLink(code) {
  await useAccount(await api('POST', '/api/link/claim', { code, label: deviceLabel() }));
  await linkAppleTicket();
  await loadMe();
}
// ---- Sign in with Apple (apple.js has the button and the trip to Apple) ----

// From an Apple Account nobody has linked yet: links it once this device is in. Kept only until the page closes, so it
// can't end up on someone else who signs in here later.
let appleTicket = null;
export const appleWaiting = () => !!appleTicket;
export const dropAppleTicket = () => { appleTicket = null; };
async function linkAppleTicket() {
  const ticket = appleTicket;
  appleTicket = null;
  if (ticket) await api('POST', '/api/apple/link', { ticket }).catch(() => {}); // Us still offers it
}
/** Signs this device in as whoever linked this Apple Account: 'in', or 'unknown' when nobody has. */
export async function appleSignIn(proof) {
  const r = await api('POST', '/api/apple/signin', { ...proof, label: deviceLabel() });
  if (r.unknown) { appleTicket = r.ticket; return 'unknown'; }
  await useAccount(r);
  await loadMe();
  return 'in';
}
export async function linkApple(proof) { state.apple = (await api('POST', '/api/apple/link', proof)).apple; persist(); }
export async function unlinkApple() { await api('DELETE', '/api/apple'); state.apple = null; persist(); }

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser';
  return os;
}

// ---------- several spaces ----------

export const many = () => state.spaces.length > 1;
/** What to call a space: your own name for it if you gave it one, else the one everyone sees. Presenting shows only
 *  that one: a private name isn't for the people you're showing your phone to. */
export const spaceName = (id = state.spaceId) => { const s = state.spaces.find((x) => x.id === id); return (!presenting() && s?.nick) || s?.name || ''; };
export const nickOf = (id = state.spaceId) => state.spaces.find((s) => s.id === id)?.nick || '';
/** Saves the name everyone sees (if it changed) and your own one for the space on screen. */
export async function nameSpace(name, nick) {
  const id = state.spaceId, s = state.spaces.find((x) => x.id === id);
  if (name !== s?.name) { await api('PATCH', `/api/spaces/${id}`, { name }); if (s) s.name = name; if (state.spaceId === id && state.space) state.space.name = name; }
  const r = await api('PUT', `/api/spaces/${id}/nick`, { nick });
  const now = state.spaces.find((x) => x.id === id);
  if (now) now.nick = r.nick;
  persist();
  sync();
}

// When each space was last on screen, by the server's clock: something newer in it is news.
const seenKey = (id) => `heartmap-seen:${id}`;
function markOpened(id = state.spaceId) {
  const s = state.spaces.find((x) => x.id === id);
  if (s?.news_at && document.visibilityState === 'visible') localStorage.setItem(seenKey(id), String(s.news_at));
}
/** Something happened in this space that hasn't been on this screen yet. */
export const hasNews = (id) => id !== state.spaceId && (state.spaces.find((s) => s.id === id)?.news_at || 0) > (Number(localStorage.getItem(seenKey(id))) || 0);
export const anyNews = () => state.spaces.some((s) => hasNews(s.id));

// Answers can come back out of order: an older one must not undo a newer one (and forget a space just joined).
let asked = 0, taken = 0;
async function fetchMe() {
  const n = ++asked, token = state.token;
  const r = await api('GET', '/api/me');
  if (n > taken && token === state.token) { taken = n; takeMe(r); }
  return r;
}
function takeMe(r) {
  // A space seen here for the first time starts as read: only what comes after counts as news.
  const known = new Set(state.spaces.map((s) => s.id));
  state.account = r.account;
  state.push = r.push;
  state.apns = !!r.apns;
  state.limited = !!r.limited;
  state.apple = r.apple || null;
  for (const s of r.spaces) if (!known.has(s.id)) {
    if (!localStorage.getItem(seenKey(s.id))) localStorage.setItem(seenKey(s.id), String(s.news_at || 1));
    if (!tapsAt(s.id)) localStorage.setItem(`${TAPS_AT}:${s.id}`, String(s.news_at || 1));
  }
  const gone = state.spaces.filter((s) => !r.spaces.some((x) => x.id === s.id));
  state.spaces = r.spaces;
  for (const s of gone) if (s.id !== state.spaceId) forgetSpace(s.id);
  markOpened();
  bringPicture().catch(() => {});
}
/** Looks again at which spaces there are and which have news, without touching the one on screen. */
let refreshing = null;
export function refreshSpaces() {
  refreshing ??= (async () => {
    try {
      const r = await fetchMe();
      persist();
      if (state.spaceId && !r.spaces.some((s) => s.id === state.spaceId)) sync(); // finds out it's gone, and says so
      connectLive();
      emit('spaces');
    } catch { /* next time */ } finally { refreshing = null; }
  })();
  return refreshing;
}
let newsTimer = null;
const newsSoon = () => { clearTimeout(newsTimer); newsTimer = setTimeout(refreshSpaces, 1200); };

/** Puts another space on screen: its copy from this device at once, then what changed since. */
let opening = 0;
export async function switchSpace(id) {
  if (id === state.spaceId) return true;
  const s = state.spaces.find((x) => x.id === id);
  if (!s) return false;
  const turn = ++opening;
  if (state.spaceId) await persistNow();
  const [saved, key] = await Promise.all([kvGet(`space:${id}`).catch(() => null), spaceKey(id)]);
  if (turn !== opening) return false; // another switch was asked for meanwhile
  // Everything is replaced, never emptied in place: work still going on the last space keeps its own objects.
  Object.assign(state, blank(), fromSaved(saved), { spaceId: id, meId: s.me, hasKey: !!key });
  state.space ??= { id, name: s.name, e2e: s.e2e };
  syncing = null; syncAgain = false; startOver = false;
  markOpened();
  persist();
  emit('switched');
  emit('change');
  connectLive();
  sync();
  fetchTaps();
  return true;
}

/** Asks the server who this is and which spaces they're in, and opens one: `prefer` if given (just made or joined),
 *  else the one this device had open, else the newest. */
export async function loadMe(prefer = null) {
  const r = await fetchMe();
  const has = (id) => id && r.spaces.some((s) => s.id === id);
  const id = has(prefer) ? prefer : has(state.spaceId) ? state.spaceId : r.spaces.at(-1)?.id || null;
  if (!id) { if (state.spaceId) await forgetSpace(state.spaceId); persist(); return r; }
  if (id !== state.spaceId) {
    const last = state.spaceId;
    if (last && !has(last)) await forgetSpace(last);
    await switchSpace(id);
  }
  persist();
  await sync();
  connectLive();
  return r;
}

export async function createSpace({ myName, names, local = [], title = null, family = false, ofAge = false }) {
  await newAccount(ofAge);
  const r = await api('POST', '/api/spaces', { name: title || undefined, family, me: { name: myName, timezone: timezone() }, others: [...names.map((n) => (typeof n === 'string' ? { name: n } : n)), ...local.map((name) => ({ name, local: true }))] });
  await loadMe(r.space);
  return r;
}
/** A sign-back-in link asks to sign this device in as that person. Someone in the space approves it first. */
export async function rejoin(code) {
  const d = await deviceKeys();
  const r = await api('POST', `/api/invites/${encodeURIComponent(code)}/rejoin`, { label: deviceLabel(), pub: d.pub });
  return savePending({ ...r, check: await E.pubCheck(d.pub), kind: 'rejoin' });
}
// A request waiting for approval survives a reload: it lives in localStorage until it's settled.
const PENDING = 'heartmap-pending';
function savePending(p) { localStorage.setItem(PENDING, JSON.stringify(p)); return p; }
export function pending() { try { const p = JSON.parse(localStorage.getItem(PENDING)); return p && p.expires_at > Date.now() ? p : null; } catch { return null; } }
export const dropPending = () => localStorage.removeItem(PENDING);
/** The space the last approved request let this device into. */
export let approved = null;
/** Asks once whether the request was approved. Returns 'pending', 'approved' (and signs in), 'denied' or 'expired'.
 *  With `open`, the new space is put on screen. */
export async function checkPending(open = true) {
  const p = pending();
  if (!p) return 'expired';
  const r = await api('GET', `/api/requests/${p.request}`, undefined, { headers: { 'x-heartmap-secret': p.secret } });
  if (r.status === 'pending') return 'pending';
  dropPending();
  if (r.status !== 'approved') return r.status === 'done' ? 'expired' : r.status;
  // A private space's key, wrapped for this device by the phone that let it in.
  if (r.key?.wrapped) {
    const d = await deviceKeys();
    if (d.pub === r.key.pub) pendingKey = await E.unwrap(r.key.wrapped, d.privateKey, d.pub).catch(() => null);
    if (pendingKey) await kvSet('e2e-offer', pendingKey).catch(() => {});
  }
  if (p.kind === 'rejoin') { await useAccount(r); await linkAppleTicket(); }
  // Someone already using Heartmap here isn't pulled away from what they're doing: the new space waits in the list.
  if (state.spaceId && !open) await refreshSpaces(); else await loadMe(r.space);
  approved = r.space || null;
  return 'approved';
}
export async function answerRequest(id, approve) {
  const req = requests().find((x) => x.id === id), space = state.spaceId;
  let wrapped;
  if (approve && req?.pub) {
    // The number shown is worked out here from the device's key, so a key swapped on the way would not match.
    if (await E.pubCheck(req.pub) !== String(req.check)) throw new Error('The numbers don\u2019t match. Don\u2019t let this device in.');
    const key = isPrivate() ? await spaceKey(space) : null;
    if (key) wrapped = await E.wrapFor(key, req.pub);
  }
  await api('POST', `/api/spaces/${space}/requests/${id}`, { approve, wrapped });
  await sync();
}
/** Marks photos to hide (or show) when presenting, for everyone in the space. */
export async function markDiscreet(ids, on) {
  await api('POST', `/api/spaces/${state.spaceId}/photos/discreet`, { ids, discreet: on });
  for (const id of ids) if (state.photos[id]) state.photos[id].discreet = on;
  emit('change');
  sync();
}
export const requests = () => (state.requests || []).filter((r) => r.expires_at > Date.now());
export const peekInvite = (code) => api('GET', `/api/invites/${encodeURIComponent(code)}`);
export async function acceptInvite(code, spaceTitle = '', ofAge = false, nick = '') {
  await newAccount(ofAge);
  const d = await deviceKeys();
  const r = await api('POST', `/api/invites/${encodeURIComponent(code)}/accept`, { nick, timezone: timezone(), label: deviceLabel(), pub: d.pub });
  return savePending({ ...r, check: await E.pubCheck(d.pub), kind: 'invite', title: nick || spaceTitle });
}

// ---------- sync ----------

// startOver: the next sync fetches everything. (Setting rev to 0 instead is undone by a sync already on its way.)
let syncing = null, syncAgain = false, startOver = false;
export function sync() {
  if (!state.spaceId || !state.token) return Promise.resolve();
  // A change that lands while a sync is in flight may be newer than what that sync asked for: go once more after it.
  if (syncing) { syncAgain = true; return syncing; }
  const space = state.spaceId;
  const left = () => state.spaceId !== space; // switched to another space meanwhile: this answer isn't for the screen
  const mine = (async () => {
    state.syncing = true; emit('net');
    if (startOver) { startOver = false; state.rev = 0; }
    try {
      const outbox = await outboxAll(), turn = tapsTurn;
      const pendingIds = new Set(outbox.map((o) => o.id));
      // A new photo order not sent yet stays on screen over what the server still has.
      const ordering = new Set(outbox.filter((o) => o.type === 'photoOrder').map((o) => o.body.moment_id));
      let r = await api('GET', `/api/spaces/${space}/sync?journals=1&since=${state.rev}&seen=${state.seenNow || 0}`);
      if (left()) return;
      // What this person may see changed (someone became a parent, or stopped being one): fetch it all again.
      if (state.rev && (r.view || '') !== (state.view || '')) {
        state.rev = 0;
        r = await api('GET', `/api/spaces/${space}/sync?journals=1&since=0&seen=0`);
        if (left()) return;
      }
      const key = await keyFor(r, space);
      if (left()) return;
      // The key just arrived: what came before it was kept locked, so start over.
      if (key && state.locked && state.rev) { state.rev = 0; r = await api('GET', `/api/spaces/${space}/sync?journals=1&since=0&seen=0`); }
      const locked = await openIncoming(r, key);
      const taps = await takeTaps(r, key, space);
      const keyRequests = await Promise.all((r.key_requests || []).map(async (k) => ({ ...k, check: await E.pubCheck(k.pub, 6) })));
      if (left()) return;
      state.locked = locked || (state.rev !== 0 && state.locked);
      state.hasKey = !!key;
      state.keyRequests = keyRequests;
      if (key || !r.space.e2e) state.keyRequest = null;
      if (state.rev === 0) {
        // Starting over: everything is replaced, except what was made here and hasn't been sent yet.
        const unsent = (rows) => Object.fromEntries(Object.entries(rows || {}).filter(([id]) => pendingIds.has(id)));
        state.people = {}; state.edits = {};
        for (const k of ['moments', 'photos', 'comments', 'notes', 'posts', 'reactions']) state[k] = unsent(state[k]);
      }
      state.edits ??= {}; state.comments ??= {}; state.notes ??= {}; state.posts ??= {}; state.reactions ??= {};
      state.space = r.space;
      const listed = state.spaces.find((s) => s.id === space);
      if (listed) Object.assign(listed, { name: r.space.name, shape: r.space.shape, family: r.space.family, e2e: r.space.e2e, nick: r.nick ?? null });
      if (turn === tapsTurn) state.taps = taps;
      state.removals = r.removals || [];
      state.requests = r.requests || [];
      state.kids = r.kids || []; state.pictures = r.pictures || []; state.hiddenPictures = r.pictures_hidden || []; state.view = r.view || '';
      for (const p of r.people) state.people[p.id] = p;
      for (const m of r.moments) if (!pendingIds.has(m.id)) state.moments[m.id] = m;
      for (const p of r.photos) if (!pendingIds.has(p.id)) state.photos[p.id] = ordering.has(p.moment_id) ? { ...p, pos: state.photos[p.id]?.pos } : p;
      for (const e of r.edits || []) state.edits[e.id] = e;
      for (const c of r.comments || []) if (!pendingIds.has(c.id)) state.comments[c.id] = c;
      for (const n of r.notes || []) if (!pendingIds.has(n.id)) state.notes[n.id] = n;
      for (const p of r.posts || []) if (!pendingIds.has(p.id)) state.posts[p.id] = p;
      for (const p of r.post_photos || []) if (!pendingIds.has(p.id)) state.photos[p.id] = p;
      for (const p of r.person_photos || []) state.photos[p.id] = p;
      for (const c of r.post_comments || []) if (!pendingIds.has(c.id)) state.comments[c.id] = c;
      for (const x of r.reactions || []) { const id = `${x.target}:${x.person}`; if (!pendingIds.has(id)) state.reactions[id] = x; }
      state.hides = r.hides || []; state.reports = r.reports || []; state.links = r.links || []; state.postLinks = [...(r.post_links || []), ...outbox.filter((o) => o.type === 'post' && o.body.from?.space === space).map(postLink)]; state.quiet = !!r.quiet;
      if (r.seen) {
        state.seenFrom = r.seen.from; state.seenNow = r.seen.now;
        for (const x of r.seen.rows) if (!(x.target in state.seenOut)) state.seen[x.target] = x.at && Math.max(x.at, state.seen[x.target] || 0);
      }
      newsNow = null;
      state.rev = r.rev;
      persist();
      emit('change');
      convertSoon();
      sendSeen();
    } catch (e) {
      if (e.status === 403) { const name = spaceName(space); await dropSpace(space); emit('removed', name); }
    } finally {
      if (syncing === mine) {
        state.syncing = false; syncing = null; emit('net');
        if (syncAgain) { syncAgain = false; sync(); }
      }
    }
  })();
  syncing = mine;
  return mine;
}

// ---------- outbox: every change is saved here first, then sent ----------

async function queue(op) {
  op.as ??= actingId();
  await outboxAdd(op);
  state.pending++;
  if (op.type === 'share') state.going = [...(state.going || []), { space: op.space, moment: op.moment }];
  persist();
  emit('change');
  flush();
}

const countPending = async () => {
  const ops = await outboxAll().catch(() => []);
  state.pending = ops.length;
  state.going = ops.filter((o) => o.type === 'share').map((o) => ({ space: o.space, moment: o.moment }));
};
/** Where a change's row is kept. */
const ROWS = { moment: 'moments', photo: 'photos', comment: 'comments', note: 'notes', post: 'posts', reaction: 'reactions' };
let flushing = null;
export function flush() {
  if (!state.token || !state.spaceId) return Promise.resolve();
  flushing ??= (async () => {
    const waiting = new Set(); // private spaces whose key isn't here yet
    try {
      let last = 0;
      // Again until nothing new came in: what's queued while a round is on its way isn't in that round's list.
      for (let ops; (ops = (await outboxAll()).filter((o) => o.seq > last)).length;) for (const op of ops) {
        last = op.seq;
        if (waiting.has(op.space)) continue;
        try {
          // 409: the space may have just turned private (or back): learn that and try once more.
          await send(op).catch(async (e) => { if (e.status !== 409) throw e; await (op.space === state.spaceId ? sync() : refreshSpaces()); return send(op); });
        } catch (e) {
          if (e instanceof NoKeyYet) { waiting.add(op.space); continue; }
          if (e.status === 0 || e.status >= 500 || e.status === 429) return; // offline or busy: try again later
          emit('error', op.type === 'share' || op.body?.from ? `Couldn't put it all in ${spaceName(op.space) || 'the other space'}: ${e.message}` : `Couldn't save a change: ${e.message}`);
          // For a space that isn't on screen, its saved copy is fetched afresh when it's opened.
          if (op.space !== state.spaceId) await kvDel(`space:${op.space}`).catch(() => {});
          else if (op.type === 'photoOrder') startOver = true;
          else if (ROWS[op.type]) { delete state[ROWS[op.type]][op.id]; startOver = true; }
        }
        // Only the kid's copy had this row (see dropKidCopies): fetch it, now it's sent.
        if (op.moved) { if (op.space === state.spaceId) startOver = true; else await kvDel(`space:${op.space}`).catch(() => {}); }
        await outboxDel(op.seq);
        if (op.type === 'share') state.going = (state.going || []).filter((g) => g.space !== op.space || g.moment !== op.moment);
        state.pending = Math.max(0, state.pending - 1);
        const row = ROWS[op.type] && state[ROWS[op.type]][op.id];
        if (row) row.pending = false;
      }
    } finally {
      flushing = null;
      emit('change');
      await sync();
    }
  })();
  return flushing;
}

async function send(op) {
  // A change to a post that's also on another wall: it may be gone from there, or you are.
  if (op.also) return send({ ...op, also: false }).catch((e) => { if (e.status === 404 || e.status === 403) return null; throw e; });
  if (op.type === 'linked') return sendLinked(op);
  if (op.type === 'share') return sendShare(op);
  op = await sealOut(op);
  const base = `/api/spaces/${op.space}`;
  const o = { as: op.as };
  if (op.type === 'moment') return api('PUT', `${base}/moments/${op.id}`, op.body, o);
  if (op.type === 'deleteMoment') return api('DELETE', `${base}/moments/${op.id}`, undefined, o);
  if (op.type === 'deletePhoto') return api('DELETE', `${base}/photos/${op.id}`, undefined, o);
  if (op.type === 'photoOrder') return api('POST', `${base}/photos/order`, op.body, o);
  if (op.type === 'comment') return api('PUT', `${base}/comments/${op.id}`, op.body, o);
  if (op.type === 'deleteComment') return api('DELETE', `${base}/comments/${op.id}`, undefined, o);
  if (op.type === 'note') return api('PUT', `${base}/notes/${op.id}`, op.body, o);
  if (op.type === 'deleteNote') return api('DELETE', `${base}/notes/${op.id}`, undefined, o);
  if (op.type === 'post') return api('PUT', `${base}/posts/${op.id}`, op.body, o);
  if (op.type === 'deletePost') return api('DELETE', `${base}/posts/${op.id}`, undefined, o);
  if (op.type === 'keepPost') return api('POST', `${base}/posts/${op.id}/keep`, op.body, o);
  if (op.type === 'reaction') return api('PUT', `${base}/reactions/${op.kind}/${op.target}`, op.body, o);
  if (op.type === 'photo') {
    const f = new FormData();
    for (const k of ['id', 'moment_id', 'post_id', 'person_id', 'width', 'height', 'taken_at', 'link', 'only_here', 'copy']) if (op.body[k] != null) f.set(k, op.body[k]);
    f.set('full', op.full, 'photo.jpg');
    f.set('thumb', op.thumb, 'thumb.jpg');
    if (op.video) {
      f.set('video', await sendVideo(op, o));
      f.set('duration', op.body.duration);
    }
    const r = await api('POST', `${base}/photos`, f, o).catch((e) => {
      if (e.status !== 412) throw e;
      forgetParts(op); // the server let go of the pieces sent earlier: they go again
      throw new ApiError(503, e.message);
    });
    forgetParts(op);
    const cache = await globalThis.caches?.open('heartmap-photos').catch(() => null);
    if (cache) {
      await cache.put(API + photoKey(op.id, 'f', op.space), new Response(op.full)).catch(() => {});
      await cache.put(API + photoKey(op.id, 't', op.space), new Response(op.thumb)).catch(() => {});
    }
    return r;
  }
}

// A video goes up in pieces before its photo, so a dropped connection costs one piece. The ones that arrived are
// remembered until the photo is in, and a try later picks up from there.
const partsSent = new Set();
const partOf = (op, i) => `${op.space}:${op.id}:${op.seal ? 1 : 0}:${i}`;
const forgetParts = (op) => { for (const k of partsSent) if (k.startsWith(`${op.space}:${op.id}:`)) partsSent.delete(k); };
export const videoAad = (space, id, i, n) => `video:${space}:${id}:${i}/${n}`;
const videoKey = (id, i, space) => `/api/spaces/${space}/photos/${id}/video/${i}`;
/** Uploads op.video, encrypted with op.seal in a private space. Resolves how many pieces it is. */
async function sendVideo(op, o = {}) {
  const n = Math.ceil(op.video.size / PART);
  for (let i = 0; i < n; i++) {
    if (partsSent.has(partOf(op, i))) continue;
    let piece = op.video.slice(i * PART, (i + 1) * PART);
    if (op.seal) piece = new Blob([await E.sealBytes(op.seal, await piece.arrayBuffer(), videoAad(op.space, op.id, i, n))]);
    await api('PUT', videoKey(op.id, i, op.space), piece, { ...o, type: op.seal ? 'application/octet-stream' : 'video/mp4' });
    partsSent.add(partOf(op, i));
    await keepPart(videoKey(op.id, i, op.space), piece);
  }
  return n;
}
/** Videos watched or added here are kept on this device, the newest 60 pieces (up to 240 MB). */
async function keepPart(key, piece) {
  const cache = await globalThis.caches?.open('heartmap-videos').catch(() => null);
  if (!cache) return;
  await cache.put(API + key, new Response(piece)).catch(() => {});
  const all = await cache.keys().catch(() => []);
  for (const old of all.slice(0, Math.max(0, all.length - 60))) await cache.delete(old).catch(() => {});
}
/** A video, readable: from this device's copy or the server, opened if its space is private. */
async function videoBlob(p, space, onProgress = () => {}) {
  const waiting = (await outboxAll()).find((o) => o.type === 'photo' && o.id === p.id && o.space === space);
  if (waiting?.video) return waiting.video;
  const cache = await globalThis.caches?.open('heartmap-videos').catch(() => null), key = await spaceKey(space), pieces = [];
  for (let i = 0; i < p.video; i++) {
    const at = videoKey(p.id, i, space);
    let bytes = await (await cache?.match(API + at).catch(() => null))?.arrayBuffer();
    if (!bytes) {
      bytes = await (await api('GET', at, undefined, { raw: true })).arrayBuffer();
      await keepPart(at, new Blob([bytes]));
    }
    pieces.push(await E.openBytes(key, bytes, videoAad(space, p.id, i, p.video)));
    onProgress((i + 1) / p.video);
  }
  return new Blob(pieces, { type: 'video/mp4' });
}
const videoUrls = new Map(); // photo id -> promise of an object URL, the last few watched
/** The URL of a video to play. onProgress gets 0 to 1 while it loads. */
export function videoUrl(p, onProgress) {
  const had = videoUrls.get(p.id);
  if (had) return had;
  const job = videoBlob(p, state.spaceId, onProgress).then((b) => URL.createObjectURL(b));
  videoUrls.set(p.id, job);
  job.catch(() => videoUrls.delete(p.id));
  for (const id of [...videoUrls.keys()].slice(0, -5)) { videoUrls.get(id).then((u) => URL.revokeObjectURL(u), () => {}); videoUrls.delete(id); }
  return job;
}

const momentBody = (m) => ({
  kind: m.kind, title: m.title, place_name: m.place_name || null, lat: m.lat ?? null, lng: m.lng ?? null,
  starts_at: m.starts_at, ends_at: m.ends_at || null, sticker: m.sticker || null, note: m.note || null,
  favorite: !!m.favorite, with: m.with || [], yearly: m.kind === 'milestone' && !!m.yearly, private: !!m.private && !m.parents && !m.mine, parents: !!m.parents && !m.mine, mine: !!m.mine, discreet: !!m.discreet,
  postponed: m.kind === 'plan' && !!m.postponed,
});
/** Saves a moment. One that's also in other spaces of yours changes there too: in all of them, or only those in `also`. */
export async function saveMoment(m, { also = null } = {}) {
  const id = m.id || uid();
  const old = state.moments[id];
  if (old?.aside && !m.aside) m = { ...m, aside: old.aside };
  const body = momentBody(m);
  const links = old && !body.private && !body.parents && !body.mine ? linksOf(id).filter((l) => !also || also.includes(l.space)) : [];
  const patch = links.length ? sharedChanges(momentBody(old), body) : null;
  state.moments[id] = { ...old, ...body, ...(m.aside && { place_name: null, lat: null, lng: null, aside: m.aside }), id, written_by: old?.written_by || actingId(), deleted: false, pending: true };
  await queue({ type: 'moment', space: state.spaceId, id, body });
  if (patch) for (const l of links) await queue({ type: 'linked', space: l.space, as: '', id: `linked-${l.moment}`, moment: l.moment, body: patch });
  return id;
}

// ---------- one moment in several spaces ----------

// Each space has its own copy of a shared moment: its own people, note, photos, comments and reactions. The server
// only knows which ones are the same (state.links); copying, and keeping the title, day and place in step, is done
// here, by the phone of someone in both spaces, since only phones can read a private space. Someone who is in just one
// of them changes only that one.

/** Your other spaces a moment is also in: [{space, moment}], one per space. */
export const linksOf = (id) => (state.links || []).filter((l, i, a) => l.id === id && spaceName(l.space) && a.findIndex((x) => x.id === id && x.space === l.space) === i);
// What a change to one copy may carry to the others, in groups that only make sense together.
const TOGETHER = [['kind', 'yearly', 'postponed', 'starts_at', 'ends_at'], ['title'], ['place_name', 'lat', 'lng'], ['sticker']];
function sharedChanges(was, now) {
  const out = {};
  for (const g of TOGETHER) if (g.some((f) => was[f] !== now[f])) for (const f of g) out[f] = now[f];
  return Object.keys(out).length ? out : null;
}
const privateSpace = (id) => (id === state.spaceId && state.space ? isPrivate() : !!state.spaces.find((s) => s.id === id)?.e2e);
/** Carries a change to the copy in another space, on top of what that copy says now. */
async function sendLinked(op) {
  const path = `/api/spaces/${op.space}/moments/${op.moment}`;
  let row;
  try { row = await api('GET', path); } catch (e) { if (e.status === 404 || e.status === 403) return null; throw e; } // it's gone from there, or you are
  const key = await spaceKey(op.space);
  row = await E.openRow(key, 'moment', row);
  if (!row || (privateSpace(op.space) && !key)) throw new NoKeyYet();
  const body = momentBody({ ...row, ...op.body });
  return api('PUT', path, privateSpace(op.space) ? await E.sealRow(key, 'moment', body) : body);
}
/** For each other space this device opens: [{space, moment (there already) or null, photos (keys there), with: [{here, there}]}]. */
export const shareInfo = async (id) => (await api('GET', `/api/spaces/${state.spaceId}/moments/${id}/share`)).spaces;
/** Sends a change to another space, once more if that space may have just turned private (or back). */
const sendTwice = (op) => send(op).catch(async (e) => { if (e.status !== 409) throw e; await refreshSpaces(); return send(op); });
/** Copies one photo of a moment in `home` onto its copy `mid` in `to`. Resolves the new photo's id. */
async function copyPhoto(p, home, to, mid) {
  const made = p.url ? await shrinkPhoto(await photoBlob(p, 'link', home)) : { full: await photoBlob(p, 'f', home), thumb: await photoBlob(p, 't', home), width: p.width, height: p.height, ...(p.video && { video: await videoBlob(p, home), duration: p.duration }) };
  const id = uid();
  await sendTwice({ type: 'photo', space: to, as: '', id, body: { id, moment_id: mid, width: made.width, height: made.height, taken_at: p.taken_at, link: p.link || p.id, duration: made.duration }, full: made.full, thumb: made.thumb, video: made.video });
  return id;
}
/** Picked while logging a moment: it goes into these spaces too, once it and its photos are sent. `photos` are the
 *  ones addPhoto resolved. */
export async function shareNew(id, spaces, { home, note = false, photos = [] }) {
  for (const space of spaces) await queue({ type: 'share', space, as: '', id: `share-${id}`, home, moment: id, note, photos });
}
/** Spaces a new moment is still on its way to. */
export const goingTo = (id) => (state.going || []).filter((g) => g.moment === id).map((g) => g.space);
/** Sends a 'share'. It can be cut off anywhere and tried again: what's there already isn't sent twice. */
async function sendShare(op) {
  const { home, space: to, moment } = op, base = `/api/spaces/${home}/moments/${moment}`;
  const later = (await outboxAll()).filter((o) => o.seq > op.seq && o.space === home && o.id === moment);
  if (later.some((o) => o.type === 'deleteMoment')) return;
  let info, m;
  try {
    info = (await api('GET', `${base}/share`)).spaces.find((i) => i.space === to);
    m = await api('GET', base);
  } catch (e) { if (e.status === 404 || e.status === 403) return; throw e; } // it's gone, or you are
  if (!info) return;
  const key = await spaceKey(home);
  m = await E.openRow(key, 'moment', m);
  if (!m) throw new NoKeyYet();
  m = { ...m, ...later.at(-1)?.body }; // edited again before this was sent
  const mid = info.moment || uid();
  if (!info.moment) {
    const body = momentBody({ ...m, note: op.note ? m.note : null, favorite: false, with: info.with.map((p) => p.there) });
    await send({ type: 'moment', space: to, as: '', id: mid, body: { ...body, from: { space: home, moment } } });
  }
  const had = new Set(info.photos);
  for (const p of op.photos) {
    if (had.has(p.id)) continue;
    // One that was deleted meanwhile, or can't be read, doesn't hold up the rest.
    await copyPhoto(p, home, to, mid).catch((e) => { if (e instanceof ApiError && e.status !== 404) throw e; });
  }
}
/**
 * Shares a moment into another space (`info` is its row from shareInfo), or, if it's there already, more of its photos.
 * It goes straight out rather than through the outbox: photos have to be fetched and, in a private space, opened first.
 * Resolves { missed, error }: how many photos didn't make it.
 */
export async function shareMoment(id, info, { note = false, photos = [], step = () => {} } = {}) {
  const home = state.spaceId, to = info.space;
  const list = photos.map((pid) => state.photos[pid]).filter(Boolean);
  await flush(); // what was just changed here goes first
  const m = state.moments[id];
  if (home !== state.spaceId || !m || m.deleted) throw new Error('That moment is gone.');
  if (m.pending) throw new ApiError(0, 'You seem to be offline.');
  let mid = info.moment;
  if (!mid) {
    mid = uid();
    const body = momentBody({ ...m, note: note ? m.note : null, favorite: false, private: false, parents: false, with: info.with.map((p) => p.there) });
    await sendTwice({ type: 'moment', space: to, as: '', id: mid, body: { ...body, from: { space: home, moment: id } } });
  }
  let sent = 0, error = null;
  const hide = [];
  for (const p of list) {
    step(sent + 1);
    try {
      const pid = await copyPhoto(p, home, to, mid);
      if (p.discreet) hide.push(pid);
      sent++;
    } catch (e) { error = e instanceof ApiError ? e.message : null; if (e.status) break; } // full, or too many at once: the rest would fail too
  }
  if (hide.length) await api('POST', `/api/spaces/${to}/photos/discreet`, { ids: hide, discreet: true }).catch(() => {});
  sync();
  return { missed: list.length - sent, error };
}
/** Takes a shared moment out of another space. The one here stays. */
export async function unshare({ space, moment }) {
  await api('DELETE', `/api/spaces/${space}/moments/${moment}`);
  await sync();
}
export async function deleteMoment(id) {
  if (state.moments[id]) state.moments[id].deleted = true;
  await queue({ type: 'deleteMoment', space: state.spaceId, id });
}
/** A comment on a moment, or with `post`, on a post on the wall. `parent` is the comment it replies to. */
export async function saveComment(momentId, body, id = uid(), post = null, parent = null) {
  const on = { ...(post ? { post_id: post } : { moment_id: momentId }), ...(parent && { parent_id: parent }) };
  const old = state.comments[id];
  state.comments[id] = { ...old, id, ...on, person_id: actingId(), body, created_at: old?.created_at || Date.now(), edited: !!old, deleted: false, pending: true };
  await queue({ type: 'comment', space: state.spaceId, id, body: { ...on, body } });
}
export async function deleteComment(id) {
  if (state.comments[id]) state.comments[id].deleted = true;
  await queue({ type: 'deleteComment', space: state.spaceId, id });
}
/** A little thing to remember about someone (everyone in the space sees it) or a gift idea (only you do). */
export async function saveNote({ id = uid(), kind, about, label = null, body, done = false }) {
  const old = state.notes[id];
  const author = old?.author || (kind === 'gift' ? state.meId : actingId());
  state.notes[id] = { ...old, id, kind, about, label, body, done: !!done, author, shared: old ? !!old.shared : kind === 'gift' && !!state.people[about]?.parents?.includes(state.meId), created_at: old?.created_at || Date.now(), deleted: false, pending: true };
  await queue({ type: 'note', space: state.spaceId, id, body: { kind, about, label, body, done: !!done } });
  return id;
}
export async function deleteNote(id) {
  if (state.notes[id]) state.notes[id].deleted = true;
  await queue({ type: 'deleteNote', space: state.spaceId, id });
}
// One post on several walls: each space gets its own copy, with its own comments and reactions. The server knows which
// are the same (state.postLinks) and tells only their writer.
const postLink = (op) => ({ id: op.body.from.post, space: op.space, post: op.id, pending: true });
/** The other walls your post is also on: [{space, post, pending}], one per space. */
export const linksOfPost = (id) => (state.postLinks || []).filter((l, i, a) => l.id === id && spaceName(l.space) && a.findIndex((x) => x.id === id && x.space === l.space) === i);
/** Someone else put this post or moment here from a space you aren't in (which one isn't said). */
export const crossed = (x) => !!x.crossed && (x.person_id || x.written_by) !== state.meId && !linksOf(x.id).length;
/** Your other spaces that have a wall: someone else is there to read it. Only what you write as yourself can go there. */
export const otherWalls = () => (actingId() !== state.meId || !canRead() || presenting() ? [] : state.spaces.filter((s) => s.id !== state.spaceId && s.shape !== 'solo'));
/** What the server is told about a photo or video, besides its bytes. */
const facts = (s) => ({ width: s.width, height: s.height, taken_at: s.taken_at, ...(s.video && { duration: s.duration }) });
const counts = (shots) => ({ photos: shots.length, videos: shots.filter((s) => s.video).length });
/** The row kept here until the server's own arrives. */
const newShot = (id, s, on) => ({ id, ...on, ...facts(s), ...(s.video && { video: Math.ceil(s.video.size / PART) }), stored: true, pending: true });
/** Puts copies of a post on other walls, through the outbox: its words, and its photos as { full, thumb, width, height, taken_at }. */
async function copyPost(home, post, body, shots, spaces) {
  for (const space of spaces) {
    const op = { type: 'post', space, as: '', id: uid(), body: { kind: 'post', body: body || null, ...counts(shots), from: { space: home, post } } };
    if (home === state.spaceId) state.postLinks = [...(state.postLinks || []), postLink(op)];
    await queue(op);
    for (const s of shots) {
      const id = uid();
      await queue({ type: 'photo', space, as: '', id, body: { id, post_id: op.id, ...facts(s) }, full: s.full, thumb: s.thumb, video: s.video });
    }
  }
}
/** Puts a post of yours on other walls as well. Its photos are read first, which can need a connection. */
export async function sharePost(id, spaces) {
  const home = state.spaceId, p = state.posts[id], shots = [];
  for (const x of photosOfPost(id)) {
    const [full, thumb] = await Promise.all(['f', 't'].map((size) => photoBlob(x, size, home)));
    shots.push({ full, thumb, width: x.width, height: x.height, taken_at: x.taken_at, ...(x.video && { video: await videoBlob(x, home), duration: x.duration }) });
  }
  await copyPost(home, id, p.body, shots, spaces);
}
/** Posts to the wall, with up to 6 photos and videos, and to the walls of the spaces in `into`. Resolves how many photos couldn't be read. */
export async function savePost({ body, files = [], into = [] }) {
  const space = state.spaceId, as = actingId(), id = uid(), shots = [];
  for (const f of files) { const s = await ready(f).catch(() => null); if (s) shots.push(s); }
  if (!body && !shots.length) throw new Error(files.length ? 'Those could not be read.' : 'Write something first.');
  if (space === state.spaceId) state.posts[id] = { id, person_id: as, kind: 'post', body: body || null, created_at: Date.now(), pending: true };
  await queue({ type: 'post', space, as, id, body: { kind: 'post', body: body || null, ...counts(shots) } });
  let at = Date.now();
  for (const s of shots) {
    const pid = uid();
    if (space === state.spaceId) state.photos[pid] = { ...newShot(pid, s, { moment_id: '', post_id: id }), at: at++ };
    localBlobs.set(pid + 't', URL.createObjectURL(s.thumb));
    localBlobs.set(pid + 'f', URL.createObjectURL(s.full));
    await queue({ type: 'photo', space, as, id: pid, body: { id: pid, post_id: id, ...facts(s) }, full: s.full, thumb: s.thumb, video: s.video });
  }
  await copyPost(space, id, body, shots, into);
  return files.length - shots.length;
}
/** Answers the question of the day. */
export async function saveAnswer({ body, day, q }) {
  const id = uid();
  state.posts[id] = { id, person_id: actingId(), kind: 'answer', body, day, q, created_at: Date.now(), pending: true };
  await queue({ type: 'post', space: state.spaceId, id, body: { kind: 'answer', body, day, q } });
}
/** Changes a post here, and its copies on the walls of the spaces in `also`. */
export async function editPost(id, body, also = []) {
  const old = state.posts[id];
  state.posts[id] = { ...old, body: body || null, edited: true, pending: true };
  const links = linksOfPost(id).filter((l) => also.includes(l.space));
  await queue({ type: 'post', space: state.spaceId, id, body: { kind: old.kind, body: body || null } });
  for (const l of links) await queue({ type: 'post', also: true, space: l.space, as: '', id: l.post, body: { kind: 'post', body: body || null } });
}
/** Takes a post off this wall, and with `everywhere`, off the other walls it's on. */
export async function deletePost(id, everywhere = false) {
  const links = everywhere ? linksOfPost(id) : [];
  if (state.posts[id]) state.posts[id].deleted = true;
  await queue({ type: 'deletePost', space: state.spaceId, id });
  for (const l of links) await queue({ type: 'deletePost', also: true, space: l.space, as: '', id: l.post });
}
/** Makes a moment out of a post: its words, day and photos. The post stays on the wall. Resolves the moment's id. */
export async function keepPost(id, m) {
  const mid = await saveMoment(m);
  state.posts[id].moment_id = mid;
  for (const p of Object.values(state.photos)) if (p.post_id === id && !p.deleted) p.moment_id = mid;
  await queue({ type: 'keepPost', space: state.spaceId, id, body: { moment_id: mid } });
  return mid;
}
/** Your one reaction on a post, a moment or a comment; the same one again takes it back. */
export async function react(kind, target, emoji) {
  const person = actingId(), id = `${target}:${person}`, old = state.reactions[id];
  const next = old && !old.deleted && old.emoji === emoji ? null : emoji;
  state.reactions[id] = { target, kind, person, emoji, deleted: !next, pending: true };
  await queue({ type: 'reaction', space: state.spaceId, id, kind, target, body: { emoji: next } });
  return next;
}
export async function hidePerson(pid, on) { await api('PUT', `/api/spaces/${state.spaceId}/hides/${pid}`, { on }); await sync(); }
/** Reports a post or comment. Resolves how many people who run the space will see it (0: nobody but its author does). */
export async function report(kind, id) { const r = await api('POST', `/api/spaces/${state.spaceId}/reports/${kind}/${id}`); await sync(); return r.to; }
export async function keepReported(kind, id) { await api('DELETE', `/api/spaces/${state.spaceId}/reports/${kind}/${id}`); await sync(); }
export async function setQuiet(on) { const id = state.spaceId; await api('POST', `/api/spaces/${id}/quiet`, { on }); if (id === state.spaceId) { state.quiet = on; persist(); } }
/** Adds a photo or a video to a moment. Resolves what shareNew needs to know about it. */
export async function addPhoto(momentId, file, id = uid(), { space = state.spaceId, as = actingId() } = {}) {
  const s = await ready(file);
  const row = newShot(id, s, { moment_id: momentId });
  if (space === state.spaceId) state.photos[id] = row;
  localBlobs.set(id + 't', URL.createObjectURL(s.thumb));
  localBlobs.set(id + 'f', URL.createObjectURL(s.full));
  await queue({ type: 'photo', space, as, id, body: { id, moment_id: momentId, ...facts(s) }, full: s.full, thumb: s.thumb, video: s.video });
  return { id, ...facts(s), ...(row.video && { video: row.video }) };
}
/** Puts a moment's photos in this order (ids, first = cover), here at once and for everyone once it's sent. */
export async function orderPhotos(momentId, ids, { space = state.spaceId, as = actingId() } = {}) {
  if (space === state.spaceId) ids.forEach((id, i) => { if (state.photos[id]) state.photos[id].pos = i; });
  if (space === state.spaceId) for (const p of Object.values(state.photos)) if (p.moment_id === momentId && !ids.includes(p.id)) delete p.pos;
  await queue({ type: 'photoOrder', space, as, id: `order-${momentId}`, body: { moment_id: momentId, ids } });
}
export async function deletePhoto(id) {
  if (state.photos[id]) state.photos[id].deleted = true;
  await queue({ type: 'deletePhoto', space: state.spaceId, id });
}

// ---------- profile pictures ----------

/** Someone's picture (a photo row), or null: they have none, or you chose not to see what they post. */
export function pictureOf(p) {
  const x = p?.picture && !p.gone && !isHidden(p.id) && state.photos[p.picture];
  return x && !x.deleted ? x : null;
}
/** You set this person's picture: your own, or that of someone you added who doesn't use Heartmap. */
export const picksPicture = (p) => (state.pictures || []).includes(p.id) && (p.id === state.meId || p.local);
/** You can take this person's picture away. */
export const dropsPicture = (p) => !!p.picture && (state.pictures || []).includes(p.id);
/** An admin hid this person's picture from the others in the space (admins and the person themselves know). */
export const pictureHidden = (id) => (state.hiddenPictures || []).includes(id);
export async function hidePicture(id, on) { await api('POST', `/api/spaces/${state.spaceId}/people/${id}/picture/hidden`, { on }); await sync(); }

// Your picture is the same in all your spaces, unless one has its own (or none): `own` on its row in state.spaces.
const herePicture = () => state.spaces.find((s) => s.id === state.spaceId)?.picture;
/** This space doesn't use your usual picture: it has its own, or none. */
export const ownPictureHere = () => !!herePicture()?.own;
/** The space whose copy of your usual picture is the newest, or null. */
const usual = () => state.spaces.filter((s) => s.picture?.id && !s.picture.own && !s.picture.given).sort((a, b) => (a.picture.at < b.picture.at ? 1 : -1))[0] || null;
export const hasUsualPicture = () => !!usual();
/** Brings your usual picture to the spaces that don't have it yet: ones you just joined, or that it didn't reach when
 *  you set it. The phone does it, since only it can open and lock pictures for private spaces. */
let bringing = null, bringFailed = 0;
function bringPicture() {
  const from = usual();
  if (!from || state.limited || !many() || Date.now() - bringFailed < 60e3) return Promise.resolve();
  const { id, key, at } = from.picture;
  const to = state.spaces.filter((s) => s.picture && s.id !== from.id && !s.picture.own && s.picture.key !== key);
  if (!to.length) return Promise.resolve();
  bringing ??= (async () => {
    let full, thumb;
    try { [full, thumb] = await Promise.all(['f', 't'].map((size) => photoBlob({ id }, size, from.id))); } catch { bringFailed = Date.now(); return; }
    let sent = 0;
    for (const s of to) {
      const pid = uid();
      await send({ type: 'photo', space: s.id, as: '', id: pid, body: { id: pid, person_id: s.me, link: key, taken_at: at, copy: 1, width: 640, height: 640 }, full, thumb })
        .then(() => { sent++; if (s.id === state.spaceId) sync(); }, () => { bringFailed = Date.now(); }); // a private space whose key isn't here yet, or offline: later
    }
    if (sent) await fetchMe().then(() => { persist(); emit('change'); });
  })().finally(() => { bringing = null; });
  return bringing;
}
/**
 * Sets someone's picture from a cropped { full, thumb, width, height }. It goes straight out rather than through the
 * outbox. Your own then goes to your other spaces too, unless it's `onlyHere`.
 */
export async function setPicture(personId, shot, { onlyHere = false } = {}) {
  const id = uid();
  await sendTwice({ type: 'photo', space: state.spaceId, as: '', id, body: { id, person_id: personId, width: shot.width, height: shot.height, ...(onlyHere && { only_here: 1 }) }, full: shot.full, thumb: shot.thumb });
  bringFailed = 0;
  await Promise.all([sync(), refreshSpaces()]);
  emit('change');
}
/** Takes a picture away. For your own, `how` is 'here' (this space goes without), 'back' (your usual one returns) or 'all' (gone from all your spaces). */
export async function removePicture(personId, how = 'here') {
  await api('DELETE', `/api/spaces/${state.spaceId}/people/${personId}/picture${how === 'here' ? '' : `?${how}=1`}`);
  bringFailed = 0;
  await Promise.all([sync(), refreshSpaces()]);
  emit('change');
}

// ---------- photos on screen ----------

const localBlobs = new Map();
/** The URL of a photo that's already open on this device, to show it without a flicker. */
export const photoNow = (p, size = 't') => localBlobs.get(p.id + size) || '';
const photoKey = (id, size, space = state.spaceId) => `/api/spaces/${space}/photos/${id}${size === 'link' ? '/link' : size === 't' ? '?size=t' : ''}`;
const inflight = new Map();
/** A photo's bytes, readable: from this device's cache or the server, opened if its space is private. */
async function photoBlob(p, size, space) {
  const cache = await globalThis.caches?.open('heartmap-photos').catch(() => null);
  let res = cache && await cache.match(API + photoKey(p.id, size, space)).catch(() => null);
  if (!res) {
    res = await api('GET', photoKey(p.id, size, space), undefined, { raw: true });
    if (cache) await cache.put(API + photoKey(p.id, size, space), res.clone()).catch(() => {});
  }
  return new Blob([await E.openBytes(await spaceKey(space), await res.arrayBuffer())], { type: 'image/jpeg' });
}
/** A photo's small version as base64, for the iPhone's Home Screen widgets. */
export async function photoData(p, space) {
  let blob = await photoBlob(p, p.url ? 'link' : 't', space);
  if (p.url) blob = (await shrinkPhoto(blob)).thumb;
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192));
  return btoa(s);
}
/** An URL an <img> can show: a blob from this phone, or the photo fetched once and cached. A photo that is a link to
 *  another site is fetched through Heartmap's server (same for every size), so that site never sees this device. */
export function photoUrl(p, size = 't') {
  if (p.url) size = 'link';
  const k = p.id + size, space = state.spaceId;
  if (localBlobs.has(k)) return Promise.resolve(localBlobs.get(k));
  if (inflight.has(k)) return inflight.get(k);
  const job = (async () => {
    const url = URL.createObjectURL(await photoBlob(p, size, space));
    localBlobs.set(k, url);
    return url;
  })().catch(async () => {
    // The outbox may still hold the blob for a photo taken offline.
    const op = (await outboxAll()).find((o) => o.type === 'photo' && o.id === p.id);
    if (op) { const url = URL.createObjectURL(size === 't' ? op.thumb : op.full); localBlobs.set(k, url); return url; }
    return '';
  }).finally(() => inflight.delete(k));
  inflight.set(k, job);
  return job;
}

// ---------- live ----------

// One socket per space, so a heart from another space still arrives while this one is open.
const sockets = new Map(); // space id -> { ws, timer, backoff, ping }
function closeLive(id) {
  const c = sockets.get(id);
  if (!c) return;
  sockets.delete(id);
  clearTimeout(c.timer); clearInterval(c.ping);
  try { c.ws?.close(); } catch { /* closed */ }
}
const closeAll = () => { for (const id of [...sockets.keys()]) closeLive(id); };
export function connectLive() {
  if (!state.spaceId || !state.token) return;
  const ids = new Set([state.spaceId, ...state.spaces.map((s) => s.id)]);
  for (const id of [...sockets.keys()]) if (!ids.has(id)) closeLive(id);
  for (const id of ids) connectOne(id);
}
function connectOne(id) {
  const c = sockets.get(id) || { ws: null, timer: null, backoff: 1000, ping: null };
  if (c.ws && c.ws.readyState <= 1) return;
  sockets.set(id, c);
  clearTimeout(c.timer);
  let ws;
  try {
    ws = new WebSocket(`${wsBase()}/api/spaces/${id}/live`, ['heartmap', state.token]);
  } catch { return; }
  c.ws = ws;
  const here = () => id === state.spaceId;
  ws.onopen = () => {
    c.backoff = 1000;
    clearInterval(c.ping); c.ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 25e3);
    if (here()) { sync(); fetchTaps(); } else newsSoon();
    bellSoon();
  };
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    let msg; try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'changed' || msg.type === 'tap') bellSoon();
    if (msg.type === 'changed') { if (!here()) newsSoon(); else { if (msg.rev > state.rev) sync(); if (many()) newsSoon(); } }
    if (msg.type === 'tap') { if (here()) sawTap(id, msg.at); else newsSoon(); openTap({ ...msg, space: id }).then((t) => emit('tap', t)); }
  };
  ws.onclose = () => {
    clearInterval(c.ping);
    if (c.ws === ws) c.ws = null;
    if (sockets.get(id) !== c || document.visibilityState !== 'visible') return;
    c.timer = setTimeout(() => { if (sockets.get(id) === c && state.token) connectOne(id); }, c.backoff);
    c.backoff = Math.min(c.backoff * 2, 60e3);
  };
}

// Taps that arrive while the app is closed or asleep have no socket to come in on: fetch the ones since the last
// one this device showed. TAPS_AT is the server's clock, kept per device and space (up to 1.19, per device).
const TAPS_AT = 'heartmap-taps-at';
const tapsAt = (space) => localStorage.getItem(`${TAPS_AT}:${space}`) || localStorage.getItem(TAPS_AT);
function sawTap(space, at) { if (at > (Number(tapsAt(space)) || 0)) localStorage.setItem(`${TAPS_AT}:${space}`, String(at)); }
const fetchingTaps = new Set();
async function fetchTaps() {
  const space = state.spaceId;
  if (!space || !state.token || fetchingTaps.has(space)) return;
  fetchingTaps.add(space);
  try {
    const since = tapsAt(space);
    const r = await api('GET', `/api/spaces/${space}/taps${since ? `?since=${since}` : ''}`);
    sawTap(space, since ? r.taps[0]?.at : r.now);
    if (r.taps.length) emit('missed', await Promise.all(r.taps.map((t) => openTap({ ...t, space }))));
  } catch { /* next time */ } finally { fetchingTaps.delete(space); }
}
/** A tap in someone's own words, ready to show. In a private space the server only knows that there was one ("Yael
 *  sent you a tap"): the words and the picture come encrypted beside it, and `words` stays if they can't be read here. */
export async function openTap(t) {
  if (t.words) {
    const o = await E.openRow(await spaceKey(t.space), 'tap', { words: t.words });
    return o?.words ? { ...t, words: null, icon: o.icon, text: t.text.replace(/ sent you a tap$/, () => ` ${o.words}`) } : t;
  }
  return t.icon && t.text.endsWith(` ${t.icon}`) ? { ...t, text: t.text.slice(0, -t.icon.length - 1) } : t;
}

/** Sends a tap to someone, or everyone: a plain heart, one the app comes with (`say`), or your own words. */
export async function sendTap(quick, to) {
  const space = state.spaceId, own = quick && !quick.say;
  let what = quick?.say ? { say: quick.say } : {};
  if (own && !isPrivate()) what = { icon: quick.icon, line: quick.line };
  if (own && isPrivate()) {
    const key = await spaceKey(space);
    if (!key) throw new NoKeyYet();
    what = await E.sealRow(key, 'tap', { words: quick.line, icon: quick.icon });
  }
  return api('POST', `/api/spaces/${space}/tap`, quick || to ? { ...what, to: to || undefined } : undefined);
}

// ---------- your own quick taps ----------
// One list per space, yours alone. state.taps: { same, list } or null for the ones the app comes with. `same` keeps the
// list alike in all your spaces: each still has its own copy, encrypted if that space is private.

let tapsTurn = 0;
async function tapsOut(space, taps, e2e = state.spaces.find((s) => s.id === space)?.e2e) {
  if (!taps || !e2e) return taps;
  const key = await spaceKey(space);
  if (!key) throw new NoKeyYet();
  return (await E.sealRow(key, 'taps', { taps })).taps;
}
/** Saves the list for the space on screen, and for the others if it's the same everywhere (now or until now).
 *  Returns the names of the spaces it couldn't change. */
export async function saveTaps(taps) {
  const id = state.spaceId, all = !!(taps?.same || state.taps?.same);
  if (!state.online) throw new Error('You’re offline. Quick taps can be changed once you’re back.');
  tapsTurn++;
  await api('PUT', `/api/spaces/${id}/quick`, { taps: await tapsOut(id, taps) });
  tapsTurn++;
  if (state.spaceId === id) state.taps = taps;
  const missed = [];
  // Turned off just now: the others keep their list, on its own from here on.
  if (all) for (const s of state.spaces) if (s.id !== id) await tapsOut(s.id, taps).then((t) => api('PUT', `/api/spaces/${s.id}/quick`, { taps: t })).catch(() => missed.push(spaceName(s.id)));
  persist();
  emit('change');
  return missed;
}
/** The list as the server has it, opened. One from before the space turned private (or stopped being) is saved again. */
async function takeTaps(r, key, space) {
  const o = E.isE2E(r.taps) ? await E.openRow(key, 'taps', { taps: r.taps }) : { taps: r.taps ?? null };
  if (o?.taps && (key || !r.space.e2e) && E.isE2E(r.taps) !== !!r.space.e2e) {
    tapsOut(space, o.taps, r.space.e2e).then((taps) => api('PUT', `/api/spaces/${space}/quick`, { taps })).catch(() => {});
  }
  return o?.taps ?? null;
}

const clearTaps = () => { for (const k of Object.keys(localStorage)) if (k === 'heartmap-missed' || k === 'heartmap-push-asked' || k.startsWith(TAPS_AT) || k.startsWith('heartmap-seen:') || k.startsWith('heartmap-wall:')) localStorage.removeItem(k); };

let signingOut = false;
/** Forgets a space on this device: its copy, key, unsent changes and cached photos. */
async function forgetSpace(id) {
  closeLive(id);
  for (const k of [seenKey(id), wallKey(id), ...Object.keys(localStorage).filter((x) => x.startsWith(draftsOf(id))), `${TAPS_AT}:${id}`, `heartmap-as:${id}`, `heartmap-look:${id}`]) localStorage.removeItem(k);
  state.spaces = state.spaces.filter((s) => s.id !== id);
  if (state.spaceId === id) { Object.assign(state, blank(), { spaceId: null }); syncing = null; syncAgain = false; clearTimeout(saveTimer); }
  emit('forgot', id);
  await forgetKey(id);
  await kvDel(`space:${id}`).catch(() => {});
  await kvDelPrefix(`space:${id}#`).catch(() => {});
  await outboxDrop(id).catch(() => {});
  await countPending();
  for (const name of ['heartmap-photos', 'heartmap-videos']) {
    const cache = await globalThis.caches?.open(name).catch(() => null);
    if (cache) for (const req of await cache.keys().catch(() => [])) if (req.url.includes(`/api/spaces/${id}/`)) await cache.delete(req).catch(() => {});
  }
  persist();
}
/** Forgets a space and, if it was on screen, opens another one the person is in. */
async function dropSpace(id) {
  const shown = state.spaceId === id;
  await forgetSpace(id);
  if (shown && !state.spaceId && state.spaces.length) await switchSpace(state.spaces.at(-1).id);
  emit('change');
  await loadMe().catch(() => {});
}
/** Everything about the account this device was signed in to. */
async function forgetAll() {
  await globalThis.HeartmapNative?.widget?.clear().catch(() => {}); // nothing of theirs stays on the Home Screen
  // With a kid on screen only their space is listed; the parent's others are in the saved state.
  const saved = (await kvGet('state').catch(() => null))?.spaces || [];
  for (const id of new Set([state.spaceId, ...state.spaces.map((s) => s.id), ...saved.map((s) => s.id)])) if (id) await forgetSpace(id);
  await tx('outbox', 'readwrite', (s) => s.clear()).catch(() => {});
  state.pending = 0;
  state.bell = null;
}
/** Leaves the space on screen for good. Your moments and comments stay with the others; if nobody else joined it,
 *  it is erased. */
export async function leaveSpace() {
  const id = state.spaceId;
  await api('POST', `/api/spaces/${id}/leave`);
  await dropSpace(id);
}
/** A vote to remove someone (or, with undo, taking it back). Returns {removed, votes, needed}. */
export async function voteRemove(id, undo = false) {
  const r = await api(undo ? 'DELETE' : 'POST', `/api/spaces/${state.spaceId}/people/${id}/remove`);
  await sync();
  return r;
}
export const removals = () => (state.removals || []).filter((r) => state.people[r.person] && !state.people[r.person].gone);

/** Deletes this person's account and data on the server, then clears this device. */
export async function deleteMyData() {
  await api('DELETE', '/api/me');
  await forgetAll();
  signingOut = false;
  state.token = null;
  closeAll(); clearTimeout(saveTimer);
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
  for (const name of ['heartmap-photos', 'heartmap-videos']) await globalThis.caches?.delete(name).catch(() => {});
  localStorage.removeItem('heartmap-lock');
  clearTaps();
  location.replace(globalThis.HeartmapNative ? '/' : '/app');
}
export async function signOutHere() {
  if (signingOut) return;
  signingOut = true;
  try { await api('DELETE', '/api/devices/this'); } catch { /* signed out anyway */ }
  await forgetAll();
  state.token = null;
  closeAll(); clearTimeout(saveTimer);
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
  for (const name of ['heartmap-photos', 'heartmap-videos']) await globalThis.caches?.delete(name).catch(() => {});
  localStorage.removeItem('heartmap-lock');
  clearTaps();
  location.replace(globalThis.HeartmapNative ? '/' : '/app');
}

// ---------- private spaces (end-to-end) ----------
// The space key lives in IndexedDB on this device only. Rows are opened as they arrive and kept open here, so the
// rest of the app never sees encrypted text; they are sealed again only on the way out (send).

const keys = new Map();
let pendingKey = null; // handed over with a join approval; kept once the space's key_check matches
// In the iPhone app the key is also kept in the iOS Keychain, which survives iOS clearing the web view's storage.
const keychain = () => globalThis.HeartmapNative?.keychain || null;
export async function spaceKey(id = state.spaceId) {
  if (!id) return null;
  if (keys.has(id)) return keys.get(id);
  let k = (await kvGet(`e2e:${id}`).catch(() => null)) || null;
  if (!k && keychain()) {
    const text = await keychain().get(`e2e:${id}`).catch(() => null);
    if (text) { k = await E.keyFromText(text).catch(() => null); if (k) await kvSet(`e2e:${id}`, k).catch(() => {}); }
  }
  if (k) keys.set(id, k);
  return k;
}
async function saveKey(id, key) {
  keys.set(id, key);
  await kvSet(`e2e:${id}`, key);
  if (keychain()) await keychain().set(`e2e:${id}`, await E.keyToText(key)).catch(() => {});
}
async function forgetKey(id) {
  if (!id) return;
  keys.delete(id);
  await tx('kv', 'readwrite', (s) => s.delete(`e2e:${id}`)).catch(() => {});
  await keychain()?.remove(`e2e:${id}`).catch(() => {});
}
async function deviceKeys() {
  let d = await kvGet('device-ecdh').catch(() => null);
  if (!d) { d = await E.newDeviceKeys(); await kvSet('device-ecdh', d); }
  return d;
}
export const isPrivate = () => !!state.space?.e2e;
/** This device can read the space: it isn't private, or it has the key. */
export const canRead = () => !isPrivate() || !!state.hasKey;

/** The space key for a sync result: the one kept here, or one handed over that matches the space's key check. */
async function keyFor(r, space) {
  let key = await spaceKey(space);
  const check = r.space?.key_check;
  if (key || !check) return key;
  const found = [];
  pendingKey ??= await kvGet('e2e-offer').catch(() => null) || null;
  if (pendingKey) found.push(pendingKey);
  if (r.my_key?.wrapped) {
    const d = await deviceKeys();
    if (d.pub === r.my_key.pub) found.push(await E.unwrap(r.my_key.wrapped, d.privateKey, d.pub).catch(() => null));
  }
  for (const k of found) {
    if (k && await E.keyCheck(k) === check) {
      await saveKey(space, k);
      if (k === pendingKey) { pendingKey = null; await kvDel('e2e-offer').catch(() => {}); }
      return k;
    }
  }
  return null;
}

const LOCKED = '🔒 Locked on this device';
const clip = (v) => (typeof v === 'string' && v.length > 200 ? v.slice(0, 199) + '…' : v);
/** Opens encrypted rows in a sync result in place. Rows this device can't open yet get a placeholder. True if any. */
async function openIncoming(r, key) {
  let locked = false;
  const open = async (kind, row) => {
    if (row.deleted) return row;
    const first = E.PACKED[kind][0];
    const e2e = E.isE2E(row[first]);
    const o = await E.openRow(key, kind, row);
    if (o) return { ...o, e2e };
    locked = true;
    return { ...row, [first]: LOCKED, locked: true, e2e };
  };
  r.moments = await Promise.all((r.moments || []).map((m) => open('moment', m)));
  r.comments = await Promise.all((r.comments || []).map((c) => open('comment', c)));
  r.posts = await Promise.all((r.posts || []).map((p) => open('post', p)));
  r.post_comments = await Promise.all((r.post_comments || []).map((c) => open('comment', c)));
  r.notes = await Promise.all((r.notes || []).map((n) => open('note', n)));
  // Edit history keeps the old and new encrypted title blobs; this turns them back into field changes.
  r.edits = await Promise.all((r.edits || []).map(async (e) => {
    const t = e.changes?.title;
    if (!t || !(E.isE2E(t[0]) || E.isE2E(t[1]))) return e;
    const unpack = (v) => (E.isE2E(v) ? E.openRow(key, 'moment', { title: v }) : { title: v });
    const [a, b] = await Promise.all(t.map(unpack));
    const changes = { ...e.changes };
    delete changes.title;
    if (a && b) {
      for (const f of ['title', 'place_name', 'note']) if ((a[f] ?? null) !== (b[f] ?? null)) changes[f] = [clip(a[f] ?? null), clip(b[f] ?? null)];
      if (!changes.place_name && (a.lat !== b.lat || a.lng !== b.lng)) changes.pin = [a.lat != null, b.lat != null];
    }
    return { ...e, changes };
  }));
  return locked;
}

/** A change about to be sent, sealed if the space is private. Without the key it waits in the outbox. */
async function sealOut(op) {
  const e2e = op.space === state.spaceId && state.space ? isPrivate() : !!state.spaces.find((s) => s.id === op.space)?.e2e;
  if (!e2e || !['moment', 'comment', 'note', 'post', 'photo'].includes(op.type)) return op;
  const key = await spaceKey(op.space);
  if (!key) throw new NoKeyYet();
  if (op.type === 'photo') {
    const seal = async (b) => new Blob([await E.sealBytes(key, await b.arrayBuffer())], { type: 'application/octet-stream' });
    return { ...op, full: await seal(op.full), thumb: await seal(op.thumb), ...(op.video && { seal: key }) }; // a video is sealed piece by piece (sendVideo)
  }
  return { ...op, body: await E.sealRow(key, op.type, op.body) };
}

/** Asks (or stops asking) to make the space private, or to turn Private off. Everyone who joined has to agree. */
export async function votePrivacy(want) { await api('POST', `/api/spaces/${state.spaceId}/privacy`, { want }); await sync(); }
export async function declinePrivacy() { await api('DELETE', `/api/spaces/${state.spaceId}/privacy`); await sync(); }
/** Once everyone agreed: makes the key here, then turns Private on. Returns the recovery key to show. */
export async function startPrivate() {
  const space = state.spaceId, key = await E.newSpaceKey();
  await saveKey(space, key); // kept first, so the key can't be lost between the server saying yes and here
  try {
    await api('POST', `/api/spaces/${space}/privacy/start`, { key_check: await E.keyCheck(key) });
  } catch (e) {
    await forgetKey(space);
    throw e;
  }
  await sync();
  return E.recoveryCode(key);
}
export async function stopPrivate() { await api('POST', `/api/spaces/${state.spaceId}/privacy/stop`); await sync(); }
export async function recoveryKey() { const k = await spaceKey(); return k ? E.recoveryCode(k) : null; }
export async function useRecoveryKey(code) {
  const space = state.spaceId, check = state.space?.key_check;
  const k = await E.fromRecoveryCode(code);
  if (await E.keyCheck(k) !== check) throw new Error('That recovery key isn\u2019t for this space.');
  await saveKey(space, k);
  if (space === state.spaceId) state.rev = 0;
  await sync();
}
/** Asks the other devices in the space for the key. Returns { id, check }: the 6-digit number to compare. */
export async function askForKey() {
  const space = state.spaceId, d = await deviceKeys();
  const r = await api('POST', `/api/spaces/${space}/privacy/keys`, { pub: d.pub });
  const asked = { id: r.id, check: await E.pubCheck(d.pub, 6) };
  if (space !== state.spaceId) return asked;
  state.keyRequest = asked;
  emit('change');
  await sync();
  return state.keyRequest;
}
export const keyRequests = () => state.keyRequests || [];
export async function answerKeyRequest(id, approve) {
  const k = keyRequests().find((x) => x.id === id), space = state.spaceId;
  const key = await spaceKey(space);
  if (approve && (!k || !key)) throw new Error('This device can\u2019t hand over the key.');
  await api('POST', `/api/spaces/${space}/privacy/keys/${id}`, approve ? { wrapped: await E.wrapFor(key, k.pub) } : { deny: true });
  await sync();
}

/** The export file, with a private space's text opened here first. */
export async function exportFile(space = state.spaceId, { files = false } = {}) {
  const file = await api('GET', `/api/spaces/${space}/export${files ? '?files=1' : ''}`);
  const key = await spaceKey(space);
  return key ? openExport(file, key) : file;
}

/** The Private space's words in an export file (its own or a locked backup's), opened with `key`. Words the key
 *  can't open stay as they are. Changes `file` and resolves it. */
export async function openExport(file, key) {
  const open = async (kind, v) => (E.isE2E(v) ? E.openRow(key, kind, { [E.PACKED[kind][0]]: v }) : null);
  for (const m of file.moments || []) {
    const o = await open('moment', m.title);
    if (o) {
      m.title = o.title;
      if (o.place_name) m.place = o.place_name; else delete m.place;
      if (o.lat != null) { m.lat = o.lat; m.lng = o.lng; }
      if (o.note) m.note = o.note;
    }
    for (const c of m.comments || []) { const oc = await open('comment', c.text); if (oc) c.text = oc.body; }
  }
  for (const p of file.wall || []) {
    const o = await open('post', p.text);
    if (o) { if (o.body) p.text = o.body; else delete p.text; }
    for (const c of p.comments || []) { const oc = await open('comment', c.text); if (oc) c.text = oc.body; }
  }
  for (const n of [...(file.little_things || []), ...(file.gift_ideas || [])]) {
    const o = await open('note', n.text);
    if (o) { n.text = o.body; if (o.label) n.label = o.label; }
  }
  return file;
}

// Changing over: after Private is turned on (or off), each device re-saves the rows it can see that are still the
// other way, a batch at a time. Rows only someone else can see (their gift ideas, private moments they were at)
// change over when their device next opens Heartmap.
let converting = null, convertTimer = null, convertFailed = 0;
function convertSoon() { clearTimeout(convertTimer); convertTimer = setTimeout(() => convert().catch(() => {}), 800); }
async function convert() {
  if (converting || !state.space?.unconverted || !state.online || Date.now() - convertFailed < 60e3) return;
  const on = isPrivate(), space = state.spaceId;
  const key = await spaceKey(space);
  if (!key || (await outboxAll()).some((o) => o.space === space) || state.spaceId !== space || converting) return;
  const base = `/api/spaces/${space}`;
  const todo = (row) => row && !row.deleted && !row.locked && !row.pending && !!row.e2e !== on;
  const out = (kind, body) => (on ? E.sealRow(key, kind, body) : body);
  let n = 0;
  converting = (async () => {
    for (const m of Object.values(state.moments).filter(todo)) {
      if (n++ >= 40 || state.spaceId !== space) return;
      await api('PUT', `${base}/moments/${m.id}`, { ...(await out('moment', momentBody(m))), reseal: true });
      m.e2e = on;
    }
    for (const c of Object.values(state.comments).filter(todo)) {
      if (n++ >= 40 || state.spaceId !== space) return;
      await api('PUT', `${base}/comments/${c.id}`, { ...(await out('comment', { ...(c.post_id ? { post_id: c.post_id } : { moment_id: c.moment_id }), body: c.body })), reseal: true });
      c.e2e = on;
    }
    for (const p of Object.values(state.posts).filter(todo)) {
      if (n++ >= 40 || state.spaceId !== space) return;
      await api('PUT', `${base}/posts/${p.id}`, { ...(await out('post', { kind: p.kind, body: p.body })), reseal: true });
      p.e2e = on;
    }
    for (const x of Object.values(state.notes).filter(todo)) {
      if (n++ >= 40 || state.spaceId !== space) return;
      await api('PUT', `${base}/notes/${x.id}`, { ...(await out('note', { kind: x.kind, about: x.about, label: x.label, body: x.body, done: x.done })), reseal: true });
      x.e2e = on;
    }
    for (const p of Object.values(state.photos).filter((p) => p.stored && todo(p))) {
      if (n++ >= 40 || state.spaceId !== space) return;
      const get = async (size) => E.openBytes(key, await (await api('GET', photoKey(p.id, size, space), undefined, { raw: true })).arrayBuffer());
      const [full, thumb] = await Promise.all([get('f'), get('t')]);
      const blob = async (b) => (on ? new Blob([await E.sealBytes(key, b)], { type: 'application/octet-stream' }) : new Blob([b], { type: 'image/jpeg' }));
      const f = new FormData();
      for (const k of ['id', 'moment_id', 'post_id', 'person_id', 'width', 'height', 'taken_at']) if (p[k] != null) f.set(k, p[k]);
      f.set('full', await blob(full), 'photo.jpg');
      f.set('thumb', await blob(thumb), 'thumb.jpg');
      f.set('reseal', '1');
      if (p.video) {
        // Pieces are read one way or the other each on its own, so a change over cut short leaves it playable.
        const op = { space, id: p.id, video: await videoBlob(p, space), seal: on ? key : null };
        f.set('video', await sendVideo(op));
        f.set('duration', p.duration);
      }
      await api('POST', `${base}/photos`, f);
      p.e2e = on;
    }
  })().catch((e) => { console.warn('changing over', e); convertFailed = Date.now(); n = 0; }).finally(() => { converting = null; if (n) sync(); });
  return converting;
}
