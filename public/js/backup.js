// Automatic backups in the iPhone app: the same file as "Export everything", saved on a schedule into the app's own
// folder, which the Files app shows under On My iPhone › Heartmap › Backups. Only the newest few are kept.
// iOS doesn't let a web view run on a timer while the app is closed, so a backup that is due is made the next time
// the app opens or comes back to the front (and every hour while it stays open).
// Settings live on this device only (localStorage), like the app lock.
import * as S from './store.js';

const KEY = 'heartmap-backup';
export const EVERY = { daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
// A little short of the full period, so a backup made at 9:05 yesterday is due again when the app opens at 9:00 today.
const GAP = { daily: 20 * 3600e3, weekly: 7 * 86400e3 - 4 * 3600e3, monthly: 30 * 86400e3 - 4 * 3600e3 };
export const KEEP = [5, 10, 30];
export const PREFIX = 'heartmap-backup-';

const native = () => globalThis.HeartmapNative?.backup;
export const available = () => !!native();
export const folderLabel = () => native()?.label || 'Files';

export function settings() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* bad value */ }
  return { every: 'off', keep: 10, last: 0, error: null, ...(s && typeof s === 'object' ? s : {}) };
}
export function saveSettings(patch) {
  const s = { ...settings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
  return s;
}

export function due(s = settings(), now = Date.now()) {
  return s.every in GAP && now - (s.last || 0) >= GAP[s.every];
}

const pad = (n) => String(n).padStart(2, '0');
/** heartmap-backup-2026-12-18-0930.json: names sort oldest to newest. */
export function fileName(d = new Date()) {
  return `${PREFIX}${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}
/** The backups to delete so that only the newest `keep` remain. Other files in the folder are never touched. */
export function toPrune(names, keep) {
  const ours = names.filter((n) => n.startsWith(PREFIX) && n.endsWith('.json')).sort();
  return ours.slice(0, Math.max(0, ours.length - keep));
}

let running = null;
/** Makes a backup now. Resolves the settings after it, with `error` set if it failed. */
export function backUp() {
  if (running) return running;
  running = (async () => {
    const n = native();
    try {
      if (!n) throw new Error('Automatic backups need the Heartmap app.');
      if (!S.state.spaceId) throw new Error('Nothing to back up yet.');
      const r = await S.api('GET', `/api/spaces/${S.state.spaceId}/export`, undefined, { raw: true });
      await n.write(fileName(), await r.text());
      const s = settings();
      for (const old of toPrune(await n.list().catch(() => []), s.keep)) await n.remove(old).catch(() => {});
      return saveSettings({ last: Date.now(), error: null });
    } catch (e) {
      return saveSettings({ error: e?.message || 'The backup failed.' });
    } finally { running = null; }
  })();
  return running;
}

/** Backs up if one is due and the app is signed in and online. Resolves true if it made one. */
export async function backUpIfDue() {
  if (!available() || running || !S.state.token || !S.state.spaceId || !navigator.onLine || !due()) return false;
  const s = await backUp();
  return !s.error;
}

let watching = false;
/** Checks when the app starts, comes back to the front, and hourly while open. `after` runs after each new backup. */
export function watch(after = () => {}) {
  if (watching || !available()) return;
  watching = true;
  const check = () => backUpIfDue().then((made) => { if (made) after(); }).catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(check, 3000); });
  setInterval(check, 3600e3);
  check();
}
