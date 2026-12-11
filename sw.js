const CACHE_NAME = "tareas-familiares-passwordless-v14";
const CORE = ["./","./index.html","./styles.css","./supabase-ui.css?v=14","./app.js?v=14","./supabase-client.js","./manifest.webmanifest","./icon-512.png"];
self.addEventListener("install",event=>{
 event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(CORE.map(path=>new Request(path,{cache:"reload"})))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("tareas-familiares-")&&k!==CACHE_NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
 if(event.request.method!=="GET")return;
 const url=new URL(event.request.url);
 if(url.origin!==self.location.origin||!url.pathname.startsWith(new URL(self.registration.scope).pathname))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE_NAME);
  try{
   const response=await fetch(event.request,{cache:"no-cache"});
   if(response.ok)await cache.put(event.request,response.clone());
   return response;
  }catch(error){
   const stored=await cache.match(event.request);
   if(stored)return stored;
   if(event.request.mode==="navigate"){const shell=await cache.match("./index.html");if(shell)return shell;}
   return Response.error();
  }
 })());
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
  for(const client of list)if(client.url.startsWith(self.registration.scope)&&"focus" in client)return client.focus();
  if(clients.openWindow)return clients.openWindow("./");
 }));
});
