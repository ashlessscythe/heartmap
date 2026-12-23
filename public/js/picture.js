// Profile pictures: the buttons on someone's page, and the sheet where a photo is dragged and zoomed into the circle.
// Everyone sets their own; for someone who doesn't use Heartmap, whoever added them does, and a kid's parents
// (the worker decides, see mayPicture in worker.js). Your picture is the same in all your spaces unless you say otherwise.

import * as S from './store.js';
import { esc, icon, toast, buzz, shrinkPhoto } from './util.js';

const FULL = 640, THUMB = 256, MAX_ZOOM = 4;

export function pictureButtons(p) {
  if (S.presenting()) return '';
  const own = p.id === S.state.meId, hidden = S.pictureHidden(p.id), name = esc(p.display_name), here = esc(S.spaceName() || 'this space');
  const picks = S.picksPicture(p) && S.canRead(), drops = S.dropsPicture(p), many = own && S.many();
  const back = many && S.ownPictureHere() && S.hasUsualPicture();
  const hides = !own && S.isAdmin() && p.id !== S.state.space?.creator && (hidden || p.picture);
  const buttons = [
    picks ? `<label class="btn ghost">${icon('camera', 20)} ${p.picture ? 'Change' : 'Add a'} picture<input type="file" accept="image/*" data-act="pick-picture" data-id="${esc(p.id)}" class="sr"></label>` : '',
    drops ? `<button class="btn quiet" data-act="picture-remove" data-id="${esc(p.id)}">Remove</button>` : '',
    back ? '<button class="btn quiet" data-act="picture-back">Use my usual picture</button>' : '',
    hides ? `<button class="btn quiet" data-act="picture-hide" data-id="${esc(p.id)}" data-on="${hidden ? '' : '1'}">${hidden ? 'Show' : 'Hide'} ${name}’s picture</button>` : '',
  ].join('');
  if (!buttons) return '';
  const what = own ? `Only you can change your picture.${hidden ? ` An admin hid it in ${here}, so only you see it here.` : ''} ${!many ? (hidden ? '' : `Everyone in ${here} sees it.`) : !S.ownPictureHere() ? 'It’s the same in all your spaces.' : p.picture ? `This one is only for ${here}.` : `In ${here} you go without one.`}`
    : hidden ? `Hidden from everyone in ${here} by an admin.` : picks ? `${name} doesn’t have their own Heartmap, so ${p.kid ? 'their parents pick' : 'you pick'} this picture.` : '';
  return `<div class="row" style="flex-wrap:wrap">${buttons}</div>${what ? `<p class="small muted">${what}</p>` : ''}`;
}

// ---------- the sheet ----------

let box = null, st = null; // st: { p, space, img, zoom, x, y (the photo's point in the middle, 0 to 1), busy }
function close() { box?.remove(); box = null; st?.img?.close?.(); st = null; }
addEventListener('hashchange', close);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && box && !st.busy) close(); });

/** Draws the part of the photo inside the frame onto a canvas of any size. */
function paint(canvas) {
  const { img, zoom, x, y } = st, side = Math.min(img.width, img.height) / zoom;
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, x * img.width - side / 2, y * img.height - side / 2, side, side, 0, 0, canvas.width, canvas.height);
}
/** Moves and zooms, keeping the frame inside the photo. */
function place(x, y, zoom = st.zoom) {
  const { img } = st;
  st.zoom = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const side = Math.min(img.width, img.height) / st.zoom, mx = side / 2 / img.width, my = side / 2 / img.height;
  st.x = Math.min(1 - mx, Math.max(mx, x));
  st.y = Math.min(1 - my, Math.max(my, y));
  paint(box.querySelector('canvas'));
  box.querySelector('input[type=range]').value = st.zoom;
}
/** Drags by a distance on screen. */
function drag(dx, dy) {
  const { img } = st, per = Math.min(img.width, img.height) / st.zoom / box.querySelector('.crop').clientWidth;
  place(st.x - (dx * per) / img.width, st.y - (dy * per) / img.height);
}
const jpeg = (size) => new Promise((res, rej) => {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c);
  c.toBlob((b) => (b ? res(b) : rej(new Error('That photo could not be read.'))), 'image/jpeg', 0.86);
});

export async function pickPicture(p, file) {
  close();
  const space = S.state.spaceId;
  // Shrunk and turned upright first, which also drops hidden data such as where it was taken.
  const img = await shrinkPhoto(file).then((s) => createImageBitmap(s.full)).catch(() => null);
  if (!img) return toast('That photo could not be read.');
  if (space !== S.state.spaceId) return;
  close();
  st = { p, space, img, zoom: 1, x: 0.5, y: 0.5, busy: false };
  const own = p.id === S.state.meId;
  box = document.createElement('div');
  box.className = 'space-menu';
  box.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="Choose what shows">
    <h3>${own ? 'Your picture' : `${esc(p.display_name)}’s picture`}</h3><p class="small muted">Drag the photo to move it, pinch or use the slider to zoom.</p>
    <div class="crop"><canvas width="${FULL}" height="${FULL}" tabindex="0" role="img" aria-label="The photo. Arrow keys move it."></canvas></div>
    <label class="f">Zoom<input type="range" min="1" max="${MAX_ZOOM}" step="0.01" value="1"></label>
    ${own && S.many() && !S.presenting() ? `<label class="switch"><span>Only in this space<small class="d" style="display:block;font-weight:600">Otherwise it shows in all your spaces</small></span><input type="checkbox" name="only" ${S.ownPictureHere() && p.picture ? 'checked' : ''}></label>` : ''}
    <div class="row"><button class="btn primary grow" data-act="picture-save">Use this picture</button><button class="btn ghost" data-act="picture-close">Cancel</button></div></div>`;
  box.addEventListener('click', (e) => { if (e.target === box && !st.busy) close(); });
  box.querySelector('input[type=range]').addEventListener('input', (e) => place(st.x, st.y, Number(e.target.value)));
  const crop = box.querySelector('.crop'), fingers = new Map();
  const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  crop.addEventListener('pointerdown', (e) => { crop.setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  crop.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId);
    if (!was || st.busy) return;
    const n = fingers.size, before = n === 2 ? gap() : 0;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (before) place(st.x, st.y, st.zoom * (gap() / before));
    drag((e.clientX - was.x) / n, (e.clientY - was.y) / n);
  });
  for (const t of ['pointerup', 'pointercancel']) crop.addEventListener(t, (e) => fingers.delete(e.pointerId));
  crop.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] }[e.key];
    if (d && !st.busy) { e.preventDefault(); drag(...d); }
  });
  document.body.append(box);
  box.querySelector('canvas').focus({ preventScroll: true });
  place(0.5, 0.5);
}

/** Your usual picture is in all your spaces: from which should it go? */
function askWhere() {
  close();
  st = { busy: false };
  box = document.createElement('div');
  box.className = 'space-menu';
  box.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="Remove your picture"><h3>Remove your picture?</h3>
    <button class="btn ghost block" data-act="picture-drop" data-how="here">Only in this space</button>
    <button class="btn ghost block" data-act="picture-drop" data-how="all">In all my spaces</button>
    <button class="btn quiet" data-act="picture-close">Cancel</button></div>`;
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  document.body.append(box);
  box.querySelector('button').focus();
}

async function save(button) {
  const mine = st;
  if (mine.busy) return;
  mine.busy = true; button.disabled = true; button.textContent = 'Saving…';
  try {
    if (mine.space !== S.state.spaceId) throw new Error('That space isn’t open any more.');
    const onlyHere = !!box.querySelector('[name=only]')?.checked;
    await S.setPicture(mine.p.id, { full: await jpeg(FULL), thumb: await jpeg(THUMB), width: FULL, height: FULL }, { onlyHere });
    if (st === mine) close();
    buzz(15);
    toast('Picture saved');
  } catch (e) {
    mine.busy = false;
    if (st === mine) { button.disabled = false; button.textContent = 'Use this picture'; }
    toast(e.status === 0 && !e.key ? 'Pictures need a connection. Try again when you’re online.' : e.message, 5000);
  }
}

export async function pictureAct(act, el) {
  switch (act) {
    case 'picture-close': close(); return true;
    case 'picture-save': await save(el); return true;
    case 'picture-remove': {
      const p = S.state.people[el.dataset.id], own = p.id === S.state.meId;
      if (own && S.many() && !S.ownPictureHere()) { askWhere(); return true; }
      // In your only space there's nothing to leave out: the next picture goes to any space you join later.
      if (confirm(own ? 'Remove your picture?' : `Remove ${p.display_name}’s picture?`)) { await S.removePicture(p.id, own && !S.many() ? 'all' : 'here'); toast('Picture removed'); }
      return true;
    }
    case 'picture-drop': {
      el.disabled = true;
      await S.removePicture(S.state.meId, el.dataset.how);
      close();
      toast('Picture removed');
      return true;
    }
    case 'picture-back': el.disabled = true; await S.removePicture(S.state.meId, 'back'); return true;
    case 'picture-hide': {
      const p = S.state.people[el.dataset.id], on = !!el.dataset.on;
      if (on && !confirm(`Hide ${p.display_name}’s picture from everyone in ${S.spaceName() || 'this space'}? It stays hidden if they change it, until an admin shows it again.`)) return true;
      await S.hidePicture(p.id, on);
      toast(on ? 'Picture hidden' : 'Picture shown again');
      return true;
    }
    default: return false;
  }
}
