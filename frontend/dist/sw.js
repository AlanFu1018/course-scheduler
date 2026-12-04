const PREFIX = "ncu-study-planner-prototype-";
const CACHE = PREFIX + "v148";
const ASSETS = ["./", "./index.html", "./styles.css?v=148", "./setup.css?v=148", "./dashboard.css?v=148",
  "./syllabus-integration.js?v=148", "./planner-api.js?v=148", "./planner-settings.js?v=148",
  "./planner-views.js?v=148", "./planner-workflow.js?v=148", "./app.js?v=148", "./manifest.webmanifest",
  "./red-bellied-squirrel.png", "./taiwan-blue-magpie-flight.png", "./sqedule-ink.png", "./sqedule-white.png",
  "./plus-jakarta-sans.woff", "./noto-sans-tc.woff"];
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
