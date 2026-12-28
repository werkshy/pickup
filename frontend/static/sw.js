// Pickup PWA service worker. Caches the shell page and static assets so the
// app works offline and loads faster on return visits.

const CACHE_NAME = "pickup-v2";
const ASSETS = [
    "/",
    "/static/app.css",
    "/static/app.js",
    "/static/player.js",
    "/static/htmx.min.js",
    "/static/manifest.json",
    "/static/favicon.svg",
    "/static/favicon.ico",
    "/static/favicon-32.png",
    "/static/icon-192.png",
    "/static/icon-512.png",
];

self.addEventListener("install", (event) => {
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys().then((names) =>
            Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))),
        ),
    );
    self.clients.claim();
});

self.addEventListener("fetch", (event) => {
    // For navigation requests, try network first, then cache.
    // For static assets, try cache first, then network.
    // Leave API calls, audio streams and other requests alone.
    if (event.request.mode === "navigate") {
        event.respondWith(
            fetch(event.request)
                .then((response) => {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                    return response;
                })
                .catch(() => caches.match(event.request)),
        );
    } else if (
        event.request.method === "GET" &&
        new URL(event.request.url).pathname.startsWith("/static/")
    ) {
        event.respondWith(
            caches.match(event.request).then((cached) => cached || fetch(event.request)),
        );
    }
});
