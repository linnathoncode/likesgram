/*
 * Reels-style dragging in the viewer on phones. A touch that starts on a post lands inside its
 * frame, where the viewer can't see it; slide.js sends the drag here instead
 * ("lgm-drag" messages), and the viewer's list follows the finger one to one. On release it
 * settles on the next or previous post (or back on this one) with a short ease-out, like Reels.
 * Drags that start on the list itself, beside a post, work the same way. The browser's own
 * scroll snapping is off on the phone: this file decides where the list comes to rest.
 * app.js notices the new current post by itself (it watches which slide is on screen). It also
 * answers the slides' share button and their "lgm-hello" (the post's thumbnail and author from the grid).
 */
(function () {
  'use strict';

  var reel = document.getElementById('reel');
  if (!reel) return;
  var SETTLE_MS = 220;
  var IDLE_MS = 150;  // a scroll we didn't make has stopped: settle it on a post
  var drag = null;    // { top, index, tops: [previous, this, next post's scroll position], height }
  var anim = 0, settling = false, idle = 0;

  // While the list is being dragged or settles, app.js holds back loading and unloading post
  // pages (heavy work that would make the list stutter). A time, not a flag, so a drag whose
  // end never arrives can't hold the loading back for good.
  function moving(ms) { reel._movingUntil = ms ? Date.now() + ms : 0; }

  // On the phone this file moves the list itself, so the browser's own scroll snapping stays
  // off (mobile.css sets the same). It used to be turned off for each drag and on again after
  // the settle. Chrome remembers the post it last snapped to, though, and when snapping came
  // back on (or the list changed under it) it could pull the list back to that older post:
  // the Reels feed "snapped back" after you had moved on.
  reel.style.scrollSnapType = 'none';

  function slides() { return reel.querySelectorAll('.slide'); }

  // A post's scroll position, to the subpixel (offsetTop and offsetHeight round, and slide
  // heights are fractional on most phones).
  function topOf(s) {
    return s.getBoundingClientRect().top - reel.getBoundingClientRect().top + reel.scrollTop;
  }

  // The post nearest to scroll position y (posts are in order, so a binary search).
  function nearest(list, y) {
    var lo = 0, hi = list.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      var a = topOf(list[mid]), b = topOf(list[mid + 1]);
      if (y >= (a + b) / 2) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function fromFrame(e, kind) {
    if (!/^https:\/\/www\.instagram\.com$/.test(e.origin) || !e.data || e.data.likesgram !== kind) return false;
    var frames = reel.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === e.source) return true;
    return false;
  }

  function settle(target) {
    cancelAnimationFrame(anim);
    clearTimeout(idle);
    var from = reel.scrollTop, t0 = performance.now();
    if (Math.abs(target - from) < 0.5) { reel.scrollTop = target; settling = false; moving(0); return; }
    settling = true;
    moving(SETTLE_MS + 200);
    function step(now) {
      var k = Math.min(1, (now - t0) / SETTLE_MS);
      var ease = 1 - Math.pow(1 - k, 3);
      reel.scrollTop = k < 1 ? from + (target - from) * ease : target;
      if (k < 1) anim = requestAnimationFrame(step);
      else { settling = false; moving(0); }
    }
    anim = requestAnimationFrame(step);
  }

  // ---------- one drag: start, follow the finger, settle ----------
  // The positions it can settle on (this post and the ones either side) are measured once, when
  // the drag starts, before the new current post starts loading its neighbours.

  function dragStart() {
    cancelAnimationFrame(anim);
    clearTimeout(idle);
    settling = false;
    var list = slides();
    var index = nearest(list, reel.scrollTop);
    if (index < 0) { drag = null; return; }
    moving(1000);
    drag = {
      top: reel.scrollTop,
      index: index,
      tops: [index > 0 ? topOf(list[index - 1]) : null, topOf(list[index]),
        index + 1 < list.length ? topOf(list[index + 1]) : null],
      height: list[index].getBoundingClientRect().height || reel.clientHeight
    };
  }

  function dragMove(dy) {
    if (!drag) dragStart();
    if (!drag) return;
    moving(1000);
    reel.scrollTop = drag.top - dy;
  }

  // dy: how far the finger moved (down is positive); v: its speed in px/ms, down is positive.
  function dragEnd(dy, v) {
    if (!drag) dragStart();
    var d = drag;
    drag = null;
    if (!d) { moving(0); return; }
    var step = 0;
    if (dy < -d.height * 0.2 || v < -0.4) step = 1;
    else if (dy > d.height * 0.2 || v > 0.4) step = -1;
    var target = d.tops[1 + step];
    if (target == null && step === 1) {
      // The next post may have been added during the drag (the list grows near its end).
      var list = slides();
      if (d.index + 1 < list.length) target = topOf(list[d.index + 1]);
    }
    settle(target == null ? d.tops[1] : target);
  }

  // A scroll this file didn't make (the list opening on a post, a jump, anything else) settles
  // on the nearest post once it stops, since the browser no longer snaps it.
  reel.addEventListener('scroll', function () {
    if (drag || settling) return;
    clearTimeout(idle);
    idle = setTimeout(function () {
      if (drag || settling) return;
      var list = slides();
      var i = nearest(list, reel.scrollTop);
      if (i >= 0) settle(topOf(list[i]));
    }, IDLE_MS);
  }, { passive: true });

  // Drags that start on the list itself, beside or above a post (its frame gets the rest).
  var touch = null;
  reel.addEventListener('touchstart', function (e) {
    // An "unavailable" card's own text may scroll; leave its touches to the browser.
    if (e.touches.length !== 1 || (e.target.closest && e.target.closest('.unavailable'))) { touch = null; return; }
    var t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY, axis: null, last: [{ y: t.clientY, t: e.timeStamp }] };
  }, { passive: true });
  reel.addEventListener('touchmove', function (e) {
    if (!touch || e.touches.length !== 1) return;
    e.preventDefault(); // the list only moves through dragMove
    var t = e.touches[0];
    var dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    if (!touch.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      touch.axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
      if (touch.axis === 'y') dragStart();
    }
    if (touch.axis !== 'y') return;
    touch.last.push({ y: t.clientY, t: e.timeStamp });
    if (touch.last.length > 5) touch.last.shift();
    dragMove(dy);
  }, { passive: false });
  function touchEnd(e) {
    var s = touch;
    touch = null;
    if (!s || s.axis !== 'y') return;
    var t = e.changedTouches[0], a = s.last[0];
    var v = e.timeStamp > a.t ? (t.clientY - a.y) / (e.timeStamp - a.t) : 0;
    dragEnd(t.clientY - s.y, v);
  }
  reel.addEventListener('touchend', touchEnd, { passive: true });
  reel.addEventListener('touchcancel', touchEnd, { passive: true });

  // The slide's share button (slide.js): Android's share sheet.
  window.addEventListener('message', function (e) {
    if (!fromFrame(e, 'lgm-share') || typeof e.data.url !== 'string') return;
    if (window.LikesNative) window.LikesNative.share({ url: e.data.url }).catch(function () {});
  });

  // A slide that has just started asks what the grid already knows about its post: the
  // thumbnail (only a link that hasn't expired) and the author. It shows them at once, in its
  // Reels layout, while it waits for Instagram's media info.
  window.addEventListener('message', function (e) {
    if (!fromFrame(e, 'lgm-hello')) return;
    var code = e.data.code;
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{5,}$/.test(code)) return;
    var sel = '[href$="/' + code + '/"]';
    var tile = document.querySelector('#grid a.tile' + sel) || document.querySelector('#side-grid a.stile' + sel);
    var item = tile && tile._item;
    var thumb = tile && typeof tile._thumb === 'string' && /^https:\/\//.test(tile._thumb) ? tile._thumb : null;
    var user = item && item.user && typeof item.user.name === 'string' ? item.user.name : null;
    try { e.source.postMessage({ likesgram: 'lgm-meta', code: code, thumb: thumb, user: user }, e.origin); } catch (err) { /* frame gone */ }
  });

  // Drags on a post: slide.js sends them from inside its frame.
  window.addEventListener('message', function (e) {
    if (!fromFrame(e, 'lgm-drag')) return;
    var d = e.data, dy = Number(d.dy) || 0;
    if (d.phase === 'start') dragStart();
    else if (d.phase === 'move') dragMove(dy);
    else if (d.phase === 'end') dragEnd(dy, Number(d.v) || 0);
  });
})();
