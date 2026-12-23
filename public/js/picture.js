// Profile pictures: the buttons on someone's page, and the sheet where a photo is dragged and zoomed into the circle.
// Everyone sets their own; for someone who doesn't use Heartmap, whoever added them does (the worker decides, see
// mayPicture in worker.js). Each space has its own picture of someone, like their name and color.

import * as S from './store.js';
import { esc, icon, toast, buzz, shrinkPhoto } from './util.js';

const FULL = 640, THUMB = 256, MAX_ZOOM = 4;

export function pictureButtons(p) {
  const picks = S.picksPicture(p) && S.canRead(), drops = S.dropsPicture(p);
  if (!picks && !drops) return '';
  const own = p.id === S.state.meId, has = !!p.picture;
  return `<div class="row">${picks ? `<label class="btn ghost">${icon('camera', 20)} ${has ? 'Change' : 'Add a'} picture<input type="file" accept="image/*" data-act="pick-picture" data-id="${esc(p.id)}" class="sr"></label>` : ''}
    ${drops ? `<button class="btn quiet" data-act="picture-remove" data-id="${esc(p.id)}">Remove</button>` : ''}</div>
    ${picks ? `<p class="small muted">${own ? 'Only you can change your picture.' : `${esc(p.display_name)} doesn’t have their own Heartmap, so you pick their picture.`} Everyone in ${esc(S.spaceName() || 'this space')} sees it.</p>` : ''}`;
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
    ${own && S.many() && !S.presenting() ? '<label class="switch"><span>Use it in my other spaces too</span><input type="checkbox" name="everywhere"></label>' : ''}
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

async function save(button) {
  const mine = st;
  if (mine.busy) return;
  mine.busy = true; button.disabled = true; button.textContent = 'Saving…';
  try {
    if (mine.space !== S.state.spaceId) throw new Error('That space isn’t open any more.');
    const everywhere = !!box.querySelector('[name=everywhere]')?.checked;
    const missed = await S.setPicture(mine.p.id, { full: await jpeg(FULL), thumb: await jpeg(THUMB), width: FULL, height: FULL }, { everywhere });
    if (st === mine) close();
    buzz(15);
    if (missed.length) toast(`Picture saved here, but not in ${missed.join(', ')}. Open that space to add it there.`, 6000);
    else toast('Picture saved');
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
      const p = S.state.people[el.dataset.id];
      if (confirm(p.id === S.state.meId ? 'Remove your picture?' : `Remove ${p.display_name}’s picture?`)) { await S.removePicture(p.id); toast('Picture removed'); }
      return true;
    }
    default: return false;
  }
}
