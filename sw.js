/* Keeps the app's own files on the phone, so it opens without internet. Never touches records or the key. */
const V = 'classes-4eac24de1c5d', FONTS = 'classes-fonts', FILES = ["./", "icon-180.png", "icon-192.png", "icon-512.png", "lib/jspdf.umd.min.js", "logo.png", "manifest.webmanifest", "native.css", "native.js", "web.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('classes-') && k !== V && k !== FONTS).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open(FONTS).then(async c => (await c.match(r)) || fetch(r).then(x => { c.put(r, x.clone()); return x; })));
  } else if (u.origin === location.origin) {
    e.respondWith(caches.open(V).then(async c => (await c.match(r.mode === 'navigate' ? './' : r, { ignoreSearch: true })) || fetch(r)));
  }
});
