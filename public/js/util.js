// Small helpers shared by every screen.

import { autoTitle, plain } from './rich.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Words people typed, as HTML: line breaks kept, and web links (http and https only) made tappable, shown short. */
export function linked(text) {
  return String(text ?? '').split(/(https?:\/\/[^\s<>"]+)/i).map((part, i) => {
    if (i % 2 === 0) return esc(part).replace(/\n/g, '<br>');
    let url = part, after = '';
    // Punctuation after a link isn't part of it, and nor is a bracket it was put in.
    for (let m; (m = /[.,;:!?'’”…*]$/.exec(url) || (/\)$/.test(url) && !url.includes('(') && [')']));) { url = url.slice(0, -m[0].length); after = m[0] + after; }
    const label = url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
    if (!label) return esc(part);
    return `<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label.length > 42 ? `${label.slice(0, 41)}…` : label)}</a>${esc(after)}`;
  }).join('');
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12));

export const KINDS = {
  date: { label: 'Date', color: '#E0607E', soft: '#FBE1E7' },
  happening: { label: 'Happening', color: '#5B8DEF', soft: '#DDE8FC' },
  journal: { label: 'Journal', color: '#9A6B4F', soft: '#F0E4DA' },
  trip: { label: 'Trip', color: '#D98A1F', soft: '#FCEBD2' },
  milestone: { label: 'Milestone', color: '#3FA39A', soft: '#D7F0EC' },
  plan: { label: 'Plan', color: '#8E7CE0', soft: '#E6E0FA' },
};
export const COLORS = ['#F29A5B', '#F2A3B5', '#8E7CE0', '#3FA39A', '#E9A23B', '#5B8DEF', '#C76BB8', '#6FAF5B', '#E58B7B', '#5BB8D4', '#B39A5E', '#A9A3F0'];

const H = 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z';
export const STICKERS = {
  heart: { label: 'Heart', svg: `<path d="${H}" fill="#E0607E"/>` },
  star: { label: 'Star', svg: '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z" fill="#E9A23B"/>' },
  laugh: { label: 'Laughing', svg: '<g fill="none" stroke="#3FA39A" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 14c1 2 2.5 3 4 3s3-1 4-3M9 9.5h.01M15 9.5h.01"/></g>' },
  cozy: { label: 'Cozy', svg: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="#8E7CE0" stroke-width="2.2" stroke-linecap="round"/>' },
  spicy: { label: 'Spicy', svg: '<path d="M12 21c4 0 6-3 6-6 0-4-4-6-4-11-3 2-5 5-5 8-1-1-2-2-2-3-1 2-1 3-1 5 0 4 2 7 6 7z" fill="none" stroke="#E07A3F" stroke-width="2.2" stroke-linejoin="round"/>' },
  sparkle: { label: 'Sparkle', svg: '<path d="M12 3c.6 4.2 1.8 5.4 6 6-4.2.6-5.4 1.8-6 6-.6-4.2-1.8-5.4-6-6 4.2-.6 5.4-1.8 6-6zM18.5 15c.3 1.7.8 2.2 2.5 2.5-1.7.3-2.2.8-2.5 2.5-.3-1.7-.8-2.2-2.5-2.5 1.7-.3 2.2-.8 2.5-2.5z" fill="#5B8DEF"/>' },
  flower: { label: 'Flower', svg: '<g fill="#F2A3B5"><circle cx="12" cy="6.5" r="3.5"/><circle cx="17.2" cy="10.3" r="3.5"/><circle cx="15.2" cy="16.4" r="3.5"/><circle cx="8.8" cy="16.4" r="3.5"/><circle cx="6.8" cy="10.3" r="3.5"/></g><circle cx="12" cy="12" r="2.6" fill="#E9A23B"/>' },
  coffee: { label: 'Coffee', svg: '<g fill="none" stroke="#8A5A44" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M9 3.5c0 1 1 1.5 1 2.5M12.5 3.5c0 1 1 1.5 1 2.5"/></g>' },
};
export const sticker = (name, size = 24) => STICKERS[name]
  ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" role="img" aria-label="${STICKERS[name].label}">${STICKERS[name].svg}</svg>` : '';

const PATHS = {
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  map: '<path d="M9 4L4 6v14l5-2 6 2 5-2V4l-5 2z"/><path d="M9 4v14M15 6v14"/>',
  gallery: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9.5" cy="9.5" r="1.8"/><path d="M20 15l-4.5-4.5L6 20"/>',
  us: '<circle cx="9" cy="9" r="3.2"/><circle cx="16.5" cy="10" r="2.6"/><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8M14.5 14.6c2.6-.4 5 .9 5.8 4.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  heart: `<path d="${H}"/>`,
  back: '<path d="M15 5l-7 7 7 7"/>',
  link: '<path d="M10 13.5a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6"/><path d="M14 10.5a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  pin: '<path d="M12 21s-6-5.6-6-11a6 6 0 1 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  star: '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>',
  locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="7"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z"/>',
  gift: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M3 10h18M12 10v10M12 10c-1.5-4-6-4.5-6-2s3.5 2 6 2zM12 10c1.5-4 6-4.5 6-2s-3.5 2-6 2z"/>',
  wall: '<rect x="4" y="4" width="16" height="13" rx="4"/><path d="M9 17v3.5l4-3.5M8.5 9h7M8.5 12.5h4"/>',
  smile: '<circle cx="12" cy="12" r="8"/><path d="M8.8 14c.8 1.2 1.9 1.8 3.2 1.8s2.4-.6 3.2-1.8M9.3 10h.01M14.7 10h.01"/>',
  bullets: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="3"/>',
  numbers: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4.500 5.200 4v4.500M4 15.500h2.200L4 19h2.400" stroke-width="1.500"/>',
  quote: '<path d="M10 7c-3 .5-4.500 2.500-4.500 5.500V17H10v-4.500H7.500M19 7c-3 .5-4.500 2.500-4.500 5.500V17H19v-4.500h-2.500"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeoff: '<path d="M4 4l16 16M9.9 5.8A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.3 7.6A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.4 9.4 0 0 0 4-.9"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 21h4"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  reply: '<path d="M9 6l-5 5 5 5"/><path d="M4 11h9a7 7 0 0 1 7 7"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 8.5V6A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
  select: '<path d="M9 4h6M9 20h6M12 4v16"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  flag: '<path d="M6 21V4h11l-2 4 2 4H6"/>',
  bin: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  grip: '<path d="M5 8h14M5 12h14M5 16h14"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
};
export const icon = (name, size = 22, extra = '') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${PATHS[name] || ''}</svg>`;

// ---- dates (moments use local wall time: YYYY-MM-DD or YYYY-MM-DDTHH:MM) ----
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const parseDay = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const dayOf = (m) => m.starts_at.slice(0, 10);
export const timeOf = (m) => m.starts_at.slice(11, 16) || '';
export const startMs = (m) => { const d = parseDay(m.starts_at); const t = timeOf(m); if (t) d.setHours(+t.slice(0, 2), +t.slice(3)); else d.setHours(12); return d.getTime(); };
export const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400e3);
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function fmtDay(s, opts = {}) {
  const d = parseDay(s);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday: opts.weekday ? 'short' : undefined, month: 'short', day: 'numeric', year: sameYear && !opts.year ? undefined : 'numeric' });
}
export function fmtTime(t) {
  if (!t) return '';
  const d = new Date(2000, 0, 1, +t.slice(0, 2), +t.slice(3));
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
export function fmtWhen(m) {
  const parts = [fmtDay(dayOf(m), { weekday: true })];
  if (timeOf(m)) parts.push(fmtTime(timeOf(m)));
  if (m.ends_at && m.ends_at !== dayOf(m)) parts[0] += ` – ${fmtDay(m.ends_at)}`;
  return parts.join(' · ');
}
export function countdown(m) {
  const n = daysBetween(today(), dayOf(m));
  if (n <= 0) {
    if (!timeOf(m)) return 'Today';
    const h = Math.round((startMs(m) - Date.now()) / 3600e3);
    return h <= 0 ? 'Now' : h === 1 ? '1 hour' : `${h} hours`;
  }
  return n === 1 ? 'Tomorrow' : `${n} days`;
}
/** A moment's note as words alone: journal entries keep their formatting as marks in the text. */
export const noteWords = (m) => (m.kind === 'journal' ? plain(m.note) : m.note || '');
/** A journal entry without a title is called by how it starts. */
export const isAutoTitle = (m) => m.kind === 'journal' && !!m.note && m.title === autoTitle(m.note);
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---- anniversaries (yearly milestones) ----
/** The day a yearly moment falls on in a year (Feb 29 becomes Feb 28 in other years). */
export function onYear(m, year) {
  const md = dayOf(m).slice(5);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${md === '02-29' && !leap ? '02-28' : md}`;
}
/** The next time a yearly moment comes round, today included: { day, years, days }. Null before its first year. */
export function nextAnniversary(m, from = today()) {
  const start = Number(dayOf(m).slice(0, 4)), y = Number(from.slice(0, 4));
  let day = onYear(m, y);
  if (day < from) day = onYear(m, y + 1);
  const years = Number(day.slice(0, 4)) - start;
  return years >= 1 ? { day, years, days: daysBetween(from, day) } : null;
}
/** Someone's next birthday, today included: { day, days, turns } (turns is null when the year isn't known), or null. */
export function nextBirthday(p, from = today()) {
  if (!p?.birthday) return null;
  const on = (y) => onYear({ starts_at: `2000-${p.birthday}` }, y);
  const y = Number(from.slice(0, 4));
  let day = on(y);
  if (day < from) day = on(y + 1);
  return { day, days: daysBetween(from, day), turns: p.birth_year ? Number(day.slice(0, 4)) - p.birth_year : null };
}
export const yearsLabel = (n) => (n === 1 ? '1 year' : `${n} years`);

// ---- long distance ----
/** Great-circle distance in km. */
export function distanceKm(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
const MILES = /-(US|GB|LR|MM)$/i.test(navigator.language || '');
export function fmtDistance(km) {
  const n = MILES ? km / 1.609344 : km;
  return `${n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString()} ${MILES ? 'mi' : 'km'}`;
}
/** The hour (0-23) and minute it is at `at` in a time zone. */
export function hourIn(tz, at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]));
  return Number(p.hour) + Number(p.minute) / 60;
}
export const clockIn = (tz, at = new Date()) => at.toLocaleTimeString(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' });
/** Hours difference between two zones right now, e.g. +7 or -1.5. */
export function zoneGap(tzA, tzB, at = new Date()) {
  const off = (tz) => { const d = new Date(at.toLocaleString('en-US', { timeZone: tz })); return d.getTime(); };
  return Math.round((off(tzB) - off(tzA)) / 1800e3) / 2;
}
/**
 * When both people are awake (8 am to 10 pm where each is), over the next day, in half hours.
 * { now: true } if it's a good time now; otherwise { start, end } Dates of the next window; null if they never overlap.
 */
export function callWindow(zones, from = new Date(), awake = [8, 22]) {
  const ok = (t) => zones.every((tz) => { const h = hourIn(tz, t); return h >= awake[0] && h < awake[1]; });
  const t0 = new Date(Math.ceil(from.getTime() / 1800e3) * 1800e3);
  if (ok(from)) {
    let end = t0;
    while (ok(end) && end - from < 86400e3) end = new Date(end.getTime() + 1800e3);
    return { now: true, end };
  }
  for (let i = 0; i < 48; i++) {
    const t = new Date(t0.getTime() + i * 1800e3);
    if (!ok(t)) continue;
    let end = t;
    while (ok(new Date(end.getTime() + 1800e3)) && end - t < 86400e3) end = new Date(end.getTime() + 1800e3);
    return { now: false, start: t, end: new Date(end.getTime() + 1800e3) };
  }
  return null;
}

export function toast(text, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

/**
 * Hands a file to the person. In the iPhone app the native share sheet opens (Save to Files, AirDrop, Mail…): a plain
 * download link there would open the file full screen with no way back. Phones and tablets in the browser use the Web
 * Share sheet when it takes files; everything else downloads. Resolves 'shared' or 'downloaded', or false if the person closed the sheet.
 */
export async function saveFile(blob, name, title = name) {
  const native = globalThis.HeartmapNative;
  if (native?.saveFile) return native.saveFile(blob, name, title);
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return false; /* otherwise fall back to a download */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return 'downloaded';
}

export const buzz = (p = 30) => { try { navigator.vibrate?.(p); } catch { /* not supported */ } };
export const timezone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

/** Shrinks a photo on the phone: { full, thumb, width, height } as JPEG blobs. */
export async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  const src = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const w0 = src.width, h0 = src.height;
  const draw = (max, q) => {
    const k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const g = c.getContext('2d');
    g.fillStyle = '#FFFFFF'; // JPEG has no transparency
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob((b) => res({ blob: b, w: c.width, h: c.height }), 'image/jpeg', q));
  };
  const full = await draw(1600, 0.84), thumb = await draw(480, 0.78);
  return { full: full.blob, thumb: thumb.blob, width: full.w, height: full.h, taken_at: file.lastModified ? new Date(file.lastModified).toISOString() : null };
}
