// Private spaces: end-to-end encryption on this device. Only Web Crypto (crypto.subtle) is used, nothing bundled.
//
// A private space has one random AES-256-GCM key. It lives on members' devices (IndexedDB here) and never reaches the
// server: a device that has it hands it to a new device by wrapping it for that device's P-256 public key (ECDH, then
// AES-GCM), after the two people check that both screens show the same number, worked out from the public key.
//
// What is encrypted: a moment's title, place, pin and note (packed together into `title`), comments, posts on the
// wall, little things and gift ideas (label and text packed into `body`), quick taps in someone's own words, photos and videos. Encrypted text is 'e2e1:' + base64(iv + ciphertext);
// encrypted photos are 'HME2' + iv + ciphertext. Anything else passes through, so a space can change over gradually.
//
// The AES-GCM additional data is only the kind ('moment', 'comment', 'post', 'note', 'photo'), not the row. Binding it to the
// space and row (as the server's at-rest sealing does, src/seal.js) is deferred: phones on older versions couldn't open
// rows written that way. When the minimum app version allows, write `${kind}:${space}:${id}` (and for photos
// `photo:${space}:${id}`) under a new prefix, keep reading 'e2e1:' and 'HME2' as they are, and re-save old rows.

const te = new TextEncoder(), td = new TextDecoder();
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const PREFIX = 'e2e1:';
const MAGIC = te.encode('HME2');
export const isE2E = (v) => typeof v === 'string' && v.startsWith(PREFIX);

// What each kind of row packs into its first field.
export const PACKED = {
  moment: ['title', 'place_name', 'note', 'lat', 'lng'],
  comment: ['body'],
  post: ['body'],
  note: ['body', 'label'],
  tap: ['words', 'icon'], // a quick tap on its way
  taps: ['taps'], // someone's own list of them
};

async function encrypt(key, bytes, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
const decrypt = async (key, bytes, aad) =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: te.encode(aad) }, key, bytes.subarray(12)));

/** The fields of a row as sent to a private space: everything packed, encrypted, into the first field. */
export async function sealRow(key, kind, row) {
  const fields = PACKED[kind];
  const out = { ...row };
  for (const f of fields) out[f] = null;
  out[fields[0]] = PREFIX + b64(await encrypt(key, te.encode(JSON.stringify(fields.map((f) => row[f] ?? null))), kind));
  return out;
}
/** A row from a private space with its fields unpacked. Plain rows pass through; without the key, null. */
export async function openRow(key, kind, row) {
  const fields = PACKED[kind];
  if (!isE2E(row?.[fields[0]])) return row;
  if (!key) return null;
  try {
    const vals = JSON.parse(td.decode(await decrypt(key, unb64(row[fields[0]].slice(PREFIX.length)), kind)));
    const out = { ...row };
    fields.forEach((f, i) => { out[f] = vals[i]; });
    return out;
  } catch { return null; }
}

/** `aad` says what the bytes are; pieces of a video are bound to their video and place in it. */
export async function sealBytes(key, buf, aad = 'photo') {
  const ct = await encrypt(key, new Uint8Array(buf), aad);
  const out = new Uint8Array(4 + ct.length);
  out.set(MAGIC); out.set(ct, 4);
  return out;
}
export const isSealedBytes = (u8) => u8.length > 32 && MAGIC.every((b, i) => u8[i] === b);
/** Photo bytes, opened if they were sealed. Throws without the key. */
export async function openBytes(key, buf, aad = 'photo') {
  const u8 = new Uint8Array(buf);
  if (!isSealedBytes(u8)) return buf;
  if (!key) throw new Error('No key for this photo.');
  return decrypt(key, u8.subarray(4), aad);
}

// ---------- the space key ----------

export async function newSpaceKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
const rawOf = async (key) => new Uint8Array(await crypto.subtle.exportKey('raw', key));
const importRaw = (raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
/** A short fingerprint of the key the server keeps, so a device can tell it has the right one. Reveals nothing. */
/** The key as base64, for the iOS Keychain; and back. */
export const keyToText = async (key) => b64(await rawOf(key));
export const keyFromText = (text) => importRaw(unb64(text));
export async function keyCheck(key) {
  const raw = await rawOf(key);
  const data = new Uint8Array(19 + raw.length);
  data.set(te.encode('heartmap-key-check:')); data.set(raw, 19);
  return hex(await crypto.subtle.digest('SHA-256', data)).slice(0, 32);
}

// The recovery key: the space key in Crockford base32, in groups of four (52 letters and digits).
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export async function recoveryCode(key) {
  const raw = await rawOf(key);
  let bits = 0, val = 0, out = '';
  for (const b of raw) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join('-');
}
export async function fromRecoveryCode(code) {
  const clean = String(code).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  if (clean.length !== 52) throw new Error('A recovery key has 52 letters and numbers.');
  const raw = new Uint8Array(32);
  let bits = 0, val = 0, i = 0;
  for (const c of clean) {
    const n = B32.indexOf(c);
    if (n < 0) throw new Error('That recovery key has a letter that doesn\u2019t belong.');
    val = (val << 5) | n; bits += 5;
    if (bits >= 8) { if (i < 32) raw[i++] = (val >>> (bits - 8)) & 255; bits -= 8; }
  }
  return importRaw(raw);
}

// ---------- this device's key pair, and handing the space key over ----------

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
export async function newDeviceKeys() {
  const pair = await crypto.subtle.generateKey(ECDH, false, ['deriveKey']);
  return { privateKey: pair.privateKey, pub: b64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
}
const wrapKeyFor = (priv, pubKey) => crypto.subtle.deriveKey({ name: 'ECDH', public: pubKey }, priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
/** The space key encrypted for a device's public key: base64 of (our one-off public key, iv, ciphertext). */
export async function wrapFor(spaceKey, pub) {
  const them = await crypto.subtle.importKey('raw', unb64(pub), ECDH, false, []);
  const once = await crypto.subtle.generateKey(ECDH, true, ['deriveKey']);
  const k = await wrapKeyFor(once.privateKey, them);
  const epk = new Uint8Array(await crypto.subtle.exportKey('raw', once.publicKey));
  const ct = await encrypt(k, await rawOf(spaceKey), 'key:' + pub);
  const out = new Uint8Array(epk.length + ct.length);
  out.set(epk); out.set(ct, epk.length);
  return b64(out);
}
export async function unwrap(wrapped, privateKey, pub) {
  const bytes = unb64(wrapped);
  const epk = await crypto.subtle.importKey('raw', bytes.subarray(0, 65), ECDH, false, []);
  const k = await wrapKeyFor(privateKey, epk);
  return importRaw(await decrypt(k, bytes.subarray(65), 'key:' + pub));
}
/** The number both screens show for a public key: 4 digits when joining, 6 when handing over a key. */
export async function pubCheck(pub, digits = 4) {
  const n = new DataView(await crypto.subtle.digest('SHA-256', te.encode(pub))).getUint32(0);
  return String(digits === 4 ? 1000 + (n % 9000) : 100000 + (n % 900000));
}
