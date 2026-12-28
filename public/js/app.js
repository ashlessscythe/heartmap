// Heartmap's screens: setup and pairing, Home, Calendar, Map, Gallery, Us, and the sheets for logging and
// viewing a moment or a person. Hash routes (#/home, #/moment/<id>, #/person/<id>, #/log, #/join/<code>) so the back button works.

import * as S from './store.js';
import {
  $, $$, esc, linked, icon, sticker, STICKERS, KINDS, COLORS, today, dayOf, timeOf, startMs, fmtDay, fmtTime, fmtWhen, countdown,
  daysBetween, parseDay, ymd, MONTHS, plural, toast, buzz, uid, timezone, onYear, nextAnniversary, yearsLabel,
  nextBirthday, isAutoTitle, noteWords, distanceKm, fmtDistance, clockIn, zoneGap, callWindow, saveFile,
} from './util.js';
import { showMap, hideMap, focusMoment } from './map.js';
import { readZip } from './unzip.js';
import * as B from './backup.js';
import { lockOn, lockActive, setLock, checkLock, clearLock, lockScreen, watchLock, initBio, bioName, bioOn, setBio, withKid, kidDone } from './lock.js';
import { CHILD_LABELS, useKids, kidAct, kidCards, kidLine, makeKidCard, names } from './kids.js';
import { useComments, commentsCard, commentAct, commentDrafts, restoreDrafts, resetComments, selecting } from './comments.js';
import { useWall, viewWall, viewWrite, viewPost, viewQuestion, isQuestion, opened, closed, wallAct, wallSubmit, wallFiles, addToPost, resetWall, leaveWall, reactionsHtml, checkWords } from './wall.js';
import { useTaps, tapArt, quickChips, tapsNow, viewTaps, viewTap, tapsAct, resetTaps, startTap, sorting } from './taps.js';
import { useSettings, viewSettings, pageOf } from './settings.js';
import { useBell, viewBell, leaveBell, bellAct } from './bell.js';
import { useShare, shareAct, linkLines, shareButton, alsoFields, intoFields, spacesText } from './share.js';
import { useInbox, inboxAct, start as startInbox } from './inbox.js';
import { fromPlain } from './rich.js';
import { useJournal, journalForm, journalPage, journalAct, journalTitle, setKind, pickUpDraft, dropDraft, flushDraft, fit, written as writtenEntry, listen as listenJournal } from './journal.js';
import { pickPicture, pictureButtons, pictureAct } from './picture.js';
import * as W from './widget.js';
import { appleCard, showAppleCard, showAppleSetup, resumeApple, appleAct } from './apple.js';
import { ownLook, lookOf, setUsual, setOwn, lastLook, keepLook } from './look.js';
import { startReplay, stopReplay, replayYears } from './replay.js';
import { ACCEPT, countOf, isTall, isVideo, picked, playBadge, trimAll, unread } from './video.js';

/** Tip jar, shown on the web only: the iPhone app leaves it out (App Store rule 3.1.1 on tips through outside links). */
const KOFI_URL = 'https://ko-fi.com/tonyagua';

const app = $('#app'), tabs = $('#tabs'), sheet = $('#sheet');
// [label, accent, background, text, heading font]. Colours and fonts must match themes.css (test/themes.test.mjs checks).
const THEMES = {
  blush: ['Blush', '#E0607E', '#FFF7F4', '#3A2E39', 'Fredoka'], lavender: ['Lavender', '#7B68D9', '#F7F4FF', '#3A2E39', 'Comfortaa'],
  mint: ['Mint', '#2F9488', '#F3FAF6', '#3A2E39', "'Baloo 2'"], night: ['Night', '#E0607E', '#1F1A22', '#F3E9EE', 'Fredoka'],
  neon: ['Neon', '#FF3EA5', '#0B0A1A', '#F5F3FF', "'Tilt Neon'"], mainframe: ['Mainframe', '#39FF6A', '#040805', '#C4FFD2', 'VT323'],
  arcade: ['Arcade', '#FFD23F', '#1A1033', '#FFFFFF', "'Press Start 2P'"], princess: ['Princess', '#C2397F', '#FFF2F8', '#4A2340', "'Dancing Script'"],
  rainbow: ['Rainbow', '#8A4FE0', '#FFF9FD', '#3B2E5A', 'Sniglet'], fieldtrip: ['Field trip', '#FFC21A', '#FFF6D6', '#1E1E1E', 'Bangers'],
  spellbook: ['Spellbook', '#9E2A3A', '#1B1216', '#F3E6CF', "'Uncial Antiqua'"], apothecary: ['Apothecary', '#2F5D50', '#F2E8D5', '#2E2A22', "'IM Fell English'"],
  gala: ['Gala', '#17151C', '#FBF8F1', '#17151C', 'Cinzel'],
};
function applyTheme(t) {
  if (!THEMES[t]) t = 'blush';
  if (document.documentElement.dataset.theme === t) return;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEMES[t][2]);
  keepLook(t);
}
applyTheme(lastLook());
const TABS = { home: 'Home', wall: 'Wall', calendar: 'Calendar', map: 'Map', gallery: 'Gallery', bell: 'Alerts', us: 'Us' };
for (const a of $$('a', tabs)) a.innerHTML = `${icon(a.dataset.tab, 22)}<span>${TABS[a.dataset.tab]}</span>`;

let tab = 'home';
let usAt = { side: 'us', page: '' }; // where in Settings: #/us/<page> or #/you/<page>
const placeKey = () => (tab === 'us' ? `${usAt.side}/${usAt.page}` : tab);
let sheetRoute = null;
const ui = { select: null, shape: 'two', circleSize: 2, profileSize: 1, codes: {}, signin: {}, tapTo: null, search: '', cal: null, gallery: 'month', mapFilter: 'all', form: null, importResult: null, invite: null, link: null, editNote: null, recovery: null };

// ---------- routing ----------

function parse() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  return { name: parts[0] || 'home', arg: decodeURIComponent(parts[1] || ''), sub: parts[2] || '', id: parts[3] || '' };
}
/** How far down each tab was left, so coming back to one finds the same place. */
let places = {};
history.scrollRestoration = 'manual';
/** Goes somewhere in place of what's open now, so Back doesn't come back to it. */
const land = (hash) => { history.replaceState(null, '', hash); route(); };
const go = (hash) => { if (location.hash !== hash) location.hash = hash; else route(); };

async function route() {
  applyTheme(lookOf(S.state.spaceId));
  const r = parse();
  if (r.name === 'join' && r.arg) return joinScreen(r.arg);
  if (S.pending() && (!S.state.spaceId || S.pending().kind === 'rejoin')) return waitScreen();
  if (!S.state.spaceId) return setupScreen();
  if (r.name === 'wait' && S.pending()) return waitScreen();
  if (r.name === 'new' && !S.presenting()) {
    ui.shape = S.state.spaces.some((s) => s.family) ? 'two' : 'family';
    return setupScreen(r.arg === 'join' ? 'invite' : 'start');
  }
  if (r.name === 'in') return openIn(r.arg, TABS[r.sub] ? r.sub : 'home', r.sub === 'moment' ? r.id : '');
  tabs.hidden = false;
  if (r.name === 'replay') {
    if (!app.querySelector('.page, .mapwrap')) renderTab();
    const year = /^\d{4}$/.test(r.arg) ? r.arg : replayYears()[0];
    if (!year) { history.replaceState(null, '', `#/${tab}`); return route(); }
    return startReplay(year, () => (history.length > 1 ? history.back() : go(`#/${tab}`)));
  }
  stopReplay();
  if (['moment', 'log', 'person', 'post', 'question', 'write', 'taps', 'tap'].includes(r.name)) {
    if (['post', 'question', 'write'].includes(r.name) && !app.querySelector('.page, .mapwrap')) tab = 'wall';
    if (!app.querySelector('.page, .mapwrap')) renderTab();
    // The app looks again once it has heard from the server: what's being typed by then stays.
    if (r.name === 'log' && sheetRoute?.name === 'log' && (sheetRoute.arg || '') === (r.arg || '') && ui.form && $('form[data-form="moment"]', sheet)) return;
    const same = sheetRoute?.name === r.name && sheetRoute.arg === r.arg;
    if (r.name === 'tap' && !same) startTap(r.arg);
    sheetRoute = r;
    renderSheet();
    if (!same) sheet.scrollTop = 0;
    return;
  }
  closeSheet();
  if (tab === 'wall' && r.name !== 'wall') leaveWall();
  if (tab === 'bell' && r.name !== 'bell') leaveBell();
  const last = placeKey(), y = Math.max(0, scrollY);
  tab = r.name === 'you' ? 'us' : TABS[r.name] || r.name === 'search' ? r.name : 'home';
  if (tab === 'us') usAt = { side: r.name, page: pageOf(r.name, r.arg) };
  renderTab();
  if (placeKey() !== last) { places[last] = y; scrollTo(0, tab === 'search' || (tab === 'us' && usAt.page) ? 0 : places[placeKey()] || 0); }
  if (tab === 'search') $('#search-q')?.focus({ preventScroll: true });
}
addEventListener('hashchange', route);
// Tapping the tab you're on glides back to the top.
tabs.addEventListener('click', (e) => {
  if (e.target.closest('a[aria-current="page"]') && !sheetRoute) scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});

// Redrawing a page stops a flick dead, so news from other phones waits until the page (or sheet) has come to rest.
let scrolledAt = 0, fingers = 0, restTimer = 0, waiting = null;
const REST = 160;
const moving = () => { const ms = Date.now() - scrolledAt; return ms < REST || (fingers > 0 && ms < 3000); };
function whenStill(fn) {
  if (!moving()) { waiting = null; return fn(); }
  waiting = fn;
  clearTimeout(restTimer);
  restTimer = setTimeout(() => { if (waiting) whenStill(waiting); }, REST);
}
document.addEventListener('scroll', (e) => { if (e.target === document || e.target === sheet) scrolledAt = Date.now(); }, { capture: true, passive: true });
for (const t of ['touchstart', 'touchend', 'touchcancel']) document.addEventListener(t, (e) => { fingers = e.touches.length; }, { capture: true, passive: true });

/** #/in/<space>/<tab>: where a notification leads, so tapping one opens the space it came from. A Home Screen widget
 *  leads to a moment: #/in/<space>/moment/<id>. */
async function openIn(id, next, moment = '') {
  history.replaceState(null, '', `#/${next}`);
  if (!S.state.spaces.some((s) => s.id === id)) await S.refreshSpaces();
  if (await openSpace(id) && moment && S.isShown(S.state.moments[moment])) history.replaceState(null, '', `#/moment/${moment}`);
  route();
}
/** Opens another space. Not while presenting: whoever is looking at the phone would see it. */
async function openSpace(id) {
  if (id === S.state.spaceId) return true;
  if (S.presenting()) { toast('Stop presenting to switch spaces.'); return false; }
  return S.switchSpace(id);
}
/** What was on screen belongs to the last space: codes, an import, a half-typed search, an open sheet. */
function resetScreens() {
  closeSheet();
  $('.viewer')?.remove(); $('.space-menu')?.remove(); $('.writer-menu')?.remove();
  Object.assign(ui, { select: null, codes: {}, signin: {}, tapTo: null, search: '', cal: null, mapFilter: 'all', form: null, importResult: null, editNote: null, recovery: null });
  resetWall(); resetTaps();
  importData = null; importPhotos = new Map(); places = {};
  if (/^#\/(moment|post|question|write|log|person|replay|search|taps?)/.test(location.hash)) history.replaceState(null, '', '#/home');
  app.innerHTML = '';
  scrollTo(0, 0);
}

/** The Wall tab is there once there's someone to share with; a dot says something new is on it, or among the notifications. */
function updateTabs() {
  const a = $('[data-tab="wall"]', tabs), news = !S.presenting() && S.wallNews() && tab !== 'wall';
  a.hidden = solo() || S.presenting();
  a.classList.toggle('news', news);
  a.setAttribute('aria-label', news ? 'Wall, something new' : 'Wall');
  const b = $('[data-tab="bell"]', tabs), rang = !S.presenting() && S.bellNews() && tab !== 'bell';
  b.classList.toggle('news', rang);
  b.setAttribute('aria-label', rang ? 'Notifications, something new' : 'Notifications');
}
function renderTab() {
  updateTabs();
  $$('a', tabs).forEach((a) => a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (tab !== 'map') hideMap();
  const views = { home: viewHome, wall: viewWall, calendar: viewCalendar, map: viewMap, gallery: viewGallery, bell: viewBell, us: () => viewSettings(usAt.side, usAt.page), search: viewSearch };
  if (tab === 'map' && app.querySelector('.mapwrap')) return showMap(app, mapOpts());
  app.innerHTML = views[tab]();
  if (tab === 'map') showMap(app, mapOpts());
  if (tab !== 'map' && tab !== 'us' && tab !== 'search' && tab !== 'wall' && tab !== 'bell') app.insertAdjacentHTML('beforeend', `<button class="fab" data-act="log" aria-label="Log a moment">${icon('plus', 26)}</button>`);
  if (S.presenting()) app.insertAdjacentHTML('afterbegin', `<div class="presenting" role="status">${icon('eye', 16)} Presenting<button class="btn quiet" data-act="present-exit">Stop</button></div>`);
  if (!['map', 'search', 'bell', 'us'].includes(tab)) $('.page', app)?.insertAdjacentHTML('afterbegin', spacePill());
  if (tab === 'us') showAppleCard();
  hydratePhotos(app);
  document.title = `${tab === 'bell' ? 'Notifications' : tab === 'us' ? 'Settings' : TABS[tab] || 'Search'} · Heartmap`;
}

function renderSheet() {
  const r = sheetRoute;
  if (!r) return;
  if (r.name === 'moment') {
    const m = S.state.moments[r.arg];
    if (!S.isShown(m)) { closeSheet(); history.replaceState(null, '', `#/${tab}`); return; }
    S.markSeen([m.id]);
    const drafts = commentDrafts(sheet);
    sheet.innerHTML = `<div class="inner">${viewMoment(m)}</div>`;
    restoreDrafts(sheet, drafts);
  } else if (r.name === 'post') {
    const p = S.state.posts[r.arg];
    if (!S.isPostShown(p) || !S.canRead()) { closeSheet(); history.replaceState(null, '', `#/${tab}`); return; }
    opened('post', p.id);
    const drafts = commentDrafts(sheet);
    sheet.innerHTML = `<div class="inner">${viewPost(p)}</div>`;
    restoreDrafts(sheet, drafts);
  } else if (r.name === 'question' || r.name === 'write') {
    if (!S.hasCompany() || !S.canRead() || S.presenting() || (r.name === 'question' && !isQuestion(r.arg))) { closeSheet(); history.replaceState(null, '', `#/${tab}`); return; }
    if (r.name === 'question') opened('question', r.arg);
    sheet.innerHTML = `<div class="inner">${r.name === 'write' ? viewWrite() : viewQuestion(r.arg)}</div>`;
  } else if (r.name === 'person') {
    const p = S.state.people[r.arg];
    if (!p || p.deleted || p.gone) { closeSheet(); history.replaceState(null, '', `#/${tab}`); return; }
    // Keep anything half-written in the note forms when the page redraws (a save, or a change from another phone).
    const drafts = $$('form[data-form="note"]', sheet).map((f) => [`${f.dataset.kind}:${f.dataset.id || ''}`, $('input[name=label]', f)?.value, $('textarea', f).value]);
    sheet.innerHTML = `<div class="inner">${viewPerson(p)}</div>`;
    for (const [key, label, body] of drafts) {
      const [kind, id] = key.split(':');
      const f = $(`form[data-form="note"][data-kind="${kind}"]${id ? `[data-id="${CSS.escape(id)}"]` : ':not([data-id])'}`, sheet);
      if (!f) continue;
      if (label && $('input[name=label]', f)) $('input[name=label]', f).value = label;
      if (body) $('textarea', f).value = body;
    }
  } else if (r.name === 'taps' || r.name === 'tap') {
    if (!S.others().length || S.presenting()) { closeSheet(); history.replaceState(null, '', `#/${tab}`); return; }
    sheet.innerHTML = `<div class="inner">${r.name === 'taps' ? viewTaps() : viewTap()}</div>`;
  } else {
    if (r.arg && !S.isShown(S.state.moments[r.arg])) { closeSheet(); history.replaceState(null, '', `#/${tab}`); return; }
    if (!ui.form || ui.form.forId !== (r.arg || null)) ui.form = newForm(r.arg ? S.state.moments[r.arg] : null);
    sheet.innerHTML = `<div class="inner">${viewForm()}</div>`;
    fit();
    requestAnimationFrame(() => showKind());
  }
  sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  hydratePhotos(sheet);
  if (r.name === 'log' && !r.arg && ui.form.kind !== 'journal') $('#f-title', sheet)?.focus({ preventScroll: true });
  updateTabs();
}
function closeSheet() {
  if (sheet.hidden) return;
  flushDraft();
  closed();
  resetComments();
  sheet.hidden = true; sheet.innerHTML = ''; sheetRoute = null; ui.form = null; ui.editNote = null;
  document.body.style.overflow = '';
}
const back = () => (history.length > 1 ? history.back() : go(`#/${tab === 'us' ? 'home' : tab}`));

// Swipe left to right on an open moment to close it, the way iPhone apps go back. The sheet follows the finger;
// a short or mostly vertical drag springs back. Text fields and sideways-scrolling strips keep their own swipes.
(() => {
  let x0 = 0, y0 = 0, dx = 0, on = false, dragging = false;
  const sideways = (el) => { for (let e = el; e && e !== sheet; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true; return false; };
  sheet.addEventListener('touchstart', (e) => {
    on = ['moment', 'person', 'post', 'question', 'taps'].includes(sheetRoute?.name) && e.touches.length === 1 && !e.target.closest('input, textarea, select, .grip, .maplibregl-map') && !sideways(e.target);
    if (!on) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; dragging = false;
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!on) return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!dragging) {
      if (Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) { on = false; return; }
      if (mx < 12 || mx < Math.abs(my) * 1.5) return;
      dragging = true; sheet.style.transition = 'none';
    }
    dx = Math.max(0, mx);
    sheet.style.transform = `translateX(${dx}px)`;
  }, { passive: true });
  const end = () => {
    if (!on || !dragging) { on = false; return; }
    on = dragging = false;
    const w = sheet.clientWidth || innerWidth;
    sheet.style.transition = 'transform 0.18s ease-out';
    if (dx > Math.min(110, w / 4)) {
      sheet.style.transform = `translateX(${w}px)`;
      setTimeout(() => { back(); setTimeout(() => { sheet.style.transition = ''; sheet.style.transform = ''; }, 150); }, 170);
    } else {
      sheet.style.transform = '';
      setTimeout(() => { sheet.style.transition = ''; }, 190);
    }
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
})();

// Swipe left or right on the calendar to go to the next or previous month.
(() => {
  let x0 = 0, y0 = 0, on = false;
  app.addEventListener('touchstart', (e) => {
    on = tab === 'calendar' && !sheetRoute && e.touches.length === 1 && !!e.target.closest('.cal, .legend, header.top');
    if (on) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }
  }, { passive: true });
  app.addEventListener('touchend', (e) => {
    if (!on) return;
    on = false;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 400);
    changeMonth(dx < 0 ? 1 : -1);
    const cal = $('.cal', app);
    cal?.animate([{ transform: `translateX(${dx < 0 ? 40 : -40}px)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
  }, { passive: true });
  app.addEventListener('touchcancel', () => { on = false; }, { passive: true });
})();

S.on((type, data) => {
  if (type === 'switched') { resetScreens(); return route(); }
  if (type === 'spaces') return updatePill();
  if (type === 'bell') { updateTabs(); if (tab === 'bell' && !sheetRoute && app.querySelector('.page')) whenStill(redrawChanged); return; }
  if (type === 'forgot') return dropMissed(data);
  if (type === 'change') {
    if (!S.state.spaceId) return route();
    updatePill(); updateTabs();
    whenStill(redrawChanged);
  }
  if (type === 'net') updateStatus();
  if (type === 'tap') receiveTap(data);
  if (type === 'missed') addMissed(data);
  if (type === 'error') toast(data, 4000);
  if (type === 'removed') toast(`You're no longer in ${data || 'that space'}.`, 5000);
  if (type === 'signedout') { toast('This device was signed out.'); S.signOutHere(); }
});
/** Shows what changed on whatever is open, where it was scrolled to, leaving anything being typed alone. */
function redrawChanged() {
  if (!S.state.spaceId) return;
  const typingInSheet = sheet.contains(document.activeElement) && document.activeElement.matches('textarea, input');
  const viewing = ['moment', 'person', 'post', 'question', 'write', 'taps'].includes(sheetRoute?.name);
  if (viewing && !typingInSheet && !selecting() && !sorting() && !$('#person-edit form', sheet)) renderSheet();
  if (!sheetRoute || viewing) {
    const y = scrollY;
    const typing = app.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');
    if (app.querySelector('.page, .mapwrap') && !typing && !$('.writer-menu', app) && !$('#person-edit form, #add-person form, #space-names form', app)) { renderTab(); scrollTo(0, y); }
  }
}

// ---------- photos load after render ----------

function hydratePhotos(root) {
  for (const img of $$('img[data-photo]', root)) {
    const p = S.state.photos[img.dataset.photo];
    if (!p) continue;
    S.photoUrl(p, img.dataset.size || 't').then((u) => { if (u && img.getAttribute('src') !== u) img.src = u; });
  }
}
const photoImg = (p, size = 't', alt = '') => `<img data-photo="${esc(p.id)}" data-size="${size}" alt="${esc(alt)}" decoding="async">`;

// ---------- small pieces ----------

/** Someone's circle: their picture, over their colour and first letter (which show while it loads, or without one). */
const avatar = (p, cls = '') => {
  if (!p) return '';
  const pic = S.pictureOf(p), now = pic && S.photoNow(pic);
  return `<span class="avatar ${cls}" style="background:${esc(p.color)}" aria-hidden="true">${esc(p.display_name[0]?.toUpperCase() || '?')}${pic ? `<img data-photo="${esc(pic.id)}" ${now ? `src="${now}"` : ''} alt="">` : ''}</span>`;
};
/** Everyone's circles, up to `max`, then how many more. */
const avatarRow = (list, max = 5) => { const n = list.length > max ? max - 1 : max; return `<span class="avatars">${list.slice(0, n).map((p) => avatar(p)).join('')}${list.length > max ? `<span class="avatar more" aria-label="and ${list.length - n} more">+${list.length - n}</span>` : ''}</span>`; };
const US = 'You, your people and settings';
/** Your picture, at the top of a tab: it leads to Us. */
const mePic = () => (S.presenting() || !S.me() ? '' : `<a class="me" href="#/us" aria-label="${US}">${avatar(S.me(), 'mine')}</a>`);
const nameOf = (id) => S.state.people[id]?.display_name || 'Someone';
function withLine(m) {
  const others = (m.with || []).filter((id) => id !== S.state.meId).map(nameOf);
  return others.length ? `with ${others.map(esc).join(', ')}` : '';
}
/** What's new about a moment, in a word or two. */
const NEWS = { new: 'New', comment: 'New comment', photo: 'New photo', video: 'New video' };
/** One moment in a list, bold with a tag when it's new to you; with fade, the others step back. With thumb, a moment that has photos shows its first one where the kind's dot would be. */
function momentRow(m, { showDate = true, thumb = false, fade = false } = {}) {
  const k = KINDS[m.kind], n = S.newsOn(m.id);
  const photos = S.photosOf(m.id), ph = thumb ? 0 : photos.length;
  return `<a class="item${n ? ' new' : fade ? ' read' : ''}" href="#/moment/${esc(m.id)}">
    ${thumb && photos.length ? `<span class="row-ph" aria-hidden="true">${photoImg(photos[0])}</span>` : `<span class="dot" style="background:${k.color}" aria-hidden="true"></span>`}
    <span class="grow"><span class="t">${esc(m.title)}</span>${m.mine ? `<span class="d">${icon('lock', 13)} Only you</span>` : m.parents ? `<span class="d">${icon('lock', 13)} Parents only</span>` : m.place_name ? `<span class="d">${esc(m.place_name)}</span>` : ''}</span>
    ${n ? `<b class="tag">${NEWS[n.what]}</b>` : ''}${m.sticker && !n ? sticker(m.sticker, 20) : ''}${ph && !n ? `<span class="d">${icon('camera', 16)} ${ph}</span>` : ''}
    ${m.postponed ? '<span class="d">Postponed</span>' : showDate ? `<span class="d">${esc(fmtDay(dayOf(m)))}</span>` : ''}${m.pending ? `<span class="d" title="Saving">${icon('cloud', 16)}</span>` : ''}
  </a>`;
}
useWall({
  avatar, nameOf, photoImg, relTag: (p) => relTag(p), when: (ms) => when(ms), ago: (ms) => ago(ms), byStart: (a, b) => byStart(a, b), go, land, back, openViewer, mePic: () => mePic(),
  redraw: () => { if (sheetRoute) { const y = sheet.scrollTop; renderSheet(); sheet.scrollTop = y; } else { const y = scrollY; renderTab(); scrollTo(0, y); } },
});
useComments({ avatar, nameOf, when: (ms) => when(ms), refresh: () => redrawChanged(), redraw: () => { const y = sheet.scrollTop; renderSheet(); sheet.scrollTop = y; } });
useBell({ ago: (ms) => ago(ms), mePic: () => mePic(), openSpace, go });
useTaps({ sheet, go, back, land, sendTap, redraw: () => { const y = sheet.scrollTop; renderSheet(); sheet.scrollTop = y; } });
useJournal({ sheet, form: () => ui.form, readForm: () => readForm(), rerender: () => rerenderForm(false), restart: () => { const { forId } = ui.form; ui.form = newForm(forId ? S.state.moments[forId] : null); if (!forId) setKind(ui.form, 'journal'); ui.form.kindTouched = true; rerenderForm(false); },
  placeHtml: () => placeHtml(), seesOptions: (f) => whoSees(f), photosHtml: () => photosField(true), alsoFields, kindChips: (f) => kindChips(f), writerButton: () => writerButton(), everyone: () => everyone() });
listenJournal(sheet);
useShare({ hydratePhotos, photoImg, openSpace, go, names });
useInbox({
  openSpace,
  /** A moment is open in the form, with something in it that isn't saved. */
  writing: () => {
    if (!ui.form || sheetRoute?.name !== 'log') return false;
    readForm();
    const f = ui.form;
    return !!(f.forId || f.title.trim() || f.note.trim() || f.files.length);
  },
  toForm: ({ files, text, title }) => {
    const f = ui.form, journal = f.kind === 'journal';
    formAddFiles(files);
    if (title && !journal && !f.title.trim()) f.title = title; else if (title) text = [title, text].filter(Boolean).join('\n');
    if (text) f.note = [f.note.trimEnd(), journal ? fromPlain(text) : text].filter(Boolean).join('\n');
    rerenderForm(false);
  },
  toWall: (shared) => { closeSheet(); addToPost(shared); go('#/write'); },
  toMoment: ({ files, text, title, day }) => {
    closeSheet();
    pendingFiles = files; pendingDay = day; pendingWords = { title, note: text.slice(0, 2000) };
    if (text.length > 2000) toast('That’s longer than a note can be, so the end is left out.', 4000);
    go('#/log');
  },
});
useKids({ avatar, go, redraw: () => { if (sheetRoute) { const y = sheet.scrollTop; renderSheet(); sheet.scrollTop = y; } else { const y = scrollY; renderTab(); scrollTo(0, y); } },
  inviteHtml: (p) => inviteHtml(p) });
// ---------- several spaces: the switcher ----------

/** The space on screen, at the top of every tab, once you're in more than one. Tapping it opens the list. */
function spacePill() {
  if (!S.many() || S.presenting()) return '';
  return `<button class="space-pill" data-act="spaces" aria-haspopup="menu">${spacePillIn()}</button>`;
}
const spacePillIn = () => `<span class="n">${esc(S.spaceName(S.state.spaceId))}</span>${icon('back', 14, 'style="transform:rotate(-90deg)"')}${S.anyNews() ? '<i class="news"></i><span class="sr">New in another space</span>' : ''}`;
function updatePill() {
  const el = $('.space-pill:not(.kid)', app);
  if (el) el.innerHTML = spacePillIn();
  const menu = $('.space-menu .list');
  if (menu) menu.innerHTML = spaceRows();
  const card = $('#spaces-card .list');
  if (card) card.innerHTML = spaceRows();
}
const spaceRows = () => S.state.spaces.map((s) => `<button role="menuitemradio" aria-checked="${s.id === S.state.spaceId}" data-act="open-space" data-id="${esc(s.id)}">
  <span class="grow">${esc(S.spaceName(s.id))}${s.e2e ? ' 🔒' : ''}${s.nick ? `<small class="in-space">${esc(s.name)}</small>` : ''}</span>${S.hasNews(s.id) ? '<b class="new">New</b>' : ''}</button>`).join('');
function spaceMenu() {
  const el = document.createElement('div');
  el.className = 'space-menu';
  el.innerHTML = `<div class="box" role="menu" aria-label="Your spaces"><p class="eyebrow">Your spaces</p><div class="list">${spaceRows()}</div>
    <div class="chips"><a class="btn ghost" href="#/new">${icon('plus', 18)} Start a space</a><a class="btn ghost" href="#/new/join">Join with a code</a></div></div>`;
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('a')) el.remove(); });
  document.body.append(el);
  ($('[aria-checked="true"]', el) || $('button', el)).focus();
}
/** Us: every space you're in, and how to get another. */
function spacesCard() {
  if (S.presenting()) return '';
  return `<div class="card" id="spaces-card"><h3>Your spaces</h3>
    <p class="small muted">${S.many() ? 'Each space has its own people, moments, map and photos. To put a moment in two of them, open it and share it into the other.' : 'You can be in more than one: say, one for the two of you and one with your family. Each has its own people, moments, map and photos, and nobody sees a space they\'re not in.'}</p>
    ${S.many() ? `<div class="list space-list" role="menu" aria-label="Your spaces">${spaceRows()}</div>` : ''}
    <div class="chips"><a class="btn ghost" href="#/new">${icon('plus', 18)} Start a space</a><a class="btn ghost" href="#/new/join">Join with a code</a></div>
    ${S.state.limited ? `<p class="small muted">This device was let in by someone in ${S.many() ? 'these spaces' : 'this space'}, so it opens only ${S.many() ? 'these' : 'this one'}. In others too? Get a device code from another device of yours, or a sign-in link from someone in that space.${S.state.apple && !S.state.apple.some ? ' Or sign out here, then sign in with Apple.' : ''}</p>
      <button class="btn quiet" data-act="have-link" style="align-self:flex-start">I have a device code</button>` : ''}</div>`;
}
function pendingCard() {
  const p = S.pending();
  if (!p || S.presenting()) return '';
  return `<div class="card lav"><p class="eyebrow" style="color:var(--lav-ink)">Almost in</p><p>Waiting for someone in <b>${esc(p.title || 'the new space')}</b> to let you in.</p>
    <a class="btn quiet" href="#/wait" style="align-self:flex-start">Show the number</a></div>`;
}
const byStart = (a, b) => startMs(a) - startMs(b);
function upcoming() {
  const t = today(), now = Date.now();
  return S.moments().filter((m) => !m.postponed && m.kind !== 'journal' && (dayOf(m) > t || (dayOf(m) === t && (m.kind === 'plan' || (timeOf(m) && startMs(m) > now - 2 * 3600e3))))).sort(byStart);
}
/** Plans whose day has gone by and nobody has said yet whether they happened. */
const duePlans = () => S.moments().filter((m) => m.kind === 'plan' && !m.postponed && (m.ends_at || dayOf(m)) < today()).sort(byStart);
const postponedPlans = () => S.moments().filter((m) => m.kind === 'plan' && m.postponed).sort(byStart);
/** A plan that happened becomes a date (or a trip when it spanned days) and joins Recent moments and the map's past. */
const planDone = (m) => S.saveMoment({ ...m, kind: m.ends_at && m.ends_at > dayOf(m) ? 'trip' : 'date', postponed: false });
function dueCard() {
  const due = duePlans();
  if (!due.length) return '';
  return `<div class="card lav"><p class="eyebrow" style="color:var(--lav-ink)">Did ${due.length === 1 ? 'this' : 'these'} happen?</p><div class="list">
    ${due.slice(0, 3).map((m) => `<div class="item"><a class="grow" href="#/moment/${esc(m.id)}" style="color:inherit;text-decoration:none"><span class="t">${esc(m.title)}</span><span class="d">${esc(fmtWhen(m))}</span></a>
      <button class="btn quiet" data-act="plan-done" data-id="${esc(m.id)}" style="min-height:36px">Done</button><button class="btn quiet" data-act="plan-postpone" data-id="${esc(m.id)}" style="min-height:36px">Postponed</button></div>`).join('')}
    </div>${due.length > 3 ? `<p class="small muted">and ${plural(due.length - 3, 'more')} on the calendar</p>` : ''}</div>`;
}
const pastMoments = () => {
  const up = new Set(upcoming().map((m) => m.id));
  return S.moments().filter((m) => !up.has(m.id) && m.kind !== 'plan').sort((a, b) => byStart(b, a));
};
function updateStatus() {
  const el = $('#status');
  if (!el) return;
  el.innerHTML = !S.state.online ? `${icon('cloud', 14)} Offline${S.state.pending ? ` · ${S.state.pending} to send` : ''}`
    : S.state.pending ? `${icon('cloud', 14)} Saving…` : '';
}

// ---------- Home ----------

function viewHome() {
  const ppl = S.people();
  const next = upcoming()[0];
  const past = pastMoments(), hide = !solo() && S.hidesSeen('home');
  // The latest ones, and anything new to you from further back (say, a trip from 2019 someone just logged).
  const recent = past.filter((m, i) => S.newsOn(m.id) || (i < 6 && !hide)).slice(0, 12);
  const t = today();
  const sameDay = past.filter((m) => dayOf(m).slice(5) === t.slice(5) && dayOf(m) < t);
  const otd = sameDay[0];
  const memory = otd || past.filter((m) => S.photosOf(m.id).length)[Math.floor((Date.now() / 86400e3) % Math.max(1, past.filter((m) => S.photosOf(m.id).length).length))];
  const partner = S.partner();
  let nextCard;
  if (next) {
    const n = Math.max(0, daysBetween(t, dayOf(next)));
    nextCard = `<a class="card pink" href="#/moment/${esc(next.id)}" style="text-decoration:none;color:inherit">
      <p class="eyebrow">${solo() ? 'Coming up' : 'Next together'}</p>
      <p class="big">${esc(countdown(next))}</p>
      <p>${[withLine(next), fmtWhen(next), esc(next.title)].filter(Boolean).join(' · ')}</p>
      ${n <= 5 ? `<div class="progress" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<span class="${i < 5 - n ? 'on' : ''}"></span>`).join('')}</div>` : ''}
    </a>`;
  } else {
    nextCard = `<div class="card pink"><p class="eyebrow">${solo() ? 'Coming up' : 'Next together'}</p><p style="font-weight:700">Nothing planned yet.</p>
      <button class="btn dark" data-act="log" data-kind="plan" style="align-self:flex-start;min-height:44px">${icon('plus', 18)} Plan something</button></div>`;
  }
  let memoryCard = '';
  if (memory) {
    const ph = S.photosOf(memory.id)[0];
    const years = new Date().getFullYear() - parseDay(dayOf(memory)).getFullYear();
    const label = memory === otd ? `On this day · ${years === 1 ? '1 year' : `${years} years`} ago` : `A memory · ${fmtDay(dayOf(memory))}`;
    memoryCard = `<a class="card memory" href="#/moment/${esc(memory.id)}" style="text-decoration:none;color:inherit">
      <span class="thumb">${ph ? photoImg(ph) : sticker(memory.sticker, 34) || icon('heart', 30)}</span>
      <span class="grow" style="display:flex;flex-direction:column;gap:3px">
        <span class="eyebrow" style="color:var(--lav-ink)">${esc(label)}</span>
        <span style="font-weight:700">${esc(memory.title)}</span>
        ${withLine(memory) ? `<span class="small">${withLine(memory)}</span>` : ''}
        ${memory.note ? `<span class="small muted">“${esc(memory.note.slice(0, 80))}”</span>` : ''}
      </span></a>`;
  }
  const anniv = S.moments().filter((m) => m.kind === 'milestone' && m.yearly).map((m) => ({ m, a: nextAnniversary(m, t) }))
    .filter((x) => x.a).sort((x, y) => x.a.days - y.a.days)[0];
  const annivCard = anniv && anniv.a.days <= 60 ? `<a class="card lav anniv" href="#/moment/${esc(anniv.m.id)}" style="text-decoration:none;color:inherit">
      <p class="eyebrow" style="color:var(--lav-ink)">${anniv.a.days === 0 ? 'Today ♥' : 'Anniversary'}</p>
      <p class="big" style="font-size:32px">${anniv.a.days === 0 ? `${esc(yearsLabel(anniv.a.years))}!` : anniv.a.days === 1 ? 'Tomorrow' : `${anniv.a.days} days`}</p>
      <p>${esc(yearsLabel(anniv.a.years))} since ${esc(anniv.m.title)} · ${esc(fmtDay(anniv.a.day, { weekday: true }))}</p></a>` : '';
  const waiting = S.others().filter((p) => !p.joined);
  const invite = waiting.length
    ? `<div class="banner">${waiting.slice(0, 3).map((p) => avatar(p)).join('')}<p>${esc(waiting.length === 1 ? `${waiting[0].display_name} hasn't` : `${plural(waiting.length, 'person', 'people')} haven't`)} joined yet.</p><a class="btn quiet" href="#/us">Invite</a></div>` : '';
  const votes = S.removals().filter((r) => !r.voters.includes(S.state.meId) && localStorage.getItem(`heartmap-keep:${r.person}:${r.started_at}`) == null)
    .map((r) => voteCard(r)).join('');
  return `<section class="page">
    <header class="top"><h1 class="wordmark">heartmap</h1><span id="status" class="status"></span>
      <a class="icon-btn" href="#/search" aria-label="Search moments">${icon('search', 20)}</a>${writers().length > 1 ? writerButton() : `<a class="me" href="#/us" aria-label="${US}">${avatarRow(ppl)}</a>`}</header>
    ${pendingCard()}${S.requests().map(requestCard).join('')}${missedCard()}${pushCard()}${privacyCards()}${votes}${invite}${S.state.space?.long_distance && partner ? apartCard() : ''}${nextCard}${dueCard()}${annivCard}${birthdayCard()}${replayCard()}${memoryCard}
    ${S.isCircle() ? `<label class="tap-to small">Send to <select id="tap-to"><option value="">everyone</option>${S.others().map((p) => `<option value="${esc(p.id)}" ${ui.tapTo === p.id ? 'selected' : ''}>${esc(p.display_name)}</option>`).join('')}</select></label>` : ''}
    ${!S.others().length ? '' : `<button class="btn dark" data-act="tap">${icon('heart', 20, 'style="color:var(--pink-2)"')} Send a tap</button>
    ${quickChips()}`}
    <div class="card"><div class="row"><h3 class="grow">Recent moments</h3>${past.length && !solo() ? `<button class="btn quiet hide-seen" data-act="home-hide-seen" aria-pressed="${hide}">${icon(hide ? 'eyeoff' : 'eye', 18)} ${hide ? 'Show seen' : 'Hide seen'}</button>` : ''}</div>
      ${past.length ? recent.length ? `<div class="list">${recent.map((m) => momentRow(m, { fade: !solo() })).join('')}</div>` : '<p class="caught-up"><span>You’re all caught up</span></p>'
        : `<div class="empty"><p>Log your first date, trip or milestone and it shows up here, on the calendar and on your map.</p>
           <button class="btn primary" data-act="log">${icon('plus', 18)} Log a moment</button></div>`}
    </div>
  </section>`;
}

/** Birthdays coming up in the next two weeks (not your own). */
function birthdayCard() {
  const soon = S.people().filter((p) => p.id !== S.state.meId).map((p) => ({ p, b: nextBirthday(p) })).filter((x) => x.b && x.b.days <= 14).sort((a, b) => a.b.days - b.b.days);
  if (!soon.length) return '';
  return `<div class="card lav"><p class="eyebrow" style="color:var(--lav-ink)">Birthdays</p><div class="list">${soon.slice(0, 4).map(({ p, b }) => `<a class="item" href="#/person/${esc(p.id)}">
    ${avatar(p)}<span class="grow"><span class="t">${esc(p.display_name)}${b.turns > 0 ? ` turns ${b.turns}` : '\u2019s birthday'}</span><span class="d">${esc(fmtDay(b.day, { weekday: true }))}</span></span>
    <b>${b.days === 0 ? 'Today 🎂' : b.days === 1 ? 'Tomorrow' : `${b.days} days`}</b></a>`).join('')}</div></div>`;
}

/** In December and January, the year just gone (or going) as a replay. */
function replayCard() {
  const now = new Date(), mo = now.getMonth();
  if (mo !== 11 && mo !== 0) return '';
  const year = String(mo === 11 ? now.getFullYear() : now.getFullYear() - 1);
  const n = S.moments().filter((m) => dayOf(m).startsWith(year) && m.kind !== 'plan' && !m.mine && dayOf(m) <= today()).length;
  if (n < 3) return '';
  return `<a class="card replay-promo" href="#/replay/${year}" style="text-decoration:none;color:inherit">
    <span class="grow"><span class="eyebrow">Your year</span><span style="display:block;font-weight:800;font-size:18px">Replay ${year}</span>
    <span class="small muted">${plural(n, 'moment')} on the map, in order</span></span>${icon('map', 28)}</a>`;
}

const solo = () => !S.hasCompany();
/** With profiles on this phone: who's writing, and a way to switch. */
const writers = () => [S.me(), ...S.profiles()].filter(Boolean);
function writerButton() {
  if (writers().length < 2) return '';
  const w = S.state.people[S.actingId()];
  return `<button class="writer" data-act="switch-writer" aria-label="Writing as ${esc(w?.display_name || '')}. Switch">${avatar(w)}<span>${esc(w?.display_name || '')}</span></button>`;
}
function writerMenu() {
  return `<div class="writer-menu" role="menu" aria-label="Who's writing?"><p class="eyebrow">Who's writing?</p>${writers().map((p) =>
    `<button role="menuitemradio" aria-checked="${p.id === S.actingId()}" data-act="as" data-id="${esc(p.id)}">${avatar(p)}<span class="grow">${esc(p.display_name)}</span>${p.id === S.state.meId ? '<small class="muted">you</small>' : ''}</button>`).join('')}${ui.form ? '' : `<a class="btn quiet" href="#/us">${icon('us', 18)} People and settings</a>`}</div>`;
}

/** Long-distance mode: both clocks, how far apart, the next visit and a good time to call. */
function apartCard() {
  const me = S.state.people[S.state.meId], them = S.partner();
  if (!me || !them) return '';
  const tzMe = me.timezone || timezone(), tzThem = them.timezone || tzMe;
  const now = new Date();
  const gap = zoneGap(tzMe, tzThem, now);
  const far = me.home_lat != null && them.home_lat != null ? distanceKm({ lat: me.home_lat, lng: me.home_lng }, { lat: them.home_lat, lng: them.home_lng }) : null;
  const visit = upcoming().find((m) => m.kind === 'trip');
  const win = gap ? callWindow([tzMe, tzThem], now) : null;
  const t = (d) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const call = !gap ? '' : !win ? 'Your waking hours don’t overlap today.'
    : win.now ? `Good time to call now, until ${t(win.end)}` : `Best time to call: ${t(win.start)} – ${t(win.end)} your time`;
  const clock = (p, tz) => `<div class="clock">${avatar(p)}<span><b>${esc(clockIn(tz, now))}</b><small>${esc(p.home_name || tz.split('/').pop().replace(/_/g, ' '))}</small></span></div>`;
  return `<div class="card apart">
    <div class="clocks">${clock(me, tzMe)}<span class="apart-mid">${far != null ? esc(fmtDistance(far)) : gap ? `${gap > 0 ? '+' : ''}${gap}h` : '♥'}</span>${clock(them, tzThem)}</div>
    ${call ? `<p class="small">${icon('clock', 16)} ${esc(call)}</p>` : ''}
    ${visit ? `<a class="small" href="#/moment/${esc(visit.id)}"><b>Next visit: ${esc(countdown(visit).toLowerCase() === 'today' ? 'today!' : `in ${countdown(visit).toLowerCase()}`)}</b> · ${esc(visit.title)}</a>`
      : '<button class="btn quiet" data-act="log" data-kind="trip" style="align-self:flex-start;min-height:36px">Plan a visit</button>'}
    ${me.home_name && them.home_name ? '' : '<a class="small muted" href="#/us">Add both home cities in Settings to see how far apart you are.</a>'}
  </div>`;
}

/** Sends a heart, or one of your quick taps ({ icon, label, line, say? }). */
async function sendTap(quick) {
  const to = S.isCircle() ? ($('#tap-to')?.value || null) : null;
  ui.tapTo = to;
  const p = to ? S.state.people[to] : S.partner();
  if (!S.state.online) return toast('You are offline. Taps need a connection.');
  buzz([20, 40, 20]);
  try {
    const r = await S.sendTap(quick, to);
    const who = p?.display_name || (S.isCircle() ? 'everyone' : 'your person');
    const note = quick?.label;
    toast(r.to ? (note ? `“${note}” sent to ${who} ♥` : `Sent to ${who} ♥`) : p ? `${p.display_name} will feel it once they join.` : 'They will feel it once they join.');
  } catch (e) { toast(e.message); }
}
const shownTaps = new Set(); // the live socket, the service worker and the catch-up fetch can each bring the same one
function receiveTap(msg) {
  const other = msg.space && msg.space !== S.state.spaceId; // it also waits in that space until it's opened
  if (other && (S.presenting() || document.hidden)) return;
  if (msg.at) { if (shownTaps.has(msg.at)) return; if (document.hidden) return addMissed([{ ...msg, space: msg.space || S.state.spaceId }]); shownTaps.add(msg.at); }
  buzz([30, 60, 30, 60, 30]);
  const el = document.createElement('div');
  el.className = 'tap-burst';
  el.setAttribute('role', 'status');
  el.innerHTML = `${tapArt(msg, 160)}<p>${esc(msg.text || `${msg.name} is thinking of you`)}${other && S.spaceName(msg.space) ? `<small class="from">${esc(S.spaceName(msg.space))}</small>` : ''}</p>`;
  document.body.append(el);
  setTimeout(() => el.remove(), 3400);
}

// Taps that came while the app was closed or in the background wait in a card on Home until you've seen them.
const MISSED = 'heartmap-missed';
function missedTaps() { try { return JSON.parse(localStorage.getItem(MISSED)) || []; } catch { return []; } }
const missedHere = (t) => !t.space || t.space === S.state.spaceId;
function dropMissed(space) { localStorage.setItem(MISSED, JSON.stringify(missedTaps().filter((t) => t.space !== space))); }
function addMissed(taps) {
  const fresh = taps.filter((t) => !shownTaps.has(t.at));
  if (!fresh.length) return;
  for (const t of fresh) shownTaps.add(t.at);
  const list = [...missedTaps(), ...fresh.map(({ at, text, say, icon: pic, space }) => ({ at, text, say, icon: pic, space }))].sort((a, b) => b.at - a.at).slice(0, 20);
  localStorage.setItem(MISSED, JSON.stringify(list));
  if (tab === 'home' && !sheetRoute && app.querySelector('.page') && !app.contains(document.activeElement)) renderTab();
}
function ago(at) {
  const min = Math.round((Date.now() - at) / 60e3);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 24 * 60 ? `${plural(Math.round(min / 60), 'hour')} ago` : fmtDay(ymd(new Date(at)));
}
function missedCard() {
  const list = missedTaps().filter(missedHere);
  if (!list.length) return '';
  return `<div class="card pink missed"><p class="eyebrow">While you were away</p><div class="list">
    ${list.slice(0, 5).map((t) => `<div class="item"><span class="miss-art">${tapArt(t, 26)}</span><span class="grow"><span class="t">${esc(t.text)}</span></span><span class="d">${esc(ago(t.at))}</span></div>`).join('')}
    </div>${list.length > 5 ? `<p class="small muted">and ${plural(list.length - 5, 'more')}</p>` : ''}
    <button class="btn quiet" data-act="missed-ok" style="align-self:flex-start;min-height:40px">Got it</button></div>`;
}

// ---------- Calendar ----------

function viewCalendar() {
  const now = new Date();
  ui.cal ??= { y: now.getFullYear(), m: now.getMonth(), sel: today() };
  const { y, m, sel } = ui.cal;
  const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
  const byDay = new Map();
  for (const mo of S.moments()) {
    const start = dayOf(mo), end = mo.ends_at && mo.ends_at > start ? mo.ends_at : start;
    for (let d = parseDay(start), i = 0; ymd(d) <= end && i < 60; d.setDate(d.getDate() + 1), i++) {
      const k = ymd(d);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(mo);
    }
  }
  const annivs = new Map();
  for (const mo of S.moments()) {
    if (mo.kind !== 'milestone' || !mo.yearly || Number(dayOf(mo).slice(0, 4)) >= y) continue;
    const k = onYear(mo, y);
    if (Number(k.slice(5, 7)) !== m + 1) continue;
    if (!annivs.has(k)) annivs.set(k, []);
    annivs.get(k).push(mo);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(mo);
  }
  // Birthdays, by day of this month (Feb 29 shows on the 28th in other years).
  const bdays = new Map();
  for (const p of S.people()) {
    if (!p.birthday) continue;
    const k = onYear({ starts_at: `2000-${p.birthday}` }, y);
    if (Number(k.slice(5, 7)) !== m + 1 || (p.birth_year && y < p.birth_year)) continue;
    if (!bdays.has(k)) bdays.set(k, []);
    bdays.get(k).push(p);
  }
  const cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, i) => `<span class="wk" aria-hidden="true">${w}</span>`);
  for (let i = 0; i < first.getDay(); i++) cells.push('<span></span>');
  for (let d = 1; d <= days; d++) {
    const k = ymd(new Date(y, m, d));
    const list = byDay.get(k) || [];
    const kinds = [...new Set(list.map((x) => x.kind))].slice(0, 3);
    // A day with photos shows the first one behind the date.
    const cover = [...list].sort(byStart).map((x) => S.photosOf(x.id)[0]).find(Boolean);
    const fresh = list.some((x) => dayOf(x) === k && S.newsOn(x.id));
    cells.push(`<button data-act="day" data-day="${k}" data-moments="${list.map((x) => esc(x.id)).join(' ')}" class="${k === today() ? 'today' : ''} ${k === sel ? 'sel' : ''} ${cover ? 'ph' : ''} ${fresh ? 'fresh' : ''}" aria-pressed="${k === sel}"
      aria-label="${esc(fmtDay(k, { year: true }))}${list.length ? `, ${plural(list.length, 'moment')}` : ''}${cover ? ', with photos' : ''}${fresh ? ', something new' : ''}${bdays.has(k) ? `, ${esc(bdays.get(k).map((p) => p.display_name).join(' and '))}'s birthday` : ''}">
      ${cover ? `<span class="cover" aria-hidden="true">${photoImg(cover)}</span>` : ''}<span>${d}</span><span class="dots">${bdays.has(k) ? '<b class="cake">🎂</b>' : ''}${kinds.map((x) => `<i style="background:${KINDS[x].color}"></i>`).join('')}</span></button>`);
  }
  const selAnniv = annivs.get(sel) || [];
  const dayList = (byDay.get(sel) || []).filter((x) => !selAnniv.includes(x)).sort(byStart);
  const up = upcoming().slice(0, 5);
  return `<section class="page">
    <header class="top">
      <button class="icon-btn" data-act="month" data-d="-1" aria-label="Previous month">${icon('back', 20)}</button>
      <h2 class="month" style="flex:1;text-align:center">${MONTHS[m]}${y !== now.getFullYear() ? ` ${y}` : ''}</h2>
      <button class="icon-btn" data-act="month" data-d="1" aria-label="Next month">${icon('back', 20, 'style="transform:rotate(180deg)"')}</button>
      <a class="icon-btn" href="#/search" aria-label="Search moments">${icon('search', 20)}</a>
    </header>
    <div class="legend">${Object.values(KINDS).map((k) => `<span><i style="background:${k.color}"></i>${k.label}s</span>`).join('')}
      <button class="btn quiet today-btn" data-act="cal-today">${icon('calendar', 16)} Today</button></div>
    <div class="cal">${cells.join('')}</div>
    <div class="card"><div class="row"><h3 class="grow">${esc(fmtDay(sel, { weekday: true }))}</h3>
      <button class="btn quiet" data-act="log" data-day="${sel}">${icon('plus', 18)} Add</button></div>
      ${(bdays.get(sel) || []).map((p) => `<a class="item" href="#/person/${esc(p.id)}"><span aria-hidden="true">🎂</span><span class="grow"><span class="t">${esc(p.display_name)}${p.birth_year && Number(sel.slice(0, 4)) > p.birth_year ? ` turns ${Number(sel.slice(0, 4)) - p.birth_year}` : '\u2019s birthday'}</span></span></a>`).join('')}
      ${selAnniv.map((x) => `<a class="item" href="#/moment/${esc(x.id)}">${icon('heart', 18, 'style="color:var(--rose)"')}<span class="grow"><span class="t">${esc(yearsLabel(Number(sel.slice(0, 4)) - Number(dayOf(x).slice(0, 4))))} since ${esc(x.title)}</span></span></a>`).join('')}
      ${dayList.length ? `<div class="list">${dayList.map((x) => momentRow(x, { showDate: false, thumb: true })).join('')}</div>` : selAnniv.length || bdays.has(sel) ? '' : '<p class="muted small">Nothing on this day.</p>'}
    </div>
    ${up.length ? `<div class="card pink"><p class="eyebrow">Coming up</p><div class="list">${up.map((x) => momentRow(x)).join('')}</div></div>` : ''}
    ${postponedPlans().length ? `<div class="card"><p class="eyebrow">Postponed</p><p class="small muted">Open one and edit it to pick a new day.</p><div class="list">${postponedPlans().map((x) => momentRow(x)).join('')}</div></div>` : ''}
  </section>`;
}

function changeMonth(step) {
  const d = new Date(ui.cal.y, ui.cal.m + step, 1);
  ui.cal = { y: d.getFullYear(), m: d.getMonth(), sel: ymd(d.getMonth() === new Date().getMonth() && d.getFullYear() === new Date().getFullYear() ? new Date() : d) };
  renderTab();
}

// ---------- Search ----------

const fold = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Every word must match somewhere: title, place, note, kind, who was there, comments or the date. */
function searchMoments(text) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const comments = Object.values(S.state.comments).filter((c) => !c.deleted);
  return S.moments().filter((m) => {
    const hay = fold([m.title, m.place_name, noteWords(m), KINDS[m.kind]?.label, ...(m.with || []).map(nameOf),
      ...comments.filter((c) => c.moment_id === m.id).map((c) => c.body), fmtDay(dayOf(m), { year: true }), MONTHS[parseDay(dayOf(m)).getMonth()], dayOf(m)].join(' '));
    return words.every((w) => hay.includes(w));
  }).sort((a, b) => byStart(b, a));
}
function searchResults() {
  if (!ui.search.trim()) return '<p class="muted small">Try a place, a name, a word from a note, or a month like “june 2024”.</p>';
  const list = searchMoments(ui.search);
  return list.length ? `<p class="small muted">${plural(list.length, 'moment')}</p><div class="list">${list.slice(0, 100).map((m) => momentRow(m)).join('')}</div>`
    : '<p class="muted small">Nothing matches that.</p>';
}
function viewSearch() {
  return `<section class="page">
    <header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button>
      <input type="search" id="search-q" class="grow" value="${esc(ui.search)}" placeholder="Search your moments" aria-label="Search your moments" enterkeyhint="search" autocomplete="off"></header>
    <div class="card" id="search-results">${searchResults()}</div>
  </section>`;
}
document.addEventListener('input', (e) => {
  if (e.target.id !== 'search-q') return;
  ui.search = e.target.value;
  $('#search-results').innerHTML = searchResults();
  hydratePhotos($('#search-results'));
});

// ---------- Map ----------

const mapOpts = () => ({
  filter: ui.mapFilter,
  pill: spacePill,
  onFilter: (f) => { ui.mapFilter = f; showMap(app, mapOpts()); },
  onOpen: (id) => go(`#/moment/${encodeURIComponent(id)}`),
});
function viewMap() { return '<div class="mapwrap" data-keep><div id="map" role="application" aria-label="Memory map"></div></div>'; }

// ---------- Gallery ----------

function viewGallery() {
  const photos = S.allPhotos(), videos = photos.filter((p) => p.video), show = ui.gallery === 'videos' && !videos.length ? 'month' : ui.gallery;
  const seg = `<div class="seg" role="group" aria-label="Show">${[['month', 'By month'], ['albums', 'Albums'], ...(videos.length ? [['videos', 'Videos']] : [])].map(([k, l]) =>
    `<button data-act="gallery" data-g="${k}" aria-pressed="${show === k}">${l}</button>`).join('')}</div>`;
  if (!photos.length) {
    return `<section class="page"><header class="top"><h2 class="grow">Gallery</h2>${mePic()}</header>
      <div class="card empty">${icon('gallery', 40)}<p>Photos and videos you add to moments land here, sorted by month and gathered into albums.</p>
      <button class="btn primary" data-act="log">${icon('plus', 18)} Log a moment</button></div></section>`;
  }
  let body;
  const inOrder = (list) => list.map((p) => ({ p, m: S.state.moments[p.moment_id] })).sort((a, b) => byStart(b.m, a.m) || String(b.p.taken_at).localeCompare(String(a.p.taken_at)));
  if (show === 'videos') body = `<div class="grid upright">${inOrder(videos).map(({ p, m }) => gridPhoto(p, m)).join('')}</div>`;
  else if (show === 'month') {
    const months = new Map();
    const sorted = inOrder(photos);
    for (const x of sorted) {
      const k = dayOf(x.m).slice(0, 7);
      if (!months.has(k)) months.set(k, []);
      months.get(k).push(x);
    }
    body = [...months].map(([k, list]) => `<div style="display:flex;flex-direction:column;gap:8px">
      <h3>${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)} <span class="small muted">· ${countOf(list)}</span></h3>
      <div class="grid">${list.map(({ p, m }) => gridPhoto(p, m)).join('')}</div></div>`).join('');
  } else {
    const groups = new Map();
    for (const p of photos) { if (!groups.has(p.moment_id)) groups.set(p.moment_id, []); groups.get(p.moment_id).push(p); }
    const albums = [...groups].map(([mid, list]) => ({ m: S.state.moments[mid], list })).sort((a, b) =>
      (b.m.kind === 'trip') - (a.m.kind === 'trip') || byStart(b.m, a.m));
    const favs = photos.filter((p) => S.state.moments[p.moment_id].favorite);
    body = `<div class="list" style="gap:10px">
      ${favs.length ? `<button class="album" data-act="favs"><span class="cover">${photoImg(favs[0])}</span><span class="grow"><b>Favorites</b><br><span class="small muted">${countOf(favs)}</span></span>${icon('star', 20)}</button>` : ''}
      ${albums.map(({ m, list }) => `<a class="album" href="#/moment/${esc(m.id)}" style="color:inherit;text-decoration:none"><span class="cover">${photoImg(list[0])}</span>
        <span class="grow"><b>${esc(m.title)}</b><br><span class="small muted">${esc(fmtWhen(m))} · ${countOf(list)}</span></span>
        <span class="dot" style="background:${KINDS[m.kind].color}"></span></a>`).join('')}</div>`;
  }
  const ry = replayYears()[0];
  if (ui.select) {
    const n = ui.select.size;
    return `<section class="page"><header class="top"><h2>${n ? countOf([...ui.select].map((id) => S.state.photos[id]).filter(Boolean)) : 'Pick photos'}</h2><span class="grow"></span>
      <button class="btn quiet" data-act="select-done" style="min-height:36px">Done</button></header>
      <p class="small muted">Tap photos to pick them, then hide them when presenting or show them again.</p>${body}
      <div class="selbar"><button class="btn dark grow" data-act="select-hide" ${n ? '' : 'disabled'}>${icon('eyeoff', 18)} Hide when presenting</button>
        <button class="btn ghost" data-act="select-show" ${n ? '' : 'disabled'}>${icon('eye', 18)} Show</button></div></section>`;
  }
  // The count, Present and Replay sit on their own line under the title: beside it they collided in wider theme fonts.
  return `<section class="page"><header class="top"><h2 class="grow">Gallery</h2>
    ${S.presenting() ? '' : `<button class="icon-btn" data-act="select-start" aria-label="Pick photos to hide when presenting">${icon('eyeoff', 20)}</button>
    ${mePic()}`}</header>
    <div class="row sub-top"><span class="small muted grow">${countOf(photos)}</span>
    ${S.presenting() ? '' : `<button class="btn quiet" data-act="present" style="min-height:32px">${icon('eye', 16)} Present</button>`}
    ${ry ? `<a class="btn quiet" href="#/replay/${ry}" style="min-height:32px">${icon('map', 16)} Replay ${ry}</a>` : ''}</div>${seg}${body}</section>`;
}
function gridPhoto(p, m) {
  const sel = ui.select?.has(p.id);
  return `<button data-act="photo" data-id="${esc(p.id)}" aria-label="${p.video ? 'Video: ' : ''}${esc(m.title)}" ${ui.select ? `aria-pressed="${!!sel}"` : ''} class="${sel ? 'sel' : ''}">${photoImg(p, 't', '')}${playBadge(p)}
    ${(p.discreet || m.discreet) && !S.presenting() ? `<span class="badge" title="Hidden when presenting">${icon('eyeoff', 14)}</span>` : ''}</button>`;
}

/**
 * Full-screen photos. Swipe sideways for the next one, drag down to close, pinch or double-tap to zoom (then drag to
 * look around). Buttons act on click, not on pointerup: closing on pointerup let the same tap land on whatever was
 * under the X once the viewer was gone (the moment's Edit button).
 * A video fills the screen and plays with sound, over and over: tap to pause, swipe up or sideways for the next one.
 */
let muted = false; // kept from one video to the next
function openViewer(list, i) {
  const v = document.createElement('div');
  v.className = 'viewer';
  v.setAttribute('role', 'dialog');
  v.setAttribute('aria-label', 'Photo');
  // One player for every video in the list. iOS lets an element play with sound only once a tap has touched it, and by
  // the time a video has loaded that tap is long gone: so the tap that opens the viewer (or swipes) touches it now.
  const vid = document.createElement('video');
  vid.playsInline = true; vid.loop = true; vid.className = 'shot'; vid.draggable = false;
  const bless = () => { if (!vid.getAttribute('src')) vid.load(); };
  const stop = () => { vid.pause(); if (vid.getAttribute('src')) { vid.removeAttribute('src'); vid.load(); } };
  const mark = () => {
    v.classList.toggle('paused', vid.paused && !!vid.getAttribute('src'));
    $('[data-play]', v)?.setAttribute('aria-label', vid.paused ? 'Play' : 'Pause');
    const m = $('[data-mute]', v);
    if (m) { m.innerHTML = icon(vid.muted ? 'mute' : 'sound', 20); m.setAttribute('aria-label', vid.muted ? 'Turn sound on' : 'Turn sound off'); }
  };
  const play = () => vid.play().catch(() => { vid.muted = true; return vid.play().catch(() => {}); }).finally(mark); // no sound allowed yet: silent, with the button to turn it on
  for (const e of ['play', 'pause', 'volumechange']) vid.addEventListener(e, mark);
  vid.addEventListener('timeupdate', () => { const r = $('.seek', v); if (r && vid.duration && !r.matches(':active')) { r.value = vid.currentTime / vid.duration; r.style.setProperty('--at', `${r.value * 100}%`); } });
  let scale = 1, tx = 0, ty = 0;
  const img = () => $('.shot', v);
  const apply = (animate) => {
    const im = img();
    if (!im) return;
    im.style.transition = animate ? 'transform 0.2s ease-out' : 'none';
    im.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  };
  const fade = (f) => { v.style.background = `rgba(30, 20, 28, ${(0.94 * f).toFixed(3)})`; };
  const reset = (animate) => { scale = 1; tx = ty = 0; fade(1); apply(animate); };
  const show = async () => {
    const p = list[i], m = S.state.moments[p.moment_id];
    stop();
    v.classList.toggle('film', !!p.video);
    v.classList.remove('paused');
    v.innerHTML = `${p.video ? '' : `<img class="shot" alt="${esc(m?.title || '')}" draggable="false">`}<button class="icon-btn close" data-close aria-label="Close">${icon('close', 20)}</button>
      ${S.presenting() || !m ? '' : `<div class="viewer-acts"><button class="btn quiet" data-hide="${p.discreet ? 0 : 1}">${icon(p.discreet ? 'eye' : 'eyeoff', 18)} ${p.discreet ? 'Show when presenting' : 'Hide when presenting'}</button>
        ${isCover(p) ? '' : `<button class="btn quiet" data-cover>${icon('pin', 18)} Make cover</button>`}</div>`}
      ${m ? `<a class="cap" href="#/moment/${esc(m.id)}" style="color:inherit;text-decoration:none">${esc(m.title)} · ${esc(fmtDay(dayOf(m)))}</a>` : ''}`;
    if (p.video) return film(p, m);
    reset(false);
    $('img', v).src = await S.photoUrl(p, 't');
    S.photoUrl(p, 'f').then((u) => { if (u && list[i] === p) $('img', v).src = u; });
  };
  /** Shows a video: its still at once, then the clip as soon as it's here. */
  const film = async (p, m) => {
    vid.poster = S.photoNow(p, 'f') || S.photoNow(p, 't');
    vid.setAttribute('aria-label', m?.title || 'Video');
    v.prepend(vid);
    v.insertAdjacentHTML('beforeend', `<button class="play" data-play aria-label="Play">${icon('play', 34, 'style="fill:currentColor"')}</button>
      <button class="icon-btn mute" data-mute></button><input class="seek" type="range" min="0" max="1" step="any" value="0" aria-label="Where in the video"><p class="loading" role="status">Loading…</p>`);
    $('.seek', v).addEventListener('input', (e) => { if (vid.duration) vid.currentTime = Number(e.target.value) * vid.duration; e.target.style.setProperty('--at', `${e.target.value * 100}%`); });
    vid.muted = muted;
    bless();
    reset(false);
    mark();
    const here = () => list[i] === p && v.isConnected;
    S.photoUrl(p, 'f').then((u) => { if (u && here() && !vid.getAttribute('src')) vid.poster = u; });
    try {
      const url = await S.videoUrl(p, (f) => { if (here() && $('.loading', v)) $('.loading', v).textContent = `Loading ${Math.round(f * 100)}%`; });
      if (!here()) return;
      $('.loading', v)?.remove();
      vid.src = url;
      play();
    } catch (e) { if (here() && $('.loading', v)) $('.loading', v).textContent = e.status === 0 ? 'This video needs a connection the first time.' : 'This video can’t be loaded right now.'; }
  };
  const go = (step) => { const n = Math.max(0, Math.min(list.length - 1, i + step)); if (n !== i) { i = n; show(); } else reset(true); };
  const close = () => { stop(); v.remove(); removeEventListener('keydown', key); };
  const closeDown = () => {
    const im = img();
    if (im) { im.style.transition = 'transform 0.18s ease-in'; im.style.transform = `translate(${tx}px, ${innerHeight}px) scale(${scale})`; }
    fade(0);
    setTimeout(close, 170);
  };
  const key = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === ' ' && list[i].video && !e.target.closest?.('button')) { e.preventDefault(); if (vid.paused) play(); else vid.pause(); }
  };

  // Gestures, with pointer events so the same code serves fingers and a mouse.
  const pts = new Map();
  let mode = null, start = null, pinch = null, gestured = false, lastTap = 0;
  const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  v.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button:not(.play), a, input')) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { mode = null; gestured = false; start = { x: e.clientX, y: e.clientY, tx, ty }; }
    if (pts.size === 2 && !list[i].video) { mode = 'pinch'; gestured = true; const t = two(); pinch = { ...t, scale, tx, ty }; }
  });
  v.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && pts.size >= 2) {
      const t = two();
      const s = Math.max(1, Math.min(5, pinch.scale * (t.d / pinch.d)));
      // Keep the point between the fingers under the fingers while zooming.
      const cx = innerWidth / 2, cy = innerHeight / 2;
      tx = t.x - cx - (pinch.x - cx - pinch.tx) * (s / pinch.scale);
      ty = t.y - cy - (pinch.y - cy - pinch.ty) * (s / pinch.scale);
      scale = s; apply(false);
      return;
    }
    if (pts.size !== 1 || !start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!mode) {
      if (Math.hypot(dx, dy) < 8) return;
      gestured = true;
      mode = scale > 1 ? 'pan' : Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 'down' : list[i].video ? 'up' : 'none') : 'swipe';
    }
    if (mode === 'pan') { tx = start.tx + dx; ty = start.ty + dy; apply(false); }
    else if (mode === 'down') { ty = Math.max(0, dy); tx = dx * 0.3; fade(Math.max(0.15, 1 - ty / 400)); apply(false); }
    else if (mode === 'swipe') { tx = dx; apply(false); }
    else if (mode === 'up') { ty = Math.min(0, dy); apply(false); }
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (mode === 'pinch') {
      if (pts.size === 1) { const [p] = pts.values(); start = { x: p.x, y: p.y, tx, ty }; mode = scale > 1 ? 'pan' : null; }
      if (!pts.size && scale < 1.05) reset(true);
      return;
    }
    if (pts.size) return;
    if (mode === 'down') { if (ty > 110) closeDown(); else reset(true); }
    else if (mode === 'swipe') { if (Math.abs(tx) > 60) go(tx < 0 ? 1 : -1); else reset(true); }
    else if (mode === 'up') { if (ty < -70) go(1); else reset(true); }
    mode = null; start = null;
  };
  v.addEventListener('pointerup', up);
  v.addEventListener('pointercancel', up);
  v.addEventListener('click', (e) => {
    const b = e.target.closest('button, a');
    if (b?.matches('[data-close]')) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (b?.matches('[data-hide]')) {
      e.stopPropagation();
      const p = list[i];
      S.markDiscreet([p.id], b.dataset.hide === '1').then(() => { toast(b.dataset.hide === '1' ? 'Hidden when presenting' : 'Shown when presenting'); show(); }).catch((err) => toast(err.message));
      return;
    }
    if (b?.matches('[data-cover]')) {
      e.stopPropagation();
      makeCover(list[i]).then(() => { toast('Cover set: it shows on the Calendar and in Gallery'); show(); }).catch((err) => toast(err.message));
      return;
    }
    if (b?.matches('a')) { close(); return; }
    if (b?.matches('[data-mute]')) { muted = vid.muted = !vid.muted; if (!vid.muted && vid.paused && vid.getAttribute('src')) play(); return; }
    if (e.target.closest('.seek') || gestured) return;
    if (list[i].video && (b?.matches('[data-play]') || e.target === vid)) { if (!vid.getAttribute('src')) return; if (vid.paused) play(); else vid.pause(); return; }
    if (e.target === img()) {
      // Double-tap zooms in where you tapped, or back out.
      if (Date.now() - lastTap < 320) {
        lastTap = 0;
        if (scale > 1) reset(true);
        else { scale = 2.5; tx = (innerWidth / 2 - e.clientX) * 1.5; ty = (innerHeight / 2 - e.clientY) * 1.5; apply(true); }
      } else lastTap = Date.now();
      return;
    }
    if (e.target === v) { e.preventDefault(); e.stopPropagation(); close(); }
  });
  addEventListener('keydown', key);
  document.body.append(v);
  show();
}

// ---------- leaving and removing ----------

const RULES = { creator: 'Whoever runs it decides', majority: 'Most of the others agree', all: 'Everyone else agrees' };
const ruleNow = () => (S.state.space?.remove_rule === 'creator' && !S.state.space?.admins?.length ? 'majority' : S.state.space?.remove_rule || 'majority');
function voteLine(r) {
  const days = Math.max(1, Math.ceil((r.expires_at - Date.now()) / 86400e3));
  return `${r.voters.length} of ${r.needed} agree so far · ${plural(days, 'day')} left${r.voters.length ? ` · asked by ${esc(r.voters.map((v) => (v === S.state.meId ? 'you' : nameOf(v))).join(', '))}` : ''}`;
}
function voteCard(r) {
  const p = S.state.people[r.person];
  return `<div class="card lav vote" data-vote="${esc(r.person)}"><p class="eyebrow" style="color:var(--lav-ink)">Vote</p>
    <h3>${esc(nameOf(r.voters[0]))} wants to remove ${esc(p.display_name)}</h3>
    <p class="small">${voteLine(r)}. ${esc(p.display_name)} doesn't see this vote. Their moments and comments stay either way.</p>
    <div class="row"><button class="btn danger grow" data-act="vote-remove" data-id="${esc(p.id)}">Agree to remove</button>
      <button class="btn ghost" data-act="vote-keep" data-id="${esc(p.id)}" data-at="${r.started_at}">Keep ${esc(p.display_name)}</button></div></div>`;
}
function circleRulesCard() {
  if (!S.isCircle()) return '';
  const rule = ruleNow(), admins = S.state.space?.admins || [], mine = !admins.length || S.isAdmin();
  const open = S.removals();
  return `<div class="card"><h3>Removing someone</h3>
    <p class="small muted">${S.coparents().length ? 'Parents who share a kid here can’t remove each other. ' : ''}Anyone can leave any time. To remove someone who joined: ${esc(RULES[rule].toLowerCase())}${rule === 'creator' ? ` (${esc(admins.map((id) => (id === S.state.meId ? 'you' : nameOf(id))).join(', '))})` : ''}. Votes last 7 days, and the person doesn't vote on themselves.</p>
    ${mine ? `<div class="chips" role="group" aria-label="How people are removed">${Object.entries(RULES).map(([k, label]) =>
    `<button class="chip" data-act="remove-rule" data-rule="${k}" aria-pressed="${rule === k}">${label}</button>`).join('')}</div>` : ''}
    ${open.map((r) => `<div class="row">${avatar(S.state.people[r.person])}<p class="small grow"><b>Remove ${esc(S.state.people[r.person].display_name)}?</b> ${voteLine(r)}</p>
      ${r.voters.includes(S.state.meId) ? `<button class="btn quiet" data-act="vote-undo" data-id="${esc(r.person)}">Take back my vote</button>`
    : `<button class="btn danger" data-act="vote-remove" data-id="${esc(r.person)}">Agree</button>`}</div>`).join('')}</div>`;
}
function removeButton(p) {
  if (!p.joined || p.local || S.coparents().includes(p) || p.id === S.state.meId || !S.isCircle()) return '';
  const rule = ruleNow();
  if (rule === 'creator' && (!S.isAdmin() || p.id === S.state.space.creator)) return '';
  if (S.removals().some((r) => r.person === p.id && r.voters.includes(S.state.meId))) return '';
  return `<button type="button" class="btn danger" data-act="propose-remove" data-id="${esc(p.id)}">${rule === 'creator' ? 'Remove' : 'Ask to remove'} ${esc(p.display_name)}</button>`;
}
/** Making someone an admin (or not any more): for whoever started the space, or its admins once they've left. */
function adminButton(p) {
  const sp = S.state.space || {};
  if (!p.joined || p.local || p.id === S.state.meId || p.id === sp.creator || !S.isCircle()) return '';
  if (sp.creator ? sp.creator !== S.state.meId : !S.isAdmin()) return '';
  const on = S.isAdmin(p.id);
  return `<div><button type="button" class="btn ghost" data-act="set-admin" data-id="${esc(p.id)}" data-on="${on ? '' : '1'}">${on ? `Stop ${esc(p.display_name)} being an admin` : `Make ${esc(p.display_name)} an admin`}</button>
    <p class="small muted" style="margin-top:6px">Admins can change how people are removed, and remove people when that's up to whoever runs the space.</p></div>`;
}

// ---------- private space (end-to-end) ----------

const PRIVATE_WHAT = 'Photos, moment titles, places, notes, comments, posts on the wall, little things and gift ideas are locked with a key that only your devices have. Not even Heartmap can see them.';
const votersNow = () => S.people().filter((p) => p.joined && !p.local);
function voteStatus(votes) {
  const agreed = votes.map((v) => v.voter);
  const left = votersNow().filter((p) => !agreed.includes(p.id));
  return left.length ? `Waiting for ${esc(left.map((p) => (p.id === S.state.meId ? 'you' : p.display_name)).join(', '))}.` : 'Everyone agreed.';
}
/** Home: a vote to answer, the step after everyone agreed, a key to hand over, or this device waiting for the key. */
function privacyCards() {
  const sp = S.state.space;
  if (!sp) return '';
  const votes = sp.votes || [];
  const out = [];
  if (sp.e2e_ready === 'on') {
    out.push(`<div class="card lav"><p class="eyebrow" style="color:var(--lav-ink)">Private space</p><h3>Everyone agreed to make this space private</h3>
      <p class="small">Set it up here: this device makes the key and shows you a recovery key to save. Then each device locks what it can see.</p>
      <button class="btn primary" data-act="privacy-start">Set up Private</button></div>`);
  } else if (sp.e2e_ready === 'off') {
    out.push(`<div class="card lav"><p class="eyebrow" style="color:var(--lav-ink)">Private space</p><h3>Everyone agreed to turn Private off</h3>
      <p class="small">Your devices will unlock everything so Heartmap can sync and recover it again.</p>
      <button class="btn primary" data-act="privacy-stop">Turn Private off</button></div>`);
  } else if (votes.length && !votes.some((v) => v.voter === S.state.meId)) {
    const on = votes[0].want === 'on';
    out.push(`<div class="card lav"><p class="eyebrow" style="color:var(--lav-ink)">Vote</p>
      <h3>${esc(nameOf(votes[0].voter))} wants to ${on ? 'make this space private' : 'turn Private off'}</h3>
      <p class="small">${on ? `${PRIVATE_WHAT} If every device and the recovery key are lost, they're gone for good.` : 'Heartmap would be able to see and recover your photos and words again.'} Everyone has to agree. ${voteStatus(votes)}</p>
      <div class="row"><button class="btn primary grow" data-act="privacy-agree" data-want="${on ? 'on' : 'off'}">Agree</button>
        <button class="btn ghost" data-act="privacy-decline">No thanks</button></div></div>`);
  }
  if (S.isPrivate() && !S.state.hasKey) out.push(needKeyCard());
  if (S.state.hasKey) for (const k of S.keyRequests()) {
    const p = S.state.people[k.person];
    out.push(`<div class="card pink"><p class="eyebrow">Key</p><h3>${esc(p ? (k.person === S.state.meId ? 'Your' : `${p.display_name}'s`) : 'A')} ${esc(k.label || 'device')} needs the key</h3>
      <p class="small">Only hand it over if ${k.person === S.state.meId ? 'that is your device' : `${esc(p?.display_name || 'they')} asked`} and its screen shows <b>${esc(k.check)}</b>.</p>
      <div class="row"><button class="btn primary grow" data-act="key-approve" data-id="${esc(k.id)}">Hand over the key</button>
        <button class="btn ghost" data-act="key-deny" data-id="${esc(k.id)}">Not them</button></div></div>`);
  }
  return out.join('');
}
function needKeyCard() {
  const k = S.state.keyRequest;
  return `<div class="card lav" id="need-key"><p class="eyebrow" style="color:var(--lav-ink)">Private space 🔒</p><h3>This device needs the key</h3>
    ${k ? `<p class="small">Open Heartmap on a device that has it. Hand it over there only if it shows</p><p class="code" aria-label="Check number">${esc(k.check)}</p>`
    : '<p class="small">Everything stays locked here until another device in the space hands over the key, or you type the recovery key.</p><button class="btn primary" data-act="key-ask">Ask another device</button>'}
    <button class="btn quiet" data-act="recovery-use" style="align-self:flex-start">Use the recovery key</button>
    <form data-form="recovery" hidden class="col"><label class="f">Recovery key<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-…"></label>
      <p class="err" role="alert"></p><button class="btn primary">Unlock</button></form></div>`;
}
/** Us: what Private means, and the way in or out of it. */
function privacyCard() {
  const sp = S.state.space || {};
  const votes = sp.votes || [];
  const mine = votes.some((v) => v.voter === S.state.meId);
  const rec = ui.recovery ? `<div class="card lav"><p class="small"><b>Recovery key.</b> Save it somewhere safe, like a password manager, or print it. With it, any device that's back in this space can unlock everything. Anyone with it can too, so keep it private.</p>
    <p class="code" style="font-size:17px;overflow-wrap:anywhere" aria-label="Recovery key">${esc(ui.recovery)}</p>
    <div class="chips"><button class="btn ghost" data-act="recovery-copy">Copy</button><button class="btn ghost" data-act="recovery-save">Save as a file</button><button class="btn quiet" data-act="recovery-hide">Done</button></div></div>` : '';
  if (S.isPrivate()) {
    return `<div class="card"><h3>Private space 🔒</h3><p class="small muted">${PRIVATE_WHAT} Names, family labels, birthdays, days, kinds of moment, who was there and reactions are not locked: Heartmap needs them to sort, remind and decide who sees what. Notifications don't say what a moment is called.</p>
      ${sp.unconverted ? `<p class="small">Still locking ${plural(sp.unconverted, 'item')}. Each device locks what it can see, so some wait for the others to open Heartmap.</p>` : ''}
      ${S.state.hasKey ? (ui.recovery ? rec : '<button class="btn ghost" data-act="recovery-show" style="align-self:flex-start">Show the recovery key</button>') : '<p class="small">This device doesn\u2019t have the key yet: see Home.</p>'}
      ${votes.length ? `<p class="small">${mine ? 'You asked to turn Private off.' : 'Someone asked to turn Private off.'} ${voteStatus(votes)}</p>${mine ? '<button class="btn quiet" data-act="privacy-decline" style="align-self:flex-start">Cancel</button>' : ''}`
    : '<button class="btn quiet" data-act="privacy-ask" data-want="off" style="align-self:flex-start">Turn Private off…</button>'}</div>`;
  }
  return `<div class="card"><h3>Privacy</h3>
    <p class="small muted"><b>Standard</b> (now): your photos and words are stored encrypted, and Heartmap keeps the key, so your devices sync easily and your story can be recovered.
    <b>Private</b>: ${PRIVATE_WHAT} The catch: if every device and the recovery key are lost, they can't be recovered by anyone.</p>
    ${sp.unconverted && S.state.hasKey ? `<p class="small">Unlocking ${plural(sp.unconverted, 'item')} left from Private.</p>` : ''}
    ${votes.length ? `<p class="small">${mine ? 'You asked to make this space private.' : 'Someone asked to make this space private: see Home.'} ${voteStatus(votes)}</p>${mine ? '<button class="btn quiet" data-act="privacy-decline" style="align-self:flex-start">Cancel</button>' : ''}`
    : '<button class="btn ghost" data-act="privacy-ask" data-want="on" style="align-self:flex-start">Make this space private…</button>'}
    ${rec}</div>`;
}
async function privacyAct(act, el) {
  try {
    switch (act) {
      case 'privacy-ask': {
        const on = el.dataset.want === 'on';
        const others = votersNow().length > 1;
        if (!confirm(on
          ? `Make this space private?\n\n${PRIVATE_WHAT}\n\nIf every device and the recovery key are lost, your photos and words can't be recovered, by anyone.${others ? '\n\nEveryone in the space has to agree.' : ''}`
          : `Turn Private off?\n\nHeartmap will be able to see and recover your photos and words again.${others ? ' Everyone in the space has to agree.' : ''}`)) return;
        await S.votePrivacy(on ? 'on' : 'off');
        toast(S.state.space?.e2e_ready ? 'Everyone agreed. Finish it on Home.' : 'Asked. Everyone else has to agree.', 3500);
        break;
      }
      case 'privacy-agree': await S.votePrivacy(el.dataset.want); toast('Agreed'); break;
      case 'privacy-decline': if (!confirm('Say no? This ends the vote for everyone.')) return; await S.declinePrivacy(); toast('Okay, nothing changes'); break;
      case 'privacy-start': {
        el.disabled = true;
        ui.recovery = await S.startPrivate();
        toast('This space is private now 🔒', 3500);
        go('#/us/private');
        setTimeout(() => $('[aria-label="Recovery key"]')?.scrollIntoView({ block: 'center' }), 300);
        break;
      }
      case 'privacy-stop': el.disabled = true; await S.stopPrivate(); toast('Private is off. Your devices are unlocking everything.', 3500); break;
      case 'key-ask': await S.askForKey(); break;
      case 'key-approve': case 'key-deny': await S.answerKeyRequest(el.dataset.id, act === 'key-approve'); toast(act === 'key-approve' ? 'Key handed over' : 'Turned away'); break;
      case 'recovery-use': { const f = $('form[data-form="recovery"]'); if (f) { f.hidden = false; $('input', f).focus(); } return; }
      case 'recovery-show': ui.recovery = await S.recoveryKey(); renderTab(); $('[aria-label="Recovery key"]')?.scrollIntoView({ block: 'center' }); return;
      case 'recovery-hide': ui.recovery = null; break;
      case 'recovery-copy': try { await navigator.clipboard.writeText(ui.recovery); toast('Copied'); } catch { prompt('Copy your recovery key', ui.recovery); } return;
      case 'recovery-save':
        await saveFile(new Blob([`Heartmap recovery key for ${S.state.space?.name || 'your space'}\n\n${ui.recovery}\n\nWith this key, a device that is back in the space can unlock its photos and words. Keep it private.\n`], { type: 'text/plain' }),
          'heartmap-recovery-key.txt', 'Heartmap recovery key');
        return;
    }
  } catch (err) { toast(err.message); }
  renderTab();
}

// ---------- Us ----------

/** One line of the people list. */
function personRow(p) {
  return `<a class="item" href="#/person/${esc(p.id)}">${avatar(p, 'lg')}
        <span class="grow"><span class="t">${esc(p.display_name)}${relTag(p)}</span><span class="d" style="display:block">${p.id === S.state.meId ? 'You' : (p.kid ? 'Doesn’t use Heartmap' : p.local ? 'On this phone' : p.joined ? 'Joined' : 'Not joined yet')}${S.isAdmin(p.id) && S.isCircle() ? ' · Admin' : ''}${p.kid ? '' : p.home_name ? ` · ${esc(p.home_name)}` : p.timezone ? ` · ${esc(p.timezone.replace(/_/g, ' '))}` : ''}</span></span>${icon('heart', 18)}</a>`;
}
/** Everyone in the space; with kids in it, they get a heading of their own. */
function peopleList() {
  const ppl = S.people(), kids = ppl.filter((p) => p.kid), rows = (l) => `<div class="list">${l.map(personRow).join('')}</div>`;
  return kids.length ? `<p class="eyebrow">Members</p>${rows(ppl.filter((p) => !p.kid))}<p class="eyebrow">Kids</p>${rows(kids)}` : rows(ppl);
}
/** With several spaces, a theme is for all of them or for the one on screen. A space without its own wears the usual one. */
const themeFor = () => {
  if (!S.many()) return '';
  const own = !!ownLook(S.state.spaceId), at = (k, on, label) => `<button type="button" data-act="theme-for" data-k="${k}" aria-pressed="${on}">${label}</button>`;
  return `<div class="seg themes-for" role="group" aria-label="Which spaces wear it">${at('all', !own, 'My usual theme')}${at('own', own, 'Just this space')}</div>
      <p class="small muted">${own ? `Only ${esc(S.spaceName(S.state.spaceId))} wears this one.` : 'For every space without a theme of its own.'}</p>`;
};
const themeCard = () => `<div class="card"><h3>Theme</h3><p class="small muted">Just for this device.</p>${themeFor()}
      <div class="themes" role="group" aria-label="Theme">${Object.entries(THEMES).map(([k, [label, accent, bg, ink, head]]) =>
    `<button class="theme-sw" data-act="theme" data-t="${k}" aria-pressed="${document.documentElement.dataset.theme === k}" style="background:${bg};color:${ink}"><b style="font-family:${head}">${label}</b><i style="background:${accent}"></i></button>`).join('')}</div></div>`;
function notifyCard() {
  const pushOk = canPush();
  const ios = /iPhone|iPad/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;
  return `<div class="card"><h3>Notifications</h3>
      ${pushOk ? `<label class="switch"><span>Hearts, notes, posts, comments and morning-of reminders</span><input type="checkbox" data-act="push" ${S.state.push ? 'checked' : ''}></label>
        ${ios && !nativePush() ? '<p class="small muted">On iPhone, add Heartmap to your Home Screen first (Share, then Add to Home Screen), then turn this on there.</p>' : ''}`
        : `<p class="small muted">${nativePush() ? "iPhone notifications aren't ready yet." : ios ? 'On iPhone, add Heartmap to your Home Screen first (Share, then Add to Home Screen), then turn notifications on there.' : "This browser can't show notifications."} Hearts and notes you miss wait for you on Home.</p>`}
      ${solo() ? '' : '<p class="small muted">To quiet just one space, mute it in its own settings.</p>'}
    </div>`;
}
function inviteHtml(p) {
  return ui.codes[p.id] ? `<p class="code" aria-label="Invite code">${esc(fmtCode(ui.codes[p.id]))}</p>
        <button class="btn primary" data-act="share-invite" data-id="${esc(p.id)}">Share invite link</button>`
    : `<button class="btn primary" data-act="invite" data-id="${esc(p.id)}">Get an invite link</button>`;
}

/** Settings, the pencil: the name everyone sees and your own one. Presenting, your own one stays out of sight. */
const nickField = (now = '') => `<label class="f">Your name for this space (optional)<input type="text" name="nick" maxlength="60" value="${esc(now)}" placeholder="What do you want to call it?" autocomplete="off"><small>Only you see this. Everyone else keeps seeing the shared name.</small></label>`;
const namesForm = () => `<form class="card" data-form="space-names">
  <label class="f">Name everyone sees<input type="text" name="name" maxlength="60" value="${esc(S.state.space?.name || '')}" required autocomplete="off"></label>
  ${S.presenting() ? '' : nickField(S.nickOf())}
  <p class="err" role="alert"></p>
  <div class="row"><button class="btn primary grow">Save</button><button type="button" class="btn ghost" data-act="rename-space">Cancel</button></div></form>`;

// ---------- Settings, behind your picture (settings.js puts these together) ----------

const peopleCard = () => `<div class="card"><h3>People</h3>${peopleList()}
    <p class="small muted">Tap someone for their little things${S.others().length ? ' and your secret gift ideas' : ''}.</p>
    ${S.people().length < MAX_PEOPLE ? `<div id="add-person"></div><div class="chips"><button class="btn quiet" data-act="add-person" style="min-height:40px">${icon('plus', 18)} Add someone</button>
      ${S.state.space?.family ? '' : `<button class="btn quiet" data-act="add-kid" style="min-height:40px">${icon('plus', 18)} Add a kid</button><button class="btn quiet" data-act="add-profile" style="min-height:40px">${icon('plus', 18)} Add a profile on this phone</button>`}</div>` : ''}</div>`;
const invites = () => `${S.others().filter((p) => !p.joined).map((p) => `<div class="card pink"><h3>Invite ${esc(p.display_name)}</h3>
      <p class="small">Send them this link. When they open it, Heartmap sets them up and your space is shared${S.isCircle() ? ' with them' : ''}.</p>
      ${inviteHtml(p)}</div>`).join('')}`;
const signinCard = () => `${S.others().some((p) => p.joined) ? `<div class="card"><h3>Help someone sign back in</h3>
      <p class="small muted">If someone signed out or has a new phone, send them a sign-in link. It signs them back in as themselves, works once, for a day.</p>
      ${S.others().filter((p) => p.joined).map((p) => ui.signin[p.id]
        ? `<div class="row">${avatar(p)}<p class="code grow" style="font-size:20px" aria-label="Sign-in code for ${esc(p.display_name)}">${esc(fmtCode(ui.signin[p.id]))}</p><button class="btn primary" data-act="share-rejoin" data-id="${esc(p.id)}">Share</button></div>`
        : `<button class="btn ghost" data-act="rejoin-link" data-id="${esc(p.id)}">${avatar(p)} Sign-in link for ${esc(p.display_name)}</button>`).join('')}</div>` : ''}`;
const devicesCard = () => `<div class="card"><h3>Your devices</h3>
      <p class="small muted">Heartmap has no password. To use it on another phone or computer, get a code here and type it there.</p>
      ${ui.link ? `<p class="code">${esc(fmtCode(ui.link))}</p><p class="small muted">Works once, for 10 minutes. On the other device: open Heartmap, then “I have a device code”.</p>`
        : '<button class="btn ghost" data-act="link">Use Heartmap on another device</button>'}
      <div id="devices"></div>
      <button class="btn quiet" data-act="devices" style="align-self:flex-start">Show signed-in devices</button>
    </div>`;
const dataCard = () => `<div class="card"><h3>Import and export</h3>
      <p class="small muted">Bring in years of history from old notes: download the template, give it and your notes to any AI chat, then import the file it returns. You'll see a preview first. To bring photos too, pick the file and the photos together, or a .zip of them all.</p>
      <div class="chips">
        <button class="btn ghost" data-act="template">Download template</button>
        <label class="btn ghost">Import a file<input type="file" accept=".json,application/json,.zip,application/zip,${ACCEPT}" multiple data-act="import-file" class="sr"></label>
        <button class="btn ghost" data-act="export">${S.many() ? `Export ${esc(S.spaceName() || 'this space')}` : 'Export everything'}</button>
      </div>
      <div id="import-result">${ui.importResult ? importResultHtml(ui.importResult) : ''}</div>
    </div>`;
const lockCards = () => `${bioName() || bioOn() ? `<div class="card"><h3>${bioName() || 'Face ID'} lock</h3>
      <label class="switch"><span>Lock Heartmap with ${bioName() || 'Face ID'}<small class="d" style="display:block;font-weight:600">Asks when you open the app and after a minute away. If it doesn't recognise you, ${lockOn() ? 'your Heartmap passcode' : 'your iPhone passcode'} works.</small></span><input type="checkbox" data-act="lock-bio" ${bioOn() ? 'checked' : ''}></label></div>` : ''}
    <div class="card"><h3>App lock</h3>
      <p class="small muted">A passcode for Heartmap on this device. It asks when you open the app and after a minute away. It keeps out someone who picks up your phone; it doesn't encrypt your data. ${lockOn() ? 'It is on.' : ''}</p>
      <div id="lock-form"></div>
      <div class="chips">${lockOn() ? '<button class="btn ghost" data-act="lock-change">Change passcode</button><button class="btn ghost" data-act="lock-off">Turn off</button>'
        : '<button class="btn ghost" data-act="lock-set">Set a passcode</button>'}</div></div>`;
const lockName = () => (bioOn() ? `${bioName() || 'Face ID'} on` : lockOn() ? 'Passcode on' : 'Off');
const aboutCard = () => `<div class="card"><h3>About</h3>
      <p class="small">Heartmap is free, with no ads and no tracking. Places are saved only for moments you log. <a href="https://heartmap.tonysapps.info/privacy/" target="_blank" rel="noopener">Privacy</a> · <a href="https://heartmap.tonysapps.info/support/" target="_blank" rel="noopener">Help</a>. Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors, tiles by <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>.</p>
      ${globalThis.HeartmapNative ? '' : `<p class="small">Enjoying it? You can <a href="${KOFI_URL}" target="_blank" rel="noopener">support Heartmap on Ko-fi</a>.</p>`}</div>`;
const outButtons = () => `<div class="card"><button class="btn danger" data-act="signout" style="align-self:flex-start;min-height:44px">Sign out of this device</button>
      <button class="btn quiet" data-act="delete-me" style="align-self:flex-start;min-height:44px">Delete my data</button></div>`;
const leaveButton = () => `${S.others().some((p) => p.joined) ? `<button class="btn quiet" data-act="leave" style="align-self:center;min-height:44px">Leave ${esc(S.spaceName() || 'this space')}</button>`
    : S.many() ? `<button class="btn quiet" data-act="leave" data-erase style="align-self:center;min-height:44px">Delete ${esc(S.spaceName() || 'this space')}</button>` : ''}`;

useSettings({ avatar, spacePill, peopleCard, invites, signinCard, devicesCard, dataCard, lockCards, lockName, aboutCard, outButtons, leaveButton, privacyCard, notifyCard, spacesCard, appleCard, tapsNow, solo,
  backupCard: () => backupCard(), backupName: () => backupName(), widgetCard: () => widgetCard(), themeCard: () => themeCard(), themeName: () => THEMES[document.documentElement.dataset.theme]?.[0],
  rulesCard: circleRulesCard, ruleName: () => RULES[ruleNow()] });

/** Automatic backups: only in the iPhone app, which can save into its own folder in Files. */
/** The iPhone app's Home Screen widgets: how to add one, and what it may show. */
function widgetCard() {
  if (!W.available()) return '';
  return `<div class="card" id="widget-card"><h3>Home Screen widgets</h3>
    <p class="small muted">See what's next and what happened on this day without opening Heartmap. Touch and hold your Home Screen, tap Edit, then Add Widget, and search for Heartmap.${S.many() ? ' To choose which space one shows, touch and hold it and tap Edit Widget.' : ''}</p>
    <label class="switch"><span>Show titles and photos<small class="d" style="display:block;font-weight:600">${lockActive() ? 'Off unless you turn it on, because you lock Heartmap. ' : ''}When off, widgets show only the countdown and how long ago.</small></span><input type="checkbox" data-act="widget-words" ${W.wordsOn() ? 'checked' : ''}></label>
    <p class="small muted">Moments you hide when presenting, and ones only some people can see, never show on a widget.</p></div>`;
}
function backupName() {
  const b = B.available() && B.settings();
  return b?.last ? `Last one ${fmtDay(ymd(new Date(b.last)))}` : 'Not yet';
}
function backupCard() {
  if (!B.available()) return '';
  const b = B.settings();
  const when = b.last ? new Date(b.last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : null;
  return `<div class="card" id="backup-card"><h3>Automatic backup</h3>
    <p class="small muted">Saves a .zip of everything, photos included, keeping the newest few.${S.many() ? ' Each of your spaces gets its own file.' : ''} A backup that's due is made when you open Heartmap. To restore, use Import a file and pick the zip.</p>
    <div class="chips">
      <label class="f">How often<select data-act="backup-every"><option value="off">Off</option>${Object.entries(B.EVERY).map(([k, v]) => `<option value="${k}" ${b.every === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="f">Keep<select data-act="backup-keep">${B.KEEP.map((n) => `<option value="${n}" ${b.keep === n ? 'selected' : ''}>Newest ${n}</option>`).join('')}</select></label>
    </div>
    <p class="small"><b>Saves to</b> ${esc(B.folderLabel(b))}</p>
    ${B.canPick() ? `<div class="chips"><button class="btn ghost" data-act="backup-folder">${b.folder ? 'Choose another folder' : 'Choose a folder'}</button>${b.folder ? '<button class="btn quiet" data-act="backup-app-folder">Use On My iPhone › Heartmap</button>' : ''}</div>
    <p class="small muted">Any folder in Files works, iCloud Drive included, so backups can live off this phone.</p>` : ''}
    ${b.warning && !b.error ? `<p class="small">${esc(b.warning)}</p>` : ''}
    ${B.progress ? `<p class="small">Backing up… ${B.progress.done} of ${B.progress.total} ${B.progress.total === 1 ? 'space' : 'spaces'} done.</p>` : B.resultLine(b) ? `<p class="small muted">${esc(B.resultLine(b))}</p>` : ''}
    <p class="small ${b.error ? '' : 'muted'}">${b.error ? `The last backup failed: ${esc(b.error)}` : when ? `Last backup ${esc(when)}${b.photos != null ? `, with ${plural(b.photos, 'photo')}` : ''}.${b.missing ? ` ${plural(b.missing, 'photo')} couldn't be fetched and ${b.missing === 1 ? 'was' : 'were'} left out.` : ''}` : 'No backup yet.'}</p>
    <button class="btn ghost" data-act="backup-now" style="align-self:flex-start">Back up now</button>
    ${privateBackupHtml(b)}
  </div>`;
}
/** Private spaces: their backups stay locked, so keep the recovery key; a readable copy is a separate, deliberate tap. */
function privateBackupHtml(b) {
  const priv = B.privateSpaces();
  if (!priv.length) return '';
  const names = priv.map((s) => s.name || 'your Private space');
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `<div class="col" style="gap:8px;border-top:1px solid var(--line, rgba(0,0,0,.08));padding-top:12px">
    <p class="small"><b>🔒 Backups of ${esc(list)} stay locked.</b> To restore one you'll need ${priv.length > 1 ? 'that space\u2019s' : 'its'} recovery key, so save it somewhere safe${b.every !== 'off' ? '' : ' before you turn backups on'}. Without it, nobody can open those backups, not even Heartmap.</p>
    ${S.isPrivate() && S.state.hasKey ? '<button class="btn ghost" data-act="backup-show-key" style="align-self:flex-start">Show the recovery key</button>' : `<p class="small muted">Find it in ${priv.length > 1 ? 'each space\u2019s' : 'that space\u2019s'} settings under Private.</p>`}
    <button class="btn quiet" data-act="backup-readable" style="align-self:flex-start">Save a readable copy…</button>
  </div>`;
}
/** Turning a lock on or off changes what widgets may show. */
function lockChanged() { W.lockChanged(); const c = $('#widget-card'); if (c) c.outerHTML = widgetCard(); }
const refreshBackupCard = () => { const c = $('#backup-card'); if (c) c.outerHTML = backupCard(); };

// ---------- a person: little things and gift ideas ----------

/** Ideas for a little thing, with an example of what to write. */
const THING_HINTS = {
  'Coffee order': 'Oat flat white, extra hot', 'Favorite flowers': 'Ranunculus, never lilies', 'Favorite snack': 'Salt and vinegar chips',
  'Comfort food': 'Grandma’s chicken soup', Sizes: 'Shirt M, shoes 9, ring 6', Allergies: 'Peanuts (bad), cats (mild)',
  'Love language': 'Quality time', 'Can’t stand': 'Cilantro, loud chewing', 'Favorite color': 'Sage green',
  'Dream trip': 'Northern lights in Norway', 'Favorite song': 'The one from the car that night', 'Makes them laugh': 'Bad puns about cheese',
};
const noteText = linked;
function thingForm(p, n = null) {
  const used = new Set(S.notesAbout(p.id, 'thing').map((x) => x.label));
  const ideas = Object.keys(THING_HINTS).filter((l) => !used.has(l));
  return `<form data-form="note" data-kind="thing" data-about="${esc(p.id)}" ${n ? `data-id="${esc(n.id)}"` : ''} style="gap:8px">
    ${!n && ideas.length ? `<div class="chips quick" style="justify-content:flex-start;margin:0">${ideas.slice(0, 5).map((l) => `<button type="button" class="chip" data-act="note-label" data-label="${esc(l)}">${esc(l)}</button>`).join('')}</div>` : ''}
    <input type="text" name="label" value="${esc(n?.label || '')}" maxlength="60" placeholder="What is it? (optional)" aria-label="What it is" autocomplete="off">
    <textarea name="body" rows="2" maxlength="1000" placeholder="${n ? '' : 'Something to remember'}" aria-label="The little thing" required>${esc(n?.body || '')}</textarea>
    <div class="row">${n ? `<button class="btn primary" style="min-height:44px">Save</button><button type="button" class="btn quiet" data-act="note-cancel">Cancel</button>
      <span class="grow"></span><button type="button" class="btn quiet" data-act="note-delete" data-id="${esc(n.id)}">Delete</button>`
    : '<span class="grow"></span><button class="btn primary" style="min-height:44px">Add</button>'}</div></form>`;
}
function giftForm(p, n = null) {
  return `<form data-form="note" data-kind="gift" data-about="${esc(p.id)}" ${n ? `data-id="${esc(n.id)}"` : ''} style="gap:8px">
    <textarea name="body" rows="2" maxlength="1000" placeholder="${n ? '' : `${esc(p.display_name)} mentioned wanting…`}" aria-label="Gift idea" required>${esc(n?.body || '')}</textarea>
    <div class="row">${n ? `<button class="btn primary" style="min-height:44px">Save</button><button type="button" class="btn quiet" data-act="note-cancel">Cancel</button>
      <span class="grow"></span><button type="button" class="btn quiet" data-act="note-delete" data-id="${esc(n.id)}">Delete</button>`
    : '<span class="grow"></span><button class="btn primary" style="min-height:44px">Tuck it away</button>'}</div></form>`;
}
function viewPerson(p) {
  const self = p.id === S.state.meId, bday = nextBirthday(p);
  const things = S.notesAbout(p.id, 'thing');
  const gifts = self ? [] : S.notesAbout(p.id, 'gift');
  const open = gifts.filter((g) => !g.done), given = gifts.filter((g) => g.done);
  const by = (n) => (n.author === S.state.meId ? 'you' : nameOf(n.author));
  const dec = S.decidesFor(p.id), list = (p.parents || []).includes(S.state.meId) ? S.parentsOf(p) : [];
  const giftRow = (g) => (ui.editNote === g.id ? giftForm(p, g) : `<div class="row note${g.done ? ' given' : ''}" style="align-items:flex-start">
      <button class="icon-btn" data-act="gift-given" data-id="${esc(g.id)}" aria-pressed="${!!g.done}" aria-label="${g.done ? 'Not given yet' : 'Mark as given'}" style="color:${g.done ? 'var(--rose)' : 'var(--muted)'}">${icon(g.done ? 'heart' : 'gift', 20, g.done ? 'fill="currentColor"' : '')}</button>
      <p class="grow" style="padding-top:8px">${noteText(g.body)}${g.author !== S.state.meId ? ` <span class="small muted">· ${esc(nameOf(g.author))}’s idea</span>` : list.length > 1 && !g.shared ? ' <span class="small muted">· only you see this one</span>' : ''}${g.pending ? ' <span class="small muted">· saving</span>' : ''}</p>
      <button class="icon-btn" data-act="note-edit" data-id="${esc(g.id)}" aria-label="Edit">${icon('edit', 16)}</button></div>`);
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button>
      ${!p.kid || dec ? `<button class="btn quiet" data-act="person" data-id="${esc(p.id)}">${icon('edit', 16)} Edit details</button>` : ''}</header>
    <div class="row">${avatar(p, 'xl')}<div class="grow"><h2 style="font-size:30px">${esc(p.display_name)}${relTag(p)}</h2>
      <p class="small muted">${self ? 'You' : p.kid ? kidLine(p) : p.local ? 'On this phone' : p.joined ? 'Joined' : 'Not joined yet'}${S.isAdmin(p.id) && S.isCircle() ? ' · Admin' : ''}${p.home_name ? ` · ${esc(p.home_name)}` : ''}${bday ? `<br>🎂 ${esc(fmtBirthday(p))}${bday.days === 0 ? ' · today!' : bday.days <= 60 ? ` · in ${plural(bday.days, 'day')}` : ''}` : ''}</p></div></div>
    ${pictureButtons(p)}
    <div id="person-edit"></div>
    <div class="card"><h3>${icon('heart', 18)} Little things</h3>
      <p class="small muted">${self ? 'Things about you worth remembering.' : `The things to remember about ${esc(p.display_name)}.`} Everyone in ${esc(S.spaceName() || 'this space')} can see and add to these.</p>
      ${things.map((n) => (ui.editNote === n.id ? thingForm(p, n) : `<div class="row note" style="align-items:flex-start">
        <div class="grow">${n.label ? `<p class="small" style="color:var(--rose-deep)"><b>${esc(n.label)}</b></p>` : ''}<p>${noteText(n.body)}</p>
        <p class="small muted">Added by ${esc(by(n))}${n.pending ? ' · saving' : ''}</p></div>
        <button class="icon-btn" data-act="note-edit" data-id="${esc(n.id)}" aria-label="Edit">${icon('edit', 16)}</button></div>`)).join('')}
      ${ui.editNote && things.some((n) => n.id === ui.editNote) ? '' : thingForm(p)}
    </div>
    ${self ? '' : `<div class="card pink"><h3>${icon('gift', 18)} Gift ideas</h3>
      <p class="small">${icon('lock', 14)} ${list.length > 1 ? `${esc(names(list).replace(/^y/, 'Y'))} share this list. ${esc(p.display_name)} can’t see it.` : `Only you can see these. ${esc(p.display_name)} never will.`}</p>
      ${open.map(giftRow).join('')}
      ${ui.editNote && gifts.some((n) => n.id === ui.editNote) ? '' : giftForm(p)}
      ${given.length ? `<details><summary class="small muted">Given · ${given.length}</summary>${given.map(giftRow).join('')}</details>` : ''}
    </div>`}
    ${p.kid ? kidCards(p) : makeKidCard(p)}
    ${self || (p.local && !S.posts().some((x) => x.person_id === p.id)) ? '' : `<button class="btn quiet" data-act="hide-person" data-id="${esc(p.id)}" data-on="${S.isHidden(p.id) ? '' : '1'}" style="align-self:flex-start">${S.isHidden(p.id) ? `Show ${esc(p.display_name)}’s posts and comments again` : `Hide ${esc(p.display_name)}’s posts and comments from me`}</button>`}`;
}

// What someone is in the family. One label for everybody to see, so it's how the family as a whole knows them.
// Threes that belong together: the picker shows each as a column. "Kid" is the one that means a page parents keep;
// a daughter or son can be any age, so they get an invite unless you say otherwise.
const RELATIONS = [
  'Mom', 'Dad', 'Parent', 'Daughter', 'Son', 'Kid', 'Wife', 'Husband', 'Partner', 'Sister', 'Brother', 'Sibling',
  'Grandma', 'Grandpa', 'Grandparent', 'Granddaughter', 'Grandson', 'Grandkid', 'Aunt', 'Uncle', 'Cousin', 'Niece', 'Nephew', 'In-law',
  'Stepmom', 'Stepdad', 'Stepsibling', 'Stepdaughter', 'Stepson', 'Family friend',
];
const MAX_PEOPLE = 25;
const relTag = (p) => (S.state.space?.family && p.relation ? ` <span class="rel">${esc(p.relation)}</span>` : '');
const relationField = (now = '') => `<fieldset class="f"><legend>In the family</legend><input type="text" name="relation" value="${esc(now || '')}" maxlength="24" placeholder="Pick one, or write your own" aria-label="In the family" autocomplete="off">
    <div class="chips scroll rels">${RELATIONS.map((r) => `<button type="button" class="chip" data-act="relation" data-r="${r}" aria-pressed="${r === now}">${r}</button>`).join('')}</div>
    <p class="small muted" style="font-weight:600">Everyone in the space sees the same label, so “Nana” or “Uncle” works best for how most of you know them.</p></fieldset>`;
const fmtBirthday = (p) => { const [m, d] = p.birthday.split('-').map(Number); return `${MONTHS[m - 1]} ${d}${p.birth_year ? `, ${p.birth_year}` : ''}`; };
function birthdayField(p = {}) {
  const [m, d] = (p.birthday || '').split('-').map(Number);
  return `<fieldset class="f"><legend>Birthday (optional)</legend><div class="bday">
    <select name="bmonth" aria-label="Month"><option value="">Month</option>${MONTHS.map((x, i) => `<option value="${i + 1}" ${m === i + 1 ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <select name="bday" aria-label="Day"><option value="">Day</option>${Array.from({ length: 31 }, (_, i) => `<option ${d === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>
    <input type="text" name="byear" inputmode="numeric" maxlength="4" value="${p.birth_year || ''}" placeholder="Year" aria-label="Year, optional" autocomplete="off"></div>
    <p class="small muted" style="font-weight:600">Everyone in the space sees it, and gets a reminder that morning. Leave the year out if you'd rather.</p></fieldset>`;
}
/** 'YYYY-MM-DD', 'MM-DD' or null, from the birthday fields of a form. */
function readBirthday(d) {
  const m = d.get('bmonth'), day = d.get('bday'), y = String(d.get('byear') || '').trim();
  if (!m && !day && !y) return null;
  if (!m || !day) throw new Error('Pick both the month and the day of the birthday.');
  if (y && !/^\d{4}$/.test(y)) throw new Error('Write the birth year with four digits, or leave it out.');
  return `${y ? `${y}-` : ''}${m.padStart(2, '0')}-${day.padStart(2, '0')}`;
}
/** Adding someone: who they are, and how they'll use Heartmap. `kidOnly` is the shorter one for spaces that aren't a family. */
const addPersonForm = (kidOnly = false) => {
  const could = S.people().filter((p) => !p.kid && !p.local);
  const how = (v, title, text, on) => `<label class="radio"><input type="radio" name="how" value="${v}" data-act="how" ${on ? 'checked' : ''}><span class="grow">${title}<small>${text}</small></span></label>`;
  return `<form data-form="add-person" class="card lav"><label class="f">Name<input type="text" name="name" maxlength="40" required autocomplete="off"></label>
    ${kidOnly ? '' : relationField()}${birthdayField()}
    ${kidOnly ? '<input type="hidden" name="how" value="kid">' : `<fieldset class="f"><legend>Will they use Heartmap?</legend>
      ${how('phone', 'Yes, on their own phone', 'They get an invite. Heartmap is for ages 13 and up.', true)}
      ${how('kid', 'No, they’re a kid', 'You write about them: their name, birthday, photos and moments. No invite.')}
      ${how('local', 'Someone else who writes from this phone', 'A profile next to yours. For ages 13 and up.')}</fieldset>`}
    <fieldset class="f" data-kid ${kidOnly ? '' : 'hidden'}><legend>Their parents</legend><div class="chips">${could.map((p) => `<label class="chip"><input type="checkbox" name="parent" value="${esc(p.id)}" ${p.id === S.state.meId ? 'checked' : ''}> ${esc(p.id === S.state.meId ? `${p.display_name} (you)` : p.display_name)}</label>`).join('')}</div>
      <p class="small muted" style="font-weight:600">Parents keep the kid’s page together, see what’s marked “Parents only”, and neither can remove the other. From 13, you can invite your kid from their page.</p></fieldset>
    <p class="err" role="alert"></p>
    <div class="row"><button class="btn primary grow">Add</button><button type="button" class="btn ghost" data-act="add-person-cancel">Cancel</button></div></form>`;
};
/** Picks how someone new will use it, and shows the parents only for a kid. */
function setHow(form, v) {
  const i = $(`input[name=how][value="${v}"]`, form);
  if (i) i.checked = true;
  $('[data-kid]', form).hidden = v !== 'kid';
}

function personForm(p) {
  return `<form data-form="person" data-id="${esc(p.id)}" class="card lav" style="margin-top:8px">
    <label class="f">Name<input type="text" name="name" value="${esc(p.display_name)}" maxlength="40" required></label>
    ${S.state.space?.family ? relationField(p.relation) : ''}
    ${birthdayField(p)}
    <label class="f">Home city<input type="text" name="home" value="${esc(p.home_name || '')}" maxlength="160" placeholder="Denver" autocomplete="off"></label>
    <label class="f">Time zone<select name="timezone">${zoneOptions(p.timezone)}</select></label>
    <fieldset class="f"><legend>Color</legend><div class="chips">${COLORS.map((c) => `<label class="chip" style="padding:0 10px"><input type="radio" name="color" value="${c}" ${c.toUpperCase() === p.color.toUpperCase() ? 'checked' : ''}><span class="dot" style="background:${c}"></span></label>`).join('')}</div></fieldset>
    <div class="row"><button class="btn primary grow">Save</button><button type="button" class="btn ghost" data-act="person-cancel">Cancel</button></div>
    ${!p.joined && !p.kid && p.id !== S.state.meId && (S.people().length > 2 || p.local) ? `<button type="button" class="btn danger" data-act="remove-person" data-id="${esc(p.id)}">Remove ${esc(p.display_name)}</button>` : ''}
    ${adminButton(p)}${removeButton(p)}
  </form>`;
}

function zoneOptions(current) {
  let zones = [];
  try { zones = Intl.supportedValuesOf('timeZone'); } catch { /* older browsers */ }
  const here = timezone();
  const list = [...new Set([current, here, ...zones].filter(Boolean))].sort();
  return list.map((z) => `<option value="${esc(z)}" ${z === (current || here) ? 'selected' : ''}>${esc(z.replace(/_/g, ' '))}${z === here ? ' (this device)' : ''}</option>`).join('');
}

function importResultHtml(r) {
  if (r.error) return `<p class="err">${esc(r.error)}</p>`;
  if (r.locked) return `<p class="small"><b>This is a locked backup of a Private space.</b> Type that space's recovery key to open it. It stays on this phone.</p>
    <form data-form="import-unlock" class="col"><label class="f">Recovery key<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-…"></label>
      <p class="err" role="alert"></p><button class="btn primary">Open the backup</button></form>`;
  const lines = [
    `<b>${plural(r.found, 'moment')}</b> found in the file. <b>${r.add}</b> ${r.batch ? 'added' : 'would be added'}${r.duplicates ? `, ${r.duplicates} already here (skipped)` : ''}.`,
    r.things || r.gifts ? `${[r.things && plural(r.things, 'little thing'), r.gifts && `${plural(r.gifts, 'gift idea')} (only you will see them)`].filter(Boolean).join(' and ')} ${r.batch ? 'added' : 'would be added'}${r.noteDuplicates ? `, ${r.noteDuplicates} already here` : ''}.` : '',
    r.onlyMe ? `${plural(r.onlyMe, 'moment')} only you will see (journal entries, unless the file says otherwise).` : '',
    r.matched.length ? `People matched: ${r.matched.map(esc).join(', ')}.` : '',
    r.unmatched.length ? `Not in this space (left off those moments): ${r.unmatched.map(esc).join(', ')}.` : '',
    r.toGeocodeCount ? `${plural(r.toGeocodeCount, 'place')} will need a pin; the Map tab can find them.` : '',
    r.links && !r.batch ? `${plural(r.links, 'photo')} ${r.links === 1 ? 'is a link' : 'are links'} to another website. Heartmap fetches ${r.links === 1 ? 'it' : 'them'} for you, so that site never sees your device. If the link stops working, the photo goes blank.` : '',
    r.files?.length && !r.batch ? `${plural(r.files.length - (r.missing?.length || 0), 'photo')} to add from your files.${r.missing?.length ? ` Not found among what you picked: ${r.missing.slice(0, 5).map(esc).join(', ')}${r.missing.length > 5 ? ` and ${r.missing.length - 5} more` : ''}.` : ''}` : '',
    r.errorCount ? `${plural(r.errorCount, 'row')} with errors left out:` : '',
  ].filter(Boolean).map((l) => `<p class="small">${l}</p>`).join('');
  const errs = r.errors?.length ? `<pre class="import">${r.errors.map((e) => esc(`${e.row != null ? `Moment ${e.row + 1}` : 'File'}: ${e.msg}`)).join('\n')}</pre>` : '';
  const sample = r.sample?.length && !r.batch ? `<div class="list">${r.sample.map((m) => `<p class="small">• ${esc(fmtDay(m.date, { year: true }))} · ${esc(m.title)}${m.place ? ` · ${esc(m.place)}` : ''}</p>`).join('')}</div>` : '';
  const actions = r.batch ? `<button class="btn ghost" data-act="undo-import" data-id="${esc(r.batch)}">Undo this import</button>`
    : r.add || r.things || r.gifts ? `<div class="row"><button class="btn primary grow" data-act="confirm-import">Import ${r.add ? plural(r.add, 'moment') : 'them'}</button><button class="btn ghost" data-act="cancel-import">Cancel</button></div>` : '';
  return `<div class="card lav" style="margin-top:8px">${lines}${errs}${sample}${actions}</div>`;
}

let importData = null, importPhotos = new Map();
const IMAGE = /\.(jpe?g|png|gif|webp|heic|heif|avif|mp4|mov|m4v|webm)$/i; // or a video
const baseName = (n) => n.split(/[\\/]/).pop().trim().toLowerCase();
/** The import file, and any photos picked with it or packed with it in a zip (matched by file name). */
let lockedImport = null; // a locked backup of a Private space, waiting for its recovery key: { data, files }
async function previewImport(files) {
  importPhotos = new Map(); lockedImport = null;
  try {
    let jsonText = null;
    const zipFiles = new Map();
    for (const f of files) {
      if (/\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed') {
        const entries = await readZip(f);
        const names = [...entries.keys()];
        const json = names.find((n) => /(^|\/)heartmap[^/]*\.json$/i.test(n)) || names.find((n) => /\.json$/i.test(n));
        if (json && jsonText == null) jsonText = await (await entries.get(json)()).text();
        for (const n of names) { zipFiles.set(n, entries.get(n)); if (IMAGE.test(n)) importPhotos.set(baseName(n), entries.get(n)); }
      } else if (/\.json$/i.test(f.name) || f.type === 'application/json') {
        jsonText = await f.text();
      } else if (IMAGE.test(f.name) || /^(image|video)\//.test(f.type)) {
        importPhotos.set(baseName(f.name), async () => f);
      }
    }
    if (jsonText == null) throw new Error('Pick the .json file the AI made (photos can come with it).');
    try { importData = JSON.parse(jsonText.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); } catch { throw new Error('That file is not valid JSON. Ask the AI to return only the JSON object.'); }
    if (importData.locked) {
      // A backup of a Private space: open it with a key this phone has, or ask for the recovery key.
      const key = await B.keyHere(importData);
      if (!key) { lockedImport = { data: importData, files: zipFiles }; importData = null; ui.importResult = { locked: true }; $('#import-result').innerHTML = importResultHtml(ui.importResult); return; }
      await openLockedImport({ data: importData, files: zipFiles }, key);
      return;
    }
    await dryImport();
  } catch (e) { ui.importResult = { error: e.message }; }
  $('#import-result').innerHTML = importResultHtml(ui.importResult);
}
/** Opens a locked backup with its key, then shows what importing it would add. */
async function openLockedImport(locked, key) {
  const { data, files } = await B.unlock(locked.data, locked.files, key);
  importData = data; lockedImport = null;
  importPhotos = new Map([...files].filter(([n]) => IMAGE.test(n)).map(([n, get]) => [baseName(n), get]));
  try { await dryImport(); } catch (e) { ui.importResult = { error: e.message }; }
  $('#import-result').innerHTML = importResultHtml(ui.importResult);
}
async function dryImport() {
  ui.importResult = await S.api('POST', `/api/spaces/${S.state.spaceId}/import?dry=1`, importData);
  ui.importResult.missing = (ui.importResult.files || []).filter((n) => !importPhotos.has(n));
}
/** After an import: upload the photo files for the moments that name them. */
async function importPhotoFiles(added, where) {
  const photos = importPhotos; // the ones picked for this import, even if another space is opened meanwhile
  const jobs = added.flatMap((a) => a.files.filter((n) => photos.has(n)).map((n) => ({ id: a.id, n })));
  if (!jobs.length) return;
  let done = 0, failed = 0;
  for (const j of jobs) {
    try {
      const blob = await photos.get(j.n)();
      await S.addPhoto(j.id, new File([blob], j.n, { type: blob.type || (isVideo({ name: j.n }) ? 'video/mp4' : /png$/.test(j.n) ? 'image/png' : 'image/jpeg') }), undefined, where);
      done++;
    } catch { failed++; }
    if ((done + failed) % 5 === 0) toast(`Adding photos: ${done + failed} of ${jobs.length}`);
  }
  if (importPhotos === photos) importPhotos = new Map();
  toast(`Added ${plural(done, 'photo')}${failed ? `; ${failed} couldn't be read (HEIC photos may need to be saved as JPEG first)` : ''}.`, 4500);
}

// ---------- moment detail ----------

const factsHtml = (m, ppl) => `<div class="facts">
      <div class="row">${icon('calendar', 20)}<span>${esc(fmtWhen(m))}${m.postponed ? ' · postponed' : ''}</span></div>
      ${m.kind === 'milestone' && m.yearly && nextAnniversary(m) ? `<div class="row">${icon('heart', 20)}<span>Every year · ${esc(yearsLabel(nextAnniversary(m).years))} ${nextAnniversary(m).days === 0 ? 'today' : `on ${esc(fmtDay(nextAnniversary(m).day))}`}</span></div>` : ''}
      ${m.place_name ? `<div class="row">${icon('pin', 20)}<span class="grow">${esc(m.place_name)}</span>${m.lat != null ? `<button class="btn quiet" data-act="show-on-map" data-id="${esc(m.id)}" style="min-height:28px">Map</button>` : ''}</div>` : ''}
      ${ppl.length ? `<div class="row">${icon('us', 20)}<span>${ppl.map((p) => esc(p.display_name)).join(', ')}</span></div>` : ''}
      ${m.mine ? `<div class="row">${icon('lock', 20)}<span>Only you can see this</span></div>` : ''}
      ${m.parents ? `<div class="row">${icon('lock', 20)}<span>Parents only: ${m.written_by === S.state.meId || S.coparents().some((p) => p.id === m.written_by) ? esc(names([S.me(), ...S.coparents()])) : 'you and whoever shares a kid with the writer'} can see this</span></div>` : ''}
      ${m.private && (S.isCircle() || S.people().some((p) => p.kid)) ? `<div class="row">${icon('lock', 20)}<span>Only ${esc(ppl.map((p) => p.display_name).join(', ') || 'who was there')} can see this</span></div>` : ''}
      ${linkLines(m)}
    </div>`;
function viewMoment(m) {
  const k = KINDS[m.kind];
  const photos = S.photosOf(m.id);
  const ppl = (m.with || []).map((id) => S.state.people[id]).filter(Boolean);
  const hero = photos.length ? `<div class="hero">${photos.map((p) => `<button data-act="photo" data-id="${esc(p.id)}" data-scope="moment" ${p.video ? `aria-label="Play the video" ${isTall(p) ? 'class="tall"' : ''}` : ''}>${photoImg(p, 'f', m.title)}${playBadge(p)}</button>`).join('')}</div>` : '';
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button>
      <div class="row"><button class="icon-btn" data-act="fav" data-id="${esc(m.id)}" aria-pressed="${!!m.favorite}" aria-label="${m.favorite ? 'Remove from favorites' : 'Add to favorites'}" style="color:${m.favorite ? '#E9A23B' : 'var(--muted)'}">${icon('star', 20, m.favorite ? 'fill="currentColor"' : '')}</button>
      <a class="icon-btn" href="#/log/${esc(m.id)}" aria-label="Edit">${icon('edit', 18)}</a></div></header>
    ${m.kind === 'journal' ? journalPage(m, { hero, facts: factsHtml(m, ppl) }) : `${hero}
    <span class="kind-tag" style="background:${k.soft};color:#3A2E39"><span class="dot" style="background:${k.color}"></span>${k.label}</span>
    <div class="row"><h2 class="grow" style="font-size:30px">${esc(m.title)}</h2>${sticker(m.sticker, 34)}</div>
    ${factsHtml(m, ppl)}`}
    ${m.kind === 'plan' ? `<div class="row"><button class="btn primary grow" data-act="plan-done" data-id="${esc(m.id)}">${icon('heart', 18)} We did it</button>
      ${m.postponed ? `<a class="btn ghost grow" href="#/log/${esc(m.id)}">Pick a new day</a>` : `<button class="btn ghost grow" data-act="plan-postpone" data-id="${esc(m.id)}">Postpone</button>`}</div>` : ''}
    ${m.mine ? '' : editedLine(m)}
    ${m.note && m.kind !== 'journal' ? `<div class="card"><p>${linked(m.note)}</p><p class="small muted">— ${esc(nameOf(m.written_by))}</p></div>` : ''}
    <label class="btn ghost">${icon('camera', 20)} Add photos or videos<input type="file" accept="${ACCEPT}" multiple data-act="add-photos" data-id="${esc(m.id)}" class="sr"></label>
    ${shareButton(m)}
    ${m.pending ? `<p class="status">${icon('cloud', 14)} Saving…</p>` : ''}
    ${solo() || m.mine ? '' : reactionsHtml('moment', m.id)}
    ${m.mine && !S.commentsOf(m.id).length ? '' : commentsCard({ moment: m.id }, { react: !solo() && !m.mine, placeholder: 'Say something about it' })}
    ${m.mine ? '' : historyHtml(m)}`;
}

const when = (ms) => {
  const d = new Date(ms), t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return ymd(d) === today() ? `today, ${t}` : `${fmtDay(ymd(d))}, ${t}`;
};
function editedLine(m) {
  const last = S.editsOf(m.id).filter((e) => e.action !== 'created').at(-1);
  if (!last) return '';
  if (last.action === 'shared') return `<p class="small muted" style="margin-top:-8px">Shared into another space by ${esc(last.person_id === S.state.meId ? 'you' : nameOf(last.person_id))} · ${esc(when(last.at))}</p>`;
  return `<p class="small muted" style="margin-top:-8px">Edited by ${esc(last.person_id === S.state.meId ? 'you' : nameOf(last.person_id))} · ${esc(when(last.at))}</p>`;
}
/** A moment's cover is its first photo: Calendar, Gallery and memories show it. Only worth offering when it has more than one. */
const isCover = (p) => { const l = S.photosOf(p.moment_id); return l.length < 2 || l[0].id === p.id; };
const makeCover = (p) => S.orderPhotos(p.moment_id, [p.id, ...S.photosOf(p.moment_id).map((x) => x.id).filter((x) => x !== p.id)]);
const FIELD = { mine: 'who can see it', postponed: 'postponed', discreet: 'hide when presenting', private: 'who can see it', parents: 'who can see it', yearly: 'repeats every year', title: 'the title', note: 'the note', place_name: 'the place', pin: 'the pin', starts_at: 'the date', ends_at: 'the end date', kind: 'the kind', sticker: 'the sticker', favorite: 'favorite', with: 'who was there' };
function describeEdit(e) {
  if (e.action === 'created') return 'logged it';
  if (e.action === 'photo_added') return e.changes?.video ? 'added a video' : 'added a photo';
  if (e.action === 'photo_removed') return e.changes?.video ? 'removed a video' : 'removed a photo';
  if (e.action === 'shared') return 'shared it into another space';
  if (e.action === 'photos_reordered') return 'reordered the photos';
  const c = e.changes || {};
  if (c.mine && !c.mine[1]) return 'shared it here';
  if (c.title && Object.keys(c).length === 1) return `renamed it from “${esc(c.title[0])}” to “${esc(c.title[1])}”`;
  if (c.favorite && Object.keys(c).length === 1) return c.favorite[1] ? 'marked it a favorite' : 'took it out of favorites';
  return `changed ${[...new Set(Object.keys(c).map((k) => FIELD[k] || k))].join(', ')}`;
}
function historyHtml(m) {
  const list = S.editsOf(m.id);
  if (!list.length) return '';
  return `<details class="card history"><summary class="row"><span class="grow">History</span><span class="small muted">${plural(list.length, 'change')}</span></summary>
    <ol class="list" style="margin:8px 0 0;padding:0;list-style:none">${list.slice().reverse().map((e) => `<li class="row small" style="align-items:flex-start;padding:6px 0">
      ${avatar(S.state.people[e.person_id])}<span class="grow"><b>${esc(e.person_id === S.state.meId ? 'You' : nameOf(e.person_id))}</b> ${describeEdit(e)}
      ${e.changes?.note && e.action === 'edited' ? `<span class="muted" style="display:block">Note was: “${esc(e.changes.note[0] || 'empty')}”</span>` : ''}
      <span class="muted" style="display:block">${esc(when(e.at))}</span></span></li>`).join('')}</ol></details>`;
}

// ---------- log a moment ----------

function newForm(m) {
  const kind = pendingKind, day = pendingDay, dropped = !m && pendingFiles, words = !m && pendingWords;
  pendingKind = pendingDay = pendingFiles = pendingWords = null;
  const at = { space: S.state.spaceId, as: S.actingId() }; // whose draft it is, if it's a journal entry
  const f = m ? {
    ...at, forId: m.id, id: m.id, kind: m.kind, title: isAutoTitle(m) ? '' : m.title, day: dayOf(m), time: timeOf(m), end: m.ends_at || '', multi: !!m.ends_at && m.ends_at > dayOf(m), sticker: m.sticker,
    note: m.note || '', favorite: m.favorite, yearly: !!m.yearly, sees: m.mine ? 'me' : m.parents ? 'parents' : m.private ? 'there' : 'all', by: m.written_by, discreet: !!m.discreet, with: [...(m.with || [])], place: m.place_name ? { name: m.place_name, lat: m.lat, lng: m.lng } : null,
    also: S.linksOf(m.id).map((l) => l.space), files: [], removed: [], order: S.photosOf(m.id).map((p) => p.id), kindTouched: true,
  } : {
    ...at, forId: null, id: null, kind: kind || (day && day > today() ? 'plan' : 'date'), title: '', day: day || today(), time: '', end: '', multi: false, sticker: null, note: '', favorite: false, yearly: true,
    with: S.people().map((p) => p.id), place: null, ...droppedFiles(dropped), into: [], intoNote: false, removed: [], kindTouched: !!kind, ...words,
  };
  if (m && f.kind === 'journal') pickUpDraft(f);
  return f;
}
const droppedFiles = (list) => {
  const files = (list || []).map((file) => picked(uid(), file, formShot));
  return { files, order: files.map((x) => x.id) };
};
let pendingKind = null, pendingDay = null, pendingWords = null;
/** A picked video's still is ready (or `gone`: it can't be read): shows it in the form, if that's still open. */
function formShot(x, gone) {
  const f = ui.form;
  if (!f?.files.some((y) => y.id === (x ? x.id : gone))) return;
  if (!x) { f.files = f.files.filter((y) => y.id !== gone); f.order = f.order.filter((y) => y !== gone); return rerenderForm(); }
  const el = $(`#f-photos [data-ph="${CSS.escape(x.id)}"]`, sheet);
  if (el) { $('img', el).src = x.preview; $('.vid', el)?.remove(); $('img', el).insertAdjacentHTML('afterend', playBadge(x)); }
}
/** Adds picked or dropped photos and videos to the moment form (after what's there). */
function formAddFiles(files) {
  readForm();
  for (const file of files) { const x = picked(uid(), file, formShot); ui.form.files.push(x); ui.form.order.push(x.id); }
  rerenderForm();
}

/** Adds photos and videos to a moment that's there already. */
async function addFiles(mid, files, to = '') {
  const where = { space: S.state.spaceId, as: S.actingId() };
  await trimAll(files);
  toast(`Adding ${countOf(files)}${to}…`);
  for (const file of files) await S.addPhoto(mid, file, undefined, where).catch((e) => toast(unread(file, e), 4000));
}

// Drop photos in from another app (on iPhone: hold one in Photos, switch to Heartmap with another finger, let go) or
// from the desktop. They go to the moment you drop them on: the form or moment that's open, or the moment card or
// photo under your finger (it lights up, and the banner names it). Dropped anywhere else they start a new moment.
(() => {
  const media = (dt) => [...(dt?.files || [])].filter((f) => isVideo(f) || /^image\//.test(f.type) || (!f.type && /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name)));
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const ready = () => S.state.spaceId && !tabs.hidden && !S.presenting();
  /** What a drop at this spot does: { form } for the open form, { id, el } for a moment, {} for a new moment. */
  const target = (e) => {
    if (ui.form && sheetRoute?.name === 'log') return { form: true };
    if (sheetRoute?.name === 'moment') return S.state.moments[sheetRoute.arg] ? { id: sheetRoute.arg } : null;
    if (sheetRoute) return null;
    const a = e.target.closest?.('a[href^="#/moment/"]');
    if (a) { const id = decodeURIComponent(a.getAttribute('href').slice(9)); return S.state.moments[id] ? { id, el: a } : null; }
    const ph = e.target.closest?.('[data-act="photo"][data-id]');
    const mid = ph && S.state.photos[ph.dataset.id]?.moment_id;
    if (mid && S.state.moments[mid]) return { id: mid, el: ph };
    // A calendar day: its one moment, or a new moment on that day; with several, open the day and pick one.
    const day = e.target.closest?.('.cal [data-act="day"][data-day]');
    if (day) {
      const list = day.dataset.moments.split(' ').filter((id) => S.state.moments[id]);
      if (list.length === 1) return { id: list[0], el: day };
      if (!list.length) return { day: day.dataset.day, el: day };
      return { el: day, msg: `${list.length} moments that day: tap it, then drop on one` };
    }
    return {};
  };
  let depth = 0, lit = null;
  const light = (el) => { if (lit === el) return; lit?.classList.remove('drop-on'); lit = el || null; lit?.classList.add('drop-on'); };
  const off = () => { depth = 0; light(null); document.body.classList.remove('dropping'); };
  addEventListener('dragenter', (e) => { if (hasFiles(e) && ready()) depth++; });
  addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) off(); });
  addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // without this the browser would open the photo instead
    const t = ready() && target(e);
    e.dataTransfer.dropEffect = t ? 'copy' : 'none';
    if (!t) return off();
    if (t.msg) e.dataTransfer.dropEffect = 'none';
    light(t.el);
    const title = t.id && S.state.moments[t.id].title;
    document.body.dataset.drop = t.msg || (t.form ? 'Drop to add to this moment' : t.id ? `Drop to add to “${title}”`
      : t.day ? `Drop to start a moment on ${fmtDay(t.day)}` : 'Drop to start a new moment');
    document.body.classList.add('dropping');
  });
  addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    off();
    const t = ready() && target(e);
    if (!t || t.msg) return;
    const files = media(e.dataTransfer);
    if (!files.length) return toast('Only photos and videos can go in a moment.');
    buzz(15);
    if (t.form) return formAddFiles(files);
    if (t.id) {
      const m = S.state.moments[t.id];
      return addFiles(t.id, files, ` to “${m.title}”`);
    }
    ui.form = null; pendingFiles = files; pendingDay = t.day || null;
    go('#/log');
  });
  addEventListener('dragend', off);
})();
let pendingFiles = null;

/** Who else could be kept from seeing a moment: offered once there's a circle, or a kid. */
function whoSees(f) {
  const space = S.spaceName() || 'your space', co = S.coparents(), me = S.me();
  const parents = f.sees === 'parents' || (S.isParent() && S.actingId() === S.state.meId && (!f.by || f.by === S.state.meId || co.some((p) => p.id === f.by)));
  // "Only me" is offered for journal entries, and stays on anything that already is.
  const mine = f.sees === 'me' || (f.kind === 'journal' && S.actingId() === S.state.meId && (!f.by || f.by === S.state.meId));
  if (!parents && !mine && f.kind !== 'journal' && !S.isCircle() && !S.people().some((p) => p.kid)) return '';
  const opt = (v, title, text) => `<label class="radio"><input type="radio" name="sees" value="${v}" ${(f.sees || 'all') === v ? 'checked' : ''}><span class="grow">${title}<small>${text}</small></span>${v === 'all' ? '' : icon('lock', 18)}</label>`;
  const several = S.isCircle() || S.people().some((p) => p.kid) || f.sees === 'there';
  const all = f.kind === 'journal' ? opt('all', esc(everyone()), solo() ? 'Whoever joins this space sees it too' : 'Shows up in your story, with comments') : opt('all', 'Everyone', `Everyone in ${esc(space)}`);
  return `<fieldset class="f"><legend ${f.kind === 'journal' ? 'class="sr"' : ''}>Who can see it?</legend>${mine ? opt('me', 'Only me', S.partner() ? `${esc(S.partner().display_name)} won’t know it’s there` : 'Nobody else knows it’s there') : ''}${all}
    ${parents ? opt('parents', 'Parents only', `${esc(co.length ? names([me, ...co]).replace(/^y/, 'Y') : 'Only you')}. Nobody else knows it’s here`) : ''}
    ${several ? opt('there', 'Only who was there', f.kind === 'journal' ? 'The people you pick with the people button' : 'The people picked above') : ''}</fieldset>`;
}

/** Everyone who sees what's shared here: "You and Jordan", or the space's name when that gets long. */
const everyone = () => { const l = S.people().filter((p) => !p.kid && !p.local); return l.length > 1 && l.length < 4 ? names(l, 'You') : l.length > 1 ? `Everyone in ${S.spaceName() || 'this space'}` : 'Everyone here'; };
const kindChips = (f) => Object.entries(KINDS).map(([k, v]) => `<button type="button" class="chip" data-act="kind" data-k="${k}" aria-pressed="${f.kind === k}"><span class="dot" style="background:${v.color}"></span>${v.label}</button>`).join('');

/** The photos of the moment being logged. Without any, `quiet` leaves the field out (the journal page has its own button). */
function photosField(quiet = false) {
  const f = ui.form;
  // Every photo in the form, in the order picked (existing ones and new ones mixed): hold and drag to move one.
  const shots = f.order.map((id) => (f.files.find((x) => x.id === id) || S.state.photos[id])).filter(Boolean);
  const rm = (act, id) => `<button type="button" class="icon-btn" data-act="${act}" data-id="${esc(id)}" aria-label="Remove" style="position:absolute;top:4px;right:4px;width:32px;height:32px">${icon('close', 14)}</button>`;
  if (quiet && !shots.length) return '';
  return `<fieldset class="f"><legend>Photos and videos</legend>${shots.length > 1 ? '<p class="small muted" style="margin:0 0 8px">Hold and drag one to move it. The first one is the cover, shown on the Calendar: tap the pin to make one the cover.</p>' : ''}<div class="photos" id="f-photos">
      ${shots.map((p, i) => `<span class="ph" data-ph="${esc(p.id)}" tabindex="0" aria-label="${p.video ? 'Video' : 'Photo'} ${i + 1} of ${shots.length}${i ? '' : ', the cover'}. Arrow keys move it.">${p.preview ? `<img src="${p.preview}" alt="">` : photoImg(p)}${playBadge(p)}${i === 0 && shots.length > 1 ? '<span class="cover-tag">Cover</span>' : i ? `<button type="button" class="icon-btn" data-act="form-cover" data-id="${esc(p.id)}" aria-label="Make this the cover" style="position:absolute;left:4px;bottom:4px;width:32px;height:32px">${icon('pin', 14)}</button>` : ''}${rm(p.preview ? 'rm-file' : 'rm-photo', p.id)}</span>`).join('')}
      <label class="add">${icon('camera', 22)}<span>Add</span><input type="file" accept="${ACCEPT}" multiple data-act="pick-photos" class="sr"></label>
    </div></fieldset>`;
}

function viewForm() {
  const f = ui.form;
  if (f.kind === 'journal') return journalForm(f);
  const editing = !!f.forId;
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Close">${icon('close', 20)}</button>
    <h2 class="grow">${editing ? 'Edit moment' : 'Log a moment'}${S.many() && !S.presenting() ? `<small class="in-space">in ${esc(S.spaceName(S.state.spaceId))}</small>` : ''}</h2>${writerButton()}</header>
  <form data-form="moment" novalidate>
    <fieldset class="f"><legend>What kind of moment?</legend><div class="chips scroll">
      ${kindChips(f)}
    </div></fieldset>
    <label class="f">Title<input id="f-title" type="text" name="title" value="${esc(f.title)}" maxlength="120" placeholder="${f.kind === 'trip' ? 'Weekend in Lisbon' : f.kind === 'milestone' ? 'Moved in together' : f.kind === 'plan' ? 'Dinner at Sora' : f.kind === 'happening' ? 'Found a new coffee spot' : 'Ice skating'}" required></label>
    <div class="f" style="font-size:13px;font-weight:800;color:var(--muted);display:flex;flex-direction:column;gap:6px"><span id="where-label">Where</span>
      <div id="place">${placeHtml()}</div></div>
    <div class="two"><label class="f">${spans(f) ? 'From' : 'Day'}<input type="date" name="day" value="${esc(f.day)}" required></label>
      ${spans(f) ? `<label class="f">To<input type="date" name="end" value="${esc(f.end)}" min="${esc(f.day)}"></label>`
        : `<label class="f">Time (optional)<input type="time" name="time" value="${esc(f.time)}"></label>`}</div>
    ${f.kind === 'trip' ? '' : `<label class="switch"><span>More than one day</span><input type="checkbox" name="multi" data-act="multi" ${f.multi ? 'checked' : ''}></label>`}
    ${f.kind === 'milestone' ? `<label class="switch"><span>Repeats every year<small class="d" style="display:block;font-weight:600">Counts down on Home and reminds you both on the day</small></span><input type="checkbox" name="yearly" ${f.yearly ? 'checked' : ''}></label>` : ''}
    <label class="switch"><span>Hide when presenting<small class="d" style="display:block;font-weight:600">It and its photos stay out of view in presentation mode, for everyone in ${esc(S.spaceName() || 'your space')}</small></span><input type="checkbox" name="discreet" ${f.discreet ? 'checked' : ''}></label>
    ${S.people().length > 1 ? `<fieldset class="f"><legend>Who was there?</legend><div class="chips">${S.people().map((p) =>
      `<button type="button" class="chip" data-act="with" data-id="${esc(p.id)}" aria-pressed="${f.with.includes(p.id)}"><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.id === S.state.meId ? `${p.display_name} (you)` : p.display_name)}</button>`).join('')}</div></fieldset>` : ''}
    ${whoSees(f)}
    <fieldset class="f"><legend>Pick a sticker</legend><div class="stickers">${Object.keys(STICKERS).map((s) =>
      `<button type="button" data-act="sticker" data-s="${s}" aria-pressed="${f.sticker === s}">${sticker(s, 24)}</button>`).join('')}</div></fieldset>
    ${photosField()}
    <label class="f">A little note<textarea name="note" rows="3" maxlength="2000" placeholder="${notePrompt(f)}">${esc(f.note)}</textarea></label>
    ${alsoFields(f)}${intoFields(f)}
    <p class="err" id="f-err" role="alert"></p>
    <button class="btn primary block" style="min-height:56px;font-size:17px">${editing ? 'Save changes' : 'Save to our story'}</button>
    ${editing ? `<button type="button" class="btn danger block" data-act="delete" data-id="${esc(f.id)}">${icon('trash', 18)} Delete this moment</button>` : ''}
  </form>`;
}

/** Trips always have a From and To; any other moment can when “More than one day” is on. */
const spans = (f) => f.kind === 'trip' || f.multi;
const isAhead = (f) => f.kind === 'plan' || f.day > today();
const notePrompt = (f) => (isAhead(f) ? 'Anything to remember for the day?' : 'What was it like?');

function placeHtml() {
  const f = ui.form;
  if (f.place) {
    return `<div class="picked">${icon('pin', 20)}<span class="grow">${esc(f.place.name)}${f.place.lat == null ? ' <span class="small muted">(no pin yet)</span>' : ''}</span>
      <button type="button" class="btn quiet" data-act="clear-place" style="min-height:36px">Change</button></div>`;
  }
  return `<div class="row"><input type="search" id="place-q" aria-labelledby="where-label" placeholder="Search a place or address" enterkeyhint="search" autocomplete="off">
    <button type="button" class="icon-btn" data-act="place-search" aria-label="Search">${icon('pin', 20)}</button>
    <button type="button" class="icon-btn" data-act="here" aria-label="Use where I am">${icon('locate', 20)}</button></div>
    <div id="place-results"></div>`;
}

function readForm() {
  const form = $('form[data-form="moment"]', sheet);
  if (!form) return;
  const f = ui.form, d = new FormData(form);
  f.title = d.get('title') ?? f.title;
  f.day = d.get('day') || f.day;
  if (d.has('time')) f.time = d.get('time') || '';
  if (d.has('end')) f.end = d.get('end') || '';
  if ($('input[name=multi]', form)) f.multi = d.has('multi');
  f.note = writtenEntry() ?? d.get('note') ?? f.note;
  if (f.kind === 'milestone' && $('input[name=yearly]', form)) f.yearly = d.has('yearly');
  if ($('input[name=also]', form)) f.also = d.getAll('also');
  if ($('input[name=into-note]', form)) f.intoNote = d.has('into-note');
  if (d.has('sees')) f.sees = d.get('sees');
  if ($('input[name=discreet]', form)) f.discreet = d.has('discreet');
}
/** Keeps the picked kind in view when the row of kinds scrolls sideways (keeps where it was scrolled to, if given). */
function showKind(left) {
  const row = $('.chips.scroll', sheet), b = row && $('[aria-pressed="true"]', row);
  if (!row) return;
  if (left != null) row.scrollLeft = left;
  if (b && (b.offsetLeft < row.scrollLeft || b.offsetLeft + b.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = b.offsetLeft - 20;
}
const rerenderForm = (read = true) => { if (read) readForm(); const y = sheet.scrollTop, x = $('.chips.scroll', sheet)?.scrollLeft; sheet.innerHTML = `<div class="inner">${viewForm()}</div>`; hydratePhotos(sheet); fit(); sheet.scrollTop = y; showKind(x); };

// Long-press a photo in Gallery to start picking photos to hide when presenting.
(() => {
  let t = null;
  const stop = () => clearTimeout(t);
  app.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.grid [data-act="photo"]');
    if (!b || tab !== 'gallery' || ui.select || S.presenting()) return;
    t = setTimeout(() => { ui.select = new Set([b.dataset.id]); ui.gallery = 'month'; suppressClick = true; renderTab(); buzz(20); }, 500);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointermove']) app.addEventListener(ev, (e) => { if (ev !== 'pointermove' || Math.abs(e.movementX) + Math.abs(e.movementY) > 6) stop(); });
  app.addEventListener('contextmenu', (e) => { if (e.target.closest('.grid')) e.preventDefault(); });
})();
// Reorder photos in the moment form: hold one (or drag it with a mouse) and move it; arrow keys move the focused one.
(() => {
  let d = null, t = null;
  const box = () => $('#f-photos', sheet);
  const order = () => [...box().querySelectorAll('[data-ph]')].map((e) => e.dataset.ph);
  const finish = () => {
    clearTimeout(t); t = null;
    if (!d) return;
    const moved = d.on;
    d.el.classList.remove('lifted'); d.el.style.transform = '';
    d = null;
    if (moved && ui.form) { ui.form.order = order(); rerenderForm(); }
  };
  const lift = () => { d.on = true; d.el.classList.add('lifted'); buzz(15); };
  sheet.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('#f-photos [data-ph]');
    if (!el || !ui.form || e.target.closest('button') || e.button > 0) return;
    d = { el, id: el.dataset.ph, x: e.clientX, y: e.clientY, on: false, mouse: e.pointerType === 'mouse' };
    if (!d.mouse) t = setTimeout(lift, 280);
  });
  sheet.addEventListener('pointermove', (e) => {
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) + Math.abs(dy) < 6) return;
      if (d.mouse) lift(); else { clearTimeout(t); d = null; return; } // a touch that moves before the hold is a scroll
    }
    d.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.06)`;
    const over = [...box().querySelectorAll('[data-ph]')].find((o) => {
      if (o === d.el) return false;
      const r = o.getBoundingClientRect();
      return e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
    });
    if (!over) return;
    // Move it in the grid, then keep it under the finger from its new spot.
    const before = d.el.getBoundingClientRect();
    const list = order();
    over.parentNode.insertBefore(d.el, list.indexOf(over.dataset.ph) > list.indexOf(d.id) ? over.nextSibling : over);
    const after = d.el.getBoundingClientRect();
    d.x += after.left - before.left; d.y += after.top - before.top;
    d.el.style.transform = `translate(${e.clientX - d.x}px, ${e.clientY - d.y}px) scale(1.06)`;
  });
  sheet.addEventListener('pointerup', finish);
  sheet.addEventListener('pointercancel', finish);
  // While a photo is lifted the page must not scroll under it.
  sheet.addEventListener('touchmove', (e) => { if (d?.on) e.preventDefault(); }, { passive: false });
  sheet.addEventListener('contextmenu', (e) => { if (e.target.closest('#f-photos')) e.preventDefault(); });
  sheet.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('#f-photos [data-ph]');
    if (!el || !ui.form || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const o = ui.form.order, i = o.indexOf(el.dataset.ph), j = i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    rerenderForm();
    $(`#f-photos [data-ph="${CSS.escape(o[j])}"]`, sheet)?.focus();
  });
})();
let suppressClick = false;
app.addEventListener('click', (e) => { if (suppressClick) { suppressClick = false; e.stopPropagation(); e.preventDefault(); } }, true);

// The place suggestions close when you tap anywhere else.
document.addEventListener('pointerdown', (e) => {
  const box = $('#place-results', sheet);
  if (!box?.firstChild || box.contains(e.target) || e.target.closest?.('#place-q, [data-act="place-search"]')) return;
  box.innerHTML = '';
}, true);

async function searchPlace(qText) {
  const box = $('#place-results', sheet);
  if (!qText || qText.trim().length < 2) return;
  if (!S.state.online) { ui.form.place = { name: qText.trim(), lat: null, lng: null }; return rerenderForm(); }
  box.innerHTML = '<p class="small muted" style="padding:8px">Searching…</p>';
  try {
    const list = await S.api('GET', `/api/geo?q=${encodeURIComponent(qText.trim())}`);
    box.innerHTML = `<div class="results">${list.map((p, i) => `<button type="button" data-act="pick-place" data-i="${i}">${esc(p.name)}<small>${esc(p.label)}</small></button>`).join('')}
      <button type="button" data-act="pick-place" data-i="-1">Use “${esc(qText.trim())}” without a pin<small>You can pin it later from the Map</small></button></div>`;
    box._list = list; box._q = qText.trim();
  } catch (e) {
    box.innerHTML = `<p class="err" style="padding:4px 2px">${esc(e.message)}</p><div class="results"><button type="button" data-act="pick-place" data-i="-1">Use “${esc(qText.trim())}” without a pin<small>You can pin it later from the Map</small></button></div>`;
    box._list = []; box._q = qText.trim();
  }
}

async function saveForm() {
  readForm();
  const f = ui.form;
  const err = $('#f-err', sheet);
  const journal = f.kind === 'journal', title = journal ? journalTitle(f) : f.title.trim();
  if (!title) { err.textContent = journal ? 'Write something first.' : 'Give it a title.'; $('#f-title', sheet).focus(); return; }
  if (journal && f.note.length > 20000) { err.textContent = 'That’s longer than one entry can be. Split it into two: your words are kept here meanwhile.'; err.scrollIntoView({ block: 'center' }); return; }
  if (f.sees === 'me' && !f.forId && S.actingId() !== S.state.meId) { err.textContent = 'Only you can keep something to yourself, not a profile on this phone. Write as yourself, or change who can see it.'; return; }
  if (!f.day) { err.textContent = 'Pick a day.'; return; }
  if (spans(f) && f.end && f.end < f.day) { err.textContent = f.kind === 'trip' ? 'The trip has to end on or after it starts.' : 'It has to end on or after it starts.'; return; }
  if (f.sees === 'there' && f.with.length < 2) { err.textContent = 'Pick who was there: only they will see it.'; return; }
  const old = f.forId ? S.state.moments[f.forId] : null;
  const where = { space: S.state.spaceId, as: S.actingId() }; // photos take a while: they go where the moment went
  const id = await S.saveMoment({
    id: f.id || uid(), kind: f.kind, title, starts_at: !spans(f) && f.time ? `${f.day}T${f.time}` : f.day,
    ends_at: spans(f) && f.end && f.end > f.day ? f.end : null, place_name: f.place?.name || null, lat: f.place?.lat ?? null, lng: f.place?.lng ?? null,
    sticker: f.sticker, note: f.note.trim(), favorite: old ? old.favorite : f.favorite, with: f.with, yearly: f.kind === 'milestone' && f.yearly, private: f.sees === 'there', parents: f.sees === 'parents', mine: f.sees === 'me', discreet: !!f.discreet,
    // Picking a new day for a postponed plan puts it back on.
    postponed: !!old?.postponed && f.kind === 'plan' && f.day === dayOf(old),
  }, { also: f.also });
  for (const pid of f.removed) await S.deletePhoto(pid);
  const files = f.order.map((fid) => f.files.find((x) => x.id === fid)).filter(Boolean);
  // Only send an order when it isn't what it would be anyway (the photos already there, then the new ones as added).
  const asIs = [...(old ? S.photosOf(id).map((p) => p.id).filter((pid) => !f.removed.includes(pid)) : []), ...f.files.map((x) => x.id)];
  const order = f.order.slice();
  dropDraft(f);
  ui.form = null;
  history.replaceState(null, '', `#/moment/${encodeURIComponent(id)}`);
  route();
  const into = old || journal || (f.sees || 'all') !== 'all' ? [] : f.into || [];
  toast(old ? 'Saved' : f.sees === 'me' ? 'Saved, just for you' : into.length ? `Added, and on its way to ${spacesText(into.map((space) => ({ space })))} ♥` : 'Added to your story ♥');
  const added = [];
  for (const file of files) { await S.addPhoto(id, file.file, file.id, where).then((p) => added.push(p), (e) => toast(unread(file.file, e), 4000)); URL.revokeObjectURL(file.preview); }
  if (order.join() !== asIs.join()) await S.orderPhotos(id, where.space === S.state.spaceId ? order.filter((pid) => S.state.photos[pid]) : order, where);
  if (into.length) await S.shareNew(id, into, { home: where.space, note: f.intoNote, photos: added });
}

// ---------- setup, pairing ----------

/** What a space can be for. Circles and families both hold several people. */
const SHAPES = [
  ['two', 'Just us two', 'You and your person, each on your own phone', ['#F29A5B', '#F2A3B5']],
  ['family', 'My family', 'Parents, kids, siblings, uncles, grandparents. Up to 25 of you', ['#F29A5B', '#F2A3B5', '#3FA39A']],
  ['circle', 'A circle', 'Up to 25 of you: partners, a polycule, close friends. Each moment can be for everyone or only who was there', ['#8E7CE0', '#3FA39A', '#E9A23B']],
  ['me', 'Just me', 'A journal of places and days. Add profiles if more than one of you shares this phone', ['#3FA39A']],
];
const several = () => ui.shape === 'circle' || ui.shape === 'family';
/** Heartmap is for ages 13 and up: asked once, on the screen that makes someone's sign-in. */
const ageCheck = () => (S.state.token ? '' : '<label class="row agree"><input type="checkbox" name="of_age"><span>I’m 13 or older</span></label>');
const AGE_FIRST = 'Heartmap is for ages 13 and up. Tick the box if that’s you.';
const ageOk = () => !!S.state.token || !!$('input[name=of_age]', app)?.checked;
function setupScreen(step = 'start') {
  tabs.hidden = true; closeSheet(); hideMap();
  document.title = 'Heartmap';
  const more = !!S.state.spaceId; // starting another space, next to the ones already here
  if (step === 'start') {
    app.innerHTML = `<section class="setup">
      ${more ? `<a class="icon-btn" href="#/home" aria-label="Back">${icon('back', 20)}</a><h1>Who is this space for?</h1>
      <p class="muted">It has its own people, moments, map and photos. Nobody in it can see your other spaces.</p>`
    : `<h1 class="wordmark" style="font-size:34px">heartmap</h1>
      <h1>Who is this for?</h1>
      <p class="muted">Keep a shared log of your time together: where you went, when, and what it was like. As a calendar, a gallery and a map of every place you've been.</p>`}
      ${more ? '' : '<div id="apple-setup" class="apple-setup" hidden></div>'}
      <div class="list" style="gap:10px" role="group" aria-label="Shape">
        ${SHAPES.map(([k, title, text, colors]) => `<button class="shape" data-act="shape" data-shape="${k}" aria-pressed="${ui.shape === k}"><span class="avatars">${colors.map((c, i) => `<span class="avatar" style="background:${c}">${'ABC'[i]}</span>`).join('')}</span><span><b>${title}</b><br><span class="small muted">${text}</span></span></button>`).join('')}
      </div>
      <form data-form="create">
        ${more || ui.shape === 'family' ? `<label class="f">Name of the space (optional)<input type="text" name="title" maxlength="60" placeholder="${ui.shape === 'family' ? 'Our family' : 'What you call it'}" autocomplete="off"></label>` : ''}
        <label class="f">Your name<input type="text" name="me" maxlength="40" autocomplete="given-name" value="${esc(S.me()?.display_name || '')}" required></label>
        ${several()
    ? `${ui.shape === 'family' ? Array.from({ length: ui.circleSize }, (_, i) => `<fieldset class="f fam"><legend>Person ${i + 2}</legend><div class="two"><input type="text" name="other" maxlength="40" aria-label="Name of person ${i + 2}" placeholder="Name" autocomplete="off" ${i < 1 ? 'required' : ''}>
          <select name="rel" data-act="setup-rel" aria-label="What person ${i + 2} is in the family"><option value="">In the family…</option>${RELATIONS.map((r) => `<option>${r}</option>`).join('')}</select></div>
          <label class="switch" data-kid hidden><span>Doesn’t use Heartmap<small class="d" style="display:block;font-weight:600">For under 13s: no invite, you write about them</small></span><input type="checkbox" name="kid${i}" checked></label></fieldset>`).join('')
    : Array.from({ length: ui.circleSize }, (_, i) => `<label class="f">Person ${i + 2}<input type="text" name="other" maxlength="40" ${i < 2 ? 'required' : ''}></label>`).join('')}
          ${ui.shape === 'family' ? '<p class="small muted">Everyone who uses Heartmap gets their own invite. You can change the labels later.</p>' : ''}
          ${ui.circleSize < MAX_PEOPLE - 1 ? '<button type="button" class="btn quiet" data-act="circle-more" style="align-self:flex-start">+ Add another</button>' : ''}`
    : ui.shape === 'me'
      ? `<fieldset class="f"><legend>Others who share this phone (optional)</legend><p class="small muted" style="font-weight:600">Headmates, companions, or parts of you. Each can write as themselves; nobody is invited.</p>
          ${Array.from({ length: ui.profileSize }, () => '<input type="text" name="profile" maxlength="40" aria-label="Profile name">').join('')}
          ${ui.profileSize < 7 ? '<button type="button" class="btn quiet" data-act="profile-more" style="align-self:flex-start">+ Add another</button>' : ''}</fieldset>`
      : '<label class="f">Their name<input type="text" name="other" maxlength="40" required></label>'}
        ${ageCheck()}
        <p class="err" role="alert"></p>
        <button class="btn primary block">${more ? 'Start this space' : 'Start our story'}</button>
      </form>
      <div class="row" style="justify-content:center;flex-wrap:wrap">
        <button class="btn quiet" data-act="have-invite">I have an invite code</button>
        ${more ? '' : '<button class="btn quiet" data-act="have-link">I have a device code</button>'}
      </div>
    </section>`;
  } else if (step === 'invite' || step === 'device') {
    app.innerHTML = `<section class="setup">
      <button class="icon-btn" data-act="setup-back" aria-label="Back">${icon('back', 20)}</button>
      <h1>${step === 'invite' ? (more ? 'Join another space' : 'Join your person') : 'Use Heartmap here too'}</h1>
      <p class="muted">${step === 'invite' ? 'Type the code from the invite they sent you.' : 'On your other device, open Us, then “Use Heartmap on another device”, and type that code here.'}</p>
      <form data-form="${step}"><label class="f">Code<input type="text" name="code" autocomplete="one-time-code" autocapitalize="characters" maxlength="16" placeholder="${step === 'invite' ? 'ABCD-EFGH-JKMN' : 'ABCD-EFGH'}" required style="font-size:22px;letter-spacing:0.1em;text-align:center"></label>
        <p class="err" role="alert"></p><button class="btn primary block">Continue</button></form>
    </section>`;
  }
  if (step === 'start') showAppleSetup();
  if (step !== 'start') $('input', app)?.focus(); // on the first step, the question comes before the keyboard
}

async function joinScreen(code) {
  tabs.hidden = true; closeSheet(); hideMap();
  app.innerHTML = '<section class="setup"><p class="muted">Opening your invite…</p></section>';
  try {
    const inv = await S.peekInvite(code);
    if (inv.rejoin) {
      app.innerHTML = `<section class="setup">
        <h1 class="wordmark" style="font-size:34px">heartmap</h1>
        <h1>Welcome back, ${esc(inv.as)}</h1>
        <p class="muted">${esc(inv.from)} sent you this link to sign back in to <b>${esc(inv.space)}</b>.${S.state.spaceId && !inv.mine ? ' This device is signed in as someone else, and would be signed out of their spaces.' : ''}</p>
        <p class="err" role="alert"></p>
        <button class="btn primary block" data-act="rejoin" data-code="${esc(code)}" ${inv.mine ? 'data-mine' : ''}>Sign in as ${esc(inv.as)}</button>
        ${S.state.spaceId ? '<a class="btn quiet" href="#/home">Not now</a>' : ''}
      </section>`;
      return;
    }
    app.innerHTML = `<section class="setup">
      <h1 class="wordmark" style="font-size:34px">heartmap</h1>
      <h1>${esc(inv.from)} invited you</h1>
      <p class="muted">Join <b>${esc(inv.space)}</b> as <b>${esc(inv.as)}</b> to share your calendar, photos and map of places together.${S.state.spaceId ? ' It becomes another space next to the ones you have. Nobody in it can see those.' : ''}</p>
      ${nickField()}
      ${ageCheck()}
      <p class="err" role="alert"></p>
      <button class="btn primary block" data-act="accept" data-code="${esc(code)}" data-title="${esc(inv.space)}">Join as ${esc(inv.as)}</button>
      ${S.state.spaceId ? '<a class="btn quiet" href="#/home">Not now</a>' : ''}
    </section>`;
  } catch (e) {
    app.innerHTML = `<section class="setup"><h1>That invite didn't work</h1><p class="muted">${esc(e.message)} Ask for a new link.</p>
      <a class="btn ghost" href="#/home">Go to Heartmap</a></section>`;
  }
}

// ---------- waiting for someone to let this device in ----------

let waitTimer = null;
function waitScreen() {
  const p = S.pending();
  if (!p) { clearTimeout(waitTimer); return route(); }
  tabs.hidden = true; closeSheet(); hideMap();
  app.innerHTML = `<section class="setup">
    <h1 class="wordmark" style="font-size:34px">heartmap</h1>
    <h1>Almost in</h1>
    <p class="muted">Someone already in your space has to let this device in. Heartmap has asked them; if they don't see it, ask them to open Heartmap.</p>
    <div class="card lav" style="text-align:center"><p class="small">They'll see this number. Make sure it matches.</p><p class="code" aria-label="Check number">${esc(p.check)}</p></div>
    <p class="err" role="alert"></p>
    <p class="small muted" id="wait-status">Waiting for approval…</p>
    ${S.state.spaceId && p.kind === 'invite' ? '<a class="btn ghost block" href="#/home">Keep using Heartmap meanwhile</a>' : ''}
    <button class="btn quiet" data-act="wait-cancel">Cancel</button>
  </section>`;
  pollPending(1500);
}
/** Asks every few seconds whether the request was approved, on the waiting screen or behind whatever else is open. */
function pollPending(first = 3000) {
  const p = S.pending();
  clearTimeout(waitTimer);
  if (!p) return;
  const tick = async () => {
    if (!S.pending()) return;
    const waiting = !S.state.spaceId || p.kind === 'rejoin' || parse().name === 'wait';
    try {
      const st = await S.checkPending(waiting);
      if (!waiting && st !== 'pending') {
        toast(st === 'approved' ? `You're in ${S.spaceName(S.approved) || p.title || 'the new space'} ♥ Switch to it at the top.` : `${p.title || 'That space'}: ${st === 'denied' ? 'someone said no.' : 'nobody approved it in time.'}`, 5000);
        if (!sheetRoute && !tabs.hidden) renderTab();
        return;
      }
      if (st === 'approved') { history.replaceState(null, '', '#/home'); route(); toast(p.kind === 'rejoin' ? 'Welcome back ♥' : 'You\'re in ♥'); return; }
      if (st !== 'pending') {
        app.innerHTML = `<section class="setup"><h1>${st === 'denied' ? 'Not approved' : 'That request expired'}</h1>
          <p class="muted">${st === 'denied' ? 'Someone in the space said no.' : 'Nobody approved it within an hour.'} Ask for a new link to try again.</p>
          <a class="btn ghost" href="#/home">Go to Heartmap</a></section>`;
        return;
      }
    } catch (e) { const el = $('.err', app); if (el) el.textContent = e.message; }
    waitTimer = setTimeout(tick, 3000);
  };
  waitTimer = setTimeout(tick, first);
}
function requestCard(r) {
  const p = S.state.people[r.person];
  if (!p) return '';
  const who = r.person === S.state.meId ? 'you' : esc(p.display_name);
  return `<div class="card pink request" data-request="${esc(r.id)}"><p class="eyebrow">${r.kind === 'invite' ? 'Wants to join' : 'New device'}</p>
    <h3>${r.kind === 'invite' ? `${esc(p.display_name)} wants to join` : `A device wants to sign in as ${who}`}</h3>
    <p class="small">${esc(r.label || 'A device')} · ${esc(timeAgo(r.created_at))}. Only let it in if ${r.person === S.state.meId ? 'this is you' : `${esc(p.display_name)} asked for this`} and their screen shows <b>${esc(r.check)}</b>.</p>
    <div class="row"><button class="btn primary grow" data-act="req-approve" data-id="${esc(r.id)}">Let in</button>
      <button class="btn ghost" data-act="req-deny" data-id="${esc(r.id)}">Not them</button></div></div>`;
}
const timeAgo = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

const fmtCode = (c) => c.match(/.{1,4}/g).join('-');
function inviteLink(code) { return `${globalThis.HeartmapNative?.web || location.origin}/app#/join/${code}`; }
async function shareInvite(code, rejoin = false) {
  const url = inviteLink(code);
  const line = rejoin ? 'Sign back in to Heartmap' : 'Join me on Heartmap';
  if (navigator.share) { try { await navigator.share({ title: 'Heartmap', text: line, url }); return; } catch { /* cancelled */ } }
  try { await navigator.clipboard.writeText(`${line}: ${url}`); toast('Link copied'); } catch { prompt('Copy this link', url); }
}

// ---------- push ----------

const b64uBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const nativePush = () => globalThis.HeartmapNative?.push;
/** Whether this device can get notifications: the iPhone app (once the server can reach Apple), or a browser with Web Push. */
const canPush = () => (globalThis.HeartmapNative ? !!nativePush() && !!S.state.apns : 'PushManager' in window && 'serviceWorker' in navigator);
const PUSH_ASKED = 'heartmap-push-asked';
/** Home asks once, since the switch is easy to miss at the bottom of Us. */
function pushCard() {
  if (solo() || S.state.push !== false || !canPush() || localStorage.getItem(PUSH_ASKED)) return '';
  if (!nativePush() && globalThis.Notification?.permission === 'denied') return '';
  return `<div class="card lav"><p style="font-weight:700">Know when a heart arrives</p>
    <p class="small">Turn on notifications to see hearts, notes and comments when Heartmap is closed.</p>
    <div class="chips"><button class="btn primary" data-act="push-on" style="min-height:44px">Turn on</button><button class="btn quiet" data-act="push-later" style="min-height:44px">Not now</button></div></div>`;
}
/** The iPhone app: the words are encrypted for this phone with a key only it and Heartmap have, so Apple can't read them. */
async function setNativePush(on, ask = true) {
  if (on) {
    let key = localStorage.getItem('heartmap-push-key');
    if (!key) { key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))); localStorage.setItem('heartmap-push-key', key); }
    const token = await nativePush().enable(key, ask);
    if (!token && ask) throw new Error('Notifications are off for Heartmap. Turn them on in iPhone Settings › Notifications › Heartmap.');
    await S.api('POST', '/api/push', token ? { endpoint: `apns:${token}`, key } : { endpoint: null });
    on = !!token;
  } else await S.api('POST', '/api/push', { endpoint: null });
  S.state.push = on;
}
async function setPush(on) {
  if (nativePush()) return setNativePush(on);
  const reg = await navigator.serviceWorker.ready;
  if (on) {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked in your settings.');
    const { key } = await S.api('GET', '/api/push/key');
    let sub = await reg.pushManager.getSubscription();
    if (sub && btoa(String.fromCharCode(...new Uint8Array(sub.options?.applicationServerKey || []))).replace(/=+$/, '') !== btoa(String.fromCharCode(...b64uBytes(key))).replace(/=+$/, '')) { await sub.unsubscribe(); sub = null; }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(key) });
    await S.api('POST', '/api/push', { endpoint: sub.endpoint });
  } else {
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    await S.api('POST', '/api/push', { endpoint: null });
  }
  S.state.push = on;
}

// ---------- events ----------

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.matches('input, select')) return;
  const act = el.dataset.act, f = ui.form;
  if (journalAct(act, el, e)) return;
  try { if (await kidAct(act, el) || await wallAct(act, el) || await commentAct(act, el) || await bellAct(act, el) || await tapsAct(act, el) || await shareAct(act, el) || await inboxAct(act, el) || await pictureAct(act, el) || await appleAct(act, el, route)) return; } catch (err) { el.disabled = false; toast(err.message); return; }
  switch (act) {
    case 'log': pendingKind = el.dataset.kind || null; pendingDay = el.dataset.day || null; go('#/log'); break;
    case 'back': back(); break;
    case 'home-hide-seen': { S.setHidesSeen('home', !S.hidesSeen('home')); const y = scrollY; renderTab(); scrollTo(0, y); $('[data-act="home-hide-seen"]')?.focus({ preventScroll: true }); break; }
    case 'tap': sendTap(); break;
    case 'settings-side': land(`#/${el.dataset.k}`); $(`[data-act="settings-side"][data-k="${el.dataset.k}"]`)?.focus({ preventScroll: true }); break;
    case 'missed-ok': localStorage.setItem(MISSED, JSON.stringify(missedTaps().filter((t) => !missedHere(t)))); renderTab(); break;
    case 'push-later': localStorage.setItem(PUSH_ASKED, '1'); renderTab(); toast('You can turn them on any time in Settings, under You.'); break;
    case 'push-on':
      el.disabled = true;
      try { await setPush(true); toast('Notifications on'); renderTab(); }
      catch (err) { el.disabled = false; toast(err.message, 5000); }
      break;
    case 'day': ui.cal.sel = el.dataset.day; renderTab(); break;
    case 'month': changeMonth(Number(el.dataset.d)); break;
    case 'cal-today': { const d = new Date(); ui.cal = { y: d.getFullYear(), m: d.getMonth(), sel: today() }; renderTab(); break; }
    case 'gallery': ui.gallery = el.dataset.g; renderTab(); break;
    case 'photo': {
      if (ui.select) { ui.select.has(el.dataset.id) ? ui.select.delete(el.dataset.id) : ui.select.add(el.dataset.id); renderTab(); break; }
      const scope = el.dataset.scope === 'moment' ? S.photosOf(S.state.photos[el.dataset.id].moment_id) : [...$$('[data-act="photo"] img', app)].map((i) => S.state.photos[i.dataset.photo]);
      openViewer(scope, Math.max(0, scope.findIndex((p) => p.id === el.dataset.id)));
      break;
    }
    case 'favs': {
      const favs = S.allPhotos().filter((p) => S.state.moments[p.moment_id].favorite);
      openViewer(favs, 0); break;
    }
    case 'plan-done': { const m = S.state.moments[el.dataset.id]; if (m) { await planDone(m); buzz(15); toast('Added to your story ♥'); } break; }
    case 'plan-postpone': { const m = S.state.moments[el.dataset.id]; if (m) { await S.saveMoment({ ...m, postponed: true }); toast('Postponed. It waits on the calendar until you pick a new day.', 3500); } break; }
    case 'fav': { const m = S.state.moments[el.dataset.id]; await S.saveMoment({ ...m, favorite: !m.favorite }); buzz(15); break; }
    case 'show-on-map': focusMoment(el.dataset.id); ui.mapFilter = 'all'; closeSheet(); go('#/map'); break;
    case 'kind': flushDraft(); readForm(); setKind(f, el.dataset.k); f.kindTouched = true; rerenderForm(false); break;
    case 'with': f.withTouched = true; f.with = f.with.includes(el.dataset.id) ? f.with.filter((x) => x !== el.dataset.id) : [...f.with, el.dataset.id]; el.setAttribute('aria-pressed', f.with.includes(el.dataset.id)); break;
    case 'into': f.into = f.into.includes(el.dataset.id) ? f.into.filter((x) => x !== el.dataset.id) : [...f.into, el.dataset.id]; rerenderForm(); $(`[data-act="into"][data-id="${CSS.escape(el.dataset.id)}"]`, sheet)?.focus({ preventScroll: true }); break;
    case 'sticker': f.sticker = f.sticker === el.dataset.s ? null : el.dataset.s; $$('[data-act="sticker"]', sheet).forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === f.sticker)); break;
    case 'form-cover': f.order = [el.dataset.id, ...f.order.filter((x) => x !== el.dataset.id)]; rerenderForm(); break;
    case 'rm-photo': f.removed.push(el.dataset.id); f.order = f.order.filter((x) => x !== el.dataset.id); rerenderForm(); break;
    case 'rm-file': {
      const i = f.files.findIndex((x) => x.id === el.dataset.id);
      if (i >= 0) { URL.revokeObjectURL(f.files[i].preview); f.files.splice(i, 1); }
      f.order = f.order.filter((x) => x !== el.dataset.id); rerenderForm(); break;
    }
    case 'place-search': searchPlace($('#place-q', sheet).value); break;
    case 'pick-place': {
      const box = $('#place-results', sheet), i = +el.dataset.i;
      readForm();
      f.place = i < 0 ? { name: box._q, lat: null, lng: null } : { name: box._list[i].name, lat: box._list[i].lat, lng: box._list[i].lng };
      rerenderForm(); break;
    }
    case 'clear-place': f.place = null; rerenderForm(); $('#place-q', sheet)?.focus(); break;
    case 'here': {
      if (!navigator.geolocation) return toast('This browser can\'t share your location.');
      el.disabled = true;
      navigator.geolocation.getCurrentPosition(async (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        let name = 'Where we were';
        try { const r = await S.api('GET', `/api/geo?lat=${lat}&lng=${lng}`); if (r[0]) name = r[0].name; } catch { /* keep the generic name */ }
        readForm(); f.place = { name, lat, lng }; rerenderForm();
      }, () => { el.disabled = false; toast('Location is off for Heartmap.'); }, { enableHighAccuracy: true, timeout: 12000 });
      break;
    }
    case 'delete': {
      const links = S.linksOf(el.dataset.id);
      const mine = S.state.moments[el.dataset.id]?.mine;
      if (!confirm(mine ? 'Delete this and its photos for good?' : `Delete this moment and its photos ${links.length ? `here? ${S.presenting() ? 'It stays in your other space.' : `It stays in ${spacesText(links)}.`}` : S.isCircle() ? 'for everyone in this space?' : 'for both of you?'}`)) return;
      await S.deleteMoment(el.dataset.id); ui.form = null; history.replaceState(null, '', `#/${tab}`); route(); toast('Deleted'); break;
    }
    case 'theme': {
      const space = S.state.spaceId;
      if (S.many() && ownLook(space)) setOwn(space, el.dataset.t); else { setOwn(space, null); setUsual(el.dataset.t); }
      applyTheme(lookOf(space)); W.refreshSoon(0); renderTab(); break;
    }
    case 'theme-for': {
      const space = S.state.spaceId;
      setOwn(space, el.dataset.k === 'own' ? document.documentElement.dataset.theme : null);
      applyTheme(lookOf(space)); W.refreshSoon(0); renderTab(); break;
    }
    case 'select-start': ui.select = new Set(); ui.gallery = 'month'; renderTab(); break;
    case 'select-done': ui.select = null; renderTab(); break;
    case 'select-hide': case 'select-show': {
      const ids = [...ui.select];
      try { await S.markDiscreet(ids, act === 'select-hide'); toast(act === 'select-hide' ? `${plural(ids.length, 'photo')} hidden when presenting` : `${plural(ids.length, 'photo')} shown when presenting`); ui.select = null; renderTab(); }
      catch (err) { toast(err.message); }
      break;
    }
    case 'present': S.setPresenting(true); ui.select = null; toast(lockActive() ? `Presenting. Leaving asks for ${bioOn() ? (bioName() || 'Face ID') + (lockOn() ? ' or your passcode' : '') : 'your passcode'}.` : 'Presenting. Hidden moments and photos are out of view.', 3500); break;
    case 'present-exit': {
      if (lockActive() && !(await lockScreen({ cancelable: true, title: 'Unlock to stop presenting' }))) break;
      S.setPresenting(false); toast('Everything is back'); break;
    }
    case 'privacy-ask': case 'privacy-agree': case 'privacy-decline': case 'privacy-start': case 'privacy-stop': case 'key-ask': case 'key-approve': case 'key-deny':
    case 'recovery-use': case 'recovery-show': case 'recovery-hide': case 'recovery-copy': case 'recovery-save':
      await privacyAct(act, el); break;
    case 'req-approve': case 'req-deny':
      try { await S.answerRequest(el.dataset.id, act === 'req-approve'); toast(act === 'req-approve' ? 'Let in ♥' : 'Turned away'); } catch (err) { toast(err.message); }
      break;
    case 'wait-cancel': S.dropPending(); clearTimeout(waitTimer); history.replaceState(null, '', '#/home'); route(); break;
    case 'have-invite': setupScreen('invite'); break;
    case 'lock-set': case 'lock-change': case 'lock-off': {
      const off = act === 'lock-off', old = lockOn();
      $('#lock-form').innerHTML = `<form data-form="lock" data-mode="${off ? 'off' : 'set'}" class="card lav">
        ${old ? '<label class="f">Current passcode<input type="password" name="old" inputmode="numeric" autocomplete="current-password" required></label>' : ''}
        ${off ? '' : `<label class="f">New passcode (4 or more)<input type="password" name="code" inputmode="numeric" autocomplete="new-password" minlength="4" maxlength="32" required></label>
        <label class="f">Again<input type="password" name="again" inputmode="numeric" autocomplete="new-password" required></label>`}
        <p class="err" role="alert"></p><button class="btn primary">${off ? 'Turn off' : 'Save passcode'}</button></form>`;
      $('#lock-form input').focus();
      break;
    }
    case 'shape': { const keep = [...$$('input', app)].map((i) => [i.name, i.value]); ui.shape = el.dataset.shape; setupScreen(); for (const [n, v] of keep) if (n === 'me' || n === 'title') { const i = $(`input[name=${n}]`, app); if (i) i.value = v; } break; }
    case 'profile-more': {
      const vals = $$('input[name=profile]', app).map((i) => i.value), me = $('input[name=me]', app).value, title = $('input[name=title]', app)?.value, of_age = ageOk();
      ui.profileSize = Math.min(7, ui.profileSize + 1); setupScreen();
      if ($('input[name=of_age]', app)) $('input[name=of_age]', app).checked = of_age;
      $('input[name=me]', app).value = me; if (title && $('input[name=title]', app)) $('input[name=title]', app).value = title; $$('input[name=profile]', app).forEach((i, k) => { i.value = vals[k] || ''; });
      $$('input[name=profile]', app).at(-1).focus();
      break;
    }
    case 'circle-more': {
      const vals = $$('input[name=other]', app).map((i) => i.value), rels = $$('select[name=rel]', app).map((i) => [i.value, $('[data-kid] input', i.closest('fieldset')).checked]), me = $('input[name=me]', app).value, title = $('input[name=title]', app)?.value, of_age = ageOk();
      ui.circleSize = Math.min(MAX_PEOPLE - 1, ui.circleSize + 1); setupScreen();
      if ($('input[name=of_age]', app)) $('input[name=of_age]', app).checked = of_age;
      $('input[name=me]', app).value = me; if (title && $('input[name=title]', app)) $('input[name=title]', app).value = title; $$('input[name=other]', app).forEach((i, k) => { i.value = vals[k] || ''; }); $$('select[name=rel]', app).forEach((i, k) => { const [v, kid] = rels[k] || ['', true], box = $('[data-kid]', i.closest('fieldset')); i.value = v; box.hidden = !CHILD_LABELS.includes(v); $('input', box).checked = kid; });
      $$('input[name=other]', app).at(-1).focus();
      break;
    }
    case 'have-link': setupScreen('device'); break;
    case 'setup-back': setupScreen(); break;
    case 'rejoin': {
      if (S.state.token && !('mine' in el.dataset) && !confirm('This device is signed in to Heartmap already. Sign in as the person this link is for instead?')) break;
      el.disabled = true;
      try { await S.rejoin(el.dataset.code); history.replaceState(null, '', '#/home'); waitScreen(); }
      catch (err) { el.disabled = false; $('.err', app).textContent = err.message; }
      break;
    }
    case 'accept': {
      if (!ageOk()) { $('.err', app).textContent = AGE_FIRST; break; }
      el.disabled = true;
      try { await S.acceptInvite(el.dataset.code, el.dataset.title, ageOk(), $('input[name=nick]', app)?.value.trim()); history.replaceState(null, '', S.state.spaceId ? '#/wait' : '#/home'); waitScreen(); }
      catch (err) { el.disabled = false; $('.err', app).textContent = err.message; }
      break;
    }
    case 'invite': case 'rejoin-link':
      try { ui[act === 'invite' ? 'codes' : 'signin'][el.dataset.id] = (await S.api('POST', `/api/spaces/${S.state.spaceId}/invite`, { person: el.dataset.id })).code; if (sheetRoute) renderSheet(); else renderTab(); } catch (err) { toast(err.message); }
      break;
    case 'share-invite': shareInvite(ui.codes[el.dataset.id]); break;
    case 'share-rejoin': shareInvite(ui.signin[el.dataset.id], true); break;
    case 'relation': {
      const box = el.closest('fieldset'), input = $('input[name=relation]', box), off = input.value === el.dataset.r;
      input.value = off ? '' : el.dataset.r;
      $$('[data-act="relation"]', box).forEach((b) => b.setAttribute('aria-pressed', b.dataset.r === input.value));
      const form = box.closest('form[data-form="add-person"]');
      if (form && !form.dataset.how) setHow(form, input.value === 'Kid' ? 'kid' : 'phone');
      break;
    }
    case 'add-person-cancel': $('#add-person').innerHTML = ''; break;
    case 'set-admin': {
      const p = S.state.people[el.dataset.id], on = !!el.dataset.on;
      if (!confirm(on ? `Make ${p.display_name} an admin of ${S.spaceName() || 'this space'}?` : `Stop ${p.display_name} being an admin?`)) break;
      try { await S.api('POST', `/api/spaces/${S.state.spaceId}/people/${p.id}/admin`, { admin: on }); $('#person-edit', sheet).innerHTML = ''; await S.sync(); renderSheet(); toast(on ? `${p.display_name} is an admin now` : 'Done'); } catch (err) { toast(err.message); }
      break;
    }
    case 'add-person': {
      if (S.state.space?.family) { $('#add-person').innerHTML = addPersonForm(); $('#add-person input').focus(); break; }
      const name = prompt('Their name')?.trim();
      if (!name) break;
      try { const r = await S.api('POST', `/api/spaces/${S.state.spaceId}/people`, { name }); await S.sync(); ui.codes[r.id] = (await S.api('POST', `/api/spaces/${S.state.spaceId}/invite`, { person: r.id })).code; renderTab(); toast(`Now invite ${name} ♥`); }
      catch (err) { toast(err.message); }
      break;
    }
    case 'add-kid': $('#add-person').innerHTML = addPersonForm(true); $('#add-person input').focus(); break;
    case 'add-profile': {
      const name = prompt('Name of the profile (a headmate, a companion, a part of you)')?.trim();
      if (!name) break;
      try { await S.api('POST', `/api/spaces/${S.state.spaceId}/people`, { name, local: true }); await S.sync(); renderTab(); toast(`${name} can write here now. Tap the name at the top of Home to switch.`, 4000); }
      catch (err) { toast(err.message); }
      break;
    }
    case 'switch-writer': {
      const open = $('.writer-menu');
      if (open) { open.remove(); if (!sheetRoute) renderTab(); break; } // redraws held back while it was open
      el.insertAdjacentHTML('afterend', writerMenu());
      hydratePhotos(el.parentElement);
      break;
    }
    case 'spaces': spaceMenu(); break;
    case 'open-space': $('.space-menu')?.remove(); await openSpace(el.dataset.id); break;
    case 'as': if (f) readForm(); flushDraft(); S.setActing(el.dataset.id); $('.writer-menu')?.remove(); if (f) f.as = S.actingId(); if (sheetRoute) renderSheet(); toast(`Writing as ${nameOf(el.dataset.id)}`); break;
    case 'remove-person': {
      const p = S.state.people[el.dataset.id];
      if (!confirm(p.local ? `Remove the profile ${p.display_name}?` : `Remove ${p.display_name}? They haven't joined, so nothing of theirs is lost.`)) break;
      try { await S.api('DELETE', `/api/spaces/${S.state.spaceId}/people/${p.id}`); await S.sync(); renderTab(); } catch (err) { toast(err.message); }
      break;
    }
    case 'propose-remove': {
      const p = S.state.people[el.dataset.id], rule = ruleNow();
      const others = S.others().filter((o) => o.joined && o.id !== p.id).length + 1;
      const needed = rule === 'all' ? others : Math.floor(others / 2) + 1;
      if (!confirm(rule === 'creator' ? `Remove ${p.display_name}? They lose this space on all their devices. Their moments and comments stay.`
        : `Ask to remove ${p.display_name}? ${needed === 1 ? 'Your vote is enough.' : `${needed} of the ${others} people besides ${p.display_name} need to agree within 7 days, you included.`} ${p.display_name} won't see the vote.`)) break;
      try { const r = await S.voteRemove(p.id); toast(r.removed ? `${p.display_name} was removed` : `Asked. ${r.votes} of ${r.needed} so far.`); renderTab(); } catch (err) { toast(err.message); }
      break;
    }
    case 'vote-remove': {
      const p = S.state.people[el.dataset.id];
      if (!confirm(`Agree to remove ${p.display_name}?`)) break;
      try { const r = await S.voteRemove(p.id); toast(r.removed ? `${p.display_name} was removed` : `Noted. ${r.votes} of ${r.needed} so far.`); renderTab(); } catch (err) { toast(err.message); }
      break;
    }
    case 'vote-undo': try { await S.voteRemove(el.dataset.id, true); toast('Vote taken back'); renderTab(); } catch (err) { toast(err.message); } break;
    case 'vote-keep': localStorage.setItem(`heartmap-keep:${el.dataset.id}:${el.dataset.at}`, '1'); renderTab(); break;
    case 'remove-rule':
      try { await S.api('PATCH', `/api/spaces/${S.state.spaceId}`, { remove_rule: el.dataset.rule }); await S.sync(); renderTab(); toast('Saved'); } catch (err) { toast(err.message); }
      break;
    case 'leave':
      if ('erase' in el.dataset) {
        if (!confirm(`Delete ${S.spaceName() || 'this space'}? Nobody else has joined it, so its moments, photos and comments are erased for good. Your other spaces stay as they are.`)) break;
      } else if (!confirm(`Leave ${S.spaceName() || 'this space'}? It disappears from all your devices. Your moments and comments stay with the others; what only you can see is erased. To come back, someone has to add and invite you again.`)) break;
      try { await S.leaveSpace(); toast('erase' in el.dataset ? 'Deleted.' : 'You left.'); } catch (err) { toast(err.message); }
      break;
    case 'link': try { ui.link = (await S.api('POST', '/api/link')).code; renderTab(); setTimeout(() => { ui.link = null; if (tab === 'us') renderTab(); }, 10 * 60e3); } catch (err) { toast(err.message); } break;
    case 'devices': {
      try {
        const list = await S.api('GET', '/api/devices');
        $('#devices').innerHTML = `<div class="list">${list.map((d) => `<div class="item"><span class="grow"><span class="t">${esc(d.label)}${d.current ? ' (this one)' : ''}</span>
          <span class="d" style="display:block">Last used ${esc(fmtDay(ymd(new Date(d.last_used)), { year: true }))}${d.push ? ' · notifications on' : ''}</span></span>
          ${d.current ? '' : `<button class="btn quiet" data-act="rm-device" data-id="${esc(d.id)}">Sign out</button>`}</div>`).join('')}</div>`;
        el.remove();
      } catch (err) { toast(err.message); }
      break;
    }
    case 'rm-device': await S.api('DELETE', `/api/devices/${encodeURIComponent(el.dataset.id)}`).catch((err) => toast(err.message)); el.closest('.item').remove(); break;
    case 'person': { const p = S.state.people[el.dataset.id]; $('#person-edit', sheet).innerHTML = personForm(p); $('#person-edit input', sheet).focus(); break; }
    case 'person-cancel': $('#person-edit', sheet).innerHTML = ''; break;
    case 'note-label': {
      const form = el.closest('form'), label = $('input[name=label]', form);
      label.value = el.dataset.label;
      $('textarea', form).placeholder = THING_HINTS[el.dataset.label] || '';
      $('textarea', form).focus();
      break;
    }
    case 'note-edit': ui.editNote = el.dataset.id; renderSheet(); $(`form[data-id="${CSS.escape(el.dataset.id)}"] textarea`, sheet)?.focus(); break;
    case 'note-cancel': ui.editNote = null; renderSheet(); break;
    case 'note-delete': {
      const n = S.state.notes[el.dataset.id];
      if (!n || !confirm(n.kind === 'gift' ? 'Delete this gift idea?' : `Delete this for everyone in ${S.spaceName() || 'this space'}?`)) break;
      ui.editNote = null;
      await S.deleteNote(n.id);
      break;
    }
    case 'gift-given': {
      const n = S.state.notes[el.dataset.id];
      if (!n) break;
      await S.saveNote({ ...n, done: !n.done });
      if (!n.done) { buzz(15); toast('Given ♥'); }
      break;
    }
    case 'rename-space': {
      const box = $('#space-names');
      if ($('form', box)) { box.innerHTML = ''; break; }
      box.innerHTML = namesForm();
      $('input', box).focus();
      break;
    }
    case 'template': {
      try {
        const r = await fetch('/import-template.md');
        if (!r.ok) throw new Error('Could not load the template.');
        await saveFile(new Blob([await r.text()], { type: 'text/markdown' }), 'heartmap-import-template.md', 'Heartmap import template');
      } catch (err) { toast(err.message || 'Could not save the template.'); }
      break;
    }
    case 'export': {
      el.disabled = true;
      try {
        const file = await S.exportFile();
        await saveFile(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }), `heartmap-${today()}.json`, 'Heartmap export');
      } catch (err) { toast(err.message || 'Could not export.'); }
      el.disabled = false;
      break;
    }
    case 'backup-folder': {
      try { const b = await B.pickFolder(); if (b) { toast(`Backups will go to ${b.folder}`); refreshBackupCard(); } }
      catch (err) { toast(err.message || 'Could not use that folder.', 4000); }
      break;
    }
    case 'backup-app-folder': await B.useAppFolder(); toast('Backups will go to On My iPhone › Heartmap'); refreshBackupCard(); break;
    case 'backup-show-key': go('#/us/private'); setTimeout(async () => { ui.recovery = await S.recoveryKey(); renderTab(); $('[aria-label="Recovery key"]')?.scrollIntoView({ block: 'center' }); }, 150); break;
    case 'backup-readable': {
      const names = B.privateSpaces().map((s) => s.name || 'your Private space').join(', ');
      if (!confirm(`Save a readable copy of ${names}?\n\nThis copy is NOT locked. Anyone who can open the folder it goes to (${B.folderLabel()}) can read your words and see your photos and videos. Your automatic backups stay locked.\n\nOnly do this if you're sure where the copy will live.`)) break;
      el.disabled = true;
      toast('Saving a readable copy…');
      try {
        const r = await B.readableCopy();
        toast(r.failed.length ? `Couldn't save ${r.failed.map((f) => `${f.space} (${f.error})`).join(', ')}${r.saved.length ? `. Saved ${r.saved.join(', ')}.` : ''}`
          : `Readable copy saved to ${r.where === 'picked' ? B.folderLabel() : 'On My iPhone › Heartmap › Backups'}. Keep it safe.`, 5000);
      } catch (err) { toast(err.message || 'Could not save it.'); }
      el.disabled = false;
      break;
    }
    case 'backup-now': {
      el.disabled = true;
      const b = await B.backUp(refreshBackupCard);
      toast(b.error ? b.error : 'Backed up ♥');
      el.disabled = false;
      refreshBackupCard();
      break;
    }
    case 'confirm-import': {
      el.disabled = true;
      const where = { space: S.state.spaceId, as: S.actingId() };
      let result;
      try { result = await S.api('POST', `/api/spaces/${where.space}/import`, importData); if (where.space === S.state.spaceId) { importData = null; await S.sync(); } }
      catch (err) { result = { error: err.message }; }
      if (where.space === S.state.spaceId) { ui.importResult = result; const box = $('#import-result'); if (box) box.innerHTML = importResultHtml(result); }
      if (result.added?.length) await importPhotoFiles(result.added, where);
      break;
    }
    case 'cancel-import': ui.importResult = null; importData = null; $('#import-result').innerHTML = ''; break;
    case 'undo-import': {
      el.disabled = true;
      try { await S.api('POST', `/api/spaces/${S.state.spaceId}/import/${el.dataset.id}/undo`); ui.importResult = null; await S.sync(); toast('Import undone'); }
      catch (err) { toast(err.message); el.disabled = false; }
      break;
    }
    case 'delete-me': {
      const msg = 'Delete your Heartmap account and data? This signs out every device. Spaces nobody else joined are erased with all their moments and photos. From shared spaces you leave and your comments are deleted; moments you shared stay with the others. This can\'t be undone.';
      if (!confirm(msg) || prompt('Type DELETE to confirm.') !== 'DELETE') break;
      try { await S.deleteMyData(); } catch (err) { toast(err.message); }
      break;
    }
    case 'signout':
      if (confirm(`Sign out of Heartmap on this device? Your moments stay safe; to come back, use ${S.state.apple ? 'Sign in with Apple, or ' : ''}a device code from another device or a sign-in link from someone in your space.`)) S.signOutHere();
      break;
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  const act = el.dataset?.act;
  if (act === 'wall-files') {
    wallFiles([...el.files]);
  } else if (act === 'how') {
    el.form.dataset.how = '1'; // picked by hand: a label no longer changes it
    setHow(el.form, el.value);
  } else if (act === 'setup-rel') {
    const box = $('[data-kid]', el.closest('fieldset'));
    box.hidden = !CHILD_LABELS.includes(el.value);
    $('input', box).checked = el.value === 'Kid';
  } else if (act === 'quiet') {
    try { await S.setQuiet(el.checked); toast(el.checked ? 'Muted' : 'Unmuted'); } catch (err) { el.checked = !el.checked; toast(err.message); }
  } else if (act === 'pick-picture') {
    const file = el.files[0];
    el.value = '';
    if (file) pickPicture(S.state.people[el.dataset.id], file);
  } else if (act === 'pick-photos') {
    formAddFiles([...el.files]);
  } else if (act === 'add-photos') {
    const files = [...el.files];
    el.value = '';
    await addFiles(el.dataset.id, files);
  } else if (act === 'multi' || (el.name === 'sees' && ui.form && (!ui.form.forId || ui.form.kind === 'journal'))) {
    if (el.name === 'sees') ui.form.seesTouched = true;
    rerenderForm();
  } else if (act === 'import-file' && el.files[0]) {
    await previewImport([...el.files]);
    el.value = '';
  } else if (act === 'backup-every' || act === 'backup-keep') {
    B.saveSettings(act === 'backup-every' ? { every: el.value } : { keep: Number(el.value) || 5 });
    if (act === 'backup-every' && el.value !== 'off') { B.watch(refreshBackupCard); await B.backUpIfDue(refreshBackupCard); toast(`Backups on. Find them in ${B.folderLabel()}.`, 4000); }
    refreshBackupCard();
  } else if (act === 'widget-words') {
    W.setWords(el.checked);
    toast(el.checked ? 'Widgets show titles and photos' : 'Widgets show only the countdown and how long ago');
  } else if (act === 'long-distance') {
    try { await S.api('PATCH', `/api/spaces/${S.state.spaceId}`, { long_distance: el.checked }); await S.sync(); toast(el.checked ? 'Long distance is on. See Home.' : 'Long distance is off'); }
    catch (err) { el.checked = !el.checked; toast(err.message); }
  } else if (act === 'lock-bio') {
    const name = bioName() || 'Face ID';
    if (await setBio(el.checked)) { toast(el.checked ? `${name} lock is on` : `${name} lock is off`); lockChanged(); }
    else if (!el.checked) { el.checked = true; toast(`${name} lock is still on.`); }
    else { el.checked = false; toast(bioName() ? `${name} wasn't confirmed, so it's still off.` : `Heartmap can't use ${name}. Allow it in iOS Settings › Heartmap.`, 4000); if (tab === 'us') renderTab(); }
  } else if (act === 'push') {
    try { await setPush(el.checked); toast(el.checked ? 'Notifications on' : 'Notifications off'); }
    catch (err) { el.checked = !el.checked; toast(err.message, 4000); }
  } else if (el.name === 'day' && ui.form && ui.form.kindTouched) {
    readForm();
    const n = $('textarea[name=note]', sheet);
    if (n && ui.form.kind !== 'journal') n.placeholder = notePrompt(ui.form);
  } else if (el.name === 'day' && ui.form && !ui.form.kindTouched) {
    const future = el.value > today();
    if (future && ui.form.kind === 'date') { ui.form.kind = 'plan'; rerenderForm(); }
    else if (!future && ui.form.kind === 'plan') { ui.form.kind = 'date'; rerenderForm(); }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'place-q') { e.preventDefault(); searchPlace(e.target.value); }
  if (e.key === 'Escape' && $('.space-menu')) { $('.space-menu').remove(); $('.space-pill')?.focus(); return; }
  if (e.key === 'Escape' && !sheet.hidden && !$('.viewer')) back();
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  e.preventDefault();
  const kind = form.dataset.form;
  const err = $('.err', form);
  const btn = $('button:not([type=button])', form);
  const d = new FormData(form);
  try {
    if (btn) btn.disabled = true;
    if (await wallSubmit(form, d)) return;
    if (kind === 'moment') await saveForm();
    if (kind === 'recovery') { await S.useRecoveryKey(String(d.get('code') || '')); toast('Unlocked 🔓'); renderTab(); return; }
    if (kind === 'import-unlock') {
      if (!lockedImport) throw new Error('Pick the backup again.');
      await openLockedImport(lockedImport, await B.keyFromRecovery(lockedImport.data, String(d.get('code') || '')));
      return;
    }
    if (kind === 'create') {
      const myName = String(d.get('me') || '').trim();
      const rels = d.getAll('rel');
      const people = d.getAll('other').map((x, i) => ({ name: String(x).trim(), relation: rels[i] || undefined, ...(CHILD_LABELS.includes(rels[i]) && d.has(`kid${i}`) && { kid: true }) })).filter((x) => x.name);
      const names = people.map((x) => x.name);
      const local = d.getAll('profile').map((x) => String(x).trim()).filter(Boolean);
      if (!myName) throw new Error('Your name, please.');
      if (ui.shape !== 'me' && !names.length) throw new Error(ui.shape === 'circle' ? 'Your name and at least two more, please.' : ui.shape === 'family' ? 'Add at least one person in your family.' : 'Both names, please.');
      if (ui.shape === 'circle' && names.length < 2) throw new Error('A circle needs at least two more people. For two, pick “Just us two”.');
      if (!ageOk()) throw new Error(AGE_FIRST);
      const r = await S.createSpace({ ofAge: ageOk(), myName, names: people, local, title: String(d.get('title') || '').trim() || null, family: ui.shape === 'family' });
      ui.shape = 'two'; ui.circleSize = 2; ui.profileSize = 1;
      for (const i of r.invites || []) ui.codes[i.person] = i.code;
      location.hash = names.length ? '#/us' : '#/home';
      const invited = people.filter((x) => !x.kid).map((x) => x.name);
      if (names.length) setTimeout(() => toast(!invited.length ? `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} set up ♥` : invited.length === 1 ? `Now invite ${invited[0]} ♥` : 'Now send each of them their invite ♥', 3500), 300);
    }
    if (kind === 'invite') {
      const code = String(d.get('code') || '').replace(/[^A-Za-z0-9]/g, '');
      await S.peekInvite(code);
      go(`#/join/${code}`);
    }
    if (kind === 'device') { await S.claimLink(String(d.get('code') || '')); location.hash = '#/home'; route(); toast('Signed in ♥'); }
    if (kind === 'comment') {
      const text = String(d.get('body') || '').trim();
      if (!text) return;
      checkWords(text);
      // Cleared first, so the redraw that saving causes doesn't carry the words over as a draft.
      form.reset();
      resetComments();
      await S.saveComment(form.dataset.moment, text, form.dataset.id || undefined, form.dataset.post, form.dataset.parent);
      document.activeElement?.blur();
      renderSheet();
    }
    if (kind === 'note') {
      const text = String(d.get('body') || '').trim();
      if (!text) return;
      const old = form.dataset.id ? S.state.notes[form.dataset.id] : null;
      // Cleared first, so the redraw that saving causes doesn't carry the words over as a draft.
      form.reset();
      ui.editNote = null;
      await S.saveNote({ ...old, id: form.dataset.id || undefined, kind: form.dataset.kind, about: form.dataset.about, label: String(d.get('label') || '').trim() || null, body: text });
      document.activeElement?.blur();
      renderSheet();
      if (!old) toast(form.dataset.kind === 'gift' ? (S.state.people[form.dataset.about]?.parents?.includes(S.state.meId) && S.parentsOf(S.state.people[form.dataset.about]).length > 1 ? 'Tucked away, for the parents only.' : 'Tucked away. Only you can see it.') : 'Saved ♥');
    }
    if (kind === 'lock') {
      if (lockOn() && !(await checkLock(String(d.get('old') || '')))) throw new Error('The current passcode isn\'t right.');
      if (form.dataset.mode === 'off') { clearLock(); toast('App lock is off'); }
      else {
        const code = String(d.get('code') || '');
        if (code.length < 4) throw new Error('Use at least 4 characters.');
        if (code !== d.get('again')) throw new Error('The two don\'t match.');
        await setLock(code); toast('App lock is on');
      }
      W.lockChanged();
      renderTab();
    }
    if (kind === 'add-person') {
      const how = d.get('how'), local = how !== 'phone', name = String(d.get('name') || '').trim();
      const space = S.state.spaceId;
      const r = await S.api('POST', `/api/spaces/${space}/people`, { name, local, ...(how === 'kid' && { kid: true, parents: d.getAll('parent') }), relation: d.get('relation'), birthday: readBirthday(d) });
      form.remove();
      await S.sync();
      if (!local) { const code = (await S.api('POST', `/api/spaces/${space}/invite`, { person: r.id })).code; if (space === S.state.spaceId) ui.codes[r.id] = code; }
      if (tab === 'us') renderTab();
      toast(how === 'kid' ? `${name} is part of your story now ♥` : local ? `${name} can write here now. Tap the name at the top of Home to switch.` : `Now invite ${name} ♥`, 4000);
    }
    if (kind === 'space-names') {
      const name = String(d.get('name') || '').trim();
      if (!name) throw new Error('Give your space a name.');
      await S.nameSpace(name, d.has('nick') ? String(d.get('nick')).trim() : S.nickOf());
      form.remove();
      if (tab === 'us') renderTab();
      toast('Saved ♥');
    }
    if (kind === 'person') {
      const p = S.state.people[form.dataset.id];
      const homeText = String(d.get('home') || '').trim();
      const update = { name: d.get('name'), color: d.get('color'), timezone: d.get('timezone'), ...(d.has('bmonth') && { birthday: readBirthday(d) }) };
      if (d.has('relation')) update.relation = String(d.get('relation') || '').trim() || null;
      if (homeText !== (p.home_name || '')) {
        update.home = null;
        if (homeText) {
          const hit = await S.api('GET', `/api/geo?q=${encodeURIComponent(homeText)}`).then((l) => l[0]).catch(() => null);
          update.home = { name: homeText, lat: hit?.lat ?? null, lng: hit?.lng ?? null };
          if (!hit) toast('Couldn’t find that city on the map; saved the name.', 3500);
        }
      }
      await S.api('PUT', `/api/spaces/${S.state.spaceId}/people/${form.dataset.id}`, update);
      form.remove();
      await S.sync();
      if (tab === 'us') renderTab();
    }
  } catch (ex) {
    if (err) err.textContent = ex.message; else toast(ex.message);
  } finally { if (btn?.isConnected) btn.disabled = false; }
});

// ---------- start ----------

(async () => {
  if ('serviceWorker' in navigator && !globalThis.HeartmapNative) navigator.serviceWorker.register('/sw.js').catch(() => {});
  const forgot = { onForgot: () => { if (confirm('Forgot the passcode? Sign out of Heartmap on this device to reset it. Your moments stay safe; sign back in with Apple (if you linked it), a device code from another device or a sign-in link from someone in your space.')) { clearLock(); kidDone(); S.signOutHere(); } } };
  watchLock(forgot);
  await initBio();
  // Updated while a kid had the phone (apps up to 1.23): only a parent's passcode opens it, once.
  if (withKid()) { await lockScreen({ ...forgot, handBack: true }); kidDone(); } else await lockScreen(forgot);
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'tap') S.openTap(e.data).then(receiveTap); });
  await S.init();
  await resumeApple();
  W.start();
  startInbox();
  if (S.state.token) {
    S.loadMe().then(() => {
      // Apple can give the phone a new address, and permission can be switched off in Settings: check at every start.
      if (nativePush() && S.state.push && S.state.apns) setNativePush(true, false).catch(() => {});
    }).catch(() => {}).finally(() => { route(); S.flush(); if (S.state.spaceId) pollPending(); B.watch(refreshBackupCard); });
    if (S.state.spaceId) route();
  } else route();
})();
