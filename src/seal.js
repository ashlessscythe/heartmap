// Encryption at rest for Standard spaces. Photos in R2 and the free text in D1 (titles, notes, places, comments,
// edit history, little things, gift ideas, notices, home cities, family labels, birth years) are stored scrambled with AES-GCM under one key,
// the Worker secret HEARTMAP_DATA_KEY (32 random bytes, base64). The worker unscrambles on the way out, so phones
// see exactly what they did before. This keeps the data unreadable in the Cloudflare dashboard; it is not
// end-to-end, since the worker holds the key.
//
// A row's sensitive fields are packed together into its first field as `hm2:<base64 of iv + ciphertext>` (one
// decrypt per row, which keeps a full sync cheap) and the other fields are stored as NULL. Rows written before the
// key existed are plain and read as they are; convertSome() seals them a batch at a time from the hourly cron.
// Without the secret (local tests, a fresh fork) nothing is sealed and everything still works.
//
// Each ciphertext is bound to its row: the AES-GCM additional data is `<table>:<space>:<row id>` (notices:
// `notices:<account>:<id>`; photos: `photo:<space>:<photo id>`), so sealed text or a photo copied onto another row,
// space or account by someone who can write to the database won't open there.
// Legacy: before Dec 2026 the AAD was only the table ('moments', 'photo'); those rows are `hm1:` (photos: custom
// metadata sealed '1'). They are still read (read-only: any write seals afresh as hm2), and the hourly cron re-seals
// them as hm2. Drop LEGACY once no table has a first field starting 'hm1:' and no photos row has sealed = 1.

const PREFIX = 'hm2:';
const LEGACY = 'hm1:';
/** The column a table's rows are bound to (besides their id): the space, or for notices the account. */
export const SCOPE = { notices: 'account_id' };
const scopeCol = (table) => SCOPE[table] || 'space_id';
const aadOf = (table, scope, id) => {
  if (!scope || !id) throw new Error(`Sealing a ${table} row needs its ${scopeCol(table)} and id.`);
  return `${table}:${scope}:${id}`;
};

/** Which fields each table seals, packed into the first one. */
export const SEALED = {
  moments: ['title', 'place_name', 'note', 'lat', 'lng'],
  comments: ['body'],
  posts: ['body'],
  notes: ['body', 'label'],
  moment_edits: ['changes'],
  notices: ['title', 'body', 'extra'], // only ever add at the end
  people: ['home_name', 'home_lat', 'home_lng', 'relation', 'birth_year'], // only ever add at the end: older rows hold fewer
};

const te = new TextEncoder(), td = new TextDecoder();
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let cached = null;
/** The AES key from the secret, or null when there is none. A malformed secret is an error, never silently plain. */
export async function dataKey(env) {
  const raw = env?.HEARTMAP_DATA_KEY;
  if (!raw) return null;
  if (cached?.raw === raw) return cached.key;
  const bytes = unb64(String(raw).trim());
  if (bytes.length !== 32) throw new Error('HEARTMAP_DATA_KEY must be 32 bytes, base64.');
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  cached = { raw, key };
  return key;
}

async function encrypt(key, bytes, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
async function decrypt(key, bytes, aad) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: te.encode(aad) }, key, bytes.subarray(12)));
}

export const isSealed = (v) => typeof v === 'string' && (v.startsWith(PREFIX) || v.startsWith(LEGACY));
export const isLegacy = (v) => typeof v === 'string' && v.startsWith(LEGACY);

/** The values to store for row `id` of `table` (in space or account `scope`): { first: 'hm2:…', others: null }.
 *  Unchanged without a key. */
export async function seal(env, table, values, scope, id) {
  const fields = SEALED[table];
  const key = await dataKey(env);
  if (!key) return Object.fromEntries(fields.map((f) => [f, values[f] ?? null]));
  const packed = te.encode(JSON.stringify(fields.map((f) => values[f] ?? null)));
  const out = Object.fromEntries(fields.map((f) => [f, null]));
  out[fields[0]] = PREFIX + b64(await encrypt(key, packed, aadOf(table, scope, id)));
  return out;
}

/** Unseals a row read from `table` in place (only the fields it has) and returns it. Plain rows pass through. The
 *  row needs its id, and its space (or account) unless `scope` gives it. */
export async function open(env, table, row, scope = row?.[scopeCol(table)]) {
  const fields = SEALED[table];
  const v = row?.[fields[0]];
  if (!isSealed(v)) return row;
  const key = await dataKey(env);
  if (!key) throw new Error(`A ${table} row is sealed but HEARTMAP_DATA_KEY is not set.`);
  const aad = isLegacy(v) ? table : aadOf(table, scope, row.id);
  const values = JSON.parse(td.decode(await decrypt(key, unb64(v.slice(4)), aad)));
  fields.forEach((f, i) => { if (i === 0 || f in row) row[f] = values[i] ?? null; });
  return row;
}
export const openAll = (env, table, rows, scope) => Promise.all(rows.map((r) => open(env, table, r, scope ?? r?.[scopeCol(table)])));

/** A stored setting (the VAPID key pair), sealed with its own AAD (`aad`). Unchanged without a key. */
export async function sealText(env, aad, text) {
  const key = await dataKey(env);
  return key ? PREFIX + b64(await encrypt(key, te.encode(text), aad)) : text;
}
/** A setting read back: unsealed if it was sealed, as it is if it was written before the key. */
export async function openText(env, aad, v) {
  if (!isSealed(v)) return v;
  const key = await dataKey(env);
  if (!key) throw new Error(`The ${aad} setting is sealed but HEARTMAP_DATA_KEY is not set.`);
  return td.decode(await decrypt(key, unb64(v.slice(4)), aad));
}

/** Photo bytes to store for photo `id` in `space`, and the R2 custom metadata that marks them sealed. */
export async function sealBytes(env, buf, space, id) {
  const key = await dataKey(env);
  if (!key) return { data: buf, meta: undefined };
  return { data: await encrypt(key, new Uint8Array(buf), aadOf('photo', space, id)), meta: { sealed: '2' } };
}
/** An R2 object's photo bytes (photo `id` in `space`), unsealed if they were sealed. */
export async function openBytes(env, obj, space, id) {
  const buf = await obj.arrayBuffer();
  const sealed = obj.customMetadata?.sealed;
  if (sealed !== '1' && sealed !== '2') return buf;
  const key = await dataKey(env);
  if (!key) throw new Error('A photo is sealed but HEARTMAP_DATA_KEY is not set.');
  return decrypt(key, new Uint8Array(buf), sealed === '1' ? 'photo' : aadOf('photo', space, id));
}

/** Seals up to `limit` plain (or legacy hm1) rows of each table, and up to `photos` stored photos not yet sealed
 *  bound to their row. Returns how many it did. */
export async function convertSome(env, { limit = 500, photos = 40 } = {}) {
  if (!(await dataKey(env))) return 0;
  let done = 0;
  for (const [table, fields] of Object.entries(SEALED)) {
    const f0 = fields[0], sc = scopeCol(table);
    const rows = (await env.DB.prepare(`SELECT id, ${sc}, ${fields.join(', ')} FROM ${table}
      WHERE ${f0} IS NOT NULL AND ${f0} != '' AND substr(${f0}, 1, 4) != ? AND ${sc} IS NOT NULL LIMIT ?`).bind(PREFIX, limit).all()).results;
    const stmts = [];
    for (const r of rows) {
      const was = r[f0];
      await open(env, table, r);   // a legacy hm1 row is opened first (read-only), then sealed bound to its row
      const s = await seal(env, table, r, r[sc], r.id);
      // Only if it's still the same plain value, so an edit made meanwhile is never overwritten.
      stmts.push(env.DB.prepare(`UPDATE ${table} SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ? AND ${f0} = ?`)
        .bind(...fields.map((f) => s[f]), r.id, was));
    }
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
    done += rows.length;
  }
  const ps = (await env.DB.prepare('SELECT id, space_id, r2_key FROM photos WHERE r2_key IS NOT NULL AND deleted = 0 AND sealed < 2 LIMIT ?').bind(photos).all()).results;
  for (const p of ps) {
    for (const k of [p.r2_key, p.r2_key.replace(/\.jpg$/, '-t.jpg')]) {
      const obj = await env.PHOTOS.get(k);
      if (!obj || obj.customMetadata?.sealed === '2') continue;
      const { data, meta } = await sealBytes(env, await openBytes(env, obj, p.space_id, p.id), p.space_id, p.id);
      await env.PHOTOS.put(k, data, { httpMetadata: obj.httpMetadata, customMetadata: meta });
    }
    await env.DB.prepare('UPDATE photos SET sealed = 2 WHERE id = ?').bind(p.id).run();
    done++;
  }
  return done;
}
