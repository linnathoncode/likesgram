/*
 * Keeps your like list between visits, per Instagram account, in chrome.storage.local, and
 * merges what a fresh walk of the Likes screen finds into it.
 *
 * The Likes screen lists posts in the order you liked them, newest first, and can only be read
 * from the top, page by page. So a walk from the top lines up with the cached list: new likes
 * show up before the first cached post, unliked posts are missing between cached ones, and
 * every post it passes comes with a fresh thumbnail link (Instagram's links stop working at
 * the time in their `oe=` parameter).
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

  // Parsed expiry per post, re-read only when its thumbnail link changes. checkStale runs this
  // over every post between the walk and the screen on each scroll frame.
  var expiry = new WeakMap();

  function isStale(it, now) {
    if (!it || !it.thumb) return false;
    var e = expiry.get(it);
    if (!e || e.thumb !== it.thumb) expiry.set(it, (e = { thumb: it.thumb, at: expiresAt(it.thumb) }));
    return e.at < (now || Date.now()) + STALE_MARGIN_MS;
  }

  // Id indexes for lists mergePage returned, so the next page of the same walk doesn't rebuild
  // them. An entry is handed over to the new list on each call (and dropped from the old one),
  // so a list that was changed elsewhere simply gets fresh indexes.
  var indexes = new WeakMap();

  function indexFor(items, pos) {
    var ix = indexes.get(items);
    indexes.delete(items);
    if (!ix) {
      ix = { all: new Map(), top: new Set(), topLen: 0 };
      for (var i = 0; i < items.length; i++) ix.all.set(items[i].id, (ix.all.get(items[i].id) || 0) + 1);
    }
    if (ix.topLen !== pos) {
      ix.top = new Set();
      for (var t = 0; t < pos && t < items.length; t++) ix.top.add(items[t].id);
      ix.topLen = pos;
    }
    return ix;
  }

  function forget(ix, id) {
    var n = ix.all.get(id);
    if (n > 1) ix.all.set(id, n - 1); else ix.all.delete(id);
  }

  // Merges one page of a walk from the top into `items`. `pos` is how many posts at the top this
  // walk has already confirmed. Returns the new list, the new pos, and whether the page met posts
  // that were already cached in place (`anchored`). Posts found in place are updated in place
  // (same objects, fresh fields), so anything holding them sees the new thumbnail.
  //
  // Cost per post is the LOOKAHEAD window plus O(1) id lookups; it used to scan the whole list
  // for every post not in the window (every new like), which made a first walk quadratic.
  function mergePage(items, pos, page) {
    var ix = indexFor(items, pos);
    var out = items.slice();
    var p = pos, anchored = false, added = 0, removed = 0, moved = 0;
    page.forEach(function (x) {
      var ci = -1;
      for (var k = p; k < Math.min(out.length, p + LOOKAHEAD); k++) {
        if (out[k].id === x.id) { ci = k; break; }
      }
      if (ci >= 0) {
        // Cached posts between here and the match are no longer in your likes: you unliked them.
        if (ci > p) {
          for (var r = p; r < ci; r++) forget(ix, out[r].id);
          removed += ci - p;
          out.splice(p, ci - p);
        }
        Object.assign(out[p], x);
        anchored = true;
        ix.top.add(out[p].id);
        p++;
        return;
      }
      var elsewhere = -1;
      if (ix.all.has(x.id)) {
        // The first copy is either above pos (seen earlier in this walk) or below the window.
        if (ix.top.has(x.id)) return; // repeated within this walk: keep the first
        for (var j = p + LOOKAHEAD; j < out.length; j++) if (out[j].id === x.id) { elsewhere = j; break; }
      }
      if (elsewhere >= 0) {
        // Far down the cached list: liked again since, so it moved up.
        out.splice(elsewhere, 1);
        moved++;
      } else {
        ix.all.set(x.id, (ix.all.get(x.id) || 0) + 1);
        added++;
      }
      out.splice(p, 0, x);
      ix.top.add(x.id);
      p++;
    });
    ix.topLen = p;
    indexes.set(out, ix);
    return { items: out, pos: p, anchored: anchored, added: added, removed: removed, moved: moved };
  }

  function key(account) { return PREFIX + account; }

  // { items, tailReq, more, checkedAt, gapId, savedAt } or null.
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
      checkedAt: d.checkedAt || 0, gapId: d.gapId || null, savedAt: Date.now()
    };
    await chrome.storage.local.set(o);
  }

  var api = { expiresAt: expiresAt, isStale: isStale, mergePage: mergePage, load: load, save: save };
  root.LikesCache = api;
})(typeof self !== 'undefined' ? self : this);
