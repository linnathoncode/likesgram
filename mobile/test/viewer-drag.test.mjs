// Tests for web/viewer-drag.js, the phone viewer's swipe handling. Run from mobile/: npm test (or node --test)
//
// There is no browser here, so the viewer's list (#reel) is a small fake: posts of a fractional
// height (as on most phones), a scroll position, scroll events and animation frames on a fake
// clock. With `chromeSnap` on, the fake also models how Chrome's scroll snapping behaves:
// while snapping is on it snaps any scroll to the nearest post and remembers that post, and when
// snapping is turned back on, or the list grows, it snaps back to the post it remembered.
// The first test shows that model reproducing the snap-back with the old code (from git, if the
// old file is passed in OLD_VIEWER_DRAG); the others check the fix.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, '..', 'web', 'viewer-drag.js'), 'utf8');
const H = 780.952; // a post's height in CSS px: 820 device px at 1.05, say; fractional on purpose
const ORIGIN = 'https://www.instagram.com';

function setup(source, { posts = 10, chromeSnap = false, cssSnap = 'none' } = {}) {
  let now = 0, frames = [], timers = [], scrolled = false;
  const listeners = {};          // reel events
  const messageHandlers = [];
  const frameWindow = {};        // the post frame that sends drags

  const slides = [];
  const reel = {
    clientHeight: H,
    _top: 0,
    snapTarget: 0,               // the post Chrome remembers having snapped to (model)
    style: {},
    get scrollHeight() { return slides.length * H; },
    get scrollTop() { return this._top; },
    set scrollTop(y) {
      const max = Math.max(0, this.scrollHeight - this.clientHeight);
      this._top = Math.max(0, Math.min(max, y));
      if (chromeSnap && snapOn()) snapNearest();
      scrolled = true;
    },
    getBoundingClientRect() { return { top: 0, height: H }; },
    querySelector(sel) { return sel === '.slide' ? slides[0] || null : null; },
    querySelectorAll(sel) {
      if (sel === '.slide') return slides;
      if (sel === 'iframe') return [{ contentWindow: frameWindow }];
      return [];
    },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
  };
  let inlineSnap = '';
  Object.defineProperty(reel.style, 'scrollSnapType', {
    get() { return inlineSnap; },
    set(v) {
      const was = snapOn();
      inlineSnap = v;
      // Model: snapping coming back on re-snaps to the remembered post, not the nearest one.
      if (chromeSnap && !was && snapOn()) reel._top = reel.snapTarget * H;
    },
  });
  function snapOn() { return (inlineSnap || cssSnap) !== 'none'; }
  function snapNearest() {
    const i = Math.round(reel._top / H);
    reel._top = i * H;
    reel.snapTarget = i;
  }
  function addPost() {
    const i = slides.length;
    slides.push({
      getBoundingClientRect: () => ({ top: i * H - reel._top, height: H }),
      get offsetHeight() { return Math.round(H); },
    });
  }
  for (let i = 0; i < posts; i++) addPost();

  const sandbox = {
    document: { getElementById: (id) => (id === 'reel' ? reel : null), querySelector: () => null },
    window: { addEventListener: (type, fn) => { if (type === 'message') messageHandlers.push(fn); } },
    performance: { now: () => now },
    Date: { now: () => now },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: () => { frames = []; },
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    Math, Number,
  };
  vm.runInNewContext(source, sandbox);

  function tick(ms = 16) {
    now += ms;
    if (scrolled) { scrolled = false; (listeners.scroll || []).forEach((fn) => fn({})); }
    const run = frames; frames = [];
    run.forEach((fn) => fn(now));
    const due = timers.filter((t) => t.at <= now);
    timers = timers.filter((t) => t.at > now);
    due.forEach((t) => t.fn());
  }
  function runFor(ms) { for (let t = 0; t < ms; t += 16) tick(); }
  function send(phase, dy, v = 0) {
    const e = { origin: ORIGIN, source: frameWindow, data: { likesgram: 'lgm-drag', phase, dy, v } };
    messageHandlers.forEach((fn) => fn(e));
  }
  // A swipe on a post, as slide.js reports it: start, a few moves, end.
  function swipe(dy, v) {
    send('start', 0);
    for (let k = 1; k <= 5; k++) { send('move', (dy * k) / 5); tick(); }
    send('end', dy, v);
  }
  function touch(type, y, t) {
    const e = {
      touches: type === 'touchend' ? [] : [{ clientX: 100, clientY: y }],
      changedTouches: [{ clientX: 100, clientY: y }],
      timeStamp: t, target: {}, prevented: false,
      preventDefault() { this.prevented = true; },
    };
    (listeners[type] || []).forEach((fn) => fn(e));
    return e;
  }
  // The list opening on post i (app.js scrolls it into view, with snapping as the page has it).
  function openAt(i) {
    reel._top = i * H;
    if (chromeSnap && snapOn()) snapNearest();
  }
  function grow() {
    addPost();
    if (chromeSnap && snapOn()) reel._top = reel.snapTarget * H; // model: re-snap after layout
  }
  const post = () => reel.scrollTop / H;
  return { reel, tick, runFor, send, swipe, touch, openAt, grow, post, now: () => now };
}

const near = (a, b) => Math.abs(a - b) < 1e-6;

const OLD = process.env.OLD_VIEWER_DRAG;
test('the Chrome model reproduces the snap-back with the old code', { skip: !OLD || !existsSync(OLD) }, () => {
  const v = setup(readFileSync(OLD, 'utf8'), { chromeSnap: true, cssSnap: 'y mandatory' });
  v.openAt(3);
  v.swipe(-300, -1);
  v.runFor(400);
  assert.equal(Math.round(v.post()), 3, 'old code: back on post 3 after swiping to post 4');
});

test('a swipe up moves to the next post and stays there (Chrome model)', () => {
  const v = setup(SOURCE, { chromeSnap: true, cssSnap: 'none' });
  v.openAt(3);
  v.swipe(-300, -1);
  v.runFor(400);
  assert.ok(near(v.post(), 4), `on post ${v.post()}`);
  v.grow(); // the list loads more posts at its end
  v.runFor(400);
  assert.ok(near(v.post(), 4), `after the list grew: on post ${v.post()}`);
  assert.equal(v.reel.style.scrollSnapType, 'none');
});

test('every swipe lands exactly on a post, many posts down', () => {
  const v = setup(SOURCE, { posts: 60 });
  v.openAt(0);
  for (let i = 1; i <= 50; i++) {
    v.swipe(-250, -0.8);
    v.runFor(300);
    assert.ok(near(v.post(), i), `swipe ${i}: at ${v.post()}`);
  }
  for (let i = 49; i >= 45; i--) {
    v.swipe(250, 0.8);
    v.runFor(300);
    assert.ok(near(v.post(), i), `back to ${i}: at ${v.post()}`);
  }
});

test('a short slow drag goes back to the same post; a short fast flick moves on', () => {
  const v = setup(SOURCE);
  v.openAt(2);
  v.swipe(-60, -0.1);
  v.runFor(300);
  assert.ok(near(v.post(), 2));
  v.swipe(-60, -0.9);
  v.runFor(300);
  assert.ok(near(v.post(), 3));
});

test('no moving past the first or last post', () => {
  const v = setup(SOURCE, { posts: 3 });
  v.openAt(0);
  v.swipe(300, 1);
  v.runFor(300);
  assert.ok(near(v.post(), 0));
  v.openAt(2);
  v.swipe(-300, -1);
  v.runFor(300);
  assert.ok(near(v.post(), 2));
});

test('a next post added during the drag can still be reached', () => {
  const v = setup(SOURCE, { posts: 3 });
  v.openAt(2);
  v.send('start', 0);
  v.grow();
  v.send('move', -300); v.tick();
  v.send('end', -300, -1);
  v.runFor(300);
  assert.ok(near(v.post(), 3), `at ${v.post()}`);
});

test('a drag on the list beside a post works like one on the post', () => {
  const v = setup(SOURCE);
  v.openAt(1);
  v.touch('touchstart', 600, 0);
  let e;
  for (let k = 1; k <= 5; k++) { e = v.touch('touchmove', 600 - k * 60, k * 16); v.tick(); }
  assert.ok(e.prevented, 'the browser does not scroll the list itself');
  v.touch('touchend', 300, 96);
  v.runFor(300);
  assert.ok(near(v.post(), 2), `at ${v.post()}`);
});

test('a scroll the file did not make settles on the nearest post', () => {
  const v = setup(SOURCE);
  v.reel.scrollTop = 4.3 * H;
  v.runFor(400);
  assert.ok(near(v.post(), 4), `at ${v.post()}`);
  v.reel.scrollTop = 4.7 * H;
  v.runFor(400);
  assert.ok(near(v.post(), 5), `at ${v.post()}`);
});

test('the list says it is moving while dragged or settling, so app.js holds back loading', () => {
  const v = setup(SOURCE);
  v.openAt(2);
  const moving = () => v.now() < (v.reel._movingUntil || 0);
  assert.equal(moving(), false);
  v.send('start', 0);
  v.send('move', -200); v.tick();
  assert.equal(moving(), true, 'moving while dragged');
  v.runFor(600); // the finger holds still on the screen
  assert.equal(moving(), true, 'still moving while the finger is down and active');
  v.send('move', -250); v.tick();
  v.send('end', -250, -1);
  v.tick();
  assert.equal(moving(), true, 'moving while it settles');
  v.runFor(400);
  assert.equal(moving(), false, 'still once it has settled');
  assert.ok(near(v.post(), 3));
});

test('a drag whose end never arrives stops holding back loading after a second', () => {
  const v = setup(SOURCE);
  v.openAt(2);
  v.send('start', 0);
  v.send('move', -100); v.tick();
  v.runFor(1100);
  assert.equal(v.now() < (v.reel._movingUntil || 0), false);
});
