// Inlined into every page by vite.config.ts. Plain ES5: it also has to run in browsers too old for the app.
(function () {
  var KEY = 'boot-retry';
  var failed = false;
  var explained = false;

  // React replaces #boot as soon as it draws.
  function say(state) {
    var boot = document.getElementById('boot');
    if (!boot) return;
    boot.setAttribute('data-state', state);
    boot.querySelector('.status-title').textContent = boot.getAttribute('data-' + state);
    boot.querySelector('.status-note').textContent = boot.getAttribute('data-' + state + '-note');
    boot.querySelector('button').onclick = function () {
      // Without the mark, a page that fails again fetches its files anew.
      try {
        sessionStorage.removeItem(KEY);
      } catch (e) {}
      location.reload();
    };
  }
  function explain() {
    explained = true;
    say('failed');
  }

  // A browser can hold a wrong reply for a script, which a normal reload keeps. Fetch the files anew, then reload once.
  // The mark stays until the app draws (see ui/crash.tsx), so a failure that takes minutes cannot start a reload loop.
  function retry() {
    try {
      if (sessionStorage.getItem(KEY)) return explain();
      sessionStorage.setItem(KEY, '1');
      var files = document.querySelectorAll('script[src^="/assets/"], link[href^="/assets/"]');
      var fetches = [].map.call(files, function (el) {
        return fetch(el.src || el.href, { cache: 'reload' }).catch(function () {});
      });
      Promise.all(fetches).then(function () {
        location.reload();
      });
    } catch (e) {
      explain();
    }
  }

  // Load errors do not bubble, so listen while they travel down.
  addEventListener(
    'error',
    function (e) {
      if (failed || !document.getElementById('boot')) return;
      var el = e.target;
      if (el && el.tagName === 'SCRIPT' && /^\/assets\//.test(el.getAttribute('src') || '')) {
        failed = true;
        retry();
      } else if (el === window && String(e.filename).indexOf(location.origin + '/assets/') === 0) {
        failed = true;
        explain();
      }
    },
    true
  );
  // Slow is not failed: the files may still be arriving.
  setTimeout(function () {
    if (!explained) say('slow');
  }, 20000);
})();
