// The wall: a feed for each space with posts, photos, comments and reactions, the question of the day, and what happened
// on this day in other years. Made to have an end: it shows what's new, says when you're caught up, and stops there.
// There are no counts to compare, no list of who has seen what, and answering a question notifies nobody.

import * as S from './store.js';
import { $, esc, icon, today, dayOf, fmtDay, parseDay, plural, toast, buzz, ymd } from './util.js';
import { openNotice, spacesText } from './share.js';
import { questionFor, questionText } from './questions.js';

const PAGE = 30, PHOTOS = 6;
export const REACTIONS = { '❤️': 'Love', '😂': 'Funny', '🥹': 'Touched', '😮': 'Wow', '👏': 'Well done', '🎉': 'Hooray' };
let h = null; // the pieces app.js shares: avatar, nameOf, photoImg, relTag, when, byStart, go, redraw
export const useWall = (helpers) => { h = helpers; };

// What's half-written, kept while the screen redraws. `seen` is what had been seen when the wall was opened, so the
// "caught up" line stays where it was while you read.
const blank = () => ({ text: '', files: [], answer: '', seen: null, limit: PAGE, reactFor: null, editing: null, into: [], sharing: null, shareTo: [] });
let ui = blank();
export function resetWall() { ui.files.forEach((f) => URL.revokeObjectURL(f.preview)); ui = blank(); }
/** Leaving the tab: next time, everything seen now is old. */
export function leaveWall() { ui.seen = null; ui.limit = PAGE; ui.reactFor = null; }

const lines = (t) => esc(t).replace(/\n/g, '<br>');
const kindOf = () => (S.state.space?.family ? 'f' : S.isCircle() ? '' : 'c');
const who = (id) => (id === S.actingId() ? 'You' : h.nameOf(id));

// Words never let onto the wall (slurs, and telling someone to die), kept encoded so they aren't spelled out here.
const BLOCKED = new RegExp(`\\b(${['bmlnZ2Vycz8=', 'bmlnZ2Fz', 'ZmFnZ290cz8=', 'a2lrZXM/', 'c3BpY3M=', 'Y2hpbmtz', 'dHJhbm55cz8=', 'dHJhbm5pZXM=', 'a2lsbCB5b3Vyc2VsZg==', 'a3lz'].map(atob).join('|')})\\b`, 'i');
/** Throws, kindly, if a post or comment has a blocked word. */
export function checkWords(text) { if (BLOCKED.test(text)) throw new Error('That has words that aren’t allowed here. Please change them.'); }

// ---------- reactions, on posts and moments ----------

/** Who reacted with what (names, not numbers), and a way to add yours. */
export function reactionsHtml(kind, target) {
  const by = new Map();
  for (const r of S.reactionsOn(target)) by.set(r.emoji, [...(by.get(r.emoji) || []), r.person]);
  const mine = S.reactionsOn(target).find((r) => r.person === S.actingId())?.emoji;
  const names = (ids) => { const l = ids.map(who).sort((a, b) => (b === 'You') - (a === 'You')); return l.length > 3 ? `${l.slice(0, 2).join(', ')} and others` : l.join(', '); };
  const pick = ui.reactFor === target;
  return `<div class="reacts" data-kind="${kind}" data-target="${esc(target)}">
    ${[...by].map(([e, ids]) => `<button class="react" data-act="react" data-e="${e}" aria-pressed="${mine === e}" title="${esc(ids.map(who).join(', '))}" aria-label="${REACTIONS[e] || e}: ${esc(ids.map(who).join(', '))}"><span aria-hidden="true">${e}</span><small>${esc(names(ids))}</small></button>`).join('')}
    <button class="react add" data-act="react-open" aria-expanded="${pick}" aria-label="React">${icon('smile', 18)}${by.size ? '' : '<small>React</small>'}</button>
    ${pick ? `<div class="react-pick" role="group" aria-label="Pick a reaction">${Object.entries(REACTIONS).map(([e, l]) => `<button data-act="react" data-e="${e}" aria-label="${l}" aria-pressed="${mine === e}">${e}</button>`).join('')}</div>` : ''}</div>`;
}

// ---------- the feed ----------

function postHead(p) {
  const a = S.state.people[p.person_id];
  return `<div class="row">${h.avatar(a)}<p class="grow"><b>${esc(who(p.person_id))}</b>${a ? h.relTag(a) : ''}<br><span class="small muted">${esc(h.when(p.created_at))}${p.edited ? ' · edited' : ''}${p.pending ? ' · sending' : ''}${also(p)}</span></p></div>`;
}
// Only you are told where else your post is.
const also = (p) => { const l = S.linksOfPost(p.id); return l.length ? ` · also in ${esc(spacesText(l))}` : ''; };
const photosHtml = (p, size = 't') => {
  const l = S.photosOfPost(p.id);
  return l.length ? `<div class="post-ph n${Math.min(l.length, 4)}">${l.map((x) => `<button data-act="wall-photo" data-id="${esc(x.id)}" aria-label="Open the photo">${h.photoImg(x, l.length === 1 ? 'f' : size)}</button>`).join('')}</div>` : '';
};
const reportedCard = (kind, x) => (S.reportsOn(x.id) ? `<div class="reported"><p class="small"><b>Someone reported this.</b> Only people who run the space see this.</p>
    <div class="row"><button class="btn danger" data-act="reported-remove" data-kind="${kind}" data-id="${esc(x.id)}">Remove it</button><button class="btn ghost" data-act="reported-keep" data-kind="${kind}" data-id="${esc(x.id)}">Keep it</button></div></div>` : '');
function postCard(p) {
  const n = S.commentsOfPost(p.id).length;
  return `<article class="card post" data-post="${esc(p.id)}">${postHead(p)}
    ${reportedCard('post', p)}
    ${p.body ? `<p class="body">${lines(p.body)}</p>` : ''}${photosHtml(p)}
    ${reactionsHtml('post', p.id)}
    <div class="row acts"><a class="btn quiet" href="#/post/${esc(p.id)}">${n ? plural(n, 'comment') : 'Comment'}</a><span class="grow"></span>
      ${p.moment_id ? keptLink(p) : ''}<a class="btn quiet" href="#/post/${esc(p.id)}" aria-label="More about this post">More</a></div></article>`;
}
const keptLink = (p) => (S.isShown(S.state.moments[p.moment_id]) ? `<a class="btn quiet" href="#/moment/${esc(p.moment_id)}">${icon('heart', 16)} In your story</a>` : '');
const answerRow = (p) => `<div class="answer">${postHead(p)}${reportedCard('post', p)}<p class="body">${lines(p.body)}</p>${reactionsHtml('post', p.id)}
    <a class="btn quiet more" href="#/post/${esc(p.id)}" aria-label="More about this answer">More</a></div>`;

/** Today's question. The others' answers stay covered until yours is in. */
function questionCard(all) {
  const day = today();
  const answers = all.filter((p) => p.kind === 'answer' && p.day === day).reverse();
  const mine = answers.find((p) => p.person_id === S.actingId());
  // Someone who already answered (an app a version apart, or just past midnight) settles which question it is.
  const q = answers.length ? { id: answers[0].q, text: questionText(answers[0].q) } : questionFor(S.state.spaceId, day, kindOf());
  const others = answers.filter((p) => p !== mine);
  const names = others.map((p) => h.nameOf(p.person_id));
  return `<div class="card lav question"><p class="eyebrow" style="color:var(--lav-ink)">Question of the day</p><h3>${esc(q.text)}</h3>
    ${mine ? `${answers.map(answerRow).join('')}${others.length ? '' : !mine ? '<p class="small muted">No answers yet.</p>' : '<p class="small muted">You’re the first. The others see your answer once they add theirs.</p>'}`
    : `${others.length ? `<p class="small">${esc(names.length > 3 ? `${names.slice(0, 3).join(', ')} and others` : names.join(' and '))} answered. Add yours to see ${others.length === 1 ? 'it' : 'them'}.</p>` : ''}
      <form data-form="answer" data-q="${q.id}" data-day="${day}"><textarea name="body" rows="2" maxlength="2000" data-wall="answer" placeholder="Your answer" aria-label="Your answer" required>${esc(ui.answer)}</textarea>
      <button class="btn primary" style="align-self:flex-end;min-height:44px">Answer</button></form>`}</div>`;
}
/** Moments from this date in other years, with who was there. */
function onThisDay() {
  const t = today();
  const list = S.moments().filter((m) => m.kind !== 'plan' && !m.mine && dayOf(m).slice(5) === t.slice(5) && dayOf(m) < t).sort((a, b) => h.byStart(b, a));
  if (!list.length) return '';
  return `<div class="card otd"><p class="eyebrow">On this day</p>${list.slice(0, 3).map((m) => {
    const years = parseDay(t).getFullYear() - parseDay(dayOf(m)).getFullYear(), ph = S.photosOf(m.id)[0];
    const there = (m.with || []).map((id) => S.state.people[id]).filter(Boolean);
    return `<a href="#/moment/${esc(m.id)}">${ph ? `<span class="otd-ph">${h.photoImg(ph, 'f')}</span>` : ''}
      <span class="row"><span class="grow"><b>${esc(m.title)}</b><br><span class="small muted">${years === 1 ? '1 year' : `${years} years`} ago${m.place_name ? ` · ${esc(m.place_name)}` : ''}</span></span>
      ${there.length ? h.avatarRow(there, 4) : ''}</span></a>`;
  }).join('')}</div>`;
}
/** Past days' questions, gathered: one card per day, among the posts at the time of its last answer. */
function feed(all) {
  const days = new Map(), out = [];
  for (const p of all) {
    if (p.kind !== 'answer') out.push({ at: p.created_at, post: p });
    else if (p.day !== today()) {
      const d = days.get(p.day);
      if (d) d.answers.unshift(p); else { const x = { at: p.created_at, answers: [p], day: p.day }; days.set(p.day, x); out.push(x); }
    }
  }
  return out.sort((a, b) => b.at - a.at);
}
const pastQuestion = (x) => `<article class="card question"><p class="eyebrow">${esc(fmtDay(x.day, { weekday: true }))}</p><h3>${esc(questionText(x.answers[0].q))}</h3>${x.answers.map(answerRow).join('')}</article>`;

/** Chips for your other walls. `picked` are the ids of the ones chosen. */
const wallChips = (walls, picked, act) => `<div class="chips">${walls.map((s) => `<button type="button" class="chip" data-act="${act}" data-id="${esc(s.id)}" aria-pressed="${picked.includes(s.id)}">${esc(S.spaceName(s.id))}${s.e2e ? ' 🔒' : ''}</button>`).join('')}</div>`;
const flip = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
/** Under a new post: other walls it goes on as well. None is picked to begin with. */
function intoWalls() {
  const walls = S.otherWalls();
  ui.into = ui.into.filter((id) => walls.some((s) => s.id === id));
  return walls.length ? `<fieldset class="f into"><legend>Also post in</legend>${wallChips(walls, ui.into, 'wall-into')}</fieldset>${openNotice(ui.into)}` : '';
}
/** On your own post: where else it is, and putting it on more walls. */
function otherWallsCard(p) {
  if (p.kind !== 'post' || p.person_id !== S.state.meId) return '';
  const links = S.linksOfPost(p.id), walls = S.otherWalls().filter((s) => !links.some((l) => l.space === s.id));
  const ready = walls.length && !p.pending && !S.photosOfPost(p.id).some((x) => x.pending), to = ui.shareTo.filter((id) => walls.some((s) => s.id === id));
  return links.map((l) => `<div class="row">${icon(l.pending ? 'cloud' : 'link', 20)}<span class="grow">${l.pending ? 'On its way to' : 'Also in'} ${esc(S.spaceName(l.space))}</span>${l.pending ? '' : `<button class="btn quiet" data-act="share-open" data-space="${esc(l.space)}" data-post="${esc(l.post)}" style="min-height:28px">Open</button>`}</div>`).join('')
    + (!ready ? '' : ui.sharing !== p.id ? `<button class="btn ghost" data-act="post-share" data-id="${esc(p.id)}">${icon('link', 20)} Post in another space too</button>`
      : `<div class="card"><fieldset class="f"><legend>Also post in</legend>${wallChips(walls, to, 'post-share-to')}</fieldset>
        <p class="small muted">Everyone there will see your words${S.photosOfPost(p.id).length ? ' and photos' : ''}. Comments and reactions stay in each space.</p>${openNotice(to)}
        <div class="row"><button class="btn primary" data-act="post-share-go" data-id="${esc(p.id)}" ${to.length ? '' : 'disabled'}>Post</button><button class="btn quiet" data-act="post-share" data-id="${esc(p.id)}">Cancel</button></div></div>`);
}

function composer() {
  const w = S.state.people[S.actingId()];
  return `<form data-form="post" class="card composer"><div class="row" style="align-items:flex-start">${h.avatar(w)}
      <textarea name="body" rows="2" maxlength="2000" data-wall="text" placeholder="Share something with ${esc(S.partner()?.display_name || 'everyone')}" aria-label="Write a post">${esc(ui.text)}</textarea></div>
    ${ui.files.length ? `<div class="photos">${ui.files.map((f) => `<span class="ph"><img src="${f.preview}" alt=""><button type="button" class="icon-btn" data-act="wall-rm" data-id="${f.id}" aria-label="Remove photo">${icon('close', 14)}</button></span>`).join('')}</div>` : ''}
    ${intoWalls()}<p class="err" role="alert"></p>
    <div class="row"><label class="btn quiet">${icon('camera', 20)} Photos<input type="file" accept="image/*" multiple data-act="wall-files" class="sr"></label><span class="grow"></span>
      <button class="btn primary" style="min-height:44px">Post</button></div></form>`;
}

export function viewWall() {
  const top = '<header class="top"><h2 class="grow">Wall</h2><span id="status" class="status"></span></header>';
  if (S.presenting()) return `<section class="page">${top}<div class="card empty"><p>The wall stays out of view while you’re presenting.</p></div></section>`;
  if (!S.canRead()) return `<section class="page">${top}<div class="card empty">${icon('lock', 34)}<p>This is a private space, and this device needs the key first. See Home.</p></div></section>`;
  if (!S.hasCompany()) return `<section class="page">${top}<div class="card empty"><p>The wall is for sharing with others. Add someone in Us and it opens up.</p><a class="btn primary" href="#/us">Go to Us</a></div></section>`;
  ui.seen ??= S.wallSeen();
  const all = S.posts(), items = feed(all);
  S.markWallSeen();
  const cut = items.findIndex((x) => x.at <= ui.seen), list = items.slice(0, ui.limit);
  const done = '<p class="caught-up" role="status"><span>You’re all caught up</span></p>';
  const html = list.map((x, i) => (i === cut && cut > 0 ? done : '') + (x.post ? postCard(x.post) : pastQuestion(x))).join('');
  const more = items.length > ui.limit;
  return `<section class="page wall">${top}
    ${questionCard(all)}${composer()}${onThisDay()}
    ${html || '<div class="card empty"><p>Nothing here yet. Say hi, share a photo, or answer the question above.</p></div>'}
    ${more ? '<button class="btn ghost" data-act="wall-older" style="align-self:center">Show older posts</button>' : items.length && cut <= 0 ? done : ''}</section>`;
}

/** One post, with its comments and everything you can do with it. */
export function viewPost(p) {
  const mine = p.person_id === S.actingId(), runs = S.isAdmin() || S.decidesFor(p.person_id), answer = p.kind === 'answer', name = h.nameOf(p.person_id);
  const list = answer ? [] : S.commentsOfPost(p.id);
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button></header>
    ${answer ? `<p class="eyebrow">${esc(questionText(p.q))}</p>` : ''}${postHead(p)}${reportedCard('post', p)}
    ${ui.editing === p.id ? `<form data-form="post-edit" data-id="${esc(p.id)}"><textarea name="body" rows="4" maxlength="2000" aria-label="Edit your post">${esc(p.body || '')}</textarea>
      ${mine && S.linksOfPost(p.id).length ? `<fieldset class="f"><legend>Also change it in</legend>${S.linksOfPost(p.id).map((l) => `<label class="switch"><span>${esc(S.spaceName(l.space))}</span><input type="checkbox" name="also" value="${esc(l.space)}" checked></label>`).join('')}</fieldset>` : ''}<p class="err" role="alert"></p>
      <div class="row"><button class="btn primary">Save</button><button type="button" class="btn quiet" data-act="post-edit-cancel">Cancel</button></div></form>`
    : p.body ? `<p class="body" style="font-size:18px">${lines(p.body)}</p>` : ''}
    ${photosHtml(p, 'f')}${reactionsHtml('post', p.id)}
    ${answer ? '' : `<div class="chips">${p.moment_id ? keptLink(p) : `<button class="btn ghost" data-act="post-keep" data-id="${esc(p.id)}">${icon('heart', 18)} Save as a moment</button>`}</div>${otherWallsCard(p)}
    <div class="card"><h3>Comments</h3>
      ${list.map((c) => { const own = c.person_id === S.actingId(); return `<div class="row comment" style="align-items:flex-start">${h.avatar(S.state.people[c.person_id])}
        <div class="grow"><p class="small"><b>${esc(who(c.person_id))}</b> <span class="muted">· ${esc(h.when(c.created_at))}${c.edited ? ' · edited' : ''}${c.pending ? ' · sending' : ''}</span></p>
        <p class="body">${lines(c.body)}</p>${reportedCard('comment', c)}
        ${own || S.isAdmin() || S.decidesFor(c.person_id) ? `<button class="btn quiet" data-act="comment-delete" data-id="${esc(c.id)}" style="min-height:36px">Delete</button>` : ''}${own ? '' : `<button class="btn quiet" data-act="wall-report" data-kind="comment" data-id="${esc(c.id)}" style="min-height:36px">Report</button>`}</div></div>`; }).join('')}
      <form data-form="comment" data-post="${esc(p.id)}" style="gap:8px"><textarea name="body" rows="2" maxlength="2000" placeholder="Say something" aria-label="Write a comment"></textarea>
        <p class="err" role="alert"></p><button class="btn primary" style="align-self:flex-end;min-height:44px">Comment</button></form></div>`}
    <div class="chips">${mine ? `<button class="btn quiet" data-act="post-edit" data-id="${esc(p.id)}">Edit</button>` : ''}
      ${mine || runs ? `<button class="btn quiet" data-act="post-delete" data-id="${esc(p.id)}">Delete</button>` : ''}
      ${mine ? '' : `<button class="btn quiet" data-act="wall-report" data-kind="post" data-id="${esc(p.id)}">Report</button>
      ${p.person_id === S.state.meId ? '' : `<button class="btn quiet" data-act="hide-person" data-id="${esc(p.person_id)}" data-on="1">Hide ${esc(name)}’s posts</button>`}`}</div>`;
}

// ---------- what the buttons do ----------

const CONTACT = 'https://tonysapps.info/contact';
/** Handles a click on the wall (or a reaction anywhere). True if it was one. */
export async function wallAct(act, el) {
  const id = el.dataset.id;
  switch (act) {
    case 'react-open': { const t = el.closest('.reacts').dataset.target; ui.reactFor = ui.reactFor === t ? null : t; h.redraw(); break; }
    case 'react': {
      const box = el.closest('.reacts');
      ui.reactFor = null;
      if (await S.react(box.dataset.kind, box.dataset.target, el.dataset.e)) buzz(15);
      h.redraw();
      break;
    }
    case 'wall-older': ui.limit += PAGE; h.redraw(); break;
    case 'wall-rm': { const i = ui.files.findIndex((f) => f.id === id); if (i >= 0) { URL.revokeObjectURL(ui.files[i].preview); ui.files.splice(i, 1); } h.redraw(); break; }
    case 'wall-photo': { const p = S.state.photos[id], l = S.photosOfPost(p.post_id); h.openViewer(l, Math.max(0, l.findIndex((x) => x.id === id))); break; }
    case 'post-edit': ui.editing = id; h.redraw(); $('form[data-form="post-edit"] textarea')?.focus(); break;
    case 'post-edit-cancel': ui.editing = null; h.redraw(); break;
    case 'post-delete': if (confirm(`Delete this ${S.state.posts[id]?.kind === 'answer' ? 'answer' : 'post, with its comments'}?${S.state.posts[id]?.moment_id ? ' The moment made from it stays.' : ''}`)) {
      const links = S.linksOfPost(id);
      await S.deletePost(id, links.length > 0 && confirm(`It’s also in ${spacesText(links)}. Delete it there too? Cancel leaves it there.`));
      h.go('#/wall'); toast('Deleted');
    } break;
    case 'wall-into': ui.into = flip(ui.into, id); h.redraw(); $(`[data-act="wall-into"][data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); break;
    case 'post-share': ui.sharing = ui.sharing === id ? null : id; ui.shareTo = []; h.redraw(); break;
    case 'post-share-to': ui.shareTo = flip(ui.shareTo, id); h.redraw(); $(`[data-act="post-share-to"][data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); break;
    case 'post-share-go': {
      const to = ui.shareTo;
      el.disabled = true;
      await S.sharePost(id, to);
      ui.sharing = null; ui.shareTo = [];
      buzz(15); h.redraw();
      toast(`On its way to ${spacesText(to.map((space) => ({ space })))} ♥`);
      break;
    }
    case 'post-keep': {
      const p = S.state.posts[id];
      if (!p || p.moment_id) break;
      el.disabled = true;
      const text = p.body || '', first = text.split('\n')[0].trim();
      const mid = await S.keepPost(id, { kind: 'happening', title: first ? (first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first) : `From ${h.nameOf(p.person_id)}`,
        note: text.length > 60 || text.includes('\n') ? text : null, starts_at: ymd(new Date(p.created_at)), with: [p.person_id] });
      h.go(`#/log/${mid}`);
      toast('Saved to your story ♥ Add a place or who was there if you like.', 4000);
      break;
    }
    case 'wall-report': {
      const kind = el.dataset.kind;
      if (!confirm(`Report this ${kind}? You won't see it any more, and whoever runs this space is asked to look at it. They aren't told who reported it.`)) break;
      const to = await S.report(kind, id);
      if (kind === 'post') h.go('#/wall');
      if (!to) { if (confirm('It’s hidden for you. Nobody else runs this space, so there is no one here to look at it. Is it illegal or dangerous? Choose OK to report it to Heartmap.')) open(CONTACT, '_blank', 'noopener'); }
      else toast('Reported, and hidden for you. If it’s illegal or dangerous, also tell Heartmap: Us, then Help.', 5000);
      break;
    }
    case 'reported-remove': if (confirm('Remove this for everyone?')) { await (el.dataset.kind === 'post' ? S.deletePost(id) : S.deleteComment(id)); h.redraw(); toast('Removed'); } break;
    case 'reported-keep': await S.keepReported(el.dataset.kind, id); toast('Kept'); break;
    case 'hide-person': {
      const on = !!el.dataset.on, name = h.nameOf(id);
      if (on && !confirm(`Hide ${name}'s posts and comments from you, and stop notifications from them in this space? They aren't told. You can undo this on their page in Us.`)) break;
      await S.hidePerson(id, on);
      if (location.hash.startsWith('#/post/')) h.go('#/wall'); else h.redraw();
      toast(on ? `You won't see ${name}'s posts` : `${name}'s posts are back`);
      break;
    }
    default: return false;
  }
  return true;
}
export function wallFiles(files) {
  const room = PHOTOS - ui.files.length;
  if (files.length > room) toast(`A post holds up to ${PHOTOS} photos.`);
  for (const file of files.slice(0, room)) ui.files.push({ id: Math.random().toString(36).slice(2), file, preview: URL.createObjectURL(file) });
  h.redraw();
}
document.addEventListener('input', (e) => { const k = e.target.dataset?.wall; if (k) ui[k] = e.target.value; });

/** Handles a form on the wall. True if it was one. */
export async function wallSubmit(form, d) {
  const kind = form.dataset.form, text = String(d.get('body') || '').trim();
  if (!['post', 'answer', 'post-edit'].includes(kind)) return false;
  checkWords(text);
  if (kind === 'post') {
    if (!text && !ui.files.length) return true;
    const files = ui.files;
    const bad = await S.savePost({ body: text, files: files.map((f) => f.file), into: ui.into });
    files.forEach((f) => URL.revokeObjectURL(f.preview));
    if (ui.into.length) toast(`Posted here and in ${spacesText(ui.into.map((space) => ({ space })))} ♥`);
    ui.text = ''; ui.files = []; ui.into = [];
    if (bad) toast(`${plural(bad, 'photo')} couldn't be read.`, 4000);
  } else if (kind === 'answer') {
    if (!text) return true;
    await S.saveAnswer({ body: text, day: form.dataset.day, q: form.dataset.q });
    ui.answer = '';
    buzz(15);
  } else {
    if (!text && !S.photosOfPost(form.dataset.id).length) throw new Error('Write something first.');
    await S.editPost(form.dataset.id, text, d.getAll('also'));
    ui.editing = null;
  }
  document.activeElement?.blur();
  h.redraw();
  return true;
}
