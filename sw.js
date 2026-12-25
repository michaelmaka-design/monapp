const CACHE='monapp-v53';
const SHELL=['./','./index.html','./manifest.json','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);
  const isApp=u.origin===location.origin;
  const isLib=/(^|\.)gstatic\.com$/.test(u.hostname)&&u.pathname.startsWith('/firebasejs/')||u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com';
  if(!isApp&&!isLib)return;
  if(isApp&&(r.mode==='navigate'||u.pathname.endsWith('/index.html'))){
    const isIdx=u.pathname.endsWith('/')||u.pathname.endsWith('/index.html');
    e.respondWith(fetch(u.origin+u.pathname,{cache:'no-store',credentials:'same-origin'}).then(res=>{if(isIdx&&res.ok){const c=res.clone();caches.open(CACHE).then(ca=>ca.put('./index.html',c))}return res}).catch(()=>caches.match(isIdx?'./index.html':r)));return}
  e.respondWith(caches.match(r).then(hit=>{const net=fetch(r).then(res=>{if(res&&(res.ok||res.type==='opaque')){const c=res.clone();caches.open(CACHE).then(ca=>ca.put(r,c))}return res}).catch(()=>hit);return hit||net}));
});
