// Heartmap service worker: keeps the app shell for offline use and shows notifications.
// Pushes carry no content; on a push this asks /api/notices what happened, using the device token from IndexedDB.

const VERSION = 'heartmap-v41';
const SHELL = [
  '/app', '/', '/welcome/go.js', '/style.css', '/themes.css', '/manifest.json', '/icon.svg', '/icon-192.png',
  '/js/app.js', '/js/wall.js', '/js/bell.js', '/js/comments.js', '/js/taps.js', '/js/settings.js', '/js/kids.js', '/js/journal.js', '/js/rich.js', '/js/look.js', '/js/share.js', '/js/inbox.js', '/js/picture.js', '/js/questions.js', '/js/store.js', '/js/util.js', '/js/map.js', '/js/replay.js', '/js/unzip.js', '/js/lock.js', '/js/e2e.js', '/js/backup.js', '/js/widget.js', '/js/zip.js', '/js/apple.js', '/js/video.js', '/vendor/mediabunny/mediabunny.js',
  '/fonts/nunito-latin-400-normal.woff2', '/fonts/nunito-latin-600-normal.woff2', '/fonts/nunito-latin-700-normal.woff2',
  '/fonts/nunito-latin-800-normal.woff2', '/fonts/fredoka-latin-500-normal.woff2', '/fonts/fredoka-latin-600-normal.woff2',
  '/vendor/maplibre/maplibre-gl.js', '/vendor/maplibre/maplibre-gl.css', '/import-template.md',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('heartmap-v41') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The app lives at /app (the landing page is /): each page is cached under its own path, without the #route.
const page = (url) => (url.pathname === '/app.html' ? '/app' : url.pathname);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // App shell: network first so updates land at once, the cached copy when offline.
  // Theme fonts are kept once used, so a theme picked online still has its fonts offline.
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await fetch(e.request);
      if (res.ok && (SHELL.includes(url.pathname) || url.pathname.startsWith('/fonts/') || e.request.mode === 'navigate')) cache.put(e.request.mode === 'navigate' ? page(url) : e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request.mode === 'navigate' ? page(url) : e.request)) || (e.request.mode === 'navigate' && await cache.match('/app')) || Response.error();
    }
  })());
});

function token() {
  return new Promise((res) => {
    const r = indexedDB.open('heartmap', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true }); };
    r.onerror = () => res(null);
    r.onsuccess = () => {
      try {
        const g = r.result.transaction('kv').objectStore('kv').get('token');
        g.onsuccess = () => res(g.result || null);
        g.onerror = () => res(null);
      } catch { res(null); }
    };
  });
}

self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let list = [];
    try {
      const t = await token();
      if (t) list = await (await fetch('/api/notices', { headers: { authorization: `Bearer ${t}` } })).json();
    } catch { /* show a plain one below */ }
    if (!Array.isArray(list) || !list.length) list = [{ id: 'hm', kind: 'note', title: 'Heartmap', body: 'Something new in your story.' }];
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const n of list.slice(0, 3)) {
      if (n.kind === 'tap') for (const c of open) c.postMessage({ type: 'tap', at: n.created_at, text: n.title, icon: n.icon, words: n.words, space: n.space_id });
      await self.registration.showNotification(n.title, {
        body: n.body || '', tag: n.id, // one each: a shared tag would swap the old one out without a sound
        icon: '/icon-192.png', badge: '/icon-192.png',
        data: { url: `/app#/${n.space_id ? `in/${n.space_id}/` : ''}${n.kind === 'reminder' ? 'calendar' : n.kind === 'wall' ? 'wall' : 'home'}` }, vibrate: n.kind === 'tap' ? [30, 60, 30, 60, 30] : [40],
      });
    }
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/app#/home';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) if ('focus' in c) { c.navigate?.(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  })());
});
