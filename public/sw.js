/*
 * PROfixs app worker (mobile review 15 Dec). It lets phones and tablets install PROfixs on the home screen, and shows a
 * clear "You are offline" page instead of the browser's error when there is no connection.
 * It never keeps business data: every figure, list and save still goes to the server (nothing under /api is touched),
 * and every page load asks the server first, so a new version shows at once. Only the versioned screen files under
 * /assets (their names change with each version) are kept, to open faster.
 */
const CACHE = 'profix-shell-v2'
const OFFLINE = './offline.html'

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([OFFLINE])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(OFFLINE).then(r => r || Response.error())))
    return
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(CACHE).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') c.put(req, res.clone())
      return res
    }))))
  }
})
