// Comments, on a moment or a post: replies sit under what they answer, and each comment takes a reaction like a post does.
// Holding one (or a right click, or its dots) opens a menu with everything you can do with it.

import * as S from './store.js';
import { $, esc, icon, plural, toast, buzz } from './util.js';

/** How many levels are drawn. A reply keeps what it answers however deep it is; past the last level it lines up with the
 *  others there and says whose comment it's to. */
const LEVELS = 3;
let h = null; // the pieces app.js shares: avatar, nameOf, when, redraw, refresh; and wall.js: reactionsHtml, reportedCard, REACTIONS
export const useComments = (helpers) => { h = { ...h, ...helpers }; };

const blank = () => ({ replyTo: null, editing: null, selecting: null, react: true });
let ui = blank();
export function resetComments() { closeMenu(); ui = blank(); }
/** Words in a comment are being selected: a redraw would let go of them. */
export const selecting = () => !!ui.selecting;

const who = (id) => (id === S.actingId() ? 'You' : h.nameOf(id));

/** The comments you can see, as a tree: [{ c, gone, to, replies }], oldest first. One that was deleted, or that you hid,
 *  is only there (`gone`) while someone answered it. `to` is the comment a reply past the last level answers. */
export function commentTree(list, all = S.state.comments, levels = LEVELS) {
  const seen = new Set(list.map((c) => c.id)), nodes = new Map(), roots = [];
  const place = (c) => {
    if (nodes.has(c.id)) return nodes.get(c.id);
    const up = c.parent_id && all[c.parent_id] ? place(all[c.parent_id]) : null;
    const last = up?.level === levels, beside = last ? up.beside : up?.replies || roots;
    const node = { c, gone: !seen.has(c.id), level: last ? levels : (up?.level || 0) + 1, to: last ? up : null, replies: [], beside };
    nodes.set(c.id, node);
    beside.push(node);
    return node;
  };
  list.forEach(place);
  const inOrder = (l) => { l.sort((a, b) => a.c.created_at - b.c.created_at); l.forEach((n) => inOrder(n.replies)); return l; };
  return inOrder(roots);
}

/** The comments under a moment or a post, with the boxes to write one. `on` is { moment } or { post }; `react` is off
 *  where there's nobody to react. */
export function commentsCard(on, { react = true, placeholder = 'Say something' } = {}) {
  ui.react = react;
  const list = on.post ? S.commentsOfPost(on.post) : S.commentsOf(on.moment);
  const where = on.post ? `data-post="${esc(on.post)}"` : `data-moment="${esc(on.moment)}"`;
  const form = (attrs, label, body, buttons) => `<form data-form="comment" ${where} ${attrs} style="gap:8px"><textarea name="body" rows="2" maxlength="2000" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">${esc(body)}</textarea>
      <p class="err" role="alert"></p>${buttons}</form>`;
  const small = (name) => `<div class="row"><button class="btn primary" style="min-height:44px">${name}</button><button type="button" class="btn quiet" data-act="comment-cancel">Cancel</button></div>`;
  const act = (name, label, c, more = '') => `<button class="btn quiet" data-act="${name}" data-id="${esc(c.id)}" ${more}>${label}</button>`;
  const one = ({ c, gone, to, level, replies }) => {
    const own = c.person_id === S.actingId(), under = replies.length ? `<div class="replies">${replies.map(one).join('')}</div>` : '';
    if (gone) return `<div class="comment gone"><p class="small muted">${c.deleted ? 'Comment deleted' : 'Comment hidden'}</p></div>${under}`;
    if (ui.editing === c.id) return form(`data-id="${esc(c.id)}"`, 'Edit comment', c.body, small('Save')) + under;
    const whose = own ? 'your' : `${h.nameOf(c.person_id)}’s`;
    const acts = `${act('comment-reply', 'Reply', c, `aria-label="Reply to ${esc(own ? 'your comment' : h.nameOf(c.person_id))}"`)}<button class="btn quiet dots" data-act="comment-menu" data-id="${esc(c.id)}" aria-haspopup="menu" aria-label="More for ${esc(whose)} comment">•••</button>`;
    return `<div class="comment${ui.selecting === c.id ? ' selecting' : ''}${menu?.id === c.id ? ' held' : ''}" data-comment="${esc(c.id)}"><div class="row">${h.avatar(S.state.people[c.person_id], level > 1 ? 'sm' : '')}
        <p class="small grow"><b>${esc(who(c.person_id))}</b>${to && !to.gone ? ` <span class="muted">to ${esc(to.c.person_id === S.actingId() ? 'you' : h.nameOf(to.c.person_id))}</span>` : ''} <span class="muted">· ${esc(h.when(c.created_at))}${c.edited ? ' · edited' : ''}${c.pending ? ' · sending' : ''}</span></p></div>
      <p class="body">${esc(c.body).replace(/\n/g, '<br>')}</p>${on.post ? h.reportedCard('comment', c) : ''}
      ${react ? h.reactionsHtml('comment', c.id, acts) : `<div class="reacts">${acts}</div>`}
      ${ui.replyTo === c.id ? form(`data-parent="${esc(c.id)}"`, `Reply to ${own ? 'your comment' : h.nameOf(c.person_id)}`, '', small('Reply')) : ''}</div>${under}`;
  };
  return `<div class="card comments"><h3>Comments${list.length ? ` <span class="small muted" aria-label="${plural(list.length, 'comment')}">· ${list.length}</span>` : ''}</h3>
    ${commentTree(list).map(one).join('')}
    ${form('', 'Write a comment', '', '<button class="btn primary" style="align-self:flex-end;min-height:44px">Comment</button>')}</div>`;
}

/** What's half-written in the comment boxes, by which box it is; and putting it back after a redraw. */
const boxes = (root) => [...root.querySelectorAll('form[data-form="comment"]')].map((f) => [`${f.dataset.post || f.dataset.moment}:${f.dataset.id || ''}:${f.dataset.parent || ''}`, f.elements.body]);
export const commentDrafts = (root) => new Map(boxes(root).filter(([, t]) => t.value !== t.defaultValue).map(([k, t]) => [k, t.value]));
export function restoreDrafts(root, drafts) { for (const [k, t] of boxes(root)) if (drafts.has(k)) t.value = drafts.get(k); }

// ---------- the menu ----------

let menu = null; // { el, id, from }: whose comment it is; from is the button that opened it, to go back to
function closeMenu(back = false) {
  if (!menu) return;
  const { el, from } = menu;
  menu = null;
  el.remove();
  document.querySelector('.comment.held')?.classList.remove('held');
  if (back) from?.focus({ preventScroll: true });
}
/** Opens the menu of a comment next to a point on the screen. */
function openMenu(id, x, y, from = null) {
  closeMenu();
  const c = S.state.comments[id];
  if (!c || c.deleted) return;
  const own = c.person_id === S.actingId(), mine = S.reactionsOn(id).find((r) => r.person === S.actingId())?.emoji;
  const item = (act, name, label, more = '') => `<button role="menuitem" data-act="${act}" data-id="${esc(id)}" ${more}>${name ? icon(name, 20) : ''}${label}</button>`;
  const el = document.createElement('div');
  el.className = 'comment-menu';
  el.innerHTML = `<div class="box" role="menu" aria-label="Comment">
    ${ui.react ? `<div class="reacts" data-kind="comment" data-target="${esc(id)}"><div class="react-pick" role="group" aria-label="React">${Object.entries(h.REACTIONS).map(([e, l]) => `<button data-act="react" data-e="${e}" aria-label="${l}" aria-pressed="${mine === e}">${e}</button>`).join('')}</div></div>` : ''}
    ${item('comment-reply', 'reply', 'Reply')}${item('comment-copy', 'copy', 'Copy')}${item('comment-select', 'select', 'Select text')}
    ${own ? item('comment-edit', 'pencil', 'Edit') : ''}${c.post_id && !own ? item('wall-report', 'flag', 'Report', 'data-kind="comment"') : ''}
    ${own || S.decidesFor(c.person_id) || (c.post_id && S.isAdmin()) ? item('comment-delete', 'bin', 'Delete', 'class="bad"') : ''}</div>`;
  if (document.activeElement?.matches('textarea')) document.activeElement.blur(); // the keyboard goes, and there's room
  document.body.append(el);
  menu = { el, id, from };
  $(`.comment[data-comment="${CSS.escape(id)}"]`)?.classList.add('held');
  const box = el.firstElementChild, gap = 12, { offsetWidth: w, offsetHeight: t } = box;
  box.style.left = `${Math.max(gap, Math.min(x, innerWidth - w - gap))}px`;
  box.style.top = `${Math.max(gap, y + gap + t < innerHeight - gap ? y + gap : Math.min(y - gap, innerHeight - gap) - t)}px`;
  // Whatever was picked is handled by the app's own click handler, on its way up from here.
  el.addEventListener('click', () => closeMenu());
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); closeMenu(); });
  if (from) box.querySelector('button').focus({ preventScroll: true });
}
document.addEventListener('keydown', (e) => {
  if (!menu || !['Escape', 'Tab', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.key === 'Escape') return closeMenu(true);
  const l = [...menu.el.querySelectorAll('button')], up = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
  l[(l.indexOf(document.activeElement) + (up ? -1 : 1) + l.length) % l.length].focus();
}, true);

/** The comment held or right-clicked, if it wasn't on something with a use of its own. */
const heldAt = (e) => { const c = e.target.closest?.('.comment[data-comment]'); return c && !c.classList.contains('selecting') && !e.target.closest('button, a, form') ? c.dataset.comment : null; };
let hold = null; // { t, x, y, opened }
const letGo = () => { if (hold) clearTimeout(hold.t); };
document.addEventListener('pointerdown', (e) => {
  letGo(); hold = null;
  // Touching anywhere else is the end of selecting.
  if (ui.selecting && !e.target.closest?.('.comment.selecting > .body')) endSelecting();
  const id = e.pointerType !== 'mouse' && e.isPrimary && heldAt(e);
  if (!id) return;
  const mine = hold = { x: e.clientX, y: e.clientY, opened: false };
  mine.t = setTimeout(() => { mine.opened = true; buzz(20); openMenu(id, mine.x, mine.y); }, 450);
});
document.addEventListener('pointermove', (e) => { if (hold && !hold.opened && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) letGo(); });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, letGo);
// The finger that opened the menu does nothing else: no drag of the page, and no tap when it lifts.
document.addEventListener('touchmove', (e) => { if (hold?.opened) e.stopPropagation(); }, { capture: true, passive: true });
document.addEventListener('touchend', (e) => { if (hold?.opened) { e.preventDefault(); hold = null; } }, { capture: true, passive: false });
document.addEventListener('contextmenu', (e) => {
  const id = heldAt(e);
  if (!id) return;
  e.preventDefault(); // Android sends this for a hold too
  if (!menu) { letGo(); if (hold) hold.opened = true; openMenu(id, e.clientX, e.clientY); }
});

/** Lets a comment's words be selected, all of them to begin with. */
function select(id) {
  ui.selecting = id;
  const el = $(`.comment[data-comment="${CSS.escape(id)}"]`);
  if (!el) { ui.selecting = null; return; }
  el.classList.add('selecting');
  getSelection().selectAllChildren(el.querySelector('.body'));
}
function endSelecting() {
  ui.selecting = null;
  document.querySelector('.comment.selecting')?.classList.remove('selecting');
  getSelection()?.removeAllRanges();
  setTimeout(() => h.refresh(), 400); // what came in meanwhile, after this tap has done its work
}

/** Handles a click in the comments. True if it was one. */
export async function commentAct(act, el) {
  const id = el.dataset.id;
  switch (act) {
    case 'comment-menu': { const r = el.getBoundingClientRect(); openMenu(id, r.left, r.bottom, el); break; }
    case 'comment-copy': {
      const text = S.state.comments[id]?.body || '';
      try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { prompt('Copy this comment', text); }
      break;
    }
    case 'comment-select': select(id); break;
    case 'comment-reply': ui = { ...blank(), replyTo: ui.replyTo === id ? null : id }; h.redraw(); $('form[data-form="comment"][data-parent] textarea')?.focus(); break;
    case 'comment-edit': ui = { ...blank(), editing: id }; h.redraw(); $('form[data-form="comment"][data-id] textarea')?.focus(); break;
    case 'comment-cancel': resetComments(); h.redraw(); break;
    case 'comment-delete': if (confirm('Delete this comment?')) await S.deleteComment(id); break;
    default: return false;
  }
  return true;
}
// The box keeps the focus until a press on a button here is over. Letting go of it brings back the bar at the bottom of a
// new post, right over the button being pressed, and the press would be lost.
document.addEventListener('mousedown', (e) => { if (e.target.closest('.comments button') && document.activeElement?.matches('.comments textarea')) e.preventDefault(); });
