// One moment in several spaces: the sheet that shares a moment into another space you're in, and the lines on a moment
// that say where else it is. Each space keeps its own copy (people, note, photos, comments, reactions); only what the
// person sharing picks goes over. See "one moment in several spaces" in store.js.

import * as S from './store.js';
import { esc, icon, noteWords, toast, plural, buzz } from './util.js';
import { countOf, playBadge } from './video.js';

let h = null; // the pieces app.js shares: hydratePhotos, photoImg, openSpace, go, names
export const useShare = (helpers) => { h = helpers; };

const nameOf = (id) => S.spaceName(id) || 'your other space';
/** "Family", "Family and Friends". */
export const spacesText = (links) => { const n = links.map((l) => nameOf(l.space)); return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`; };
const limited = (m) => m.private || m.parents || m.mine;
const photoKey = (p) => p.link || p.id;

/** On an open moment: where else it is. Not while presenting: it names your other spaces. */
export function linkLines(m) {
  if (S.presenting()) return '';
  return S.goingTo(m.id).map((id) => `<div class="row">${icon('cloud', 20)}<span class="grow">On its way to ${esc(nameOf(id))}</span></div>`).join('') + S.linksOf(m.id).filter((l) => !S.goingTo(m.id).includes(l.space)).map((l) => `<div class="row">${icon('link', 20)}<span class="grow">Also in ${esc(nameOf(l.space))}</span><button class="btn quiet" data-act="share-open" data-space="${esc(l.space)}" data-id="${esc(l.moment)}" style="min-height:28px">Open</button></div>`).join('')
    + (S.crossed(m) ? `<div class="row crossed">${icon('link', 20)}<span>${esc(h.names([S.state.people[m.written_by]].filter(Boolean)) || 'Someone')} shared this from another space</span></div>` : '');
}
export function shareButton(m) {
  if (!S.many() || S.presenting() || !S.canRead() || m.pending || S.goingTo(m.id).length) return '';
  return `<button class="btn ghost" data-act="share" data-id="${esc(m.id)}">${icon('link', 20)} Share into another space</button>`;
}
/** In the form of a new moment: other spaces it goes into as well. None is picked to begin with. */
export function intoFields(f) {
  if (f.forId || !S.many() || S.presenting() || !S.canRead()) return '';
  if ((f.sees || 'all') !== 'all') return '<p class="small muted">Only some people here can see this moment, so it can’t go into another space.</p>';
  const others = S.state.spaces.filter((s) => s.id !== S.state.spaceId), picked = others.filter((s) => f.into.includes(s.id));
  return `<fieldset class="f"><legend>Put it in another space too?</legend><div class="chips">${others.map((s) => `<button type="button" class="chip" data-act="into" data-id="${esc(s.id)}" aria-pressed="${f.into.includes(s.id)}">${esc(nameOf(s.id))}${s.e2e ? ' 🔒' : ''}</button>`).join('')}</div>
    ${picked.length ? `<p class="small muted" style="margin:0">Everyone in ${esc(spacesText(picked.map((s) => ({ space: s.id }))))} will see the title, day, place and photos. Comments and reactions stay in each space.</p>
      <label class="switch"><span>Share the note too</span><input type="checkbox" name="into-note" ${f.intoNote ? 'checked' : ''}></label>` : ''}
    ${openNotice(f.into)}</fieldset>`;
}
/** Said before something from a private space goes into ones that aren't. */
export function openNotice(ids) {
  const open = S.state.space?.e2e ? S.state.spaces.filter((s) => ids.includes(s.id) && !s.e2e) : [];
  return open.length ? `<p class="small notice">${icon('eye', 16)} This space is Private and ${esc(spacesText(open.map((s) => ({ space: s.id }))))} ${open.length > 1 ? 'aren’t' : 'isn’t'}. What goes there is not end-to-end encrypted.</p>` : '';
}
/** In the edit form of a shared moment: which of the other spaces get the change too. */
export function alsoFields(f) {
  const links = f.forId && (f.sees || 'all') === 'all' ? S.linksOf(f.forId) : [];
  if (!links.length) return '';
  return `<fieldset class="f"><legend>Also change it in</legend>${links.map((l) => `<label class="switch"><span>${S.presenting() ? 'Your other space' : esc(nameOf(l.space))}<small class="d" style="display:block;font-weight:600">The kind, title, day, place and sticker. The rest stays here</small></span><input type="checkbox" name="also" value="${esc(l.space)}" ${f.also.includes(l.space) ? 'checked' : ''}></label>`).join('')}</fieldset>`;
}

// ---------- the sheet ----------

let box = null, st = null; // st: { m, home, infos, to, note, photos: Set, busy }
export function closeShare() { box?.remove(); box = null; st = null; }
addEventListener('hashchange', closeShare);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && box && !st.busy) closeShare(); });

async function openShare(m) {
  closeShare();
  const mine = st = { m, home: S.state.spaceId, infos: null, to: null, note: false, photos: new Set(), busy: '' };
  box = document.createElement('div');
  box.className = 'space-menu share-menu';
  box.addEventListener('click', (e) => { if (e.target === box && !st.busy) closeShare(); });
  box.addEventListener('change', (e) => {
    if (e.target.name === 'share-to') pickSpace(e.target.value);
    if (e.target.name === 'share-note') st.note = e.target.checked;
  });
  document.body.append(box);
  draw();
  if (limited(m)) return;
  try {
    const infos = await S.shareInfo(m.id);
    if (st !== mine) return;
    st.infos = infos.filter((i) => S.spaceName(i.space));
    pickSpace((st.infos.find((i) => !i.moment) || st.infos[0])?.space);
  } catch (e) { if (st === mine) { closeShare(); toast(e.status === 0 ? 'Sharing needs a connection. Try again when you’re online.' : e.message, 4000); } }
}
const info = () => st.infos?.find((i) => i.space === st.to);
/** The photos here that aren't in the picked space yet. */
const left = () => { const had = new Set(info()?.photos || []); return S.photosOf(st.m.id).filter((p) => !p.pending && !had.has(photoKey(p))); };
function pickSpace(id) {
  st.to = id || null;
  // A new share starts with every photo picked, except ones marked to stay hidden; later ones are picked by hand.
  st.photos = new Set(info()?.moment ? [] : left().filter((p) => !p.discreet).map((p) => p.id));
  draw();
}

function draw() {
  if (!box) return;
  const top = $box()?.scrollTop || 0;
  box.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="Share into another space">
    <div class="row"><h3 class="grow">Share “${esc(st.m.title)}”</h3><button class="icon-btn" data-act="share-close" aria-label="Close" ${st.busy ? 'disabled' : ''}>${icon('close', 18)}</button></div>${body()}</div>`;
  $box().scrollTop = top;
  h.hydratePhotos(box);
}
const $box = () => box?.querySelector('.box');
function body() {
  if (limited(st.m)) return '<p>Only some people can see this moment, so it stays in this space. To share it, edit it and let everyone here see it first.</p>';
  if (!st.infos) return '<p class="muted" role="status">One moment…</p>';
  if (!st.infos.length) return '<p>This device doesn’t open any other space of yours.</p>';
  const i = info(), name = esc(nameOf(st.to)), photos = left(), to = S.state.spaces.find((s) => s.id === st.to);
  const spaces = st.infos.length > 1 || i.moment ? `<fieldset class="f"><legend>Into</legend>${st.infos.map((x) => `<label class="radio"><input type="radio" name="share-to" value="${esc(x.space)}" ${x.space === st.to ? 'checked' : ''} ${st.busy ? 'disabled' : ''}><span class="grow">${esc(nameOf(x.space))}${x.moment ? '<small>Already there</small>' : ''}</span></label>`).join('')}</fieldset>` : `<p>Into <b>${name}</b></p>`;
  const grid = photos.length ? `<fieldset class="f"><legend>${i.moment ? 'Add photos' : 'Photos'}</legend><div class="photos">${photos.map((p, n) => `<button type="button" class="ph" data-act="share-photo" data-id="${esc(p.id)}" aria-pressed="${st.photos.has(p.id)}" aria-label="${p.video ? 'Video' : 'Photo'} ${n + 1} of ${photos.length}" ${st.busy ? 'disabled' : ''}>${h.photoImg(p)}${playBadge(p)}<span class="tick">${icon('check', 16)}</span></button>`).join('')}</div>
    <button type="button" class="btn quiet" data-act="share-all" style="align-self:flex-start" ${st.busy ? 'disabled' : ''}>${st.photos.size ? 'Pick none' : 'Pick all'}</button></fieldset>` : '';
  const open = S.state.space?.e2e && !to?.e2e ? `<p class="small notice">${icon('eye', 16)} This space is Private and ${name} isn’t. What you share there is no longer end-to-end encrypted.</p>` : '';
  if (i.moment) {
    return `${spaces}${grid || `<p class="small muted">Every photo here is in ${name} too.</p>`}${photos.length ? open : ''}
      ${photos.length ? `<button class="btn primary block" data-act="share-go" ${st.busy || !st.photos.size ? 'disabled' : ''}>${st.busy || (st.photos.size ? `Add ${countOf(photos.filter((p) => st.photos.has(p.id)))} to ${name}` : 'Pick photos to add')}</button>` : ''}
      <button class="btn danger block" data-act="share-undo" ${st.busy ? 'disabled' : ''}>Take it out of ${name}</button>`;
  }
  const who = h.names(i.with.map((p) => S.state.people[p.here]).filter(Boolean));
  return `${spaces}
    <p class="small muted">Everyone in ${name} will see the title, day${st.m.place_name ? ', place' : ''} and what you pick here. ${who ? `Marked as there: ${esc(who)}.` : 'Nobody is marked as there yet.'} Comments, reactions and photos added later stay in their own space.</p>
    ${st.m.note ? `<label class="switch"><span>Share the note too<small class="d" style="display:block;font-weight:600">“${esc(noteWords(st.m).length > 90 ? `${noteWords(st.m).slice(0, 89)}…` : noteWords(st.m))}”</small></span><input type="checkbox" name="share-note" ${st.note ? 'checked' : ''} ${st.busy ? 'disabled' : ''}></label>` : ''}
    ${grid}${open}
    <button class="btn primary block" data-act="share-go" ${st.busy ? 'disabled' : ''}>${st.busy || `Share into ${name}`}</button>
    <p class="small muted">People here will see in its history that you shared it, not where.</p>`;
}

async function goShare() {
  const mine = st, i = info(), name = nameOf(st.to), ids = left().filter((p) => st.photos.has(p.id)).map((p) => p.id);
  const busy = (t) => { mine.busy = t; if (st === mine) draw(); };
  busy('Sharing…');
  try {
    const r = await S.shareMoment(mine.m.id, i, { note: mine.note, photos: ids, step: (n) => busy(`${n} of ${ids.length}…`) });
    if (st === mine) closeShare();
    buzz(15);
    if (r.missed) toast(`${i.moment ? '' : `It’s in ${name}, but `}${r.missed} of ${ids.length} photos and videos didn’t go over. ${r.error || 'Try sharing again.'}`, 6000);
    else toast(i.moment ? `${countOf(ids.map((id) => S.state.photos[id]).filter(Boolean))} added to ${name}` : `Shared into ${name} ♥`);
  } catch (e) {
    mine.busy = '';
    if (st === mine) draw();
    toast(e.status === 0 && !e.key ? 'Sharing needs a connection. Try again when you’re online.' : e.message, 5000);
  }
}

export async function shareAct(act, el) {
  switch (act) {
    case 'share': { const m = S.state.moments[el.dataset.id]; if (m) await openShare(m); return true; }
    case 'share-close': closeShare(); return true;
    case 'share-photo': { const id = el.dataset.id; if (st.photos.has(id)) st.photos.delete(id); else st.photos.add(id); draw(); box.querySelector(`[data-act="share-photo"][data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); return true; }
    case 'share-all': st.photos = new Set(st.photos.size ? [] : left().map((p) => p.id)); draw(); return true;
    case 'share-go': await goShare(); return true;
    case 'share-undo': {
      const i = info(), name = nameOf(i.space);
      if (!confirm(`Take this moment out of ${name}? It goes for everyone there, with its photos and comments in ${name}. It stays here.`)) return true;
      await S.unshare(i);
      closeShare();
      toast(`Taken out of ${name}`);
      return true;
    }
    case 'share-open': {
      const { space, id, post } = el.dataset;
      if (await h.openSpace(space)) { await S.sync(); h.go(post ? (S.state.posts[post] ? `#/post/${encodeURIComponent(post)}` : '#/wall') : S.isShown(S.state.moments[id]) ? `#/moment/${encodeURIComponent(id)}` : '#/home'); }
      return true;
    }
    default: return false;
  }
}
