const cacheName='kto-next-android28-morning2'
const files=['./ops.js?v=reads1','./backup.js?v=reads1','./index.html','./firebase.json','./icon.svg','./manifest.webmanifest','./pages.css?v=palette2',
  './app.js?v=morning2','./activity.js?v=morning2','./offline.js?v=morning2','./day.js',
  './colors.js?v=palette1','./layout.js?v=ops1','./accounts.js?v=reads1',
  './pages.js?v=ops1','./mark.js?v=morning1','./time.js?v=morning1',
  ...['app','auth','firestore'].map(n=>'https://www.gstatic.com/firebasejs/10.12.2/firebase-'+n+'.js')]
const urls=new Set(files.map(x=>new URL(x,self.registration.scope).href))
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName)
  await cache.addAll(files.map(x=>new Request(new URL(x,self.registration.scope),{cache:'reload',mode:'cors'})))
  await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('kto-next-')&&key!==cacheName)await caches.delete(key)
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const req=event.request,u=new URL(req.url)
  if(req.method!=='GET')return
  const page=req.mode==='navigate'&&[self.registration.scope,self.registration.scope+'index.html'].includes(u.origin+u.pathname)
  if(!page&&!urls.has(req.url))return
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName)
    const fallback=await cache.match(page?'./index.html':req.url)
    if(!page&&fallback)return fallback
    try{const response=await fetch(req);return response.ok||!fallback?response:fallback}
    catch(e){if(fallback)return fallback;throw e}
  })())
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:'window'})
    const target=tabs.find(c=>c.url.startsWith(self.registration.scope))
    if(target)return target.focus()
    return self.clients.openWindow(self.registration.scope)
  })())
})
