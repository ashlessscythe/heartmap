// App lock: a passcode for this device. It keeps a person who picks up the phone out of Heartmap; it doesn't
// encrypt anything (the data on the server is still guarded by the device's sign-in). Only a salted PBKDF2 hash
// of the passcode is kept, in this browser's localStorage. Locks on open and after a minute in the background.

const KEY = 'heartmap-lock';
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
export const clearLock = () => localStorage.removeItem(KEY);

let shown = false, hiddenAt = 0, misses = 0, waitUntil = 0;

/** Shows the lock screen if a passcode is set; resolves once it's unlocked. */
export function lockScreen({ onForgot } = {}) {
  if (!lockOn() || shown) return Promise.resolve();
  shown = true;
  return new Promise((done) => {
    const el = document.createElement('div');
    el.className = 'lock';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Heartmap is locked');
    el.innerHTML = `<form class="lock-box">
        <h1 class="wordmark" style="font-size:34px">heartmap</h1>
        <label class="f" style="text-align:center">Passcode<input type="password" name="code" inputmode="numeric" autocomplete="current-password" maxlength="32" required
          style="font-size:26px;letter-spacing:0.3em;text-align:center"></label>
        <p class="err" role="alert"></p>
        <button class="btn primary block">Unlock</button>
        <button type="button" class="btn quiet" data-forgot>Forgot it?</button>
      </form>`;
    document.body.append(el);
    document.body.style.overflow = 'hidden';
    const input = el.querySelector('input'), err = el.querySelector('.err');
    setTimeout(() => input.focus(), 50);
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (Date.now() < waitUntil) { err.textContent = `Too many tries. Wait ${Math.ceil((waitUntil - Date.now()) / 1000)} seconds.`; return; }
      if (await checkLock(input.value)) {
        misses = 0; shown = false; el.remove(); document.body.style.overflow = ''; done();
      } else {
        misses++;
        if (misses % 5 === 0) waitUntil = Date.now() + 30e3 * (misses / 5);
        err.textContent = 'That isn\'t it.'; input.value = ''; input.focus();
        el.querySelector('.lock-box').animate([{ transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'none' }], { duration: 240 });
      }
    });
    el.querySelector('[data-forgot]').onclick = () => onForgot?.();
  });
}

/** Locks again when the app comes back after a minute away. */
export function watchLock(opts) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > AWAY) lockScreen(opts);
  });
}
