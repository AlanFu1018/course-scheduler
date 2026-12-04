const PREFIX = "ncu-study-planner-prototype-";
const CACHE = PREFIX + "v151";
const ASSETS = ["./", "./index.html", "./styles.css?v=151", "./setup.css?v=151", "./dashboard.css?v=151",
  "./syllabus-integration.js?v=151", "./planner-api.js?v=151", "./planner-settings.js?v=151",
  "./planner-views.js?v=151", "./planner-workflow.js?v=151", "./app.js?v=151", "./manifest.webmanifest",
  "./red-bellied-squirrel.png", "./taiwan-blue-magpie-flight.png", "./sqedule-ink.png", "./sqedule-white.png",
  "/icon-192.png", "/icon-512.png",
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
