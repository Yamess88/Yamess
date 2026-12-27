// Offline shell: network first (so updates arrive at once), cache as fallback.
const CACHE = 'miloud-v21';
const SHELL = ['./', './index.html', './app.js', './style.css', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const SLOW_MS = 4000; // on a weak connection, open from the phone's copy instead of a blank screen

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const saved = () => caches.match(req, { ignoreSearch: true })
    .then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));
  let kept = Promise.resolve();
  const online = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { // never keep an error page as the offline copy
      const copy = res.clone();
      kept = caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  e.waitUntil(online.then(() => kept).catch(() => {}));
  const slow = new Promise((ok) => setTimeout(ok, SLOW_MS)).then(saved).then((r) => r || online);
  e.respondWith(Promise.race([online.then((res) => (res.ok ? res : saved().then((r) => r || res))), slow])
    .catch(() => saved().then((r) => r || Response.error())));
});
