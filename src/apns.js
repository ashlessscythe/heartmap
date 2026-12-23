// Notifications to the iPhone app, straight to Apple (APNs, token-based). Pure WebCrypto + fetch.
//
// The words are encrypted here with a key that only that iPhone and this worker have (the phone makes it when
// notifications are turned on), and the app's notification extension (native/ios/App/NotifyExtension) decrypts them on
// the phone. Apple sees that a notification was sent and the fixed fallback text, never what it says.
//
// Needs three Worker secrets from developer.apple.com (Keys, "+", Apple Push Notifications service, team scoped):
//   APNS_KEY (the whole .p8 file), APNS_KEY_ID (10 characters), APNS_TEAM_ID (10 characters).
// Without them the app says iPhone notifications aren't ready yet; everything else works.

import { b64u, PUSH_TTL } from './push.js';

export const APNS_TOPIC = 'info.tonysapps.heartmap';
export const APNS_PREFIX = 'apns:';
export const JWT_FRESH = 40 * 60e3; // Apple wants a provider token reused for at least 20 minutes and at most an hour
const HOST = 'https://api.push.apple.com';
const TOKEN_RE = /^[0-9a-fA-F]{64,200}$/;

const te = new TextEncoder();
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));

export const apnsReady = (env) => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID);

/** True for a stored push target of the form "apns:<device token>". */
export const validApns = (v) => typeof v === 'string' && v.startsWith(APNS_PREFIX) && TOKEN_RE.test(v.slice(APNS_PREFIX.length));

/** True for a 32-byte key in base64. */
export function validPushKey(v) {
  if (typeof v !== 'string' || v.length !== 44) return false;
  try { return unb64(v).length === 32; } catch { return false; }
}

/** The provider token that signs requests to Apple. */
export async function apnsJwt(env, now = Date.now()) {
  const enc = (o) => b64u(te.encode(JSON.stringify(o)));
  const input = `${enc({ alg: 'ES256', kid: env.APNS_KEY_ID.trim() })}.${enc({ iss: env.APNS_TEAM_ID.trim(), iat: Math.floor(now / 1000) })}`;
  const der = unb64(env.APNS_KEY.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, ''));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(input)));
  return `${input}.${b64u(sig)}`;
}

/** {title, body, route} as base64(iv + AES-GCM ciphertext + tag), the layout CryptoKit calls "combined". */
export async function sealForPhone(pushKey, words) {
  const key = await crypto.subtle.importKey('raw', unb64(pushKey), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(words))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64(out);
}

export async function apnsPayload(pushKey, { title, body, kind, space }) {
  // Apple takes at most 4 KB in all, so a long body is cut.
  const words = { title: String(title).slice(0, 200), body: String(body || '').slice(0, 400), route: `#/${space ? `in/${space}/` : ''}${kind === 'reminder' ? 'calendar' : kind === 'wall' ? 'wall' : 'home'}` };
  return {
    aps: { alert: { title: 'Heartmap', body: 'Something new in your story.' }, sound: 'default', 'mutable-content': 1 },
    e: await sealForPhone(pushKey, words),
  };
}

/** One notification. Returns { status, reason?, gone? }; gone means the token no longer reaches a phone. Never throws. */
export async function sendApns(target, pushKey, jwt, notice, fetchImpl = fetch, now = Date.now()) {
  if (!validApns(target)) return { status: 0, reason: 'bad-target' };
  try {
    const res = await fetchImpl(`${HOST}/3/device/${target.slice(APNS_PREFIX.length)}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${jwt}`, 'content-type': 'application/json', 'apns-topic': APNS_TOPIC, 'apns-push-type': 'alert',
        'apns-priority': '10', 'apns-expiration': String(Math.floor(now / 1000) + PUSH_TTL),
      },
      body: JSON.stringify(await apnsPayload(pushKey, notice)),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) { try { await res.body?.cancel(); } catch { /* nothing to drain */ } return { status: res.status }; }
    const reason = (await res.json().catch(() => null))?.reason || `http-${res.status}`;
    return { status: res.status, reason, gone: res.status === 410 || reason === 'BadDeviceToken' };
  } catch (e) { return { status: 0, reason: e?.name || 'unreachable' }; }
}
