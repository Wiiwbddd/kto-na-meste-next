self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
  if(event.request.mode==='navigate') event.respondWith(fetch(event.request).catch(()=>new Response(
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><h2>Нет связи с отделом</h2><p>Проверьте интернет и обновите страницу.</p><a href="./">Повторить</a>',
    {headers:{'Content-Type':'text/html;charset=UTF-8'}})))
})
