/*
 * Turns an Instagram "Download your information" export into a list of liked posts.
 *
 * The export layout has changed over the years, so this does not rely on one
 * exact shape. It knows the two layouts seen so far and falls back to a generic
 * walk that picks up any object holding an Instagram post or reel link.
 *
 *   Older layout (likes/liked_posts.json):
 *     { "likes_media_likes": [
 *         { "title": "author", "string_list_data": [
 *             { "href": "https://www.instagram.com/p/ID/", "value": "...", "timestamp": 1690000000 } ] } ] }
 *
 *   Newer layout (your_instagram_activity/likes/liked_posts.json):
 *     [ { "timestamp": 1730000000, "label_values": [
 *           { "label": "URL", "value": "https://www.instagram.com/reel/ID/", "href": "..." },
 *           { "label": "Owner", "dict": [ { "dict": [ { "label": "Username", "value": "author" } ] } ] } ] } ]
 *
 * Works in the browser (window.LikesParser) and in Node (module.exports) for tests.
 */
(function (root) {
  'use strict';

  // instagram.com/p/ID, /reel/ID, /reels/ID, /tv/ID, optionally with a username segment before it.
  var POST_URL = /instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(p|reels?|tv)\/([A-Za-z0-9_-]{5,})/;

  function parsePostUrl(str) {
    if (typeof str !== 'string') return null;
    var m = POST_URL.exec(str);
    if (!m) return null;
    var kind = m[1] === 'p' ? 'p' : m[1] === 'tv' ? 'tv' : 'reel';
    return { kind: kind, id: m[2] };
  }

  // Instagram writes UTF-8 text as if each byte were a Latin-1 character ("JosÃ©").
  function fixText(s) {
    if (typeof s !== 'string' || !/[\u0080-ÿ]/.test(s)) return s;
    try {
      var bytes = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c > 255) return s; // already real Unicode
        bytes[i] = c;
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      return s;
    }
  }

  function toMs(t) {
    var n = typeof t === 'string' ? Number(t) : t;
    if (typeof n !== 'number' || !isFinite(n) || n <= 0) return null;
    return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  }

  function urlFromLink(obj) {
    if (!obj || typeof obj !== 'object') return null;
    return parsePostUrl(obj.href) || parsePostUrl(obj.value) || parsePostUrl(obj.url);
  }

  // Finds a username inside the newer layout's nested label/value/dict structure.
  function findUsername(node, depth) {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) {
        var r = findUsername(node[i], depth + 1);
        if (r) return r;
      }
      return null;
    }
    if (typeof node.label === 'string' && /^(user ?name|owner|author)$/i.test(node.label) &&
        typeof node.value === 'string' && node.value && !parsePostUrl(node.value)) {
      return node.value;
    }
    return findUsername(node.dict, depth + 1) || findUsername(node.label_values, depth + 1);
  }

  function siblingAuthor(obj) {
    var keys = ['title', 'author', 'username', 'owner'];
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (typeof v === 'string' && v && !parsePostUrl(v)) return v;
    }
    return null;
  }

  function siblingTime(obj) {
    return toMs(obj.timestamp) || toMs(obj.creation_timestamp) || toMs(obj.time) || null;
  }

  function makePost(link, author, time) {
    return { id: link.id, kind: link.kind, author: author ? fixText(author) : null, time: time };
  }

  function walk(node, out, depth) {
    if (!node || typeof node !== 'object' || depth > 40) return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) walk(node[i], out, depth + 1);
      return;
    }

    // Older layout.
    if (Array.isArray(node.string_list_data)) {
      var found = false;
      node.string_list_data.forEach(function (entry) {
        var link = urlFromLink(entry);
        if (link) {
          found = true;
          out.push(makePost(link, siblingAuthor(node), siblingTime(entry) || siblingTime(node)));
        }
      });
      if (found) return;
    }

    // Newer layout.
    if (Array.isArray(node.label_values)) {
      var link2 = null;
      for (var j = 0; j < node.label_values.length && !link2; j++) link2 = urlFromLink(node.label_values[j]);
      if (link2) {
        out.push(makePost(link2, findUsername(node.label_values, 0) || siblingAuthor(node), siblingTime(node)));
        return;
      }
    }

    // Anything else holding a post link directly.
    var link3 = urlFromLink(node);
    if (link3) {
      out.push(makePost(link3, siblingAuthor(node), siblingTime(node)));
      return;
    }

    for (var k in node) {
      if (Object.prototype.hasOwnProperty.call(node, k)) walk(node[k], out, depth + 1);
    }
  }

  /** Extracts liked posts from one parsed JSON value. Duplicates are not removed here. */
  function extractLikes(json) {
    var out = [];
    walk(json, out, 0);
    return out;
  }

  /** Merges lists, keeps one entry per post id (the most recent like), newest first. */
  function mergeLikes(lists) {
    var byId = new Map();
    lists.forEach(function (list) {
      list.forEach(function (p) {
        var prev = byId.get(p.id);
        if (!prev) {
          byId.set(p.id, p);
        } else {
          byId.set(p.id, {
            id: p.id,
            kind: prev.kind === 'reel' || p.kind === 'reel' ? 'reel' : prev.kind,
            author: prev.author || p.author,
            time: Math.max(prev.time || 0, p.time || 0) || null
          });
        }
      });
    });
    return Array.from(byId.values()).sort(function (a, b) { return (b.time || 0) - (a.time || 0); });
  }

  /**
   * Picks which files inside an export to read. Prefers liked_posts*.json, then any
   * "like" file that is not about comments, then every JSON file.
   */
  function pickLikeFiles(paths) {
    var json = paths.filter(function (p) { return /\.json$/i.test(p); });
    var liked = json.filter(function (p) { return /liked_posts[^/]*\.json$/i.test(p); });
    if (liked.length) return liked;
    var likes = json.filter(function (p) { return /like/i.test(p) && !/comment|story|stories/i.test(p); });
    if (likes.length) return likes;
    return json;
  }

  function embedUrl(post) {
    var kind = post.kind === 'reel' ? 'reel' : 'p';
    return 'https://www.instagram.com/' + kind + '/' + post.id + '/embed/';
  }

  function postUrl(post) {
    var kind = post.kind === 'reel' ? 'reel' : post.kind === 'tv' ? 'tv' : 'p';
    return 'https://www.instagram.com/' + kind + '/' + post.id + '/';
  }

  var api = {
    parsePostUrl: parsePostUrl,
    fixText: fixText,
    extractLikes: extractLikes,
    mergeLikes: mergeLikes,
    pickLikeFiles: pickLikeFiles,
    embedUrl: embedUrl,
    postUrl: postUrl
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LikesParser = api;
})(typeof self !== 'undefined' ? self : this);
