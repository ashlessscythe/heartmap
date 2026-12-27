// Journal entries: a kind of moment made for writing. Log a moment turns into a blank page (journalForm) with the day
// and who can read it above the words, and photos, place, sticker and people in a bar above the keyboard. They start as
// "Only me" (moments.mine): the server gives those to nobody but whoever wrote them. What's being written is kept on
// this device as you type, so closing the page, a call or a flat battery loses nothing.

import * as S from './store.js';
import { $, esc, icon, sticker, STICKERS, KINDS, fmtDay, fmtTime, isAutoTitle, today } from './util.js';
import { ACCEPT } from './video.js';
import { autoTitle, fromDom, fromPlain, html, plain } from './rich.js';

let h = null; // the pieces app.js shares: sheet, form, readForm, rerender, placeHtml, seesOptions, photosHtml, alsoFields, kindChips, writerButton
export const useJournal = (helpers) => { h = helpers; };

const PROMPTS = [
  'What small thing made today better?', 'What’s on your mind right now?', 'What do you want to remember about today?', 'What surprised you this week?',
  'What are you grateful for, and why?', 'When did you feel most like yourself lately?', 'What has been hard, and what helped?', 'What did someone do that stayed with you?',
  'What are you looking forward to?', 'What would you tell yourself a year ago?', 'What did you learn about someone you love?', 'What do you need more of?',
  'What made you laugh?', 'What are you putting off, and what’s in the way?', 'Where did you feel at peace?', 'What do you wish you’d said?',
];
let prompt = Math.floor(Date.now() / 86400e3) % PROMPTS.length;

/** Switches a form to another kind, with what that kind starts from, as long as nobody chose otherwise. */
export function setKind(f, kind) {
  const from = f.kind;
  f.kind = kind;
  f.panel = null;
  // Only journal entries have formatting. Going to another kind and back brings it back, if the words are the same.
  if (kind === 'journal' && from !== kind) f.note = f.rich && plain(f.rich) === f.note ? f.rich : fromPlain(f.note);
  else if (from === 'journal' && from !== kind) { f.rich = f.note; f.note = plain(f.note); }
  if (f.forId || from === kind) return;
  if (kind === 'journal') {
    if (!f.seesTouched) f.sees = S.actingId() === S.state.meId ? 'me' : 'all';
    if (!f.withTouched) f.with = [];
    if (!f.time && f.day === today()) f.time = f.now = new Date().toTimeString().slice(0, 5);
    pickUpDraft(f);
  } else if (from === 'journal') {
    // Words written for nobody else stay that way until someone says who may see them.
    if (!f.seesTouched && !f.title.trim() && !f.note.trim()) f.sees = 'all';
    if (!f.withTouched) f.with = S.people().map((p) => p.id);
    if (f.now && f.time === f.now) f.time = '';
  }
}

// ---------- what's being written, kept on this device ----------

const draftKey = (f) => `${S.draftsOf(f.space)}${f.as}:${f.forId || 'new'}`;
const KEPT = ['title', 'note', 'day', 'time', 'sticker', 'place', 'with', 'sees', 'discreet', 'seesTouched', 'withTouched'];
const readDraft = (f) => { try { return JSON.parse(localStorage.getItem(draftKey(f))); } catch { return null; } };
export function dropDraft(f) { clearTimeout(timer); timer = null; localStorage.removeItem(draftKey(f)); }

/** Puts a kept draft back into the form. Words typed before Journal was picked are added to it, never written over. */
export function pickUpDraft(f) {
  const d = readDraft(f);
  if (!d || (d.title === f.title && d.note === f.note)) return;
  // Went to another kind and back: what's in the form is the draft, or more of it.
  if (!f.forId && d.note && f.note.includes(d.note)) return;
  const typed = f.forId ? {} : { title: f.title.trim(), note: f.note.trim() };
  for (const k of KEPT) if (k in d) f[k] = d[k];
  if (typed.title && typed.title !== f.title) { if (f.title) f.note = `${typed.title}\n\n${f.note}`; else f.title = typed.title; }
  if (typed.note && typed.note !== f.note) f.note = [f.note, typed.note].filter(Boolean).join('\n\n');
  f.with = f.with.filter((id) => S.state.people[id] && !S.state.people[id].deleted);
  f.restored = true;
}

let timer = null;
/** Keeps what's on the page now. Nothing written keeps nothing. */
export function keepDraft() {
  clearTimeout(timer); timer = null;
  const f = h.form();
  if (f?.kind !== 'journal' || !$('form.journal', h.sheet)) return;
  h.readForm();
  let ok = true;
  if (!f.title.trim() && !f.note.trim()) localStorage.removeItem(draftKey(f));
  else try { localStorage.setItem(draftKey(f), JSON.stringify(Object.fromEntries(KEPT.map((k) => [k, f[k]])))); } catch { ok = false; }
  const el = $('.jbar .st', h.sheet);
  if (el) el.textContent = !ok ? 'Not saved yet' : f.title.trim() || f.note.trim() ? 'Draft saved' : 'Saves as you write';
}
/** Leaving the page: a change from the last moment is kept too. */
export const flushDraft = () => { if (timer) keepDraft(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDraft(); });
addEventListener('pagehide', flushDraft);

// ---------- the page ----------

const whoText = (f) => ({ me: 'Only me', parents: 'Parents only', there: 'Only who was there' })[f.sees] || h.everyone();

export function journalForm(f) {
  const editing = !!f.forId, empty = !f.title.trim() && !f.note.trim();
  const others = f.with.map((id) => S.state.people[id]).filter(Boolean);
  const photos = h.photosHtml();
  const tool = (panel, ic, label, on) => `<button type="button" data-act="j-panel" data-p="${panel}" aria-label="${label}" class="${on ? 'on' : ''}">${icon(ic, 23)}</button>`;
  return `<form data-form="moment" class="journal" novalidate>
    <header class="top"><button type="button" class="icon-btn" data-act="back" aria-label="Close">${icon('close', 20)}</button>
      <h2 class="grow">${editing ? 'Edit entry' : 'Journal'}${S.many() && !S.presenting() ? `<small class="in-space">in ${esc(S.spaceName(S.state.spaceId))}</small>` : ''}</h2>${h.writerButton()}
      <button class="btn primary save" ${empty ? 'disabled' : ''}>Save</button></header>
    <p class="err" id="f-err" role="alert"></p>
    <div class="chips scroll" role="group" aria-label="What kind of moment?">${h.kindChips(f)}</div>
    <div class="jmeta"><button type="button" data-act="j-panel" data-p="when">${icon('calendar', 16)}${esc(`${fmtDay(f.day, { weekday: true })}${f.time ? `, ${fmtTime(f.time)}` : ''}`)}</button>
      <button type="button" data-act="j-panel" data-p="who" aria-label="Who can read it: ${esc(whoText(f))}">${icon(f.sees === 'all' ? 'us' : 'lock', 16)}<span>${esc(whoText(f))}</span></button></div>
    ${f.restored ? '<p class="small muted jback">Picked up where you left off.<button type="button" class="btn quiet" data-act="j-restart">Start over</button></p>' : ''}
    <textarea id="f-title" name="title" class="jtitle" rows="1" maxlength="120" placeholder="Title, if you want one" aria-label="Title" enterkeyhint="next">${esc(f.title)}</textarea>
    <div class="jnote rich" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Your entry" autocapitalize="sentences" data-hint="Start writing…" ${f.note ? '' : 'data-empty'}>${html(f.note)}</div>
    <div class="jnudge" ${empty ? '' : 'hidden'}><button type="button" data-act="j-use" class="grow"><small>Need a place to start?</small><b>${esc(PROMPTS[prompt])}</b></button><button type="button" class="btn quiet" data-act="j-another">Another</button></div>
    ${f.place || f.sticker || others.length ? `<div class="jmeta">
      ${f.place ? `<button type="button" data-act="j-panel" data-p="place">${icon('pin', 16)}<span>${esc(f.place.name)}</span></button>` : ''}
      ${others.length ? `<button type="button" data-act="j-panel" data-p="with">${icon('us', 16)}<span>${esc(others.map((p) => (p.id === S.state.meId ? 'You' : p.display_name)).join(', '))}</span></button>` : ''}
      ${f.sticker ? `<button type="button" data-act="j-panel" data-p="sticker" aria-label="Sticker: ${esc(STICKERS[f.sticker]?.label)}">${sticker(f.sticker, 20)}</button>` : ''}</div>` : ''}
    ${photos}
    ${h.alsoFields(f)}
    ${editing ? `<button type="button" class="btn danger block" data-act="delete" data-id="${esc(f.id)}">${icon('trash', 18)} Delete this entry</button>` : ''}
    <div class="jbar">${formatRow()}<button type="button" data-act="j-aa" aria-label="Formatting" aria-expanded="${aa}" class="aa ${aa ? 'on' : ''}">Aa</button><label aria-label="Add photos or videos">${icon('camera', 23)}<input type="file" accept="${ACCEPT}" multiple data-act="pick-photos" class="sr"></label>
      ${tool('place', 'pin', 'Where', f.place)}${tool('sticker', 'smile', 'Sticker', f.sticker)}${S.people().length > 1 ? tool('with', 'us', 'Who was there', others.length) : ''}
      <span class="st" role="status">${empty ? 'Saves as you write' : editing && !f.restored ? '' : 'Draft saved'}</span></div>
    ${f.panel ? panelHtml(f) : ''}
  </form>`;
}

// ---------- formatting ----------

const AA = 'heartmap-journal-aa';
let aa = localStorage.getItem(AA) === '1'; // the row of buttons is open; it stays as it was left
const FORMATS = {
  b: ['Bold', '<b>B</b>'], i: ['Italic', '<i>I</i>'], u: ['Underline', '<u>U</u>'], s: ['Crossed out', '<s>S</s>'],
  h: ['Heading', '<b class="h">H</b>'], ul: ['List', icon('bullets', 22)], ol: ['Numbered list', icon('numbers', 22)], q: ['Quote', icon('quote', 22)],
};
const formatRow = () => `<div class="jfmt" role="toolbar" aria-label="Formatting" ${aa ? '' : 'hidden'}>${Object.entries(FORMATS).map(([k, [label, face]]) => `<button type="button" data-f="${k}" aria-label="${label}" aria-pressed="false">${face}</button>`).join('')}</div>`;

const editor = () => $('.jnote', h.sheet);
/** The line the cursor is in: a heading, a quote, a list item or a plain one. */
const lineAt = () => { const n = getSelection().anchorNode; return n && editor()?.contains(n) ? (n.nodeType === 1 ? n : n.parentElement).closest('h3, blockquote, li, .jnote > div') : null; };
const run = (cmd, value) => document.execCommand(cmd, false, value);
function format(k) {
  const ed = editor();
  if (!ed) return;
  if (document.activeElement !== ed) ed.focus();
  const at = lineAt(), tag = at?.tagName;
  if (k in INLINE) { if (k !== 'b' || tag !== 'H3') run(INLINE[k]); } else {
    // A line is one thing at a time: a heading in a list is a heading.
    const list = tag === 'LI' ? (at.closest('ol') ? 'ol' : 'ul') : null, was = list || { H3: 'h', BLOCKQUOTE: 'q' }[tag], back = keepPlace();
    if (list && k !== 'ul' && k !== 'ol') run(LISTS[list]);
    if (tag === 'H3' || tag === 'BLOCKQUOTE') { run('formatBlock', 'div'); if (lineAt()?.closest('blockquote')) run('outdent'); }
    if (k === 'ul' || k === 'ol') run(LISTS[k]); else if (was !== k) run('formatBlock', k === 'h' ? 'h3' : 'blockquote');
    back();
  }
  changed(ed);
  marks();
}
/** Changing what a line is can throw the cursor to its start. The words themselves stay, so it goes back to where it was. */
function keepPlace() {
  const { anchorNode: n, anchorOffset: at, isCollapsed } = getSelection(), ed = editor();
  if (!isCollapsed || n?.nodeType !== 3 || !ed.contains(n)) return () => {};
  const texts = () => { const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) out.push(w.currentNode); return out; };
  let left = at;
  for (const t of texts()) { if (t === n) break; left += t.data.length; }
  return () => {
    for (const t of texts()) {
      if (at ? left <= t.data.length : left < t.data.length) { getSelection().collapse(t, left); return; }
      left -= t.data.length;
    }
  };
}
const INLINE = { b: 'bold', i: 'italic', u: 'underline', s: 'strikeThrough' };
const LISTS = { ul: 'insertUnorderedList', ol: 'insertOrderedList' };
const changed = (ed) => ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'format' }));
/** Shows on the buttons what the cursor is in. */
function marks() {
  const row = $('.jfmt', h.sheet), at = row && !row.hidden && lineAt();
  if (!row || row.hidden) return;
  const tag = at?.tagName;
  for (const b of row.children) {
    const k = b.dataset.f;
    const on = k in INLINE ? !!at && !(k === 'b' && tag === 'H3') && document.queryCommandState(INLINE[k])
      : { h: tag === 'H3', q: tag === 'BLOCKQUOTE', ul: tag === 'LI' && !!at.closest('ul'), ol: tag === 'LI' && !!at.closest('ol') }[k];
    b.setAttribute('aria-pressed', String(!!on));
  }
}
/** The line being written stays above the bar and the keyboard: they float over the page. */
function showCaret() {
  const ed = editor(), sel = getSelection();
  if (!ed || document.activeElement !== ed || !sel.rangeCount || !sel.isCollapsed) return;
  const r = sel.getRangeAt(0), box = r.getClientRects()[0] || lineAt()?.getBoundingClientRect();
  if (!box) return;
  const low = $('.jbar', h.sheet).getBoundingClientRect().top - 16, high = $('.journal .top', h.sheet).getBoundingClientRect().bottom + 8;
  if (box.bottom > low) h.sheet.scrollTop += box.bottom - low;
  else if (box.top < high) h.sheet.scrollTop -= high - box.top;
}

/** Goes on writing where the words end. */
function toEnd() {
  const ed = editor();
  if (!ed) return;
  ed.focus();
  getSelection().selectAllChildren(ed);
  getSelection().collapseToEnd();
}

/** What's on the page, as it is saved. */
export const written = () => { const ed = editor(); return ed ? fromDom(ed) : null; };
const wordless = () => !$('.jtitle', h.sheet).value.trim() && !editor().textContent.trim();

function panelHtml(f) {
  const body = {
    when: () => `<h3>When</h3><div class="two"><label class="f">${f.multi ? 'From' : 'Day'}<input type="date" name="day" value="${esc(f.day)}" required></label>
      ${f.multi ? `<label class="f">To<input type="date" name="end" value="${esc(f.end)}" min="${esc(f.day)}"></label>` : `<label class="f">Time (optional)<input type="time" name="time" value="${esc(f.time)}"></label>`}</div>`,
    who: () => `<h3>Who can read it?</h3>${h.seesOptions(f)}
      <p class="small muted">You can share an entry later. Once shared, it may already have been read.</p>
      <label class="switch"><span>Hide when presenting<small class="d" style="display:block;font-weight:600">“Only me” entries always stay out of view then</small></span><input type="checkbox" name="discreet" ${f.discreet ? 'checked' : ''}></label>`,
    place: () => `<h3 id="where-label">Where</h3><div id="place">${h.placeHtml()}</div>`,
    sticker: () => `<h3>Pick a sticker</h3><div class="stickers">${Object.keys(STICKERS).map((s) => `<button type="button" data-act="sticker" data-s="${s}" aria-pressed="${f.sticker === s}">${sticker(s, 24)}</button>`).join('')}</div>`,
    with: () => `<h3>Who was there?</h3><div class="chips">${S.people().map((p) => `<button type="button" class="chip" data-act="with" data-id="${esc(p.id)}" aria-pressed="${f.with.includes(p.id)}"><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.id === S.state.meId ? `${p.display_name} (you)` : p.display_name)}</button>`).join('')}</div>
      ${f.sees === 'me' ? '<p class="small muted">It stays yours alone: they aren’t told.</p>' : ''}`,
  }[f.panel];
  return `<div class="jpanel" data-act="j-close"><div class="box" role="dialog" aria-modal="true">${body()}<button type="button" class="btn primary block" data-act="j-done">Done</button></div></div>`;
}

/** Taps on the page. True when it was one of ours. */
export function journalAct(act, el, e) {
  const f = h.form();
  if (!act?.startsWith('j-') || !f) return false;
  if (act === 'j-aa') {
    aa = !aa;
    if (aa) localStorage.setItem(AA, '1'); else localStorage.removeItem(AA);
    $('.jfmt', h.sheet).hidden = !aa;
    el.classList.toggle('on', aa);
    el.setAttribute('aria-expanded', String(aa));
    marks(); showCaret();
    return true;
  }
  h.readForm();
  if (act === 'j-panel') f.panel = el.dataset.p;
  else if (act === 'j-close') { if (e.target !== el) return true; f.panel = null; } else if (act === 'j-done') f.panel = null;
  else if (act === 'j-another') prompt = (prompt + 1) % PROMPTS.length;
  else if (act === 'j-use') f.title = PROMPTS[prompt];
  else if (act === 'j-restart') {
    if (!confirm(f.forId ? 'Go back to the entry as it was saved?' : 'Throw this draft away and start with a blank page?')) return true;
    dropDraft(f);
    h.restart();
    return true;
  }
  h.rerender();
  if (act === 'j-use') { keepDraft(); toEnd(); } else if (act !== 'j-another') keepDraft();
  return true;
}

/** Pages grow with what's written, where the browser doesn't do that by itself (field-sizing). */
const grows = globalThis.CSS?.supports?.('field-sizing', 'content');
export function fit() {
  if (grows) return;
  const y = h.sheet.scrollTop;
  for (const t of h.sheet.querySelectorAll('.jtitle')) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; }
  h.sheet.scrollTop = y;
}

export function listen(sheet) {
  sheet.addEventListener('input', (e) => {
    if (!e.target.matches('.jtitle, .jnote')) return;
    if (e.target.matches('.jtitle') && e.target.value.includes('\n')) e.target.value = e.target.value.replace(/\s*\n\s*/g, ' '); // pasted
    if (e.target.matches('.jnote')) {
      // Dragged in from another page: keep the words and the formatting an entry can have, nothing else.
      if (e.inputType === 'insertFromDrop') e.target.innerHTML = html(fromDom(e.target));
      e.target.toggleAttribute('data-empty', !e.target.textContent && !$('li, h3, blockquote', e.target));
      showCaret();
    }
    const empty = wordless();
    $('.journal .save', sheet).disabled = empty;
    $('.jnudge', sheet).hidden = !empty;
    $('.jbar .st', sheet).textContent = '';
    fit();
    clearTimeout(timer);
    timer = setTimeout(keepDraft, 400);
  });
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.target.matches('.jtitle')) { e.preventDefault(); toEnd(); }
  });
  // Buttons that would take the cursor out of the words, and with it the keyboard.
  sheet.addEventListener('mousedown', (e) => { if (e.target.closest('.jfmt, .aa')) e.preventDefault(); });
  sheet.addEventListener('click', (e) => { const b = e.target.closest('.jfmt button'); if (b) format(b.dataset.f); });
  sheet.addEventListener('focusin', (e) => {
    if (!e.target.matches('.jnote')) return;
    run('defaultParagraphSeparator', 'div'); run('styleWithCSS', false);
  });
  sheet.addEventListener('keydown', (e) => {
    if (!e.target.matches?.('.jnote') || e.isComposing) return;
    const at = lineAt(), box = /^(H3|BLOCKQUOTE)$/.test(at?.tagName);
    // Enter on an empty quote, or Backspace at its start, goes back to plain writing, as lists do.
    if (box && !at.textContent && (e.key === 'Enter' || e.key === 'Backspace')) { e.preventDefault(); format(at.tagName === 'H3' ? 'h' : 'q'); }
  });
  sheet.addEventListener('paste', (e) => {
    const ed = e.target.closest?.('.jnote'), d = e.clipboardData;
    if (!ed || !d) return;
    const rich = d.getData('text/html'), text = d.getData('text/plain');
    e.preventDefault(); // a copied photo goes in with the camera button
    if (!rich && !text) return;
    // Read apart from the page: nothing in it runs or loads.
    const md = (rich && fromDom(new DOMParser().parseFromString(rich, 'text/html').body, { pasted: true }).trim()) || fromPlain(text.replace(/\r\n?/g, '\n'));
    const out = html(md), one = !md.includes('\n') && /^<div>(.*)<\/div>$/s.exec(out);
    run('insertHTML', one ? one[1] : out);
  });
  document.addEventListener('selectionchange', () => { if (h.form()?.kind === 'journal') marks(); });
  addEventListener('heartmap:keyboard', showCaret);

  // While writing, the kinds make room for the words. They come back a little after, so a tap lands where it was aimed.
  const writing = () => { const j = $('.journal', sheet); if (j) j.classList.toggle('writing', !!document.activeElement?.matches('.jtitle, .jnote')); };
  sheet.addEventListener('focusin', (e) => { if (e.target.matches('.jtitle, .jnote')) writing(); });
  sheet.addEventListener('focusout', () => setTimeout(writing, 300));
  // In a browser the keyboard covers the bar; the iPhone app says how tall it is itself (--kb).
  const vv = globalThis.visualViewport;
  const room = () => document.documentElement.style.setProperty('--vk', `${Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))}px`);
  if (vv) { vv.addEventListener('resize', () => { room(); if (h.form()?.kind === 'journal') showCaret(); }); vv.addEventListener('scroll', room); }
}

/** What a journal entry is saved as: its title, or how it starts. Null when there's nothing to save. */
export const journalTitle = (f) => f.title.trim() || autoTitle(f.note) || null;

/** Reading one back: the words first, then the photos. */
export function journalPage(m, { hero, facts }) {
  const k = KINDS.journal;
  return `<span class="kind-tag" style="background:${k.soft};color:#3A2E39"><span class="dot" style="background:${k.color}"></span>${k.label}</span>
    ${isAutoTitle(m) ? sticker(m.sticker, 34) : `<div class="row"><h2 class="grow" style="font-size:30px;overflow-wrap:anywhere">${esc(m.title)}</h2>${sticker(m.sticker, 34)}</div>`}
    ${facts}
    ${m.note ? `<div class="jread rich">${html(m.note)}</div>` : ''}
    ${m.mine || S.people().length < 2 ? '' : `<p class="small muted">— ${esc(S.state.people[m.written_by]?.display_name || 'Someone')}</p>`}
    ${hero}`;
}
