/*
 * Zakat Manager PWA registration and safe auto-update.
 *
 * This file is hand-maintained; the Python PWA builder keeps it as-is.
 *
 * Why this exists:
 *   The previous version reloaded the page on every "controlling" event with
 *   no guard, which could loop forever on some browsers. It also depended on
 *   a Google-hosted Workbox module, so the updater itself failed offline.
 *
 * Rules used here:
 *   - Never auto-reload on the very first install (nothing is stale yet).
 *   - Reload at most once per minute, recorded in sessionStorage, so a broken
 *     update can never trap the user in a refresh loop.
 *   - Check for a new deployment periodically, when the tab becomes visible
 *     and when the connection returns.
 *   - Register with a versioned URL so a new version.json installs a fresh
 *     cache, and use updateViaCache: 'none' so the browser never serves a
 *     stale service worker from its HTTP cache.
 */
(function () {
    'use strict';

    if (!('serviceWorker' in navigator)) {
        return;
    }

    var RELOAD_GUARD_KEY = 'zm_sw_last_reload';
    var RELOAD_MIN_GAP_MS = 60 * 1000;
    var hadControllerAtLoad = !!navigator.serviceWorker.controller;
    var reloading = false;

    function safeReload() {
        if (!hadControllerAtLoad || reloading) {
            return;
        }
        reloading = true;
        try {
            var last = parseInt(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || '0', 10) || 0;
            if (Date.now() - last < RELOAD_MIN_GAP_MS) {
                console.warn('[PWA] Update reload skipped to prevent a refresh loop.');
                return;
            }
            window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
        } catch (error) {
            /* sessionStorage can be unavailable in private mode. */
        }
        window.location.reload();
    }

    navigator.serviceWorker.addEventListener('controllerchange', safeReload);

    function askWaitingWorkerToActivate(registration) {
        if (registration.waiting && navigator.serviceWorker.controller) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
    }

    function readVersion() {
        return fetch('./version.json?ts=' + Date.now(), { cache: 'no-store' })
            .then(function (response) {
                if (!response.ok) {
                    throw new Error('HTTP ' + response.status);
                }
                return response.json();
            })
            .then(function (data) {
                return data && data.version ? String(data.version) : 'dev';
            });
    }

    function register() {
        readVersion()
            .catch(function () {
                // Offline. Keep using the installed worker instead of
                // registering a new (different) URL that cannot install.
                if (navigator.serviceWorker.controller) {
                    return null;
                }
                return 'dev';
            })
            .then(function (version) {
                if (version === null) {
                    return null;
                }
                return navigator.serviceWorker.register('./sw.js?v=' + encodeURIComponent(version), {
                    scope: './',
                    updateViaCache: 'none'
                });
            })
            .then(function (registration) {
                if (!registration) {
                    return;
                }

                askWaitingWorkerToActivate(registration);

                registration.addEventListener('updatefound', function () {
                    var worker = registration.installing;
                    if (!worker) {
                        return;
                    }
                    worker.addEventListener('statechange', function () {
                        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                            worker.postMessage({ type: 'SKIP_WAITING' });
                        }
                    });
                });

                var checkForUpdate = function () {
                    registration.update().catch(function () {
                        /* Offline or the server is unavailable. */
                    });
                };
                window.setInterval(checkForUpdate, 30 * 60 * 1000);
                document.addEventListener('visibilitychange', function () {
                    if (!document.hidden) {
                        checkForUpdate();
                    }
                });
                window.addEventListener('online', checkForUpdate);
            })
            .catch(function (error) {
                console.warn('[PWA] Service worker registration failed:', error);
            });
    }

    if (document.readyState === 'complete') {
        register();
    } else {
        window.addEventListener('load', register);
    }
})();
