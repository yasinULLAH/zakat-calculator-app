/* =====================================================================
   ui-enhancements.js — additive UX layer for زکوٰۃ مینیجر
   Loaded AFTER app.js. It never replaces app logic; it only adds:
     • correct active/highlight state for all 12 tabs (3 were mismatched)
     • deep links (#calculator), back/forward support, last-tab memory
     • keyboard navigation + ARIA state for the tab bar
     • scroll-to-content on tab change, scroll-to-result when a result appears
     • faster number entry (select-all on focus, no accidental wheel steps)
     • offline indicator
   ===================================================================== */
(function () {
  'use strict';

  var TAB_NAV_ID = {
    dashboard: 'tab-dash',
    calculator: 'tab-calc',
    ushr: 'tab-ushr',
    'fidya-kaffara': 'tab-fidy',
    'hijri-age': 'tab-hija',
    miras: 'tab-mira',
    payments: 'tab-pay',
    history: 'tab-hist',
    reports: 'tab-rep',
    charities: 'tab-char',
    info: 'tab-info',
    settings: 'tab-set'
  };

  var TAB_TITLES = {
    dashboard: 'ڈیش بورڈ',
    calculator: 'زکوٰۃ کیلکولیٹر',
    ushr: 'عشر کیلکولیٹر',
    'fidya-kaffara': 'فدیہ و کفارہ',
    'hijri-age': 'ہجری عمر',
    miras: 'میراث کیلکولیٹر',
    payments: 'ادائیگیاں',
    history: 'حساب کی تاریخ',
    reports: 'رپورٹس',
    charities: 'عطیہ دہندگان',
    info: 'معلومات',
    settings: 'سیٹنگز'
  };

  var LAST_TAB_KEY = 'zakat:lastTab';
  var currentTab = null;
  // Captured before app.js runs showTab('dashboard'), which would otherwise
  // rewrite the deep link hash out of the address bar.
  var initialHash = (window.location.hash || '').replace('#', '');
  var pendingDeepLink = isTabId(initialHash) ? initialHash : null;
  var prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function $(id) { return document.getElementById(id); }
  function isTabId(id) { return !!TAB_NAV_ID[id]; }
  function scrollBehavior() { return prefersReducedMotion.matches ? 'auto' : 'smooth'; }

  function announce(message) {
    var live = $('ux-live-region');
    if (!live) return;
    live.textContent = '';
    window.setTimeout(function () { live.textContent = message; }, 30);
  }

  /* ---------- tab bar state ---------- */
  function paintNav(tabId) {
    var navButtons = document.querySelectorAll('nav ul li button');
    navButtons.forEach(function (btn) {
      var isActive = btn.id === TAB_NAV_ID[tabId];
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    var activeBtn = $(TAB_NAV_ID[tabId]);
    if (activeBtn && activeBtn.scrollIntoView) {
      try {
        activeBtn.scrollIntoView({
          behavior: scrollBehavior(),
          block: 'nearest',
          inline: 'center'
        });
      } catch (e) { /* older browsers: ignore */ }
    }
  }

  // NOTE: intentionally no focus() on the panel heading — a programmatic
  // focus paints a focus ring around the heading, which reads as an empty
  // bordered box. The aria-live region below announces tab changes instead.

  function scrollToTopOfContent() {
    var main = $('main-content');
    if (!main) return;

    // Desktop uses <main> as its own scroll pane (RTL scrollbar fix);
    // on mobile the window scrolls instead.
    var overflowY = getComputedStyle(main).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') {
      main.scrollTo({ top: 0, behavior: scrollBehavior() });
    }

    var nav = document.querySelector('nav');
    var top = (main.getBoundingClientRect().top + window.pageYOffset) - 12;
    if (nav && getComputedStyle(nav).position === 'sticky') {
      top -= nav.getBoundingClientRect().height;
    }
    if (window.pageYOffset > top) {
      window.scrollTo({ top: Math.max(top, 0), behavior: scrollBehavior() });
    }
  }

  function applyTab(tabId, options) {
    options = options || {};
    if (!isTabId(tabId)) return;
    var changed = tabId !== currentTab;
    currentTab = tabId;

    paintNav(tabId);

    if (!options.silent) {
      document.title = 'زکوٰۃ مینیجر — ' + (TAB_TITLES[tabId] || '');
      if (changed) announce(TAB_TITLES[tabId] || '');
    }

    try {
      localStorage.setItem(LAST_TAB_KEY, tabId);
      var hash = '#' + tabId;
      if (pendingDeepLink && tabId !== pendingDeepLink) {
        // Keep the user's deep link in the URL until it has been restored
      } else {
        pendingDeepLink = null;
        if (window.location.hash !== hash) {
          // replaceState keeps the back button useful without spamming history
          history.replaceState(null, '', hash);
        }
      }
    } catch (e) { /* private mode / storage disabled */ }

    if (changed && !options.noScroll) {
      window.requestAnimationFrame(scrollToTopOfContent);
    }
  }

  function installTabWrapper() {
    if (typeof window.showTab !== 'function') return false;
    if (window.showTab.__uxWrapped) return true;

    var original = window.showTab;
    var wrapped = function (tabId, options) {
      var result = original.apply(this, arguments);
      try { applyTab(tabId, options); } catch (e) { console.warn('[UX] tab state failed:', e); }
      return result;
    };
    wrapped.__uxWrapped = true;
    window.showTab = wrapped;
    return true;
  }

  /* ---------- deep links / restore last tab ---------- */
  var userChoseTab = false;

  function desiredTab() {
    if (pendingDeepLink) return pendingDeepLink;
    var fromHash = (window.location.hash || '').replace('#', '');
    if (isTabId(fromHash)) return fromHash;
    try {
      var last = localStorage.getItem(LAST_TAB_KEY);
      if (isTabId(last)) return last;
    } catch (e) { /* storage disabled */ }
    return null;
  }

  function restoreTabFromLocation() {
    if (userChoseTab) return;
    var wanted = desiredTab();
    // app.js calls showTab('dashboard') while initialising; only override it
    if (wanted && wanted !== currentTab) {
      window.showTab(wanted, { silent: true, noScroll: true });
    }
  }

  function watchForInitRace() {
    // The app finishes its async init at an unpredictable moment on slow
    // phones; re-apply the deep link a few times until the user takes over.
    [120, 400, 900, 1600, 2600].forEach(function (delay) {
      window.setTimeout(restoreTabFromLocation, delay);
    });
  }

  function setupHashRouting() {
    window.addEventListener('hashchange', function () {
      var id = (window.location.hash || '').replace('#', '');
      if (isTabId(id) && id !== currentTab) window.showTab(id, { silent: true });
    });
  }

  /* ---------- ARIA semantics for the tab bar ---------- */
  function setupTabSemantics() {
    var list = document.querySelector('nav ul');
    if (list) {
      list.setAttribute('role', 'tablist');
      if (!list.getAttribute('aria-label')) list.setAttribute('aria-label', 'ایپ کے حصے');
    }

    Object.keys(TAB_NAV_ID).forEach(function (tabId) {
      var btn = $(TAB_NAV_ID[tabId]);
      if (!btn) return;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-controls', tabId);
      var label = btn.querySelector('span');
      if (label) {
        var text = label.textContent.replace(/\s+/g, ' ').trim();
        if (text && !btn.getAttribute('aria-label')) btn.setAttribute('aria-label', text);
      }
      if (!btn.hasAttribute('aria-selected')) btn.setAttribute('aria-selected', 'false');
    });
  }

  /* ---------- keyboard navigation for the tab bar ---------- */
  function setupKeyboardNav() {
    var nav = document.querySelector('nav ul');
    if (!nav) return;

    // Any deliberate tab choice wins over deep-link restoration
    nav.addEventListener('pointerdown', function () {
      userChoseTab = true;
      pendingDeepLink = null;
    }, { capture: true });
    nav.addEventListener('keydown', function (event) {
      var buttons = Array.prototype.slice.call(nav.querySelectorAll('button'));
      var index = buttons.indexOf(document.activeElement);
      if (index === -1) return;

      var next = null;
      if (event.key === 'ArrowLeft') next = buttons[(index + 1) % buttons.length];       // RTL: forward
      else if (event.key === 'ArrowRight') next = buttons[(index - 1 + buttons.length) % buttons.length];
      else if (event.key === 'Home') next = buttons[0];
      else if (event.key === 'End') next = buttons[buttons.length - 1];

      if (next) {
        event.preventDefault();
        next.focus();
        next.click();
      }
    });
  }

  /* ---------- reveal results: scroll into view + announce ---------- */
  function watchResults() {
    var ids = ['zakat-result', 'ushr-result', 'fk-result', 'hijri-age-result', 'miras-result-area', 'report-area'];
    var announcers = {
      'zakat-result': 'زکوٰۃ کا نتیجہ تیار ہے',
      'ushr-result': 'عشر کا نتیجہ تیار ہے',
      'fk-result': 'فدیہ/کفارہ کا نتیجہ تیار ہے',
      'hijri-age-result': 'ہجری عمر کا نتیجہ تیار ہے',
      'miras-result-area': 'میراث کا نتیجہ تیار ہے',
      'report-area': 'رپورٹ تیار ہے'
    };

    ids.forEach(function (id) {
      var el = $(id);
      if (!el || typeof MutationObserver === 'undefined') return;
      var wasVisible = el.style.display !== 'none' && el.offsetParent !== null;

      var observer = new MutationObserver(function () {
        var visible = el.style.display !== 'none' && el.offsetParent !== null;
        if (!visible) { wasVisible = false; return; }
        if (wasVisible) return; // already shown, user is likely reading it
        wasVisible = true;
        window.setTimeout(function () {
          try {
            el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
          } catch (e) { /* ignore */ }
          if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
          el.focus({ preventScroll: true });
          announce(announcers[id] || 'نتیجہ تیار ہے');
        }, 60);
      });
      observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    });
  }

  /* ---------- faster number entry ---------- */
  function setupNumberInputs() {
    document.addEventListener('focusin', function (event) {
      var el = event.target;
      if (el && el.tagName === 'INPUT' && el.type === 'number' && typeof el.select === 'function') {
        // Select the current value so typing replaces it (fewer taps on mobile)
        try { el.select(); } catch (e) { /* ignore */ }
      }
    });

    // Stop the mouse wheel from silently changing a focused number field
    document.addEventListener('wheel', function (event) {
      var el = document.activeElement;
      if (el && el.tagName === 'INPUT' && el.type === 'number' && event.target === el) {
        el.blur();
      }
    }, { passive: true });
  }

  /* ---------- online / offline indicator ---------- */
  function setupConnectivity() {
    var chip = $('offline-chip');
    if (!chip) return;
    var update = function () {
      chip.hidden = navigator.onLine;
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    update();
  }

  /* ---------- boot ---------- */
  function boot() {
    if (!installTabWrapper()) {
      // app.js not available (e.g. blocked) — leave the page untouched
      return;
    }
    setupTabSemantics();
    setupHashRouting();
    setupKeyboardNav();
    watchResults();
    setupNumberInputs();
    setupConnectivity();

    // app.js already called showTab('dashboard'); reconcile with hash / last tab
    watchForInitRace();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
