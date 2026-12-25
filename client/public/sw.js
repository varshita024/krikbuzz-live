/* Krikbuzz Live service worker.
   Offline: app shell + last saved scorecard. NEVER caches POST, auth, or /ws. */
const VERSION = 'kb-v2';
const SHELL = `shell-${VERSION}`;
const SCORECARD = `scorecard-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', '/index.html', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== SCORECARD).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const isGet = e.request.method === 'GET';
  const isApi = url.pathname.startsWith('/api/');
  const isScorecard = url.pathname === '/api/matches/demo/scorecard' || url.pathname === '/api/matches';

  // never intercept non-GET, auth, ws, or other API calls
  if (!isGet || url.pathname.startsWith('/ws') || (isApi && !isScorecard)) return;

  if (isScorecard) {
    // network-first, cache last good scorecard for offline
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok) { const clone = res.clone(); caches.open(SCORECARD).then(c => c.put(e.request, clone)); }
        return res;
      }).catch(() => caches.match(e.request).then(hit => hit || Response.json({ offline: true }, { status: 503 })))
    );
    return;
  }

  // HTML navigations: network-first so deploys are picked up immediately;
  // fall back to cached shell when offline.
  if (e.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok) { const clone = res.clone(); caches.open(SHELL).then(c => c.put('/index.html', clone)); }
        return res;
      }).catch(() => caches.match('/index.html'))
    );
    return;
  }

  // app shell assets: cache-first, network fallback
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok && (url.pathname.endsWith('.js') || url.pathname.endsWith('.css'))) {
        const clone = res.clone();
        caches.open(SHELL).then(c => c.put(e.request, clone));
      }
      return res;
    }).catch(() => caches.match('/index.html')))
  );
});

// web push
self.addEventListener('push', (e) => {
  let data = { title: 'Krikbuzz Live', body: 'Wicket!' };
  try { data = e.data ? e.data.json() : data; } catch { /* */ }
  e.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: '/icon-192.png', data: { url: data.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.openWindow(e.notification.data?.url || '/'));
});
