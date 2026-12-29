// Картинки колод лежат в браузере, а страница просит их обычными адресами decks/<колода>/art/<файл>.
const db = new Promise((ok, no) => { const r = indexedDB.open('card-studio', 1); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onupgradeneeded = () => { for (const s of ['decks', 'files', 'versions']) r.result.createObjectStore(s); }; });
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  const base = new URL(registration.scope).pathname, p = new URL(e.request.url);
  if (p.origin !== location.origin || !p.pathname.startsWith(`${base}decks/`)) return;
  e.respondWith(db.then(d => new Promise((ok, no) => { const r = d.transaction('files').objectStore('files').get(decodeURIComponent(p.pathname.slice(base.length + 6))); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }))
    .then(b => (b ? new Response(b, { headers: { 'content-type': b.type || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } }) : new Response('', { status: 404 }))));
});
