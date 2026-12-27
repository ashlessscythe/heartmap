// The bell: the last 30 days' notifications, to read in the app. New since you last looked stand out. Opening one leads
// to what it's about, in whichever space that is.

import * as S from './store.js';
import { esc, icon } from './util.js';

let h = null; // the pieces app.js shares: ago, mePic, openSpace, go
export const useBell = (helpers) => { h = helpers; };
let since = null; // what had been seen when the list was opened, so what's new stays marked while you read
export function leaveBell() { since = null; }

const ICONS = { tap: 'heart', wall: 'wall', comment: 'wall', reaction: 'smile', reminder: 'calendar' };
function row(n) {
  const fresh = n.created_at > since;
  return `<button class="wrow bell-row ${fresh ? 'new' : 'read'}" data-act="bell-open" data-id="${esc(n.id)}"><span class="kind">${icon(ICONS[n.kind] || 'us', 18)}</span>
    <span class="grow">${fresh ? '<span class="sr">New. </span>' : ''}<span class="tx">${esc(n.title)}</span>${n.body ? `<span class="mt"><span class="also">${esc(n.body)}</span></span>` : ''}<span class="mt"><span>${icon('clock', 14)}${esc(h.ago(n.created_at))}</span></span></span></button>`;
}
export function viewBell() {
  const top = `<header class="top"><h2 class="grow">Notifications</h2><span id="status" class="status"></span>${h.mePic()}</header>`;
  if (S.presenting()) return `<section class="page">${top}<div class="card empty"><p>Notifications stay out of view while you’re presenting.</p></div></section>`;
  const list = S.bellList();
  since ??= S.bell() ? S.bellAt() : null;
  S.markBellSeen();
  return `<section class="page">${top}
    ${list.length ? `<div class="wlist">${list.map(row).join('')}</div><p class="caught-up"><span>That’s the last 30 days</span></p>`
    : `<div class="card empty">${icon('bell', 34)}<p>${S.bell() ? 'Nothing in the last 30 days. Hearts, comments, reactions and reminders show up here.' : S.state.online ? 'Looking…' : 'You’re offline. Notifications show up here once you’re back.'}</p></div>`}</section>`;
}

/** Where a notification leads. Its id says what it's about ("post:<id>:…"); anything gone by now leads to its tab. */
function target(n) {
  const [what, id] = n.id.split(':');
  const post = (x) => S.isPostShown(S.state.posts[x]) && `#/post/${x}`, moment = (x) => S.isShown(S.state.moments[x]) && `#/moment/${x}`;
  const c = ['comment', 'react', 'report'].includes(what) && S.state.comments[id];
  const to = c ? (c.post_id ? post(c.post_id) : moment(c.moment_id)) : what === 'post' ? post(id) : what === 'react' || what === 'report' ? post(id) || moment(id) : '';
  return to || (n.kind === 'wall' ? '#/wall' : n.kind === 'reminder' ? '#/calendar' : ['joined', 'left', 'admin', 'removed'].includes(n.kind) ? '#/us' : '#/home');
}
export async function bellAct(act, el) {
  if (act !== 'bell-open') return false;
  const n = S.bellList().find((x) => x.id === el.dataset.id);
  if (!n) return true;
  if (n.space_id && n.space_id !== S.state.spaceId) { if (!(await h.openSpace(n.space_id))) return true; await S.sync(); }
  h.go(target(n));
  return true;
}
