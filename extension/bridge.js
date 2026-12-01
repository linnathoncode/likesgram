/*
 * Runs in a hidden instagram.com frame inside the Likesgram tab, and nowhere else.
 * It loads your liked posts the way instagram.com's own Likes screen
 * (Your activity → Interactions → Likes) does: it reads the page's request tokens from that
 * screen's HTML, then asks for the screen's first page and each next page. Your existing
 * Instagram login in this browser is used. It only answers the Likesgram page and only makes
 * these requests. With a date range, the first page comes from the screen's own
 * "Sort & filter" request (liked_refresh), which filters by the date you liked a post.
 */
(function () {
  'use strict';

  var PARENT = 'chrome-extension://' + chrome.runtime.id;
  var anc = location.ancestorOrigins;
  if (window.top === window || !anc || anc.length !== 1 || anc[0] !== PARENT) return;
  if (location.search.indexOf('likesgram-bridge') < 0) return;

  var LIKES_PAGE = '/your_activity/interactions/likes/';
  var FIRST = 'com.instagram.privacy.activity_center.liked_media_screen';
  var NEXT = 'com.instagram.privacy.activity_center.liked_next';
  var REFRESH = 'com.instagram.privacy.activity_center.liked_refresh';

  // The Likes screen's "Sort & filter" fields, as its Apply button sends them. The ids name
  // elements of that screen's layout; Instagram's own page sends these values.
  function refreshParams(range) {
    return {
      content_container_id: 338448940, content_element_id: 338448941, content_spinner_id: 338448942,
      entrypoint: '', main_account_history_events_state_value: '',
      main_attribute_order_state_value: 'newest_to_oldest', main_authors_state_value: '',
      main_content_type_value: 0, main_content_types_value: 'Posts, Reels',
      main_date_start_state_value: range.start, main_date_end_state_value: range.end,
      main_filter_to_visible_from_facebook_value: false, main_filter_to_visible_on_facebook_value: false,
      main_includes_location_value: false, main_liked_privately_value: false,
      main_order_state_value: true, shared_user_id: ''
    };
  }

  // Unix seconds, or -1 for an open end.
  function validRange(r) {
    if (!r || typeof r !== 'object') return false;
    return [r.start, r.end].every(function (v) { return Number.isInteger(v) && v >= -1 && v < 4e9; });
  }

  var tokens = null; // { dtsg, lsd, bkv }

  async function getTokens() {
    var res = await fetch(LIKES_PAGE, { credentials: 'include' });
    if (/\/accounts\/login/.test(res.url)) return { login: true };
    var html = await res.text();
    var dtsg = html.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/) || html.match(/"dtsg":\{"token":"([^"]+)"/);
    var lsd = html.match(/"LSD",\[\],\{"token":"([^"]+)"/);
    var bkv = html.match(/"WebBloksVersioningID",\[\],\{"versioningID":"([0-9a-f]+)"/);
    if (!dtsg) return { login: /"viewerId":null|"is_logged_in":false|accounts\/login/.test(html) };
    if (!lsd || !bkv) return { missing: [!lsd && 'LSD', !bkv && 'WebBloksVersioningID'].filter(Boolean).join(', ') };
    return { dtsg: dtsg[1], lsd: lsd[1], bkv: bkv[1] };
  }

  async function post(t, appid, type, params) {
    var j = 0;
    for (var i = 0; i < t.dtsg.length; i++) j += t.dtsg.charCodeAt(i);
    var body = new URLSearchParams({
      __d: 'www', __a: '1', __comet_req: '7',
      fb_dtsg: t.dtsg, jazoest: '2' + j, lsd: t.lsd,
      params: JSON.stringify(params)
    });
    var res = await fetch('/async/wbloks/fetch/?appid=' + appid + '&type=' + type + '&__bkv=' + t.bkv, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-FB-LSD': t.lsd },
      body: body
    });
    return { status: res.status, url: res.url, body: await res.text() };
  }

  function validNext(n) {
    if (!n || typeof n !== 'object' || Array.isArray(n)) return false;
    return Object.keys(n).every(function (k) { return typeof n[k] === 'string' && n[k].length < 20000; });
  }

  async function liked(next, fresh, range) {
    if (!tokens || fresh) {
      var t = await getTokens();
      if (t.login) return { login: true };
      if (t.missing) return { error: 'Couldn’t find ' + t.missing + ' on Instagram’s Likes page.' };
      tokens = t;
    }
    if (next) return post(tokens, NEXT, 'action', next);
    if (range) return post(tokens, REFRESH, 'action', refreshParams(range));
    return post(tokens, FIRST, 'app', {});
  }

  window.addEventListener('message', async function (e) {
    if (e.source !== window.parent || e.origin !== PARENT) return;
    var d = e.data;
    if (!d || d.likesgram !== 'liked') return;
    if (d.next != null && !validNext(d.next)) return;
    if (d.range != null && !validRange(d.range)) return;
    var reply;
    try {
      reply = await liked(d.next || null, d.fresh === true, d.range || null);
    } catch (err) {
      reply = { error: String((err && err.message) || err) };
    }
    reply.likesgram = 'response';
    reply.id = d.id;
    window.parent.postMessage(reply, PARENT);
  });

  window.parent.postMessage({ likesgram: 'bridge-ready' }, PARENT);
})();
