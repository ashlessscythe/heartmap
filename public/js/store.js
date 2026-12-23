// The app's data: a copy of the space kept in IndexedDB, an outbox of changes made offline, sync with the worker,
// and the live socket that tells this phone when the other one changed something.

import { shrinkPhoto, uid, timezone } from './util.js';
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
/** A moment's photos in their order: any someone arranged first (the first is the cover), then the rest as added. */
export const photosOf = (mid) => Object.values(state.photos).filter((p) => p.moment_id === mid && photoShown(p)).sort((a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity));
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
export async function api(method, path, body, { raw = false, as = null, headers: extra = {} } = {}) {
  // x-heartmap-e2e: this app can read private spaces (older ones are shown a placeholder instead of encrypted text).
  const headers = { 'x-heartmap-e2e': '1', ...extra };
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
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.spaceId) { sync(); connectLive(); fetchTaps(); } });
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
  state.apns = !!r.apns;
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
  const d = await deviceKeys();
  const r = await api('POST', `/api/invites/${encodeURIComponent(code)}/rejoin`, { label: deviceLabel(), pub: d.pub });
  return savePending({ ...r, check: await E.pubCheck(d.pub), kind: 'rejoin' });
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
  const r = await api('GET', `/api/requests/${p.request}`, undefined, { headers: { 'x-heartmap-secret': p.secret } });
  if (r.status === 'pending') return 'pending';
  dropPending();
  if (r.status !== 'approved') return r.status === 'done' ? 'expired' : r.status;
  // A private space's key, wrapped for this device by the phone that let it in.
  if (r.key?.wrapped) {
    const d = await deviceKeys();
    if (d.pub === r.key.pub) pendingKey = await E.unwrap(r.key.wrapped, d.privateKey, d.pub).catch(() => null);
  }
  if (p.kind === 'rejoin') {
    Object.assign(state, { spaceId: null, meId: null, rev: 0, people: {}, moments: {}, photos: {}, edits: {}, comments: {}, notes: {} });
    await useAccount(r);
  }
  await loadMe();
  return 'approved';
}
export async function answerRequest(id, approve) {
  const req = requests().find((x) => x.id === id);
  let wrapped;
  if (approve && req?.pub) {
    // The number shown is worked out here from the device's key, so a key swapped on the way would not match.
    if (await E.pubCheck(req.pub) !== String(req.check)) throw new Error('The numbers don\u2019t match. Don\u2019t let this device in.');
    const key = isPrivate() ? await spaceKey() : null;
    if (key) wrapped = await E.wrapFor(key, req.pub);
  }
  await api('POST', `/api/spaces/${state.spaceId}/requests/${id}`, { approve, wrapped });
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
  const d = await deviceKeys();
  const r = await api('POST', `/api/invites/${encodeURIComponent(code)}/accept`, { timezone: timezone(), label: deviceLabel(), pub: d.pub });
  return savePending({ ...r, check: await E.pubCheck(d.pub), kind: 'invite' });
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
      const outbox = await outboxAll();
      const pendingIds = new Set(outbox.map((o) => o.id));
      // A new photo order not sent yet stays on screen over what the server still has.
      const ordering = new Set(outbox.filter((o) => o.type === 'photoOrder').map((o) => o.body.moment_id));
      let r = await api('GET', `/api/spaces/${state.spaceId}/sync?since=${state.rev}`);
      const key = await keyFor(r);
      // The key just arrived: what came before it was kept locked, so start over.
      if (key && state.locked && state.rev) { state.rev = 0; r = await api('GET', `/api/spaces/${state.spaceId}/sync?since=0`); }
      const locked = await openIncoming(r, key);
      state.locked = locked || (state.rev !== 0 && state.locked);
      state.hasKey = !!key;
      state.keyRequests = await Promise.all((r.key_requests || []).map(async (k) => ({ ...k, check: await E.pubCheck(k.pub, 6) })));
      if (key || !r.space.e2e) state.keyRequest = null;
      if (state.rev === 0) { state.people = {}; state.moments = {}; state.photos = {}; state.edits = {}; state.comments = {}; state.notes = {}; }
      state.edits ??= {}; state.comments ??= {}; state.notes ??= {};
      state.space = r.space;
      state.removals = r.removals || [];
      state.requests = r.requests || [];
      for (const p of r.people) state.people[p.id] = p;
      for (const m of r.moments) if (!pendingIds.has(m.id)) state.moments[m.id] = m;
      for (const p of r.photos) if (!pendingIds.has(p.id)) state.photos[p.id] = ordering.has(p.moment_id) ? { ...p, pos: state.photos[p.id]?.pos } : p;
      for (const e of r.edits || []) state.edits[e.id] = e;
      for (const c of r.comments || []) if (!pendingIds.has(c.id)) state.comments[c.id] = c;
      for (const n of r.notes || []) if (!pendingIds.has(n.id)) state.notes[n.id] = n;
      state.rev = r.rev;
      persist();
      emit('change');
      convertSoon();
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
          // 409: the space may have just turned private (or back): learn that and try once more.
          await send(op).catch(async (e) => { if (e.status !== 409) throw e; await sync(); return send(op); });
        } catch (e) {
          if (e.status === 0 || e.status >= 500 || e.status === 429) break; // offline or busy: try again later
          emit('error', `Couldn't save a change: ${e.message}`);
          if (op.type === 'photoOrder') state.rev = 0;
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

const momentBody = (m) => ({
  kind: m.kind, title: m.title, place_name: m.place_name || null, lat: m.lat ?? null, lng: m.lng ?? null,
  starts_at: m.starts_at, ends_at: m.ends_at || null, sticker: m.sticker || null, note: m.note || null,
  favorite: !!m.favorite, with: m.with || [], yearly: m.kind === 'milestone' && !!m.yearly, private: !!m.private, discreet: !!m.discreet,
  postponed: m.kind === 'plan' && !!m.postponed,
});
export async function saveMoment(m) {
  const id = m.id || uid();
  const body = momentBody(m);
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
export async function addPhoto(momentId, file, id = uid()) {
  const s = await shrinkPhoto(file);
  state.photos[id] = { id, moment_id: momentId, width: s.width, height: s.height, taken_at: s.taken_at, stored: true, pending: true };
  localBlobs.set(id + 't', URL.createObjectURL(s.thumb));
  localBlobs.set(id + 'f', URL.createObjectURL(s.full));
  await queue({ type: 'photo', space: state.spaceId, id, body: { id, moment_id: momentId, width: s.width, height: s.height, taken_at: s.taken_at }, full: s.full, thumb: s.thumb });
  return id;
}
/** Puts a moment's photos in this order (ids, first = cover), here at once and for everyone once it's sent. */
export async function orderPhotos(momentId, ids) {
  ids.forEach((id, i) => { if (state.photos[id]) state.photos[id].pos = i; });
  for (const p of Object.values(state.photos)) if (p.moment_id === momentId && !ids.includes(p.id)) delete p.pos;
  await queue({ type: 'photoOrder', space: state.spaceId, id: `order-${momentId}`, body: { moment_id: momentId, ids } });
}
export async function deletePhoto(id) {
  if (state.photos[id]) state.photos[id].deleted = true;
  await queue({ type: 'deletePhoto', space: state.spaceId, id });
}

// ---------- photos on screen ----------

const localBlobs = new Map();
const photoKey = (id, size) => `/api/spaces/${state.spaceId}/photos/${id}${size === 'link' ? '/link' : size === 't' ? '?size=t' : ''}`;
const inflight = new Map();
/** An URL an <img> can show: a blob from this phone, or the photo fetched once and cached. A photo that is a link to
 *  another site is fetched through Heartmap's server (same for every size), so that site never sees this device. */
export function photoUrl(p, size = 't') {
  if (p.url) size = 'link';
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
    const bytes = await E.openBytes(await spaceKey(), await res.arrayBuffer());
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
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
  ws.onopen = () => { wsBackoff = 1000; clearInterval(pingTimer); pingTimer = setInterval(() => ws?.readyState === 1 && ws.send('ping'), 25e3); sync(); fetchTaps(); };
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    let msg; try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'changed' && msg.rev > state.rev) sync();
    if (msg.type === 'tap') { sawTap(msg.at); emit('tap', msg); }
  };
  ws.onclose = () => {
    clearInterval(pingTimer);
    ws = null;
    if (document.visibilityState !== 'visible') return;
    wsTimer = setTimeout(connectLive, wsBackoff);
    wsBackoff = Math.min(wsBackoff * 2, 60e3);
  };
}

// Taps that arrive while the app is closed or asleep have no socket to come in on: fetch the ones since the last
// one this device showed. TAPS_AT is the server's clock, kept per device.
const TAPS_AT = 'heartmap-taps-at';
function sawTap(at) { if (at > (Number(localStorage.getItem(TAPS_AT)) || 0)) localStorage.setItem(TAPS_AT, String(at)); }
let fetchingTaps = false;
async function fetchTaps() {
  if (fetchingTaps || !state.spaceId || !state.token) return;
  fetchingTaps = true;
  try {
    const since = localStorage.getItem(TAPS_AT);
    const r = await api('GET', `/api/spaces/${state.spaceId}/taps${since ? `?since=${since}` : ''}`);
    sawTap(since ? r.taps[0]?.at : r.now);
    if (r.taps.length) emit('missed', r.taps);
  } catch { /* next time */ } finally { fetchingTaps = false; }
}
const clearTaps = () => { for (const k of ['heartmap-missed', TAPS_AT, 'heartmap-push-asked']) localStorage.removeItem(k); };

let signingOut = false;
/** Forgets this space on this device: its copy, unsent changes and cached photos. */
function dropSpace() {
  localStorage.removeItem('heartmap-missed');
  forgetKey(state.spaceId);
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
  await forgetKey(state.spaceId);
  signingOut = false;
  state.token = null;
  ws?.close();
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
  await globalThis.caches?.delete('heartmap-photos').catch(() => {});
  localStorage.removeItem('heartmap-lock');
  clearTaps();
  location.replace(globalThis.HeartmapNative ? '/' : '/app');
}
export async function signOutHere() {
  if (signingOut) return;
  signingOut = true;
  try { await api('DELETE', '/api/devices/this'); } catch { /* signed out anyway */ }
  await forgetKey(state.spaceId);
  state.token = null;
  ws?.close();
  await tx('kv', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
  await globalThis.caches?.delete('heartmap-photos').catch(() => {});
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
async function keyFor(r) {
  let key = await spaceKey();
  const check = r.space?.key_check;
  if (key || !check) return key;
  const found = [];
  if (pendingKey) found.push(pendingKey);
  if (r.my_key?.wrapped) {
    const d = await deviceKeys();
    if (d.pub === r.my_key.pub) found.push(await E.unwrap(r.my_key.wrapped, d.privateKey, d.pub).catch(() => null));
  }
  for (const k of found) {
    if (k && await E.keyCheck(k) === check) { await saveKey(state.spaceId, k); pendingKey = null; return k; }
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
  if (!isPrivate() || !['moment', 'comment', 'note', 'photo'].includes(op.type)) return op;
  const key = await spaceKey();
  if (!key) throw new ApiError(0, 'This device needs the key for this private space first.');
  if (op.type === 'photo') {
    const seal = async (b) => new Blob([await E.sealBytes(key, await b.arrayBuffer())], { type: 'application/octet-stream' });
    return { ...op, full: await seal(op.full), thumb: await seal(op.thumb) };
  }
  return { ...op, body: await E.sealRow(key, op.type, op.body) };
}

/** Asks (or stops asking) to make the space private, or to turn Private off. Everyone who joined has to agree. */
export async function votePrivacy(want) { await api('POST', `/api/spaces/${state.spaceId}/privacy`, { want }); await sync(); }
export async function declinePrivacy() { await api('DELETE', `/api/spaces/${state.spaceId}/privacy`); await sync(); }
/** Once everyone agreed: makes the key here, then turns Private on. Returns the recovery key to show. */
export async function startPrivate() {
  const key = await E.newSpaceKey();
  await saveKey(state.spaceId, key); // kept first, so the key can't be lost between the server saying yes and here
  try {
    await api('POST', `/api/spaces/${state.spaceId}/privacy/start`, { key_check: await E.keyCheck(key) });
  } catch (e) {
    await forgetKey(state.spaceId);
    throw e;
  }
  await sync();
  return E.recoveryCode(key);
}
export async function stopPrivate() { await api('POST', `/api/spaces/${state.spaceId}/privacy/stop`); await sync(); }
export async function recoveryKey() { const k = await spaceKey(); return k ? E.recoveryCode(k) : null; }
export async function useRecoveryKey(code) {
  const k = await E.fromRecoveryCode(code);
  if (await E.keyCheck(k) !== state.space?.key_check) throw new Error('That recovery key isn\u2019t for this space.');
  await saveKey(state.spaceId, k);
  state.rev = 0;
  await sync();
}
/** Asks the other devices in the space for the key. Returns { id, check }: the 6-digit number to compare. */
export async function askForKey() {
  const d = await deviceKeys();
  const r = await api('POST', `/api/spaces/${state.spaceId}/privacy/keys`, { pub: d.pub });
  state.keyRequest = { id: r.id, check: await E.pubCheck(d.pub, 6) };
  emit('change');
  await sync();
  return state.keyRequest;
}
export const keyRequests = () => state.keyRequests || [];
export async function answerKeyRequest(id, approve) {
  const k = keyRequests().find((x) => x.id === id);
  const key = await spaceKey();
  if (approve && (!k || !key)) throw new Error('This device can\u2019t hand over the key.');
  await api('POST', `/api/spaces/${state.spaceId}/privacy/keys/${id}`, approve ? { wrapped: await E.wrapFor(key, k.pub) } : { deny: true });
  await sync();
}

/** The export file, with a private space's text opened here first. */
export async function exportFile() {
  const file = await api('GET', `/api/spaces/${state.spaceId}/export`);
  const key = await spaceKey();
  if (!key) return file;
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
  if (converting || !state.space?.unconverted || state.pending || !state.online || Date.now() - convertFailed < 60e3) return;
  const on = isPrivate();
  const key = await spaceKey();
  if (!key) return;
  const space = state.spaceId, base = `/api/spaces/${space}`;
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
      await api('PUT', `${base}/comments/${c.id}`, { ...(await out('comment', { moment_id: c.moment_id, body: c.body })), reseal: true });
      c.e2e = on;
    }
    for (const x of Object.values(state.notes).filter(todo)) {
      if (n++ >= 40 || state.spaceId !== space) return;
      await api('PUT', `${base}/notes/${x.id}`, { ...(await out('note', { kind: x.kind, about: x.about, label: x.label, body: x.body, done: x.done })), reseal: true });
      x.e2e = on;
    }
    for (const p of Object.values(state.photos).filter((p) => p.stored && todo(p))) {
      if (n++ >= 40 || state.spaceId !== space) return;
      const get = async (size) => E.openBytes(key, await (await api('GET', photoKey(p.id, size), undefined, { raw: true })).arrayBuffer());
      const [full, thumb] = await Promise.all([get('f'), get('t')]);
      const blob = async (b) => (on ? new Blob([await E.sealBytes(key, b)], { type: 'application/octet-stream' }) : new Blob([b], { type: 'image/jpeg' }));
      const f = new FormData();
      for (const k of ['id', 'moment_id', 'width', 'height', 'taken_at']) if (p[k] != null) f.set(k, p[k]);
      f.set('full', await blob(full), 'photo.jpg');
      f.set('thumb', await blob(thumb), 'thumb.jpg');
      f.set('reseal', '1');
      await api('POST', `${base}/photos`, f);
      p.e2e = on;
    }
  })().catch((e) => { console.warn('changing over', e); convertFailed = Date.now(); n = 0; }).finally(() => { converting = null; if (n) sync(); });
  return converting;
}
