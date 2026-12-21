const VERSION = "forge-pwa-v3.0.1026";
const CACHE = "forge-static-v1";      // change the number to make every device drop what it saved

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// The app's own files (pages, scripts, styles, images) are kept after every successful load. A saved copy is shown at
// once (so a weak connection never makes the page wait) while the newest copy is fetched in the background and saved for
// the next open; when that newest copy differs, open pages are told ("UPDATE_READY") so they can offer a refresh. A file
// with no saved copy yet is simply fetched from the network. The Firebase and library files come from fixed,
// versioned addresses, so those are simply served from the saved copy once they have been fetched once.
// Nothing else is touched: Firestore / sign-in traffic, uploads and the calendar feed always go straight to the network,
// so recipes and accounts are never served from a saved copy.
const FIXED_HOSTS = [
  [/^https:\/\/www\.gstatic\.com\/firebasejs\//, true],
  [/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\//, true]
];

self.addEventListener("fetch", event => {
  const req = event.request;
  if(req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if(url.origin === self.location.origin){
    if(url.pathname.startsWith("/calendarFeed") || url.pathname.startsWith("/__/")) return;
    event.respondWith(networkFirst(event, req));
    return;
  }
  if(FIXED_HOSTS.some(([re]) => re.test(req.url))) event.respondWith(cacheFirst(event, req));
});

async function store(cache, req, res){
  if(res && (res.ok || res.type === "opaque")) { try{ await cache.put(req, res.clone()); }catch(e){ /* storage full: just skip */ } }
  return res;
}
let updateAnnounced = false;
function announceUpdate(){
  if(updateAnnounced) return;
  updateAnnounced = true;
  self.clients.matchAll({ type: "window" }).then(list => list.forEach(c => c.postMessage({ type: "UPDATE_READY" })));
}
async function sameFile(a, b){
  const ea = a.headers.get("etag"), eb = b.headers.get("etag");
  if(ea && eb) return ea === eb;
  const la = a.headers.get("last-modified"), lb = b.headers.get("last-modified");
  if(la && lb) return la === lb;
  try{    // no validators on the files: compare the contents
    const [x, y] = await Promise.all([a.clone().text(), b.clone().text()]);
    return x === y;
  }catch(e){ return true; }
}
async function networkFirst(event, req){
  const cache = await caches.open(CACHE);
  const saved = await cache.match(req);
  if(!saved){
    const res = await fetch(req);
    event.waitUntil(store(cache, req, res.clone()));
    return res;
  }
  // saved copy now; refresh it for the next open
  const old = saved.clone();
  event.waitUntil(fetch(req, { cache: "no-cache" }).then(async res => {
    if(!res.ok) return;
    const changed = /\.(js|css|html|json)$|\/$/.test(new URL(req.url).pathname) && !(await sameFile(old, res));
    await store(cache, req, res.clone());
    if(changed) announceUpdate();
  }).catch(() => {}));
  return saved;
}
async function cacheFirst(event, req){
  const cache = await caches.open(CACHE);
  const saved = await cache.match(req);
  if(saved) return saved;
  const res = await fetch(req);
  event.waitUntil(store(cache, req, res.clone()));
  return res;
}

self.addEventListener("message", event => {
  if (event.data === "GET_VERSION") {
    event.source?.postMessage({ type: "SW_VERSION", version: VERSION });
  }
});
