// The only code that talks to Capacitor. The web app never imports native code: it reads globalThis.HeartmapNative
// when it is there, so ../public still runs as the PWA unchanged.
//  - api: where the worker lives (the app's own origin is capacitor://localhost, which has no /api).
//  - web: the address to put in invite and sign-in links, so they open for people without the app.
//  - Taps buzz through the Taptic Engine (navigator.vibrate does nothing on iPhone).
//  - The bar above the iOS keyboard is hidden; the layout doesn't move when the keyboard opens.
//  - The app syncs when it comes back to the front.
import { Capacitor, registerPlugin } from '@capacitor/core';

const Haptics = registerPlugin('Haptics');
const Keyboard = registerPlugin('Keyboard');
const App = registerPlugin('App');

globalThis.HeartmapNative = {
  api: 'https://heartmap.tonysapps.info',
  web: 'https://heartmap.tonysapps.info',
  platform: Capacitor.getPlatform(),
};

if (Capacitor.getPlatform() === 'ios') Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => {});

// The web view isn't resized for the keyboard ("resize": "none"), so it would cover a comment box or form field low on
// the screen. While it is up, pad the page and the open sheet (--kb in style.css) by its height and scroll the field
// into view inside whichever of them it is in.
if (Capacitor.getPlatform() !== 'web') {
  const field = () => { const a = document.activeElement; return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) ? a : null; };
  const reveal = (smooth) => { const f = field(); if (f) f.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' }); };
  Keyboard.addListener('keyboardWillShow', ({ keyboardHeight }) => {
    const h = `${keyboardHeight || 0}px`;
    document.documentElement.style.setProperty('--kb', h);
    document.body.style.paddingBottom = h;
    requestAnimationFrame(() => reveal(true));
  }).catch(() => {});
  Keyboard.addListener('keyboardDidShow', () => reveal(false)).catch(() => {});
  Keyboard.addListener('keyboardWillHide', () => {
    document.documentElement.style.removeProperty('--kb');
    document.body.style.paddingBottom = '';
  }).catch(() => {});
  // iOS can leave the page scrolled past its end once the padding is gone: snap back to a real position.
  Keyboard.addListener('keyboardDidHide', () => {
    const y = Math.min(scrollY, Math.max(0, document.documentElement.scrollHeight - innerHeight));
    scrollTo(0, y + 1); scrollTo(0, y);
  }).catch(() => {});
}

try {
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => {
    const ms = Array.isArray(p) ? p.reduce((a, b) => a + b, 0) : Number(p) || 0;
    if (ms > 0) Haptics.impact({ style: ms > 80 ? 'HEAVY' : 'MEDIUM' }).catch(() => {});
    return true;
  } });
} catch { /* read-only */ }

App.addListener('appStateChange', ({ isActive }) => {
  if (isActive) document.dispatchEvent(new Event('visibilitychange'));
}).catch(() => {});
// Android's back button goes back through the app's own history.
App.addListener('backButton', ({ canGoBack }) => { if (canGoBack) history.back(); else App.exitApp(); }).catch(() => {});
