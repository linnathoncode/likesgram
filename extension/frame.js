/*
 * Runs inside Instagram pages, but only when the page is shown directly inside the Likesgram
 * viewer. Normal Instagram tabs are left alone.
 *
 *  - Tells the viewer when the post has rendered ("ready"), can't be shown ("unavailable"),
 *    or needs a login ("login").
 *  - Plays the video only while this post is the current one, pauses it otherwise.
 *  - Passes arrow keys and wheel scrolls back to the viewer, so you can keep scrolling the
 *    feed after clicking into a post.
 */
(function () {
  'use strict';

  if (window.top === window) return;
  var viewerOrigin = 'chrome-extension://' + chrome.runtime.id;
  var ancestors = location.ancestorOrigins;
  if (!ancestors || ancestors[0] !== viewerOrigin) return;

  var active = false;
  var reported = null;

  function send(msg, extra) {
    var data = { likesgram: msg };
    for (var k in extra || {}) data[k] = extra[k];
    try { window.parent.postMessage(data, viewerOrigin); } catch (e) { /* viewer gone */ }
  }

  function report(status) {
    if (reported) return;
    reported = status;
    send(status);
  }

  // ---------- status ----------

  // "Sorry, this page isn't available." in a few languages, plus Instagram's generic wording.
  var UNAVAILABLE_TEXT = /this page isn.t available|this content isn.t available|post isn.t available|bu sayfaya ulaşılamıyor|bu içerik kullanılamıyor|esta página no está disponible|diese seite ist leider nicht verfügbar|cette page n.est pas disponible/i;

  function mainMedia() {
    var best = null, bestArea = 0;
    var els = document.querySelectorAll('video, img');
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      var area = r.width * r.height;
      if (area > bestArea) { best = els[i]; bestArea = area; }
    }
    return bestArea >= 150 * 150 ? best : null;
  }

  function checkStatus() {
    if (reported) return;
    if (/^\/accounts\/login/.test(location.pathname) || document.querySelector('input[name="password"]')) {
      report('login');
      return;
    }
    var main = document.querySelector('main') || document.body;
    if (main && UNAVAILABLE_TEXT.test(main.innerText || '')) { report('unavailable'); return; }
    if (mainMedia()) report('ready');
  }

  // ---------- playback ----------

  function largestVideo() {
    var vids = document.querySelectorAll('video');
    var best = null, bestArea = 0;
    for (var i = 0; i < vids.length; i++) {
      var r = vids[i].getBoundingClientRect();
      if (r.width * r.height > bestArea) { best = vids[i]; bestArea = r.width * r.height; }
    }
    return best;
  }

  function applyPlayback() {
    var vids = document.querySelectorAll('video');
    var main = active ? largestVideo() : null;
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i];
      if (v === main) {
        if (v.paused) {
          v.play().catch(function () {
            // Unmuted autoplay can be refused before you've interacted with the page; play muted.
            v.muted = true;
            v.play().catch(function () {});
          });
        }
      } else if (!v.paused) {
        v.pause();
      }
    }
  }

  // Instagram starts videos by itself; stop that in posts that aren't on screen.
  document.addEventListener('play', function (e) {
    if (!active && e.target && e.target.tagName === 'VIDEO') e.target.pause();
  }, true);

  window.addEventListener('message', function (e) {
    if (e.origin !== viewerOrigin || e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d.likesgram !== 'string') return;
    if (d.likesgram === 'activate') { active = true; applyPlayback(); }
    else if (d.likesgram === 'deactivate') { active = false; applyPlayback(); }
  });

  // Instagram renders after load and swaps elements around, so keep checking as the page changes.
  var pending = false;
  new MutationObserver(function () {
    if (pending) return;
    pending = true;
    setTimeout(function () {
      pending = false;
      checkStatus();
      applyPlayback();
    }, 250);
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('load', checkStatus);

  // ---------- pass navigation back to the viewer ----------

  var NAV_KEYS = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'j', 'k'];
  window.addEventListener('keydown', function (e) {
    var t = e.target;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (NAV_KEYS.indexOf(e.key) < 0) return;
    e.preventDefault();
    e.stopPropagation();
    send('key', { key: e.key });
  }, true);

  // Can this element, or anything around it, still scroll in this direction?
  function canScroll(el, dir) {
    for (; el && el !== document; el = el.parentNode) {
      if (el.nodeType !== 1) continue;
      var isRoot = el === document.scrollingElement;
      var oy = isRoot ? 'auto' : getComputedStyle(el).overflowY;
      if (!/(auto|scroll)/.test(oy) || el.scrollHeight <= el.clientHeight + 1) continue;
      if (dir > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      if (dir < 0 && el.scrollTop > 0) return true;
    }
    return false;
  }

  var wheelLockUntil = 0;
  window.addEventListener('wheel', function (e) {
    if (Math.abs(e.deltaY) < 20 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    var dir = e.deltaY > 0 ? 1 : -1;
    if (canScroll(e.target, dir) || canScroll(document.scrollingElement, dir)) return;
    var now = Date.now();
    if (now < wheelLockUntil) return;
    wheelLockUntil = now + 700;
    send('wheel', { dir: dir });
  }, { passive: true });
})();
