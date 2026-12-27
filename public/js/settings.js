// Settings, behind your picture: "This space" (#/us, "Our space" for someone with only one) has what belongs to the
// space on screen, "You" (#/you) what is the same everywhere. People stay open on the first; the rest is a list of rows
// with what each is set to, and most open a page of their own (#/us/theme, #/you/devices). The cards are app.js's.

import * as S from './store.js';
import { esc, icon } from './util.js';

let h = null; // the pieces app.js shares, see useSettings there
export const useSettings = (helpers) => { h = helpers; };

const onOff = (x) => (x ? 'On' : 'Off');
/** The pages: [title, what the row says now, its icon, its cards]. One without cards here (say, backups in a browser) is left out. */
const PAGES = {
  us: {
    signin: () => ['Help someone sign back in', 'A link for a new phone', 'link', h.signinCard()],
    theme: () => ['Theme', h.themeName(), 'smile', h.themeCard()],
    remove: () => ['Removing someone', h.ruleName(), 'us', h.rulesCard()],
    private: () => ['Private space', onOff(S.isPrivate()), 'lock', h.privacyCard()],
    data: () => ['Import and export', 'Old notes, a copy of everything', 'gallery', h.dataCard()],
  },
  you: {
    spaces: () => ['Your spaces', S.many() ? `${S.state.spaces.length}, or start another` : 'Start or join another', 'home', h.spacesCard()],
    notifications: () => ['Notifications', `${onOff(S.state.push)} on this device`, 'bell', h.notifyCard()],
    devices: () => ['Your devices', 'Use Heartmap on another one', 'link', h.devicesCard()],
    apple: () => ['Sign in with Apple', S.state.apple ? 'Linked' : 'Get back in if you lose your phone', 'us', h.appleCard()],
    lock: () => ['App lock', h.lockName(), 'lock', h.lockCards()],
    widgets: () => ['Home Screen widgets', 'What’s next, on this day', 'star', h.widgetCard()],
    backups: () => ['Automatic backup', h.backupName(), 'cloud', h.backupCard()],
    about: () => ['About and privacy', 'Help, how your data is kept', 'smile', h.aboutCard()],
  },
};
export const pageOf = (side, id) => (Object.hasOwn(PAGES[side], id) ? id : '');

const go = icon('back', 16, 'style="transform:rotate(180deg)"');
const words = (title, now) => `<span class="grow"><span class="t">${esc(title)}</span>${now ? `<span class="d">${esc(now)}</span>` : ''}</span>`;
const link = (href, title, now, pic) => `<a class="item" href="${href}">${icon(pic, 20)}${words(title, now)}${go}</a>`;
const toggle = (act, on, title, now, pic) => `<label class="item switch">${icon(pic, 20)}${words(title, now)}<input type="checkbox" data-act="${act}" ${on ? 'checked' : ''}></label>`;
const rows = (side) => Object.entries(PAGES[side]).map(([id, page]) => [id, page()]).filter(([, p]) => p[3])
  .map(([id, [title, now, pic]]) => [id, link(`#/${side}/${id}`, title, now, pic)]);

const back = () => `<button class="icon-btn" data-act="back" aria-label="Back">${icon('back', 20)}</button>`;
export function viewSettings(side, id) {
  if (id) {
    const [title, , , cards] = PAGES[side][id]();
    return `<section class="page set-page"><header class="top">${back()}<h2 class="grow">${esc(title)}</h2></header>${side === 'us' ? h.spacePill() : ''}${cards.replace(`<h3>${title}</h3>`, '')}</section>`;
  }
  const seg = (k, label) => `<button data-act="settings-side" data-k="${k}" aria-pressed="${k === side}">${label}</button>`;
  return `<section class="page"><header class="top">${back()}<h2 class="grow">Settings</h2></header>
    <div class="seg" role="group" aria-label="Settings for">${seg('us', S.many() && !S.presenting() ? 'This space' : 'Our space')}${seg('you', 'You')}</div>
    ${side === 'us' ? ourSpace() : you()}</section>`;
}
function ourSpace() {
  const r = Object.fromEntries(rows('us'));
  const pill = h.spacePill(), shared = S.nickOf() && !S.presenting() ? `<small class="in-space">${esc(S.state.space?.name)} to everyone else</small>` : '';
  return `<div class="row space-name"><div class="grow">${pill || `<h3>${esc(S.spaceName() || 'Us')}</h3>`}${shared}</div><button class="icon-btn" data-act="rename-space" aria-label="Rename this space">${icon('edit', 18)}</button></div>
    <div id="space-names"></div>
    ${h.peopleCard()}
    ${h.invites()}
    <div class="card set-list">${S.others().length && !S.presenting() ? link('#/taps', 'Quick taps', h.tapsNow(), 'heart') : ''}
      ${r.theme}
      ${S.partner() ? toggle('long-distance', S.state.space?.long_distance, 'Long distance', 'Both clocks, how far apart, the next visit and a good time to call, on Home', 'map') : ''}
      ${r.private || ''}
      ${!h.solo() ? toggle('quiet', S.state.quiet, `Mute ${S.spaceName() || 'this space'}`, 'No notifications from it, on any of your devices. Hearts still wait for you on Home.', 'bell') : ''}
      ${r.signin || ''}${r.remove || ''}${r.data}</div>
    ${h.leaveButton()}`;
}
const you = () => `<a class="card row me-row" href="#/person/${encodeURIComponent(S.state.meId)}">${h.avatar(S.me())}${words(S.me()?.display_name || 'You', 'Your picture, name, birthday and home city')}${go}</a>
    <div class="card set-list">${rows('you').map(([, x]) => x).join('')}
      <div class="item">${icon('eye', 20)}${words('Presentation mode', 'Showing someone your photos? What’s marked “hide when presenting” stays out of view until you stop.')}<button class="btn ghost" data-act="${S.presenting() ? 'present-exit">Stop' : 'present">Present'}</button></div></div>
    ${h.outButtons()}`;
