/*
 * A light, Reels-style slide for one liked post, shown in the viewer instead of Instagram's full
 * post page (which boots Instagram's whole web app per slide). MainActivity.java serves this
 * page when the viewer's frame asks for https://www.instagram.com/p/CODE/, with frame.js inlined
 * before it, so the viewer talks to it exactly as to a post page: frame.js reports "ready" once
 * the media is on the page, plays the current slide's video, pauses the others and applies the
 * viewer's volume.
 *
 * Being on www.instagram.com, the page reads the post from Instagram's media info endpoint with
 * your login (one small request) and plays the video straight from Instagram's CDN.
 *  - The video or photo fills the slide; a carousel pages sideways. Tap: play/pause.
 *    Double tap: like.
 *  - Right rail: like, comment (a comments sheet over the video, prefetched; writing a comment
 *    opens Instagram's comments page in the slide), share (Android's share sheet) and save. Like, save and follow call Instagram's web endpoints when you tap
 *    them; if Instagram refuses, the slide offers Instagram's full post page instead.
 *  - Bottom left: friends who liked it (bubbles), author with Follow, caption (tap to expand).
 *  - A photo post's song: its name under the caption, played by frame.js. Tap: play/pause.
 *  - Vertical drags go to the viewer (viewer-drag.js), which moves the list with the finger.
 *  - The Reels layout is drawn the moment the page is parsed, with the grid's thumbnail blurred
 *    behind it, so a slide never sits blank while the media info request runs.
 */
(function () {
  'use strict';

  var APP = '__APP_ORIGIN__';
  var CODE = (location.pathname.match(/^\/(?:p|reel)\/([A-Za-z0-9_-]+)\//) || [])[1];
  var root = document.getElementById('lg');
  var HEADERS = {
    'X-IG-App-ID': '936619743392459',
    'X-Requested-With': 'XMLHttpRequest'
  };

  function send(msg, extra) {
    var data = { likesgram: msg };
    for (var k in extra || {}) data[k] = extra[k];
    try { window.parent.postMessage(data, APP); } catch (e) { /* viewer gone */ }
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function csrf() { return (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || ''; }

  function api(path, method) {
    var h = { 'X-CSRFToken': csrf() };
    for (var k in HEADERS) h[k] = HEADERS[k];
    if (method === 'POST') h['Content-Type'] = 'application/x-www-form-urlencoded';
    return fetch(path, { method: method || 'GET', credentials: 'include', headers: h, body: method === 'POST' ? '' : undefined });
  }

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function mediaId(code) {
    var n = BigInt(0);
    for (var i = 0; i < code.length && i < 11; i++) n = n * BigInt(64) + BigInt(B64.indexOf(code[i]));
    return n.toString();
  }

  function short(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return n.toLocaleString('en-US');
  }

  // ---------- icons (simple outlines in the usual Reels style) ----------

  var ICON = {
    heart: '<path d="M12 20.3s-7.8-4.6-9.3-9.5C1.6 7.3 3.9 4 7.4 4c2 0 3.5 1.1 4.6 2.7C13.1 5.1 14.6 4 16.6 4c3.5 0 5.8 3.3 4.7 6.8-1.5 4.9-9.3 9.5-9.3 9.5z"/>',
    comment: '<path d="M20.7 16.4A9 9 0 1 0 17.3 20l3.9 1.1z"/>',
    share: '<path d="M22 3 9.2 10.1M22 3l-7 18-3.6-8.6L2.8 9z"/>',
    save: '<path d="M19 21 12 15.5 5 21V3h14z"/>',
    play: '<path d="M8 5.5v13l11-6.5z"/>'
  };
  function svg(name, filled) {
    var s = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="' + (filled ? 'currentColor' : 'none') +
      '" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' + ICON[name] + '</svg>';
    var d = document.createElement('div');
    d.innerHTML = s;
    return d.firstChild;
  }

  // ---------- media ----------

  // The rendition closest to what a phone screen needs (Instagram lists several).
  function pick(list, want) {
    var best = null;
    (list || []).forEach(function (c) {
      if (!c || !/^https:\/\//.test(c.url || '')) return;
      if (!best || Math.abs(c.width - want) < Math.abs(best.width - want)) best = c;
    });
    return best && best.url;
  }

  function mediaEl(m) {
    var poster = pick(m.image_versions2 && m.image_versions2.candidates, 720);
    var url = pick(m.video_versions, 720);
    if (url) {
      var v = el('video');
      v.src = url;
      if (poster) v.poster = poster;
      v.playsInline = true;
      v.loop = true;
      v.preload = 'auto';
      v.setAttribute('playsinline', '');
      return v;
    }
    var img = el('img');
    img.src = poster || '';
    img.alt = '';
    img.decoding = 'async';
    return img;
  }

  function renderMedia(it) {
    var stage = el('div', 'stage');
    var items = it.carousel_media && it.carousel_media.length ? it.carousel_media : [it];
    var strip = el('div', 'strip');
    items.forEach(function (m) {
      var cell = el('div', 'cell');
      cell.appendChild(mediaEl(m));
      strip.appendChild(cell);
    });
    stage.appendChild(strip);
    if (items.length > 1) {
      var dots = el('div', 'dots');
      items.forEach(function (m, i) { var d = el('i'); if (!i) d.className = 'on'; dots.appendChild(d); });
      stage.appendChild(dots);
      strip.addEventListener('scroll', function () {
        var i = Math.round(strip.scrollLeft / strip.clientWidth);
        Array.prototype.forEach.call(dots.children, function (d, k) { d.className = k === i ? 'on' : ''; });
        // Only the video on screen plays.
        Array.prototype.forEach.call(strip.querySelectorAll('video'), function (v) {
          var on = Math.abs(v.parentNode.offsetLeft - strip.scrollLeft) < 4;
          if (!on && !v.paused) v.pause();
        });
      }, { passive: true });
    }
    var paused = el('div', 'paused');
    paused.appendChild(svg('play', true));
    paused.hidden = true;
    stage.appendChild(paused);
    return stage;
  }

  function currentVideo() {
    var strip = root.querySelector('.strip');
    if (!strip) return null;
    var vids = strip.querySelectorAll('video');
    for (var i = 0; i < vids.length; i++) {
      if (Math.abs(vids[i].parentNode.offsetLeft - strip.scrollLeft) < 4) return vids[i];
    }
    return null;
  }

  // ---------- overlay ----------

  var state = null; // { it, liked, likes, saved, following }
  var rail = {};

  function toast(text, action) {
    var t = root.querySelector('.toast');
    if (t) t.remove();
    t = el('div', 'toast');
    t.appendChild(el('span', null, text));
    if (action) {
      var b = el('button', null, action.label);
      b.type = 'button';
      b.addEventListener('click', function (e) { e.stopPropagation(); action.run(); });
      t.appendChild(b);
    }
    root.appendChild(t);
    setTimeout(function () { if (t.isConnected) t.remove(); }, 4500);
  }

  function fullPage() { location.href = '/p/' + CODE + '/?lgm=page'; }

  function refused(what) {
    toast('Instagram didn’t accept the ' + what + ' here.', { label: 'Open post page', run: fullPage });
  }

  function railButton(key, icon, onTap) {
    var b = el('button', 'act ' + key);
    b.type = 'button';
    b.appendChild(svg(icon, false));
    var c = el('span');
    b.appendChild(c);
    b.addEventListener('click', function (e) { e.stopPropagation(); onTap(); });
    rail[key] = { button: b, count: c, icon: icon };
    return b;
  }

  function setIcon(key, filled) {
    var r = rail[key];
    r.button.replaceChild(svg(r.icon, filled), r.button.firstChild);
    r.button.classList.toggle('on', !!filled);
  }

  function renderRail() {
    setIcon('like', state.liked);
    rail.like.count.textContent = short(state.likes);
    rail.like.button.setAttribute('aria-label', state.liked ? 'Unlike' : 'Like');
    setIcon('save', state.saved);
    rail.save.button.setAttribute('aria-label', state.saved ? 'Remove from saved' : 'Save');
  }

  function toggle(key, path, what) {
    var on = !state[key];
    state[key] = on;
    if (key === 'liked') state.likes += on ? 1 : -1;
    renderRail();
    return api(path(on), 'POST').then(function (r) {
      if (r.ok) { try { sessionStorage.removeItem('lgm:info:' + CODE); } catch (e) { /* ok */ } return; }
      throw new Error('HTTP ' + r.status);
    }).catch(function () {
      state[key] = !on;
      if (key === 'liked') state.likes += on ? -1 : 1;
      renderRail();
      refused(what);
    });
  }

  function like() {
    var id = state.it.pk || mediaId(CODE);
    return toggle('liked', function (on) { return '/api/v1/web/likes/' + id + '/' + (on ? 'like' : 'unlike') + '/'; }, 'like');
  }

  function save() {
    var id = state.it.pk || mediaId(CODE);
    return toggle('saved', function (on) { return '/api/v1/web/save/' + id + '/' + (on ? 'save' : 'unsave') + '/'; }, 'save');
  }

  function share() {
    var url = 'https://www.instagram.com/' + (state.it.product_type === 'clips' ? 'reel' : 'p') + '/' + CODE + '/';
    send('lgm-share', { url: url });
  }

  function renderInfo(it) {
    var ui = el('div', 'ui');
    ui.appendChild(el('div', 'shade'));

    var r = el('div', 'rail');
    r.appendChild(railButton('like', 'heart', like));
    r.appendChild(railButton('comment', 'comment', openSheet));
    rail.comment.count.textContent = it.comments_disabled ? '' : short(it.comment_count);
    r.appendChild(railButton('share', 'share', share));
    r.appendChild(railButton('save', 'save', save));
    ui.appendChild(r);

    var info = el('div', 'info');
    var users = it.facepile_top_likers || [];
    if (!users.length) {
      (it.social_context || []).forEach(function (c) {
        if (c && c.social_context_type === 'liked_by' && !users.length) users = c.social_context_facepile_users || [];
      });
    }
    users = users.slice(0, 3);
    if (users.length) {
      var likers = el('div', 'likers');
      var faces = el('div', 'faces');
      users.forEach(function (u) {
        if (!/^https:\/\//.test(u.profile_pic_url || '')) return;
        var img = el('img');
        img.src = u.profile_pic_url;
        img.alt = '';
        faces.appendChild(img);
      });
      var text = el('span');
      text.appendChild(document.createTextNode('Liked by '));
      text.appendChild(el('b', null, String(users[0].username || '')));
      if (it.like_count > 1) text.appendChild(document.createTextNode(' and others'));
      likers.appendChild(faces);
      likers.appendChild(text);
      info.appendChild(likers);
    }

    var u = it.user || {};
    var author = el('div', 'author');
    if (/^https:\/\//.test(u.profile_pic_url || '')) {
      var pic = el('img');
      pic.src = u.profile_pic_url;
      pic.alt = '';
      author.appendChild(pic);
    }
    author.appendChild(el('b', null, String(u.username || '')));
    var fs = u.friendship_status || {};
    if (u.pk && !fs.following && !fs.outgoing_request) {
      var follow = el('button', 'follow', 'Follow');
      follow.type = 'button';
      follow.addEventListener('click', function (e) {
        e.stopPropagation();
        follow.disabled = true;
        api('/api/v1/friendships/create/' + u.pk + '/', 'POST').then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          follow.textContent = u.is_private ? 'Requested' : 'Following';
        }).catch(function () { follow.disabled = false; refused('follow'); });
      });
      author.appendChild(follow);
    }
    info.appendChild(author);

    var text2 = it.caption && it.caption.text ? String(it.caption.text) : '';
    if (text2) {
      var cap = el('div', 'caption', text2);
      cap.addEventListener('click', function (e) { e.stopPropagation(); cap.classList.toggle('open'); });
      info.appendChild(cap);
    }
    var line = songLine(it);
    if (line) info.appendChild(line);
    ui.appendChild(info);
    return ui;
  }

  // ♪ Song · Artist, as Instagram's app shows. frame.js plays it.
  function songLine(it) {
    var m = it.music_metadata && it.music_metadata.music_info;
    var a = m && m.music_asset_info;
    if (!a || !a.title) return null;
    return el('div', 'song', '♪ ' + a.title + (a.display_artist ? ' · ' + a.display_artist : ''));
  }

  // ---------- comments: a sheet over the video, read from Instagram's comments endpoint ----------
  // The first page is fetched as soon as the slide is the current one, so the sheet opens with
  // comments already there. More load as you scroll; replies load when you tap "View replies".
  // Writing a comment opens Instagram's own comments page in the slide.

  var comments = null; // { items, next, more, loading, error, total }
  var sheet = null, shown = 0, wantPrefetch = false;

  function postId() { return state.it.pk || mediaId(CODE); }

  function fetchComments() {
    if (!state) { wantPrefetch = true; return Promise.resolve(); }
    if (!comments) comments = { items: [], next: null, more: true, loading: null, error: null };
    if (comments.loading) return comments.loading;
    if (!comments.more) return Promise.resolve();
    var url = '/api/v1/media/' + postId() + '/comments/?can_support_threading=true&permalink_enabled=false' +
      (comments.next ? '&min_id=' + encodeURIComponent(comments.next) : '');
    comments.loading = api(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var seen = {};
      comments.items.forEach(function (c) { seen[c.pk] = true; });
      var fresh = (j.comments || []).filter(function (c) { return !seen[c.pk]; });
      comments.items = comments.items.concat(fresh);
      // Web answers flag further pages as "headload" comments; next_min_id is the cursor.
      var next = j.next_min_id || null;
      comments.more = !!(next && next !== comments.next && fresh.length && (j.has_more_comments || j.has_more_headload_comments));
      comments.next = next;
      comments.total = j.comment_count;
      comments.error = null;
    }).catch(function (e) {
      comments.error = (e && e.message) || String(e);
    }).then(function () {
      comments.loading = null;
      renderComments();
    });
    return comments.loading;
  }

  function ago(sec) {
    var s = Math.max(0, Date.now() / 1000 - Number(sec || 0));
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 604800) return Math.floor(s / 86400) + 'd';
    if (s < 31536000) return Math.floor(s / 604800) + 'w';
    return Math.floor(s / 31536000) + 'y';
  }

  function commentEl(c, reply) {
    var row = el('div', 'c' + (reply ? ' reply' : ''));
    var u = c.user || {};
    var av = el('img', 'av');
    if (/^https:\/\//.test(u.profile_pic_url || '')) av.src = u.profile_pic_url;
    av.alt = '';
    row.appendChild(av);
    var body = el('div', 'cb');
    var head = el('div', 'cn');
    head.appendChild(el('b', null, String(u.username || '')));
    head.appendChild(el('span', 'ago', ago(c.created_at)));
    body.appendChild(head);
    body.appendChild(el('div', 'ct', String(c.text || '')));
    if (!reply && c.child_comment_count > 0) {
      var kids = el('div', 'kids');
      var more = el('button', 'replies', 'View ' + c.child_comment_count + (c.child_comment_count === 1 ? ' reply' : ' replies'));
      more.type = 'button';
      more.addEventListener('click', function (e) {
        e.stopPropagation();
        more.disabled = true;
        more.textContent = 'Loading…';
        api('/api/v1/media/' + postId() + '/comments/' + c.pk + '/child_comments/').then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (j) {
          (j.child_comments || []).forEach(function (k) { kids.appendChild(commentEl(k, true)); });
          more.remove();
        }).catch(function () {
          more.disabled = false;
          more.textContent = 'Couldn’t load replies. Try again';
        });
      });
      body.appendChild(more);
      body.appendChild(kids);
    }
    row.appendChild(body);
    var likes = el('div', 'cl');
    likes.appendChild(svg('heart', !!c.has_liked_comment));
    if (c.comment_like_count) likes.appendChild(el('span', null, short(c.comment_like_count)));
    row.appendChild(likes);
    return row;
  }

  function renderComments() {
    if (!sheet || !comments) return;
    var list = sheet._list;
    for (; shown < comments.items.length; shown++) list.insertBefore(commentEl(comments.items[shown]), sheet._foot);
    var foot = sheet._foot;
    if (comments.loading) foot.textContent = 'Loading…';
    else if (comments.error) foot.textContent = 'Couldn’t load comments (' + comments.error + ').';
    else if (!comments.items.length) foot.textContent = 'No comments yet.';
    else foot.textContent = '';
    if (comments.total != null) sheet._title.textContent = short(comments.total) + ' comments';
  }

  function buildSheet() {
    sheet = el('div', 'sheet');
    var back = el('div', 'sheet-back');
    back.addEventListener('click', function (e) { e.stopPropagation(); closeSheet(); });
    var panel = el('div', 'sheet-panel');
    var head = el('div', 'sheet-head');
    var title = el('b', null, 'Comments');
    var x = el('button', 'x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close comments');
    x.addEventListener('click', function (e) { e.stopPropagation(); closeSheet(); });
    head.appendChild(title);
    head.appendChild(x);
    var list = el('div', 'list');
    var foot = el('div', 'list-foot');
    list.appendChild(foot);
    list.addEventListener('scroll', function () {
      if (list.scrollTop + list.clientHeight > list.scrollHeight - 400) fetchComments();
    }, { passive: true });
    var compose = el('button', 'compose', 'Add a comment…');
    compose.type = 'button';
    compose.addEventListener('click', function (e) { e.stopPropagation(); location.href = '/p/' + CODE + '/comments/'; });
    panel.appendChild(head);
    panel.appendChild(list);
    panel.appendChild(compose);
    sheet.appendChild(back);
    sheet.appendChild(panel);
    sheet._list = list;
    sheet._foot = foot;
    sheet._title = title;
    sheet.hidden = true;
    root.appendChild(sheet);
  }

  // Back (the phone's, or the viewer's) closes the sheet first: it has its own history entry.
  function openSheet() {
    if (!state) return;
    if (!sheet) buildSheet();
    if (!sheet.hidden) return;
    sheet.hidden = false;
    history.pushState({ lgmSheet: true }, '');
    renderComments();
    if (!comments || (!comments.items.length && !comments.error)) fetchComments();
  }

  function closeSheet() {
    if (!sheet || sheet.hidden) return;
    if (history.state && history.state.lgmSheet) history.back(); // popstate hides it
    else sheet.hidden = true;
  }

  window.addEventListener('popstate', function () {
    if (sheet && !(history.state && history.state.lgmSheet)) sheet.hidden = true;
  });

  // The viewer says which slide is current (frame.js acts on the same messages).
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || e.origin !== APP || !e.data) return;
    if (e.data.likesgram === 'activate') {
      if (!comments) setTimeout(fetchComments, 400); // after the video has started
    } else if (e.data.likesgram === 'deactivate') {
      closeSheet();
    } else if (e.data.likesgram === 'lgm-meta' && e.data.code === CODE) {
      fillSkeleton(e.data);
    }
  });

  // ---------- first paint: the Reels layout before Instagram answers ----------
  // The page is drawn in its Reels layout as soon as it's parsed: the right-hand rail, the shade
  // and the author line, with empty counts. The viewer already knows the post's thumbnail and
  // author from the grid (viewer-drag.js answers "lgm-hello"), so those go in a moment later, the
  // thumbnail blurred behind everything. Once it has loaded, the slide tells the viewer it's
  // ready, so the next post starts loading straight away instead of after the media info
  // request. The real media and counts replace all this when the media info arrives.

  var backdrop = null;

  function renderSkeleton() {
    var stage = el('div', 'stage');
    backdrop = el('div', 'backdrop');
    stage.appendChild(backdrop);
    var ui = el('div', 'ui skel');
    ui.appendChild(el('div', 'shade'));
    var r = el('div', 'rail');
    ['heart', 'comment', 'share', 'save'].forEach(function (name) {
      var b = el('button', 'act');
      b.type = 'button';
      b.tabIndex = -1;
      b.setAttribute('aria-hidden', 'true');
      b.appendChild(svg(name, false));
      b.appendChild(el('span'));
      r.appendChild(b);
    });
    ui.appendChild(r);
    var info = el('div', 'info');
    var author = el('div', 'author');
    author.appendChild(el('i'));
    author.appendChild(el('b'));
    info.appendChild(author);
    ui.appendChild(info);
    root.appendChild(stage);
    root.appendChild(ui);
    send('lgm-hello', { code: CODE });
  }

  function fillSkeleton(meta) {
    if (state || !backdrop || !backdrop.isConnected) return; // the real post is already showing
    var name = root.querySelector('.skel .author b');
    if (name && typeof meta.user === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(meta.user)) name.textContent = meta.user;
    if (typeof meta.thumb !== 'string' || !/^https:\/\//.test(meta.thumb) || backdrop.firstChild) return;
    var img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', function () {
      if (!backdrop || backdrop.firstChild) return;
      backdrop.appendChild(img);
      if (!state) send('ready'); // the post's picture is on screen
    });
    img.src = meta.thumb;
  }

  // The real media is painting: fade the blurred thumbnail out.
  function dropBackdrop() {
    var b = backdrop;
    backdrop = null;
    if (!b || !b.isConnected) return;
    b.classList.add('gone');
    setTimeout(function () { b.remove(); }, 250);
  }

  // ---------- loading ----------

  function failed(kind, reason) {
    root.textContent = '';
    var main = el('div', 'msg', kind === 'login' ? 'Log in to Instagram to see this post.' : 'This post isn’t available.');
    root.appendChild(main);
    send(kind, { diag: { reason: reason, path: location.pathname, title: document.title, text: '', media: 0 } });
  }

  // Media info is kept for a while, so coming back to a post skips the request. Instagram's
  // video links last for hours; counts may lag a little.
  var CACHE_MS = 20 * 60 * 1000;
  function cached() {
    try {
      var c = JSON.parse(sessionStorage.getItem('lgm:info:' + CODE) || 'null');
      return c && Date.now() - c.at < CACHE_MS ? c.json : null;
    } catch (e) { return null; }
  }
  function remember(json) {
    try { sessionStorage.setItem('lgm:info:' + CODE, JSON.stringify({ at: Date.now(), json: json })); } catch (e) { /* full */ }
  }

  // The slide may already have told the viewer it's ready (the thumbnail showed), so the viewer
  // no longer times it out itself: a media info request that hangs ends here instead.
  var INFO_TIMEOUT_MS = 15000;

  function load() {
    if (!CODE) { failed('unavailable', 'no post code in the address'); return; }
    var hit = cached();
    var answer = hit ? Promise.resolve(hit) : new Promise(function (resolve, reject) {
      setTimeout(function () { reject(new Error('no answer within ' + INFO_TIMEOUT_MS / 1000 + ' s')); }, INFO_TIMEOUT_MS);
      api('/api/v1/media/' + mediaId(CODE) + '/info/').then(function (r) {
        if (/\/accounts\/login/.test(r.url) || r.status === 401 || r.status === 403) { failed('login', 'media info: HTTP ' + r.status); return null; }
        if (!r.ok) { failed('unavailable', 'media info: HTTP ' + r.status); return null; }
        return r.json().then(function (j) { remember(j); return j; });
      }).then(resolve, reject);
    });
    answer.then(function (j) {
      if (!j) return;
      var it = j.items && j.items[0];
      if (!it) { failed('unavailable', 'media info had no item'); return; }
      state = { it: it, liked: !!it.has_liked, likes: Number(it.like_count) || 0, saved: !!it.has_viewer_saved };
      document.title = (it.user && it.user.username ? '@' + it.user.username : 'Post') + ' • Instagram';
      // Keep the blurred thumbnail behind the real media until that has painted, so the slide
      // never flashes black in between.
      var keep = backdrop && backdrop.firstChild ? backdrop : null;
      if (!keep) backdrop = null;
      root.textContent = '';
      var stage = renderMedia(it);
      root.appendChild(stage);
      root.appendChild(renderInfo(it));
      if (keep) {
        stage.insertBefore(keep, stage.firstChild);
        var first = stage.querySelector('.cell video, .cell img');
        if (first) {
          first.addEventListener(first.tagName === 'VIDEO' ? 'loadeddata' : 'load', dropBackdrop);
          first.addEventListener('error', dropBackdrop);
        }
        setTimeout(dropBackdrop, 4000);
      }
      renderRail();
      watchPlayback();
      if (it.music_metadata) document.dispatchEvent(new CustomEvent('likesgram-song', { detail: it.music_metadata }));
      if (wantPrefetch) fetchComments();
    }).catch(function (e) {
      if (state) return; // a late timeout after the post showed
      failed('unavailable', 'media info: ' + ((e && e.message) || e));
    });
  }

  // ---------- taps: play/pause, double tap to like ----------

  function watchPlayback() {
    var paused = root.querySelector('.paused');
    root.querySelectorAll('video').forEach(function (v) {
      function show() {
        paused.hidden = !(v === currentVideo() && v.paused && v.dataset.userPaused === '1');
        // frame.js reports play state to the viewer when the page changes.
        root.dataset.play = v.paused ? 'paused' : 'playing';
      }
      v.addEventListener('play', function () { delete v.dataset.userPaused; show(); });
      v.addEventListener('pause', show);
    });
  }

  var lastTap = 0, tapTimer = 0;
  root.addEventListener('click', function (e) {
    if (!state || e.target.closest('button, .caption, .toast, .sheet')) return;
    var now = Date.now();
    if (now - lastTap < 300) {
      clearTimeout(tapTimer);
      lastTap = 0;
      if (!state.liked) like();
      var h = svg('heart', true);
      h.setAttribute('class', 'burst');
      root.appendChild(h);
      setTimeout(function () { h.remove(); }, 800);
      return;
    }
    lastTap = now;
    tapTimer = setTimeout(function () {
      var v = currentVideo();
      if (!v) { document.dispatchEvent(new Event('likesgram-tap')); return; } // a photo: its song
      if (v.paused) v.play().catch(function () {});
      else { v.dataset.userPaused = '1'; v.pause(); }
    }, 300);
  });

  // ---------- vertical drags go to the viewer ----------
  // Screen coordinates: the frame itself moves with the list while dragging.

  function tell(phase, dy, v) { send('lgm-drag', { phase: phase, dy: dy, v: v || 0 }); }
  function own(t) { return !!(t && t.closest && t.closest('.caption.open, .toast, .sheet')); }

  var start = null;
  document.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 1 || own(e.target)) { start = null; return; }
    var t = e.touches[0];
    start = { x: t.screenX, y: t.screenY, axis: null, last: [{ y: t.screenY, t: e.timeStamp }] };
  }, { capture: true, passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!start || e.touches.length !== 1) return;
    var t = e.touches[0];
    var dx = t.screenX - start.x, dy = t.screenY - start.y;
    if (!start.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      start.axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
      if (start.axis === 'y') tell('start', 0);
    }
    if (start.axis !== 'y') return;
    e.preventDefault();
    start.last.push({ y: t.screenY, t: e.timeStamp });
    if (start.last.length > 5) start.last.shift();
    tell('move', dy);
  }, { capture: true, passive: false });

  function end(e) {
    if (!start) return;
    var s = start;
    start = null;
    if (s.axis !== 'y') return;
    var t = e.changedTouches[0];
    var a = s.last[0];
    var v = e.timeStamp > a.t ? (t.screenY - a.y) / (e.timeStamp - a.t) : 0;
    tell('end', t.screenY - s.y, v);
  }
  document.addEventListener('touchend', end, { capture: true, passive: true });
  document.addEventListener('touchcancel', end, { capture: true, passive: true });

  renderSkeleton();
  load();
})();
