// pwa-register.js
// Registers the service worker for offline use. The app also attempts registration
// on init; this file keeps the <script type="module"> reference in index.html
// working (it previously 404'd) and is safe to run twice because the browser
// de-duplicates registrations for the same scope.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch((error) => console.warn('[PWA] Service worker registration failed:', error));
  });
}
