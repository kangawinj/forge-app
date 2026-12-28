const VERSION = "forge-pwa-v3.0.1107";

// The app's own files (pages, scripts, styles, images) are kept on the device as one complete set, so a weak connection
// never makes the page wait. Every time a page is opened the whole set is compared with the server in the background. A new
// version is collected into a set of its own; only when every file of it has arrived is it marked ready, and the next
// time a page opens it is used as a whole. If the connection drops half way, the set in use is left exactly as it was,
// so old and new files are never mixed.
// Nothing else is touched: Firestore / sign-in traffic, uploads and the calendar feed always go straight to the network,
// so recipes and accounts are never served from a saved copy.
const SET = "forge-set-";
const LIBS = "forge-libs-v1";        // Firebase / library files: fixed, versioned addresses, so a saved copy never goes stale
const META = "forge-meta";           // remembers which set is in use and which one is ready
const FIXED_HOSTS = [
  /^https:\/\/www\.gstatic\.com\/firebasejs\//,
  /^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\//
];
const PAGE = /(\/|\.html)$/;
const FIRST = ["/", "/app-changelog.js"];     // read before and after collecting: if they changed meanwhile, a new release went out half way

/* ---------- which set is in use ---------- */
async function getMeta(name){
  const r = await (await caches.open(META)).match("/__" + name);
  return r ? r.text() : null;
}
async function setMeta(name, value){
  const meta = await caches.open(META);
  if(value === null) await meta.delete("/__" + name);
  else await meta.put("/__" + name, new Response(value));
}
async function dropUnusedSets(){
  const keep = [LIBS, META, await getMeta("active"), await getMeta("ready")];
  // During an update the old and the new worker run side by side: a set made minutes ago may still be filling up in the
  // other one. Deleting it left the old files in use, so the new version needed a second refresh.
  const filling = k => k.startsWith(SET) && Date.now() - Number(k.slice(SET.length)) < 30 * 60 * 1000;
  await Promise.all((await caches.keys()).filter(k => !keep.includes(k) && !filling(k)).map(k => caches.delete(k)));
}
async function useReadySet(){
  const ready = await getMeta("ready");
  if(!ready) return;
  if(await caches.has(ready)) await setMeta("active", ready);
  await setMeta("ready", null);
  await dropUnusedSets();
}

/* ---------- collecting a complete set ---------- */
// one address per file: a page is the same file whatever follows the "?", and "/index.html" is "/"
function keyFor(address){
  const url = new URL(address, self.location.origin);
  url.hash = "";
  if(PAGE.test(url.pathname)) url.search = "";
  if(url.pathname === "/index.html") url.pathname = "/";
  return url.href;
}
function isOwnFile(url){
  return url.origin === self.location.origin && !url.pathname.startsWith("/calendarFeed") && !url.pathname.startsWith("/__/") && url.pathname !== "/sw.js";
}
async function sameFile(a, b){
  if(!a || !b) return false;
  const ea = a.headers.get("etag"), eb = b.headers.get("etag");
  if(ea && eb) return ea === eb;
  const [x, y] = await Promise.all([a.clone().text(), b.clone().text()]);
  return x === y;
}
async function newest(address){
  const res = await fetch(address, { cache: "no-cache" });
  if(res.status === 404) return null;                       // the file is no longer part of the app
  if(!res.ok) throw new Error(res.status + " " + address);
  return res;
}
function filesNamedIn(html){
  return [...html.matchAll(/(?:href|src)="([^"#]+)"/g)].map(m => m[1]).filter(a => /\.(js|css|svg|png|ico|webmanifest)(\?|$)/.test(a))
    .map(a => new URL(a, self.location.origin)).filter(isOwnFile).map(u => keyFor(u.href));
}
// Fetches every file of the app into the set `name`. Returns whether anything differs from the set `current`; throws when a file could not be fetched.
async function collect(name, current, known){
  const target = await caches.open(name);
  const old = current ? await caches.open(current) : null;
  const before = await Promise.all(FIRST.map(newest));
  const home = before[0];
  if(!home) throw new Error("no start page");
  const list = [...new Set([...FIRST.map(keyFor), ...filesNamedIn(await home.clone().text()), ...known.map(keyFor)])];
  let changed = false;
  const queue = [...list];
  const worker = async () => {
    for(let address; (address = queue.shift()); ){
      const res = await newest(address);
      const saved = old ? await old.match(address, { ignoreVary: true }) : null;
      if(!res){ if(saved) changed = true; continue; }
      if(!(await sameFile(saved, res))) changed = true;
      await target.put(address, res);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  const after = await Promise.all(FIRST.map(newest));
  for(let i = 0; i < FIRST.length; i++){
    const kept = await target.match(keyFor(FIRST[i]), { ignoreVary: true });
    if(!(await sameFile(before[i], after[i])) || !(await sameFile(kept, after[i]))) throw new Error("a new release went out while collecting");
  }
  return changed;
}

let checking = null;
function checkForNewVersion(){
  return checking ||= (async () => {
    const active = await getMeta("active");
    if(!active) return;
    const name = SET + Date.now();
    try{
      await dropUnusedSets();
      const known = (await (await caches.open(active)).keys()).map(r => r.url);
      if(await collect(name, active, known)){
        await setMeta("ready", name);
        const log = await (await caches.open(name)).match(keyFor("/app-changelog.js"), { ignoreVary: true });
        const version = [...(log ? await log.text() : "").matchAll(/version: "([\d.]+)"/g)].pop()?.[1];
        (await self.clients.matchAll({ type: "window" })).forEach(c => c.postMessage({ type: "UPDATE_READY", version }));
      }else await caches.delete(name);
    }catch(e){
      // no or weak connection: keep the set in use, try again the next time a page opens
      await caches.delete(name);
    }
    await dropUnusedSets();
  })().finally(() => { checking = null; });
}

/* ---------- life cycle ---------- */
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const known = [], libs = await caches.open(LIBS);
    for(const k of await caches.keys()){                      // files the earlier versions of this worker saved
      if(!k.startsWith("forge-static")) continue;
      const old = await caches.open(k);
      for(const req of await old.keys()){
        if(new URL(req.url).origin === self.location.origin){ if(isOwnFile(new URL(req.url))) known.push(req.url); }
        else await libs.put(req, await old.match(req));
      }
    }
    const active = await getMeta("active");
    if(active) (await (await caches.open(active)).keys()).forEach(r => known.push(r.url));
    let name;
    for(let attempt = 0; attempt < 3; attempt++){
      name = SET + Date.now();
      try{ await collect(name, null, known); }
      catch(e){ await caches.delete(name); throw e; }          // not complete: the worker in use stays, the browser tries again later
      if(await caches.has(name)) break;                        // the worker of an earlier version can delete it while it fills
    }
    await setMeta("ready", name);
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await useReadySet();
    await dropUnusedSets();
    await self.clients.claim();
  })());
});

/* ---------- answering ---------- */
self.addEventListener("fetch", event => {
  const req = event.request;
  if(req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if(isOwnFile(url)) event.respondWith(ownFile(event, req));
  else if(FIXED_HOSTS.some(re => re.test(req.url))) event.respondWith(library(event, req));
});
async function ownFile(event, req){
  const opening = req.mode === "navigate";
  try{
    if(opening) await useReadySet();
    const active = await getMeta("active");
    if(active){
      const set = await caches.open(active);
      const key = keyFor(req.url);
      const saved = await set.match(key, { ignoreVary: true });
      if(opening) event.waitUntil(checkForNewVersion());
      if(saved) return saved;
      const res = await fetch(req);
      if(res.ok && !res.redirected) event.waitUntil(set.put(key, res.clone()).catch(() => {}));
      return res;
    }
  }catch(e){ /* the saved files cannot be read: use the network */ }
  return fetch(req);
}
async function library(event, req){
  const cache = await caches.open(LIBS);
  const saved = await cache.match(req);
  if(saved) return saved;
  const res = await fetch(req);
  if(res.ok || res.type === "opaque") event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
  return res;
}

self.addEventListener("message", event => {
  if(event.data === "GET_VERSION") event.source?.postMessage({ type: "SW_VERSION", version: VERSION });
});
