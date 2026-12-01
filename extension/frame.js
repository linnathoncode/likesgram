/*
 * Runs inside Instagram pages, but only when the page is shown directly inside the Likesgram
 * viewer. Normal Instagram tabs are left alone.
 *
 *  - Tells the viewer when the post has rendered ("ready"), can't be shown ("unavailable"),
 *    or needs a login ("login").
 *  - Plays the video only while this post is the current one, pauses it otherwise.
 *  - Applies the viewer's volume setting to the post's videos.
 *  - When the viewer shows the page scaled to fit, keeps the page from scrolling, so what's
 *    below the post ("More posts from ...") stays out of view and scrolling moves to the next
 *    post. Panels inside the post (comments) still scroll.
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
  var sound = null;              // { volume, muted } from the viewer
  var soundApplied = new WeakSet(); // videos that already got the setting once

  // Sets the viewer's volume on a video. Muting is applied once per video (and whenever you change
  // it in the viewer), so Instagram's own sound button inside the post still works afterwards.
  function applySound(v, force) {
    if (!sound || !v) return;
    v.volume = sound.volume;
    if (force || !soundApplied.has(v)) {
      v.muted = sound.muted || sound.volume === 0;
      soundApplied.add(v);
    }
  }

  // Other extensions (or Instagram) may mute or turn down the current video. While this post is
  // the current one, put Likesgram's setting back. Give up on a video if something keeps
  // changing it back (more than 20 times in 2 s), so two extensions can't flip it forever.
  // Videos muted only because the browser refused autoplay with sound are left alone.
  var autoplayMuted = new WeakSet();
  var corrections = new WeakMap();
  document.addEventListener('volumechange', function (e) {
    var v = e.target;
    if (!sound || !active || !v || v.tagName !== 'VIDEO' || autoplayMuted.has(v)) return;
    var wantMuted = sound.muted || sound.volume === 0;
    if (v.muted === wantMuted && Math.abs(v.volume - sound.volume) < 0.005) return;
    var now = Date.now();
    var c = corrections.get(v);
    if (!c || now - c.since > 2000) c = { since: now, n: 0 };
    c.n++;
    corrections.set(v, c);
    if (c.n > 20) return;
    v.volume = sound.volume;
    v.muted = wantMuted;
  }, true);

  // ---------- fit mode: show only the post card ----------
  //
  // The viewer shows this page scaled to fit. Instagram's own page chrome (the icon bar on the
  // left, "More posts from ...", the floating Messages button) would show around and over the
  // post, so the card (media plus side panel) is pinned at the size it had in the page, with
  // black around it, and pinned page chrome is hidden. The card's size goes to the viewer, which
  // scales exactly that. Dialogs Instagram opens later (who liked, share) still show on top.
  var FIT_CSS =
    'html, body { overflow: hidden !important; background: #000 !important; }' +
    '[data-lg-hide] { display: none !important; }' +
    '[data-lg-post] { position: fixed !important; top: 0 !important; left: 50% !important;' +
    ' transform: translateX(-50%) !important; margin: 0 !important; z-index: 1 !important;' +
    ' width: var(--lg-w) !important; height: var(--lg-h) !important; max-width: none !important;' +
    ' box-sizing: border-box !important; box-shadow: 0 0 0 100vmax #000 !important; }';
  var fitStyle = null;
  var post = null;
  var sentSize = '';

  function setFit(fit) {
    if (fit && !fitStyle) {
      fitStyle = document.createElement('style');
      fitStyle.textContent = FIT_CSS;
      (document.head || document.documentElement).appendChild(fitStyle);
      window.scrollTo(0, 0);
      isolate();
    } else if (!fit && fitStyle) {
      fitStyle.remove();
      fitStyle = null;
      unisolate();
    }
  }

  // The card: the nearest box around the main media that also holds the post's date and is
  // clearly wider than the media (so it includes the side panel).
  function findPost() {
    var m = mainMedia();
    if (!m) return null;
    var mw = m.getBoundingClientRect().width;
    for (var p = m.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.querySelector('time') && p.getBoundingClientRect().width >= mw + 200) return p;
    }
    return null;
  }

  // Hides pinned (fixed/sticky) page chrome that isn't the card and isn't a dialog.
  function hideChrome() {
    var p = post;
    if (!fitStyle || !p || !p.isConnected) return;
    document.querySelectorAll('body *').forEach(function (e) {
      if (e === p || e.contains(p) || p.contains(e) || e.closest('[data-lg-hide]')) return;
      if (e.getAttribute('role') === 'dialog' || e.querySelector('[role="dialog"]')) return;
      var pos = getComputedStyle(e).position;
      if (pos === 'fixed' || pos === 'sticky') e.setAttribute('data-lg-hide', '');
    });
  }

  function unisolate() {
    document.querySelectorAll('[data-lg-hide]').forEach(function (e) { e.removeAttribute('data-lg-hide'); });
    if (post) post.removeAttribute('data-lg-post');
    post = null;
    sentSize = '';
  }

  function isolate() {
    if (!fitStyle) return;
    if (post && post.isConnected) return;
    unisolate();
    var p = findPost();
    if (!p) return;
    var r = p.getBoundingClientRect();
    var w = Math.round(r.width), h = Math.round(r.height);
    p.style.setProperty('--lg-w', w + 'px');
    p.style.setProperty('--lg-h', h + 'px');
    p.setAttribute('data-lg-post', '');
    post = p;
    hideChrome();
    setTimeout(hideChrome, 1500); // Instagram adds some floating buttons a little later
    setTimeout(hideChrome, 4000);
    var size = w + 'x' + h;
    if (size !== sentSize) {
      sentSize = size;
      send('size', { w: w, h: h });
    }
  }

  function send(msg, extra) {
    var data = { likesgram: msg };
    for (var k in extra || {}) data[k] = extra[k];
    try { window.parent.postMessage(data, viewerOrigin); } catch (e) { /* viewer gone */ }
  }

  // What this frame is showing, so the viewer can log why a post failed.
  function diag(reason) {
    var main = document.querySelector('main') || document.body;
    return {
      reason: reason,
      path: location.pathname + location.search,
      title: document.title,
      text: main ? String(main.innerText || '').replace(/\s+/g, ' ').slice(0, 300) : '',
      media: document.querySelectorAll('video, img').length
    };
  }

  function report(status, reason) {
    if (reported) return;
    reported = status;
    send(status, status === 'ready' ? null : { diag: diag(reason) });
  }

  // Asked by the viewer when it gives up waiting for "ready".
  function describe() {
    send('diag', { diag: diag(reported ? 'reported ' + reported : 'no media found yet') });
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
      report('login', 'login page or password field');
      return;
    }
    var main = document.querySelector('main') || document.body;
    if (main && UNAVAILABLE_TEXT.test(main.innerText || '')) { report('unavailable', '"not available" text on the page'); return; }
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
        applySound(v);
        if (v.paused) {
          v.play().catch(function () {
            // Unmuted autoplay can be refused before you've interacted with the page; play muted.
            autoplayMuted.add(v);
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
    if (!e.target || e.target.tagName !== 'VIDEO') return;
    if (!active) { e.target.pause(); return; }
    applySound(e.target);
  }, true);
  // Instagram sets its own volume when a video loads; put ours back.
  document.addEventListener('loadedmetadata', function (e) {
    if (e.target && e.target.tagName === 'VIDEO') applySound(e.target);
  }, true);

  window.addEventListener('message', function (e) {
    if (e.origin !== viewerOrigin || e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d.likesgram !== 'string') return;
    if (d.likesgram === 'activate') { active = true; applyPlayback(); }
    else if (d.likesgram === 'deactivate') { active = false; applyPlayback(); }
    else if (d.likesgram === 'describe') describe();
    else if (d.likesgram === 'layout') setFit(!!d.fit);
    else if (d.likesgram === 'sound' && typeof d.volume === 'number') {
      sound = { volume: Math.max(0, Math.min(1, d.volume)), muted: !!d.muted };
      document.querySelectorAll('video').forEach(function (v) {
        // You changed the sound in Likesgram: that wins, and the give-up counter starts over.
        autoplayMuted.delete(v);
        corrections.delete(v);
        applySound(v, true);
      });
    }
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
      isolate(); // Instagram may re-render the card; pin the new one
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
