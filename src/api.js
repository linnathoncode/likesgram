/*
 * Talks to bridge.js in a hidden instagram.com frame to fetch pages of your liked posts.
 */
(function () {
  'use strict';

  var IG = 'https://www.instagram.com';
  var F = window.LikesFeed;
  var frame = null;
  var ready = null;
  var pending = new Map();
  var seq = 0;

  function fromBridge(e) {
    return frame && e.source === frame.contentWindow && e.origin === IG && e.data && typeof e.data === 'object';
  }

  // Loads the hidden instagram.com frame that bridge.js runs in. Each load uses a unique address:
  // a cached copy of the page would come with Instagram's "don't frame me" header, which the
  // tab's rule only removes from fresh responses, and the frame would stay blank. If the bridge
  // still doesn't answer, the frame is reloaded a few times before giving up.
  var ATTEMPTS = 3, ATTEMPT_MS = 8000;

  function loadBridge() {
    return new Promise(function (resolve, reject) {
      if (frame) frame.remove();
      frame = document.createElement('iframe');
      frame.hidden = true;
      frame.src = IG + '/robots.txt?likesgram-bridge=' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      var timer = setTimeout(function () {
        window.removeEventListener('message', onReady);
        reject(new Error('no answer'));
      }, ATTEMPT_MS);
      function onReady(e) {
        if (!fromBridge(e) || e.data.likesgram !== 'bridge-ready') return;
        clearTimeout(timer);
        window.removeEventListener('message', onReady);
        resolve();
      }
      window.addEventListener('message', onReady);
      document.body.appendChild(frame);
    });
  }

  function connect() {
    if (ready) return ready;
    ready = (async function () {
      for (var attempt = 1; attempt <= ATTEMPTS; attempt++) {
        try {
          await loadBridge();
          return;
        } catch (e) {
          console.warn('Likesgram: instagram.com helper frame didn’t answer (attempt ' + attempt + ' of ' + ATTEMPTS + ')');
        }
      }
      if (frame) frame.remove();
      frame = null;
      ready = null;
      throw new Error('Couldn’t reach instagram.com. Check your connection, then retry.');
    })();
    return ready;
  }

  window.addEventListener('message', function (e) {
    if (!fromBridge(e) || e.data.likesgram !== 'response') return;
    var p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    clearTimeout(p.timer);
    p.resolve(e.data);
  });

  async function ask(next, fresh, range) {
    await connect();
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      var timer = setTimeout(function () {
        pending.delete(id);
        reject(new Error('Instagram took too long to answer. Retry in a moment.'));
      }, 40000);
      pending.set(id, { resolve: resolve, timer: timer });
      frame.contentWindow.postMessage({ likesgram: 'liked', id: id, next: next || null, fresh: !!fresh, range: range || null }, IG);
    });
  }

  function loginError() {
    var err = new Error('Log in to Instagram in this browser, then retry.');
    err.login = true;
    return err;
  }

  // One page of liked posts. `next` is the next-page request from the previous page (null for the
  // first). `range` ({ start, end } in unix seconds, -1 for open) limits the first page, and so the
  // pages after it, to posts liked in those dates.
  async function likedPage(next, range) {
    var page = null, problem = null, status = 0;
    for (var attempt = 0; attempt < 2 && !page; attempt++) {
      // A second attempt re-reads the request tokens, in case they expired.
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
      throw new Error('Instagram’s Likes screen answered, but Likesgram found no posts in it. Its format may have changed. Open the console (F12) for details.');
    }
    return { items: page.items, next: page.next, more: !!page.next };
  }

  window.LikesApi = { likedPage: likedPage };
})();
