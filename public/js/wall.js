// The wall: a list for each space of posts with photos, comments and reactions, the question of the day, and what happened
// on this day in other years. Each opens on its own. What you haven't opened stands out, the rest is faded or left out.
// Made to have an end: it shows what's new, says when you're caught up, and stops there.
// There are no counts to compare, no list of who has seen what, and answering a question notifies nobody.

import * as S from './store.js';
import { $, esc, linked, icon, today, dayOf, fmtDay, parseDay, plural, toast, buzz, ymd } from './util.js';
import { useComments, commentsCard } from './comments.js';
import { openNotice, spacesText } from './share.js';
import { questionFor, questionText } from './questions.js';
import { ACCEPT, countOf, isTall, picked, playBadge } from './video.js';

const PAGE = 30, PHOTOS = 6;
export const REACTIONS = { '❤️': 'Love', '😂': 'Funny', '🥹': 'Touched', '😮': 'Wow', '👏': 'Well done', '🎉': 'Hooray' };
let h = null; // the pieces app.js shares: avatar, nameOf, photoImg, relTag, when, ago, byStart, go, land, back, redraw
export const useWall = (helpers) => { h = helpers; };

// What's half-written, kept while the screen redraws. `open` is what's open on its own (see `opened`), and `kept` is it too
// once it's being left as new.
const blank = () => ({ text: '', files: [], answer: '', open: null, wasNew: false, kept: null, limit: PAGE, reactFor: null, editing: null, into: [], sharing: null, shareTo: [] });
let ui = blank();
export function resetWall() { ui.files.forEach((f) => URL.revokeObjectURL(f.preview)); ui = blank(); }
export function leaveWall() { ui.limit = PAGE; ui.reactFor = null; }

const kindOf = () => (S.state.space?.family ? 'f' : S.isCircle() ? '' : 'c');
const who = (id) => (id === S.actingId() ? 'You' : h.nameOf(id));

// Words never let onto the wall (slurs, and telling someone to die), kept encoded so they aren't spelled out here.
const BLOCKED = new RegExp(`\\b(${['bmlnZ2Vycz8=', 'bmlnZ2Fz', 'ZmFnZ290cz8=', 'a2lrZXM/', 'c3BpY3M=', 'Y2hpbmtz', 'dHJhbm55cz8=', 'dHJhbm5pZXM=', 'a2lsbCB5b3Vyc2VsZg==', 'a3lz'].map(atob).join('|')})\\b`, 'i');
/** Throws, kindly, if a post or comment has a blocked word. */
export function checkWords(text) { if (BLOCKED.test(text)) throw new Error('That has words that aren’t allowed here. Please change them.'); }

// ---------- reactions, on posts, moments and comments ----------

/** Who reacted with what (names, not numbers), and a way to add yours. `more` goes on the same line. */
export function reactionsHtml(kind, target, more = '') {
  const by = new Map();
  for (const r of S.reactionsOn(target)) by.set(r.emoji, [...(by.get(r.emoji) || []), r.person]);
  const mine = S.reactionsOn(target).find((r) => r.person === S.actingId())?.emoji;
  const names = (ids) => { const l = ids.map(who).sort((a, b) => (b === 'You') - (a === 'You')); return l.length > 3 ? `${l.slice(0, 2).join(', ')} and others` : l.join(', '); };
  const pick = ui.reactFor === target;
  return `<div class="reacts" data-kind="${kind}" data-target="${esc(target)}">
    ${[...by].map(([e, ids]) => `<button class="react" data-act="react" data-e="${e}" aria-pressed="${mine === e}" title="${esc(ids.map(who).join(', '))}" aria-label="${REACTIONS[e] || e}: ${esc(ids.map(who).join(', '))}"><span aria-hidden="true">${e}</span><small>${esc(names(ids))}</small></button>`).join('')}
    <button class="react add" data-act="react-open" aria-expanded="${pick}" aria-label="React">${icon('smile', 18)}${by.size || more ? '' : '<small>React</small>'}</button>${more}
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
  return l.length ? `<div class="post-ph n${Math.min(l.length, 4)} ${l.length === 1 && isTall(l[0]) ? 'tall' : ''}">${l.map((x) => `<button data-act="wall-photo" data-id="${esc(x.id)}" aria-label="${x.video ? 'Play the video' : 'Open the photo'}">${h.photoImg(x, l.length === 1 ? 'f' : size)}${playBadge(x)}</button>`).join('')}</div>` : '';
};
const reportedCard = (kind, x) => (S.reportsOn(x.id) ? `<div class="reported"><p class="small"><b>Someone reported this.</b> Only people who run the space see this.</p>
    <div class="row"><button class="btn danger" data-act="reported-remove" data-kind="${kind}" data-id="${esc(x.id)}">Remove it</button><button class="btn ghost" data-act="reported-keep" data-kind="${kind}" data-id="${esc(x.id)}">Keep it</button></div></div>` : '');

useComments({ reactionsHtml, reportedCard, REACTIONS });

/** Today's question first, then posts and past questions, the ones something last happened on first. `key` is what
 *  store.js knows them by. */
function entries() {
  const days = new Map(), out = [], now = today();
  for (const p of S.posts()) {
    if (p.kind !== 'answer') { out.push({ key: p.id, post: p, at: Math.max(p.created_at, S.commentsOfPost(p.id).at(-1)?.created_at || 0) }); continue; }
    const d = days.get(p.day);
    if (d) d.answers.unshift(p); else days.set(p.day, { key: `q:${p.day}`, day: p.day, at: p.created_at, answers: [p] });
  }
  for (const d of days.values()) if (d.day !== now) out.push(d);
  return [days.get(now) || { key: `q:${now}`, day: now, at: 0, answers: [] }, ...out.sort((a, b) => b.at - a.at)];
}
const newOnes = () => entries().filter((x) => S.newsOn(x.key));
/** The next new thing after the one that's open, going round from the end to the start. */
function nextNew() {
  const all = entries(), i = all.findIndex((x) => x.key === ui.open);
  return [...all.slice(i + 1), ...all.slice(0, Math.max(0, i))].find((x) => S.newsOn(x.key));
}
const hrefOf = (x) => (x.post ? `#/post/${x.post.id}` : `#/question/${x.day}`);

const NEW = '<span class="sr">New. </span>';
/** One line of the wall. Bold with a dot until it's opened; faded with a dot when only a comment on it is new. */
function row(x) {
  const n = S.newsOn(x.key), fresh = n && n.what !== 'comment', look = n ? (fresh ? 'new' : 'new read') : 'read';
  const news = n?.what === 'comment' ? `<b>New comment from ${esc(h.nameOf(n.by))}</b>` : '';
  if (!x.post) {
    const names = x.answers.map((p) => who(p.person_id));
    return `<a class="wrow ${look}" href="${hrefOf(x)}"><span class="grow"><span class="by">${n ? NEW : ''}Question · ${esc(fmtDay(x.day))}</span><span class="tx">${esc(questionText(x.answers[0].q))}</span>
      <span class="mt"><span>${esc(names.length > 3 ? `${names.slice(0, 2).join(', ')} and others` : names.join(', '))} answered</span></span></span></a>`;
  }
  const p = x.post, photos = S.photosOfPost(p.id), comments = S.commentsOfPost(p.id), reported = S.reportsOn(p.id) || comments.some((c) => S.reportsOn(c.id));
  return `<a class="wrow ${look}" href="${hrefOf(x)}" data-post="${esc(p.id)}"><span class="grow"><span class="by">${n ? NEW : ''}${esc(who(p.person_id))}${S.crossed(p) ? ` <span class="cross-tag">${icon('link', 13)}Crosspost</span>` : ''}</span>
      <span class="tx">${p.body ? esc(p.body) : photos.length === 1 ? (photos[0].video ? 'A video' : 'A photo') : countOf(photos)}</span>
      <span class="mt"><span>${icon('clock', 14)}${esc(p.pending ? 'sending' : h.ago(p.created_at))}</span>${news || (comments.length ? `<span aria-label="${plural(comments.length, 'comment')}">${icon('wall', 14)}${comments.length}</span>` : '')}
        ${p.moment_id && S.isShown(S.state.moments[p.moment_id]) ? `<span aria-label="In your story">${icon('heart', 14)}</span>` : ''}${reported ? '<b class="bad">Reported</b>' : ''}${also(p) ? `<span class="also">${also(p).slice(3)}</span>` : ''}</span></span>
    ${photos.length ? `<span class="im">${h.photoImg(photos[0])}${photos.length > 1 ? `<u aria-label="${countOf(photos)}">${photos.length}</u>` : playBadge(photos[0])}</span>` : ''}</a>`;
}
const keptLink = (p) => (S.isShown(S.state.moments[p.moment_id]) ? `<a class="btn quiet" href="#/moment/${esc(p.moment_id)}">${icon('heart', 16)} In your story</a>` : '');
const answerRow = (p) => `<div class="answer">${postHead(p)}${reportedCard('post', p)}<p class="body">${linked(p.body)}</p>${reactionsHtml('post', p.id)}
    <a class="btn quiet more" href="#/post/${esc(p.id)}" aria-label="More about this answer">More</a></div>`;

/** A day's question, on its own. The others' answers to today's stay covered until yours is in. */
export function viewQuestion(day) {
  const now = day === today();
  const answers = S.posts().filter((p) => p.kind === 'answer' && p.day === day).reverse();
  const mine = answers.find((p) => p.person_id === S.actingId());
  const q = questionOf(day, answers), others = answers.filter((p) => p !== mine);
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button></header>
    <div class="card lav question"><p class="eyebrow" style="color:var(--lav-ink)">${now ? 'Question of the day' : esc(fmtDay(day, { weekday: true }))}</p><h2>${esc(q.text)}</h2>
    ${mine || !now ? `${answers.map(answerRow).join('')}${others.length || !now ? '' : '<p class="small muted">You’re the first. The others see your answer once they add theirs.</p>'}`
    : `${others.length ? `<p class="small">${waitingFor(others)}</p>` : ''}
      <form data-form="answer" data-q="${q.id}" data-day="${day}"><textarea name="body" rows="2" maxlength="2000" data-wall="answer" placeholder="Your answer" aria-label="Your answer" required>${esc(ui.answer)}</textarea>
      <button class="btn primary" style="align-self:flex-end;min-height:44px">Answer</button></form>`}</div>${nextBar()}`;
}
/** There's something to show for that day: it's today, or someone answered. */
export const isQuestion = (day) => !S.presenting() && (day === today() || S.posts().some((p) => p.kind === 'answer' && p.day === day));
// Someone who already answered (an app a version apart, or just past midnight) settles which question it is.
const questionOf = (day, answers) => (answers.length ? { id: answers[0].q, text: questionText(answers[0].q) } : questionFor(S.state.spaceId, day, kindOf()));
function waitingFor(others) {
  const names = others.map((p) => h.nameOf(p.person_id));
  return `${esc(names.length > 3 ? `${names.slice(0, 3).join(', ')} and others` : names.join(' and '))} answered. Add yours to see ${others.length === 1 ? 'it' : 'them'}.`;
}
/** Today's question, at the top of the wall: it opens on its own. */
function questionRow(x) {
  const mine = x.answers.some((p) => p.person_id === S.actingId()), others = x.answers.filter((p) => p.person_id !== S.actingId()), n = S.newsOn(x.key);
  return `<a class="wtop question ${mine && !n ? 'read' : ''}" href="${hrefOf(x)}"><span class="grow"><span class="eyebrow">${n ? NEW : ''}Question of the day</span><b>${esc(questionOf(x.day, x.answers).text)}</b>
    ${mine ? '<small>You answered</small>' : others.length ? `<small>${waitingFor(others)}</small>` : ''}</span>${n ? '<i class="news"></i>' : ''}${icon('back', 18, 'style="transform:rotate(180deg)"')}</a>`;
}
/** Moments from this date in other years, with who was there. */
function onThisDay() {
  const t = today();
  const list = S.moments().filter((m) => m.kind !== 'plan' && !m.mine && dayOf(m).slice(5) === t.slice(5) && dayOf(m) < t).sort((a, b) => h.byStart(b, a));
  if (!list.length) return '';
  return list.slice(0, 3).map((m) => {
    const years = parseDay(t).getFullYear() - parseDay(dayOf(m)).getFullYear(), ph = S.photosOf(m.id)[0];
    return `<a class="wtop otd" href="#/moment/${esc(m.id)}">${ph ? `<span class="im">${h.photoImg(ph)}</span>` : ''}
      <span class="grow"><span class="eyebrow">On this day · ${years === 1 ? '1 year' : `${years} years`} ago</span><b>${esc(m.title)}</b>${m.place_name ? `<small>${esc(m.place_name)}</small>` : ''}</span>${icon('back', 18, 'style="transform:rotate(180deg)"')}</a>`;
  }).join('');
}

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
        <p class="small muted">Everyone there will see your words${S.photosOfPost(p.id).length ? ` and ${S.photosOfPost(p.id).some((x) => x.video) ? 'photos and videos' : 'photos'}` : ''}. Comments and reactions stay in each space.</p>${openNotice(to)}
        <div class="row"><button class="btn primary" data-act="post-share-go" data-id="${esc(p.id)}" ${to.length ? '' : 'disabled'}>Post</button><button class="btn quiet" data-act="post-share" data-id="${esc(p.id)}">Cancel</button></div></div>`);
}

/** Writing a post, on its own. */
export function viewWrite() {
  const w = S.state.people[S.actingId()];
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Close">${icon('close', 20)}</button><h2 class="grow">New post</h2></header>
    <form data-form="post" class="card composer"><div class="row" style="align-items:flex-start">${h.avatar(w)}
      <textarea name="body" rows="4" maxlength="2000" data-wall="text" placeholder="Share something with ${esc(S.partner()?.display_name || 'everyone')}" aria-label="Write a post">${esc(ui.text)}</textarea></div>
    ${ui.files.length ? `<div class="photos">${ui.files.map((f) => `<span class="ph" data-file="${f.id}"><img src="${f.preview}" alt="">${playBadge(f)}<button type="button" class="icon-btn" data-act="wall-rm" data-id="${f.id}" aria-label="Remove">${icon('close', 14)}</button></span>`).join('')}</div>` : ''}
    ${intoWalls()}<p class="err" role="alert"></p>
    <div class="row"><label class="btn quiet">${icon('camera', 20)} Photos or videos<input type="file" accept="${ACCEPT}" multiple data-act="wall-files" class="sr"></label><span class="grow"></span>
      <button class="btn primary" style="min-height:44px">Post</button></div></form>`;
}

export function viewWall() {
  const head = (buttons = '') => `<header class="top"><h2 class="grow">Wall</h2><span id="status" class="status"></span>${buttons}${h.mePic()}</header>`;
  if (S.presenting()) return `<section class="page">${head()}<div class="card empty"><p>The wall stays out of view while you’re presenting.</p></div></section>`;
  if (!S.canRead()) return `<section class="page">${head()}<div class="card empty">${icon('lock', 34)}<p>This is a private space, and this device needs the key first. See Home.</p></div></section>`;
  if (!S.hasCompany()) return `<section class="page">${head()}<div class="card empty"><p>The wall is for sharing with others. Add someone in Settings and it opens up.</p><a class="btn primary" href="#/us">Go to Settings</a></div></section>`;
  S.markWallSeen();
  const [q, ...all] = entries(), hide = S.hidesSeen('wall'), fresh = all.filter((x) => S.newsOn(x.key)).length;
  const items = hide ? all.filter((x) => S.newsOn(x.key) || x.post?.pending) : all;
  const more = items.length > ui.limit;
  return `<section class="page wall">${head(`<button class="icon-btn hide-seen" data-act="wall-hide-seen" aria-pressed="${hide}" aria-label="Hide what I’ve seen">${icon(hide ? 'eyeoff' : 'eye', 20)}</button>
      <a class="icon-btn rose" href="#/write" aria-label="Write a post">${icon('plus', 22)}</a>`)}
    ${questionRow(q)}${onThisDay()}
    ${fresh > 2 ? '<button class="btn quiet all-seen" data-act="wall-all-seen">Mark all as seen</button>' : ''}
    ${items.length ? `<div class="wlist">${items.slice(0, ui.limit).map(row).join('')}</div>` : all.length ? '' : '<div class="card empty"><p>Nothing here yet. Say hi, share a photo or video, or answer the question above.</p></div>'}
    ${more ? '<button class="btn ghost" data-act="wall-older" style="align-self:center">Show older posts</button>' : all.length ? `<p class="caught-up" role="status"><span>${!fresh ? 'You’re all caught up' : hide ? 'That’s everything new' : 'That’s everything'}</span></p>` : ''}
    ${hide && all.length > items.length ? '<p class="small muted hidden-seen">Seen posts are hidden. <button class="btn quiet" data-act="wall-hide-seen">Show them</button></p>' : ''}</section>`;
}

/** Something on the wall is on screen on its own (route `name`, `arg`): it's seen, unless it's just being left as new. */
export function opened(name, arg) {
  const p = name === 'post' ? S.state.posts[arg] : null, key = p ? (p.kind === 'answer' ? `q:${p.day}` : p.id) : `q:${arg}`;
  if (ui.kept === key) return;
  if (ui.open !== key) { ui.open = key; ui.wasNew = !!S.newsOn(key); }
  S.markSeen([key]);
}
export function closed() { ui.open = ui.kept = null; }
/** Under something new: on to the next new one, or leave this one for later. */
function nextBar() {
  const next = nextNew();
  if (!next && !ui.wasNew) return '';
  return `<div class="nextbar">${ui.wasNew ? '<button class="btn ghost" data-act="wall-keep">Keep as new</button>' : ''}
    ${next ? '<button class="btn primary" data-act="wall-next">Next new post</button>' : '<p class="small muted">That’s everything new</p>'}</div>`;
}

/** One post, with its comments and everything you can do with it. */
export function viewPost(p) {
  const mine = p.person_id === S.actingId(), runs = S.isAdmin() || S.decidesFor(p.person_id), answer = p.kind === 'answer', name = h.nameOf(p.person_id);
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button></header>
    ${answer ? `<p class="eyebrow">${esc(questionText(p.q))}</p>` : ''}${postHead(p)}${S.crossed(p) ? `<p class="row crossed">${icon('link', 17)}<span>${esc(name)} posted this from another space</span></p>` : ''}${reportedCard('post', p)}
    ${ui.editing === p.id ? `<form data-form="post-edit" data-id="${esc(p.id)}"><textarea name="body" rows="4" maxlength="2000" aria-label="Edit your post">${esc(p.body || '')}</textarea>
      ${mine && S.linksOfPost(p.id).length ? `<fieldset class="f"><legend>Also change it in</legend>${S.linksOfPost(p.id).map((l) => `<label class="switch"><span>${esc(S.spaceName(l.space))}</span><input type="checkbox" name="also" value="${esc(l.space)}" checked></label>`).join('')}</fieldset>` : ''}<p class="err" role="alert"></p>
      <div class="row"><button class="btn primary">Save</button><button type="button" class="btn quiet" data-act="post-edit-cancel">Cancel</button></div></form>`
    : p.body ? `<p class="body" style="font-size:18px">${linked(p.body)}</p>` : ''}
    ${photosHtml(p, 'f')}${reactionsHtml('post', p.id)}
    ${answer ? '' : `<div class="chips">${p.moment_id ? keptLink(p) : `<button class="btn ghost" data-act="post-keep" data-id="${esc(p.id)}">${icon('heart', 18)} Save as a moment</button>`}</div>${otherWallsCard(p)}
    ${commentsCard({ post: p.id })}`}
    <div class="chips">${mine ? `<button class="btn quiet" data-act="post-edit" data-id="${esc(p.id)}">Edit</button>` : ''}
      ${mine || runs ? `<button class="btn quiet" data-act="post-delete" data-id="${esc(p.id)}">Delete</button>` : ''}
      ${mine ? '' : `<button class="btn quiet" data-act="wall-report" data-kind="post" data-id="${esc(p.id)}">Report</button>
      ${p.person_id === S.state.meId ? '' : `<button class="btn quiet" data-act="hide-person" data-id="${esc(p.person_id)}" data-on="1">Hide ${esc(name)}’s posts</button>`}`}</div>${nextBar()}`;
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
    case 'wall-hide-seen': S.setHidesSeen('wall', !S.hidesSeen('wall')); buzz(15); h.redraw(); $('[data-act="wall-hide-seen"]')?.focus({ preventScroll: true }); break;
    case 'wall-all-seen': S.markSeen(newOnes().map((x) => x.key)); h.redraw(); break;
    case 'wall-next': { const x = nextNew(); if (x) h.land(hrefOf(x)); break; }
    case 'wall-keep': ui.kept = ui.open; S.keepAsNew(ui.open); h.back(); break;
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
      h.redraw();
      if (!to) { if (confirm('It’s hidden for you. Nobody else runs this space, so there is no one here to look at it. Is it illegal or dangerous? Choose OK to report it to Heartmap.')) open(CONTACT, '_blank', 'noopener'); }
      else toast('Reported, and hidden for you. If it’s illegal or dangerous, also tell Heartmap: Us, then Help.', 5000);
      break;
    }
    case 'reported-remove': if (confirm('Remove this for everyone?')) { await (el.dataset.kind === 'post' ? S.deletePost(id) : S.deleteComment(id)); h.redraw(); toast('Removed'); } break;
    case 'reported-keep': await S.keepReported(el.dataset.kind, id); toast('Kept'); break;
    case 'hide-person': {
      const on = !!el.dataset.on, name = h.nameOf(id);
      if (on && !confirm(`Hide ${name}'s posts and comments from you, and stop notifications from them in this space? They aren't told. You can undo this on their page, under People in Settings.`)) break;
      await S.hidePerson(id, on);
      h.redraw(); // their open post closes, back to the page it was opened from
      toast(on ? `You won't see ${name}'s posts` : `${name}'s posts are back`);
      break;
    }
    default: return false;
  }
  return true;
}
/** A picked video's still is ready, or it can't be read (`gone`) and leaves. */
function fileShot(x, gone) {
  if (!x) { ui.files = ui.files.filter((f) => f.id !== gone); return h.redraw(); }
  const el = document.querySelector(`.composer [data-file="${x.id}"]`);
  if (el && ui.files.includes(x)) { el.querySelector('img').src = x.preview; el.querySelector('.vid')?.remove(); el.querySelector('img').insertAdjacentHTML('afterend', playBadge(x)); }
}
/** Puts something shared from another app into the post being written, after what's there. */
export function addToPost({ files, text }) {
  const all = [ui.text.trim(), text].filter(Boolean).join('\n');
  if (all.length > 2000) toast('That’s longer than a post can be, so the end is left out.', 4000);
  ui.text = all.slice(0, 2000);
  if (files.length) wallFiles(files);
}
export function wallFiles(files) {
  const room = PHOTOS - ui.files.length;
  if (files.length > room) toast(`A post holds up to ${PHOTOS} photos and videos.`);
  for (const file of files.slice(0, room)) ui.files.push(picked(Math.random().toString(36).slice(2), file, fileShot));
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
    else if (S.hidesSeen('wall')) toast('Posted ♥ Your own posts are with the seen ones, which are hidden.', 4000);
    ui.text = ''; ui.files = []; ui.into = [];
    h.land('#/wall');
    if (bad) toast(`${bad} of them couldn't be read.`, 4000);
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
