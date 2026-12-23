// Isolated scope. Cache only the public offline app shell, never media, auth or APIs.
const CACHE='frequency-offline-shell-v1',BASE=new URL(self.registration.scope);
const PATHS=['./','./index.html','./offline.css','./offline.mjs','./vault.mjs'].map(p=>new URL(p,BASE).href);
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(PATHS))));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('frequency-offline-shell-')&&k!==CACHE)await caches.delete(k);await self.clients.claim();})()));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==BASE.origin||!PATHS.includes(u.href))return;e.respondWith(caches.open(CACHE).then(async c=>(await c.match(r))||fetch(r)));});
