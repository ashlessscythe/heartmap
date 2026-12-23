// Sign in with Apple: an optional way back in. Someone who already has Heartmap links their Apple Account once (Us), and
// on a new phone signing in with Apple opens their spaces again, with no code and nobody to approve it. It never
// replaces codes (they are still how you join a space), and never holds a private space's key.
//
// The page or app gets an identity token and a one-time code from Apple and sends both here. The identity token is
// checked against Apple's public keys, and the code is traded for a refresh token, which is only kept (sealed) so the
// link can be taken back at Apple when someone unlinks it or deletes their data (Apple asks for that). No name or
// email is ever requested. Apple's ID for the person is stored only as a hash.
//
// Signing the trade needs a key with "Sign in with Apple" enabled: APPLE_KEY + APPLE_KEY_ID if set, else the
// notifications key (APNS_KEY, APNS_KEY_ID), which can have both turned on; APNS_TEAM_ID is the team. appleReady()
// asks Apple whether the key works, so the buttons show up by themselves once it does. Setup: native/README.md.

import { b64u } from './push.js';

export const APPLE_CLIENTS = { app: 'info.tonysapps.heartmap', web: 'info.tonysapps.heartmap.web' };
export const APPLE = 'https://appleid.apple.com';

const te = new TextEncoder(), td = new TextDecoder();
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const JWT_RE = /^[\w-]+\.[\w-]+\.[\w-]+$/;

const signingKey = (env) => (env.APPLE_KEY && env.APPLE_KEY_ID ? [env.APPLE_KEY, env.APPLE_KEY_ID] : [env.APNS_KEY, env.APNS_KEY_ID]);
export const appleConfigured = (env) => !!(signingKey(env).every(Boolean) && env.APNS_TEAM_ID);

/** Proves to Apple that a request is ours, for one client (the app or the website). */
async function clientSecret(env, client, now = Date.now()) {
  const [pem, kid] = signingKey(env);
  const enc = (o) => b64u(te.encode(JSON.stringify(o)));
  const iat = Math.floor(now / 1000);
  const input = `${enc({ alg: 'ES256', kid: kid.trim() })}.${enc({ iss: env.APNS_TEAM_ID.trim(), iat, exp: iat + 300, aud: APPLE, sub: client })}`;
  const der = Uint8Array.from(atob(pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `${input}.${b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(input))))}`;
}

/** Asks Apple something as `client`. { ok, data }; data.error is Apple's reason. Throws when Apple can't be reached. */
async function ask(env, client, path, form) {
  const res = await fetch(APPLE + path, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client, client_secret: await clientSecret(env, client), ...form }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
}

/** Whether Apple accepts our key for this client. A made-up code is refused as a bad code (invalid_grant) when it
 *  does, and as a bad client (invalid_client) when the key or the client isn't set up. */
export async function probe(env, client) {
  const r = await ask(env, client, '/auth/token', { grant_type: 'authorization_code', code: 'heartmap-setup-check' });
  if (r.status >= 500) throw new Error(`Apple answered ${r.status}`);
  return r.data?.error === 'invalid_grant';
}

/** Trades a one-time code for { refresh_token, id_token }, or null when Apple refuses it. */
export async function tradeCode(env, client, code, redirect) {
  const r = await ask(env, client, '/auth/token', { grant_type: 'authorization_code', code, ...(redirect && { redirect_uri: redirect }) });
  if (r.ok && r.data?.refresh_token && r.data.id_token) return r.data;
  console.error(`apple trade: ${r.status} ${r.data?.error || ''}`);
  return null;
}

/** Takes the link back at Apple's side. True when done (or there was nothing left to take back). */
export async function revoke(env, client, token) {
  const r = await ask(env, client, '/auth/revoke', { token, token_type_hint: 'refresh_token' });
  if (r.ok || r.data?.error === 'invalid_grant') return true;
  console.error(`apple revoke: ${r.status} ${r.data?.error || ''}`);
  return false;
}

let keys = null; // Apple's public keys: { at, list }
export const resetAppleKeys = () => { keys = null; };
async function publicKey(kid) {
  const find = () => keys?.list.find((k) => k.kid === kid && k.kty === 'RSA');
  // A key we haven't seen may be a new one: look again, but not more than once a minute.
  if (!keys || Date.now() - keys.at > 6 * 3600e3 || (!find() && Date.now() - keys.at > 60e3)) {
    const res = await fetch(`${APPLE}/auth/keys`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Apple's keys: ${res.status}`);
    keys = { at: Date.now(), list: (await res.json()).keys || [] };
  }
  return find();
}

/** The claims of something Apple signed for one of `audiences`, or null when it isn't genuine or has expired. */
export async function openToken(jwt, audiences, now = Date.now()) {
  if (typeof jwt !== 'string' || jwt.length > 8000 || !JWT_RE.test(jwt)) return null;
  const [h, p, s] = jwt.split('.');
  let head, claims, sig;
  try { head = JSON.parse(td.decode(unb64u(h))); claims = JSON.parse(td.decode(unb64u(p))); sig = unb64u(s); } catch { return null; }
  if (head?.alg !== 'RS256' || claims?.iss !== APPLE || !audiences.includes(claims.aud)) return null;
  if (claims.exp != null && !(claims.exp * 1000 > now)) return null;
  const jwk = await publicKey(head.kid);
  if (!jwk) return null;
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, alg, false, ['verify']);
  return await crypto.subtle.verify(alg, key, sig, te.encode(`${h}.${p}`)) ? claims : null;
}
