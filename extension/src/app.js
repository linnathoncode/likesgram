/*
 * Likesgram: the posts and reels you've liked, as a grid, fetched the way instagram.com's own
 * Likes screen fetches them (through bridge.js), with this browser's Instagram login.
 * Click a post to open the full-screen viewer, which shows each post as the real Instagram post
 * page (extension/frame.js runs inside those). Back (the button, Esc, or the browser's Back)
 * returns to the grid where you were.
 */
(function () {
  'use strict';

  var IG = 'https://www.instagram.com';
  var API = window.LikesApi;
  var Dates = window.LikesDates;
  var $ = function (id) { return document.getElementById(id); };

  // Tuning. Like-list pages are fetched only as you near the end of what's loaded, with a gap
  // between requests. Post pages are heavy, so only the current one and its neighbours are kept.
  var LOAD_GAP_MS = 1500;
  var PRELOAD_PX = 1500;                  // fetch the next page this far before the grid ends
  var VIEWER_PRELOAD = 5;                 // ...or this many posts before the end in the viewer
  var FRAME_AHEAD = 2, FRAME_BEHIND = 1;  // post pages preloaded around the current one (ahead = the way you're scrolling)
  var KEEP_AHEAD = 3, KEEP_BEHIND = 1;    // further than this, post pages are unloaded
  var FRAME_GAP_MS = 800;                 // the next preload starts when the last one shows its post, or after this
  var SETTLE_MS = 180;                    // wait for scrolling to settle before loading the current post
  var UNAVAILABLE_MS = 15000;             // after a post page loads, how long to wait for it to show media
  var NO_LOAD_MS = 25000;                 // post page never finished loading at all
  // Post pages load at a fixed desktop size, where Instagram shows the media at its own shape
  // with the caption, comments and "Liked by" beside it, then get scaled to fit the viewer.
  // Instagram switches to its phone layout below ~740 px wide and doesn't fit the post to the
  // window height, so the page itself can't be made to adapt.
  var PAGE_W = 820, PAGE_H = 660;
  var FIT_MIN_WIDTH = 560;                // narrower than this: no scaling, phone layout as is
  var MAX_SCALE = 1.25;
  var SESSION_MAX_AGE = 3 * 3600 * 1000;  // Instagram's thumbnail links expire, so don't reuse old ones
  var STORE = 'likesgram:session:v3';

  var html = document.documentElement;
  var grid = $('grid'), sentinel = $('sentinel'), statusEl = $('status');
  var viewer = $('viewer'), reel = $('reel'), vstatus = $('viewer-status');

  var items = [];            // everything fetched so far, in the Likes screen's order
  var seen = new Set();
  var nextReq = null, more = true, fetchedAt = 0;
  var loading = false, lastLoad = 0, loadTimer = null;
  var state = 'idle', stateMsg = ''; // idle | loading | login | error | end

  var tab = 'all';
  var dateFilter = null;      // liked-date filter (see dates.js), null for any time
  var view = [], tiles = [], slides = [];
  var current = -1, viewerOpen = false;
  var settleTimer = null, queueTimer = null, queue = [], waitingFor = -1;
  var direction = 1;                // 1 scrolling down, -1 up: preloads go that way first
  var statusSeen = false;           // true once any post frame has reported that it rendered
  var unavailable = new Set();      // post ids that failed this session

  // Volume for videos in the viewer: low by default, remembered in this browser.
  var VOLUME_KEY = 'likesgram:volume:v2';
  var DEFAULT_VOLUME = 0.07;
  var sound = { volume: DEFAULT_VOLUME, muted: false };
  try {
    var savedSound = JSON.parse(localStorage.getItem(VOLUME_KEY) || 'null');
    if (savedSound && typeof savedSound.volume === 'number' && savedSound.volume >= 0 && savedSound.volume <= 1) sound.volume = savedSound.volume;
    if (savedSound && typeof savedSound.muted === 'boolean') sound.muted = savedSound.muted;
  } catch (e) { /* keep defaults */ }

  var ICONS = {
    reel: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 8.3v7.4l6.2-3.7z" fill="currentColor"/></svg>',
    stack: '<svg viewBox="0 0 24 24"><rect x="7.5" y="3" width="13.5" height="13.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16.5 21H6a3 3 0 0 1-3-3V7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    external: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M16 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.2h-4.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  // ---------- small helpers ----------

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function icon(name, cls) {
    var s = el('span', cls);
    s.innerHTML = ICONS[name]; // constant markup from ICONS above
    return cls ? s : s.firstChild;
  }

  function extLink(href, cls, text) {
    var a = el('a', cls, text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function formatDate(ms) {
    return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  // ---------- grid ----------

  function matches(it) {
    if (tab === 'reels') return it.kind === 'reel' || it.kind === 'video';
    if (tab === 'posts') return it.kind === 'photo' || it.kind === 'carousel';
    return true;
  }

  function rebuild() {
    slides.forEach(function (s) { slideObserver.unobserve(s); });
    clearTimeout(queueTimer);
    queue = [];
    view = []; tiles = []; slides = [];
    current = -1;
    grid.textContent = '';
    reel.textContent = '';
    addToView(items);
  }

  function addToView(list) {
    var gf = document.createDocumentFragment();
    var rf = document.createDocumentFragment();
    list.forEach(function (it) {
      if (!matches(it)) return;
      var i = view.length;
      view.push(it);
      tiles.push(makeTile(it, i));
      gf.appendChild(tiles[i]);
      var s = el('section', 'slide');
      s.dataset.i = String(i);
      slides.push(s);
      rf.appendChild(s);
      slideObserver.observe(s);
    });
    grid.appendChild(gf);
    reel.appendChild(rf);
    updateCount();
  }

  function makeTile(it, i) {
    var a = el('a', 'tile');
    a.href = it.url;
    a.dataset.i = String(i);
    a.setAttribute('aria-label', (it.kind === 'reel' ? 'Reel' : 'Post') + (it.user.name ? ' by @' + it.user.name : ''));
    var img = new Image();
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.addEventListener('error', function () { a.classList.add('broken'); });
    if (it.thumb) img.src = it.thumb; else a.classList.add('broken');
    a.appendChild(img);
    if (it.kind === 'reel' || it.kind === 'video') a.appendChild(icon('reel', 'badge'));
    else if (it.kind === 'carousel') a.appendChild(icon('stack', 'badge'));
    if (it.user.name) {
      var hover = el('span', 'hover');
      hover.appendChild(el('span', null, '@' + it.user.name));
      a.appendChild(hover);
    }
    a.addEventListener('click', function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // let new-tab clicks through
      e.preventDefault();
      openViewer(Number(a.dataset.i));
    });
    return a;
  }

  function updateCount() {
    $('count').textContent = items.length
      ? items.length.toLocaleString() + (more ? '+' : '') + ' liked'
      : '';
  }

  // ---------- viewer slides: the real post page in a frame ----------

  function fill(i) {
    var s = slides[i];
    if (!s || s.dataset.filled) return;
    s.dataset.filled = '1';
    var it = view[i];
    var post = el('div', 'post');
    var box = el('div', 'frame-box');
    box.appendChild(placeholder());
    s._box = box;
    boxObserver.observe(box);
    var foot = el('div', 'post-foot');
    var who = it.user.name
      ? extLink(IG + '/' + encodeURIComponent(it.user.name) + '/', 'author', '@' + it.user.name)
      : el('span', 'author', it.kind === 'reel' ? 'Reel' : 'Post');
    foot.appendChild(who);
    if (it.time) foot.appendChild(el('span', 'date', formatDate(it.time)));
    var open = extLink(it.url, 'open', 'Open on Instagram ');
    open.appendChild(icon('external'));
    foot.appendChild(open);
    post.appendChild(box);
    post.appendChild(foot);
    s.appendChild(post);
  }

  function placeholder() {
    return el('div', 'frame-placeholder', '. + *');
  }

  // A "can't be shown" card stays until Try again. A "log in" card is retried whenever the post
  // comes back into the load window, so logging in and scrolling on is enough.
  function isFinal(s) { return s.dataset.state === 'unavailable'; }

  function mount(i) {
    var s = slides[i];
    if (!s) return;
    fill(i);
    if (s._frame || isFinal(s)) return;
    var it = view[i];
    if (unavailable.has(it.id)) { showUnavailable(s, it); return; }

    // The full Instagram page, with your login. Instagram's embed only if you ask for it on a failed post.
    var mode = s._mode || 'page';
    s._mode = mode;
    s._diag = null;
    s._postSize = null;
    var f = document.createElement('iframe');
    f.className = 'embed';
    // Reels open on their /p/ page: /reel/ shows the Reels feed with more reels after this one.
    var postPage = IG + '/p/' + it.id + '/';
    f.src = mode === 'embed' ? postPage + 'embed/captioned/' : postPage;
    f.title = (it.kind === 'reel' ? 'Reel' : 'Post') + (it.user.name ? ' by @' + it.user.name : '');
    f.allow = 'autoplay; encrypted-media; picture-in-picture; clipboard-write; fullscreen';
    f.setAttribute('allowfullscreen', '');
    s.dataset.state = 'loading';
    s._frame = f;

    var noLoad = setTimeout(function () {
      if (s._frame === f && s.dataset.state === 'loading') failed(s, it, 'frame never finished loading');
    }, NO_LOAD_MS);
    f.addEventListener('load', function () {
      clearTimeout(noLoad);
      if (s._frame !== f || s.dataset.state !== 'loading') return;
      s.dataset.state = 'loaded';
      tellSound(s);
      tellLayout(s);
      // frame.js posts "ready" once the post's media is on the page. Private or deleted posts
      // never get there. Only judge by this once some frame has proven the signal still arrives,
      // so a change on Instagram's side can't turn every post into a card.
      s._waitTimer = setTimeout(function () {
        if (s._frame !== f || s.dataset.state !== 'loaded') return;
        tell(s, 'describe'); // frame.js answers with what it sees, shown on the card
        setTimeout(function () {
          if (s._frame === f && s.dataset.state === 'loaded') failed(s, it, 'no media showed up within ' + UNAVAILABLE_MS / 1000 + ' s');
        }, 1000);
      }, UNAVAILABLE_MS);
    });

    s._box.textContent = '';
    s._box.appendChild(f);
    fitFrame(s);
  }

  function fitFrame(s) {
    var f = s && s._frame;
    if (!f) return;
    var w = s._box.clientWidth, h = s._box.clientHeight;
    var fit = s._mode !== 'embed' && w >= FIT_MIN_WIDTH && h > 0;
    if (fit) {
      // Once frame.js reports the post card's size, scale that card (pinned top centre in the
      // page) to fit, and centre it; the black page around it is clipped by the box.
      var pw = s._postSize ? s._postSize.w : PAGE_W;
      var ph = s._postSize ? s._postSize.h : PAGE_H;
      var scale = Math.min(w / pw, h / ph, MAX_SCALE);
      f.classList.add('fit');
      f.style.width = PAGE_W + 'px';
      f.style.height = PAGE_H + 'px';
      f.style.left = Math.round((w - PAGE_W * scale) / 2) + 'px';
      f.style.top = Math.round((h - ph * scale) / 2) + 'px';
      f.style.transform = 'scale(' + scale.toFixed(4) + ')';
    } else {
      f.classList.remove('fit');
      f.style.width = f.style.height = f.style.left = f.style.top = f.style.transform = '';
    }
    if (s._fit !== fit) { s._fit = fit; tellLayout(s); }
  }

  function tellLayout(s) {
    tell(s, 'layout', { fit: !!s._fit });
  }

  // Re-fit whenever a frame's box changes size (window resized, viewer shown).
  var boxObserver = new ResizeObserver(function (entries) {
    entries.forEach(function (e) {
      var s = e.target.closest('.slide');
      if (s && s._frame) fitFrame(s);
    });
  });
  window.addEventListener('resize', function () {
    for (var k = 0; k < slides.length; k++) if (slides[k]._frame) fitFrame(slides[k]);
  });

  function unmount(i) {
    var s = slides[i];
    if (!s || !s._frame) return;
    clearTimeout(s._waitTimer);
    s._frame = null;
    delete s.dataset.state;
    s._box.textContent = '';
    s._box.appendChild(placeholder());
  }

  function unmountAll() {
    for (var k = 0; k < slides.length; k++) if (slides[k]._frame) unmount(k);
  }

  // A post frame failed: show a card that says why and what Instagram displayed.
  function failed(s, it, reason, info) {
    var d = info || s._diag || null;
    console.warn('Likesgram: ' + (s._mode === 'embed' ? 'embed' : 'post page') + ' failed for ' + it.url + ': ' + reason, d || '');
    s._failure = { reason: reason, diag: d, mode: s._mode };
    unavailable.add(it.id);
    showUnavailable(s, it, /log in/.test(reason));
  }

  function markUnavailable(s, it) {
    unavailable.add(it.id);
    showUnavailable(s, it);
  }

  function button(cls, text, onClick) {
    var b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function showUnavailable(s, it, needsLogin) {
    clearTimeout(s._waitTimer);
    s._frame = null;
    s.dataset.state = needsLogin ? 'login' : 'unavailable';
    var c = el('div', 'unavailable');
    if (needsLogin) {
      c.appendChild(el('p', 'unavailable-title', 'Instagram showed this post logged out'));
      c.appendChild(el('p', null, 'Likesgram couldn’t get your Instagram login into the post page. If you’re logged in at instagram.com, send the details below to whoever maintains Likesgram.'));
    } else {
      c.appendChild(el('p', 'unavailable-title', 'This post can’t be shown here'));
      c.appendChild(el('p', null, 'It may be private or deleted, or Instagram is slowing things down for a moment.'));
    }
    var f = s._failure;
    if (f) {
      var lines = ['Shown as: ' + (f.mode === 'embed' ? 'embed' : 'full post page'), 'Why: ' + f.reason];
      if (navRuleProblem) lines.push('Frame header rule refused by Chrome: ' + navRuleProblem);
      if (f.diag) {
        lines.push('Frame address: ' + f.diag.path);
        lines.push('Page title: ' + f.diag.title);
        lines.push('Images/videos on page: ' + f.diag.media);
        if (f.diag.text) lines.push('Page text: ' + f.diag.text);
      }
      var pre = el('pre', 'diag', lines.join(String.fromCharCode(10)));
      c.appendChild(pre);
    }
    var actions = el('div', 'status-actions');
    actions.appendChild(extLink(it.url, 'button', 'Open on Instagram'));
    actions.appendChild(button('link-btn', 'Try again', function () {
      unavailable.delete(it.id);
      delete s.dataset.state;
      s._failure = null;
      s._mode = null;
      mount(Number(s.dataset.i));
    }));
    if (s._mode !== 'embed') {
      actions.appendChild(button('link-btn', 'Show embed instead', function () {
        unavailable.delete(it.id);
        delete s.dataset.state;
        s._failure = null;
        s._mode = 'embed';
        mount(Number(s.dataset.i));
      }));
    }
    c.appendChild(actions);
    s._box.textContent = '';
    s._box.appendChild(c);
  }

  function slideForSource(source) {
    for (var i = Math.max(0, current - KEEP_AHEAD - 1); i <= Math.min(slides.length - 1, current + KEEP_AHEAD + 1); i++) {
      if (slides[i]._frame && slides[i]._frame.contentWindow === source) return slides[i];
    }
    return null;
  }

  function tell(s, msg, extra) {
    if (!s || !s._frame || !s._frame.contentWindow) return;
    var data = { likesgram: msg };
    for (var k in extra || {}) data[k] = extra[k];
    try { s._frame.contentWindow.postMessage(data, IG); } catch (e) { /* frame navigating */ }
  }

  function tellSound(s) {
    tell(s, 'sound', { volume: sound.volume, muted: sound.muted });
  }

  function setSound(volume, muted) {
    sound.volume = Math.max(0, Math.min(1, volume));
    sound.muted = muted;
    try { localStorage.setItem(VOLUME_KEY, JSON.stringify(sound)); } catch (e) { /* not remembered */ }
    renderSound();
    for (var k = 0; k < slides.length; k++) if (slides[k]._frame) tellSound(slides[k]);
  }

  function renderSound() {
    var quiet = sound.muted || sound.volume === 0;
    var b = $('mute');
    b.textContent = '';
    b.appendChild(icon(quiet ? 'soundOff' : 'soundOn'));
    b.title = quiet ? 'Unmute (m)' : 'Mute (m)';
    b.setAttribute('aria-label', quiet ? 'Unmute' : 'Mute');
    var shown = sound.muted ? 0 : sound.volume;
    $('volume').value = String(shown);
    $('volume').style.setProperty('--fill', Math.round(shown * 100) + '%');
    $('volume-value').textContent = Math.round(shown * 100) + '%';
  }

  // Only the current post plays; the ones loaded around it stay paused.
  function syncPlayback() {
    for (var i = Math.max(0, current - KEEP_BEHIND - 1); i <= Math.min(slides.length - 1, current + KEEP_AHEAD + 1); i++) {
      if (slides[i]._frame) tell(slides[i], viewerOpen && i === current ? 'activate' : 'deactivate');
    }
  }

  var lastReelScroll = 0;
  reel.addEventListener('scroll', function () { lastReelScroll = Date.now(); }, { passive: true });

  // Messages from frame.js inside the post pages.
  window.addEventListener('message', function (e) {
    if (!/^https:\/\/(www\.)?instagram\.com$/.test(e.origin)) return;
    var data = e.data;
    if (!data || typeof data !== 'object' || typeof data.likesgram !== 'string') return;
    var s = slideForSource(e.source);
    if (!s) return;
    var i = Number(s.dataset.i);
    switch (data.likesgram) {
      case 'ready':
        statusSeen = true;
        clearTimeout(s._waitTimer);
        s.dataset.state = 'ok';
        tellSound(s);
        tellLayout(s);
        tell(s, viewerOpen && i === current ? 'activate' : 'deactivate');
        // The post we were waiting on is showing: start the next preload now instead of on the timer.
        if (i === waitingFor) { clearTimeout(queueTimer); drainQueue(); }
        // Logged in now: retry nearby posts that showed the "log in" card.
        for (var k = Math.max(0, current - FRAME_BEHIND); k <= Math.min(slides.length - 1, current + FRAME_AHEAD); k++) {
          if (slides[k].dataset.state === 'login') mount(k);
        }
        break;
      case 'unavailable': failed(s, view[i], 'the page says it isn’t available', data.diag); break;
      case 'login': failed(s, view[i], 'the page asked to log in', data.diag); break;
      case 'size':
        if (data.w > 100 && data.h > 100 && data.w <= PAGE_W && data.h <= PAGE_H * 2) {
          s._postSize = { w: data.w, h: data.h };
          fitFrame(s);
        }
        break;
      case 'diag': s._diag = data.diag; console.info('Likesgram: what the post frame for ' + view[i].url + ' shows:', data.diag); break;
      case 'key':
        if (i === current) handleKey(data.key);
        break;
      case 'wheel':
        // Ignore if the viewer is already moving: the scroll chained out of the frame on its own.
        if (i === current && Date.now() - lastReelScroll > 250) go(data.dir > 0 ? 1 : -1);
        break;
    }
  });

  // ---------- opening and closing the viewer ----------

  var slideObserver = new IntersectionObserver(function (entries) {
    if (!viewerOpen) return;
    entries.forEach(function (e) {
      if (e.isIntersecting) setCurrent(Number(e.target.dataset.i));
    });
  }, { root: reel, threshold: 0.6 });

  function openViewer(i, push) {
    if (!view.length) return;
    i = Math.max(0, Math.min(view.length - 1, i));
    if (!viewerOpen) {
      if (push !== false) history.pushState({ likesgram: 'viewer' }, '');
      viewerOpen = true;
      html.classList.add('viewing');
      viewer.hidden = false;
    }
    current = -1;
    fill(i);
    slides[i].scrollIntoView({ block: 'start', behavior: 'instant' });
    setCurrent(i);
    reel.focus({ preventScroll: true });
    renderStatus();
  }

  function closeViewer() {
    if (history.state && history.state.likesgram === 'viewer') history.back(); // popstate hides it
    else hideViewer();
  }

  function hideViewer() {
    viewerOpen = false;
    clearTimeout(settleTimer);
    clearTimeout(queueTimer);
    queue = [];
    waitingFor = -1;
    unmountAll(); // post pages are heavy and may be playing; drop them
    viewer.hidden = true;
    html.classList.remove('viewing');
    var t = tiles[current];
    if (t) {
      t.scrollIntoView({ block: 'nearest' }); // only scrolls if you went past what the grid showed
      t.focus({ preventScroll: true });
    }
    saveSoon();
    checkSentinel();
  }

  window.addEventListener('popstate', function () {
    var wantsViewer = history.state && history.state.likesgram === 'viewer';
    if (wantsViewer && !viewerOpen && current >= 0) openViewer(current, false);
    else if (!wantsViewer && viewerOpen) hideViewer();
  });

  function setCurrent(i) {
    if (i === current || i < 0 || i >= view.length) return;
    if (current >= 0) direction = i > current ? 1 : -1;
    current = i;
    for (var k = i - KEEP_AHEAD - 1; k <= i + KEEP_AHEAD + 1; k++) fill(k);
    syncPlayback();
    updateViewerBar();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(updateWindow, SETTLE_MS);
    if (i >= view.length - VIEWER_PRELOAD) loadMore();
    saveSoon();
  }

  function updateWindow() {
    if (!viewerOpen) return;
    var i = current;
    var lo = direction > 0 ? i - KEEP_BEHIND : i - KEEP_AHEAD;
    var hi = direction > 0 ? i + KEEP_AHEAD : i + KEEP_BEHIND;
    for (var k = 0; k < slides.length; k++) {
      if (slides[k]._frame && (k < lo || k > hi)) unmount(k);
    }
    mount(i);
    // Preload the next posts the way you're scrolling, then one the other way. Loads go one at
    // a time so they don't slow the current post down: each starts when the previous one shows
    // its post (frame.js says "ready"), or after FRAME_GAP_MS if it's slow.
    queue = [];
    for (var a = 1; a <= FRAME_AHEAD; a++) queue.push(i + a * direction);
    for (var b = 1; b <= FRAME_BEHIND; b++) queue.push(i - b * direction);
    clearTimeout(queueTimer);
    var cur = slides[i];
    if (cur && cur.dataset.state === 'ok') drainQueue();
    else {
      waitingFor = i;
      queueTimer = setTimeout(drainQueue, FRAME_GAP_MS);
    }
  }

  function drainQueue() {
    waitingFor = -1;
    while (queue.length) {
      var k = queue.shift();
      var s = slides[k];
      if (!s || isFinal(s)) continue;
      if (s._frame) {
        if (s.dataset.state === 'ok') continue; // already showing: go straight to the next one
        waitingFor = k;                         // still loading: wait for it
      } else {
        mount(k);
        waitingFor = k;
      }
      if (queue.length) queueTimer = setTimeout(drainQueue, FRAME_GAP_MS);
      return;
    }
  }

  function updateViewerBar() {
    $('vcount').textContent = current >= 0
      ? (current + 1).toLocaleString() + ' / ' + view.length.toLocaleString() + (more ? '+' : '')
      : '';
  }

  function jump(i, smooth) {
    i = Math.max(0, Math.min(view.length - 1, i));
    if (!slides[i]) return;
    fill(i);
    slides[i].scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'instant' });
  }

  // While a smooth scroll is running `current` lags behind; count key presses from the target.
  var pendingTarget = null, pendingTimer = null;
  function go(delta) {
    var base = pendingTarget != null ? pendingTarget : current;
    var target = Math.max(0, Math.min(view.length - 1, base + delta));
    pendingTarget = target;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(function () { pendingTarget = null; }, 700);
    jump(target, true);
  }

  function handleKey(key) {
    switch (key) {
      case 'Escape': closeViewer(); return true;
      case 'ArrowDown': case 'j': case 'PageDown': case ' ': go(1); return true;
      case 'ArrowUp': case 'k': case 'PageUp': go(-1); return true;
      case 'Home': jump(0, false); return true;
      case 'End': jump(view.length - 1, false); return true;
      case 'm': setSound(sound.muted && sound.volume === 0 ? DEFAULT_VOLUME : sound.volume, !sound.muted); return true;
      case 'o': if (view[current]) window.open(view[current].url, '_blank', 'noopener'); return true;
      default: return false;
    }
  }

  // ---------- fetching the like list ----------

  function loadMore(force) {
    if (loading || !more) return;
    if (!force && (state === 'login' || state === 'error')) return;
    var wait = lastLoad + LOAD_GAP_MS - Date.now();
    if (wait > 0) {
      clearTimeout(loadTimer);
      loadTimer = setTimeout(function () { loadMore(force); }, wait);
      return;
    }
    loading = true;
    $('refresh').disabled = true;
    setState('loading');
    API.likedPage(nextReq, nextReq ? null : Dates.toRange(dateFilter)).then(function (page) {
      if (!items.length) fetchedAt = Date.now();
      var fresh = page.items.filter(function (it) {
        if (seen.has(it.id)) return false;
        seen.add(it.id);
        return true;
      });
      items = items.concat(fresh);
      nextReq = page.next;
      // A page with nothing new would just repeat; stop rather than loop.
      more = page.more && fresh.length > 0;
      addToView(fresh);
      setState(more ? 'idle' : 'end');
      saveSoon();
    }, function (err) {
      console.error(err);
      setState(err && err.login ? 'login' : 'error', (err && err.message) || String(err));
    }).then(function () {
      loading = false;
      lastLoad = Date.now();
      $('refresh').disabled = false;
      if (pendingReload) { pendingReload = false; lastLoad = 0; reload(); return; }
      if (state !== 'idle') return;
      if (viewerOpen) { if (current >= view.length - VIEWER_PRELOAD) loadMore(); }
      else checkSentinel();
    });
  }

  function checkSentinel() {
    if (!viewerOpen && more && sentinel.getBoundingClientRect().top < innerHeight + PRELOAD_PX) loadMore();
  }

  new IntersectionObserver(function (entries) {
    if (entries.some(function (e) { return e.isIntersecting; })) checkSentinel();
  }, { rootMargin: PRELOAD_PX + 'px 0px' }).observe(sentinel);

  function setState(s, msg) {
    state = s;
    stateMsg = msg || '';
    renderStatus();
    updateCount();
    updateViewerBar();
  }

  function renderStatus() {
    statusEl.textContent = '';
    var box = statusContent();
    if (box) statusEl.appendChild(box);

    var inViewer = viewerOpen && (state === 'login' || state === 'error' ||
      (state === 'loading' && current >= view.length - 2));
    vstatus.textContent = '';
    vstatus.hidden = !inViewer;
    if (inViewer) vstatus.appendChild(statusContent());
  }

  function retryButton() {
    var b = el('button', 'link-btn', 'Retry');
    b.type = 'button';
    b.addEventListener('click', function () { loadMore(true); });
    return b;
  }

  function statusContent() {
    var box = el('div', 'status-box');
    var actions = el('div', 'status-actions');
    switch (state) {
      case 'loading':
        box.appendChild(el('div', 'spinner'));
        box.appendChild(el('p', null, items.length ? 'Loading more…' : 'Loading your likes…'));
        return box;
      case 'login':
        box.appendChild(el('p', 'status-title', 'Log in to Instagram in this browser'));
        box.appendChild(el('p', null, 'Likesgram reads your likes with the Instagram login already in this browser. Log in at instagram.com, then retry.'));
        actions.appendChild(extLink(IG + '/accounts/login/', 'button', 'Open instagram.com'));
        actions.appendChild(retryButton());
        box.appendChild(actions);
        return box;
      case 'error':
        box.appendChild(el('p', 'status-title', 'Couldn’t load your likes'));
        box.appendChild(el('p', null, stateMsg));
        actions.appendChild(retryButton());
        box.appendChild(actions);
        return box;
      case 'end':
        box.appendChild(el('p', null,
          dateFilter ? (
            !items.length ? 'You didn’t like anything in these dates.'
              : !view.length ? (tab === 'reels' ? 'No reels liked in these dates.' : 'No posts liked in these dates.')
                : 'That’s everything you liked in these dates.')
          : !items.length ? 'You haven’t liked any posts yet.'
            : !view.length ? (tab === 'reels' ? 'No reels in your likes.' : 'No posts in your likes.')
              : 'That’s everything you’ve liked.'));
        return box;
      default:
        return null;
    }
  }

  // ---------- controls ----------

  function setTab(t) {
    tab = t;
    document.querySelectorAll('.tab').forEach(function (b) {
      b.setAttribute('aria-selected', String(b.dataset.tab === t));
    });
  }

  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.tab === tab) return;
      setTab(b.dataset.tab);
      rebuild();
      renderStatus();
      window.scrollTo(0, 0);
      saveSoon();
      checkSentinel();
    });
  });

  // Drops everything loaded and fetches again from the first page (after ↻ or a new date filter).
  function reload() {
    clearTimeout(loadTimer);
    items = [];
    seen.clear();
    unavailable.clear();
    nextReq = null;
    more = true;
    fetchedAt = 0;
    try { sessionStorage.removeItem(STORE); } catch (e) { /* ignore */ }
    rebuild();
    window.scrollTo(0, 0);
    setState('idle');
    loadMore(true);
  }

  $('refresh').addEventListener('click', function () {
    if (loading) return;
    reload();
  });

  var datePicker = Dates.mount($('dates'), function (f) {
    dateFilter = f;
    if (loading) { pendingReload = true; return; }
    reload();
  });
  var pendingReload = false;

  $('back').addEventListener('click', closeViewer);

  $('mute').addEventListener('click', function () {
    if (sound.muted || sound.volume === 0) setSound(sound.volume || DEFAULT_VOLUME, false);
    else setSound(sound.volume, true);
  });
  $('volume').addEventListener('input', function () {
    var v = Number(this.value);
    setSound(v, v === 0);
  });
  // Keep arrow keys on the slider from also moving between posts.
  $('volume').addEventListener('keydown', function (e) { e.stopPropagation(); });

  document.addEventListener('keydown', function (e) {
    if (!viewerOpen || e.altKey || e.ctrlKey || e.metaKey) return;
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (handleKey(e.key)) e.preventDefault();
  });

  // ---------- keeping your place across reloads of this tab ----------

  var saveTimer = null;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }
  function save() {
    if (!items.length) return;
    try {
      sessionStorage.setItem(STORE, JSON.stringify({
        fetchedAt: fetchedAt, items: items, nextReq: nextReq, more: more, tab: tab, dates: dateFilter,
        scrollY: window.scrollY, current: view[current] ? view[current].id : null
      }));
    } catch (e) { /* storage full or blocked: the page still works */ }
  }
  window.addEventListener('scroll', function () { if (!viewerOpen) saveSoon(); }, { passive: true });

  function restore() {
    var d = null;
    try { d = JSON.parse(sessionStorage.getItem(STORE) || 'null'); } catch (e) { d = null; }
    if (!d || !Array.isArray(d.items) || !d.items.length || !(Date.now() - d.fetchedAt < SESSION_MAX_AGE)) return false;
    items = d.items;
    items.forEach(function (it) { seen.add(it.id); });
    nextReq = d.nextReq || null;
    more = !!d.more;
    fetchedAt = d.fetchedAt;
    if (['all', 'reels', 'posts'].indexOf(d.tab) >= 0) setTab(d.tab);
    if (Dates.valid(d.dates || null)) { dateFilter = d.dates || null; datePicker.set(dateFilter); }
    rebuild();
    current = view.findIndex(function (it) { return it.id === d.current; });
    setState(more ? 'idle' : 'end');
    requestAnimationFrame(function () {
      window.scrollTo(0, d.scrollY || 0);
      checkSentinel();
    });
    return true;
  }

  // ---------- start ----------

  // Two session rules, for requests from this tab only, removed when it closes (background.js):
  //  - frames and images: let instagram.com pages load in frames (they normally refuse) and let
  //    Instagram's image servers serve this page;
  //  - your login: Chrome treats instagram.com inside this tab's frames as third-party and leaves
  //    your login cookies off, so post pages would show logged out. This rule adds your
  //    instagram.com cookies to Instagram requests from this tab, and is kept up to date as
  //    Instagram changes them.
  // Rule ids are small numbers picked from the free ones (tab ids can be too large to use);
  // each rule names its tab in condition.tabIds, which is how background.js finds them later.
  var tabId = null, frameRuleId = null, loginRuleId = null;

  async function allowInThisTab() {
    var t = await chrome.tabs.getCurrent();
    if (!t || t.id == null || t.id < 1) throw new Error('Open Likesgram in its own tab (click the extension icon).');
    tabId = t.id;
    await allowInstagramCookies();
    var existing = await chrome.declarativeNetRequest.getSessionRules();
    var mine = existing.filter(function (r) { return r.condition && (r.condition.tabIds || []).indexOf(tabId) >= 0; });
    var others = existing.filter(function (r) { return mine.indexOf(r) < 0; });
    var maxId = others.reduce(function (m, r) { return Math.max(m, r.id); }, 0);
    frameRuleId = maxId + 1;
    loginRuleId = maxId + 2;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: mine.map(function (r) { return r.id; }),
      addRules: [{
        id: frameRuleId,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' },
            { header: 'cross-origin-resource-policy', operation: 'remove' }
          ]
        },
        condition: {
          tabIds: [t.id],
          resourceTypes: ['sub_frame', 'image'],
          requestDomains: ['instagram.com', 'cdninstagram.com', 'fbcdn.net']
        }
      }]
    });
    await syncLogin();
    await asNormalPageOpen(maxId + 3);
  }

  // Instagram answers "Page not found" when a post page is requested for a frame (the browser
  // says so with Sec-Fetch-Dest: iframe); only its /embed pages are served to frames. For frame
  // loads of instagram.com in this tab, send the headers of opening the post in a normal tab.
  var navRuleProblem = null;
  async function asNormalPageOpen(id) {
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [id],
        addRules: [{
          id: id,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'sec-fetch-dest', operation: 'set', value: 'document' },
              { header: 'sec-fetch-site', operation: 'set', value: 'none' },
              { header: 'sec-fetch-user', operation: 'set', value: '?1' }
            ]
          },
          condition: { tabIds: [tabId], resourceTypes: ['sub_frame'], requestDomains: ['instagram.com'] }
        }]
      });
    } catch (err) {
      navRuleProblem = String((err && err.message) || err);
      console.warn('Likesgram: Chrome refused to change the frame request headers:', err);
    }
  }

  // Chrome blocks third-party cookies in frames, and instagram.com inside this page counts as
  // third-party, so Instagram's own script in a post page can't see your login and shows the
  // page logged out. This allows instagram.com cookies only when shown inside Likesgram's own
  // pages (the "secondary" pattern is the top-level page). Chrome removes it if the extension
  // is uninstalled. The header rule in syncLogin() stays as a backup.
  async function allowInstagramCookies() {
    if (!chrome.contentSettings || !chrome.contentSettings.cookies) return;
    var top = 'chrome-extension://' + chrome.runtime.id + '/*';
    try {
      await chrome.contentSettings.cookies.set({ primaryPattern: 'https://*.instagram.com/*', secondaryPattern: top, setting: 'allow' });
      var check = await chrome.contentSettings.cookies.get({ primaryUrl: IG + '/', secondaryUrl: location.href });
      console.info('Likesgram: instagram.com cookies inside Likesgram are now: ' + (check && check.setting));
    } catch (err) {
      console.warn('Likesgram: couldn’t allow instagram.com cookies inside Likesgram:', err);
    }
  }

  async function syncLogin() {
    if (loginRuleId == null) return;
    var cookies = await chrome.cookies.getAll({ url: IG + '/' });
    var header = cookies.map(function (c) { return c.name + '=' + c.value; }).join('; ');
    var id = loginRuleId;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [id],
      addRules: header ? [{
        id: id,
        priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'cookie', operation: 'set', value: header }] },
        condition: {
          tabIds: [tabId],
          requestDomains: ['instagram.com'],
          resourceTypes: ['sub_frame', 'xmlhttprequest', 'script', 'stylesheet', 'image', 'media', 'font', 'ping', 'other']
        }
      }] : []
    });
  }

  var loginTimer = null;
  chrome.cookies.onChanged.addListener(function (change) {
    if (!/(^|\.)instagram\.com$/.test(change.cookie.domain.replace(/^\./, ''))) return;
    clearTimeout(loginTimer);
    loginTimer = setTimeout(function () { syncLogin().catch(console.error); }, 500);
  });

  $('refresh').appendChild(icon('refresh'));
  $('back').appendChild(icon('back'));
  renderSound();
  history.scrollRestoration = 'manual';
  if (history.state && history.state.likesgram === 'viewer') history.replaceState(null, '');

  allowInThisTab().then(function () {
    if (!restore()) loadMore(true);
  }, function (err) {
    console.error(err);
    setState('error', 'Could not set up the extension: ' + err.message);
  });
})();
