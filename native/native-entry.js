// The only code that talks to Capacitor. The web app never imports native code: it reads globalThis.HeartmapNative
// when it is there, so ../public still runs as the PWA unchanged.
//  - api: where the worker lives (the app's own origin is capacitor://localhost, which has no /api).
//  - web: the address to put in invite and sign-in links, so they open for people without the app.
//  - Taps buzz through the Taptic Engine (navigator.vibrate does nothing on iPhone).
//  - The bar above the iOS keyboard is hidden; the layout doesn't move when the keyboard opens.
//  - The app syncs when it comes back to the front.
//  - Files (the import template, Export everything, the year picture) go to the share sheet: a download link in the
//    web view would open the file full screen with no way back.
//  - Face ID (BiometricPlugin.swift, iOS's LocalAuthentication) can unlock the app lock; the passcode stays the fallback.
//  - Private spaces' keys are also kept in the iOS Keychain (KeychainPlugin.swift), which outlives the web view's storage.
//  - Notifications come from Apple (@capacitor/push-notifications). What they say is encrypted for this phone;
//    NotifyExtension decrypts it with the key put in the Keychain here. Tapping one opens the page it names.
//  - Home Screen widgets (ios/App/Widgets) show what public/js/widget.js hands them through WidgetPlugin.swift; tapping
//    one opens the app at heartmap://in/<space>/moment/<id>, which becomes the route #/in/….
//  - The share sheet (ios/App/ShareExtension) leaves photos, videos, links and text for the app (ShareInboxPlugin.swift) and
//    opens it at heartmap://share; public/js/inbox.js asks where they go.
//  - Sign in with Apple (AppleSignInPlugin.swift) shows iOS's own sheet; the server checks what Apple answers.
//  - Automatic backups (public/js/backup.js) go to a folder chosen in the Files picker (BackupFolderPlugin.swift),
//    or else to Documents/Backups, which the Files app shows under
//    On My iPhone › Heartmap › Backups (UIFileSharingEnabled + LSSupportsOpeningDocumentsInPlace in Info.plist).
import { Capacitor, registerPlugin } from '@capacitor/core';

const Haptics = registerPlugin('Haptics');
const Keyboard = registerPlugin('Keyboard');
const App = registerPlugin('App');
const Filesystem = registerPlugin('Filesystem');
const Share = registerPlugin('Share');
const Keychain = registerPlugin('Keychain');
const Biometric = registerPlugin('Biometric');
const BackupFolder = registerPlugin('BackupFolder');
const PushNotifications = registerPlugin('PushNotifications');
const Widget = registerPlugin('Widget');
const AppleSignIn = registerPlugin('AppleSignIn');
const ShareInbox = registerPlugin('ShareInbox');

const base64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

/** Writes the file to the app's cache and opens the share sheet on it. Resolves 'shared', or false if closed. */
async function saveFile(blob, name, title) {
  const { uri } = await Filesystem.writeFile({ path: name, data: await base64(blob), directory: 'CACHE' });
  try { await Share.share({ title, files: [uri], dialogTitle: title }); return 'shared'; }
  catch (e) { if (/cancel/i.test(e?.message || '')) return false; throw e; }
}

/** Asks iOS for permission (only if `ask`) and for this phone's push address. Resolves the address, or null when
 *  notifications aren't allowed. `key` is what NotifyExtension decrypts the words with. */
async function enablePush(key, ask) {
  let { receive } = await PushNotifications.checkPermissions();
  if (receive === 'prompt' && ask) ({ receive } = await PushNotifications.requestPermissions());
  if (receive !== 'granted') return null;
  await Keychain.setShared({ key: 'push', value: key });
  const got = [];
  try {
    return await new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error("Apple didn't answer. Check your connection and try again.")), 15e3);
      const done = (fn) => (v) => { clearTimeout(timer); fn(v); };
      got.push(PushNotifications.addListener('registration', done((t) => res(t.value))));
      got.push(PushNotifications.addListener('registrationError', done((e) => rej(new Error(e?.error || "This iPhone couldn't turn on notifications.")))));
      Promise.all(got).then(() => PushNotifications.register()).catch(done(rej));
    });
  } finally { for (const h of got) Promise.resolve(h).then((l) => l.remove()).catch(() => {}); }
}
PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
  const to = notification?.data?.route;
  if (typeof to === 'string' && /^#\/(in\/[\w-]+\/)?[a-z]+$/.test(to)) location.hash = to;
}).catch(() => {});

// A tap on a widget, or the share sheet. Any app can open heartmap:// addresses, so they only ever lead to a page:
// nothing is taken from the address itself.
App.addListener('appUrlOpen', ({ url }) => {
  if (/^heartmap:\/\/share\/?$/.test(url || '')) return void dispatchEvent(new Event('heartmap:shared'));
  const to = /^heartmap:\/\/(in\/[\w-]+\/(?:home|moment\/[\w-]+))$/.exec(url || '');
  if (to) location.hash = `#/${to[1]}`;
}).catch(() => {});

const BACKUPS = 'Backups';
// The app's own folder (Files › On My iPhone › Heartmap › Backups), through the Filesystem plugin.
const appFolder = {
  write: (name, data, append) => (append
    ? Filesystem.appendFile({ path: `${BACKUPS}/.${name}.part`, data, directory: 'DOCUMENTS' })
    : Filesystem.writeFile({ path: `${BACKUPS}/.${name}.part`, data, directory: 'DOCUMENTS', recursive: true })),
  finish: async (name) => {
    await Filesystem.deleteFile({ path: `${BACKUPS}/${name}`, directory: 'DOCUMENTS' }).catch(() => {});
    await Filesystem.rename({ from: `${BACKUPS}/.${name}.part`, to: `${BACKUPS}/${name}`, directory: 'DOCUMENTS', toDirectory: 'DOCUMENTS' });
  },
  abort: (name) => Filesystem.deleteFile({ path: `${BACKUPS}/.${name}.part`, directory: 'DOCUMENTS' }),
  list: async () => (await Filesystem.readdir({ path: BACKUPS, directory: 'DOCUMENTS' })).files.map((f) => (typeof f === 'string' ? f : f.name)),
  remove: (name) => Filesystem.deleteFile({ path: `${BACKUPS}/${name}`, directory: 'DOCUMENTS' }),
};
// A folder the person chose in the Files picker (BackupFolderPlugin.swift): iCloud Drive, On My iPhone, a drive…
const pickedFolder = {
  write: (name, data, append) => BackupFolder.write({ name, data, append }),
  finish: (name) => BackupFolder.finish({ name }),
  abort: (name) => BackupFolder.abort({ name }),
  list: async () => (await BackupFolder.list()).files,
  remove: (name) => BackupFolder.remove({ name }),
};
const target = (where) => (where === 'picked' ? pickedFolder : appFolder);
const backup = {
  label: 'Files › On My iPhone › Heartmap › Backups',
  /** Writes the Blobs from `parts` (an async iterable) one after another into a .part file, then renames it into
   *  place, so a backup that fails halfway leaves nothing that looks finished. `where`: 'app' or 'picked'. */
  async write(name, parts, where = 'app') {
    const t = target(where);
    let started = false;
    try {
      for await (const blob of parts) {
        await t.write(name, await base64(blob), started);
        started = true;
      }
      await t.finish(name);
    } catch (e) {
      if (started) await t.abort(name).catch(() => {});
      throw e;
    }
  },
  list: (where = 'app') => target(where).list(),
  /** Asks iOS for time to finish if the app is closed while a backup runs. */
  holdOn: () => (Capacitor.getPlatform() === 'ios' ? BackupFolder.holdOn() : Promise.resolve()),
  letGo: () => (Capacitor.getPlatform() === 'ios' ? BackupFolder.letGo() : Promise.resolve()),
  remove: (name, where = 'app') => target(where).remove(name),
  /** The folder chosen in Files: { name } (null if none). pick() shows the picker; resolves { name } or null. */
  folder: Capacitor.getPlatform() === 'ios' ? {
    info: async () => { const r = await BackupFolder.info(); return r.name ? { name: r.name, path: r.path || r.name } : null; },
    pick: async () => { const r = await BackupFolder.pick(); return r.cancelled ? null : { name: r.name, path: r.path || r.name }; },
    clear: () => BackupFolder.clear(),
  } : null,
};

// What other apps shared: batches of { id, title, items }, each item { kind: 'text', text } { kind: 'photo', id, taken } or
// { kind: 'video', id, taken }.
const shared = {
  pending: async () => (await ShareInbox.pending()).batches,
  /** The same batches with each photo's and video's `file` in place (left out if it can't be read). */
  open: async (batches) => {
    const out = [];
    for (const b of batches) {
      const items = [];
      for (const it of b.items) {
        if (!['photo', 'video'].includes(it.kind)) { items.push(it); continue; }
        try {
          const video = it.kind === 'video', parts = [], bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
          if (!video) parts.push(bytes((await ShareInbox.photo({ id: it.id })).data));
          else for (let at = 0; ;) { const p = bytes((await ShareInbox.video({ id: it.id, at })).data); if (!p.length) break; parts.push(new Blob([p])); at += p.length; }
          const at = it.taken ? new Date(it.taken).getTime() : NaN;
          items.push({ ...it, file: new File(parts, video ? it.id.split('/')[1] : 'shared.jpg', { type: !video ? 'image/jpeg' : /mov$/.test(it.id) ? 'video/quicktime' : 'video/mp4', ...(at > 0 && { lastModified: at }) }) });
        } catch { /* gone, or unreadable */ }
      }
      out.push({ ...b, items });
    }
    return out;
  },
  discard: (ids) => ShareInbox.discard({ ids }),
};

globalThis.HeartmapNative = {
  api: 'https://heartmap.tonysapps.info',
  web: 'https://heartmap.tonysapps.info',
  platform: Capacitor.getPlatform(),
  saveFile,
  backup,
  push: { enable: enablePush },
  shared: Capacitor.getPlatform() === 'ios' ? shared : null,
  widget: Capacitor.getPlatform() === 'ios' ? { photos: async () => (await Widget.photos()).ids, set: (v) => Widget.set(v), clear: () => Widget.clear() } : null,
  apple: Capacitor.getPlatform() === 'ios' ? {
    /** Shows Apple's sheet. Resolves { id_token, code }, or null if it was closed. `nonce` is already hashed. */
    signIn: async (nonce) => { const r = await AppleSignIn.signIn({ nonce }); return r.cancelled ? null : { id_token: r.idToken, code: r.code }; },
  } : null,
  keychain: {
    get: async (key) => (await Keychain.get({ key })).value ?? null,
    set: (key, value) => Keychain.set({ key, value }),
    remove: (key) => Keychain.remove({ key }),
  },
  biometric: {
    /** 'faceID', 'touchID' or 'opticID' when it can be used now, else null. */
    kind: async () => { try { const { kind } = await Biometric.kind(); return kind && kind !== 'none' ? kind : null; } catch { return null; } },
    /** { ok, reason }: reason is 'fallback' (Use passcode), 'cancel', 'unavailable' (no iPhone passcode) or 'failed'.
     *  devicePasscode lets the iPhone's own passcode stand in when Face ID can't. */
    verify: async (reason, { devicePasscode = false } = {}) => { try { return await Biometric.verify({ reason, devicePasscode }); } catch { return { ok: false, reason: 'failed' }; } },
  },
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
  Keyboard.addListener('keyboardDidShow', () => {
    reveal(false);
    dispatchEvent(new Event('heartmap:keyboard')); // a journal entry keeps its own line in view (public/js/journal.js)
  }).catch(() => {});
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
