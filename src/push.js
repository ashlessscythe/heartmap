// Web Push without a payload (VAPID only, RFC 8292). Pure WebCrypto + fetch, so it runs in Workers and in Node.
// The push says nothing; the service worker asks /api/notices what it was about. Adapted from deadrop's src/push.js.

export const PUSH_TTL = 6 * 3600;
export const JWT_LIFETIME = 12 * 3600; // seconds; push services cap this at 24 hours

// SSRF guard: the worker only ever POSTs to these push services.
const ALLOWED_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];

const te = new TextEncoder();
export const b64u = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** True for an https URL (no credentials, default port) on a known push service. */
export function validEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  return ALLOWED_HOSTS.some((a) => host === a || host.endsWith('.' + a));
}

/** A fresh VAPID key pair: { pub: base64url uncompressed point, priv: private JWK }. */
export async function generateVapid() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { pub: b64u(pub), priv: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

export async function vapidAuth(endpoint, keys, sub, now = Date.now()) {
  const enc = (o) => b64u(te.encode(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + JWT_LIFETIME, sub };
  const input = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc(claims);
  const key = await crypto.subtle.importKey('jwk', keys.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(input)));
  return `vapid t=${input}.${b64u(sig)}, k=${keys.pub}`;
}

/** One empty Web Push request. Returns the HTTP status; 0 means refused locally or unreachable. */
export async function sendPush(endpoint, keys, sub, fetchImpl = fetch, now = Date.now()) {
  if (!validEndpoint(endpoint)) return 0;
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: await vapidAuth(endpoint, keys, sub, now), TTL: String(PUSH_TTL), Urgency: 'high' },
      signal: AbortSignal.timeout(4000),
    });
    try { await res.body?.cancel(); } catch { /* nothing to drain */ }
    return res.status;
  } catch { return 0; }
}
