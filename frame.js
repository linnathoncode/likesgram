/*
 * Runs inside Instagram pages, but only when the page is shown directly inside the Likesgram
 * viewer. Normal Instagram tabs are left alone.
 *
 *  - Tells the viewer when the post has rendered ("ready"), can't be shown ("unavailable"),
 *    or needs a login ("login").
 *  - Plays the video only while this post is the current one, pauses it otherwise.
 *  - Applies the viewer's volume setting to the post's videos.
 *  - Plays the song on a photo post, where Instagram gives a link to it (its own web page doesn't
 *    play them).
 *  - Hides the comment panel when it's switched off in the viewer.
 *  - When the viewer shows the page scaled to fit, keeps the page from scrolling, so what's
 *    below the post ("More posts from ...") stays out of view and scrolling moves to the next
 *    post. Panels inside the post (comments) still scroll.
 *  - In the Reels feed the viewer can branch off into (instagram.com/reels/CODE/), leaves the page
 *    as it is: only the volume, play/pause and keys work as for a post.
 *  - Passes arrow keys and wheel scrolls back to the viewer, so you can keep scrolling the
 *    feed after clicking into a post.
 */
(function () {
  'use strict';

  if (window.top === window) return;
  var viewerOrigin = 'chrome-extension://' + chrome.runtime.id;
  var ancestors = location.ancestorOrigins;
  if (!ancestors || ancestors[0] !== viewerOrigin) return;

  var feed = window.name === 'likesgram-reels'; // Instagram's own Reels feed, not one post
  var active = feed;         // the feed only exists while it's on screen
  var reported = null;
  var sound = null;              // { volume, muted } from the viewer
  var soundApplied = new WeakSet(); // videos that already got the setting once

  // Sets the viewer's volume on a video. Muting is applied once per video (and whenever you change
  // it in the viewer), so Instagram's own sound button inside the post still works afterwards.
  function applySound(v, force) {
    if (!sound || !v) return;
    v.volume = sound.volume;
    if (force || !soundApplied.has(v)) {
      v.muted = sound.muted || sound.volume === 0;
      soundApplied.add(v);
    }
  }

  // Other extensions (or Instagram) may mute or turn down the current video. While this post is
  // the current one, put Likesgram's setting back. Give up on a video if something keeps
  // changing it back (more than 20 times in 2 s), so two extensions can't flip it forever.
  // Videos muted only because the browser refused autoplay with sound are left alone.
  var autoplayMuted = new WeakSet();
  var corrections = new WeakMap();
  document.addEventListener('volumechange', function (e) {
    var v = e.target;
    if (!sound || !active || !v || v.tagName !== 'VIDEO' || autoplayMuted.has(v)) return;
    var wantMuted = sound.muted || sound.volume === 0;
    if (v.muted === wantMuted && Math.abs(v.volume - sound.volume) < 0.005) return;
    var now = Date.now();
    var c = corrections.get(v);
    if (!c || now - c.since > 2000) c = { since: now, n: 0 };
    c.n++;
    corrections.set(v, c);
    if (c.n > 20) return;
    v.volume = sound.volume;
    v.muted = wantMuted;
  }, true);

  // ---------- fit mode: show only the post card ----------
  //
  // The viewer shows this page scaled to fit, cropped to the post card (media plus side panel).
  // The card stays where Instagram laid it out, at its own size. Everything else is hidden
  // around it: each sibling on the way up from the card to <body> (the top bar, "More posts
  // from ...") and pinned page chrome (the icon bar, the floating Messages button). Hidden with
  // visibility, nothing moves, and hidden parts can't be seen, clicked or scrolled. The page
  // can't scroll either. The card's box on screen goes to the viewer whenever it changes (a
  // photo loading, a carousel slide, Instagram re-rendering), and the viewer centres exactly
  // that box. Dialogs Instagram opens later (who liked, share) still show.
  //
  // Fill mode (big viewers): the page is loaded at the viewer's own size, unscaled, and the card
  // is laid out to fill it: the comment panel gets a share of the width and the full height, and
  // the media takes the rest, as big as fits at its own shape. Instagram's text stays its normal
  // size. The card is pinned in the middle of the page.
  var PANEL_SHARE = 0.36, PANEL_MIN = 340, PANEL_MAX = 500; // comment panel width
  var CARD_MIN_H = 640;      // short media still gets a panel this tall (if the page is)
  var MEDIA_MIN = 300;       // narrower than this, fill mode isn't worth it
  var FIT_CSS =
    // :root:root and :root > body outrank Instagram's own overflow-y: scroll !important on <html>.
    ':root:root, :root > body { overflow: hidden !important; background: #000 !important; }' +
    '[data-lg-chain] { background: transparent !important; }' +
    '[data-lg-hide] { visibility: hidden !important; pointer-events: none !important; }' +
    '[data-lg-hide] [role="dialog"] { visibility: visible !important; pointer-events: auto !important; }' +
    '[data-lg-fill] { position: fixed !important; left: 50% !important; top: 50% !important;' +
    ' transform: translate(-50%, -50%) !important; margin: 0 !important; z-index: 1 !important;' +
    ' width: var(--lg-card-w) !important; height: var(--lg-card-h) !important; max-width: none !important; max-height: none !important; }' +
    '[data-lg-fill] > [data-lg-media] { width: var(--lg-media-w) !important; height: var(--lg-card-h) !important;' +
    ' flex: none !important; max-width: none !important; max-height: none !important; align-items: center !important; }' +
    '[data-lg-fill] > [data-lg-panel] { width: var(--lg-panel-w) !important; height: var(--lg-card-h) !important;' +
    ' flex: none !important; max-width: none !important; max-height: none !important; }' +
    // Comments switched off. Out of the layout in fill mode; otherwise the viewer crops to the media.
    '[data-lg-nopanel] { visibility: hidden !important; pointer-events: none !important; }' +
    '[data-lg-fill] > [data-lg-nopanel] { display: none !important; }';
  var fitStyle = null;
  var post = null;
  var sentCard = '';
  var lockY = 0;
  var cardObserver = null;
  var fill = false;
  var noPanel = false;       // comments switched off in the viewer

  function setFit(fit, wantFill, panel) {
    var wasFill = fill, hadNoPanel = noPanel;
    fill = !!(fit && wantFill);
    noPanel = panel === false;
    if (fit && fitStyle && (fill !== wasFill || noPanel !== hadNoPanel)) { layoutFill(); measureSoon(); }
    if (fit && !fitStyle) {
      fitStyle = document.createElement('style');
      fitStyle.textContent = FIT_CSS;
      (document.head || document.documentElement).appendChild(fitStyle);
      isolate();
    } else if (!fit && fitStyle) {
      fitStyle.remove();
      fitStyle = null;
      unisolate();
    }
  }

  // The card: the nearest box around the main media that also holds the post's date and is
  // clearly wider than the media (so it includes the side panel). A box that also holds
  // thumbnails of other posts has gone past the card into the page around it: no card yet.
  function findPost() {
    var m = mainMedia();
    if (!m) return null;
    var mw = m.getBoundingClientRect().width;
    for (var p = m.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.querySelector('time') && p.getBoundingClientRect().width >= mw + 200) {
        return holdsOtherPosts(p) ? null : p;
      }
    }
    return null;
  }

  // A card that grew into something taller than the page (Instagram re-rendered around it, or it
  // was found before the post's own media loaded) isn't the card: look again.
  function wrongCard(p) {
    return p.getBoundingClientRect().height > window.innerHeight * 1.5 || holdsOtherPosts(p);
  }

  // Hides every sibling on the way up from the card to <body>. Cheap, so it runs whenever the
  // page changes (Instagram adds containers for menus and dialogs as you go).
  function hideAround() {
    var p = post;
    if (!fitStyle || !p || !p.isConnected) return;
    for (var n = p; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (n !== p) n.setAttribute('data-lg-chain', '');
      var parent = n.parentElement;
      if (!parent) break;
      for (var s = parent.firstElementChild; s; s = s.nextElementSibling) {
        if (s === n || s.hasAttribute('data-lg-hide') || /^(SCRIPT|STYLE|LINK)$/.test(s.tagName)) continue;
        s.setAttribute('data-lg-hide', '');
      }
    }
  }

  // Hides pinned (fixed/sticky) page chrome inside the card's ancestors that isn't the card or a
  // dialog. Looks at every element, so it only runs a few times.
  function hidePinned() {
    var p = post;
    if (!fitStyle || !p || !p.isConnected) return;
    document.querySelectorAll('body *').forEach(function (e) {
      if (e === p || e.contains(p) || p.contains(e) || e.closest('[data-lg-hide]')) return;
      if (e.getAttribute('role') === 'dialog' || e.querySelector('[role="dialog"]')) return;
      var pos = getComputedStyle(e).position;
      if (pos === 'fixed' || pos === 'sticky') e.setAttribute('data-lg-hide', '');
    });
  }

  // Sends the card's box on screen to the viewer when it changes. If the card doesn't fit below
  // its place on the page, the page is scrolled (and held there) so the card starts at the top.
  function measure() {
    var p = post;
    if (!fitStyle || !p || !p.isConnected) return;
    var cols = noPanel && !fill ? columns() : null;
    if (cols) p = cols.media; // comments off: the photo or video is all there is to show
    var r = p.getBoundingClientRect();
    var top = Math.round(r.top + window.scrollY);
    var want = top + r.height > window.innerHeight ? top : 0;
    if (want !== lockY || window.scrollY !== lockY) {
      lockY = want;
      window.scrollTo(0, lockY);
      r = p.getBoundingClientRect();
    }
    var card = {
      x: Math.round(r.left), y: Math.round(r.top),
      w: Math.round(r.width), h: Math.round(Math.min(r.height, window.innerHeight - r.top))
    };
    var key = card.x + ',' + card.y + ',' + card.w + ',' + card.h;
    if (key === sentCard) return;
    sentCard = key;
    send('card', card);
  }

  var measureFrame = 0;
  function measureSoon() {
    if (!measureFrame) measureFrame = requestAnimationFrame(function () { measureFrame = 0; measure(); });
  }
  window.addEventListener('resize', function () {
    if (fill) layoutFill();
    measureSoon();
  });
  // Instagram (or a focus change) may scroll the page; keep it where the card is in view.
  window.addEventListener('scroll', function () {
    if (fitStyle && post && window.scrollY !== lockY) window.scrollTo(0, lockY);
  }, { passive: true });

  // The card's two columns, or null if it isn't laid out that way: { media, side }.
  function columns() {
    var kids = post ? post.children : [];
    var m = mainMedia();
    if (kids.length !== 2 || !m) return null;
    var k = kids[0].contains(m) ? 0 : kids[1].contains(m) ? 1 : -1;
    if (k < 0 || !kids[1 - k].querySelector('time')) return null;
    return { media: kids[k], side: kids[1 - k] };
  }

  function applyPanel(cols) {
    if (!cols) return;
    if (noPanel) cols.side.setAttribute('data-lg-nopanel', '');
    else cols.side.removeAttribute('data-lg-nopanel');
  }

  // Fill mode: sizes the card's two columns (media, panel) to fill the page. The media's shape is
  // read once, from Instagram's own layout, before anything is resized.
  function layoutFill() {
    var p = post;
    if (!p || !p.isConnected) return;
    var cols = columns();
    applyPanel(cols);
    if (!fill || !cols) { clearFill(); return; }
    var media = mainMedia(), mediaCol = cols.media, side = cols.side;
    if (!p._lgAspect) {
      if (p.hasAttribute('data-lg-fill')) return;
      var r = media.getBoundingClientRect();
      if (r.width < 100 || r.height < 100) return;
      p._lgAspect = r.width / r.height;
    }
    var W = window.innerWidth, H = window.innerHeight;
    var panelW = noPanel ? 0 : Math.round(Math.max(PANEL_MIN, Math.min(PANEL_MAX, W * PANEL_SHARE)));
    var mediaW = Math.floor(Math.min(W - panelW, H * p._lgAspect));
    if (mediaW < MEDIA_MIN) { clearFill(); return; }
    var cardH = Math.round(Math.max(mediaW / p._lgAspect, noPanel ? 0 : Math.min(H, CARD_MIN_H)));
    p.style.setProperty('--lg-card-w', (mediaW + panelW) + 'px');
    p.style.setProperty('--lg-card-h', cardH + 'px');
    p.style.setProperty('--lg-media-w', mediaW + 'px');
    p.style.setProperty('--lg-panel-w', panelW + 'px');
    mediaCol.setAttribute('data-lg-media', '');
    side.setAttribute('data-lg-panel', '');
    p.setAttribute('data-lg-fill', '');
  }

  function clearFill() {
    var p = post;
    if (!p) return;
    p.removeAttribute('data-lg-fill');
    for (var i = 0; i < p.children.length; i++) {
      p.children[i].removeAttribute('data-lg-media');
      p.children[i].removeAttribute('data-lg-panel');
    }
  }

  function unisolate() {
    clearFill();
    document.querySelectorAll('[data-lg-nopanel]').forEach(function (e) { e.removeAttribute('data-lg-nopanel'); });
    document.querySelectorAll('[data-lg-hide]').forEach(function (e) { e.removeAttribute('data-lg-hide'); });
    document.querySelectorAll('[data-lg-chain]').forEach(function (e) { e.removeAttribute('data-lg-chain'); });
    if (post) post.removeAttribute('data-lg-post');
    if (cardObserver) cardObserver.disconnect();
    cardObserver = null;
    post = null;
    sentCard = '';
    lockY = 0;
  }

  // Runs on every batch of page changes: finds the card (again, if Instagram replaced it),
  // keeps what's around it hidden and its box up to date.
  function isolate() {
    if (!fitStyle) return;
    if (post && post.isConnected && !wrongCard(post)) {
      hideAround();
      if (fill && !post.hasAttribute('data-lg-fill')) layoutFill(); // e.g. the media hadn't loaded yet
      else if (noPanel && !post.querySelector(':scope > [data-lg-nopanel]')) applyPanel(columns());
      measureSoon();
      return;
    }
    unisolate();
    var p = findPost();
    if (!p) return;
    p.setAttribute('data-lg-post', '');
    post = p;
    hideAround();
    hidePinned();
    setTimeout(hidePinned, 1500); // Instagram adds some floating buttons a little later
    setTimeout(hidePinned, 4000);
    layoutFill();
    cardObserver = new ResizeObserver(measureSoon);
    cardObserver.observe(p);
    measureSoon();
    setTimeout(measureSoon, 300); // the scrollbar going away can shift the card sideways
  }

  function send(msg, extra) {
    var data = { likesgram: msg };
    for (var k in extra || {}) data[k] = extra[k];
    try { window.parent.postMessage(data, viewerOrigin); } catch (e) { /* viewer gone */ }
  }

  // What this frame is showing, so the viewer can log why a post failed.
  function diag(reason) {
    var main = document.querySelector('main') || document.body;
    return {
      reason: reason,
      path: location.pathname + location.search,
      title: document.title,
      text: main ? String(main.innerText || '').replace(/\s+/g, ' ').slice(0, 300) : '',
      media: document.querySelectorAll('video, img').length
    };
  }

  function report(status, reason) {
    if (reported) return;
    reported = status;
    send(status, status === 'ready' ? null : { diag: diag(reason) });
  }

  // Asked by the viewer when it gives up waiting for "ready".
  function describe() {
    send('diag', { diag: diag(reported ? 'reported ' + reported : 'no media found yet') });
  }

  // ---------- status ----------

  // "Sorry, this page isn't available." in a few languages, plus Instagram's generic wording.
  var UNAVAILABLE_TEXT = /this page isn.t available|this content isn.t available|post isn.t available|bu sayfaya ulaşılamıyor|bu içerik kullanılamıyor|esta página no está disponible|diese seite ist leider nicht verfügbar|cette page n.est pas disponible/i;

  // This page's post code, and whether an element is a link to some other post (the "More posts
  // from ..." thumbnails under the post are; the post's own media isn't).
  var OWN_CODE = (location.pathname.match(/^\/(?:p|reels?)\/([^/?#]+)/) || [])[1] || null;
  function otherPostCode(a) {
    var m = (a.getAttribute('href') || '').match(/\/(?:p|reels?)\/([^/?#]+)/);
    return m && m[1] !== OWN_CODE ? m[1] : null;
  }
  function linksToOtherPost(el) {
    var a = el.closest('a[href]');
    return !!a && !!otherPostCode(a);
  }
  function holdsOtherPosts(el) {
    var links = el.querySelectorAll('a[href*="/p/"], a[href*="/reel"]');
    for (var i = 0; i < links.length; i++) {
      if (otherPostCode(links[i]) && links[i].querySelector('img, video')) return true;
    }
    return false;
  }

  // The post's media: the largest image or video that isn't a thumbnail of another post.
  function mainMedia() {
    var best = null, bestArea = 0;
    var els = document.querySelectorAll('video, img');
    for (var i = 0; i < els.length; i++) {
      if (linksToOtherPost(els[i])) continue;
      var r = els[i].getBoundingClientRect();
      var area = r.width * r.height;
      if (area > bestArea) { best = els[i]; bestArea = area; }
    }
    return bestArea >= 150 * 150 ? best : null;
  }

  function checkStatus() {
    if (reported) return;
    if (/^\/accounts\/login/.test(location.pathname) || document.querySelector('input[name="password"]')) {
      report('login', 'login page or password field');
      return;
    }
    var main = document.querySelector('main') || document.body;
    if (main && UNAVAILABLE_TEXT.test(main.innerText || '')) { report('unavailable', '"not available" text on the page'); return; }
    if (mainMedia()) { report('ready'); updateSong(); }
  }

  // ---------- playback ----------

  function largestVideo() {
    var vids = document.querySelectorAll('video');
    if (feed) { // several, all the same size: the one in the middle of the screen
      for (var k = 0; k < vids.length; k++) {
        var b = vids[k].getBoundingClientRect(), mid = window.innerHeight / 2;
        if (b.width > 100 && b.top <= mid && b.bottom >= mid) return vids[k];
      }
      return null;
    }
    var best = null, bestArea = 0;
    for (var i = 0; i < vids.length; i++) {
      var r = vids[i].getBoundingClientRect();
      if (r.width * r.height > bestArea) { best = vids[i]; bestArea = r.width * r.height; }
    }
    return best;
  }

  // Each video is started automatically only once per time its post becomes the current one.
  // After that a pause sticks, whether it's yours (the video, the viewer's play button) or
  // Instagram's (it pauses the video while a dialog such as "Liked by" is open). Restarting it
  // on every page change would fight Instagram and leave the video stuttering.
  var autostarted = new WeakSet();

  function applyPlayback() {
    if (feed) return; // Instagram plays the reel you're on
    var vids = document.querySelectorAll('video');
    var main = active && !(song && !videoShowing()) ? largestVideo() : null;
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i];
      if (v === main) {
        applySound(v);
        if (autostarted.has(v)) continue;
        autostarted.add(v);
        if (v.paused) {
          v.play().catch(function () {
            // Unmuted autoplay can be refused before you've interacted with the page; play muted.
            autoplayMuted.add(v);
            v.muted = true;
            v.play().catch(function () {});
          });
        }
      } else if (!v.paused) {
        v.pause();
      }
    }
    updateSong();
  }

  // ---------- songs on photo posts ----------
  // Instagram's web page shows which song a photo post has but doesn't play it. The post's media
  // info has a link to it, for the songs Instagram shares that way. It's asked for once per post,
  // when a photo has been the current post for a moment; on the phone the slide (slide.js) has read
  // it already and passes it on. The part the poster picked plays, over and over, at the viewer's
  // volume. A video in the same post plays with its own sound instead.

  var SONG_WAIT_MS = 400;
  var song = null;           // { audio, from, to } once there's one to play
  var songAsked = false, songTimer = 0;
  var songStarted = false;   // started by itself once since this post became the current one

  function onSlide() { return !!document.getElementById('lg'); } // the phone's own post page

  // Whether a video is what's on screen: in a carousel, the ones on other pages don't count.
  function videoShowing() {
    var vids = document.querySelectorAll('video');
    for (var i = 0; i < vids.length; i++) {
      var r = vids[i].getBoundingClientRect();
      if (r.width < 100 || r.height < 100) continue;
      if (document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).indexOf(vids[i]) >= 0) return true;
    }
    return false;
  }

  // The song in a post's music_metadata, or null: none, no link, or silenced by Instagram.
  function songFrom(meta) {
    var info = meta && meta.music_info;
    var a = info && info.music_asset_info, c = (info && info.music_consumption_info) || {};
    if (!a) return null;
    var url = a.progressive_download_url || a.fast_start_progressive_download_url;
    if (c.should_mute_audio || !/^https:\/\/[^/?#]+\.(cdninstagram\.com|fbcdn\.net)\//.test(url || '')) {
      console.info('Likesgram: this post has a song, but Instagram gives no link to play it here.');
      return null;
    }
    var from = Number(c.audio_asset_start_time_in_ms);
    if (c.audio_asset_start_time_in_ms == null || !(from >= 0)) from = Number((a.highlight_start_times_in_ms || [])[0]) || 0;
    var length = Number(c.overlap_duration_in_ms) || 0;
    return { url: url, from: from / 1000, to: length > 0 ? (from + length) / 1000 : Infinity };
  }

  function setSong(meta) {
    songAsked = true;
    var s = songFrom(meta);
    if (!s || song) return;
    var audio = new Audio();
    audio.preload = 'none';
    audio.src = s.url;
    song = { audio: audio, from: s.from, to: s.to };
    function again() { audio.currentTime = song.from; }
    audio.addEventListener('loadedmetadata', function () { if (audio.currentTime < song.from) again(); });
    audio.addEventListener('timeupdate', function () { if (audio.currentTime >= song.to) again(); });
    audio.addEventListener('ended', function () {
      if (!active || audio.currentTime <= song.from) return;
      again();
      audio.play().catch(function () {});
    });
    audio.addEventListener('error', function () {
      console.info('Likesgram: the song on this post could not be loaded.');
      song = null;
      reportPlay();
    });
    audio.addEventListener('play', reportPlay);
    audio.addEventListener('pause', reportPlay);
    applyPlayback();
    reportPlay();
  }

  function mediaId(code) {
    var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var n = BigInt(0);
    for (var i = 0; i < code.length && i < 11; i++) n = n * BigInt(64) + BigInt(B64.indexOf(code[i]));
    return n.toString();
  }

  function askSong() {
    songTimer = 0;
    if (!active || songAsked || onSlide() || videoShowing()) return;
    songAsked = true;
    fetch('/api/v1/media/' + mediaId(OWN_CODE) + '/info/', {
      credentials: 'include',
      headers: { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest' }
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var it = j.items && j.items[0];
      if (it && it.music_metadata) setSong(it.music_metadata);
    }).catch(function (e) {
      console.info('Likesgram: could not check this post for a song: ' + ((e && e.message) || e));
    });
  }

  function songSound() {
    if (!song || !sound) return;
    song.audio.volume = sound.volume;
    song.audio.muted = sound.muted || sound.volume === 0;
  }

  function playSong() {
    songSound();
    // Refused (you haven't clicked anything yet): the viewer's play button starts it.
    song.audio.play().catch(reportPlay);
  }

  function updateSong() {
    if (feed) return;
    if (!active) {
      clearTimeout(songTimer);
      songTimer = 0;
      songStarted = false;
      if (song) song.audio.pause();
      return;
    }
    if (!song) {
      if (!songAsked && !songTimer && OWN_CODE && reported === 'ready' && !onSlide()) songTimer = setTimeout(askSong, SONG_WAIT_MS);
      return;
    }
    if (videoShowing()) {
      if (!song.audio.paused) { song.audio.pause(); songStarted = false; } // back to a photo: carry on
    } else if (!songStarted) {
      songStarted = true;
      if (song.audio.currentTime < song.from) song.audio.currentTime = song.from;
      playSong();
    }
  }

  // From the phone's slide: the post's song, a tap on a photo, and a carousel turned to another page.
  document.addEventListener('likesgram-song', function (e) { if (onSlide()) setSong(e.detail); });
  document.addEventListener('likesgram-tap', function () { if (onSlide() && song && !videoShowing()) togglePlay(); });
  // Leaving the phone app stops the song; coming back carries on with it.
  var songHeld = false;
  document.addEventListener('visibilitychange', function () {
    if (!onSlide() || !song) return;
    if (document.hidden) { songHeld = !song.audio.paused; song.audio.pause(); }
    else if (songHeld) { songHeld = false; if (active && !videoShowing()) playSong(); }
  });
  var turnTimer = 0;
  document.addEventListener('scroll', function () {
    if (!song || !active) return;
    clearTimeout(turnTimer);
    turnTimer = setTimeout(function () { applyPlayback(); reportPlay(); }, 120);
  }, { capture: true, passive: true });

  function togglePlay() {
    if (active && song && !videoShowing()) {
      songStarted = true;
      if (song.audio.paused) playSong(); else song.audio.pause();
      return;
    }
    var v = active ? largestVideo() : null;
    if (!v) return;
    autostarted.add(v);
    if (v.paused) v.play().catch(function () {});
    else v.pause();
  }

  // Tells the viewer whether the current post has a video (or a song) and whether it's paused.
  var sentPlay = '';
  function reportPlay() {
    if (!active) return;
    var v = song && !videoShowing() ? song.audio : largestVideo();
    var state = !v ? 'none' : v.paused ? 'paused' : 'playing';
    if (state === sentPlay) return;
    sentPlay = state;
    send('play', { state: state });
  }
  ['play', 'pause', 'ended'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (e.target && e.target.tagName === 'VIDEO') setTimeout(reportPlay, 0);
    }, true);
  });

  // Instagram starts videos by itself; stop that in posts that aren't on screen.
  document.addEventListener('play', function (e) {
    if (!e.target || e.target.tagName !== 'VIDEO') return;
    if (!active) { e.target.pause(); return; }
    applySound(e.target);
  }, true);
  // Instagram sets its own volume when a video loads; put ours back.
  document.addEventListener('loadedmetadata', function (e) {
    if (e.target && e.target.tagName === 'VIDEO') applySound(e.target);
  }, true);

  window.addEventListener('message', function (e) {
    if (e.origin !== viewerOrigin || e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d.likesgram !== 'string') return;
    if (d.likesgram === 'activate') {
      if (!active) autostarted = new WeakSet(); // newly current: start its video again
      if (!active && song) song.audio.currentTime = song.from;
      active = true;
      sentPlay = '';
      applyPlayback();
      setTimeout(reportPlay, 0);
    } else if (d.likesgram === 'deactivate') { active = false; applyPlayback(); }
    else if (d.likesgram === 'toggle') togglePlay();
    else if (d.likesgram === 'step') { if (feed) stepFeed(d.dir > 0 ? 1 : -1); }
    else if (d.likesgram === 'describe') describe();
    else if (d.likesgram === 'layout') setFit(!!d.fit, !!d.fill, d.panel);
    else if (d.likesgram === 'sound' && typeof d.volume === 'number') {
      sound = { volume: Math.max(0, Math.min(1, d.volume)), muted: !!d.muted };
      songSound();
      document.querySelectorAll('video').forEach(function (v) {
        // You changed the sound in Likesgram: that wins, and the give-up counter starts over.
        autoplayMuted.delete(v);
        corrections.delete(v);
        applySound(v, true);
      });
    }
  });

  // Instagram renders after load and swaps elements around, so keep checking as the page changes.
  var pending = false;
  new MutationObserver(function () {
    if (pending) return;
    pending = true;
    setTimeout(function () {
      pending = false;
      checkStatus();
      applyPlayback();
      reportPlay();
      isolate(); // Instagram may re-render the card; pin the new one
    }, 250);
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('load', checkStatus);

  // ---------- pass navigation back to the viewer ----------

  var NAV_KEYS = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'j', 'k'];

  // The Reels feed: one reel up or down, by scrolling the list the reels are in.
  function stepFeed(dir) {
    for (var p = largestVideo(); p; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight * 1.5 && p.clientHeight > window.innerHeight / 2 && /auto|scroll/.test(getComputedStyle(p).overflowY)) {
        p.scrollBy({ top: dir * p.clientHeight, behavior: 'smooth' });
        return;
      }
    }
  }

  // Links out of the feed (a profile, a tag, a song) open outside, so the feed keeps its place and
  // Back always leads to your likes.
  if (feed) window.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || a.origin !== location.origin) return;
    if (/^\/reels?\/([^/]+\/?)?$/.test(a.pathname)) return;
    e.preventDefault();
    e.stopPropagation();
    send('open', { url: a.href });
  }, true);

  window.addEventListener('keydown', function (e) {
    var t = e.target;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (feed && ['Escape', 'b', 'p', 'm'].indexOf(e.key) >= 0) {
      if (document.querySelector('[role="dialog"]')) return; // Instagram's (share, "Liked by"): its own keys
    } else if (NAV_KEYS.indexOf(e.key) < 0) return;
    e.preventDefault();
    e.stopPropagation();
    send('key', { key: e.key });
  }, true);

  // Can this element, or anything around it, still scroll in this direction?
  function canScroll(el, dir) {
    for (; el && el !== document; el = el.parentNode) {
      if (el.nodeType !== 1) continue;
      var isRoot = el === document.scrollingElement;
      if (isRoot && fitStyle) continue; // the page itself is held still in fit mode
      var oy = isRoot ? 'auto' : getComputedStyle(el).overflowY;
      if (!/(auto|scroll)/.test(oy) || el.scrollHeight <= el.clientHeight + 1) continue;
      if (dir > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      if (dir < 0 && el.scrollTop > 0) return true;
    }
    return false;
  }

  var wheelLockUntil = 0;
  window.addEventListener('wheel', function (e) {
    if (feed) return;
    if (Math.abs(e.deltaY) < 20 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    var dir = e.deltaY > 0 ? 1 : -1;
    if (canScroll(e.target, dir) || canScroll(document.scrollingElement, dir)) return;
    var now = Date.now();
    if (now < wheelLockUntil) return;
    wheelLockUntil = now + 700;
    send('wheel', { dir: dir });
  }, { passive: true });
})();
