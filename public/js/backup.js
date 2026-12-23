// Automatic backups in the iPhone app: a .zip with everything (the same JSON as "Export everything", plus every photo
// stored in Heartmap under photos/), saved on a schedule into a folder chosen in the Files picker (iCloud Drive, On My
// iPhone, a drive…), or else the app's own folder, which the Files app shows under On My iPhone › Heartmap › Backups.
// If the chosen folder can't be reached, that backup goes to the app's own folder and the card says so. Only the newest few are kept. The zip imports back as it is (Import a file).
// iOS doesn't let a web view run on a timer while the app is closed, so a backup that is due is made the next time
// the app opens or comes back to the front (and every hour while it stays open).
// Settings live on this device only (localStorage), like the app lock.
import * as S from './store.js';
import { zipWriter } from './zip.js';

const KEY = 'heartmap-backup';
export const EVERY = { daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
// A little short of the full period, so a backup made at 9:05 yesterday is due again when the app opens at 9:00 today.
const GAP = { daily: 20 * 3600e3, weekly: 7 * 86400e3 - 4 * 3600e3, monthly: 30 * 86400e3 - 4 * 3600e3 };
export const KEEP = [5, 10, 30];
export const PREFIX = 'heartmap-backup-';

const native = () => globalThis.HeartmapNative?.backup;
export const available = () => !!native();
export const canPick = () => !!native()?.folder;
/** Where backups go, for the card: the chosen folder's name, or the app's own folder. */
export const folderLabel = (s = settings()) => (s.folder ? `${s.folder} (the folder you chose in Files)` : native()?.label || 'Files');

/** Shows the Files picker. Resolves the settings with the new folder, or null if the picker was closed. */
export async function pickFolder() {
  const r = await native().folder.pick();
  return r ? saveSettings({ folder: r.name, warning: null }) : null;
}
/** Back to the app's own folder. */
export async function useAppFolder() {
  await native()?.folder?.clear().catch(() => {});
  return saveSettings({ folder: null, warning: null });
}
/** Keeps the folder name on the card in step with iOS (the folder may have been renamed or deleted). */
export async function checkFolder() {
  const f = native()?.folder;
  if (!f) return settings();
  const name = await f.info().catch(() => null);
  return name === settings().folder ? settings() : saveSettings({ folder: name });
}

export function settings() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* bad value */ }
  return { every: 'off', keep: 5, last: 0, error: null, folder: null, warning: null, ...(s && typeof s === 'object' ? s : {}) };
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
/** heartmap-backup-2026-12-18-0930.zip: names sort oldest to newest. In several spaces, each has its own file with
 *  the space's name (and a bit of its id, since two can share a name) at the end. */
export function fileName(d = new Date(), space = null) {
  const words = space && `${space.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)}-${space.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 4)}`.replace(/^-/, '');
  return `${PREFIX}${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${words ? `-${words}` : ''}.zip`;
}
/** The backups to delete so that only the newest `keep` remain, counting the files of one run (one per space) as one.
 *  Other files in the folder are never touched. */
export function toPrune(names, keep) {
  const run = (n) => n.slice(PREFIX.length, PREFIX.length + 15);
  const ours = names.filter((n) => n.startsWith(PREFIX) && /\.(zip|json)$/.test(n)).sort();
  const runs = [...new Set(ours.map(run))];
  const old = new Set(runs.slice(0, Math.max(0, runs.length - keep)));
  return ours.filter((n) => old.has(run(n)));
}

/** The photos/<id>.jpg names the export lists (photos stored in Heartmap; links stay links). */
export const photoFiles = (data) => [...new Set([...[...(data.moments || []), ...(data.wall || [])].flatMap((m) => m.photos || []), ...(data.people || []).map((p) => p.picture)].filter((p) => /^photos\/[\w-]+\.jpg$/.test(p)))];

/**
 * The backup zip as Blobs of about `chunk` bytes, so the app writes it a piece at a time instead of holding it all.
 * `photo(id)` fetches one photo; one that can't be fetched is left out and counted in `stats.missing`.
 */
export async function* zipParts(json, photo, stats = {}, chunk = 2e6) {
  const z = zipWriter();
  let buf = [], size = 0;
  const take = (blobs) => { for (const b of blobs) { buf.push(b); size += b.size; } };
  const flush = () => { const b = new Blob(buf); buf = []; size = 0; return b; };
  take(await z.add('heartmap.json', json));
  stats.photos = 0; stats.missing = 0;
  for (const name of photoFiles(JSON.parse(json))) {
    const blob = await photo(name.slice(7, -4)).catch(() => null);
    if (blob) { take(await z.add(name, blob)); stats.photos++; } else stats.missing++;
    if (size >= chunk) yield flush();
  }
  take([z.finish()]);
  yield flush();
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
      const at = new Date(), total = { photos: 0, missing: 0 };
      let where = settings().folder && n.folder ? 'picked' : 'app', warning = null;
      const spaces = S.many() ? S.state.spaces.slice() : [{ id: S.state.spaceId }];
      for (const space of spaces) {
        const base = `/api/spaces/${space.id}`;
        const json = await (await S.api('GET', `${base}/export?files=1`, undefined, { raw: true })).text();
        const photo = async (id) => (await S.api('GET', `${base}/photos/${id}`, undefined, { raw: true })).blob();
        const name = fileName(at, spaces.length > 1 ? space : null);
        let stats = {};
        try { await n.write(name, zipParts(json, photo, stats), where); }
        catch (e) {
          if (where !== 'picked') throw e;
          // The chosen folder is gone or out of reach (an unplugged drive, iCloud signed out): keep the backup anyway.
          warning = `Couldn't save to ${settings().folder} (${e?.message || 'unknown error'}), so this backup went to ${native().label}. Choose the folder again if it moved.`;
          where = 'app'; stats = {};
          await n.write(name, zipParts(json, photo, stats), where);
        }
        total.photos += stats.photos; total.missing += stats.missing;
      }
      const s = settings();
      for (const old of toPrune(await n.list(where).catch(() => []), s.keep)) await n.remove(old, where).catch(() => {});
      return saveSettings({ last: Date.now(), error: null, warning, photos: total.photos, missing: total.missing });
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
  checkFolder().catch(() => {}).finally(() => { after(); check(); });
}
