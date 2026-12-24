/** The files of the page, by the paths that src/app.js serves them at. When one is missing here, a test fails */
const FILES = ['/', '/page.js', '/sw.js', '/left.js', '/due.js', '/search.js', '/tags.js', '/theme.js', '/keys.js', '/fit.js', '/waiting.js', '/style.css'];
/** What a proxy in front of the server answers when it cannot reach it */
const UNREACHED = [502, 503, 504];
const kept = () => caches.open('page');

/** Answers with what the server has, and keeps a copy of it on the device. Only when the server cannot be reached the answer is the copy, so nobody is stuck with an old page */
async function answer(e, path) {
  const res = await fetch(e.request).catch(() => Response.error());
  if (res.ok) {
    const copy = res.clone();
    // The page does not wait for this, and opens also when the device has no room
    e.waitUntil(kept().then((cache) => cache.put(path, copy)).catch(() => {}));
  }
  if (res.type === 'error' || UNREACHED.includes(res.status)) return (await (await kept()).match(path)) ?? res;
  return res;
}

self.addEventListener('install', (e) => {
  // Without waiting until every tab with the old one is closed
  e.waitUntil(kept().then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url);
  // Anything else, such as the list, is left to the browser
  if (e.request.method === 'GET' && origin === self.location.origin && FILES.includes(pathname)) e.respondWith(answer(e, pathname));
});
