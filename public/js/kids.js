// Kids and their parents: the switches parents set for each kid and the list the kid sees, asking a parent and
// answering, and handing this phone to a kid and taking it back. What a kid gets to see or do is decided by the
// server (src/kids.js there); these screens only leave out what it would refuse.

import * as S from './store.js';
import { $, esc, icon, toast, plural } from './util.js';
import { canHandOver, setKidLock, lockScreen, lockOn } from './lock.js';

/** Each switch: what it's called, and what to know about it. */
const WHAT = {
  wall: ['See the wall'],
  post: ['Post on the wall and answer questions', 'Needs the wall'],
  log: ['Log moments and add photos'],
  comment: ['Comment, react and send taps'],
  map: ['See the map and places'],
  edit: ['Change other people’s moments', 'They can always edit their own'],
  delete: ['Delete moments and photos', 'If off, a parent gets asked first'],
};
const PHONE_AGE = 13;

let h = null; // the pieces app.js shares: avatar, inviteHtml, redraw, go, signOut
export const useKids = (helpers) => { h = helpers; };

/** "Sam", "you and Sam", "Ana, Bo and Sam". */
export const names = (list, you = 'you') => {
  const n = list.map((p) => (p.id === S.state.meId ? you : p.display_name)).sort((a, b) => (b === you) - (a === you));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
};
const cap = (t) => t[0].toUpperCase() + t.slice(1);
/** Who answers for a kid: their parents, or whoever runs the space while none of them has joined. */
const parentNames = (kid) => names(S.parentsOf(kid)) || 'a parent';

function ageOf(p) {
  if (!p.birthday || !p.birth_year) return null;
  const t = new Date(), md = `${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  return t.getFullYear() - p.birth_year - (md < p.birthday ? 1 : 0);
}

// ---------- a kid's page, for their parents ----------

export const kidLine = (p) => (p.joined && !p.local ? 'Kid, on their own phone' : 'Kid, on a parent’s phone');

/** At the top of a kid's page, for a parent with the phone the kid uses. */
export function handCard(p) {
  if (!p.kid || p.joined || !S.decidesFor(p.id)) return '';
  const name = esc(p.display_name);
  return `<div class="card pink"><h3>${name} on this phone</h3>
      <p class="small">${name} gets their own Home, with only what they may see. Your other spaces, your notifications and anything “Parents only” stay out of reach until you take the phone back${lockOn() ? ' with your passcode' : ''}.</p>
      <button class="btn primary" data-act="hand-over" data-id="${esc(p.id)}">Hand the phone to ${name}</button></div>`;
}
export function kidCards(p) {
  const name = esc(p.display_name), mine = S.decidesFor(p.id), parents = S.parentsOf(p);
  const who = `<p class="small muted">${parents.length ? `Parents: ${esc(names(parents))}.` : 'No parent here yet, so whoever runs the space decides.'}</p>`;
  if (!mine) return `<div class="card"><h3>Kid’s page</h3>${who}<p class="small muted">Only ${name}’s parents can change these details or what ${name} can do.</p></div>`;
  const could = S.people().filter((x) => !x.kid && !x.local && !parents.includes(x));
  const isOne = parents.some((x) => x.id === S.state.meId);
  const here = !p.joined;
  return `<div class="card"><h3>What ${name} can do</h3><p class="small muted">In ${esc(S.state.space?.name || 'this space')} only. Changes apply right away. ${name} sees this list but can’t change it.</p>
      ${Object.entries(WHAT).map(([k, [label, note]]) => `<label class="switch"><span>${label}${note ? `<small class="d" style="display:block;font-weight:600">${note}</small>` : ''}</span>
        <input type="checkbox" data-act="kid-can" data-id="${esc(p.id)}" data-k="${k}" ${p.can?.includes(k) ? 'checked' : ''} ${k === 'post' && !p.can?.includes('wall') ? 'disabled' : ''}></label>`).join('')}
      <p class="small muted"><b>Always for grown-ups:</b> inviting and removing people, exporting, changing the space, and anything marked “Parents only”. Gift ideas ${name} writes are ${name}’s: you can’t open them from your side.</p></div>
    <div class="card"><h3>${name}’s parents</h3>
      <p class="small muted">${parents.length > 1 ? `${esc(cap(names(parents)))} have the same controls. Neither can remove the other.` : parents.length ? `Only ${esc(names(parents))} so far.` : 'None yet: whoever runs the space decides.'}</p>
      ${parents.map((x) => `<div class="row">${h.avatar(x)}<span class="grow"><b>${esc(x.id === S.state.meId ? `${x.display_name} (you)` : x.display_name)}</b>${x.joined ? '' : ' <span class="small muted">not joined yet</span>'}</span></div>`).join('')}
      ${could.length ? `<div class="chips">${could.map((x) => `<button class="btn quiet" data-act="kid-parent" data-id="${esc(p.id)}" data-person="${esc(x.id)}">${icon('plus', 16)} ${esc(x.id === S.state.meId ? 'Me' : x.display_name)}</button>`).join('')}</div>` : ''}
      ${isOne && parents.length > 1 ? `<button class="btn quiet" data-act="kid-stepdown" data-id="${esc(p.id)}" style="align-self:flex-start">Stop being ${name}’s parent here</button>` : ''}</div>
    ${here ? phoneCard(p) : ''}
    <div class="card"><h3>Changing this</h3>
      <button class="btn quiet" data-act="kid-off" data-id="${esc(p.id)}" style="align-self:flex-start">${here ? `Turn into an ordinary profile` : `Turn parent controls off`}</button>
      <button class="btn danger" data-act="kid-remove" data-id="${esc(p.id)}">Remove ${name}</button></div>`;
}
function phoneCard(p) {
  const age = ageOf(p), name = esc(p.display_name);
  const body = age == null ? `<p class="small muted">From age ${PHONE_AGE}, ${name} can join on a phone of their own and keep everything here. Add ${name}’s birthday, with the year, under Edit details.</p>`
    : age < PHONE_AGE ? `<p class="small muted">From age ${PHONE_AGE}, you can send ${name} an invite. ${name} takes over this page, with everything already in it, and your switches stay.</p>`
      : `<p class="small muted">${name} can join on their own phone. They take over this page, with everything already in it, and your switches stay. You let the phone in yourself when it asks.</p>${h.inviteHtml(p)}`;
  return `<div class="card"><h3>When ${name} gets a phone</h3>${body}</div>`;
}
/** For someone who isn't set up as a kid but may be one. */
export function makeKidCard(p) {
  if (S.isKid() || p.kid || p.id === S.state.meId || (p.relation !== 'Kid' && !p.local) || (p.joined && !S.isAdmin())) return '';
  return `<div class="card"><h3>Is ${esc(p.display_name)} a kid?</h3>
    <p class="small muted">${p.joined ? `You choose what ${esc(p.display_name)} can do here. They’ll see the list, and are told you turned it on.` : `Give ${esc(p.display_name)} their own view on your phone, where you choose what they can do. No invite needed.`}</p>
    <button class="btn ghost" data-act="kid-on" data-id="${esc(p.id)}" style="align-self:flex-start">Turn on parent controls</button></div>`;
}

// ---------- asking ----------

/** Home, for a parent: what a kid asked. */
export function askCards() {
  if (S.isKid()) return '';
  return S.asks().filter((a) => S.decidesFor(a.kid)).map((a) => {
    const kid = S.state.people[a.kid], m = S.state.moments[a.target];
    return `<div class="card pink ask"><p class="eyebrow">${esc(kid.display_name)} asks</p>
      <h3>${a.what === 'delete' ? `Can I delete “${esc(m.title)}”?` : `Can I ${esc((WHAT[a.target]?.[0] || 'do more').replace(/^./, (c) => c.toLowerCase()))}?`}</h3>
      ${a.what === 'delete' ? `<a class="small" href="#/moment/${esc(m.id)}">Look at it first</a>` : ''}
      <div class="row"><button class="btn primary grow" data-act="ask-yes" data-id="${esc(a.id)}" data-what="${a.what}">${a.what === 'delete' ? 'Delete it' : 'Allow'}</button>
        <button class="btn ghost" data-act="ask-no" data-id="${esc(a.id)}">Not now</button></div></div>`;
  }).join('');
}
/** Us, for a kid: what they can do, and what to ask for. */
export function canCard() {
  const kid = S.me(), on = Object.keys(WHAT).filter((k) => S.can(k)), off = Object.keys(WHAT).filter((k) => !S.can(k));
  const label = (k) => WHAT[k][0];
  return `<div class="card"><h3>What you can do here</h3><p class="small muted">${esc(cap(parentNames(kid)))} set${S.parentsOf(kid).length > 1 ? '' : 's'} this.</p>
    <ul class="cans">${on.map((k) => `<li>${icon('check', 18)}<span>${label(k)}</span></li>`).join('')}</ul>
    ${off.length ? `<p class="small muted">Ask a parent first</p><ul class="cans off">${off.map((k) => `<li>${icon('lock', 18)}<span class="grow">${label(k)}</span>
      ${S.hasAsked('can', k) ? '<span class="small muted">Asked</span>' : `<button class="btn quiet" data-act="ask-can" data-k="${k}">Ask</button>`}</li>`).join('')}</ul>` : ''}
    <p class="small muted">Your parents can see what you write here. Gift ideas are yours: only you see them.</p></div>`;
}
/** On a moment, for a kid: delete it, or ask. */
export function deleteOrAsk(m) {
  if (S.can('delete')) return `<button class="btn danger" data-act="delete" data-id="${esc(m.id)}">${icon('trash', 18)} Delete this moment</button>`;
  if (m.written_by !== S.state.meId) return '';
  return S.hasAsked('delete', m.id) ? '<p class="small muted">You asked to delete this. A parent will answer.</p>'
    : `<button class="btn quiet" data-act="ask-delete" data-id="${esc(m.id)}" style="align-self:flex-start">${icon('trash', 18)} Ask to delete it</button>`;
}

// ---------- handing the phone over ----------

const reset = { onForgot: () => {
  if (prompt('Without the passcode, the only way out is to sign out of Heartmap on this phone. A parent then signs back in with a device code from another device, or a sign-in link. Type SIGN OUT to do that.') === 'SIGN OUT') h.signOut();
} };
function handOver(kid) {
  if (!S.state.online) return toast('You need a connection to hand the phone over.');
  if (canHandOver()) return S.handOver(kid);
  const el = document.createElement('div');
  el.className = 'space-menu';
  el.innerHTML = `<form class="box" role="dialog" aria-label="Parents’ passcode"><h3>Make a parents’ passcode</h3>
    <p class="small muted">You type it to take the phone back from ${esc(kid.display_name)}. Pick one the kids don’t know. It’s only for this phone.</p>
    <label class="f">Passcode (4 or more)<input type="password" name="code" inputmode="numeric" autocomplete="new-password" minlength="4" maxlength="32" required></label>
    <label class="f">Again<input type="password" name="again" inputmode="numeric" autocomplete="new-password" required></label>
    <p class="err" role="alert"></p><button class="btn primary block">Hand the phone to ${esc(kid.display_name)}</button><button type="button" class="btn quiet" data-close>Cancel</button></form>`;
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); });
  $('form', el).addEventListener('submit', async (e) => {
    e.preventDefault(); e.stopPropagation();
    const d = new FormData(e.target), code = String(d.get('code') || '');
    if (code.length < 4 || code !== d.get('again')) { $('.err', el).textContent = code.length < 4 ? 'Use at least 4 characters.' : 'The two don’t match.'; return; }
    $('button.primary', el).disabled = true;
    await setKidLock(code);
    S.handOver(kid);
  });
  document.body.append(el);
  $('input', el).focus();
}
async function takeBack() {
  if (await lockScreen({ ...reset, cancelable: true, handBack: true, title: 'For a parent: take the phone back' })) await S.handBack();
}
/** The kid's page can't be opened any more: a parent takes the phone back. */
export const lostScreen = () => `<section class="setup"><h1 class="wordmark" style="font-size:34px">heartmap</h1>
    <h1>Give the phone back to a parent</h1><p class="muted">${esc(S.state.kid.name)}’s page can’t be opened on this phone any more.</p>
    <button class="btn primary block" data-act="take-back">I’m the parent</button></section>`;
export const loadingScreen = () => `<section class="setup"><h1 class="wordmark" style="font-size:34px">heartmap</h1>
    <h1>Hi ${esc(S.state.kid.name)}!</h1><p class="muted">${S.state.online ? 'Getting your page ready…' : 'This phone is offline. Your page opens once it’s back online.'}</p>
    <button class="btn quiet" data-act="take-back">Give the phone back</button></section>`;

// ---------- what the buttons do ----------

/** Handles a click on any of the above. True if it was one. */
export async function kidAct(act, el) {
  const p = S.state.people[el.dataset.id], name = p?.display_name;
  switch (act) {
    case 'hand-over': $('.writer-menu')?.remove(); handOver(p); break;
    case 'take-back': await takeBack(); break;
    case 'ask-can': el.disabled = true; await S.ask('can', el.dataset.k); toast('Asked ♥'); h.redraw(); break;
    case 'ask-delete': el.disabled = true; await S.ask('delete', el.dataset.id); toast('Asked ♥'); h.redraw(); break;
    case 'ask-yes': case 'ask-no':
      if (act === 'ask-yes' && el.dataset.what === 'delete' && !confirm('Delete this moment and its photos for everyone?')) break;
      el.disabled = true;
      await S.answerAsk(el.dataset.id, act === 'ask-yes');
      toast(act === 'ask-no' ? 'Okay, not now' : el.dataset.what === 'delete' ? 'Deleted' : 'Allowed');
      break;
    case 'kid-on':
      if (!confirm(p.joined ? `Turn on parent controls for ${name}? You choose what they can do in this space, and they’re told.` : `Make this a kid’s page, with you as ${name}’s parent? You can add the other parent next.`)) break;
      await S.kidPost(p.id, 'kid', { kid: true, parents: [S.state.meId] });
      h.redraw(); break;
    case 'kid-off':
      if (!confirm(p.joined ? `Turn off parent controls for ${name}? They can then do everything a grown-up can in this space.` : `Turn ${name}’s page into an ordinary profile on this phone? The switches and the parents list go away, and moments marked “Parents only” may be seen by fewer people.`)) break;
      await S.kidPost(p.id, 'kid', { kid: false });
      h.redraw(); break;
    case 'kid-parent': {
      const x = S.state.people[el.dataset.person], me = x.id === S.state.meId;
      if (!confirm(`Add ${me ? 'yourself' : x.display_name} as ${name}’s parent? ${me ? 'You' : 'They'} get the same controls as the other parents and see what’s marked “Parents only”.${me ? '' : ' You can’t undo this: only they can step down.'}`)) break;
      await S.kidPost(p.id, 'parents', { person: x.id, on: true });
      h.redraw(); break;
    }
    case 'kid-stepdown':
      if (!confirm(`Stop being ${name}’s parent here? You lose the switches, the shared gift list and the other parents’ “Parents only” moments. Another parent has to add you back.`)) break;
      await S.kidPost(p.id, 'parents', { person: S.state.meId, on: false });
      h.redraw(); break;
    case 'kid-remove': {
      if (!confirm(`Remove ${name} from ${S.state.space?.name || 'this space'}?`)) break;
      if (p.joined) { const r = await S.voteRemove(p.id); if (r.removed) { h.go('#/us'); toast(`${name} was removed`); } break; }
      const n = S.moments().filter((m) => m.written_by === p.id).length + S.posts().filter((x) => x.person_id === p.id).length;
      const all = confirm(`Also delete everything ${name} wrote${n ? ` (${plural(n, 'moment or post', 'moments and posts')})` : ''}, with comments and photos?\n\nOK deletes it for good. Cancel keeps it here under ${name}’s name.`);
      await S.removeKid(p.id, all);
      h.go('#/us');
      toast(`${name} was removed`);
      break;
    }
    default: return false;
  }
  return true;
}
/** A switch flipped. */
export async function kidSwitch(el) {
  const p = S.state.people[el.dataset.id];
  try { await S.kidPost(p.id, 'can', { can: { [el.dataset.k]: el.checked } }); h.redraw(); toast('Saved'); } catch (err) { el.checked = !el.checked; toast(err.message); }
}
