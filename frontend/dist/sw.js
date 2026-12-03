const PREFIX = "ncu-study-planner-prototype-";
const CACHE = PREFIX + "v134";
const ASSETS = ["./", "./index.html", "./styles.css?v=134",
  "./syllabus-integration.js?v=134", "./planner-api.js?v=134", "./planner-settings.js?v=134",
  "./planner-views.js?v=134", "./planner-workflow.js?v=134", "./app.js?v=134", "./manifest.webmanifest",
  "./red-bellied-squirrel.png", "./taiwan-blue-magpie-flight.png", "./pine-mist-background.jpg"];
const allowed = new Set(ASSETS.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const request = event.request;
  if (new URL(request.url).pathname.startsWith("/api/") || !allowed.has(request.url)) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(request) || Response.error();
  }));
});
