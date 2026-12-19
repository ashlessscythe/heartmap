// App lock: a passcode for this device. It keeps a person who picks up the phone out of Heartmap; it doesn't
// encrypt anything (the data on the server is still guarded by the device's sign-in). Only a salted PBKDF2 hash
// of the passcode is kept, in this browser's localStorage. Locks on open and after a minute in the background.
// In the iPhone app, Face ID (or Touch ID) can unlock it instead: iOS's own LocalAuthentication answers yes or no
// (HeartmapNative.biometric), and the passcode stays as the fallback. It is off until turned on under Us › App lock.

const KEY = 'heartmap-lock';
const BIO = 'heartmap-lock-bio';
const AWAY = 60e3;
const te = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function derive(code, salt, iter) {
  const k = await crypto.subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(salt), iterations: iter }, k, 256));
}
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };

export const lockOn = () => !!saved();
export async function setLock(code) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16))), iter = 150000;
  localStorage.setItem(KEY, JSON.stringify({ salt, iter, hash: await derive(code, salt, iter) }));
}
export async function checkLock(code) {
  const s = saved();
  return !s || (await derive(code, s.salt, s.iter)) === s.hash;
}
export const clearLock = () => { localStorage.removeItem(KEY); localStorage.removeItem(BIO); };

// ---- Face ID ----
let bioKind = null;
const BIO_NAMES = { faceID: 'Face ID', touchID: 'Touch ID', opticID: 'Optic ID' };
/** Asks the device which biometrics it can use right now (none on the web, or when it's off in iOS Settings). */
export async function initBio() { bioKind = (await globalThis.HeartmapNative?.biometric?.kind?.().catch(() => null)) || null; return bioKind; }
/** 'Face ID', 'Touch ID' or 'Optic ID' when this device can use it, else null. */
export const bioName = () => BIO_NAMES[bioKind] || null;
export const bioOn = () => !!bioName() && lockOn() && localStorage.getItem(BIO) === '1';
const verifyBio = (reason) => globalThis.HeartmapNative.biometric.verify(reason);
/** Turns Face ID unlock on (after one successful scan, which is also when iOS asks permission) or off. */
export async function setBio(on) {
  if (!on) { localStorage.removeItem(BIO); return true; }
  if (!bioName() || !lockOn()) return false;
  const r = await verifyBio(`Use ${bioName()} to unlock Heartmap`);
  if (!r?.ok) { await initBio(); return false; }
  localStorage.setItem(BIO, '1');
  return true;
}

let shown = false, hiddenAt = 0, misses = 0, waitUntil = 0;

/** Shows the lock screen if a passcode is set; resolves once it's unlocked. */
export function lockScreen({ onForgot, cancelable = false, title = '' } = {}) {
  if (!lockOn()) return Promise.resolve(true);
  if (shown) return Promise.resolve(false);
  shown = true;
  return new Promise((done) => {
    const el = document.createElement('div');
    el.className = 'lock';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Heartmap is locked');
    el.innerHTML = `<form class="lock-box">
        <h1 class="wordmark" style="font-size:34px">heartmap</h1>${title ? `<p style="text-align:center;font-weight:700">${title}</p>` : ''}
        <label class="f" style="text-align:center">Passcode<input type="password" name="code" inputmode="numeric" autocomplete="current-password" maxlength="32" required
          style="font-size:26px;letter-spacing:0.3em;text-align:center"></label>
        <p class="err" role="alert"></p>
        <button class="btn primary block">Unlock</button>
        ${bioOn() ? `<button type="button" class="btn ghost block" data-bio>Use ${bioName()}</button>` : ''}
        ${cancelable ? '<button type="button" class="btn quiet" data-cancel>Cancel</button>' : '<button type="button" class="btn quiet" data-forgot>Forgot it?</button>'}
      </form>`;
    document.body.append(el);
    document.body.style.overflow = 'hidden';
    const input = el.querySelector('input'), err = el.querySelector('.err');
    const unlock = () => { if (!el.isConnected) return; misses = 0; shown = false; el.remove(); document.body.style.overflow = ''; done(true); };
    // With Face ID on, it asks right away and the keyboard stays down; "Use passcode" (or a failed scan) brings it up.
    let scanning = false;
    const scan = async () => {
      if (scanning) return;
      scanning = true;
      const r = await verifyBio(title || 'Unlock Heartmap');
      scanning = false;
      if (r?.ok) unlock();
      else if (el.isConnected) input.focus();
    };
    const b = el.querySelector('[data-bio]');
    if (b) { b.onclick = scan; setTimeout(scan, 150); }
    else setTimeout(() => input.focus(), 50);
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (Date.now() < waitUntil) { err.textContent = `Too many tries. Wait ${Math.ceil((waitUntil - Date.now()) / 1000)} seconds.`; return; }
      if (await checkLock(input.value)) {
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
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > AWAY) initBio().finally(() => lockScreen(opts));
  });
}
