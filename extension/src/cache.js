/*
 * Keeps your like list between visits, per Instagram account, in chrome.storage.local, and
 * merges what a fresh walk of the Likes screen finds into it.
 *
 * The Likes screen lists posts in the order you liked them, newest first, and can only be read
 * from the top, page by page. So a walk from the top lines up with the cached list: new likes
 * show up before the first cached post, unliked posts are missing between cached ones, and
 * every post it passes comes with a fresh thumbnail link (Instagram's links stop working at
 * the time in their `oe=` parameter).
 *
 * mergePage and the expiry helpers are pure, so the tests run them under Node.
 */
(function (root) {
  'use strict';

  var PREFIX = 'likesgram:likes:v1:';
  var LOOKAHEAD = 30;                   // how far ahead in the cache a post may be and still count as "in place"
  var STALE_MARGIN_MS = 5 * 60 * 1000;  // treat a link as expired this long before it actually does

  // When a thumbnail link stops working (ms), from its oe= parameter (hex unix seconds).
  function expiresAt(url) {
    var m = /[?&]oe=([0-9a-f]{8})(?:&|$)/i.exec(url || '');
    return m ? parseInt(m[1], 16) * 1000 : Infinity;
  }

  function isStale(it, now) {
    return !!(it && it.thumb) && expiresAt(it.thumb) < (now || Date.now()) + STALE_MARGIN_MS;
  }

  // Merges one page of a walk from the top into `items`. `pos` is how many posts at the top this
  // walk has already confirmed. Returns the new list, the new pos, and whether the page met posts
  // that were already cached in place (`anchored`). Posts found in place are updated in place
  // (same objects, fresh fields), so anything holding them sees the new thumbnail.
  function mergePage(items, pos, page) {
    var out = items.slice();
    var p = pos, anchored = false, added = 0, removed = 0, moved = 0;
    page.forEach(function (x) {
      var ci = -1;
      for (var k = p; k < Math.min(out.length, p + LOOKAHEAD); k++) {
        if (out[k].id === x.id) { ci = k; break; }
      }
      if (ci >= 0) {
        // Cached posts between here and the match are no longer in your likes: you unliked them.
        removed += ci - p;
        out.splice(p, ci - p);
        Object.assign(out[p], x);
        anchored = true;
        p++;
        return;
      }
      var elsewhere = -1;
      for (var j = 0; j < out.length; j++) if (out[j].id === x.id) { elsewhere = j; break; }
      if (elsewhere >= 0 && elsewhere < p) return; // repeated within this walk: keep the first
      if (elsewhere >= 0) {
        // Far down the cached list: liked again since, so it moved up.
        out.splice(elsewhere, 1);
        moved++;
      } else {
        added++;
      }
      out.splice(p, 0, x);
      p++;
    });
    return { items: out, pos: p, anchored: anchored, added: added, removed: removed, moved: moved };
  }

  function key(account) { return PREFIX + account; }

  // { items, tailReq, more, checkedAt, savedAt } or null.
  async function load(account) {
    var k = key(account);
    var o = await chrome.storage.local.get(k);
    var d = o && o[k];
    if (!d || !Array.isArray(d.items)) return null;
    return d;
  }

  async function save(account, d) {
    var o = {};
    o[key(account)] = {
      items: d.items, tailReq: d.tailReq || null, more: !!d.more,
      checkedAt: d.checkedAt || 0, savedAt: Date.now()
    };
    await chrome.storage.local.set(o);
  }

  var api = { expiresAt: expiresAt, isStale: isStale, mergePage: mergePage, load: load, save: save };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LikesCache = api;
})(typeof self !== 'undefined' ? self : this);
