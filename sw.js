const CACHE_NAME = "tareas-familiares-passwordless-v19";
const CORE = ["./","./index.html","./styles.css","./supabase-ui.css?v=19","./app.js?v=19","./supabase-client.js","./manifest.webmanifest","./icon-512.png"];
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
  for(const client of list)if(client.url.startsWith(self.registration.scope)&&"focus" in client){client.postMessage({type:"family-notification",data:event.notification.data});return client.focus();}
  if(clients.openWindow){const u=new URL("./",self.registration.scope);u.searchParams.set("view","tasks");if(event.notification.data?.task_id)u.searchParams.set("task",event.notification.data.task_id);return clients.openWindow(u.href);}
 }));
});

self.addEventListener("push",event=>{
 event.waitUntil((async()=>{
  let data={};try{data=event.data?.json()||{};}catch{}
  const title=typeof data.title==="string"?data.title:"Tareas Familiares";
  await self.registration.showNotification(title,{body:typeof data.body==="string"?data.body:"Tienes una novedad en tu hogar.",icon:"./icon-512.png",badge:"./icon-512.png",tag:typeof data.id==="string"?"family-"+data.id:"family-update",data:{kind:data.kind||"general",task_id:data.task_id||null}});
 })());
});
