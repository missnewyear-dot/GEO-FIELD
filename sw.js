'use strict';
// Only the application shell belongs here. Media, location, map tiles and
// Telegram launch parameters are deliberately outside the cache key space.
const scope = self.registration.scope;
const prefix = 'geo-field-shell:' + new URL(scope).pathname + ':';
const releaseVersion='0.10.6';
const cacheName = prefix + releaseVersion + '-branding-watermark-r1';
const paths = ['index.html','field.css','workspace.css','camera.css','tour-ui.css','photo-library.css',
  'stability.js','branding.js','camera-zoom.js','field.js','map.js','photo-library.js','tours.js','tour-store.js','vendor/pannellum/pannellum.css',
  'pannellum-stable.js'];
const urls = new Set(paths.map(p=>new URL(p,scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll([...urls].map(url=>new Request(url,{cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix) && key!==cacheName)await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('message',event=>{if(event.data==='GEO_ACTIVATE_UPDATE')event.waitUntil(self.skipWaiting())});
self.addEventListener('fetch', event => {
  const request = event.request;
  if(request.method!=='GET')return;
  const url = new URL(request.url);
  let key = url.href;
  if(request.mode==='navigate'){
    const base = new URL(scope);
    if(url.origin!==base.origin || (url.pathname!==base.pathname && url.pathname!==base.pathname+'index.html'))return;
    key = new URL('index.html',scope).href;
  } else if(!urls.has(key))return;
  event.respondWith(caches.open(cacheName).then(async cache=>(await cache.match(key)) || fetch(request)));
});
