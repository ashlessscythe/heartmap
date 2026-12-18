// The app's data: a copy of the space kept in IndexedDB, an outbox of changes made offline, sync with the worker,
// and the live socket that tells this phone when the other one changed something.

import { shrinkPhoto, uid, timezone } from './util.js';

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
const outboxAll = () => tx('outbox', 'readonly', (s) => s.getAll());
const outboxAdd = (op) => tx('outbox', 'readwrite', (s) => s.add(op));
const outboxDel = (seq) => tx('outbox', 'readwrite', (s) => s.delete(seq));

// ---------- state ----------

export const state = {
  token: null, account: null, spaceId: null, meId: null, rev: 0,
  space: null, people: {}, moments: {}, photos: {}, edits: {}, comments: {}, notes: {},
  pending: 0, online: navigator.onLine, syncing: false, loaded: false,
};
const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (type, data) => { for (const fn of listeners) try { fn(type, data); } catch (e) { console.error(e); } };

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { token, account, spaceId, meId, rev, space, people, moments, photos, edits, comments, notes } = state;
    kvSet('state', { account, spaceId, meId, rev, space, people, moments, photos, edits, comments, notes }).catch(() => {});
    if (token) kvSet('token', token).catch(() => {});
  }, 150);
}

/** Everyone in the space now. Someone who left stays in state.people so their moments and comments keep a name. */
export const people = () => Object.values(state.people).filter((p) => !p.deleted && !p.gone);
export const me = () => state.people[state.meId];
/** The real people besides you (not profiles on this phone). */
export const others = () => people().filter((p) => p.id !== state.meId && !p.local);
/** Profiles that live on this phone: a solo journal's selves, headmates, companions. */
export const profiles = () => people().filter((p) => p.local);
/** Who is writing on this device: you, or one of the profiles. */
export function actingId() {
  const id = localStorage.getItem(`heartmap-as:${state.spaceId}`);
  return id && state.people[id]?.local && !state.people[id].deleted ? id : state.meId;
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
const shown = (m) => m && !m.deleted && !(m.discreet && presenting());
const photoShown = (p) => !p.deleted && !(p.discreet && presenting()) && shown(state.moments[p.moment_id]);
export const moments = () => Object.values(state.moments).filter(shown);
export const isShown = shown;
export const photosOf = (mid) => Object.values(state.photos).filter((p) => p.moment_id === mid && photoShown(p));
export const editsOf = (mid) => Object.values(state.edits || {}).filter((e) => e.moment_id === mid).sort((a, b) => a.at - b.at);
export const commentsOf = (mid) => Object.values(state.comments || {}).filter((c) => !c.deleted && c.moment_id === mid).sort((a, b) => a.created_at - b.created_at);
/** Notes about a person, oldest first: kind 'thing' (shared) or 'gift' (yours alone). */
export const notesAbout = (pid, kind) => Object.values(state.notes || {}).filter((n) => !n.deleted && n.about === pid && n.kind === kind)
  .sort((a, b) => a.created_at - b.created_at);
export const allPhotos = () => Object.values(state.photos).filter(photoShown);

// ---------- API ----------

// In the iPhone app (native/), pages load from capacitor://localhost and the worker is elsewhere.
const API = globalThis.HeartmapNative?.api || '';
const wsBase = () => (API ? API.replace(/^http/, 'ws') : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`);

export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
export async function api(method, path, body, { raw = false, as = null } = {}) {
  const headers = {};
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  if (as && as !== state.meId) headers['x-heartmap-as'] = as;
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  let r;
  try { r = await fetch(API + path, { method, headers, body: payload }); } catch { throw new ApiError(0, 'You seem to be offline.'); }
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
  if (saved && state.token) Object.assign(state, saved);
  state.pending = (await outboxAll().catch(() => [])).length;
  state.loaded = true;
  addEventListener('online', () => { state.online = true; emit('net'); flush(); sync(); });
  addEventListener('offline', () => { state.online = false; emit('net'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.spaceId) { sync(); connectLive(); } });
}

async function useAccount({ account, token }) {
  state.token = token; state.account = account;
  await kvSet('token', token);
}
export async function newAccount() {
  if (state.token) return;
  await useAccount(await api('POST', '/api/account', { label: deviceLabel() }));
}
export async function claimLink(code) {
  await useAccount(await api('POST', '/api/link/claim', { code, label: deviceLabel() }));
  await loadMe();
}
function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser';
  return os;
}

/** Picks the space this device shows (the newest one the account is in). */
export async function loadMe() {
  const r = await api('GET', '/api/me');
  state.account = r.account;
  state.push = r.push;
  const s = r.spaces.at(-1);
  if (!s) { state.spaceId = null; persist(); return r; }
  if (s.id !== state.spaceId) Object.assign(state, { spaceId: s.id, meId: s.me, rev: 0, people: {}, moments: {}, photos: {}, edits: {}, comments: {}, notes: {} });
  persist();
  await sync();
  connectLive();
  return r;
}

export async function createSpace({ myName, names, local = [] }) {
  await newAccount();
  const r = await api('POST', '/api/spaces', { me: { name: myName, timezone: timezone() }, others: [...names.map((name) => ({ name })), ...local.map((name) => ({ name, local: true }))] });
  await loadMe();
  return r;
}
/** A sign-back-in link asks to sign this device in as that person. Someone in the space approves it first. */
export async function rejoin(code) {
  const r = await api('POST', `/api/invites/${encodeURIComponent(code)}/rejoin`, { label: deviceLabel() });
  return savePending({ ...r, kind: 'rejoin' });
}
// A request waiting for approval survives a reload: it lives in localStorage until it's settled.
const PENDING = 'heartmap-pending';
function savePending(p) { localStorage.setItem(PENDING, JSON.stringify(p)); return p; }
export function pending() { try { const p = JSON.parse(localStorage.getItem(PENDING)); return p && p.expires_at > Date.now() ? p : null; } catch { return null; } }
export const dropPending = () => localStorage.removeItem(PENDING);
/** Asks once whether the request was approved. Returns 'pending', 'approved' (and signs in), 'denied' or 'expired'. */
export async function checkPending() {
  const p = pending();
  if (!p) return 'expired';
  const r = await api('GET', `/api/requests/${p.request}?s=${encodeURIComponent(p.secret)}`);
  if (r.status === 'pending') return 'pending';
  dropPending();
  if (r.status !== 'approved') return r.status === 'done' ? 'expired' : r.status;
  if (p.kind === 'rejoin') {
    Object.assign(state, { spaceId: null, meId: null, rev: 0, people: {}, moments: {}, photos: {}, edits: {}, comments: {}, notes: {} });
    await useAccount(r);
  }
  await loadMe();
  return 'approved';
}
export async function answerRequest(id, approve) {
  await api('POST', `/api/spaces/${state.spaceId}/requests/${id}`, { approve });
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
export async function acceptInvite(code) {
  await newAccount();
  const r = await api('POST', `/api/invites/${encodeURIComponent(code)}/accept`, { timezone: timezone(), label: deviceLabel() });
  return savePending({ ...r, kind: 'invite' });
}

// ---------- sync ----------

let syncing = null, syncAgain = false;
export function sync() {
  if (!state.spaceId || !state.token) return Promise.resolve();
  // A change that lands while a sync is in flight may be newer than what that sync asked for: go once more after it.
  if (syncing) { syncAgain = true; return syncing; }
  syncing = (async () => {
    state.syncing = true; emit('net');
    try {
      const pendingIds = new Set((await outboxAll()).map((o) => o.id));
      const r = await api('GET', `/api/spaces/${state.spaceId}/sync?since=${state.rev}`);
      if (state.rev === 0) { state.people = {}; state.moments = {}; state.photos = {}; state.edits = {}; state.comments = {}; state.notes = {}; }
      state.edits ??= {}; state.comments ??= {}; state.notes ??= {};
      state.space = r.space;
      state.removals = r.removals || [];
      state.requests = r.requests || [];
      for (const p of r.people) state.people[p.id] = p;
      for (const m of r.moments) if (!pendingIds.has(m.id)) state.moments[m.id] = m;
      for (const p of r.photos) if (!pendingIds.has(p.id)) state.photos[p.id] = p;
      for (const e of r.edits || []) state.edits[e.id] = e;
      for (const c of r.comments || []) if (!pendingIds.has(c.id)) state.comments[c.id] = c;
      for (const n of r.notes || []) if (!pendingIds.has(n.id)) state.notes[n.id] = n;
      state.rev = r.rev;
      persist();
      emit('change');
    } catch (e) {
      if (e.status === 403) { dropSpace(); emit('removed'); loadMe().catch(() => {}); }
    } finally {
      state.syncing = false; syncing = null; emit('net');
      if (syncAgain) { syncAgain = false; sync(); }
    }
  })();
  return syncing;
}

// ---------- outbox: every change is saved here first, then sent ----------

async function queue(op) {
  op.as = actingId();
  await outboxAdd(op);
  state.pending++;
  persist();
  emit('change');
  flush();
}

let flushing = null;
export function flush() {
  if (!state.token || !state.spaceId) return Promise.resolve();
  flushing ??= (async () => {
    try {
      for (const op of await outboxAll()) {
        try {
          await send(op);
        } catch (e) {
          if (e.status === 0 || e.status >= 500 || e.status === 429) break; // offline or busy: try again later
          emit('error', `Couldn't save a change: ${e.message}`);
          if (op.type === 'moment' || op.type === 'photo' || op.type === 'comment' || op.type === 'note') { delete state[{ moment: 'moments', photo: 'photos', comment: 'comments', note: 'notes' }[op.type]][op.id]; state.rev = 0; }
        }
        await outboxDel(op.seq);
        state.pending = Math.max(0, state.pending - 1);
        if (op.type === 'moment' && state.moments[op.id]) state.moments[op.id].pending = false;
        if (op.type === 'photo' && state.photos[op.id]) state.photos[op.id].pending = false;
        if (op.type === 'comment' && state.comments[op.id]) state.comments[op.id].pending = false;
        if (op.type === 'note' && state.notes[op.id]) state.notes[op.id].pending = false;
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
  const base = `/api/spaces/${op.space}`;
  const o = { as: op.as };
  if (op.type === 'moment') return api('PUT', `${base}/moments/${op.id}`, op.body, o);
  if (op.type === 'deleteMoment') return api('DELETE', `${base}/moments/${op.id}`, undefined, o);
  if (op.type === 'deletePhoto') return api('DELETE', `${base}/photos/${op.id}`, undefined, o);
  if (op.type === 'comment') return api('PUT', `${base}/comments/${op.id}`, op.body, o);
  if (op.type === 'deleteComment') return api('DELETE', `${base}/comments/${op.id}`, undefined, o);
  if (op.type === 'note') return api('PUT', `${base}/notes/${op.id}`, op.body, o);
  if (op.type === 'deleteNote') return api('DELETE', `${base}/notes/${op.id}`, undefined, o);
  if (op.type === 'photo') {
    const f = new FormData();
    for (const k of ['id', 'moment_id', 'width', 'height', 'taken_at']) if (op.body[k] != null) f.set(k, op.body[k]);
    f.set('full', op.full, 'photo.jpg');
    f.set('thumb', op.thumb, 'thumb.jpg');
    const r = await api('POST', `${base}/photos`, f, o);
    const cache = await globalThis.caches?.open('heartmap-photos').catch(() => null);
    if (cache) {
      await cache.put(API + photoKey(op.id, 'f'), new Response(op.full)).catch(() => {});
      await cache.put(API + photoKey(op.id, 't'), new Response(op.thumb)).catch(() => {});
    }
    return r;
  }
}

export async function saveMoment(m) {
  const id = m.id || uid();
  const body = {
    kind: m.kind, title: m.title, place_name: m.place_name || null, lat: m.lat ?? null, lng: m.lng ?? null,
    starts_at: m.starts_at, ends_at: m.ends_at || null, sticker: m.sticker || null, note: m.note || null,
    favorite: !!m.favorite, with: m.with || [], yearly: m.kind === 'milestone' && !!m.yearly, private: !!m.private, discreet: !!m.discreet,
    postponed: m.kind === 'plan' && !!m.postponed,
  };
  const old = state.moments[id];
  state.moments[id] = { ...old, ...body, id, written_by: old?.written_by || actingId(), deleted: false, pending: true };
  await queue({ type: 'moment', space: state.spaceId, id, body });
  return id;
}
export async function deleteMoment(id) {
  if (state.moments[id]) state.moments[id].deleted = true;
  await queue({ type: 'deleteMoment', space: state.spaceId, id });
}
export async function saveComment(momentId, body, id = uid()) {
  const old = state.comments[id];
  state.comments[id] = { ...old, id, moment_id: momentId, person_id: actingId(), body, created_at: old?.created_at || Date.now(), edited: !!old, deleted: false, pending: true };
  await queue({ type: 'comment', space: state.spaceId, id, body: { moment_id: momentId, body } });
}
export async function deleteComment(id) {
  if (state.comments[id]) state.comments[id].deleted = true;
  await queue({ type: 'deleteComment', space: state.spaceId, id });
}
/** A little thing to remember about someone (everyone in the space sees it) or a gift idea (only you do). */
export async function saveNote({ id = uid(), kind, about, label = null, body, done = false }) {
  const old = state.notes[id];
  const author = old?.author || (kind === 'gift' ? state.meId : actingId());
  state.notes[id] = { ...old, id, kind, about, label, body, done: !!done, author, created_at: old?.created_at || Date.now(), deleted: false, pending: true };
  await queue({ type: 'note', space: state.spaceId, id, body: { kind, about, label, body, done: !!done } });
  return id;
}
export async function deleteNote(id) {
  if (state.notes[id]) state.notes[id].deleted = true;
  await queue({ type: 'deleteNote', space: state.spaceId, id });
}
export async function addPhoto(momentId, file) {
  const s = await shrinkPhoto(file);
  const id = uid();
  state.photos[id] = { id, moment_id: momentId, width: s.width, height: s.height, taken_at: s.taken_at, stored: true, pending: true };
  localBlobs.set(id + 't', URL.createObjectURL(s.thumb));
  localBlobs.set(id + 'f', URL.createObjectURL(s.full));
  await queue({ type: 'photo', space: state.spaceId, id, body: { id, moment_id: momentId, width: s.width, height: s.height, taken_at: s.taken_at }, full: s.full, thumb: s.thumb });
  return id;
}
export async function deletePhoto(id) {
  if (state.photos[id]) state.photos[id].deleted = true;
  await queue({ type: 'deletePhoto', space: state.spaceId, id });
}

// ---------- photos on screen ----------

const localBlobs = new Map();
const photoKey = (id, size) => `/api/spaces/${state.spaceId}/photos/${id}${size === 't' ? '?size=t' : ''}`;
const inflight = new Map();
/** An URL an <img> can show: the outside link, a blob from this phone, or the photo fetched once and cached. */
export function photoUrl(p, size = 't') {
  if (p.url) return Promise.resolve(p.url);
  const k = p.id + size;
  if (localBlobs.has(k)) return Promise.resolve(localBlobs.get(k));
  if (inflight.has(k)) return inflight.get(k);
  const job = (async () => {
    const cache = await globalThis.caches?.open('heartmap-photos').catch(() => null);
    let res = cache && await cache.match(API + photoKey(p.id, size)).catch(() => null);
    if (!res) {
      res = await api('GET', photoKey(p.id, size), undefined, { raw: true });
      if (cache) await cache.put(API + photoKey(p.id, size), res.clone()).catch(() => {});
    }
    const url = URL.createObjectURL(await res.blob());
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

let ws = null, wsTimer = null, wsBackoff = 1000, pingTimer = null;
export function connectLive() {
  if (!state.spaceId || !state.token || (ws && ws.readyState <= 1)) return;
  clearTimeout(wsTimer);
  try {
    ws = new WebSocket(`${wsBase()}/api/spaces/${state.spaceId}/live`, ['heartmap', state.token]);
  } catch { return; }
  ws.onopen = () => { wsBackoff = 1000; clearInterval(pingTimer); pingTimer = setInterval(() => ws?.readyState === 1 && ws.send('ping'), 25e3); sync(); };
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    let msg; try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'changed' && msg.rev > state.rev) sync();
    if (msg.type === 'tap') emit('tap', msg);
  };
  ws.onclose = () => {
    clearInterval(pingTimer);
    ws = null;
    if (document.visibilityState !== 'visible') return;
    wsTimer = setTimeout(connectLive, wsBackoff);
    wsBackoff = Math.min(wsBackoff * 2, 60e3);
  };
}

let signingOut = false;
/** Forgets this space on this device: its copy, unsent changes and cached photos. */
function dropSpace() {
  Object.assign(state, { spaceId: null, meId: null, rev: 0, space: null, removals: [], people: {}, moments: {}, photos: {}, edits: {}, comments: {}, notes: {}, pending: 0 });
  tx('outbox', 'readwrite', (s) => s.clear()).catch(() => {});
  globalThis.caches?.delete('heartmap-photos').catch(() => {});
  persist();
  emit('change');
}
/** Leaves the space for good. Your moments and comments stay with the others. */
export async function leaveSpace() {
  await api('POST', `/api/spaces/${state.spaceId}/leave`);
  ws?.close();
  dropSpace();
  await loadMe();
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
  signingOut = false;
  state.token = null;
  ws?.close();
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
  await globalThis.caches?.delete('heartmap-photos').catch(() => {});
  localStorage.removeItem('heartmap-lock');
  location.replace('/');
}
export async function signOutHere() {
  if (signingOut) return;
  signingOut = true;
  try { await api('DELETE', '/api/devices/this'); } catch { /* signed out anyway */ }
  state.token = null;
  ws?.close();
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
  await globalThis.caches?.delete('heartmap-photos').catch(() => {});
  localStorage.removeItem('heartmap-lock');
  location.replace('/');
}
