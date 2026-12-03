/*
 * Zakat Manager service worker.
 *
 * Hand-maintained (the Python PWA builder no longer regenerates it).
 *
 * Update model:
 *   - pwa-register.js registers this file as ./sw.js?v=<version.json version>.
 *   - A new version.json therefore produces a new cache name and a fresh
 *     precache, while the old caches are deleted on activation.
 *   - Navigation and code requests are network-first, so a new deployment is
 *     picked up immediately when online, with the cache used only as an
 *     offline fallback. This prevents the "stuck on an old version" problem.
 */
'use strict';

const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE_NAME = 'zakat-cache-' + VERSION;

// Only the real application shell is precached. Documentation, legacy files,
// build folders and database copies are intentionally excluded.
const PRECACHE_URLS = [
    './',
    './index.html',
    './offline.html',
    './app.js',
    './app-ux.css',
    './ui-enhancements.js',
    './offline-hijri.js',
    './pwa-register.js',
    './manifest.json',
    './favicon.ico',
    './prices-history.json',
    './assets/js/chart.js',
    './assets/css/bootstrap-icons.css',
    './assets/css/fonts/bootstrap-icons.woff',
    './assets/css/fonts/bootstrap-icons.woff2',
    './icon-72.png',
    './icon-96.png',
    './icon-128.png',
    './icon-144.png',
    './icon-152.png',
    './icon-192.png',
    './icon-384.png',
    './icon-512.png',
    './icons/icon-72x72.png',
    './icons/icon-96x96.png',
    './icons/icon-128x128.png',
    './icons/icon-144x144.png',
    './icons/icon-152x152.png',
    './icons/icon-192x192.png',
    './icons/icon-384x384.png',
    './icons/icon-512x512.png'
];

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('install', (event) => {
    // Activate the new worker as soon as it is ready.
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) =>
            // Cache files individually so one missing asset never breaks the
            // whole installation (and therefore never causes update retries).
            Promise.all(
                PRECACHE_URLS.map((url) =>
                    cache
                        .add(new Request(new URL(url, self.registration.scope).href, { cache: 'reload' }))
                        .catch(() => null)
                )
            )
        )
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            const keys = await caches.keys();
            await Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            );
            await self.clients.claim();
        })()
    );
});

async function networkFirst(request, fallbackUrl) {
    const cache = await caches.open(CACHE_NAME);
    try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (response && response.ok) {
            cache.put(request, response.clone()).catch(() => {});
        }
        return response;
    } catch (error) {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) {
            return cached;
        }
        if (fallbackUrl) {
            const fallback = await cache.match(fallbackUrl, { ignoreSearch: true });
            if (fallback) {
                return fallback;
            }
        }
        return new Response('You are offline and this file is not cached yet.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    }
}

async function cacheFirst(request) {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) {
        return cached;
    }
    try {
        const response = await fetch(request);
        if (response && response.ok) {
            cache.put(request, response.clone()).catch(() => {});
        }
        return response;
    } catch (error) {
        return new Response('Offline', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    }
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') {
        return;
    }

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) {
        return; // Cross-origin (fonts, API): let the browser handle it.
    }

    if (request.mode === 'navigate') {
        event.respondWith(networkFirst(request, './index.html'));
        return;
    }

    if (/\.(?:css|js|json|woff2?|ttf|otf|webmanifest)$/i.test(url.pathname)) {
        event.respondWith(networkFirst(request));
        return;
    }

    event.respondWith(cacheFirst(request));
});
