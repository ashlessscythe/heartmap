// App lock: a passcode for this device. It keeps a person who picks up the phone out of Heartmap; it doesn't
// encrypt anything (the data on the server is still guarded by the device's sign-in). Only a salted PBKDF2 hash
// of the passcode is kept, in this browser's localStorage. Locks on open and after a minute in the background.
// In the iPhone app, Face ID (or Touch ID) is its own switch under Settings › You › App lock: iOS's own LocalAuthentication
// answers yes or no (HeartmapNative.biometric). With a Heartmap passcode set, that passcode is the fallback; without
// one, the iPhone's own passcode is. Either one, or both, locks the app.
// Up to 1.23 a phone could be handed to a kid, and only a passcode took it back. Heartmap is 13 and up now, so an app
// that updates while a kid has the phone asks for that passcode once more before it shows what's the parent's.

const KEY = 'heartmap-lock';
const KID_KEY = 'heartmap-kid-lock'; // the parents' passcode, made where no Heartmap one was set
const WITH_KID = 'heartmap-kid';
const BIO = 'heartmap-lock-bio';
const AWAY = 60e3;
const te = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function derive(code, salt, iter) {
  const k = await crypto.subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(salt), iterations: iter }, k, 256));
}
const saved = (key = KEY) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };

export const lockOn = () => !!saved();
export async function setLock(code) {
  // New passcodes get 600,000 rounds (OWASP's PBKDF2-SHA256 figure); one saved earlier keeps its own count, checked as saved.
  const salt = hex(crypto.getRandomValues(new Uint8Array(16))), iter = 600000;
  localStorage.setItem(KEY, JSON.stringify({ salt, iter, hash: await derive(code, salt, iter) }));
}
export async function checkLock(code, key = KEY) {
  const s = saved(key);
  return !s || (await derive(code, s.salt, s.iter)) === s.hash;
}
export const clearLock = () => localStorage.removeItem(KEY);

// ---- Face ID ----
let bioKind = null;
const BIO_NAMES = { faceID: 'Face ID', touchID: 'Touch ID', opticID: 'Optic ID' };
const native = () => globalThis.HeartmapNative?.biometric;
/** Asks the device which biometrics it can use right now (none on the web, or when it's off in iOS Settings). */
export async function initBio() { bioKind = (await native()?.kind?.().catch(() => null)) || null; return bioKind; }
/** 'Face ID', 'Touch ID' or 'Optic ID' when this device can use it, else null. */
export const bioName = () => BIO_NAMES[bioKind] || null;
/** The Face ID lock is on. It stays on even if Face ID is later switched off for Heartmap in iOS Settings: then the
 *  iPhone's passcode (or the Heartmap one) still guards it, so changing that setting can't open the app. */
export const bioOn = () => !!native() && localStorage.getItem(BIO) === '1';
/** Something locks the app: a Heartmap passcode, Face ID, or both. */
export const lockActive = () => lockOn() || bioOn();
const verifyBio = (reason) => native().verify(reason, { devicePasscode: !lockOn() });
/** Turns the Face ID lock on (after one successful scan, which is also when iOS asks permission) or off. */
export async function setBio(on) {
  if (!on) {
    // Turning it off takes the same check as getting in, so a picked-up phone can't just switch it off.
    if (bioOn() && !lockOn()) { const r = await verifyBio(`Turn off ${bioName() || 'Face ID'} lock`); if (!r?.ok && r?.reason !== 'unavailable') return false; }
    localStorage.removeItem(BIO); return true;
  }
  if (!native()) return false;
  const r = await native().verify(`Use ${bioName() || 'Face ID'} to lock Heartmap`, { devicePasscode: false });
  if (!r?.ok) { await initBio(); return false; }
  localStorage.setItem(BIO, '1');
  return true;
}

/** This phone was with a kid when the app updated, and no parent has unlocked it since. */
export const withKid = () => !!localStorage.getItem(WITH_KID);
export const kidDone = () => { for (const k of [WITH_KID, KID_KEY, 'heartmap-handed']) localStorage.removeItem(k); };

let shown = false, hiddenAt = 0, misses = 0, waitUntil = 0;

/** Shows the lock screen if a passcode or Face ID is on; resolves once it's unlocked. */
/** With `handBack` it asks for the passcode that takes the phone back from a kid (see withKid). */
export function lockScreen({ onForgot, cancelable = false, title = '', handBack = false } = {}) {
  const key = handBack && !lockOn() && saved(KID_KEY) ? KID_KEY : KEY;
  if (key === KEY && !lockActive()) return Promise.resolve(true);
  const code = key === KID_KEY || lockOn(), bio = bioOn(), name = bioName() || 'Face ID';
  if (shown) return Promise.resolve(false);
  shown = true;
  return new Promise((done) => {
    const el = document.createElement('div');
    el.className = 'lock';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Heartmap is locked');
    el.innerHTML = `<form class="lock-box">
        <h1 class="wordmark" style="font-size:34px">heartmap</h1>${handBack ? '<p style="text-align:center;font-weight:700">Give the phone to a parent</p><p class="small muted" style="text-align:center">Heartmap is for ages 13 and up now, so it no longer opens for kids.</p>' : title ? `<p style="text-align:center;font-weight:700">${title}</p>` : ''}
        ${code ? `<label class="f" style="text-align:center">${key === KID_KEY ? 'Parents\u2019 passcode' : 'Passcode'}<input type="password" name="code" inputmode="numeric" autocomplete="current-password" maxlength="32" required
          style="font-size:26px;letter-spacing:0.3em;text-align:center"></label>` : ''}
        <p class="err" role="alert"></p>
        ${code ? '<button class="btn primary block">Unlock</button>' : ''}
        ${bio ? `<button type="button" class="btn ${code ? 'ghost' : 'primary'} block" data-bio>${code ? 'Use' : 'Unlock with'} ${name}</button>` : ''}
        ${cancelable ? '<button type="button" class="btn quiet" data-cancel>Cancel</button>' : ''}
        ${cancelable ? '' : code ? '<button type="button" class="btn quiet" data-forgot>Forgot it?</button>' : ''}
      </form>`;
    document.body.append(el);
    document.body.style.overflow = 'hidden';
    const input = el.querySelector('input'), err = el.querySelector('.err');
    const unlock = () => { if (!el.isConnected) return; misses = 0; shown = false; el.remove(); document.body.style.overflow = ''; done(true); dispatchEvent(new Event('heartmap:unlocked')); };
    // With Face ID on, it asks right away and the keyboard stays down; "Use passcode" (or a failed scan) brings it up.
    // Without a Heartmap passcode, iOS offers the iPhone's passcode itself. An iPhone with no passcode at all has
    // nothing to check against, so it opens.
    let scanning = false;
    const scan = async () => {
      if (scanning) return;
      scanning = true;
      const r = await native().verify(title || 'Unlock Heartmap', { devicePasscode: !code });
      scanning = false;
      if (r?.ok || (!code && r?.reason === 'unavailable')) unlock();
      else if (input && el.isConnected) input.focus();
    };
    const b = el.querySelector('[data-bio]');
    if (b) { b.onclick = scan; if (!handBack) setTimeout(scan, 150); }
    else setTimeout(() => input.focus(), 50);
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!input) return;
      if (Date.now() < waitUntil) { err.textContent = `Too many tries. Wait ${Math.ceil((waitUntil - Date.now()) / 1000)} seconds.`; return; }
      if (await checkLock(input.value, key)) {
        unlock();
      } else {
        misses++;
        if (misses % 5 === 0) waitUntil = Date.now() + 30e3 * (misses / 5);
        err.textContent = 'That isn\'t it.'; input.value = ''; input.focus();
        el.querySelector('.lock-box').animate([{ transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'none' }], { duration: 240 });
      }
    });
    const f = el.querySelector('[data-forgot]'), c = el.querySelector('[data-cancel]');
    if (f) f.onclick = () => onForgot?.();
    if (c) c.onclick = () => { shown = false; el.remove(); document.body.style.overflow = ''; done(false); };
  });
}

/** Locks again when the app comes back after a minute away. */
export function watchLock(opts) {
  // Each time away counts once: the iPhone app also sends 'visible' whenever it becomes active again, which includes
  // the moment the Face ID sheet closes, so a leftover hiddenAt would lock (and scan) again in a loop. Hiding while
  // the lock screen is up (the Face ID sheet itself) doesn't count as going away either.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { if (!shown) hiddenAt = Date.now(); return; }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (away > AWAY && lockActive()) initBio().finally(() => lockScreen(opts));
  });
}
