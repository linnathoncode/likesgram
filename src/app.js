/*
 * Likesgram: the posts and reels you've liked, as a grid, fetched the way instagram.com's own
 * Likes screen fetches them (through bridge.js), with this browser's Instagram login.
 * Click a post to open the full-screen viewer, which shows each post as the real Instagram post
 * page (frame.js runs inside those). Back (the button, Esc, or the browser's Back)
 * returns to the grid where you were.
 */
(function () {
  'use strict';

  var IG = 'https://www.instagram.com';
  var API = window.LikesApi;
  var Dates = window.LikesDates;
  var Cache = window.LikesCache;
  var $ = function (id) { return document.getElementById(id); };

  // Tuning. Like-list pages are fetched only as you near the end of what's loaded, with a gap
  // between requests. Post pages are heavy, so only the current one and its neighbours are kept.
  var LOAD_GAP_MS = 1500;
  var QUICK_GAP_MS = 300;                 // after "Load more", the first pages of thumbnails come this close together
  var QUICK_PAGES = 4;                    // ...this many of them: enough for the screen, then LOAD_GAP_MS again
  var AHEAD_TILES = 60;                   // this close to the end of the grid, the next batch's thumbnails are refreshed
  var PRELOAD_PX = 1500;                  // refresh expired thumbnails this far below the screen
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
  var FILL_MIN_W = 760, FILL_MIN_H = 420; // at least this big: load the page at the viewer's size and let frame.js fill it
  var FIT_MIN_WIDTH = 560;                // narrower than this: no scaling, phone layout as is
  var MAX_SCALE = 2.5;                    // big windows get the post big too
  var SESSION_MAX_AGE = 3 * 3600 * 1000;  // Instagram's thumbnail links expire, so don't reuse old ones
  var CHECKING_MIN_MS = 1000;             // the "Checking for new likes" line stays up at least this long
  // A check for new likes reads one page (about 12 likes) at a time until it meets the saved
  // list. After a long time away that could be dozens of pages, so one check reads at most
  // this many; the rest load with "Load more", like any other page.
  var MAX_CHECK_PAGES = 5;
  // The grid shows the list a page at a time: the saved list can hold thousands of posts, and
  // each one is a tile and a viewer slide, so drawing them all made opening the app and every
  // redraw slow on the phone. A first page of 120 (40 rows of 3) leaves 60 saved posts on screen
  // even after a check brings the most it reads at once (MAX_CHECK_PAGES, about 60 new likes);
  // "Load more" (under the grid, or on the viewer's last post) adds the next 60 (20 rows) from the
  // cache per tap; past the cache, each tap reads one page from Instagram (see morePage).
  var PAGE_FIRST = 120, PAGE_MORE = 60;
  var STORE = 'likesgram:session:v4';

  var html = document.documentElement;
  var grid = $('grid'), sentinel = $('sentinel'), statusEl = $('status');
  var viewer = $('viewer'), reel = $('reel'), vstatus = $('viewer-status');

  var items = [];            // everything fetched so far, in the Likes screen's order
  var seen = new Set();
  // The like list is read by walking the Likes screen from the top (see "fetching" below).
  var walkReq = null;         // request for the walk's next page (null: start at the top)
  var walkPos = 0;            // items[0..walkPos) were confirmed by this walk: in order, fresh thumbnails
  var walkFoundOld = false;   // the walk has reached posts that were already in the list
  var walkStuck = false;      // a page brought nothing new: don't walk further
  var tailReq = null;         // request for the page after the last listed post, saved on an earlier visit
  var more = true, fetchedAt = 0, checkedAt = 0;
  var account = null;         // Instagram user id: the saved list is per account
  var listGen = 0;            // bumped when the list is emptied, so answers for the old list are dropped
  var checking = false, pendingRebuild = false;
  var checkingWhat = '';      // why a quiet walk is running: 'top' (new likes) or 'stale' (thumbnails)
  // Refreshing thumbnails is one run too: a batch takes several pages, with a pause before each, and
  // the spinner stays up (and the refresh button dimmed) through the pauses instead of blinking.
  var refreshRun = false;
  var quickLeft = 0;          // pages of thumbnails still to be read at QUICK_GAP_MS
  var aheadOff = false;       // refreshing ahead failed: leave it until the page is opened again
  var checkWanted = false;    // the refresh button was pressed during a page read ahead: check next
  var newOnTop = 0;           // new likes the current check from the top has found so far
  var newOnTopMore = false;   // ...and it stopped before reading them all
  // A check from the top is one run of pages: the spinner stays up and the grid is redrawn once,
  // when the run ends, instead of once per page.
  var checkRun = null;        // { pages, before } while a check from the top is running
  // After a check stopped at MAX_CHECK_PAGES without meeting the saved list, some new likes
  // between what it read and the saved list are still unread. gapId is the first saved post below
  // them: the grid and viewer show only the posts above it, and walking on fills the gap as you
  // scroll, appending like a normal "load more". The saved list below stays kept (and saved),
  // and shows again once the walk gets back to it.
  var gapId = null;
  var NOTICE_MS = 5000;       // how long "N new likes" stays in the header after a check
  var noticeUntil = 0;
  var loading = false, lastLoad = 0, loadTimer = null;
  var state = 'idle', stateMsg = ''; // idle | loading | login | error | end

  var tab = 'all';
  var dateFilter = null;      // liked-date filter (see dates.js), null for any time
  var view = [], tiles = [], slides = [];
  var renderLimit = PAGE_FIRST;  // how many posts the grid and viewer show (see PAGE_FIRST)
  var unrendered = [];           // posts past that, in order, waiting for "Load more"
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
    grid: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    stack: '<svg viewBox="0 0 24 24"><rect x="7.5" y="3" width="13.5" height="13.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16.5 21H6a3 3 0 0 1-3-3V7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    comments: '<svg viewBox="0 0 24 24"><path d="M20.7 16.4A9 9 0 1 0 17.3 20l3.9 1.1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    commentsOff: '<svg viewBox="0 0 24 24"><path d="M20.7 16.4A9 9 0 1 0 17.3 20l3.9 1.1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    branch: '<svg viewBox="0 0 24 24"><path d="M6 21V3M6 16c0-5 12-3 12-10M14 9.5L18 5.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    external: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5.5" width="4" height="13" rx="1" fill="currentColor"/><rect x="13.5" y="5.5" width="4" height="13" rx="1" fill="currentColor"/></svg>',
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

  // Redraws the grid and viewer. Everything shown before stays shown (new likes on top add to
  // the page rather than push posts off it), unless `fresh` starts again at the first page.
  function rebuild(fresh) {
    var last = !fresh && view.length ? view[view.length - 1].id : null;
    if (fresh) renderLimit = PAGE_FIRST;
    slides.forEach(function (s) { slideObserver.unobserve(s); });
    clearTimeout(queueTimer);
    queue = [];
    view = []; tiles = []; slides = [];
    current = -1;
    grid.textContent = '';
    reel.textContent = '';
    sideGrid.textContent = '';
    sideTiles = [];
    unrendered = [];
    var list = shown();
    if (last) {
      for (var k = 0, n = 0; k < list.length; k++) {
        if (matches(list[k])) n++;
        if (list[k].id === last) { renderLimit = Math.max(renderLimit, n); break; }
      }
    }
    addToView(list);
  }

  function hasUnrendered() { return unrendered.some(matches); }

  // The next PAGE_MORE posts from those already loaded (none fetched).
  function showMore() {
    renderLimit = view.length + PAGE_MORE;
    var rest = unrendered;
    unrendered = [];
    addToView(rest);
    quickLeft = QUICK_PAGES;
    checkStale();
  }

  // "Load more" (under the grid, on the viewer's last post, or in its sidebar). Posts already in
  // the cache come PAGE_MORE at a time; past the cache, each tap reads one page of likes from
  // Instagram (about 12; Instagram picks the size). Nothing loads by itself as you scroll.
  //
  // A tap goes ahead of refreshing thumbnails: it waits only for the page being read right now
  // (or for a running check for new likes, which has to finish first), and no thumbnails are
  // refreshed until it's done. It used to be dropped if anything was loading.
  var TAP_PAGES = 3;  // a tap that shows nothing new (say, no reels on that page) reads up to this many
  var tap = null;     // { from, pages } while a tap is waiting for or reading pages
  var retryTap = false;  // a tap's page failed: Retry taps again
  function morePage() {
    if (hasUnrendered()) { showMore(); return; }
    if (tap || !canShowMore()) return;
    renderLimit = Math.max(renderLimit, view.length + PAGE_MORE);
    tap = { from: view.length, pages: 0 };
    retryTap = false;
    refreshRun = false;
    $('refresh').disabled = true;
    if (!loading && !checkRun) loadMore(true, 'end');
    renderStatus();
    updateCount();
  }

  // How far the walk is through posts already listed, when a tap has to get past them before it
  // can reach older likes (Instagram no longer took the saved place, so there's no way straight
  // there). Null when the next page is new.
  function catchingUp() {
    if (!tap || checkRun || !items.length) return null;
    var g = gapAt(), end = g >= 0 ? g : items.length;
    if (jobFor(gapId ? 'gap' : 'end') !== 'walk' || walkPos >= end) return null;
    return { at: walkPos, of: end };
  }

  // A page came in while a tap was waiting: read the tap's next page, or finish. Pages of posts
  // already listed don't count towards TAP_PAGES. Returns whether another page is on its way.
  function continueTap(wasTaps) {
    if (!tap) return false;
    if (view.length > tap.from || hasUnrendered() || !canShowMore()) { endTap(); return false; }
    if (wasTaps && !catchingUp() && ++tap.pages >= TAP_PAGES) { endTap(); return false; }
    loadMore(true, 'end');
    renderStatus();
    updateCount();
    return true;
  }

  function endTap() {
    tap = null;
    if (!loading) $('refresh').disabled = false;
    renderStatus();
    updateCount();
  }

  // Stop, while catching up. The walk keeps its place, so the next tap carries on from there.
  function stopTap() {
    if (!loading && !checkRun) clearTimeout(loadTimer);
    endTap();
  }

  // There's more to show after the last post: in the cache, or still on Instagram.
  function canShowMore() { return hasUnrendered() || !!jobFor(gapId ? 'gap' : 'end'); }

  // Adds posts at the end, up to renderLimit; the rest wait in `unrendered`.
  function addToView(list) {
    var gf = document.createDocumentFragment();
    var rf = document.createDocumentFragment();
    var k = unrendered.length ? 0 : list.length;
    if (!unrendered.length) {
      for (k = 0; k < list.length; k++) {
        if (matches(list[k]) && view.length >= renderLimit) break;
        add(list[k]);
      }
    }
    if (k < list.length) unrendered = unrendered.concat(list.slice(k));
    function add(it) {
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
    }
    grid.appendChild(gf);
    reel.appendChild(rf);
    addSideTiles();
    updateCount();
    renderStatus();
  }

  // The viewer never loads by itself: its last post shows "Load more" (see renderStatus).
  function growViewer() { renderStatus(); }

  // ---------- thumbnails beside the viewer ----------
  // The grid button (or g) opens small thumbnails of every loaded post next to the viewer. The
  // current post is outlined and kept in view; clicking a thumbnail jumps there. Its tiles are
  // only made while it's open.

  var SIDE_KEY = 'likesgram:side:v1';
  var sideOpen = false, sideTiles = [], sideOn = null;
  var sideGrid = $('side-grid');

  // The comments button (or c) hides Instagram's panel beside the post (author, caption, comments,
  // like button), so the photo or video gets its room. Remembered in this browser.
  var PANEL_KEY = 'likesgram:panel:v1';
  var panelOpen = true;
  try { panelOpen = localStorage.getItem(PANEL_KEY) !== '0'; } catch (e) { /* default: shown */ }
  function setPanel(open) {
    panelOpen = open;
    try { localStorage.setItem(PANEL_KEY, open ? '1' : '0'); } catch (e) { /* not remembered */ }
    renderPanelButton();
    for (var k = 0; k < slides.length; k++) if (slides[k]._frame) tellLayout(slides[k]);
  }
  function renderPanelButton() {
    var b = $('panel-btn');
    b.textContent = '';
    b.appendChild(icon(panelOpen ? 'comments' : 'commentsOff'));
    b.title = (panelOpen ? 'Hide comments' : 'Show comments') + ' (c)';
    b.setAttribute('aria-label', panelOpen ? 'Hide comments' : 'Show comments');
  }

  function makeSideTile(it, i) {
    var a = el('a', 'stile');
    a.href = it.url;
    a.dataset.i = String(i);
    a._item = it;
    a.setAttribute('aria-label', (it.kind === 'reel' ? 'Reel' : 'Post') + (it.user.name ? ' by @' + it.user.name : ''));
    var img = new Image();
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.addEventListener('error', function () { a.classList.add('broken'); });
    a.appendChild(img);
    if (it.thumb && !Cache.isStale(it)) setThumb(a, it);
    else if (it.thumb) a.classList.add('stale');
    else a.classList.add('broken');
    if (it.kind === 'reel' || it.kind === 'video') a.appendChild(icon('reel', 'sbadge'));
    a.addEventListener('click', function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      jump(Number(a.dataset.i), false);
    });
    return a;
  }

  // Adds tiles for posts in the view that don't have one yet.
  function addSideTiles() {
    if (!sideOpen) return;
    var f = document.createDocumentFragment();
    for (var i = sideTiles.length; i < view.length; i++) {
      var t = makeSideTile(view[i], i);
      sideTiles.push(t);
      f.appendChild(t);
    }
    sideGrid.appendChild(f);
    markSide(false);
  }

  function markSide(scroll) {
    if (!sideOpen) return;
    var t = sideTiles[current] || null;
    if (sideOn && sideOn !== t) sideOn.classList.remove('on');
    sideOn = t;
    if (!t) return;
    t.classList.add('on');
    if (scroll) t.scrollIntoView({ block: 'nearest' });
  }

  function setSide(open) {
    sideOpen = open;
    viewer.classList.toggle('with-side', open);
    $('side').hidden = !open;
    var b = $('side-btn');
    b.setAttribute('aria-pressed', String(open));
    b.title = (open ? 'Hide thumbnails' : 'Show thumbnails') + ' (g)';
    b.setAttribute('aria-label', open ? 'Hide thumbnails' : 'Show thumbnails');
    try { localStorage.setItem(SIDE_KEY, open ? '1' : '0'); } catch (e) { /* not remembered */ }
    if (!open) return;
    addSideTiles();
    markSide(true);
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
    a._item = it;
    a.appendChild(img);
    if (it.thumb && !Cache.isStale(it)) setThumb(a, it);
    else if (it.thumb) a.classList.add('stale'); // link expired: a fresh one comes when the walk gets here
    else a.classList.add('broken');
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

  function setThumb(a, it) {
    a.classList.remove('stale', 'broken');
    a._thumb = it.thumb;
    a.querySelector('img').src = it.thumb;
  }

  // After a walk page: show the fresh thumbnail links on tiles already in the grid.
  function refreshThumbs() {
    var now = Date.now();
    tiles.concat(sideTiles).forEach(function (a) {
      var it = a._item;
      if (it.thumb && a._thumb !== it.thumb && !Cache.isStale(it, now)) setThumb(a, it);
    });
  }

  // Index of the first tile whose top is at or below y on screen (tiles go down the page).
  function firstTileBelow(y) {
    var lo = 0, hi = tiles.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (tiles[mid].getBoundingClientRect().top < y) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // Rebuilds the grid after posts were added above or removed, keeping the tile at the top of
  // the screen where it was. At the very top it stays at the top, so new likes show.
  function rebuildKeepingPlace() {
    var anchorId = null, anchorTop = 0;
    if (window.scrollY > 10) {
      var headerH = document.querySelector('.top').offsetHeight;
      for (var k = Math.max(0, firstTileBelow(headerH) - 3); k < tiles.length; k++) {
        var r = tiles[k].getBoundingClientRect();
        if (r.bottom > headerH) { anchorId = view[k].id; anchorTop = r.top; break; }
      }
    }
    var cur = view[current] ? view[current].id : null;
    rebuild();
    current = cur ? view.findIndex(function (it) { return it.id === cur; }) : -1;
    if (!anchorId) return;
    var n = view.findIndex(function (it) { return it.id === anchorId; });
    if (n >= 0) window.scrollBy(0, tiles[n].getBoundingClientRect().top - anchorTop);
  }

  function updateCount() {
    var n = shown().length;
    $('count').textContent = n
      ? n.toLocaleString() + (more || gapId ? '+' : '') + ' liked'
      : '';
    renderSideMore();
    renderChecking();
  }

  // The line above the grid while Likesgram quietly checks Instagram over a list already shown.
  // In the header, so it shows wherever you're scrolled to. A quick check would only flash it, so
  // once shown it stays up for at least CHECKING_MIN_MS. A check that found new likes leaves
  // "N new likes" for NOTICE_MS; clicking it goes to the top, where they are.
  var checkingShownAt = 0, checkingTimer = null;
  function renderChecking() {
    var box = $('checking');
    clearTimeout(checkingTimer);
    var showFor = 0;
    if (((checking && checkingWhat !== 'ahead') || refreshRun) && items.length > 0) {
      setChecking(true, refreshRun || checkingWhat === 'stale' ? 'Refreshing thumbnails…' : 'Checking for new likes…');
      return;
    }
    var left = checkingShownAt + CHECKING_MIN_MS - Date.now();
    if (!box.hidden && !box.classList.contains('notice') && left > 0) showFor = left;
    else if (noticeUntil > Date.now()) {
      setChecking(false, newOnTop.toLocaleString() + (newOnTopMore ? '+' : '') + (newOnTop === 1 && !newOnTopMore ? ' new like' : ' new likes'));
      box.classList.add('notice');
      showFor = noticeUntil - Date.now();
    } else {
      box.hidden = true;
      box.classList.remove('notice');
      return;
    }
    checkingTimer = setTimeout(renderChecking, showFor);
  }
  function setChecking(busy, text) {
    var box = $('checking');
    if (box.hidden || box.classList.contains('notice')) checkingShownAt = Date.now();
    box.classList.remove('notice');
    $('checking-spin').hidden = !busy;
    $('checking-text').textContent = text;
    box.hidden = false;
  }

  // "Load more" under the thumbnails (see morePage); gone once everything's loaded.
  function renderSideMore() {
    var b = $('side-more');
    var growing = !!tap || (loading && !checking);
    var c = catchingUp();
    b.hidden = !growing && !canShowMore();
    b.disabled = growing && !c;
    b.textContent = c ? 'Stop (' + c.at.toLocaleString() + ' of ' + c.of.toLocaleString() + ')' : growing ? 'Loading…' : 'Load more';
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
    s._card = null;
    s._play = null;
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
    var fill = fit && w >= FILL_MIN_W && h >= FILL_MIN_H;
    if (fill) {
      // The page is the viewer's size; frame.js lays the post out to fill it, nothing is scaled.
      f.classList.add('fit');
      f.style.width = w + 'px';
      f.style.height = h + 'px';
      f.style.left = f.style.top = '0px';
      f.style.transform = '';
    } else if (fit) {
      // Once frame.js reports where the post card is in the page, scale that box to fit and
      // centre it; the (blacked-out) page around it is clipped by the frame box.
      var c = s._card || { x: 0, y: 0, w: PAGE_W, h: PAGE_H };
      var scale = Math.min(w / c.w, h / c.h, MAX_SCALE);
      f.classList.add('fit');
      f.style.width = PAGE_W + 'px';
      f.style.height = PAGE_H + 'px';
      f.style.left = Math.round((w - c.w * scale) / 2 - c.x * scale) + 'px';
      f.style.top = Math.round((h - c.h * scale) / 2 - c.y * scale) + 'px';
      f.style.transform = 'scale(' + scale.toFixed(4) + ')';
    } else {
      f.classList.remove('fit');
      f.style.width = f.style.height = f.style.left = f.style.top = f.style.transform = '';
    }
    if (s._fit !== fit || s._fill !== fill) { s._fit = fit; s._fill = fill; tellLayout(s); }
  }

  function tellLayout(s) {
    tell(s, 'layout', { fit: !!s._fit, fill: !!s._fill, panel: panelOpen });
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
    s._play = null;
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
    if (branch) tellSound(branch);
  }

  // Play/pause for the current post's video, or its song. frame.js reports the state ('none' for
  // photos without one).
  function playing() { return branch || slides[current]; } // what plays now: the Reels feed, or the current post

  function togglePlay() {
    var s = playing();
    if (s && s._frame && s._play && s._play !== 'none') tell(s, 'toggle');
  }

  function renderPlay() {
    var s = playing();
    var state = s && s._frame ? s._play : null;
    var b = $('play');
    b.hidden = !state || state === 'none';
    var paused = state === 'paused';
    b.textContent = '';
    b.appendChild(icon(paused ? 'play' : 'pause'));
    b.title = paused ? 'Play (p)' : 'Pause (p)';
    b.setAttribute('aria-label', paused ? 'Play' : 'Pause');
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
  function plays(i) { return viewerOpen && !branch && i === current; }

  function syncPlayback() {
    for (var i = Math.max(0, current - KEEP_BEHIND - 1); i <= Math.min(slides.length - 1, current + KEEP_AHEAD + 1); i++) {
      if (slides[i]._frame) tell(slides[i], plays(i) ? 'activate' : 'deactivate');
    }
  }

  var lastReelScroll = 0;
  reel.addEventListener('scroll', function () { lastReelScroll = Date.now(); }, { passive: true });

  // Messages from frame.js inside the post pages.
  window.addEventListener('message', function (e) {
    if (!/^https:\/\/(www\.)?instagram\.com$/.test(e.origin)) return;
    var data = e.data;
    if (!data || typeof data !== 'object' || typeof data.likesgram !== 'string') return;
    if (branch && branch._frame && branch._frame.contentWindow === e.source) { fromBranch(data); return; }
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
        tell(s, plays(i) ? 'activate' : 'deactivate');
        // The post we were waiting on is showing: start the next preload now instead of on the timer.
        if (i === waitingFor) { clearTimeout(queueTimer); drainQueue(); }
        // Logged in now: retry nearby posts that showed the "log in" card.
        for (var k = Math.max(0, current - FRAME_BEHIND); k <= Math.min(slides.length - 1, current + FRAME_AHEAD); k++) {
          if (slides[k].dataset.state === 'login') mount(k);
        }
        break;
      case 'unavailable': failed(s, view[i], 'the page says it isn’t available', data.diag); break;
      case 'login': failed(s, view[i], 'the page asked to log in', data.diag); break;
      case 'card':
        // The post card's box in the page, in page pixels.
        if (data.w > 100 && data.h > 100 && data.w <= PAGE_W && data.h <= PAGE_H &&
            data.x >= 0 && data.y >= 0 && data.x + data.w <= PAGE_W + 1 && data.y + data.h <= PAGE_H + 1) {
          s._card = { x: data.x, y: data.y, w: data.w, h: data.h };
          fitFrame(s);
        }
        break;
      case 'diag': s._diag = data.diag; console.info('Likesgram: what the post frame for ' + view[i].url + ' shows:', data.diag); break;
      case 'play':
        if (['none', 'paused', 'playing'].indexOf(data.state) < 0) break;
        s._play = data.state;
        if (i === current) renderPlay();
        break;
      case 'key':
        if (i === current && !branch) handleKey(data.key);
        break;
      case 'wheel':
        // Ignore if the viewer is already moving: the scroll chained out of the frame on its own.
        if (i === current && !branch && Date.now() - lastReelScroll > 250) go(data.dir > 0 ? 1 : -1);
        break;
    }
  });

  // ---------- branching off into Instagram's Reels feed ----------
  // The branch button (or b), on a reel or video, opens instagram.com/reels/CODE/ over the viewer:
  // Instagram's own Reels feed, starting on that reel, with whatever Instagram puts after it. (The
  // viewer's own posts load from /p/CODE/, which has no feed.) frame.js leaves that page as it is,
  // knowing it by the frame's name. The viewer waits underneath on the same post, so Back returns
  // to exactly there. It has its own history entry, for the browser's Back.

  var branch = null;         // { _frame, _play, item } while it's open; same shape as a slide, for tell()
  var branchTimer = 0;

  function canBranch() {
    if (window.LikesgramNoBranch) return false; // the phone app (mobile/web/chrome-shim.js)
    var it = view[current];
    return !!it && (it.kind === 'reel' || it.kind === 'video');
  }

  function openBranch(push) {
    if (!viewerOpen || branch || !canBranch()) return;
    var it = view[current];
    var f = document.createElement('iframe');
    f.className = 'embed';
    f.name = 'likesgram-reels';
    f.title = 'Instagram Reels';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; clipboard-write; fullscreen';
    f.setAttribute('allowfullscreen', '');
    f.src = IG + '/reels/' + it.id + '/';
    branch = { _frame: f, _play: null, item: it };
    f.addEventListener('load', function () { if (branch && branch._frame === f) tellSound(branch); });
    if (push !== false) history.pushState({ likesgram: 'branch' }, '');
    viewer.classList.add('branched');
    $('branch').textContent = '';
    $('branch').appendChild(f);
    $('branch').hidden = false;
    branchTimer = setTimeout(function () { branchFailed('Instagram’s Reels feed didn’t load.'); }, UNAVAILABLE_MS + 5000);
    syncPlayback(); // pauses the post underneath
    updateViewerBar();
    renderPlay();
    f.focus();
  }

  function closeBranch() {
    if (history.state && history.state.likesgram === 'branch') history.back(); // popstate hides it
    else hideBranch();
  }

  function hideBranch() {
    if (!branch) return;
    clearTimeout(branchTimer);
    branch = null;
    $('branch').hidden = true;
    $('branch').textContent = '';
    viewer.classList.remove('branched');
    if (!viewerOpen) return;
    syncPlayback();
    updateViewerBar();
    renderPlay();
    reel.focus({ preventScroll: true });
  }

  function branchFailed(text) {
    if (!branch) return;
    clearTimeout(branchTimer);
    branch._frame = null;
    branch._play = null;
    var c = el('div', 'unavailable');
    c.appendChild(el('p', 'unavailable-title', text));
    var actions = el('div', 'status-actions');
    actions.appendChild(extLink(IG + '/reels/' + branch.item.id + '/', 'button', 'Open on Instagram'));
    actions.appendChild(button('link-btn', 'Back to your likes', closeBranch));
    c.appendChild(actions);
    $('branch').textContent = '';
    $('branch').appendChild(c);
    renderPlay();
  }

  // Messages from the feed's page.
  function fromBranch(data) {
    switch (data.likesgram) {
      case 'ready':
        clearTimeout(branchTimer);
        tellSound(branch);
        tell(branch, 'activate');
        break;
      case 'unavailable': branchFailed('This reel isn’t available any more.'); break;
      case 'login': branchFailed('Instagram asked to log in before showing Reels.'); break;
      case 'play':
        if (['none', 'paused', 'playing'].indexOf(data.state) < 0) break;
        branch._play = data.state;
        renderPlay();
        break;
      case 'key': handleKey(data.key); break;
      case 'open': // a profile, tag or song: those pages open outside, so the feed stays put
        if (/^https:\/\/www\.instagram\.com\//.test(data.url)) extLink(data.url).click();
        break;
    }
  }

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
    if (branch) { closeBranch(); return; }
    if (history.state && history.state.likesgram === 'viewer') history.back(); // popstate hides it
    else hideViewer();
  }

  function hideViewer() {
    viewerOpen = false;
    hideBranch();
    clearTimeout(settleTimer);
    clearTimeout(queueTimer);
    queue = [];
    waitingFor = -1;
    unmountAll(); // post pages are heavy and may be playing; drop them
    if (pendingRebuild) {
      // The list changed while the viewer was open: redo the grid now.
      pendingRebuild = false;
      var curId = view[current] ? view[current].id : null;
      rebuild();
      current = curId ? view.findIndex(function (it) { return it.id === curId; }) : -1;
    }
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
    var at = history.state && history.state.likesgram;
    var wantsBranch = at === 'branch', wantsViewer = at === 'viewer' || wantsBranch;
    if (branch && !wantsBranch) hideBranch();
    if (wantsViewer && !viewerOpen && current >= 0) openViewer(current, false);
    else if (!wantsViewer && viewerOpen) hideViewer();
    if (wantsBranch) openBranch(false); // the browser's Forward
  });

  function setCurrent(i) {
    if (i === current || i < 0 || i >= view.length) return;
    if (current >= 0) direction = i > current ? 1 : -1;
    current = i;
    for (var k = i - KEEP_AHEAD - 1; k <= i + KEEP_AHEAD + 1; k++) fill(k);
    syncPlayback();
    updateViewerBar();
    renderPlay();
    markSide(true);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(updateWindow, SETTLE_MS);
    growViewer();
    saveSoon();
  }

  // Loading and unloading post pages is heavy, and on the phone every frame shares one thread
  // with the list, so it waits while the list is being dragged or settling on a post (the
  // phone's viewer-drag.js sets reel._movingUntil). It checks again every MOVING_POLL_MS.
  var MOVING_POLL_MS = 50;
  function listMoving() { return Date.now() < (reel._movingUntil || 0); }

  function updateWindow() {
    if (!viewerOpen) return;
    if (listMoving()) { clearTimeout(settleTimer); settleTimer = setTimeout(updateWindow, MOVING_POLL_MS); return; }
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
    if (listMoving()) { clearTimeout(queueTimer); queueTimer = setTimeout(drainQueue, MOVING_POLL_MS); return; }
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
    $('branch-btn').hidden = !!branch || !canBranch();
    var back = branch ? 'Back to your likes' : 'Back to grid';
    $('back').title = back + ' (Esc)';
    $('back').setAttribute('aria-label', back);
    $('vcount').textContent = branch ? 'Reels' : current >= 0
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
    if (branch) {
      switch (key) {
        case 'Escape': case 'b': closeBranch(); return true;
        case 'ArrowDown': case 'j': case 'PageDown': case ' ': tell(branch, 'step', { dir: 1 }); return true;
        case 'ArrowUp': case 'k': case 'PageUp': tell(branch, 'step', { dir: -1 }); return true;
        case 'p': case 'm': break; // as below
        default: return false;
      }
    }
    switch (key) {
      case 'Escape': closeViewer(); return true;
      case 'ArrowDown': case 'j': case 'PageDown': case ' ': go(1); return true;
      case 'ArrowUp': case 'k': case 'PageUp': go(-1); return true;
      case 'Home': jump(0, false); return true;
      case 'End': jump(view.length - 1, false); return true;
      case 'p': togglePlay(); return true;
      case 'b': openBranch(); return true;
      case 'g': setSide(!sideOpen); return true;
      case 'c': setPanel(!panelOpen); return true;
      case 'm': setSound(sound.muted && sound.volume === 0 ? DEFAULT_VOLUME : sound.volume, !sound.muted); return true;
      case 'o': if (view[current]) window.open(view[current].url, '_blank', 'noopener'); return true;
      default: return false;
    }
  }

  // ---------- fetching the like list ----------
  //
  // The Likes screen can only be read from the top, a page at a time: each page carries the
  // request for the next. Likesgram walks it that way and merges each page into the list it
  // already has (cache.js), so a saved list is brought up to date in place: new likes go on top,
  // posts you unliked drop out and thumbnails get fresh links. The walk runs when you open the
  // page until it reaches posts that were already saved ('top'), later only
  // at the end of the list ('end'). Past the
  // end of a saved list, a cursor saved on an earlier visit continues straight from there
  // ('tail'), so a long list doesn't have to be walked again just to see older likes. Expired
  // thumbnails near the screen are refreshed on their own ('stale', see refreshPlan).

  function atWalkEnd() { return walkPos >= items.length; }
  function idOf(it) { return it.id; }

  // Where the gap is in items (see gapId), or -1 if there's none.
  function gapAt() {
    if (!gapId) return -1;
    for (var k = 0; k < items.length; k++) if (items[k].id === gapId) return k;
    return -1;
  }
  // The posts the grid and viewer show: all of them, or the ones above the gap.
  function shown() {
    var g = gapAt();
    return g >= 0 ? items.slice(0, g) : items;
  }
  // The list with a gap at the walk's place, for a check that stops before meeting the saved
  // list. If an older gap is further down, the posts between are dropped instead: they're read
  // again, along with whatever's missing around them, as the walk goes on.
  function cutAtWalk() {
    var g = gapAt();
    if (g > walkPos) return { items: items.slice(0, walkPos).concat(items.slice(g)), gapId: gapId };
    return { items: items, gapId: items[walkPos].id };
  }
  // The walk has read past the gap (or its post is gone): the saved list below joins up again.
  function closeGapIfPassed() {
    if (!gapId) return;
    var g = gapAt();
    if (g < 0 || g < walkPos || walkStuck || !more) gapId = null;
  }

  // Which request a reason calls for: 'walk', 'tail', 'refresh' (thumbnails), or null for nothing to do.
  function jobFor(reason) {
    if (reason === 'top' || reason === 'gap') return 'walk';
    if (reason === 'stale') return refreshPlan() ? 'refresh' : null;
    if (atWalkEnd()) return more && !walkStuck ? 'walk' : null;
    if (!more) return null;
    return tailReq ? 'tail' : (walkStuck ? null : 'walk');
  }

  function loadMore(force, reason) {
    reason = reason || (gapId ? 'gap' : !walkFoundOld && !atWalkEnd() ? 'top' : 'end');
    // While a check from the top is running, its next page comes first (anything else would
    // replace its timer); with a gap open, growing the list means walking on into the gap.
    if (checkRun) reason = 'top';
    else if (gapId && reason === 'end') reason = 'gap';
    var job = jobFor(reason);
    if (loading) return;
    if (!job || (!force && (state === 'login' || state === 'error'))) {
      endRefreshRun();  // the blank thumbnails were scrolled away during the pause
      return;
    }
    var plan = job === 'refresh' ? refreshPlan() : null;
    var quick = !!plan && !plan.ahead && quickLeft > 0;
    var wait = lastLoad + (quick ? QUICK_GAP_MS : LOAD_GAP_MS) - Date.now();
    if (wait > 0) {
      clearTimeout(loadTimer);
      loadTimer = setTimeout(function () { loadMore(force, reason); }, wait);
      return;
    }
    var gen = listGen;
    if (quick) quickLeft--;
    var req = plan ? plan.req : job === 'tail' ? tailReq : walkReq;
    // Growing the list shows the loading signal; checking posts already shown happens quietly.
    var forTap = !!tap && reason !== 'top' && reason !== 'stale';
    var quiet = !forTap && reason !== 'gap' && !(job === 'tail' || atWalkEnd());
    loading = true;
    checking = quiet;
    checkingWhat = plan && plan.ahead ? 'ahead' : reason;
    refreshRun = !!plan && !plan.ahead;
    if (reason === 'top' && !req) { newOnTop = 0; newOnTopMore = false; noticeUntil = 0; }
    // A check from the top (or a retry of one) starts: one run until it meets the saved list or
    // reads MAX_CHECK_PAGES. A list growing from empty isn't a check: it shows each page as it comes.
    if (reason === 'top' && quiet && !checkRun) checkRun = { pages: 0, before: shown().map(idOf) };
    $('refresh').disabled = checkingWhat !== 'ahead';
    if (quiet) updateCount(); else setState('loading');
    API.likedPage(req, req ? null : Dates.toRange(dateFilter)).then(function (page) {
      if (gen !== listGen) return;
      if (!items.length) fetchedAt = Date.now();
      if (job === 'walk' && !req) checkedAt = Date.now();
      var before = shown().map(idOf);
      if (plan) takeRefresh(page, plan); else if (job === 'tail') takeTail(page); else takeWalk(page);
      if (checkRun) checkRun.pages++;
      else showItems(before);
      setState(more ? 'idle' : 'end');
      saveSoon();
      saveCacheSoon();
    }, function (err) {
      if (gen !== listGen) return;
      if (job === 'tail' && err && err.refused) {
        // The cursor saved on an earlier visit no longer works: walk down to the end instead.
        // Only when Instagram turned it down: a lost connection says nothing about the cursor,
        // and walking a long list again takes minutes.
        console.warn('Likesgram: the saved place in your likes no longer works; walking the list instead.', err);
        tailReq = null;
        setState(more ? 'idle' : 'end');
        return;
      }
      if (plan && plan.pos > walkPos && err && err.refused) {
        console.warn('Likesgram: a saved place for thumbnails no longer works; using an earlier one.', err);
        delete items[plan.pos].cur;
        return;
      }
      if (plan && plan.ahead) {
        // Nobody is waiting for these. If it matters, the next tap or scroll runs into it and says so.
        console.warn('Likesgram: could not refresh the next thumbnails ahead of time.', err);
        aheadOff = true;
        return;
      }
      console.error(err);
      setState(err && err.login ? 'login' : 'error', (err && err.message) || String(err));
    }).catch(function (err) {
      // A throw while showing the page used to skip the block below, leaving `loading` set and
      // the refresh button disabled until the tab was reloaded.
      if (gen !== listGen) return;
      console.error('Likesgram: could not show that page of likes.', err);
      setState('error', (err && err.message) || String(err));
    }).then(function () {
      if (gen !== listGen) return;
      loading = false;
      lastLoad = Date.now();
      var failed = state === 'login' || state === 'error';
      if (checkRun && !walkFoundOld && !atWalkEnd()) {
        if (!failed && (checkRun.pages < MAX_CHECK_PAGES || dateFilter)) {
          // More new likes on the next page: keep the spinner up and read it.
          updateCount();
          loadMore(false, 'top');
          return;
        }
        if (!dateFilter) {
          // Too many to read in one go (or Instagram stopped answering): show what this check
          // found and leave the rest for when you scroll down to them (or retry).
          var cut = cutAtWalk();
          items = cut.items;
          gapId = cut.gapId;
          newOnTopMore = true;
          if (!failed) console.info('Likesgram: stopped checking after ' + MAX_CHECK_PAGES + ' pages; the rest of your new likes load with Load more.');
        }
      }
      var run = checkRun;
      checkRun = null;
      checking = false;
      refreshRun = !!plan && !failed && !tap && !viewerOpen && !!screenPlan();
      $('refresh').disabled = !!tap || refreshRun;
      if (run) showItems(run.before);
      updateCount();
      renderStatus();  // the load is over: "Load more" can show again
      if (checkWanted) { checkWanted = false; if (!failed && !tap) { checkNow(); return; } }
      if (failed) {
        retryTap = !!tap;
        if (tap) endTap();
        return;
      }
      if (!walkFoundOld && !atWalkEnd() && !gapId) { loadMore(false, 'top'); return; }
      if (reason === 'top' && newOnTop > 0) { noticeUntil = Date.now() + NOTICE_MS; renderChecking(); }
      if (continueTap(forTap)) return;
      if (viewerOpen) growViewer();
      else checkSentinel();
    });
  }

  function takeWalk(page) {
    var oldPos = walkPos;
    markStart(page.items[0], walkReq);
    var r = Cache.mergePage(items, walkPos, page.items);
    items = r.items;
    walkPos = r.pos;
    if (r.anchored) walkFoundOld = true;
    if (checkingWhat === 'top' && oldPos < items.length - r.added) newOnTop += r.added + r.moved;
    walkReq = page.next;
    if (r.removed || r.moved || (r.added && oldPos < items.length - r.added)) {
      console.info('Likesgram: ' + r.added + ' new, ' + r.removed + ' unliked, ' + r.moved + ' liked again');
    }
    if (!page.next) {
      // The end of your likes: anything listed below this point is gone.
      items = items.slice(0, walkPos);
      more = false;
      tailReq = null;
      walkFoundOld = true;
    } else if (walkPos === oldPos) {
      // A page with nothing new would just repeat: stop walking rather than loop.
      walkStuck = true;
      walkFoundOld = true;
      if (atWalkEnd()) more = false;
    } else if (atWalkEnd()) {
      more = true;
      tailReq = null;
    }
    markNext(walkPos, page.next);
    closeGapIfPassed();
  }

  function takeTail(page) {
    var fresh = page.items.filter(function (it) { return !seen.has(it.id); });
    if (!fresh.length) { tailReq = null; return; } // a repeat or an old cursor: walk instead
    if (fresh[0] === page.items[0]) markStart(fresh[0], tailReq);
    items = items.concat(fresh);
    if (page.next) template = page.next;
    tailReq = page.next;
    more = !!page.next;
  }

  // Shows the merged list: appends when posts were only added at the end, otherwise rebuilds
  // the grid in place (after the viewer closes, if it's open, so the post you're on stays put).
  function showItems(before) {
    seen = new Set(items.map(idOf));
    var now = shown();
    var appended = before.length <= now.length && before.every(function (id, k) { return now[k].id === id; });
    if (appended) addToView(now.slice(before.length));
    else if (viewerOpen) pendingRebuild = true;
    else rebuildKeepingPlace();
    refreshThumbs();
    updateCount();
  }

  // The end of the grid is on screen from the start, while it's still empty. Loading from it
  // before start() has opened the saved list used to start a plain "load more" walk first, and
  // the quiet check for new likes that openCache asks for was then dropped (a load was already
  // running): no "Checking for new likes…" and no "N new likes".
  var started = false;

  function checkSentinel() {
    if (viewerOpen || !started) return;
    // More posts come only with "Load more"; scrolling just refreshes expired thumbnails.
    checkStale();
  }

  // items.indexOf on every scroll frame was O(list); the position is cached per list and post.
  var itemPos = { list: null, map: null };
  function indexOfItem(it) {
    if (itemPos.list !== items) itemPos = { list: items, map: new Map(items.map(function (x, k) { return [x, k]; })) };
    var k = itemPos.map.get(it);
    return k === undefined ? -1 : k;
  }

  // ---------- refreshing expired thumbnails ----------
  // Every page of likes is asked for with a cursor, and those keep working for longer than the
  // thumbnail links do. So the first post of each page read keeps the cursor of its page (`cur`,
  // saved with the list), and the thumbnails on screen are refreshed from the closest one above
  // them. It used to walk down from the top each visit, re-reading every page above the screen.
  // Posts saved before that have no cursor yet: getting to those the first time still walks there.

  var template = null;         // the latest next-page request: a refresh is this with another cursor
  var noFresh = new Set();     // posts Instagram gave no working thumbnail for: not asked for again

  // Notes where a page starts (its own cursor) and where the next one does.
  function markStart(it, req) { if (it && req && req.cursor) it.cur = req.cursor; }
  function markNext(pos, next) {
    if (next) template = next;
    if (pos < items.length && pos !== gapAt()) markStart(items[pos], next);
  }

  // The page to read for the first expired thumbnail on or near the screen: { target, pos, req },
  // where pos is where the page starts in items. Null if there's nothing to refresh. Posts the
  // walk has passed are fresh already.
  function screenPlan() {
    if (!tiles.length || atWalkEnd() || !walkReq) return null;
    var now = Date.now(), target = -1;
    var last = Math.min(tiles.length - 1, firstTileBelow(innerHeight + PRELOAD_PX));
    for (var i = Math.max(0, firstTileBelow(-300)); i <= last; i++) {
      if (!Cache.isStale(view[i], now) || noFresh.has(view[i].id)) continue;
      var at = indexOfItem(view[i]);
      if (at >= walkPos) { target = at; break; }
    }
    return target < 0 ? null : planFor(target);
  }

  // The same for the posts the next "Load more" will show, once the end of the grid is near, so
  // they have their thumbnails by the time you tap. Done without a spinner, after the screen's own.
  function aheadPlan() {
    if (aheadOff || !tiles.length || atWalkEnd() || !walkReq) return null;
    if (firstTileBelow(innerHeight + PRELOAD_PX) < tiles.length - AHEAD_TILES) return null;
    var now = Date.now();
    for (var i = 0, n = 0; i < unrendered.length && n < PAGE_MORE; i++) {
      var it = unrendered[i];
      if (!matches(it)) continue;
      n++;
      if (!Cache.isStale(it, now) || noFresh.has(it.id)) continue;
      var at = indexOfItem(it);
      if (at < walkPos) continue;
      var plan = planFor(at);
      plan.ahead = true;
      return plan;
    }
    return null;
  }

  function refreshPlan() { return screenPlan() || aheadPlan(); }

  function planFor(target) {
    for (var k = target; k > walkPos && template; k--) {
      if (items[k].cur) return { target: target, pos: k, req: Object.assign({}, template, { cursor: items[k].cur }) };
    }
    return { target: target, pos: walkPos, req: walkReq };
  }

  function takeRefresh(page, plan) {
    var it = items[plan.target];
    var near = new Set(items.slice(plan.pos, plan.pos + 30).map(idOf));
    if (!page.items.some(function (x) { return near.has(x.id); })) {
      // Not the part of the list it was: forget the cursor, and start from one further up.
      if (plan.pos > walkPos) delete items[plan.pos].cur; else noFresh.add(it.id);
      return;
    }
    markStart(page.items[0], plan.req);
    var r = Cache.mergePage(items, plan.pos, page.items);
    items = r.items;
    markNext(r.pos, page.next);
    var at = items.indexOf(it);
    if (at >= r.pos && !page.next) noFresh.add(it.id);
    items.slice(plan.pos, r.pos).forEach(function (x) { if (Cache.isStale(x)) noFresh.add(x.id); });
    closeGapIfPassed();
  }

  // Nothing left to refresh while waiting for the next page: the spinner goes.
  function endRefreshRun() {
    if (!refreshRun) return;
    refreshRun = false;
    $('refresh').disabled = loading || !!tap;
    renderChecking();
  }

  function checkStale() {
    if (viewerOpen || loading || tap || checkRun) return;
    if (state === 'login' || state === 'error') return;
    if (refreshPlan()) loadMore(false, 'stale');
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

    var atEnd = viewerOpen && current >= 0 && current >= view.length - 1;
    var inViewer = viewerOpen && (state === 'login' || state === 'error' ||
      ((state === 'loading' || tap) && current >= view.length - 2) ||
      (atEnd && (!loading || checking) && (state === 'idle' || state === 'end') && canShowMore()));
    vstatus.textContent = '';
    vstatus.hidden = !inViewer;
    if (inViewer) vstatus.appendChild(statusContent(true));
  }

  function retryButton() {
    var b = el('button', 'link-btn', 'Retry');
    b.type = 'button';
    b.addEventListener('click', function () { if (retryTap && canShowMore()) morePage(); else loadMore(true); });
    return b;
  }

  function statusContent(inViewer) {
    var box = el('div', 'status-box');
    var actions = el('div', 'status-actions');
    if (tap && state !== 'login' && state !== 'error') {
      var c = catchingUp();
      box.appendChild(el('div', 'spinner'));
      box.appendChild(el('p', null, c
        ? 'Finding your place: ' + c.at.toLocaleString() + ' of ' + c.of.toLocaleString() + ' likes'
        : 'Loading more…'));
      if (c) {
        var stop = el('button', 'link-btn', 'Stop');
        stop.type = 'button';
        stop.addEventListener('click', stopTap);
        box.appendChild(stop);
      }
      return box;
    }
    // Refreshing thumbnails or checking for new likes doesn't take the button away.
    if ((state === 'idle' || state === 'end') && (!loading || checking) && canShowMore()) {
      var b = el('button', 'button', 'Load more');
      b.type = 'button';
      b.id = inViewer ? 'viewer-more' : 'show-more';
      b.addEventListener('click', morePage);
      box.appendChild(b);
      return box;
    }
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
      if (tap) stopTap();
      setTab(b.dataset.tab);
      rebuild(true);
      renderStatus();
      window.scrollTo(0, 0);
      saveSoon();
      checkSentinel();
    });
  });

  // Empties the list. The saved one stays stored until the new list is saved over it.
  function resetList() {
    listGen++;
    clearTimeout(loadTimer);
    clearTimeout(cacheTimer);
    loading = false;
    checking = false;
    refreshRun = false;
    checkWanted = false; quickLeft = 0;
    $('refresh').disabled = false;
    items = [];
    seen = new Set();
    unavailable.clear();
    walkReq = null; walkPos = 0; walkFoundOld = false; walkStuck = false; tailReq = null;
    more = true; fetchedAt = 0; checkedAt = 0; pendingRebuild = false;
    checkRun = null; gapId = null; tap = null; retryTap = false;
    template = null; noFresh.clear();
    rebuild(true);
    window.scrollTo(0, 0);
    setState('idle');
  }

  // ↻: check Instagram again from the top, over the grid that's already shown (new likes go on
  // top, unliked ones drop out). With nothing loaded yet, it just loads.
  $('refresh').addEventListener('click', function () {
    if (loading && checkingWhat === 'ahead' && !tap) {
      checkWanted = true;
      $('refresh').disabled = true;
      return;
    }
    if (loading || checkRun || tap) return;
    checkNow();
  });

  // Checks for new likes from the top.
  function checkNow() {
    walkReq = null; walkPos = 0; walkFoundOld = false; walkStuck = false;
    if (!items.length) more = true;
    loadMore(true, items.length ? 'top' : 'end');
  }

  $('checking').addEventListener('click', function () {
    if (!$('checking').classList.contains('notice')) return;
    noticeUntil = 0;
    renderChecking();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  var datePicker = Dates.mount($('dates'), function (f) {
    dateFilter = f;
    resetList();
    saveSoon();
    // Back to any time: the saved list again. A date range is fetched fresh and isn't saved.
    if (f) loadMore(true, 'end'); else openCache(null);
  });

  $('back').addEventListener('click', closeViewer);
  $('play').addEventListener('click', togglePlay);
  $('branch-btn').appendChild(icon('branch'));
  $('branch-btn').addEventListener('click', function () { openBranch(); });
  $('panel-btn').addEventListener('click', function () { setPanel(!panelOpen); });
  renderPanelButton();
  $('side-btn').appendChild(icon('grid'));
  $('side-btn').addEventListener('click', function () { setSide(!sideOpen); });
  $('side-more').addEventListener('click', function () {
    if (catchingUp()) stopTap(); else morePage();
  });
  var sideSaved = null;
  try { sideSaved = localStorage.getItem(SIDE_KEY); } catch (e) { /* default: closed */ }
  setSide(sideSaved === '1');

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

  // ---------- keeping your place ----------
  // Across reloads of this tab (sessionStorage): the tab, date filter, scroll position and the
  // post you were on, plus the list itself while a date range is set. The unfiltered list is
  // kept per account across visits by cache.js.

  var saveTimer = null;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }
  function save() {
    try {
      sessionStorage.setItem(STORE, JSON.stringify({
        account: account, tab: tab, dates: dateFilter,
        scrollY: window.scrollY, current: view[current] ? view[current].id : null,
        filtered: dateFilter && items.length ? { fetchedAt: fetchedAt, items: items, next: walkReq, more: more } : null
      }));
    } catch (e) { /* storage full or blocked: the page still works */ }
  }

  var cacheTimer = null;
  function saveCacheSoon() {
    if (dateFilter || !account || !items.length) return;
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(saveCache, 1000);
  }
  function saveCache() {
    cacheTimer = null;
    if (dateFilter || !account || !items.length) return;
    // Closed in the middle of a check: save it with a gap where the check had got to, so the next
    // visit doesn't take the saved list below for everything that's new.
    var d = checkRun && !walkFoundOld && !atWalkEnd() ? cutAtWalk() : { items: items, gapId: gapId };
    Cache.save(account, { items: d.items, tailReq: atWalkEnd() ? walkReq : tailReq, more: more, checkedAt: checkedAt, gapId: d.gapId })
      .catch(function (e) { console.warn('Likesgram: couldn’t save your like list for next time:', e); });
  }
  window.addEventListener('pagehide', function () {
    if (cacheTimer) { clearTimeout(cacheTimer); saveCache(); }
  });

  var staleFrame = 0;
  window.addEventListener('scroll', function () {
    if (viewerOpen) return;
    saveSoon();
    if (!staleFrame) staleFrame = requestAnimationFrame(function () { staleFrame = 0; checkStale(); });
  }, { passive: true });

  function readSession() {
    try { return JSON.parse(sessionStorage.getItem(STORE) || 'null'); } catch (e) { return null; }
  }

  function placeFromSession(ui) {
    // The post you were on may be past the first page: show pages up to it.
    var on = function (it) { return it.id === ui.current; };
    while (ui.current && !view.some(on) && unrendered.some(on)) showMore();
    current = view.findIndex(on);
    requestAnimationFrame(function () {
      window.scrollTo(0, ui.scrollY || 0);
      checkSentinel();
    });
  }

  // A date-filtered list from before this tab was reloaded, if its thumbnails are still fresh.
  function restoreFiltered(ui) {
    var d = ui && ui.filtered;
    if (!d || !Array.isArray(d.items) || !d.items.length || !(Date.now() - d.fetchedAt < SESSION_MAX_AGE)) return false;
    items = d.items;
    seen = new Set(items.map(idOf));
    walkPos = items.length;
    walkReq = d.next || null;
    walkFoundOld = true;
    more = !!d.more;
    fetchedAt = d.fetchedAt;
    rebuild();
    setState(more ? 'idle' : 'end');
    placeFromSession(ui);
    return true;
  }

  // The logged-in Instagram account (its user id cookie), so each account has its own saved list.
  async function currentAccount() {
    try {
      var c = await chrome.cookies.get({ url: IG + '/', name: 'ds_user_id' });
      return c && /^\d+$/.test(c.value) ? c.value : null;
    } catch (e) { return null; }
  }

  // Shows this account's saved list right away, then checks Instagram for changes.
  async function openCache(ui) {
    var gen = listGen;
    account = await currentAccount();
    var d = null;
    if (account) {
      try { d = await Cache.load(account); } catch (e) { console.warn('Likesgram: couldn’t read the saved like list:', e); }
    }
    if (gen !== listGen) return;
    if (!d || !d.items.length) { loadMore(true, 'end'); return; }
    items = d.items;
    seen = new Set(items.map(idOf));
    tailReq = d.tailReq || null;
    more = d.more !== false;
    checkedAt = d.checkedAt || 0;
    gapId = d.gapId || null;
    if (gapAt() <= 0) gapId = null; // nothing above it to show: just walk on from the top
    fetchedAt = Date.now();
    rebuild();
    setState(more ? 'idle' : 'end');
    if (ui && ui.account === account) placeFromSession(ui);
    loadMore(true, 'top');
  }

  async function start() {
    var ui = readSession();
    if (ui) {
      if (['all', 'reels', 'posts'].indexOf(ui.tab) >= 0) setTab(ui.tab);
      if (Dates.valid(ui.dates || null)) { dateFilter = ui.dates || null; datePicker.set(dateFilter); }
    }
    try {
      if (dateFilter) { if (!restoreFiltered(ui)) loadMore(true, 'end'); }
      else await openCache(ui);
    } finally {
      started = true;
    }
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
  if (history.state && /^(viewer|branch)$/.test(history.state.likesgram)) history.replaceState(null, '');

  allowInThisTab().then(start).catch(function (err) {
    console.error(err);
    setState('error', 'Could not set up the extension: ' + err.message);
  });
})();
