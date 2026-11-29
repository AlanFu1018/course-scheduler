const CACHE = "ncu-study-planner-prototype-v68";
const ASSETS = ["./", "./index.html", "./styles.css?v=68", "./analysis-engine.js?v=68", "./syllabus-integration.js?v=68", "./app.js?v=68", "./manifest.webmanifest", "./red-bellied-squirrel.png", "./taiwan-blue-magpie-flight.png", "./pine-mist-background.jpg"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const request = event.request;
  if (new URL(request.url).pathname.startsWith("/api/v1/")) return;
  event.respondWith(fetch(request, request.mode === "navigate" ? { cache: "no-cache" } : {}).then(response => {
    const copy = response.clone();
    caches.open(CACHE).then(cache => cache.put(event.request, copy));
    return response;
  }).catch(() => caches.match(event.request).then(hit => hit || caches.match("./index.html"))));
});
