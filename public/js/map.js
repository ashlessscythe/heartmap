// The memory map: a pin per logged place (MapLibre with OpenFreeMap tiles), filters, a count of places and
// moments, and "find pins" for places that came in by import without coordinates.

import * as S from './store.js';
import { $, esc, KINDS, dayOf, fmtDay, plural, toast, today } from './util.js';

export const STYLE = 'https://tiles.openfreemap.org/styles/positron';
let lib = null, map = null, markers = [], focusId = null, wrapEl = null, finding = false;

export function loadLib() {
  lib ??= new Promise((res, rej) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = '/vendor/maplibre/maplibre-gl.css';
    document.head.append(css);
    const s = document.createElement('script');
    s.src = '/vendor/maplibre/maplibre-gl.js';
    s.onload = () => res(window.maplibregl);
    s.onerror = () => { lib = null; rej(new Error('map failed to load')); };
    document.head.append(s);
  });
  return lib;
}

const replayYear = () => {
  const t = today();
  const pinned = S.moments().filter((m) => m.lat != null && m.kind !== 'plan' && dayOf(m) <= t);
  return pinned.length ? pinned.map((m) => dayOf(m).slice(0, 4)).sort().pop() : null;
};
export const focusMoment = (id) => { focusId = id; };
export function hideMap() { /* the map stays alive in memory; its element is replaced when another tab renders */ }

const FILTERS = [['all', 'All'], ['favorites', 'Favorites'], ['trips', 'Trips'], ['year', 'This year']];
function filtered(filter) {
  const year = today().slice(0, 4);
  return S.moments().filter((m) => filter === 'all' || (filter === 'favorites' && m.favorite) || (filter === 'trips' && m.kind === 'trip') || (filter === 'year' && dayOf(m).startsWith(year)));
}

/** Groups moments that share a spot (about 50 m) into one pin. */
function groupPins(list) {
  const pins = new Map();
  for (const m of list) {
    if (m.lat == null || m.lng == null) continue;
    const k = `${m.lat.toFixed(3)},${m.lng.toFixed(3)}`;
    if (!pins.has(k)) pins.set(k, { lat: m.lat, lng: m.lng, list: [] });
    pins.get(k).list.push(m);
  }
  return [...pins.values()];
}

export async function showMap(root, opts) {
  const { filter, onFilter, pill = () => '' } = opts;
  const wrap = $('.mapwrap', root);
  if (!wrap) return;
  const list = filtered(filter);
  const pins = groupPins(list);
  const unpinned = S.moments().filter((m) => m.place_name && m.lat == null && S.mayEdit(m));
  const counts = new Map();
  for (const m of list) if (m.place_name) counts.set(m.place_name, (counts.get(m.place_name) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];

  $('.map-chips', wrap)?.remove();
  $('.map-card', wrap)?.remove();
  wrap.insertAdjacentHTML('beforeend', `<div class="map-chips" role="group" aria-label="Filter">${FILTERS.map(([k, l]) =>
    `<button class="chip dark" data-f="${k}" aria-pressed="${filter === k}">${l}</button>`).join('')}</div>
    <div class="map-card">${pill()}<h2>${plural(pins.length, 'place')}, ${plural(list.length, 'moment')}</h2>
      ${top && top[1] > 1 ? `<p class="small muted">Most visited: ${esc(top[0])} · ${top[1]} times</p>` : ''}
      ${unpinned.length ? `<div class="row"><p class="small grow">${plural(unpinned.length, 'moment')} ${unpinned.length === 1 ? 'has' : 'have'} a place but no pin.</p>
        <button class="btn ghost" data-find style="min-height:44px">${finding ? 'Finding…' : 'Find pins'}</button></div>` : ''}
      ${!list.length ? '<p class="small muted">Log a moment with a place and it drops a pin here.</p>' : ''}
      ${replayYear() ? `<a class="btn quiet" href="#/replay/${replayYear()}" style="align-self:flex-start;min-height:36px">Replay ${replayYear()}</a>` : ''}
    </div>`);
  wrap.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => onFilter(b.dataset.f));
  const find = $('[data-find]', wrap);
  if (find) find.onclick = () => findPins(unpinned, () => showMap(root, opts));

  let ml;
  try { ml = await loadLib(); } catch {
    $('#map', wrap).innerHTML = '<div class="map-offline"><p>The map needs a connection the first time. Your moments are all safe.</p></div>';
    return;
  }
  const el = $('#map', wrap);
  if (!el) return;
  if (!map || wrapEl !== wrap) {
    map?.remove();
    wrapEl = wrap;
    map = new ml.Map({ container: el, style: STYLE, center: [-98, 39], zoom: 2.4, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
    map.touchZoomRotate.disableRotation();
    map.on('error', (e) => { if (/fetch|network/i.test(String(e?.error?.message))) $('.map-offline', wrap) || el.insertAdjacentHTML('beforeend', '<div class="map-offline" style="pointer-events:none"><p>Map tiles need a connection.</p></div>'); });
  }
  for (const mk of markers) mk.remove();
  markers = pins.map((p) => {
    const kinds = [...new Set(p.list.map((m) => m.kind))];
    const b = document.createElement('button');
    b.className = 'pin' + (p.list.length > 1 ? ' many' : '');
    b.dataset.n = p.list.length;
    b.style.background = kinds.length === 1 ? KINDS[kinds[0]].color : KINDS.date.color;
    b.setAttribute('aria-label', p.list.map((m) => m.title).join(', '));
    const popup = new ml.Popup({ offset: 24, closeButton: false, maxWidth: '260px' }).setHTML(
      `<div style="display:flex;flex-direction:column;gap:6px">${p.list.sort((a, c) => dayOf(c).localeCompare(dayOf(a))).slice(0, 6).map((m) =>
        `<a href="#/moment/${esc(m.id)}" style="color:var(--ink);text-decoration:none"><b>${esc(m.title)}</b><br><span style="color:var(--muted);font-size:13px">${esc(fmtDay(dayOf(m)))}${m.place_name ? ` · ${esc(m.place_name)}` : ''}</span></a>`).join('')}</div>`);
    const mk = new ml.Marker({ element: b, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).setPopup(popup).addTo(map);
    return mk;
  });
  const focus = focusId && S.state.moments[focusId];
  focusId = null;
  if (focus?.lat != null) {
    map.jumpTo({ center: [focus.lng, focus.lat], zoom: 14 });
  } else if (pins.length) {
    const b = new ml.LngLatBounds();
    for (const p of pins) b.extend([p.lng, p.lat]);
    map.fitBounds(b, { padding: { top: 90, bottom: 200, left: 50, right: 50 }, maxZoom: 13, animate: false });
  }
  requestAnimationFrame(() => map?.resize());
}

/** Looks each place up once (about one a second, as the free place search asks) and saves the first match. */
async function findPins(list, done) {
  if (finding) return;
  if (!S.state.online) return toast('Finding pins needs a connection.');
  finding = true;
  const space = S.state.spaceId; // stops if another space is opened: the rest can be found next time
  done();
  const cache = new Map();
  let found = 0, missed = 0;
  for (const m of list) {
    if (S.state.spaceId !== space) break;
    let hit = cache.get(m.place_name);
    if (hit === undefined) {
      try { hit = (await S.api('GET', `/api/geo?q=${encodeURIComponent(m.place_name)}`))[0] || null; } catch { hit = null; }
      cache.set(m.place_name, hit);
      await new Promise((r) => setTimeout(r, 1100));
    }
    if (S.state.spaceId !== space) break;
    if (hit) { await S.saveMoment({ ...m, lat: hit.lat, lng: hit.lng }); found++; } else missed++;
  }
  finding = false;
  toast(`Pinned ${plural(found, 'moment')}${missed ? `; ${missed} couldn't be found (edit them to pick the place)` : ''}.`, 4500);
  done();
}
