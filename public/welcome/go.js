// Runs first on the landing page (/), before it paints. The app itself lives at /app.
//  - App links made before the move (/#/join/…, /#/home from an installed web app or a notification) go on to /app.
//  - Someone who already has Heartmap in this browser (a sign-in key, or a join request waiting) goes straight to /app.
//  - /?about always shows the landing page.
// It only looks: it never creates the app's IndexedDB database, so the app still sets that up itself.
(() => {
  const go = (hash) => location.replace(`/app${hash || ''}`);
  const link = () => /^#\/./.test(location.hash) && (go(location.hash), true);
  addEventListener('hashchange', link);
  if (link()) return;
  if (new URLSearchParams(location.search).has('about')) return;
  try { if (localStorage.getItem('heartmap-pending')) return go(); } catch { /* private mode */ }
  if (!globalThis.indexedDB?.databases) return;
  const root = document.documentElement;
  const show = () => root.classList.remove('hm-check');
  root.classList.add('hm-check');
  setTimeout(show, 800);
  indexedDB.databases().then((list) => {
    if (!list.some((d) => d.name === 'heartmap')) return show();
    const r = indexedDB.open('heartmap');
    r.onerror = show;
    r.onblocked = show;
    r.onsuccess = () => {
      const db = r.result;
      try {
        const g = db.transaction('kv').objectStore('kv').get('token');
        g.onsuccess = () => { db.close(); if (g.result) go(); else show(); };
        g.onerror = () => { db.close(); show(); };
      } catch { db.close(); show(); }
    };
  }, show);
})();
