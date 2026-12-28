// What was shared to Heartmap from another app's share sheet on the iPhone (native/ios/App/ShareExtension): photos, videos, a
// link, some words. The extension leaves it on the phone and opens the app; this asks where it goes (which space, the
// wall or a moment) and puts it in that form, so nothing is posted until the person taps Post or Save.

import * as S from './store.js';
import { esc, icon, toast, ymd } from './util.js';
import { countOf, isVideo, peek, playBadge } from './video.js';

let h = null; // the pieces app.js shares: openSpace, writing, toWall, toMoment, toForm
export const useInbox = (helpers) => { h = helpers; };
const native = () => globalThis.HeartmapNative?.shared;

let box = null, st = null, looking = null; // st: { ids, photos: [{ file, preview }], text, title, day, to, busy }

/** What several shares hold together. A link that is already in the words isn't repeated. */
export function gather(batches) {
  const photos = [], words = [];
  let title = '', day = null;
  for (const b of batches) {
    for (const it of b.items) {
      if (it.kind !== 'text') { if (it.file) photos.push(it.file); if (it.taken) day ??= it.taken.slice(0, 10); }
      else if (it.text?.trim()) words.push(it.text.trim());
    }
    title ||= String(b.title || '').trim().split('\n')[0].slice(0, 120);
  }
  const text = words.filter((w, i) => !words.some((x, j) => j !== i && x.includes(w) && (x !== w || j < i))).join('\n');
  return { photos, text, title: text.startsWith(title) || /^https?:/.test(title) ? '' : title, day: day && day <= ymd(new Date()) ? day : null };
}

/** Looks for something shared, and asks where it goes. Waits while the app is locked, being set up or presenting. */
export function checkShared() { looking ??= look().catch((e) => console.error(e)).finally(() => { looking = null; }); return looking; }
async function look() {
  if (!native() || document.querySelector('.lock') || st?.busy) return;
  const batches = await native().pending();
  if (!batches.length || (box?.isConnected && batches.map((b) => b.id).join() === st.ids.join())) return;
  if (!S.state.token || !S.state.spaceId) return toast('Set up Heartmap first. What you shared will be waiting here.', 4000);
  if (S.presenting()) return toast('Stop presenting to add what you shared.', 4000);
  if (batches.some((b) => b.items.some((it) => it.kind === 'video'))) toast('Getting your video ready…');
  const ids = batches.map((b) => b.id), all = gather(await native().open(batches));
  if (!all.photos.length && !all.text) { await native().discard(ids); return toast('That couldn’t be read. Try adding it from here.', 4000); }
  close();
  st = { ...all, ids, photos: all.photos.map((file) => ({ file, preview: isVideo(file) ? '' : URL.createObjectURL(file) })), to: S.state.spaceId, busy: false };
  box = document.createElement('div');
  box.className = 'space-menu shared-menu';
  box.addEventListener('change', (e) => { if (e.target.name === 'shared-to') { st.to = e.target.value; draw(); } });
  document.body.append(box);
  draw();
  box.querySelector('.btn')?.focus({ preventScroll: true });
  // A video's still comes a moment later. One that can't be read says so in the form.
  const mine = st;
  for (const p of st.photos.filter((x) => isVideo(x.file))) {
    peek(p.file).then((v) => {
      if (st !== mine) return URL.revokeObjectURL(v.poster);
      p.preview = v.poster;
      draw();
    }).catch(() => {});
  }
}

function close() {
  st?.photos.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
  box?.remove();
  box = st = null;
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && box && !st.busy) drop(); });
function drop() { native().discard(st.ids).catch(() => {}); close(); }

function draw() {
  const here = st.to === S.state.spaceId, space = S.state.spaces.find((s) => s.id === st.to);
  const wall = here ? S.hasCompany() && S.canRead() : space?.shape !== 'solo', form = here && h.writing();
  const off = st.busy ? 'disabled' : '';
  const show = st.photos.slice(0, 4), words = [st.title, st.text].filter(Boolean).join('\n');
  const html = `<div class="box" role="dialog" aria-modal="true" aria-label="Add to Heartmap">
    <div class="row"><h3 class="grow">Add to Heartmap</h3><button class="icon-btn" data-act="shared-drop" aria-label="Don’t add it" ${off}>${icon('close', 18)}</button></div>
    ${show.length ? `<div class="photos" role="img" aria-label="${countOf(st.photos.map((p) => p.file))}">${show.map((p, i) => `<span class="ph">${p.preview ? `<img src="${p.preview}" alt="">` : ''}${playBadge({ video: isVideo(p.file) })}${i === 3 && st.photos.length > 4 ? `<b class="more">+${st.photos.length - 4}</b>` : ''}</span>`).join('')}</div>` : ''}
    ${words ? `<p class="words">${esc(words)}</p>` : ''}
    ${S.many() ? `<fieldset class="f"><legend>Into</legend>${S.state.spaces.map((s) => `<label class="radio"><input type="radio" name="shared-to" value="${esc(s.id)}" ${s.id === st.to ? 'checked' : ''} ${off}><span class="grow">${esc(S.spaceName(s.id))}${s.e2e ? ' 🔒' : ''}</span></label>`).join('')}</fieldset>` : ''}
    ${form ? `<button class="btn primary block" data-act="shared-go" data-to="form" ${off}>${icon('edit', 18)} Add to what you’re writing</button>` : ''}
    ${wall ? `<button class="btn ${form ? 'ghost' : 'primary'} block" data-act="shared-go" data-to="wall" ${off}>${icon('wall', 18)} Post on the wall</button>` : ''}
    <button class="btn ${form || wall ? 'ghost' : 'primary'} block" data-act="shared-go" data-to="moment" ${off}>${icon('heart', 18)} Log a moment</button>
    <p class="small muted">You can change it before anyone sees it.</p></div>`;
  if (html !== st.html) box.innerHTML = st.html = html;
}

export async function inboxAct(act, el) {
  if (act === 'shared-drop') { drop(); return true; }
  if (act !== 'shared-go') return false;
  let where = el.dataset.to;
  if (where !== 'form' && h.writing() && !confirm('You’re in the middle of a moment that isn’t saved. Leave it?')) return true;
  st.busy = true;
  draw();
  try {
    if (!(await h.openSpace(st.to))) throw new Error('That space didn’t open. Try again.');
    // Opening another space takes down what's on screen; this stays until its things are in a form.
    document.body.append(box);
    if (!S.state.space || !S.people().length) await S.sync();
    if (!S.canRead()) throw new Error('This device needs that private space’s key first. See Home there.');
  } catch (e) { st.busy = false; draw(); throw e; }
  if (where === 'wall' && !S.hasCompany()) where = 'moment';
  const { ids, text, title, day } = st, files = st.photos.map((p) => p.file);
  close();
  if (where === 'form') h.toForm({ files, text, title });
  else if (where === 'wall') h.toWall({ files, text: [title, text].filter(Boolean).join('\n') });
  else h.toMoment({ files, text, title, day });
  await native().discard(ids).catch(() => {});
  return true;
}

/** Starts looking: now, when the share sheet opens the app, and each time it comes back or is unlocked. */
export function start() {
  if (!native()) return;
  for (const t of ['heartmap:shared', 'heartmap:unlocked']) addEventListener(t, checkShared);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkShared(); });
  S.on((type) => {
    if (type === 'switched') checkShared();
    if (type === 'change' && box && !st.busy) draw(); // who's in the space may only now be known
  });
  checkShared();
}
