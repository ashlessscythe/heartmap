// Quick taps: the buttons under Send a tap. Everyone has their own list in each space, the usual four until they
// change it. Here are the buttons on Home, the list (#/taps) with its order and ideas, and the page for one (#/tap/<n>).

import * as S from './store.js';
import { $, $$, esc, icon, toast, buzz } from './util.js';
import { checkWords } from './wall.js';

export const MAX = 12;
const LABEL = 24, LINE = 60, ICON = 16; // the server cuts at the same lengths (src/worker.js)

/** The ones the app comes with. `say` names the words the server has for them, so every app version can show them. */
const USUAL = [
  { say: 'miss', icon: '💌', label: 'Miss you', line: 'misses you' },
  { say: 'hug', icon: '🤗', label: 'Big hug', line: 'sends a big hug' },
  { say: 'morning', icon: '☀️', label: 'Good morning', line: 'says good morning' },
  { say: 'night', icon: '🌙', label: 'Goodnight', line: 'says goodnight' },
];
const IDEAS = [
  ...USUAL,
  { icon: '📞', label: 'Call me', line: 'would love a call' },
  { icon: '🏠', label: 'Heading home', line: 'is heading home' },
  { icon: '🍲', label: 'Dinner’s ready', line: 'says dinner’s ready' },
  { icon: '🌮', label: 'Tacos?', line: 'wants tacos' },
  { icon: '☕', label: 'Coffee?', line: 'wants to get coffee' },
  { icon: '🍀', label: 'Good luck', line: 'wishes you good luck' },
];
const PICKS = ['❤️', '😘', '🥰', '🤗', '😂', '🥺', '💌', '🌹', '🌙', '☀️', '☕', '🌮', '🍕', '🍲', '🏠', '🚗', '📞', '🍀', '🎉', '👀'];

let h = null; // the pieces app.js shares: sheet, go, back, land, sendTap, redraw
export const useTaps = (helpers) => { h = helpers; listen(h.sheet); };

const list = () => S.state.taps?.list || USUAL;
/** The picture for a tap: an emoji, or a heart. `t` is a tap on its way here ({ say, icon }) or one from a list. */
export function tapArt(t, size) {
  const pic = t.icon || USUAL.find((u) => u.say === t.say)?.icon;
  return pic ? `<span class="tap-art" style="font-size:${Math.round((size * 0.8) / (pic.length > 8 ? 2 : 1))}px" aria-hidden="true">${esc(pic)}</span>` : icon('heart', size, 'fill="currentColor"');
}

/** On Home. While presenting, the usual ones: your own words aren't for whoever is looking at your phone. */
export function quickChips() {
  const hide = S.presenting();
  return `<div class="chips quick" role="group" aria-label="Quick taps">${(hide ? USUAL : list()).map((t, i) =>
    `<button class="chip" data-act="quick" data-i="${i}">${tapArt(t, 20)}${esc(t.label)}</button>`).join('')}${hide ? '' : `<a class="chip edit" href="#/taps">${icon('pencil', 14)}Edit</a>`}</div>`;
}
/** In Us. */
export function tapsCard() {
  if (!S.others().length || S.presenting()) return '';
  return `<div class="card"><h3>Quick taps</h3>
    <p class="small muted">The buttons under Send a tap${S.many() ? ` in ${esc(S.spaceName())}` : ''}. Only you see your list.</p>
    <div class="tap-row" aria-hidden="true">${list().map((t) => `<span class="tap-pic">${tapArt(t, 26)}</span>`).join('')}</div>
    <a class="btn ghost" href="#/taps">Change my quick taps</a></div>`;
}

// ---------- the list ----------

const me = () => S.state.people[S.state.meId]?.display_name || 'You';
const pic = (t) => `<span class="tap-pic">${tapArt(t, 28)}</span>`;
export function viewTaps() {
  const now = list(), full = now.length >= MAX;
  const ideas = IDEAS.filter((x) => !now.some((t) => t.line === x.line || t.label === x.label));
  const others = S.state.spaces.filter((s) => s.id !== S.state.spaceId), same = !!S.state.taps?.same;
  const open = S.isPrivate() ? others.filter((s) => !s.e2e).map((s) => esc(S.spaceName(s.id))) : [];
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button><h2 class="grow">Your quick taps</h2></header>
    <p class="small muted">${S.many() ? `For <b>${esc(S.spaceName())}</b>. ` : ''}Only you see this list, and it’s on all your devices.</p>
    <div class="card tap-list" id="tap-list">${now.map((t, i) => `<div class="tap-line" data-n="${i}"><a class="item" href="#/tap/${i}">${pic(t)}<span class="grow"><span class="t">${esc(t.label)}</span><span class="d">“${esc(me())} ${esc(t.line)}”</span></span></a>
      ${now.length > 1 ? `<button class="grip" aria-label="Move ${esc(t.label)}. Arrow keys move it up and down.">${icon('grip', 20)}</button>` : ''}</div>`).join('')}
      ${full ? `<p class="small muted">That’s ${MAX}, as many as fit. Delete one to add another.</p>` : `<a class="item add" href="#/tap/new"><span class="tap-pic new">${icon('plus', 20)}</span><span class="t">Add a tap</span></a>`}</div>
    ${ideas.length && !full ? `<h3>Ideas</h3><div class="chips ideas">${ideas.map((t) => `<button class="chip edit" data-act="tap-idea" data-i="${IDEAS.indexOf(t)}" aria-label="Add ${esc(t.label)}">+ ${tapArt(t, 20)}${esc(t.label)}</button>`).join('')}</div>` : ''}
    ${others.length ? `<div class="card"><label class="switch"><span>Same taps in my other spaces<small class="d" style="display:block;font-weight:600">${same ? 'A change here changes them everywhere' : `Turning this on replaces your list in ${esc(others.length > 2 ? `${others.length} other spaces` : others.map((s) => S.spaceName(s.id)).join(' and '))}`}${open.length ? `. This space is Private and ${open.join(', ')} ${open.length > 1 ? 'aren’t' : 'isn’t'}, so the copy there isn’t end-to-end encrypted` : ''}</small></span><input type="checkbox" data-tap-same ${same ? 'checked' : ''}></label></div>` : ''}
    ${S.state.taps ? '<button class="btn quiet" data-act="tap-usual" style="align-self:center">Back to the first four</button>' : ''}`;
}

/** Saves a new list, one change after the other. */
let saving = Promise.resolve();
function save(next, same = !!S.state.taps?.same) {
  const run = saving.then(async () => {
    const missed = await S.saveTaps(next && { same, list: next });
    if (missed.length) toast(`Couldn’t change them in ${missed.join(', ')}.`, 4000);
  });
  saving = run.catch(() => {});
  return run;
}

// ---------- one tap ----------

let draft = null; // { i, icon, label, line }, i null for a new one
export function startTap(arg) {
  const t = arg === 'new' ? null : list()[Number(arg)];
  draft = t ? { i: Number(arg), was: t, icon: t.icon || '', label: t.label, line: t.line } : { i: null, icon: '❤️', label: '', line: '' };
}
export function resetTaps() { draft = null; drag = null; }

const words = () => draft.line.trim() || (draft.label.trim() ? `says ${draft.label.trim()}` : '…');
function preview() {
  const hidden = S.isPrivate() && !kept();
  return `<div class="tap-note">${tapArt(draft, 34)}<span><b>${esc(me())} ${hidden ? 'sent you a tap' : `${esc(words())}${kept() ? '' : ` ${esc(draft.icon)}`}`}</b><small>${hidden ? 'Open Heartmap to see it.' : 'Tap to send one back.'}</small></span></div>
    ${hidden ? `<p class="small muted">This space is Private, so a notification only says that you sent a tap. Once the app is open it says “${esc(me())} ${esc(words())}”.</p>` : ''}`;
}
/** Still one the app comes with: its picture and words weren't changed (the name on the button is yours either way). */
const kept = () => !!draft.was?.say && draft.icon === draft.was.icon && draft.line.trim() === draft.was.line;
export function viewTap() {
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button><h2 class="grow">${draft.i == null ? 'New tap' : 'Edit tap'}</h2></header>
    <fieldset class="f"><legend>Picture</legend><div class="tap-picks">${PICKS.map((p) => `<button type="button" class="tap-pic" data-act="tap-pick" data-p="${p}" aria-pressed="${p === draft.icon}" aria-label="${p}">${p}</button>`).join('')}</div>
      <label class="f">Or any emoji<input type="text" data-tap="icon" value="${esc(PICKS.includes(draft.icon) ? '' : draft.icon)}" maxlength="${ICON}" autocomplete="off" placeholder="From your keyboard"></label></fieldset>
    <label class="f">On the button<input type="text" data-tap="label" value="${esc(draft.label)}" maxlength="${LABEL}" autocomplete="off" placeholder="Tacos?"></label>
    <label class="f">What they read<span class="tap-says"><b>${esc(me())}</b><input type="text" data-tap="line" value="${esc(draft.line)}" maxlength="${LINE}" autocomplete="off" autocapitalize="none" placeholder="wants tacos"></span></label>
    <h3>How it arrives</h3><div class="card" id="tap-preview" aria-live="polite">${preview()}</div>
    <p class="err" role="alert"></p>
    <button class="btn primary block" data-act="tap-save">Save</button>
    ${draft.i == null ? '' : '<button class="btn danger block" data-act="tap-delete">Delete this tap</button>'}`;
}
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
async function saveTap() {
  const label = draft.label.trim(), line = draft.line.trim() || `says ${label}`.slice(0, LINE);
  if (!label) { $('[data-tap="label"]', h.sheet).focus(); throw new Error('Give it a few words for the button.'); }
  if (draft.icon && (!EMOJI.test(draft.icon) || /\p{L}/u.test(draft.icon))) throw new Error('The picture has to be an emoji.');
  checkWords(`${label} ${line}`);
  const t = { icon: draft.icon || '❤️', label, line, ...(kept() && { say: draft.was.say }) };
  const next = [...list()], i = draft.i == null ? next.length : next.indexOf(draft.was) >= 0 ? next.indexOf(draft.was) : draft.i;
  next[Math.min(i, next.length)] = t;
  await save(next.slice(0, MAX));
}
const leave = () => { if (history.length > 1) h.back(); else h.land('#/taps'); };

export async function tapsAct(act, el) {
  if (act === 'quick') { h.sendTap((S.presenting() ? USUAL : list())[Number(el.dataset.i)]); return true; }
  if (act === 'tap-idea') {
    el.disabled = true;
    const t = IDEAS[Number(el.dataset.i)];
    await save([...list(), t]);
    toast(`Added “${t.label}”`);
  } else if (act === 'tap-usual') {
    if (!confirm('Put back the four quick taps Heartmap comes with? The ones you made here go.')) return true;
    el.disabled = true;
    await save(S.state.taps?.same ? USUAL : null);
  } else if (act === 'tap-pick') {
    draft.icon = el.dataset.p;
    $('[data-tap="icon"]', h.sheet).value = '';
    show();
  } else if (act === 'tap-save') {
    const err = $('.err', h.sheet);
    err.textContent = ''; el.disabled = true;
    try { await saveTap(); leave(); } catch (e) { err.textContent = e.message; } finally { el.disabled = false; }
  } else if (act === 'tap-delete') {
    if (list().length < 2) { toast('Keep at least one.'); return true; }
    el.disabled = true;
    await save(list().filter((t, i) => (list().includes(draft.was) ? t !== draft.was : i !== draft.i)));
    leave();
  } else return false;
  return true;
}
function show() {
  $('.err', h.sheet).textContent = '';
  for (const b of $$('.tap-picks button', h.sheet)) b.setAttribute('aria-pressed', String(b.dataset.p === draft.icon));
  $('#tap-preview', h.sheet).innerHTML = preview();
}

// ---------- typing, the switch, and the order: drag the lines at the end of a row, or use the arrow keys ----------

let drag = null;
export const sorting = () => !!drag;
function listen(sheet) {
  sheet.addEventListener('input', (e) => {
    const f = e.target.dataset?.tap;
    if (!f || !draft) return;
    draft[f] = e.target.value;
    if (f === 'icon') draft.icon = draft.icon.trim();
    show();
  });
  sheet.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-tap-same]')) return;
    e.target.disabled = true;
    try { await save(list(), e.target.checked); toast(e.target.checked ? 'The same in all your spaces now' : 'Each space keeps its own from here on'); } catch (err) { toast(err.message); }
    if (e.target.isConnected) h.redraw();
  });
  const rows = () => $$('.tap-line', sheet);
  const reorder = async (order) => {
    const was = list();
    try { await save(order.map((i) => was[i])); } catch (err) { toast(err.message); h.redraw(); }
  };
  const drop = (ok) => {
    if (!drag) return;
    const { el, moved } = drag;
    el.classList.remove('lifted'); el.style.transform = '';
    drag = null;
    if (ok && moved) reorder(rows().map((r) => Number(r.dataset.n))); else if (moved) h.redraw();
  };
  sheet.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.grip');
    if (!grip || e.button > 0) return;
    drag = { el: grip.closest('.tap-line'), y: e.clientY, moved: false };
    grip.setPointerCapture(e.pointerId);
    drag.el.classList.add('lifted');
    buzz(15);
  });
  sheet.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { el } = drag, all = rows(), i = all.indexOf(el), dy = e.clientY - drag.y;
    const to = dy < 0 ? all[i - 1] : all[i + 1];
    if (to && Math.abs(dy) > to.offsetHeight / 2) {
      const before = el.offsetTop;
      to.parentNode.insertBefore(el, dy < 0 ? to : to.nextSibling);
      drag.y += el.offsetTop - before;
      drag.moved = true;
    }
    el.style.transform = `translateY(${e.clientY - drag.y}px)`;
  });
  sheet.addEventListener('pointerup', () => drop(true));
  sheet.addEventListener('pointercancel', () => drop(false));
  sheet.addEventListener('keydown', async (e) => {
    const line = e.target.closest?.('.grip')?.closest('.tap-line'), step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!line || !step) return;
    e.preventDefault();
    const order = rows().map((r) => Number(r.dataset.n)), i = rows().indexOf(line), j = i + step;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    await reorder(order);
    $$('.grip', sheet)[j]?.focus();
  });
}
