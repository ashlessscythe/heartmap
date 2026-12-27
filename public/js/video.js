// Short videos: vertical clips of up to a minute, added wherever photos are. The phone makes each one ready to share
// before it is uploaded: cut to length, shrunk to 720p, turned into an MP4 every phone plays, and without what a camera
// writes into the file (where it was taken, which phone). Mediabunny (vendor/mediabunny, MPL-2.0) does that with the
// browser's own codecs; it's only loaded once someone adds a video.
import { esc, icon, shrinkPhoto, toast } from './util.js';

export const MAX_SECONDS = 60;
export const PART = 4e6;          // how big a piece is uploaded at a time (the server takes 12)
const MAX_BYTES = 12 * PART;
const LONG_SIDE = 1280;
const NAME = /\.(mp4|mov|m4v|webm)$/i;
export const isVideo = (f) => /^video\//.test(f?.type || '') || (!f?.type && NAME.test(f?.name || ''));
/** What a file input for photos and videos takes. */
export const ACCEPT = 'image/*,video/*';
export const clock = (ms) => { const s = Math.max(1, Math.round((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** "3 photos", "1 video" or "4 photos and videos", for a list of files or photo rows. */
export function countOf(list) {
  const n = list.length, v = list.filter((x) => x.video || isVideo(x)).length;
  return !v ? `${n} ${n === 1 ? 'photo' : 'photos'}` : v === n ? `${n} ${n === 1 ? 'video' : 'videos'}` : `${n} photos and videos`;
}
/** The play mark and length on a video's still. Nothing for a photo. */
export const playBadge = (p) => (p?.video ? `<span class="vid" aria-hidden="true">${icon('play', 11, 'style="fill:currentColor"')}${p.duration ? clock(p.duration) : ''}</span>` : '');
/** Taller than wide: drawn upright where there is room. */
export const isTall = (p) => !!p?.video && p.height > p.width;

let lib = null;
const load = () => (lib ??= import('../vendor/mediabunny/mediabunny.js').catch((e) => { lib = null; throw e; }));
const UNREADABLE = 'That video can’t be read on this device.';
/** Why a video can't be added, in words to show. */
class CantAdd extends Error {}
const open = (m, blob) => new m.Input({ source: new m.BlobSource(blob), formats: [m.MP4, m.QTFF, m.WEBM, m.MATROSKA] });
const closing = (input) => { try { input.dispose?.(); } catch { /* closed already */ } };

/** What a video file is: { seconds, width, height }. Throws if it can't be read. */
async function look(m, input) {
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (!track) throw new CantAdd(UNREADABLE);
  const [seconds, width, height] = [await input.computeDuration(), await track.getDisplayWidth(), await track.getDisplayHeight()];
  if (!(seconds > 0 && width && height)) throw new CantAdd(UNREADABLE);
  return { track, seconds, width, height };
}
/** A picture from the video, `at` seconds in, as a canvas no larger than `max`. */
async function still(m, { track, width, height }, at, max) {
  const k = Math.min(1, max / Math.max(width, height));
  const sink = new m.CanvasSink(track, { width: Math.round(width * k), height: Math.round(height * k), fit: 'fill' });
  const got = await sink.getCanvas((await track.getFirstTimestamp()) + at) || await sink.getCanvas(await track.getFirstTimestamp());
  if (!got) throw new CantAdd(UNREADABLE);
  return got.canvas;
}
async function toFile(canvas) {
  const blob = canvas.convertToBlob ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 })
    : await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
  return new File([blob], 'still.jpg', { type: 'image/jpeg' });
}

/** For a file just picked: { seconds, poster (an object URL) }. Throws if it can't be read. */
export async function peek(file) {
  const m = await load(), input = open(m, file);
  try {
    const v = await look(m, input);
    const start = file.clip?.start || 0;
    return { seconds: v.seconds, poster: URL.createObjectURL(await toFile(await still(m, v, start + Math.min(0.3, v.seconds / 10), 480))) };
  } finally { closing(input); }
}

/**
 * Makes a picked video ready to upload: { full, thumb, width, height, taken_at (as shrinkPhoto), video, duration, silent }.
 * full and thumb are a still from it; video is an MP4. file.clip.start says which minute of a longer one.
 */
export async function shrinkVideo(file, onProgress = () => {}) {
  const m = await load(), input = open(m, file);
  try {
    const v = await look(m, input);
    const start = Math.max(0, Math.min(file.clip?.start || 0, v.seconds - 1)), first = await v.track.getFirstTimestamp();
    const from = Math.max(0, first) + start, seconds = Math.min(MAX_SECONDS, v.seconds - from);
    const k = Math.min(1, LONG_SIDE / Math.max(v.width, v.height)), even = (n) => Math.max(2, 2 * Math.round((n * k) / 2));
    const width = even(v.width), height = even(v.height);
    const stats = await v.track.computePacketStats(120).catch(() => null);
    const audio = await input.getPrimaryAudioTrack().catch(() => null);
    const codec = await v.track.getCodec(), size = { width, height };
    const fps = stats?.averagePacketRate > 35 ? 30 : undefined;
    const rate = Math.round(Math.max(6e5, width * height * 30 * 0.095)); // about 2.6 Mbit/s at 720p
    const enc = typeof VideoEncoder === 'undefined' ? null
      : await m.canEncodeVideo('avc', { ...size, bitrate: rate }) ? 'avc' : await m.canEncodeVideo('vp9', { ...size, bitrate: rate }) ? 'vp9' : null;
    // One that's already small enough is copied as it is (only repacked): quicker, and no quality lost.
    const small = codec === 'avc' && k === 1 && !fps && stats?.averageBitrate <= rate * 1.4;
    if (!enc && codec !== 'avc') throw new CantAdd('This device can’t make that video ready to share. Updating iOS or your browser helps.');
    const target = new m.BufferTarget();
    const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const work = await m.Conversion.init({
      input, output, tracks: 'primary', tags: {}, showWarnings: false,
      ...(start > 0 || v.seconds - from > MAX_SECONDS + 0.05 ? { trim: { start: from, end: from + seconds } } : {}),
      // Sound may be cut a few hundredths of a second off, so that it's copied: older iPhones can't encode it again.
      copy: { shiftTolerance: 0.1, boundaryTolerance: 0.1 },
      video: small || !enc ? {} : { ...size, fit: 'fill', codec: enc, bitrate: rate, frameRate: fps, forceTranscode: true, allowTransformationMetadata: false },
      audio: audio && ['aac', 'opus', 'mp3'].includes(await audio.getCodec()) ? {} : { codec: await m.canEncodeAudio('aac') ? 'aac' : 'opus' },
    });
    if (!work.isValid || !work.utilizedTracks.some((t) => t.type === 'video')) throw new CantAdd(UNREADABLE);
    work.onProgress = (p) => onProgress(Math.min(1, p));
    await work.execute();
    const video = new Blob([target.buffer], { type: 'video/mp4' });
    if (video.size > MAX_BYTES) throw new CantAdd('That video is too big to share. Try a shorter one.');
    // The still comes from the finished clip, so it's as it will play.
    const done = open(m, video);
    let clip, shot;
    try {
      clip = await look(m, done);
      shot = await shrinkPhoto(await toFile(await still(m, clip, Math.min(0.3, clip.seconds / 10), LONG_SIDE)));
    } finally { closing(done); }
    return { ...shot, width: clip.width, height: clip.height, taken_at: file.lastModified ? new Date(file.lastModified).toISOString() : null,
      video, duration: Math.min(MAX_SECONDS * 1000, Math.round(clip.seconds * 1000)), silent: !!audio && !work.utilizedTracks.some((t) => t.type === 'audio') };
  } finally { closing(input); }
}

// ---------- getting one ready, on screen ----------

/** Makes a photo or video ready to upload. A video takes a while, so a line at the bottom says how far it is. */
export async function ready(file) {
  if (!isVideo(file)) return shrinkPhoto(file);
  const pill = document.createElement('div');
  pill.className = 'toast working';
  pill.setAttribute('role', 'status');
  pill.innerHTML = '<span>Getting your video ready… Keep Heartmap open.</span><i><b></b></i>';
  document.body.append(pill);
  // The screen going dark would stop it halfway.
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    const s = await shrinkVideo(file, (p) => { pill.querySelector('b').style.width = `${Math.round(p * 100)}%`; });
    if (s.silent) setTimeout(() => toast('Added without sound: this device can’t convert it.', 4500), 300);
    return s;
  } finally { pill.remove(); lock?.release().catch(() => {}); }
}
/** What to say when a picked file couldn't be added. */
export const unread = (file, e) => (!isVideo(file) ? 'One photo could not be read.' : e instanceof CantAdd ? e.message : UNREADABLE);

/**
 * A file picked for a form: { id, file, preview, video, duration }. A video's still comes a moment later: `redraw` is
 * called with the entry then, or with null in its place (and a toast) if it can't be read.
 */
export function picked(id, file, redraw) {
  if (!isVideo(file)) return { id, file, preview: URL.createObjectURL(file) };
  const x = { id, file, preview: BLANK, video: 1, duration: 0 };
  peek(file).then(async (v) => {
    x.preview = v.poster;
    x.duration = Math.min(MAX_SECONDS, v.seconds) * 1000;
    redraw(x);
    if (v.seconds > MAX_SECONDS + 0.5 && !file.clip && await trim(file, v)) {
      URL.revokeObjectURL(x.preview);
      x.preview = (await peek(file)).poster;
      redraw(x);
    }
  }).catch((e) => { toast(unread(file, e), 4000); redraw(null, id); });
  return x;
}
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
/** For files that are added straight away: asks which minute of the long ones to keep. */
export async function trimAll(files) {
  for (const f of files) if (isVideo(f) && !f.clip) {
    const v = await peek(f).catch(() => null); // one that can't be read says so when it's added
    if (v && v.seconds > MAX_SECONDS + 0.5) await trim(f, v);
    if (v) URL.revokeObjectURL(v.poster);
  }
}

let asking = Promise.resolve();
/** Asks which minute of a long video to keep and notes it on the file. Resolves whether it isn't just the first one. */
function trim(file, v) {
  const mine = asking.then(() => ask(file, v));
  asking = mine.catch(() => {});
  return mine;
}
function ask(file, { seconds, poster }) {
  return new Promise((done) => {
    const last = Math.max(0, Math.floor(seconds - MAX_SECONDS)), url = URL.createObjectURL(file);
    const back = document.activeElement;
    const box = document.createElement('div');
    box.className = 'space-menu trim';
    const span = (s) => `${s ? clock(s * 1000) : '0:00'} to ${clock((s + MAX_SECONDS) * 1000)}`;
    box.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="Pick which minute to keep"><h3>Which minute?</h3><p class="small muted">Videos here can be up to a minute, and this one is ${esc(clock(seconds * 1000))}. Slide to pick the part to keep.</p>
      <video muted playsinline preload="auto" poster="${poster}" src="${url}"></video>
      <input type="range" min="0" max="${last}" step="1" value="0" aria-label="Where it starts"><p class="small" role="status"><b>${span(0)}</b></p>
      <button type="button" class="btn primary block">Keep this part</button></div>`;
    document.body.append(box);
    const vid = box.querySelector('video'), at = box.querySelector('input');
    const seek = () => { vid.currentTime = Number(at.value) + 0.01; vid.play().catch(() => {}); };
    at.addEventListener('input', () => { box.querySelector('b').textContent = span(Number(at.value)); at.setAttribute('aria-valuetext', span(Number(at.value))); vid.pause(); vid.currentTime = Number(at.value) + 0.01; });
    at.addEventListener('change', seek);
    vid.addEventListener('timeupdate', () => { if (vid.currentTime > Number(at.value) + MAX_SECONDS) seek(); });
    box.querySelector('button').addEventListener('click', () => {
      const start = Number(at.value);
      file.clip = { start };
      vid.removeAttribute('src'); vid.load();
      URL.revokeObjectURL(url);
      box.remove();
      back?.focus?.({ preventScroll: true });
      done(start > 0);
    });
    at.focus({ preventScroll: true });
    vid.play().catch(() => {});
  });
}
