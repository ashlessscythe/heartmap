// Comments, on a moment or a post: replies sit under what they answer, and each comment takes a reaction like a post does.

import * as S from './store.js';
import { $, esc, plural } from './util.js';

/** How many levels are drawn. A reply keeps what it answers however deep it is; past the last level it lines up with the
 *  others there and says whose comment it's to. */
const LEVELS = 3;
let h = null; // the pieces app.js shares: avatar, nameOf, when, redraw; and wall.js: reactionsHtml, reportedCard
export const useComments = (helpers) => { h = { ...h, ...helpers }; };

let ui = { replyTo: null, editing: null };
export function resetComments() { ui = { replyTo: null, editing: null }; }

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
    const mayDelete = own || S.decidesFor(c.person_id) || (on.post && S.isAdmin());
    const acts = `${act('comment-reply', 'Reply', c, `aria-label="Reply to ${esc(own ? 'your comment' : h.nameOf(c.person_id))}"`)}${own ? act('comment-edit', 'Edit', c) : ''}${mayDelete ? act('comment-delete', 'Delete', c) : ''}${on.post && !own ? act('wall-report', 'Report', c, 'data-kind="comment"') : ''}`;
    return `<div class="comment" data-comment="${esc(c.id)}"><div class="row">${h.avatar(S.state.people[c.person_id], level > 1 ? 'sm' : '')}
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

/** Handles a click in the comments. True if it was one. */
export async function commentAct(act, el) {
  const id = el.dataset.id;
  switch (act) {
    case 'comment-reply': ui = { replyTo: ui.replyTo === id ? null : id, editing: null }; h.redraw(); $('form[data-form="comment"][data-parent] textarea')?.focus(); break;
    case 'comment-edit': ui = { replyTo: null, editing: id }; h.redraw(); $('form[data-form="comment"][data-id] textarea')?.focus(); break;
    case 'comment-cancel': resetComments(); h.redraw(); break;
    case 'comment-delete': if (confirm('Delete this comment?')) await S.deleteComment(id); break;
    default: return false;
  }
  return true;
}
// The box keeps the focus until a press on a button here is over. Letting go of it brings back the bar at the bottom of a
// new post, right over the button being pressed, and the press would be lost.
document.addEventListener('mousedown', (e) => { if (e.target.closest('.comments button') && document.activeElement?.matches('.comments textarea')) e.preventDefault(); });
