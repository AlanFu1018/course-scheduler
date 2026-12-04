const PREFIX = "ncu-study-planner-prototype-";
const CACHE = PREFIX + "v153";
const ASSETS = ["./", "./index.html", "./styles.css?v=153", "./setup.css?v=153", "./dashboard.css?v=153",
  "./syllabus-integration.js?v=153", "./planner-api.js?v=153", "./planner-settings.js?v=153",
  "./setup/timetable.js?v=153",
  "./planner-views.js?v=153", "./planner-workflow.js?v=153", "./app.js?v=153", "./manifest.webmanifest",
  "./red-bellied-squirrel.png", "./taiwan-blue-magpie-flight.png", "./sqedule-ink.png", "./sqedule-white.png",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-192.png", "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png", "./icons/favicon.ico", "./icons/favicon-16.png", "./icons/favicon-32.png",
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
