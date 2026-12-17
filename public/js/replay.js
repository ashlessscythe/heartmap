// Replay a year: a full-screen tour of the year's moments in order. The map flies from pin to pin while each
// moment's photo and title show, between an opening card with the year in numbers and a closing card that makes a
// picture of the year to share. Works without the map too (offline, or no pins): then it's a slideshow.

import * as S from './store.js';
import { loadLib, STYLE } from './map.js';
import { $, esc, icon, sticker, KINDS, dayOf, fmtDay, parseDay, plural, toast, distanceKm, fmtDistance } from './util.js';

const STEP = 3800, INTRO = 3200;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Years that have at least one moment that already happened, newest first. */
export function replayYears() {
  const t = new Date().toISOString().slice(0, 10);
  return [...new Set(S.moments().filter((m) => dayOf(m) <= t && m.kind !== 'plan').map((m) => dayOf(m).slice(0, 4)))].sort().reverse();
}

/** The year in numbers. */
export function yearStats(list) {
  const places = new Set(list.filter((m) => m.place_name).map((m) => m.place_name.trim().toLowerCase()));
  const pinned = list.filter((m) => m.lat != null);
  let km = 0;
  for (let i = 1; i < pinned.length; i++) km += distanceKm(pinned[i - 1], pinned[i]);
  const counts = new Map();
  for (const m of list) if (m.place_name) counts.set(m.place_name, (counts.get(m.place_name) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return {
    moments: list.length, places: places.size, trips: list.filter((m) => m.kind === 'trip').length,
    photos: list.reduce((n, m) => n + S.photosOf(m.id).length, 0), km, top: top && top[1] > 1 ? top : null,
    days: new Set(list.map(dayOf)).size,
  };
}

let open = null;

export async function startReplay(year, onClose) {
  stopReplay();
  const t = new Date().toISOString().slice(0, 10);
  const list = S.moments().filter((m) => dayOf(m).startsWith(year) && dayOf(m) <= t && m.kind !== 'plan')
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const stats = yearStats(list);
  const slides = [{ type: 'intro' }, ...list.slice(0, 60).map((m) => ({ type: 'moment', m })), { type: 'outro' }];
  const el = document.createElement('div');
  el.className = 'replay';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', `Replay ${year}`);
  el.innerHTML = `<div class="replay-map" aria-hidden="true"></div>
    <div class="replay-bars" aria-hidden="true">${slides.map(() => '<i><b></b></i>').join('')}</div>
    <div class="replay-top"><button class="icon-btn" data-r="pause" aria-label="Pause">${pauseIcon}</button>
      <button class="icon-btn" data-r="close" aria-label="Close replay">${icon('close', 20)}</button></div>
    <div class="replay-card" aria-live="polite"></div>
    <button class="replay-tap prev" data-r="prev" aria-label="Previous"></button><button class="replay-tap next" data-r="next" aria-label="Next"></button>`;
  document.body.append(el);
  document.body.style.overflow = 'hidden';
  const st = open = { el, year, list, stats, slides, i: -1, timer: null, paused: false, map: null, onClose, started: 0, left: 0 };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]');
    if (!b) return;
    const r = b.dataset.r;
    if (r === 'close') return closeReplay();
    if (r === 'pause') return setPaused(!st.paused);
    if (r === 'next') return show(st.i + 1);
    if (r === 'prev') return show(Math.max(0, st.i - 1));
    if (r === 'again') return show(0);
    if (r === 'share') return shareYear(st, b);
  });
  addEventListener('keydown', onKey);
  initMap(st);
  show(0);
}

const pauseIcon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const playIcon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>';

function onKey(e) {
  if (!open) return;
  if (e.key === 'Escape') closeReplay();
  else if (e.key === 'ArrowRight') show(open.i + 1);
  else if (e.key === 'ArrowLeft') show(Math.max(0, open.i - 1));
  else if (e.key === ' ') { e.preventDefault(); setPaused(!open.paused); }
}

export function stopReplay() {
  if (!open) return;
  clearTimeout(open.timer);
  open.map?.remove();
  open.el.remove();
  removeEventListener('keydown', onKey);
  document.body.style.overflow = '';
  open = null;
}
function closeReplay() { const cb = open?.onClose; stopReplay(); cb?.(); }

async function initMap(st) {
  const pinned = st.list.filter((m) => m.lat != null);
  if (!pinned.length) return;
  let ml;
  try { ml = await loadLib(); } catch { return; }
  if (open !== st) return;
  const map = new ml.Map({ container: $('.replay-map', st.el), style: STYLE, interactive: false, attributionControl: { compact: true }, center: [pinned[0].lng, pinned[0].lat], zoom: 3 });
  st.map = map;
  st.ml = ml;
  map.on('load', () => {
    const b = new ml.LngLatBounds();
    for (const m of pinned) b.extend([m.lng, m.lat]);
    if (st.i <= 0 || st.slides[st.i]?.type === 'outro') map.fitBounds(b, { padding: 80, maxZoom: 11, animate: false });
    else fly(st, st.slides[st.i]);
  });
}

function fly(st, slide) {
  const { map, ml } = st;
  if (!map) return;
  const seen = st.list.slice(0, st.slides.indexOf(slide)).filter((m) => m.lat != null);
  for (const mk of st.markers || []) mk.remove();
  st.markers = seen.map((m) => {
    const d = document.createElement('span');
    d.className = 'replay-dot' + (m === slide.m ? ' now' : '');
    d.style.background = KINDS[m.kind].color;
    return new ml.Marker({ element: d }).setLngLat([m.lng, m.lat]).addTo(map);
  });
  if (slide.type === 'moment' && slide.m.lat != null) {
    const to = { center: [slide.m.lng, slide.m.lat], zoom: 12.5 };
    calm() ? map.jumpTo(to) : map.flyTo({ ...to, speed: 1.4, curve: 1.6, essential: false });
  } else if (slide.type !== 'moment') {
    const pinned = st.list.filter((m) => m.lat != null);
    if (!pinned.length) return;
    const b = new ml.LngLatBounds();
    for (const m of pinned) b.extend([m.lng, m.lat]);
    map.fitBounds(b, { padding: 80, maxZoom: 11, animate: !calm(), duration: 1600 });
  }
}

function show(i) {
  const st = open;
  if (!st || i >= st.slides.length) return;
  clearTimeout(st.timer);
  st.i = i;
  const slide = st.slides[i];
  [...st.el.querySelectorAll('.replay-bars i')].forEach((bar, k) => { bar.className = k < i ? 'done' : k === i ? 'on' : ''; });
  const card = $('.replay-card', st.el);
  card.className = `replay-card ${slide.type}`;
  card.innerHTML = slideHtml(st, slide);
  for (const img of card.querySelectorAll('img[data-photo]')) {
    const p = S.state.photos[img.dataset.photo];
    if (p) S.photoUrl(p, img.dataset.size).then((u) => { if (u) img.src = u; });
  }
  fly(st, slide);
  st.el.classList.toggle('end', slide.type === 'outro');
  if (slide.type !== 'outro') {
    const ms = slide.type === 'intro' ? INTRO : STEP;
    st.left = ms;
    if (!st.paused) run(st, ms);
    st.el.style.setProperty('--step', `${ms}ms`);
  }
}
function run(st, ms) {
  st.started = Date.now();
  st.el.classList.remove('paused');
  st.timer = setTimeout(() => show(st.i + 1), ms);
}
function setPaused(p) {
  const st = open;
  if (!st) return;
  st.paused = p;
  $('[data-r=pause]', st.el).innerHTML = p ? playIcon : pauseIcon;
  $('[data-r=pause]', st.el).setAttribute('aria-label', p ? 'Play' : 'Pause');
  if (p) { clearTimeout(st.timer); st.left = Math.max(300, st.left - (Date.now() - st.started)); st.el.classList.add('paused'); }
  else if (st.slides[st.i].type !== 'outro') run(st, st.left);
}

function slideHtml(st, slide) {
  const s = st.stats;
  const name = S.state.space?.name || 'Us';
  if (slide.type === 'intro') {
    return `<p class="eyebrow">${esc(name)}</p><h2>Our ${esc(st.year)}</h2>
      <p>${plural(s.moments, 'moment')}${s.places ? ` in ${plural(s.places, 'place')}` : ''}${s.photos ? `, ${plural(s.photos, 'photo')}` : ''}.</p>`;
  }
  if (slide.type === 'outro') {
    return `<p class="eyebrow">${esc(name)}</p><h2>That was ${esc(st.year)} ♥</h2>
      <div class="replay-stats">
        <span><b>${s.moments}</b>moments</span><span><b>${s.places}</b>places</span>
        <span><b>${s.trips}</b>${s.trips === 1 ? 'trip' : 'trips'}</span><span><b>${s.km >= 1 ? esc(fmtDistance(s.km)) : s.days}</b>${s.km >= 1 ? 'between pins' : 'days together'}</span>
      </div>
      ${s.top ? `<p class="small">Most visited: ${esc(s.top[0])}, ${s.top[1]} times</p>` : ''}
      <div class="row"><button class="btn primary grow" data-r="share">Share our year</button><button class="btn ghost" data-r="again">Watch again</button></div>`;
  }
  const m = slide.m;
  const ph = S.photosOf(m.id)[0];
  const k = KINDS[m.kind];
  return `${ph ? `<div class="replay-photo"><img data-photo="${esc(ph.id)}" data-size="f" alt=""></div>` : `<div class="replay-sticker">${sticker(m.sticker, 64) || icon('heart', 56)}</div>`}
    <p class="eyebrow"><span class="dot" style="background:${k.color}"></span> ${esc(fmtDay(dayOf(m), { year: true }))}</p>
    <h3>${esc(m.title)}</h3>${m.place_name ? `<p class="small">${icon('pin', 14)} ${esc(m.place_name)}</p>` : ''}
    ${m.note ? `<p class="small muted">“${esc(m.note.slice(0, 120))}${m.note.length > 120 ? '…' : ''}”</p>` : ''}`;
}

// ---------- the picture to share ----------

const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

/** A 1080×1350 picture of the year: the numbers and up to six photos. Only photos stored in Heartmap are used. */
export async function yearPicture(st) {
  const css = getComputedStyle(document.documentElement);
  const v = (n, f) => css.getPropertyValue(n).trim() || f;
  const head = `${v('--head-weight', '600')} SIZEpx ${v('--font-head', 'Fredoka, sans-serif')}`, body = v('--font-body', 'Nunito, sans-serif');
  const hf = (px) => head.replace('SIZE', px);
  const W = 1080, H = 1350;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = v('--cream', '#FFF7F4'); g.fillRect(0, 0, W, H);
  await document.fonts?.ready;
  g.fillStyle = v('--rose', '#E0607E');
  g.font = hf(44);
  g.fillText(S.state.space?.name || 'Us', 80, 130);
  g.fillStyle = v('--ink', '#3A2E39');
  g.font = hf(150);
  g.fillText(`Our ${st.year}`, 72, 280);
  const s = st.stats;
  const nums = [[s.moments, 'moments'], [s.places, 'places'], [s.trips, s.trips === 1 ? 'trip' : 'trips'], s.km >= 1 ? [fmtDistance(s.km), 'between pins'] : [s.days, 'days together']];
  nums.forEach(([n, label], i) => {
    const x = 80 + (i % 2) * 470, y = 400 + Math.floor(i / 2) * 150;
    g.fillStyle = v('--ink', '#3A2E39'); g.font = hf(80); g.fillText(String(n), x, y);
    g.fillStyle = v('--muted', '#6F616D'); g.font = `700 34px ${body}`; g.fillText(label, x, y + 48);
  });
  const photos = st.list.flatMap((m) => S.photosOf(m.id).filter((p) => !p.url).slice(0, 1)).slice(-6);
  const imgs = (await Promise.all(photos.map(async (p) => loadImg(await S.photoUrl(p, 't'))))).filter(Boolean);
  const size = 300, gap = 20, top = 720;
  imgs.forEach((img, i) => {
    const x = 80 + (i % 3) * (size + gap), y = top + Math.floor(i / 3) * (size + gap);
    const r = Math.max(size / img.width, size / img.height);
    g.save();
    g.beginPath(); g.roundRect ? g.roundRect(x, y, size, size, 36) : g.rect(x, y, size, size); g.clip();
    g.drawImage(img, x + (size - img.width * r) / 2, y + (size - img.height * r) / 2, img.width * r, img.height * r);
    g.restore();
  });
  if (!imgs.length) {
    g.fillStyle = v('--pink', '#FBE3E8'); g.beginPath(); g.arc(W / 2, 980, 170, 0, Math.PI * 2); g.fill();
    g.fillStyle = v('--rose', '#E0607E'); g.font = hf(160); g.textAlign = 'center'; g.fillText('♥', W / 2, 1035); g.textAlign = 'left';
  }
  g.fillStyle = v('--rose', '#E0607E');
  g.font = hf(40);
  g.fillText('heartmap', 80, H - 60);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

async function shareYear(st, btn) {
  btn.disabled = true;
  try {
    const blob = await yearPicture(st);
    const file = new File([blob], `heartmap-${st.year}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: `Our ${st.year}` }).catch(() => {});
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Saved the picture');
    }
  } catch (e) { toast(e.message || 'Could not make the picture.'); }
  btn.disabled = false;
}
