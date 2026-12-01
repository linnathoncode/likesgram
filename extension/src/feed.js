/*
 * Reads the answers of instagram.com's Likes screen (Your activity → Interactions → Likes).
 *
 * Those answers are "Bloks" UI descriptions: JSON (behind a `for (;;);` guard) whose strings
 * hold nested expressions such as
 *   (f4i, (dkc, "media_id", "media_code", ...), (dkc, "4028..._125", "Dfoz5M9tZud", ...))
 * i.e. a list of keys and a list of values. Each liked post is one of those maps, and the
 * request for the next page appears as
 *   (dmi, "com.instagram.privacy.activity_center.liked_next", (f4i, (dkc, "page_size", ...), (dkc, "9", ...)))
 *
 * Pure functions with no browser APIs, so the tests run them under Node.
 */
(function (root) {
  'use strict';

  var IG = 'https://www.instagram.com';
  var CODE = /^[A-Za-z0-9_-]{5,}$/;
  var NEXT_APP = 'com.instagram.privacy.activity_center.liked_next';

  function safeUrl(u) {
    return typeof u === 'string' && /^https:\/\//i.test(u) ? u : null;
  }

  // ---------- a small reader for Bloks expressions ----------

  function parseExpr(src) {
    var i = 0;
    function skip() {
      while (i < src.length && /[\s,]/.test(src[i])) i++;
    }
    function str() {
      var start = i++;
      while (i < src.length && src[i] !== '"') { if (src[i] === '\\') i++; i++; }
      i++;
      var raw = src.slice(start, i);
      try { return JSON.parse(raw); } catch (e) { return raw.slice(1, -1); }
    }
    function word() {
      var start = i;
      while (i < src.length && !/[\s,()"]/.test(src[i])) i++;
      if (i === start) { i++; return null; } // stray character: skip it
      var w = src.slice(start, i);
      if (/^-?\d+(\.\d+)?$/.test(w)) return Number(w);
      if (w === 'true') return true;
      if (w === 'false') return false;
      if (w === 'null') return null;
      return w;
    }
    function expr() {
      skip();
      if (src[i] === '(') {
        i++;
        skip();
        var node = { fn: word(), args: [] };
        for (;;) {
          skip();
          if (i >= src.length) throw new Error('Unclosed expression');
          if (src[i] === ')') { i++; return node; }
          node.args.push(expr());
        }
      }
      if (src[i] === '"') return str();
      return word();
    }
    return expr();
  }

  function walk(node, visit) {
    if (!node || typeof node !== 'object' || !Array.isArray(node.args)) return;
    visit(node);
    for (var k = 0; k < node.args.length; k++) walk(node.args[k], visit);
  }

  function unwrap(v) {
    return v && typeof v === 'object' && v.fn === 'ety' ? v.args[0] : v;
  }

  // (f4i, (dkc, keys...), (dkc, values...)) → { key: value }
  function asMap(node) {
    if (!node || node.fn !== 'f4i' || node.args.length < 2) return null;
    var keys = node.args[0], vals = node.args[1];
    if (!keys || keys.fn !== 'dkc' || !vals || vals.fn !== 'dkc') return null;
    var out = {};
    for (var k = 0; k < keys.args.length; k++) {
      if (typeof keys.args[k] === 'string') out[keys.args[k]] = unwrap(vals.args[k]);
    }
    return out;
  }

  function strings(value, out) {
    if (typeof value === 'string') {
      if (value.charAt(0) === '(' && (value.indexOf('media_code') >= 0 || value.indexOf(NEXT_APP) >= 0)) out.push(value);
    } else if (Array.isArray(value)) {
      for (var k = 0; k < value.length; k++) strings(value[k], out);
    } else if (value && typeof value === 'object') {
      for (var key in value) strings(value[key], out);
    }
    return out;
  }

  // ---------- liked posts ----------

  function itemFrom(m) {
    if (typeof m.media_code !== 'string' || !CODE.test(m.media_code)) return null;
    var type = Number(m.media_type);
    var reel = m.media_product_type === 'clips';
    // "Reel, 1 of 9, by @someone, shared November 12, 2026"
    var label = typeof m.accessibility_label === 'string' ? m.accessibility_label : '';
    var author = label.match(/@([A-Za-z0-9._]{1,30})/);
    var shared = label.match(/shared (.+)$/i);
    var time = shared ? Date.parse(shared[1]) : NaN;
    return {
      id: m.media_code,
      kind: reel ? 'reel' : type === 8 ? 'carousel' : type === 2 ? 'video' : 'photo',
      url: IG + '/' + (reel ? 'reel' : 'p') + '/' + m.media_code + '/',
      thumb: safeUrl(m.media_image_url),
      user: { name: author ? author[1] : null },
      time: isFinite(time) ? time : null
    };
  }

  function parseLikesAnswer(text) {
    var json;
    try { json = JSON.parse(String(text).replace(/^\s*for\s*\(;;\);/, '')); } catch (e) {
      return { error: 'Instagram’s answer wasn’t JSON.', format: true };
    }
    if (json && json.error) {
      var summary = String(json.errorSummary || json.errorDescription || 'Error ' + json.error);
      return { error: summary, code: json.error, login: json.error === 1357001 || /log ?in/i.test(summary) };
    }
    var items = [], seen = {}, next = null, unreadable = 0;
    strings(json, []).forEach(function (s) {
      var tree;
      try { tree = parseExpr(s); } catch (e) { unreadable++; return; }
      walk(tree, function (node) {
        if (node.fn === 'f4i') {
          var m = asMap(node);
          var it = m && m.media_code ? itemFrom(m) : null;
          if (it && !seen[it.id]) { seen[it.id] = true; items.push(it); }
        } else if (node.fn === 'dmi' && node.args[0] === NEXT_APP) {
          var params = asMap(node.args[1]);
          if (params && params.cursor) {
            next = {};
            for (var key in params) next[key] = params[key] == null ? '' : String(params[key]);
          }
        }
      });
    });
    return { items: items, next: next, unreadable: unreadable };
  }

  var api = { parseExpr: parseExpr, parseLikesAnswer: parseLikesAnswer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LikesFeed = api;
})(typeof self !== 'undefined' ? self : this);
