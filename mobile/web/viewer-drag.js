/*
 * Reels-style dragging in the viewer on phones. A touch that starts on a post lands inside its
 * frame, where the viewer can't see it; slide.js sends the drag here instead
 * ("lgm-drag" messages), and the viewer's list follows the finger one to one. On release it
 * settles on the next or previous post (or back on this one) with a short ease-out, like Reels.
 * app.js notices the new current post by itself (it watches which slide is on screen). It also
 * answers the slides' share button and their "lgm-hello" (the post's thumbnail and author from the grid).
 */
(function () {
  'use strict';

  var reel = document.getElementById('reel');
  if (!reel) return;
  var SETTLE_MS = 220;
  var drag = null;   // { top, index, height }
  var anim = 0;

  function slideHeight() {
    var s = reel.querySelector('.slide');
    return s ? s.offsetHeight : reel.clientHeight;
  }

  function fromFrame(e, kind) {
    if (!/^https:\/\/www\.instagram\.com$/.test(e.origin) || !e.data || e.data.likesgram !== kind) return false;
    var frames = reel.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === e.source) return true;
    return false;
  }

  function settle(target) {
    cancelAnimationFrame(anim);
    var from = reel.scrollTop, t0 = performance.now();
    function step(now) {
      var k = Math.min(1, (now - t0) / SETTLE_MS);
      var ease = 1 - Math.pow(1 - k, 3);
      reel.scrollTop = from + (target - from) * ease;
      if (k < 1) anim = requestAnimationFrame(step);
      else reel.style.scrollSnapType = '';
    }
    anim = requestAnimationFrame(step);
  }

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

  window.addEventListener('message', function (e) {
    if (!fromFrame(e, 'lgm-drag')) return;
    var d = e.data, dy = Number(d.dy) || 0;
    if (d.phase === 'start' || !drag) {
      cancelAnimationFrame(anim);
      var h = slideHeight();
      drag = { top: reel.scrollTop, index: Math.round(reel.scrollTop / h), height: h };
      reel.style.scrollSnapType = 'none'; // snapping would fight the finger
    }
    if (d.phase === 'move') {
      reel.scrollTop = drag.top - dy;
    } else if (d.phase === 'end') {
      var v = Number(d.v) || 0; // px/ms, positive = finger moving down
      var index = drag.index;
      if (dy < -drag.height * 0.2 || v < -0.4) index++;
      else if (dy > drag.height * 0.2 || v > 0.4) index--;
      var last = reel.querySelectorAll('.slide').length - 1;
      index = Math.max(0, Math.min(last, index));
      settle(index * drag.height);
      drag = null;
    }
  });
})();
