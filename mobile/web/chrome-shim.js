/*
 * Android stand-ins for the few chrome.* APIs the extension's pages use, so src/cache.js and
 * src/app.js run unchanged:
 *  - chrome.storage.local: IndexedDB (the like list can outgrow localStorage).
 *  - chrome.cookies.get: the instagram.com cookies in Android's CookieManager, which the login
 *    screen and the post frames share.
 *  - chrome.tabs.getCurrent: app.js awaits it before anything else, so it's where the app asks
 *    you to log in (Instagram's own login page, in a native screen) when there's no session.
 *  - declarativeNetRequest / contentSettings: nothing to do. The native side already sends your
 *    login and lets post pages load in frames (MainActivity.java).
 */
(function () {
  'use strict';

  var Native = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Instagram;
  if (!Native) {
    document.addEventListener('DOMContentLoaded', function () {
      document.body.textContent = 'likesgram’s Android plugin is missing: run this page inside the app.';
    });
  }
  window.LikesNative = Native;

  // ---------- storage ----------

  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      var req = indexedDB.open('likesgram', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { dbp = null; reject(req.error); };
    });
    return dbp;
  }

  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction('kv', mode);
        var out = fn(t.objectStore('kv'));
        t.oncomplete = function () { resolve(out); };
        t.onerror = t.onabort = function () { reject(t.error); };
      });
    });
  }

  var local = {
    get: function (keys) {
      var list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || {});
      var out = {};
      return tx('readonly', function (s) {
        list.forEach(function (k) {
          var r = s.get(k);
          r.onsuccess = function () { if (r.result !== undefined) out[k] = r.result; };
        });
        return out;
      });
    },
    set: function (obj) {
      return tx('readwrite', function (s) {
        Object.keys(obj).forEach(function (k) { s.put(obj[k], k); });
      }).then(function () {});
    },
    remove: function (keys) {
      return tx('readwrite', function (s) {
        [].concat(keys).forEach(function (k) { s.delete(k); });
      }).then(function () {});
    }
  };

  // ---------- login ----------

  async function cookie(name) {
    if (!Native) return null;
    var r = await Native.cookie({ name: name });
    return r && r.value ? r.value : null;
  }

  async function login() {
    if (!Native) return false;
    var r = await Native.login();
    return !!(r && r.loggedIn);
  }

  async function ensureLogin() {
    if (await cookie('sessionid')) return;
    await login(); // cancelled: app.js shows its "log in" message, whose button comes back here
  }

  // app.js's "Open instagram.com" button (shown when Instagram wants a login) opens the login
  // screen instead of a browser, then reloads with the new session.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a || !/^https:\/\/www\.instagram\.com\/accounts\/login\/?/.test(a.href)) return;
    e.preventDefault();
    e.stopPropagation();
    login().then(function (ok) { if (ok) location.reload(); });
  }, true);

  // No branching off into Reels here: Instagram's Reels page stutters in a web view, and its
  // mobile version suggests worse matches than the one the extension shows.
  window.LikesgramNoBranch = true;

  window.chrome = {
    runtime: { id: 'likesgram' },
    storage: { local: local },
    cookies: {
      get: async function (d) {
        var v = await cookie(d.name);
        return v == null ? null : { name: d.name, value: v };
      },
      getAll: async function () { return []; },
      onChanged: { addListener: function () {} }
    },
    tabs: {
      getCurrent: async function () { await ensureLogin(); return { id: 1 }; }
    },
    declarativeNetRequest: {
      getSessionRules: async function () { return []; },
      updateSessionRules: async function () {}
    }
  };
})();
