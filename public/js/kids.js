// Kids: someone whose page their parents keep. A kid never uses the app; from 13 a parent can invite them, and then
// they're a member like anyone else. What a parent may do is decided by the server (src/kids.js there).

import * as S from './store.js';
import { esc, icon, toast, plural } from './util.js';

const MIN_AGE = 13;
/** Labels someone's own child can have. Only "Kid" says they're little: a daughter or son can be any age. */
export const CHILD_LABELS = ['Kid', 'Daughter', 'Son', 'Stepdaughter', 'Stepson'];

let h = null; // the pieces app.js shares: avatar, inviteHtml, redraw, go
export const useKids = (helpers) => { h = helpers; };

/** "Sam", "you and Sam", "Ana, Bo and Sam". */
export const names = (list, you = 'you') => {
  const n = list.map((p) => (p.id === S.state.meId ? you : p.display_name)).sort((a, b) => (b === you) - (a === you));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
};
const cap = (t) => t[0].toUpperCase() + t.slice(1);
function ageOf(p) {
  if (!p.birthday || !p.birth_year) return null;
  const t = new Date(), md = `${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  return t.getFullYear() - p.birth_year - (md < p.birthday ? 1 : 0);
}

// ---------- a kid's page ----------

export const kidLine = () => 'Kid, doesn’t use Heartmap';

export function kidCards(p) {
  const name = esc(p.display_name), parents = S.parentsOf(p);
  if (!S.decidesFor(p.id)) {
    return `<div class="card"><h3>Kid’s page</h3><p class="small muted">${parents.length ? `Parents: ${esc(names(parents))}.` : 'No parent here yet, so whoever runs the space keeps it.'}</p>
      <p class="small muted">Only ${name}’s parents can change these details.</p></div>`;
  }
  const could = S.people().filter((x) => !x.kid && !x.local && !parents.includes(x));
  const isOne = parents.some((x) => x.id === S.state.meId);
  return `<div class="card"><h3>${name}’s parents</h3>
      <p class="small muted">${parents.length > 1 ? `${esc(cap(names(parents)))} keep this page together. Neither can remove the other.` : parents.length ? `Only ${esc(names(parents))} so far.` : 'None yet: whoever runs the space keeps this page.'} Parents see each other’s “Parents only” moments and share gift ideas for ${name}.</p>
      ${parents.map((x) => `<div class="row">${h.avatar(x)}<span class="grow"><b>${esc(x.id === S.state.meId ? `${x.display_name} (you)` : x.display_name)}</b>${x.joined ? '' : ' <span class="small muted">not joined yet</span>'}</span></div>`).join('')}
      ${could.length ? `<div class="chips">${could.map((x) => `<button class="btn quiet" data-act="kid-parent" data-id="${esc(p.id)}" data-person="${esc(x.id)}">${icon('plus', 16)} ${esc(x.id === S.state.meId ? 'Me' : x.display_name)}</button>`).join('')}</div>` : ''}
      ${isOne && parents.length > 1 ? `<button class="btn quiet" data-act="kid-stepdown" data-id="${esc(p.id)}" style="align-self:flex-start">Stop being ${name}’s parent here</button>` : ''}</div>
    ${joinCard(p)}
    <div class="card"><h3>Changing this</h3>
      ${ageOf(p) != null && ageOf(p) < MIN_AGE ? '' : `${ageOf(p) == null ? '' : `<button class="btn quiet" data-act="kid-grown" data-id="${esc(p.id)}" style="align-self:flex-start">${name} isn’t a kid any more</button>`}
        <button class="btn quiet" data-act="kid-off" data-id="${esc(p.id)}" style="align-self:flex-start">${name} writes here from this phone</button>`}
      <button class="btn danger" data-act="kid-remove" data-id="${esc(p.id)}">Remove ${name}</button></div>`;
}
function joinCard(p) {
  const age = ageOf(p), name = esc(p.display_name);
  const body = age == null ? `<p class="small muted">Heartmap is for ages ${MIN_AGE} and up. If ${name} is old enough, or all grown up, they can be a member like anyone else.</p>
      <button class="btn ghost" data-act="kid-grown" data-id="${esc(p.id)}" style="align-self:flex-start">${name} is ${MIN_AGE} or older</button>`
    : age < MIN_AGE ? `<p class="small muted">Heartmap is for ages ${MIN_AGE} and up. Once ${name} turns ${MIN_AGE} you can invite them here, and they take over this page with everything in it.</p>`
      : `<p class="small muted">${name} is old enough to join. They take over this page, with everything in it, and are a member like anyone else. They never see what’s marked “Parents only”.</p>${h.inviteHtml(p)}`;
  return `<div class="card"><h3>${age != null && age >= MIN_AGE ? `Invite ${name}` : age == null ? `Is ${name} old enough to join?` : `When ${name} turns ${MIN_AGE}`}</h3>${body}</div>`;
}
/** For someone who isn't set up as a kid but may be one. */
export function makeKidCard(p) {
  const age = ageOf(p), little = p.relation === 'Kid' ? age == null || age < MIN_AGE : age != null && age < MIN_AGE;
  // Someone whose page a parent kept and then called old enough isn't asked about again.
  if (p.kid || p.joined || p.id === S.state.meId || (!p.local && (!little || (age == null && p.parents?.length)))) return '';
  return `<div class="card"><h3>Is ${esc(p.display_name)} a kid?</h3>
    <p class="small muted">Then you and the other parent keep their page and write about them. They don’t use Heartmap, and get no invite.</p>
    <button class="btn ghost" data-act="kid-on" data-id="${esc(p.id)}" style="align-self:flex-start">Make this a kid’s page</button></div>`;
}

// ---------- what the buttons do ----------

/** Handles a click on any of the above. True if it was one. */
export async function kidAct(act, el) {
  const p = S.state.people[el.dataset.id], name = p?.display_name;
  switch (act) {
    case 'kid-on':
      if (!confirm(`Make this a kid’s page, with you as ${name}’s parent? You can add the other parent next.`)) break;
      await S.kidPost(p.id, 'kid', { kid: true, parents: [S.state.meId] });
      h.redraw(); break;
    case 'kid-grown':
      if (!confirm(`Is ${name} 13 or older? They stop being a kid here and you can invite them to use Heartmap themselves. Everything on their page stays, and they never see what’s “Parents only”.`)) break;
      await S.kidPost(p.id, 'kid', { kid: false, phone: true });
      h.redraw();
      toast(`You can invite ${name} now. Change their label under Edit details.`, 5000); break;
    case 'kid-off':
      if (!confirm(`Turn ${name}’s page into an ordinary profile on this phone? Everything in it stays, and so does who can see what’s “Parents only”.`)) break;
      await S.kidPost(p.id, 'kid', { kid: false });
      h.redraw(); break;
    case 'kid-parent': {
      const x = S.state.people[el.dataset.person], me = x.id === S.state.meId;
      if (!confirm(`Add ${me ? 'yourself' : x.display_name} as ${name}’s parent? ${me ? 'You' : 'They'} keep this page with the other parents and see what’s marked “Parents only”.${me ? '' : ' You can’t undo this: only they can step down.'}`)) break;
      await S.kidPost(p.id, 'parents', { person: x.id, on: true });
      h.redraw(); break;
    }
    case 'kid-stepdown':
      if (!confirm(`Stop being ${name}’s parent here? You lose the shared gift list and the other parents’ “Parents only” moments. Another parent has to add you back.`)) break;
      await S.kidPost(p.id, 'parents', { person: S.state.meId, on: false });
      h.redraw(); break;
    case 'kid-remove': {
      if (!confirm(`Remove ${name} from ${S.spaceName() || 'this space'}?`)) break;
      const n = S.moments().filter((m) => m.written_by === p.id).length + S.posts().filter((x) => x.person_id === p.id).length;
      const all = confirm(`Also delete everything saved under ${name}’s name${n ? ` (${plural(n, 'moment or post', 'moments and posts')})` : ''}, with comments and photos?\n\nOK deletes it for good. Cancel keeps it here under ${name}’s name.`);
      await S.removeKid(p.id, all);
      h.go('#/us');
      toast(`${name} was removed`);
      break;
    }
    default: return false;
  }
  return true;
}
