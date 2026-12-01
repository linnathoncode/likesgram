/*
 * Likesgram viewer: loads an Instagram likes export and shows each post full screen.
 *
 * Two modes:
 *  - Site mode (index.html served normally): Instagram's public embed for each post.
 *  - Extension mode (index.html opened as the Chrome extension page): the real Instagram
 *    post page, signed in with this browser's own Instagram session. extension/frame.js runs
 *    inside those pages to report status and to play/pause video as you scroll.
 */
(function () {
  'use strict';

  var P = window.LikesParser;
  var Z = window.LikesZip;

  var DIRECT = location.protocol === 'chrome-extension:' &&
    !!(window.chrome && chrome.declarativeNetRequest && chrome.tabs);
  var IG_ORIGIN = 'https://www.instagram.com';

  // Tuning. Loading many pages quickly can get rate limited, so only a few are live at once.
  // Full Instagram pages are much heavier than embeds, so extension mode keeps fewer around.
  var LOAD_AHEAD = DIRECT ? 1 : 3;      // frames loaded after the current one
  var LOAD_BEHIND = 1;                  // frames loaded before it
  var KEEP_AHEAD = DIRECT ? 2 : 6;      // further than this, frames are unloaded to save memory
  var KEEP_BEHIND = DIRECT ? 1 : 3;
  var LOAD_GAP_MS = DIRECT ? 800 : 400; // spacing between background loads
  var SETTLE_MS = 180;                  // wait for scrolling to settle before loading the current post
  var UNAVAILABLE_MS = DIRECT ? 15000 : 8000; // after the frame loads, how long to wait for a "rendered" signal
  var NO_LOAD_MS = 25000;               // frame never finished loading at all

  var STORE_POSTS = 'likesgram:posts:v1';
  var STORE_STATE = 'likesgram:state:v1';

  var $ = function (id) { return document.getElementById(id); };
  var feed = $('feed');

  var posts = [];        // everything from the export, newest first
  var view = [];         // posts in the current order
  var slides = [];       // DOM element per view index
  var current = 0;
  var state = { order: 'newest', seed: 1, currentId: null };
  var observer = null;
  var settleTimer = null;
  var queueTimer = null;
  var queue = [];
  var statusSeen = false;        // true once any frame has reported that it rendered
  var unavailable = new Set();   // post ids that failed this session

  // ---------- storage (best effort; the page works without it) ----------

  function storeGet(key) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
  }
  function storeSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  var VALID_ID = /^[A-Za-z0-9_-]{5,}$/;

  function savePosts() {
    storeSet(STORE_POSTS, posts.map(function (p) { return [p.id, p.kind, p.author, p.time]; }));
  }
  function loadPosts() {
    var rows = storeGet(STORE_POSTS);
    if (!Array.isArray(rows)) return [];
    return rows.filter(function (r) { return Array.isArray(r) && VALID_ID.test(r[0]); }).map(function (r) {
      return { id: r[0], kind: r[1] === 'reel' || r[1] === 'tv' ? r[1] : 'p', author: typeof r[2] === 'string' ? r[2] : null, time: typeof r[3] === 'number' ? r[3] : null };
    });
  }

  var saveStateTimer = null;
  function saveState() {
    clearTimeout(saveStateTimer);
    saveStateTimer = setTimeout(function () { storeSet(STORE_STATE, state); }, 250);
  }

  // ---------- loading the export ----------

  function isZip(file) {
    return /\.zip$/i.test(file.name) || /zip/.test(file.type);
  }

  async function readFiles(files) {
    var lists = [];
    var read = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (isZip(file)) {
        var buf = await file.arrayBuffer();
        var entries = Z.listEntries(buf);
        var wanted = P.pickLikeFiles(entries.map(function (e) { return e.name; }));
        for (var j = 0; j < entries.length; j++) {
          if (wanted.indexOf(entries[j].name) < 0) continue;
          var text = await Z.readText(buf, entries[j]);
          lists.push(P.extractLikes(JSON.parse(text)));
          read.push(entries[j].name);
        }
      } else {
        lists.push(P.extractLikes(JSON.parse(await file.text())));
        read.push(file.name);
      }
    }
    return { posts: P.mergeLikes(lists), read: read };
  }

  async function openFiles(files) {
    files = Array.prototype.slice.call(files || []);
    if (!files.length) return;
    showError('');
    try {
      var result = await readFiles(files);
      if (!result.posts.length) {
        throw new Error(result.read.length
          ? 'No liked posts found in ' + result.read.join(', ') + '. Make sure the export is in JSON format and includes Likes.'
          : 'No JSON files found. Make sure the export is in JSON format, not HTML.');
      }
      posts = result.posts;
      unavailable.clear();
      savePosts();
      state.currentId = null;
      saveState();
      showViewer();
    } catch (err) {
      console.error(err);
      showError(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message);
      if (posts.length === 0) showWelcome();
    }
  }

  function showError(msg) {
    var el = $('load-error');
    el.textContent = msg;
    el.hidden = !msg;
    if (msg && $('welcome').hidden) alert(msg); // viewer is open, so the inline message isn't visible
  }

  // ---------- screens ----------

  function showWelcome() {
    $('welcome').hidden = false;
    $('toolbar').hidden = true;
    feed.hidden = true;
  }

  function showViewer() {
    $('welcome').hidden = true;
    $('toolbar').hidden = false;
    feed.hidden = false;
    $('order').value = state.order;
    $('reshuffle').hidden = state.order !== 'shuffle';
    var times = posts.map(function (p) { return p.time; }).filter(Boolean);
    if (times.length) {
      $('jump-date').min = dateInputValue(Math.min.apply(null, times));
      $('jump-date').max = dateInputValue(Math.max.apply(null, times));
    }
    buildView();
  }

  // ---------- ordering ----------

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function ordered() {
    if (state.order === 'oldest') {
      return posts.slice().sort(function (a, b) {
        if (!a.time) return 1;
        if (!b.time) return -1;
        return a.time - b.time;
      });
    }
    if (state.order === 'shuffle') {
      var arr = posts.slice();
      var rand = mulberry32(state.seed);
      for (var i = arr.length - 1; i > 0; i--) {
        var j = Math.floor(rand() * (i + 1));
        var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
      return arr;
    }
    return posts.slice();
  }

  // ---------- building the feed ----------

  function buildView() {
    if (observer) observer.disconnect();
    clearTimeout(queueTimer);
    queue = [];
    feed.textContent = '';
    view = ordered();
    slides = view.map(function (post, i) {
      var s = document.createElement('section');
      s.className = 'slide';
      s.dataset.i = String(i);
      feed.appendChild(s);
      return s;
    });

    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) setCurrent(Number(e.target.dataset.i));
      });
    }, { root: feed, threshold: 0.6 });
    slides.forEach(function (s) { observer.observe(s); });

    var start = 0;
    if (state.currentId) {
      var found = view.findIndex(function (p) { return p.id === state.currentId; });
      if (found >= 0) start = found;
    }
    current = -1;
    jumpTo(start, false);
    setCurrent(start);
    feed.focus({ preventScroll: true });
  }

  function formatDate(ms) {
    return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function dateInputValue(ms) {
    var d = new Date(ms);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function openLink(post, cls, text) {
    var a = el('a', cls, text || 'Open in Instagram ↗');
    a.href = P.postUrl(post);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  // Fills in a slide's header and frame area the first time it comes near the viewport.
  function fill(i) {
    var s = slides[i];
    if (!s || s.dataset.filled) return;
    s.dataset.filled = '1';
    var post = view[i];

    var card = el('div', 'post');
    var head = el('div', 'post-head');
    if (post.author) {
      var who = el('a', 'author', '@' + post.author);
      who.href = 'https://www.instagram.com/' + encodeURIComponent(post.author) + '/';
      who.target = '_blank';
      who.rel = 'noopener noreferrer';
      head.appendChild(who);
    } else {
      head.appendChild(el('span', 'author muted', post.kind === 'reel' ? 'Reel' : 'Post'));
    }
    if (post.time) {
      var t = el('time', 'liked', 'liked ' + formatDate(post.time));
      t.dateTime = new Date(post.time).toISOString();
      head.appendChild(t);
    }

    var box = el('div', 'frame-box');
    box.appendChild(placeholder());
    s._box = box;

    card.appendChild(head);
    card.appendChild(box);
    card.appendChild(openLink(post, 'open'));
    s.appendChild(card);
  }

  function placeholder() {
    return el('div', 'frame-placeholder', 'Loading…');
  }

  // A "can't be shown" card stays until Try again. A "log in" card is retried whenever the post
  // comes back into the load window, so logging in and scrolling on is enough.
  function isFinal(s) { return s.dataset.state === 'unavailable'; }

  function mount(i) {
    var s = slides[i];
    if (!s) return;
    fill(i);
    if (s._frame || isFinal(s)) return;
    var post = view[i];
    if (unavailable.has(post.id)) { showUnavailable(s, post); return; }

    var f = document.createElement('iframe');
    f.className = 'embed';
    f.src = DIRECT ? P.postUrl(post) : P.embedUrl(post);
    f.title = (post.kind === 'reel' ? 'Reel' : 'Post') + (post.author ? ' by @' + post.author : '');
    f.allow = 'autoplay; encrypted-media; picture-in-picture; clipboard-write; fullscreen';
    f.setAttribute('allowfullscreen', '');
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    s.dataset.state = 'loading';
    s._frame = f;

    var noLoad = setTimeout(function () { if (s._frame === f && s.dataset.state === 'loading') markUnavailable(s, post); }, NO_LOAD_MS);
    f.addEventListener('load', function () {
      clearTimeout(noLoad);
      if (s._frame !== f || s.dataset.state !== 'loading') return;
      s.dataset.state = 'loaded';
      // Site mode: Instagram's embed posts a MEASURE message once the post has rendered.
      // Extension mode: extension/frame.js posts "ready" once the post's media is on the page.
      // Private or deleted posts never get there. Only judge by this once some frame has proven
      // the signal still arrives, so a change on Instagram's side can't turn every post into a card.
      s._waitTimer = setTimeout(function () {
        if (s._frame === f && s.dataset.state === 'loaded' && statusSeen) markUnavailable(s, post);
      }, UNAVAILABLE_MS);
    });

    s._box.textContent = '';
    s._box.appendChild(f);
  }

  function unmount(i) {
    var s = slides[i];
    if (!s || !s._frame) return;
    clearTimeout(s._waitTimer);
    s._frame = null;
    delete s.dataset.state;
    s._box.textContent = '';
    s._box.appendChild(placeholder());
  }

  function markUnavailable(s, post) {
    unavailable.add(post.id);
    showUnavailable(s, post);
  }

  function showUnavailable(s, post, needsLogin) {
    clearTimeout(s._waitTimer);
    s._frame = null;
    s.dataset.state = needsLogin ? 'login' : 'unavailable';
    var c = el('div', 'unavailable');
    if (needsLogin) {
      c.appendChild(el('p', 'unavailable-title', 'Log in to Instagram in this browser'));
      c.appendChild(el('p', 'muted', 'Likesgram uses your normal Instagram login. Log in at instagram.com in another tab, then try again.'));
      var login = el('a', 'button', 'Open instagram.com ↗');
      login.href = IG_ORIGIN + '/accounts/login/';
      login.target = '_blank';
      login.rel = 'noopener noreferrer';
      c.appendChild(login);
    } else {
      c.appendChild(el('p', 'unavailable-title', 'This post can’t be shown here'));
      c.appendChild(el('p', 'muted', 'It may be private, deleted, or Instagram is slowing things down for a moment.'));
      c.appendChild(openLink(post, 'button'));
    }
    var retry = el('button', 'link', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', function () {
      unavailable.delete(post.id);
      delete s.dataset.state;
      mount(Number(s.dataset.i));
    });
    c.appendChild(retry);
    s._box.textContent = '';
    s._box.appendChild(c);
  }

  function slideForSource(source) {
    for (var i = Math.max(0, current - KEEP_BEHIND - 1); i <= Math.min(slides.length - 1, current + KEEP_AHEAD + 1); i++) {
      if (slides[i]._frame && slides[i]._frame.contentWindow === source) return slides[i];
    }
    return null;
  }

  function tell(s, msg) {
    if (!DIRECT || !s || !s._frame || !s._frame.contentWindow) return;
    try { s._frame.contentWindow.postMessage({ likesgram: msg }, IG_ORIGIN); } catch (e) { /* frame navigating */ }
  }

  // Extension mode: only the current post plays; the ones loaded around it stay paused.
  function syncPlayback() {
    for (var i = Math.max(0, current - KEEP_BEHIND - 1); i <= Math.min(slides.length - 1, current + KEEP_AHEAD + 1); i++) {
      if (slides[i]._frame) tell(slides[i], i === current ? 'activate' : 'deactivate');
    }
  }

  var lastFeedScroll = 0;
  feed.addEventListener('scroll', function () { lastFeedScroll = Date.now(); }, { passive: true });

  window.addEventListener('message', function (e) {
    if (!/^https:\/\/(www\.)?instagram\.com$/.test(e.origin)) return;
    var data = e.data;
    var s;

    // Messages from extension/frame.js inside a real Instagram page.
    if (DIRECT && data && typeof data === 'object' && typeof data.likesgram === 'string') {
      s = slideForSource(e.source);
      if (!s) return;
      var i = Number(s.dataset.i);
      switch (data.likesgram) {
        case 'ready':
          statusSeen = true;
          clearTimeout(s._waitTimer);
          s.dataset.state = 'ok';
          tell(s, i === current ? 'activate' : 'deactivate');
          // Logged in now: retry nearby posts that showed the "log in" card.
          for (var k = Math.max(0, current - LOAD_BEHIND); k <= Math.min(slides.length - 1, current + LOAD_AHEAD); k++) {
            if (slides[k].dataset.state === 'login') mount(k);
          }
          break;
        case 'unavailable': markUnavailable(s, view[i]); break;
        case 'login': showUnavailable(s, view[i], true); break;
        case 'key':
          if (i === current) handleKey(data.key);
          break;
        case 'wheel':
          // Ignore if the feed is already moving: the scroll chained out of the frame on its own.
          if (i === current && Date.now() - lastFeedScroll > 250) go(data.dir > 0 ? 1 : -1);
          break;
      }
      return;
    }

    // Instagram's public embed (site mode).
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (err) { return; } }
    if (!data || data.type !== 'MEASURE') return;
    s = slideForSource(e.source);
    if (!s) return;
    statusSeen = true;
    clearTimeout(s._waitTimer);
    s.dataset.state = 'ok';
    var h = data.details && Number(data.details.height);
    if (h > 0) s._frame.style.height = Math.ceil(h) + 'px';
  });

  // ---------- current position and the load window ----------

  function setCurrent(i) {
    if (i === current || i < 0 || i >= view.length) return;
    current = i;
    state.currentId = view[i].id;
    saveState();
    $('counter').textContent = (i + 1).toLocaleString() + ' / ' + view.length.toLocaleString();
    // Fill nearby slides right away so headers show while scrolling; load embeds once scrolling settles.
    for (var k = i - 2; k <= i + 4; k++) fill(k);
    syncPlayback();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(updateWindow, SETTLE_MS);
  }

  function updateWindow() {
    var i = current;
    for (var k = 0; k < slides.length; k++) {
      if (slides[k]._frame && (k < i - KEEP_BEHIND || k > i + KEEP_AHEAD)) unmount(k);
    }
    mount(i);
    queue = [];
    for (var a = 1; a <= LOAD_AHEAD; a++) queue.push(i + a);
    for (var b = 1; b <= LOAD_BEHIND; b++) queue.push(i - b);
    clearTimeout(queueTimer);
    queueTimer = setTimeout(drainQueue, LOAD_GAP_MS);
  }

  function drainQueue() {
    while (queue.length) {
      var k = queue.shift();
      var s = slides[k];
      if (s && !s._frame && !isFinal(s)) {
        mount(k);
        if (queue.length) queueTimer = setTimeout(drainQueue, LOAD_GAP_MS);
        return;
      }
    }
  }

  function jumpTo(i, smooth) {
    i = Math.max(0, Math.min(view.length - 1, i));
    var s = slides[i];
    if (!s) return;
    fill(i);
    s.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'instant' });
  }

  // While a smooth scroll is still running, `current` lags behind; count key presses from where we're heading.
  var pending = null;
  var pendingTimer = null;
  function go(delta) {
    var base = pending != null ? pending : current;
    var target = Math.max(0, Math.min(view.length - 1, base + delta));
    pending = target;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(function () { pending = null; }, 700);
    jumpTo(target, true);
  }

  function jumpToDate(value) {
    if (!value || !view.length) return;
    var parts = value.split('-').map(Number);
    var dayStart = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
    var target = state.order === 'newest' ? dayStart + 86399999 : state.order === 'oldest' ? dayStart : dayStart + 43200000;
    var best = -1, bestDiff = Infinity;
    view.forEach(function (p, i) {
      if (!p.time) return;
      var diff;
      if (state.order === 'newest') diff = p.time <= target ? target - p.time : Infinity;
      else if (state.order === 'oldest') diff = p.time >= target ? p.time - target : Infinity;
      else diff = Math.abs(p.time - target);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    });
    if (best < 0) best = state.order === 'newest' ? view.length - 1 : 0;
    jumpTo(best, false);
  }

  // ---------- controls ----------

  $('order').addEventListener('change', function () {
    state.order = this.value;
    if (state.order === 'shuffle') { state.seed = (Math.random() * 2 ** 31) | 0; state.currentId = null; }
    $('reshuffle').hidden = state.order !== 'shuffle';
    saveState();
    buildView();
  });

  $('reshuffle').addEventListener('click', function () {
    state.seed = (Math.random() * 2 ** 31) | 0;
    state.currentId = null;
    saveState();
    buildView();
  });

  $('jump-date').addEventListener('change', function () { jumpToDate(this.value); });

  $('load-new').addEventListener('click', function () { $('file-input').click(); });
  $('file-input').addEventListener('change', function () { openFiles(this.files); this.value = ''; });

  function handleKey(key) {
    switch (key) {
      case 'ArrowDown': case 'j': case 'PageDown': case ' ': go(1); return true;
      case 'ArrowUp': case 'k': case 'PageUp': go(-1); return true;
      case 'Home': jumpTo(0, false); return true;
      case 'End': jumpTo(view.length - 1, false); return true;
      case 'o': window.open(P.postUrl(view[current]), '_blank', 'noopener'); return true;
      default: return false;
    }
  }

  document.addEventListener('keydown', function (e) {
    if (feed.hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (handleKey(e.key)) e.preventDefault();
  });

  // Drag and drop anywhere on the page.
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') < 0) return;
    dragDepth++;
    $('drop-overlay').hidden = false;
  });
  window.addEventListener('dragleave', function () {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('drop-overlay').hidden = true;
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    dragDepth = 0;
    $('drop-overlay').hidden = true;
    if (e.dataTransfer && e.dataTransfer.files.length) openFiles(e.dataTransfer.files);
  });

  $('dropzone').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file-input').click(); }
  });

  // ---------- start ----------

  // Extension mode: Instagram pages refuse to be shown inside other pages (X-Frame-Options and
  // CSP frame-ancestors). Lift that, for frames inside this tab only, for as long as the tab is open.
  async function allowFramingInThisTab() {
    var tab = await chrome.tabs.getCurrent();
    if (!tab || tab.id == null || tab.id < 1) throw new Error('Open Likesgram in its own tab (click the extension icon).');
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [tab.id],
      addRules: [{
        id: tab.id,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' }
          ]
        },
        condition: { tabIds: [tab.id], resourceTypes: ['sub_frame'], requestDomains: ['instagram.com'] }
      }]
    });
  }

  if (DIRECT) document.documentElement.classList.add('direct');

  var savedState = storeGet(STORE_STATE);
  if (savedState && typeof savedState === 'object') {
    if (['newest', 'oldest', 'shuffle'].indexOf(savedState.order) >= 0) state.order = savedState.order;
    if (typeof savedState.seed === 'number') state.seed = savedState.seed;
    if (typeof savedState.currentId === 'string') state.currentId = savedState.currentId;
  }
  posts = loadPosts();
  (DIRECT ? allowFramingInThisTab() : Promise.resolve()).then(function () {
    if (posts.length) showViewer(); else showWelcome();
  }, function (err) {
    console.error(err);
    showWelcome();
    showError('Could not set up the extension: ' + err.message);
  });
})();
