// Sign in with Apple: the button, and the trip to Apple and back. Optional: link it once in Settings, and on a new phone it
// brings every space back (src/apple.js has the server's side).
//
// In the iPhone app iOS asks (HeartmapNative.apple, native/ios/App/App/AppleSignInPlugin.swift). On the website the page
// goes to appleid.apple.com and comes back to /app#state=…&code=…&id_token=…, so none of Apple's code runs next to
// anyone's story. The nonce is made here and only its hash goes to Apple: an answer is useless to anyone else.

import * as S from './store.js';
import { $, $$, esc, toast, fmtDay, ymd } from './util.js';

const native = () => globalThis.HeartmapNative?.apple;
const TRIP = 'heartmap-apple-trip', TRIP_MS = 10 * 60e3;

let offer = null;
/** { app, web } from the server, asked once per start; null when it can't be offered here. */
const offered = () => (offer ??= S.api('GET', '/api/apple').then((r) => (globalThis.HeartmapNative ? (r.app && native() ? r : null) : r.web ? r : null)).catch(() => { offer = null; return null; }));

const random = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Apple's own logo artwork and proportions (Human Interface Guidelines, Sign in with Apple): don't redraw or recolour it.
const LOGO = '<svg viewBox="0 0 24 44" aria-hidden="true"><path fill="currentColor" d="M12.2337427,16.9879688 C12.8896607,16.9879688 13.7118677,16.5445313 14.2014966,15.9532812 C14.6449341,15.4174609 14.968274,14.6691602 14.968274,13.9208594 C14.968274,13.8192383 14.9590357,13.7176172 14.9405591,13.6344727 C14.2107349,13.6621875 13.3330982,14.1241016 12.8065162,14.7430664 C12.3907935,15.2142188 12.012024,15.9532812 12.012024,16.7108203 C12.012024,16.8216797 12.0305005,16.9325391 12.0397388,16.9694922 C12.0859302,16.9787305 12.1598365,16.9879688 12.2337427,16.9879688 Z M9.92417241,28.1662891 C10.8202857,28.1662891 11.2175318,27.5658008 12.3353638,27.5658008 C13.4716724,27.5658008 13.721106,28.1478125 14.7188404,28.1478125 C15.6980982,28.1478125 16.3540162,27.2424609 16.972981,26.3555859 C17.6658521,25.339375 17.9522388,24.3416406 17.9707154,24.2954492 C17.9060474,24.2769727 16.0306763,23.5101953 16.0306763,21.3576758 C16.0306763,19.491543 17.5088013,18.6508594 17.5919459,18.5861914 C16.612688,17.1819727 15.1253248,17.1450195 14.7188404,17.1450195 C13.6194849,17.1450195 12.7233716,17.8101758 12.1598365,17.8101758 C11.5501099,17.8101758 10.7463794,17.1819727 9.79483648,17.1819727 C7.98413335,17.1819727 6.14571538,18.6785742 6.14571538,21.5054883 C6.14571538,23.2607617 6.8293482,25.1176563 7.67003179,26.3186328 C8.39061773,27.3348438 9.01882085,28.1662891 9.92417241,28.1662891 Z"/></svg>';
export const appleButton = (act, words = 'Sign in with Apple') => `<button type="button" class="btn apple block" data-act="${act}">${LOGO}<span>${words}</span></button>`;

/** Puts the button (and `before`) into `slot` once we know it can be used here. */
export async function fillApple(slot, act, words, before = '') {
  const el = $(slot);
  if (!el || !(await offered()) || !el.isConnected) return;
  el.innerHTML = before + appleButton(act, words);
  el.hidden = false;
}

/** Settings: link it, or see that it's linked. */
export function appleCard() {
  const a = S.state.apple;
  if (a) {
    return `<div class="card" id="apple-card"><h3>Sign in with Apple</h3>
      <p class="small">Linked since ${esc(fmtDay(ymd(new Date(a.at)), { year: true }))}. On a new phone, tap <b>Sign in with Apple</b> to get ${a.some ? 'the spaces it was linked for' : 'all your spaces'} back.</p>
      ${a.some && !S.state.limited ? '<p class="small muted">It was linked on a device that opens only some of your spaces. If that wasn’t you, unlink it. To cover them all, unlink it and link it again here.</p>' : ''}
      ${a.mine ? '<button class="btn quiet" data-act="apple-unlink" style="align-self:flex-start">Unlink</button>' : '<p class="small muted">It opens spaces this device can’t, so it can only be unlinked from a device that has them all.</p>'}</div>`;
  }
  return '<div class="card" id="apple-card" hidden></div>';
}
const CARD = () => `<h3>Get back in if you lose your phone</h3>
  <p class="small muted">Link your Apple Account once. On a new phone, one tap brings ${S.state.limited ? 'the spaces this device opens' : 'all your spaces'} back, with no code and nobody to approve it. Codes keep working too. Heartmap doesn’t get your name or email from Apple.</p>
  ${S.state.spaces.some((s) => s.e2e) ? '<p class="small muted">Private spaces 🔒 also need their recovery key, or another device that has it. Apple never holds that.</p>' : ''}`;
export async function showAppleCard() {
  if (S.state.apple || !$('#apple-card')) return;
  await fillApple('#apple-card', 'apple-link', 'Continue with Apple', CARD());
  const el = $('#apple-card');
  if (el?.hidden) { el.innerHTML = '<p class="small muted">Sign in with Apple can’t be used here right now.</p>'; el.hidden = false; }
}

/** The welcome screen, for people who have been here before. */
export function showAppleSetup() {
  const el = $('#apple-setup');
  if (!el) return;
  if (S.appleWaiting()) {
    el.hidden = false;
    el.innerHTML = `<div class="card lav"><p class="small"><b>This Apple Account isn’t linked to a Heartmap yet.</b><br>New here? Start or join a space below and it will be linked, so you can always get back in.<br>Already use Heartmap? Get in with a device code or a sign-in link first, and it will be linked then.</p>
      <button type="button" class="btn quiet" data-act="apple-forget" style="align-self:flex-start">Don’t link it</button></div>`;
    return;
  }
  fillApple('#apple-setup', 'apple-signin', 'Sign in with Apple', '<p class="small muted">Been here before, and linked Apple?</p>');
}

/** Asks Apple. In the app: resolves the proof, or null if they closed it. On the web: leaves the page. */
async function askApple(why) {
  const o = await offered();
  if (!o) throw new Error('Sign in with Apple isn’t available right now. Use a code instead.');
  const nonce = random(), hash = await sha256(nonce);
  if (native()) {
    const r = await native().signIn(hash);
    return r && { client: 'app', nonce, code: r.code, id_token: r.id_token };
  }
  const state = random();
  localStorage.setItem(TRIP, JSON.stringify({ why, nonce, state, at: Date.now() }));
  location.assign(`https://appleid.apple.com/auth/authorize?${new URLSearchParams({ client_id: o.web, redirect_uri: `${location.origin}/app`, response_type: 'code id_token', response_mode: 'fragment', state, nonce: hash }).toString().replace(/\+/g, '%20')}`);
  return new Promise(() => {}); // the page is going away
}

async function finish(why, proof) {
  if (why === 'link') { await S.linkApple(proof); toast('Apple linked ♥ You can always get back in now.', 4000); return 'linked'; }
  const r = await S.appleSignIn(proof);
  if (r === 'in') toast('Welcome back ♥');
  return r;
}

/** Coming back from Apple's page: call before the first route. Takes Apple's answer out of the address at once.
 *  Resolves true when something changed on this device. */
export async function resumeApple() {
  const hash = location.hash.slice(1);
  if (!/^(state|code|id_token|error)=/.test(hash)) return false;
  const q = new URLSearchParams(hash);
  let trip = null;
  try { trip = JSON.parse(localStorage.getItem(TRIP)); } catch { /* none */ }
  localStorage.removeItem(TRIP);
  history.replaceState(null, '', `${location.pathname}#/${trip?.why === 'link' ? 'you/apple' : 'home'}`);
  if (q.get('error') === 'user_cancelled_authorize') return false;
  if (!trip || trip.state !== q.get('state') || Date.now() - trip.at > TRIP_MS || !q.get('code')) { toast('That didn’t come back from Apple as expected. Try again.', 4000); return false; }
  try { await finish(trip.why, { client: 'web', nonce: trip.nonce, code: q.get('code'), id_token: q.get('id_token') }); return true; }
  catch (e) { toast(e.message, 5000); return false; }
}

/** The buttons. Returns true when it was one of ours; `done` redraws. */
export async function appleAct(act, el, done) {
  if (!act?.startsWith('apple-')) return false;
  const all = $$('[data-act^="apple-"]');
  for (const b of all) b.disabled = true;
  try {
    if (act === 'apple-forget') { S.dropAppleTicket(); done(); }
    if (act === 'apple-unlink') {
      if (!confirm('Unlink Sign in with Apple? Devices you’re signed in on stay signed in. If you lose them all, you’d need someone in your space to let you back in.')) return true;
      await S.unlinkApple(); toast('Unlinked'); done();
    }
    if (act === 'apple-link' || act === 'apple-signin') {
      const why = act === 'apple-link' ? 'link' : 'signin', proof = await askApple(why);
      if (proof) { await finish(why, proof); done(); }
    }
  } catch (e) { toast(e.message, 5000); }
  finally { for (const b of all) b.disabled = false; }
  return true;
}
