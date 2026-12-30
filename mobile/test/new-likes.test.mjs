// Tests for checking for new likes (src/app.js): one spinner per check however many pages it
// reads, and what happens after a long time away. Also the grid's and feed's pages ("Load more"). Run from mobile/: npm test (or node --test).
//
// They run the real index.html and src/ files in jsdom against a fake Likes screen (pages of 12,
// newest first) and a saved list in a fake chrome.storage. Timings are shortened. jsdom isn't a
// dependency of the app: install it once with `npm install --no-save jsdom` to run these;
// without it they're skipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = await import('jsdom')); } catch (e) { /* skipped below */ }
const REPO = process.env.LIKESGRAM_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const skip = JSDOM ? false : 'jsdom is not installed (npm install --no-save jsdom)';

// Runs Likesgram's real index.html + src/*.js in jsdom against a fake Likes screen.

const PAGE = 12;
function makeIds(prefix, n) { return Array.from({ length: n }, (_, i) => prefix + i); }
const item = (id) => ({ id, url: 'https://www.instagram.com/p/' + id + '/', kind: 'reel', thumb: 'https://x/' + id + '.jpg', user: { name: 'u' } });

async function run(repo, { list, store, sentinelNear = true, failOn = null, tailFail = null, freshThumbs = null, gap = 15, badCursor = null, ahead = false, quickGap = Math.min(gap, 20), local = null, log = false, before = null }) {
  const vc = new VirtualConsole();
  if (log) vc.sendTo(console, { omitJSDOMErrors: true });
  vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) console.error('jsdomError', e.message); });
  let html = readFileSync(join(repo, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'chrome-extension://abc/index.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  const fetches = [];
  let calls = 0, closed = false;
  // jsdom has no localStorage at an extension's address: `local` stands in for it.
  if (local) Object.defineProperty(w, 'localStorage', { configurable: true, value: { getItem: (k) => (k in local ? local[k] : null), setItem: (k, v) => { local[k] = String(v); } } });
  w.scrollTo = w.scrollBy = () => {};
  w.Element.prototype.scrollIntoView = function () {};
  w.IntersectionObserver = class { constructor() {} observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = class { constructor() {} observe() {} unobserve() {} disconnect() {} };
  w.chrome = {
    runtime: { id: 'abc' },
    tabs: { getCurrent: async () => ({ id: 5 }) },
    declarativeNetRequest: { getSessionRules: async () => [], updateSessionRules: async () => {} },
    cookies: { get: async () => ({ value: '42' }), getAll: async () => [], onChanged: { addListener() {} } },
    storage: { local: {
      get: async (k) => (store[k] !== undefined ? { [k]: JSON.parse(store[k]) } : {}),
      set: async (o) => { for (const k in o) store[k] = JSON.stringify(o[k]); }
    } }
  };
  w.LikesApi = {
    likedPage: (next) => new Promise((res, rej) => setTimeout(() => {
      if (closed) return; // the window is gone: never answer
      calls++;
      const off = next ? (next.cursor ? Number(next.cursor) : next.off) : 0;
      fetches.push(off);
      if (tailFail && next && next.tail && tailFail(calls)) { rej(tailFail(calls)); return; }
      if (badCursor && next && badCursor(off)) { rej(Object.assign(new Error('fake refusal'), { refused: true })); return; }
      if (failOn && failOn(calls)) { rej(new Error('fake failure')); return; }
      const ids = list().slice(off, off + PAGE);
      const more = off + PAGE < list().length;
      res({ items: ids.map(freshThumbs || item), next: more ? { off: off + PAGE, cursor: String(off + PAGE) } : null, more });
    }, 5))
  };
  let app = readFileSync(join(repo, 'src/app.js'), 'utf8')
    .replace('var LOAD_GAP_MS = 1500;', 'var LOAD_GAP_MS = ' + gap + ';')
    .replace('var AHEAD_TILES = 60;', 'var AHEAD_TILES = ' + (ahead ? 60 : -1e9) + ';')
    .replace('var QUICK_GAP_MS = 300;', 'var QUICK_GAP_MS = ' + quickGap + ';')
    .replace('var CHECKING_MIN_MS = 1000;', 'var CHECKING_MIN_MS = 10;')
    .replace('var NOTICE_MS = 5000;', 'var NOTICE_MS = 40;');
  for (const f of ['src/dates.js', 'src/cache.js']) w.eval(readFileSync(join(repo, f), 'utf8'));
  const sentinel = w.document.getElementById('sentinel');
  const near = { v: sentinelNear };
  sentinel.getBoundingClientRect = () => ({ top: near.v ? 0 : 1e7, bottom: 0 });

  // Count how many times the checking pill appears with its spinner (= the animation starts).
  const box = w.document.getElementById('checking');
  const spin = w.document.getElementById('checking-spin');
  let shows = 0, wasShowingSpin = false;
  const ids = () => Array.from(w.document.querySelectorAll('#grid .tile')).map((a) => a._item.id);
  const prefixViolations = [];
  const watch = () => {
    const showingSpin = !box.hidden && !spin.hidden;
    if (showingSpin && !wasShowingSpin) shows++;
    wasShowingSpin = showingSpin;
  };
  new w.MutationObserver(watch).observe(box, { attributes: true, subtree: true });
  new w.MutationObserver(() => {
    const g = ids(), L = list();
    if (!g.length || g[0] !== L[0]) return; // the saved list, shown before the check
    for (let k = 0; k < g.length; k++) if (g[k] !== L[k]) { prefixViolations.push({ at: k, got: g[k], want: L[k], len: g.length }); break; }
  }).observe(w.document.getElementById('grid'), { childList: true });
  if (before) before(w);
  w.eval(app);
  return {
    w, ids, near, fetches,
    get shows() { return shows; },
    prefixViolations,
    text: () => box.hidden ? '' : w.document.getElementById('checking-text').textContent,
    count: () => w.document.getElementById('count').textContent,
    click: (id) => w.document.getElementById(id).click(),
    // Taps the grid's "Load more" if it's there.
    more: () => { const b = w.document.getElementById('show-more'); if (b) b.click(); return !!b; },
    // Taps the viewer's "Load more" (on its last post) if it's there.
    viewerMore: () => { const b = w.document.getElementById('viewer-more'); if (b && !w.document.getElementById('viewer-status').hidden) b.click(); return !!b; },
    slides: () => w.document.querySelectorAll('#reel .slide').length,
    retry: () => { const b = w.document.querySelector('#status .link-btn'); if (b) b.click(); return !!b; },
    hide: () => w.dispatchEvent(new w.Event('pagehide')),
    close: () => { closed = true; w.close(); }
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return true; await sleep(10); }
  return false;
}
function seed(store, ids, extra = {}) {
  store['likesgram:likes:v1:42'] = JSON.stringify({ items: ids.map(item), tailReq: null, more: true, checkedAt: 1, savedAt: 1, ...extra });
}


test('24 new likes over 100 saved: one animation, all new reels shown', { skip }, async () => {
  const L = makeIds('new', 24).concat(makeIds('old', 100));
  const store = {}; seed(store, L.slice(24));
  const a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  assert.equal(a.text(), '24 new likes');
  assert.equal(a.shows, 1, 'spinner appeared ' + a.shows + ' times');
  assert.deepEqual(a.ids(), L);
  assert.deepEqual(a.prefixViolations, []);
  a.close();
});

test('refresh button: one animation per refresh too', { skip }, async () => {
  let L = makeIds('old', 100);
  const store = {}; seed(store, L);
  const a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(100);
  const before = a.shows;
  L = makeIds('fresh', 30).concat(L);
  a.click('refresh');
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  assert.equal(a.text(), '30 new likes');
  assert.equal(a.shows - before, 1);
  assert.deepEqual(a.ids(), L);
  a.close();
});

test('long time away (200 new): check stops at 5 pages, rest loads in order as you scroll', { skip }, async () => {
  const L = makeIds('new', 200).concat(makeIds('old', 100));
  const store = {}; seed(store, L.slice(200));
  const a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  assert.equal(a.text(), '60+ new likes');
  assert.equal(a.shows, 1);
  assert.deepEqual(a.ids(), L.slice(0, 60), 'only the new likes read so far are shown');
  assert.equal(a.fetches.length, 5);
  assert.match(a.count(), /^60\+ liked/);
  // Scroll to the bottom: the rest loads as a normal "load more", appended in order.
  // In a browser the end of the grid coming near starts the next load (an IntersectionObserver,
  // not run here); here "Load more" starts the first and the end of the grid stays near.
  a.near.v = true; a.click('side-more');
  await until(() => { a.more(); return a.ids().length === L.length; });
  assert.deepEqual(a.ids(), L);
  assert.deepEqual(a.prefixViolations, []);
  a.close();
});

test('gap survives a restart, and a second long gap above it', { skip }, async () => {
  let L = makeIds('new', 200).concat(makeIds('old', 100));
  const store = {}; seed(store, L.slice(200));
  let a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  a.hide(); await sleep(50); a.close();
  const saved = JSON.parse(store['likesgram:likes:v1:42']);
  assert.equal(saved.gapId, 'old0');
  assert.equal(saved.items.length, 160);
  // Away again: 100 more new likes.
  L = makeIds('newer', 100).concat(L);
  a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  assert.equal(a.text(), '60+ new likes');
  assert.deepEqual(a.ids(), L.slice(0, 60));
  a.near.v = true; a.click('side-more');
  await until(() => { a.more(); return a.ids().length === L.length; }, 15000);
  assert.deepEqual(a.ids(), L);
  assert.deepEqual(a.prefixViolations, []);
  a.close();
});

test('restart with a gap and few new likes: shows above the gap, then fills it', { skip }, async () => {
  let L = makeIds('new', 200).concat(makeIds('old', 100));
  const store = {}; seed(store, L.slice(200));
  let a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  a.hide(); await sleep(50); a.close();
  L = makeIds('newer', 5).concat(L);
  a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  assert.equal(a.text(), '5 new likes');
  assert.equal(a.shows, 1);
  assert.deepEqual(a.ids(), L.slice(0, 65));
  a.near.v = true; a.click('side-more');
  await until(() => { a.more(); return a.ids().length === L.length; }, 15000);
  assert.deepEqual(a.ids(), L);
  assert.deepEqual(a.prefixViolations, []);
  a.close();
});

test('Instagram fails mid-check: what was read shows, retry carries on in order', { skip }, async () => {
  const L = makeIds('new', 40).concat(makeIds('old', 100));
  const store = {}; seed(store, L.slice(40));
  const a = await run(REPO, { list: () => L, store, sentinelNear: false, failOn: (n) => n === 3 });
  await until(() => a.retry !== null && a.w.document.querySelector('#status .link-btn'));
  assert.deepEqual(a.ids(), L.slice(0, 24));
  a.near.v = true; assert.ok(a.retry());
  await until(() => { a.more(); return a.ids().length === L.length; });
  assert.deepEqual(a.ids(), L);
  assert.deepEqual(a.prefixViolations, []);
  a.close();
});

test('closed in the middle of a check: next visit does not hide the missing likes', { skip }, async () => {
  let L = makeIds('new', 40).concat(makeIds('old', 100));
  const store = {}; seed(store, L.slice(40));
  let a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => a.fetches.length >= 2);
  a.hide(); await sleep(30); a.close();
  assert.equal(a.fetches.length < 4, true, 'closed before the check met the saved list');
  assert.equal(JSON.parse(store['likesgram:likes:v1:42']).gapId, 'old0');
  a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => a.text() === '' && a.fetches.length >= 1);
  const g = a.ids();
  assert.ok(g.length >= 24 && g.length < L.length);
  assert.deepEqual(g, L.slice(0, g.length), 'the saved list below the gap waits until the walk gets there');
  a.near.v = true; a.click('side-more');
  await until(() => { a.more(); return a.ids().length === L.length; });
  assert.deepEqual(a.ids(), L);
  a.close();
});

test('a long saved list shows 120 at first, then 60 more per tap', { skip }, async () => {
  const L = makeIds('old', 300);
  const store = {}; seed(store, L);
  const a = await run(REPO, { list: () => L, store, sentinelNear: true });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(100);
  assert.equal(a.ids().length, 120);
  assert.equal(a.fetches.length, 1, 'only the check: no fetching while saved posts wait');
  assert.ok(a.more());
  assert.equal(a.ids().length, 180);
  assert.ok(a.more()); assert.ok(a.more());
  assert.equal(a.ids().length, 300);
  assert.deepEqual(a.ids(), L);
  assert.equal(a.fetches.length, 1, 'showing saved posts fetched nothing');
  a.close();
});

test('past the saved list, each tap reads one page from Instagram, and scrolling reads none', { skip }, async () => {
  const L = makeIds('old', 200);
  const store = {}; seed(store, L.slice(0, 130), { tailReq: { off: 130 } });
  const a = await run(REPO, { list: () => L, store, sentinelNear: true });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(100);
  assert.equal(a.fetches.length, 1, 'only the check');
  assert.ok(a.more());
  assert.equal(a.ids().length, 130, 'the last 10 saved posts, no fetch');
  assert.equal(a.fetches.length, 1);
  await sleep(200);
  assert.equal(a.fetches.length, 1, 'the end of the grid coming near loads nothing');
  assert.ok(a.more());
  await until(() => a.ids().length > 130);
  await sleep(100);
  assert.equal(a.fetches.length, 2, 'one page per tap');
  assert.equal(a.ids().length, 142);
  assert.deepEqual(a.ids(), L.slice(0, 142));
  a.close();
});

test('new likes on top add to the first page instead of pushing saved posts off it', { skip }, async () => {
  const L = makeIds('new', 24).concat(makeIds('old', 300));
  const store = {}; seed(store, L.slice(24));
  const a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => /^\d[\d,+]* new like/.test(a.text()));
  assert.deepEqual(a.ids(), L.slice(0, 144));
  a.close();
});

test('the feed stops at the end of the page and shows Load more on its last post', { skip }, async () => {
  const L = makeIds('old', 300);
  const store = {}; seed(store, L.slice(0, 180), { tailReq: { off: 180 } });
  const a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  assert.equal(a.slides(), 120);
  const tiles = () => a.w.document.querySelectorAll('#grid .tile');
  tiles()[117].click();
  assert.equal(a.slides(), 120, 'nothing added by itself near the end');
  assert.equal(a.viewerMore(), false, 'no button before the last post');
  tiles()[119].click();
  assert.ok(a.viewerMore(), 'Load more on the last post');
  assert.equal(a.slides(), 180, '60 more from the saved list');
  assert.equal(a.fetches.length, 1);
  tiles()[179].click();
  await sleep(100);
  assert.equal(a.fetches.length, 1, 'no fetch by itself at the end of the saved list');
  assert.ok(a.viewerMore());
  await until(() => a.slides() > 180);
  await sleep(100);
  assert.equal(a.slides(), 192, 'one page from Instagram');
  assert.equal(a.fetches.length, 2);
  a.close();
});

test('a tab switch starts again at the first page', { skip }, async () => {
  const L = makeIds('old', 300);
  const store = {}; seed(store, L);
  const a = await run(REPO, { list: () => L, store, sentinelNear: false });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  a.more(); a.more();
  assert.equal(a.ids().length, 240);
  a.w.document.querySelector('.tab[data-tab="posts"]').click();
  a.w.document.querySelector('.tab[data-tab="all"]').click();
  assert.equal(a.ids().length, 120);
  a.close();
});

// Thumbnail links that have expired (or not), as in Instagram's oe= parameter.
const withExpiry = (seconds) => (id) => ({ ...item(id), thumb: 'https://x/' + id + '.jpg?oe=' + Math.floor(Date.now() / 1000 + seconds).toString(16).padStart(8, '0') });
const expired = withExpiry(-86400), fresh = withExpiry(86400);
const refused = () => Object.assign(new Error('fake refusal'), { refused: true });
const status = (a) => a.w.document.getElementById('status').textContent;
const stale = (a) => a.w.document.querySelectorAll('#grid .stale').length;

test('Load more while expired thumbnails refresh: the tap is read next, then the refresh goes on', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seed(store, L.slice(0, 120), { items: L.slice(0, 120).map(expired), tailReq: { off: 120, tail: 1 } });
  const a = await run(REPO, { list: () => L, store, sentinelNear: true, freshThumbs: fresh });
  await until(() => /Refreshing/.test(a.text()));
  assert.ok(stale(a) > 60, 'the refresh has a long way to go');
  const before = a.fetches.length;
  assert.ok(a.more(), 'the button is there during the refresh');
  assert.match(status(a), /Loading more/, 'the tap shows at once');
  a.w.dispatchEvent(new a.w.Event('scroll'));  // scrolling must not put the refresh back in front
  await until(() => a.ids().length > 120);
  assert.deepEqual(a.ids(), L.slice(0, 132));
  assert.equal(a.fetches[a.fetches.length - 1], 120);
  assert.ok(a.fetches.length - before <= 2, 'at most the page already being read came first');
  assert.ok(await until(() => stale(a) === 0), 'the refresh finishes afterwards');
  assert.equal(a.ids().length, 132, 'and loads nothing else');
  a.close();
});

test('scrolling between a tap and its request does not lose the tap', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seed(store, L.slice(0, 120), { items: L.slice(0, 120).map(expired), tailReq: { off: 120, tail: 1 } });
  const a = await run(REPO, { list: () => L, store, sentinelNear: true, freshThumbs: fresh, gap: 100 });
  await until(() => a.fetches.length >= 2);
  await sleep(20);  // between two pages of the refresh
  a.more();
  for (let k = 0; k < 10; k++) { a.w.dispatchEvent(new a.w.Event('scroll')); await sleep(5); }
  await until(() => a.fetches.length >= 3);
  assert.equal(a.fetches[2], 120, 'the tap is next, not the refresh');
  assert.ok(await until(() => a.ids().length === 132));
  a.close();
});

test('Instagram refuses the saved place: one tap walks down to older likes, showing how far', { skip }, async () => {
  const L = makeIds('old', 200);
  const store = {}; seed(store, L.slice(0, 100), { tailReq: { off: 100, tail: 1 } });
  const a = await run(REPO, { list: () => L, store, sentinelNear: true, tailFail: refused });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  assert.ok(a.more());
  assert.ok(await until(() => /Finding your place: \d+ of 100 likes/.test(status(a))));
  assert.equal(a.text(), '', 'not shown as a check for new likes');
  assert.ok(await until(() => a.ids().length > 100), 'one tap gets there');
  assert.deepEqual(a.ids(), L.slice(0, 108));
  await sleep(100);
  const n = a.fetches.length;
  assert.ok(a.more());
  await until(() => a.ids().length > 108);
  assert.equal(a.fetches.length, n + 1, 'the next tap reads one page again');
  a.close();
});

test('Stop pauses the walk; the next tap carries on from there', { skip }, async () => {
  const L = makeIds('old', 300);
  const store = {}; seed(store, L.slice(0, 120), { tailReq: { off: 120, tail: 1 } });
  const a = await run(REPO, { list: () => L, store, sentinelNear: true, tailFail: refused });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  a.more();
  await until(() => /Finding your place: (2|3)\d of/.test(status(a)));
  a.w.document.querySelector('#status .link-btn').click();
  await sleep(150);
  const n = a.fetches.length, at = a.fetches[n - 1];
  await sleep(150);
  assert.equal(a.fetches.length, n, 'nothing read after Stop');
  assert.equal(a.ids().length, 120);
  assert.ok(a.more());
  assert.ok(await until(() => a.ids().length > 120));
  assert.equal(a.fetches[n], at + 12, 'carried on, not started again');
  a.close();
});

test('a lost connection keeps the saved place, and Retry finishes the tap', { skip }, async () => {
  const L = makeIds('old', 300);
  const store = {}; seed(store, L.slice(0, 120), { tailReq: { off: 120, tail: 1 } });
  let down = true;
  const a = await run(REPO, { list: () => L, store, sentinelNear: true, tailFail: () => down && new Error('no connection') });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  a.more();
  assert.ok(await until(() => a.w.document.querySelector('#status .link-btn')));
  assert.match(status(a), /no connection/);
  down = false;
  assert.ok(a.retry());
  assert.ok(await until(() => a.ids().length === 132));
  assert.deepEqual(a.fetches, [0, 120, 120], 'straight back to the saved place');
  a.close();
});

// Saved likes: the first `ok` still have working thumbnails, the rest expired. With cursors, every
// 12th post has its page's one, as a list read by this version has.
const seedStale = (store, L, ok, cursors) => seed(store, L, {
  items: L.map((id, k) => ({ ...(k < ok ? fresh : expired)(id), ...(cursors && k && k % 12 === 0 ? { cur: String(k) } : {}) })),
  tailReq: { off: L.length, cursor: String(L.length) }
});

test('expired thumbnails far down are read directly, not by walking from the top', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 180), 161, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(100);
  assert.deepEqual(a.fetches, [0], 'nothing to refresh on the first page');
  a.more();
  assert.equal(stale(a), 19);
  a.w.dispatchEvent(new a.w.Event('scroll'));
  assert.ok(await until(() => stale(a) === 0));
  await sleep(150);
  assert.deepEqual(a.fetches, [0, 156, 168], 'only the pages with blank thumbnails, then it stops');
  assert.deepEqual(a.ids(), L.slice(0, 180));
  a.close();
});

test('a list saved without cursors is walked once; the next visit goes straight there', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 180), 161, false);
  let a = await run(REPO, { list: () => L, store, freshThumbs: fresh });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(50);
  a.more(); a.w.dispatchEvent(new a.w.Event('scroll'));
  assert.ok(await until(() => stale(a) === 0));
  await sleep(50); a.hide(); await sleep(50); a.close();
  const saved = JSON.parse(store['likesgram:likes:v1:42']);
  assert.equal(saved.items[168].cur, '168');
  // Days later the links have expired again.
  saved.items.forEach((it, k) => { if (k >= 161) it.thumb = expired(it.id).thumb; });
  store['likesgram:likes:v1:42'] = JSON.stringify(saved);
  a = await run(REPO, { list: () => L, store, freshThumbs: fresh });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(50);
  a.more(); a.w.dispatchEvent(new a.w.Event('scroll'));
  assert.ok(await until(() => stale(a) === 0));
  assert.deepEqual(a.fetches, [0, 156, 168]);
  a.close();
});

test('new likes and unlikes since: cursors still find the right posts, and unliked ones go', { skip }, async () => {
  const old = makeIds('old', 180);
  const store = {}; seedStale(store, old, 120, true);
  // The saved cursors are 10 posts off now. Instagram's point at a post, so this is harsher.
  const L = makeIds('new', 12).concat(old.filter((id) => id !== 'old130' && id !== 'old171'));
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh });
  await until(() => /12 new likes/.test(a.text()));
  await until(() => a.text() === '');
  while (a.more() && a.ids().length < 180) await sleep(20);
  a.w.dispatchEvent(new a.w.Event('scroll'));
  assert.ok(await until(() => stale(a) === 0));
  assert.deepEqual(a.ids().filter((id) => !L.includes(id)), [], 'unliked posts are gone');
  assert.deepEqual(a.ids(), L.slice(0, a.ids().length), 'order kept, none missing or twice');
  a.close();
});

test('a cursor Instagram refuses: an earlier one is used', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 180), 161, true);
  let refusals = 0;
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, badCursor: (off) => off === 156 && !refusals++ });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(50);
  a.more(); a.w.dispatchEvent(new a.w.Event('scroll'));
  assert.ok(await until(() => stale(a) === 0));
  assert.deepEqual(a.fetches, [0, 156, 144, 156, 168]);
  assert.equal(a.w.document.querySelector('#status .link-btn'), null, 'no error shown');
  a.close();
});

test('thumbnails Instagram has no working link for are asked for once, not over and over', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 120), 108, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: (id) => (Number(id.slice(3)) >= 108 ? expired : fresh)(id) });
  await until(() => a.fetches.length >= 2);
  await sleep(300);
  const n = a.fetches.length;
  assert.deepEqual(a.fetches, [0, 108], 'the page is read once');
  await sleep(300);
  assert.equal(a.fetches.length, n, 'then it stops');
  a.close();
});

// The pause between pages (gap) is longer here than the spinner's shortest time, as in the app.
test('a batch with blank thumbnails: one animation for all its pages, filling in page by page', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 180), 120, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, gap: 80 });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(100);
  const before = a.shows, button = a.w.document.getElementById('refresh');
  a.more(); a.w.dispatchEvent(new a.w.Event('scroll'));
  assert.equal(stale(a), 60);
  await until(() => stale(a) < 60);
  assert.equal(stale(a), 48, 'the first page shows without waiting for the rest');
  let enabled = 0;
  await until(() => { if (stale(a) && !button.disabled) enabled++; return stale(a) === 0; });
  await until(() => a.text() === '');
  assert.equal(a.fetches.length, 6, 'five pages of thumbnails');
  assert.equal(a.shows - before, 1, 'spinner appeared ' + (a.shows - before) + ' times');
  assert.equal(enabled, 0, 'the refresh button does not blink');
  assert.equal(button.disabled, false, 'and is back afterwards');
  a.close();
});

test('blank thumbnails scrolled away between pages: the spinner goes', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 180), 120, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, gap: 80, quickGap: 80 });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  await sleep(100);
  a.more(); a.w.dispatchEvent(new a.w.Event('scroll'));
  await until(() => stale(a) === 48);
  await sleep(20);
  assert.match(a.text(), /Refreshing/, 'still up during the pause');
  // Every tile is now far above the screen.
  a.w.Element.prototype.getBoundingClientRect = () => ({ top: -1e6, bottom: -1e6 });
  a.w.document.querySelectorAll('#grid .tile').forEach((t, k) => { if (k >= 120) t._item.thumb = fresh(t._item.id).thumb; });
  assert.ok(await until(() => a.text() === '', 1000));
  assert.equal(a.fetches.length, 2, 'and nothing more is read');
  assert.equal(a.w.document.getElementById('refresh').disabled, false);
  a.close();
});

test('near the end of the grid, the next batch gets its thumbnails before the tap, without a spinner', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 300), 120, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, ahead: true });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  const before = a.shows;
  assert.ok(await until(() => a.fetches.length === 6));
  await sleep(150);
  assert.deepEqual(a.fetches, [0, 120, 132, 144, 156, 168], 'the next 60 only');
  assert.equal(a.shows, before, 'no spinner');
  assert.equal(a.ids().length, 120, 'nothing shown early');
  a.more();
  assert.equal(a.ids().length, 180);
  assert.equal(stale(a), 0, 'no blank thumbnails after the tap');
  a.close();
});

test('a tap in the middle of reading ahead: the screen comes first, quickly, without a scroll', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 300), 120, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, ahead: true, gap: 300 });
  await until(() => a.fetches.length === 2);
  const t = Date.now();
  a.more();
  assert.ok(stale(a) > 0);
  assert.ok(await until(() => stale(a) === 0));
  assert.ok(Date.now() - t < 900, 'took ' + (Date.now() - t) + ' ms, four pages at the slow pace take 1200');
  assert.deepEqual(a.fetches.slice(0, 6), [0, 120, 132, 144, 156, 168]);
  a.close();
});

test('reading ahead fails: no error shown, and it does not keep trying', { skip }, async () => {
  const L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 300), 120, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, ahead: true, failOn: (n) => n === 2 });
  await until(() => a.fetches.length === 2);
  await sleep(150);
  assert.equal(a.fetches.length, 2);
  assert.equal(a.w.document.querySelector('#status .link-btn'), null);
  a.more();
  assert.ok(await until(() => stale(a) === 0), 'the tap still refreshes them');
  a.close();
});

test('the refresh button works while reading ahead', { skip }, async () => {
  let L = makeIds('old', 400);
  const store = {}; seedStale(store, L.slice(0, 300), 120, true);
  const a = await run(REPO, { list: () => L, store, freshThumbs: fresh, ahead: true, gap: 60 });
  await until(() => a.fetches.length === 2);
  L = makeIds('new', 3).concat(L);
  await sleep(61);  // a page is being read, or about to be
  a.click('refresh');
  assert.ok(await until(() => a.text() === '3 new likes'));
  assert.deepEqual(a.ids().slice(0, 4), ['new0', 'new1', 'new2', 'old0']);
  assert.ok(await until(() => !a.w.document.getElementById('refresh').disabled));
  a.close();
});

test('the comments button (and c) switches, tells the open posts, and is remembered', { skip }, async () => {
  const L = makeIds('old', 30);
  const store = {}, local = {}; seed(store, L);
  let a = await run(REPO, { list: () => L, store, local });
  await until(() => a.fetches.length >= 1 && a.text() === '');
  let b = a.w.document.getElementById('panel-btn');
  assert.match(b.title, /^Hide comments/);
  const told = [];
  const post = { postMessage: (m) => told.push(m) };
  Object.defineProperty(a.w.HTMLIFrameElement.prototype, 'contentWindow', { get: () => post });
  a.w.document.querySelectorAll('#grid .tile')[0].click();
  assert.ok(await until(() => a.w.document.querySelector('#reel iframe')));
  b.click();
  assert.match(b.title, /^Show comments/);
  assert.equal(told.filter((m) => m.likesgram === 'layout').pop().panel, false);
  a.w.document.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'c', bubbles: true }));
  assert.match(b.title, /^Hide comments/);
  assert.equal(told.filter((m) => m.likesgram === 'layout').pop().panel, true);
  b.click();
  a.close();
  a = await run(REPO, { list: () => L, store, local });
  b = a.w.document.getElementById('panel-btn');
  assert.match(b.title, /^Show comments/, 'still hidden the next time');
  a.close();
});

test('branching off opens the Reels feed on that reel, and Back returns to the same post', { skip }, async () => {
  const L = makeIds('a', 30), store = {};
  const a = await run(REPO, { list: () => L, store });
  const d = a.w.document, $ = (id) => d.getElementById(id);
  await until(() => a.fetches.length >= 1 && d.querySelectorAll('#grid .tile').length > 3);
  const told = [];
  const feed = { postMessage: (m) => told.push(m) }, post = { postMessage: () => {} };
  Object.defineProperty(a.w.HTMLIFrameElement.prototype, 'contentWindow', { get() { return this.name === 'likesgram-reels' ? feed : post; } });
  const say = (data) => a.w.dispatchEvent(new a.w.MessageEvent('message', { origin: 'https://www.instagram.com', source: feed, data }));
  const key = (k) => d.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: k, bubbles: true }));
  d.querySelectorAll('#grid .tile')[2].click();
  const count = $('vcount').textContent;
  assert.match(count, /^3 /);
  assert.equal($('branch-btn').hidden, false);

  $('branch-btn').click();
  assert.equal(d.querySelector('#branch iframe').src, 'https://www.instagram.com/reels/a2/');
  assert.equal($('branch-btn').hidden, true);
  say({ likesgram: 'ready' });
  assert.ok(told.some((m) => m.likesgram === 'sound'));
  say({ likesgram: 'play', state: 'playing' });
  assert.equal($('play').hidden, false);
  key('ArrowDown');
  assert.deepEqual({ ...told.pop() }, { likesgram: 'step', dir: 1 });

  $('back').click();
  assert.ok(await until(() => $('branch').hidden));
  assert.equal($('viewer').hidden, false, 'still in the viewer');
  assert.equal($('vcount').textContent, count);
  assert.equal(d.querySelector('#branch iframe'), null, 'the feed is gone, so it can\u2019t keep playing');

  key('b');
  assert.equal($('branch').hidden, false);
  say({ likesgram: 'key', key: 'Escape' });
  assert.ok(await until(() => $('branch').hidden));
  assert.equal($('viewer').hidden, false);
  $('back').click();
  assert.ok(await until(() => $('viewer').hidden), 'the next Back goes to the grid');
  a.close();
});

test('the phone app has no branching off: no button, and the key does nothing', { skip }, async () => {
  const L = makeIds('a', 30);
  assert.match(readFileSync(join(REPO, 'mobile/web/chrome-shim.js'), 'utf8'), /window\.LikesgramNoBranch = true;/);
  const a = await run(REPO, { list: () => L, store: {}, before: (w) => { w.LikesgramNoBranch = true; } });
  const d = a.w.document;
  await until(() => a.fetches.length >= 1 && d.querySelectorAll('#grid .tile').length > 3);
  d.querySelectorAll('#grid .tile')[2].click();
  assert.equal(d.getElementById('viewer').hidden, false);
  assert.equal(d.getElementById('branch-btn').hidden, true);
  d.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'b', bubbles: true }));
  assert.equal(d.querySelector('#branch iframe'), null);
  a.close();
});
