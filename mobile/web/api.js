/*
 * Android version of src/api.js: same LikesApi.likedPage(next, range) contract, but the requests
 * bridge.js makes inside a hidden instagram.com frame are made natively instead (the Instagram
 * plugin in MainActivity.java), with the instagram.com cookies of Android's CookieManager.
 * The steps are bridge.js's: read fb_dtsg, lsd and __bkv from the Likes screen's HTML, then
 * ask its Bloks endpoint for the first page, a date-filtered first page, or the next page.
 */
(function () {
  'use strict';

  var IG = 'https://www.instagram.com';
  var F = window.LikesFeed;
  var Native = window.LikesNative;

  var LIKES_PAGE = IG + '/your_activity/interactions/likes/';
  var FIRST = 'com.instagram.privacy.activity_center.liked_media_screen';
  var NEXT = 'com.instagram.privacy.activity_center.liked_next';
  var REFRESH = 'com.instagram.privacy.activity_center.liked_refresh';

  // Same as bridge.js: the Likes screen's "Sort & filter" fields.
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

  function request(opts) {
    if (!Native) return Promise.reject(new Error('likesgram’s Android plugin is missing.'));
    return Native.request(opts);
  }

  var tokens = null; // { dtsg, lsd, bkv }

  async function getTokens() {
    var res = await request({ url: LIKES_PAGE, method: 'GET', document: true });
    if (/\/accounts\/login/.test(res.url)) return { login: true };
    var html = res.body;
    var dtsg = html.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/) || html.match(/"dtsg":\{"token":"([^"]+)"/);
    var lsd = html.match(/"LSD",\[\],\{"token":"([^"]+)"/);
    var bkv = html.match(/"WebBloksVersioningID",\[\],\{"versioningID":"([0-9a-f]+)"/);
    if (!dtsg) return { login: /"viewerId":null|"is_logged_in":false|accounts\/login/.test(html) };
    if (!lsd || !bkv) return { missing: [!lsd && 'LSD', !bkv && 'WebBloksVersioningID'].filter(Boolean).join(', ') };
    return { dtsg: dtsg[1], lsd: lsd[1], bkv: bkv[1] };
  }

  function post(t, appid, type, params) {
    var j = 0;
    for (var i = 0; i < t.dtsg.length; i++) j += t.dtsg.charCodeAt(i);
    var body = new URLSearchParams({
      __d: 'www', __a: '1', __comet_req: '7',
      fb_dtsg: t.dtsg, jazoest: '2' + j, lsd: t.lsd,
      params: JSON.stringify(params)
    });
    return request({
      url: IG + '/async/wbloks/fetch/?appid=' + appid + '&type=' + type + '&__bkv=' + t.bkv,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-FB-LSD': t.lsd, 'Referer': LIKES_PAGE },
      body: body.toString()
    });
  }

  async function ask(next, fresh, range) {
    try {
      if (!tokens || fresh) {
        var t = await getTokens();
        if (t.login) return { login: true };
        if (t.missing) return { error: 'Couldn’t find ' + t.missing + ' on Instagram’s Likes page.' };
        tokens = t;
      }
      if (next) return await post(tokens, NEXT, 'action', next);
      if (range) return await post(tokens, REFRESH, 'action', refreshParams(range));
      return await post(tokens, FIRST, 'app', {});
    } catch (err) {
      return { error: 'Couldn’t reach instagram.com (' + ((err && err.message) || err) + '). Check your connection, then retry.' };
    }
  }

  function loginError() {
    var err = new Error('Log in to Instagram, then retry.');
    err.login = true;
    return err;
  }

  // Unchanged from src/api.js from here on.
  async function likedPage(next, range) {
    var page = null, problem = null, status = 0;
    for (var attempt = 0; attempt < 2 && !page; attempt++) {
      var r = await ask(next, attempt > 0, next ? null : range);
      if (r.login || /\/accounts\/login/.test(r.url || '')) throw loginError();
      if (r.error) throw new Error(r.error);
      if (r.status === 429) throw new Error('Instagram asked Likesgram to slow down. Wait a few minutes, then retry.');
      status = r.status;
      var parsed = F.parseLikesAnswer(r.body);
      if (parsed.login) throw loginError();
      if (parsed.error) {
        problem = 'Instagram said: ' + parsed.error + (r.status !== 200 ? ' (HTTP ' + r.status + ')' : '');
        console.warn('Likesgram: unexpected answer from the Likes screen', r.status, String(r.body).slice(0, 2000));
        continue;
      }
      page = parsed;
    }
    if (!page) {
      var err = new Error(problem);
      err.refused = !(status >= 500);  // Instagram turned the request down, rather than being unwell
      throw err;
    }
    if (!next && !range && !page.items.length && !page.next) {
      console.warn('Likesgram: no liked posts found in the first answer', page);
      throw new Error('Instagram’s Likes screen answered, but Likesgram found no posts in it. Its format may have changed.');
    }
    return { items: page.items, next: page.next, more: !!page.next };
  }

  window.LikesApi = { likedPage: likedPage };
})();
