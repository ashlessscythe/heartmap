// A stand-in for appleid.apple.com, used through globalThis.fetch: it signs its tokens with its own key and refuses
// what Apple would. `apple` is its state; signed() and proof() are what someone brings back from Apple's screen.
import { sha256 } from '../src/worker.js';
import { APPLE_CLIENTS } from '../src/apple.js';

const b64u = (v) => Buffer.from(typeof v === 'string' ? v : new Uint8Array(v)).toString('base64url');
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const rsa = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
export const evil = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
export const P8 = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey('pkcs8', ec.privateKey)).toString('base64')}\n-----END PRIVATE KEY-----`;

export async function signed(claims, key = rsa.privateKey) {
  const input = `${b64u(JSON.stringify({ alg: 'RS256', kid: 'K1' }))}.${b64u(JSON.stringify({ iss: 'https://appleid.apple.com', ...claims }))}`;
  return `${input}.${b64u(await crypto.subtle.sign(RSA, key, Buffer.from(input)))}`;
}
export const idToken = (sub, nonce, client, more = {}, key) => signed({ aud: client, sub, nonce, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...more }, key);

export const apple = {};
export function resetApple() { Object.assign(apple, { codes: new Map(), revoked: [], probes: 0, up: true, enabled: new Set(Object.values(APPLE_CLIENTS)), n: 0 }); }
resetApple();

const realFetch = globalThis.fetch;
/** Answers for Apple; anything else goes to the real fetch only when `others` says so. */
export function fakeFetch({ others = false } = {}) {
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host !== 'appleid.apple.com') { if (others) return realFetch(url, init); throw new Error(`unexpected fetch ${url}`); }
    if (!apple.up) throw new Error('unreachable');
    const out = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (u.pathname === '/auth/keys') return out({ keys: [{ ...(await crypto.subtle.exportKey('jwk', rsa.publicKey)), kid: 'K1' }] });
    const f = Object.fromEntries(new URLSearchParams(init.body));
    const [h, p, s] = f.client_secret.split('.'), claims = JSON.parse(Buffer.from(p, 'base64url'));
    const good = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, ec.publicKey, Buffer.from(s, 'base64url'), Buffer.from(`${h}.${p}`));
    if (!good || claims.sub !== f.client_id || claims.iss !== 'TEAM123456' || claims.aud !== 'https://appleid.apple.com' || !apple.enabled.has(f.client_id)) return out({ error: 'invalid_client' }, 400);
    if (u.pathname === '/auth/revoke') { apple.revoked.push(f.token); return new Response('', { status: 200 }); }
    const c = apple.codes.get(f.code);
    if (!c) apple.probes++;
    if (!c || c.client !== f.client_id || (c.redirect || undefined) !== f.redirect_uri) return out({ error: 'invalid_grant' }, 400);
    apple.codes.delete(f.code);
    return out({ access_token: 'a', refresh_token: `refresh-${++apple.n}`, id_token: await idToken(c.sub, c.nonce, c.client) });
  };
  return () => { globalThis.fetch = realFetch; };
}

/** What the app (or the website) has after someone says yes on Apple's screen. */
let seq = 0;
export async function proof(sub, kind = 'app', site = 'https://heartmap.test') {
  const nonce = `nonce-${++seq}-abcdefghijklmnop`, client = APPLE_CLIENTS[kind], code = `code-${seq}`, hashed = await sha256(nonce);
  apple.codes.set(code, { sub, client, nonce: hashed, redirect: kind === 'web' ? `${site}/app` : null });
  return { client: kind, nonce, code, id_token: await idToken(sub, hashed, client) };
}
