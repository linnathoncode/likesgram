const test = require('node:test');
const assert = require('node:assert/strict');

const C = require('../extension/src/cache.js');

const post = (id, thumb) => ({ id, thumb: thumb || 'https://cdn.example.test/' + id + '.jpg' });
const ids = (list) => list.map((it) => it.id);

test('new likes go on top of the cached list', () => {
  const cached = ['d', 'e', 'f'].map((id) => post(id));
  const r = C.mergePage(cached, 0, ['a', 'b', 'c', 'd', 'e'].map((id) => post(id)));
  assert.deepEqual(ids(r.items), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(r.pos, 5);
  assert.equal(r.anchored, true);
  assert.equal(r.added, 3);
});

test('a page of only new likes is not anchored, and the next page continues below it', () => {
  const cached = ['x', 'y'].map((id) => post(id));
  const r1 = C.mergePage(cached, 0, ['a', 'b'].map((id) => post(id)));
  assert.equal(r1.anchored, false);
  assert.deepEqual(ids(r1.items), ['a', 'b', 'x', 'y']);
  const r2 = C.mergePage(r1.items, r1.pos, ['c', 'x'].map((id) => post(id)));
  assert.deepEqual(ids(r2.items), ['a', 'b', 'c', 'x', 'y']);
  assert.equal(r2.anchored, true);
});

test('unliked posts drop out between cached ones', () => {
  const cached = ['a', 'b', 'c', 'd', 'e'].map((id) => post(id));
  const r = C.mergePage(cached, 0, ['a', 'c', 'e'].map((id) => post(id)));
  assert.deepEqual(ids(r.items), ['a', 'c', 'e']);
  assert.equal(r.removed, 2);
});

test('posts in place get fresh fields on the same object', () => {
  const old = post('a', 'https://cdn.example.test/a.jpg?oe=00000001');
  const r = C.mergePage([old], 0, [post('a', 'https://cdn.example.test/a.jpg?oe=7FFFFFFF')]);
  assert.equal(r.items[0], old);
  assert.equal(old.thumb, 'https://cdn.example.test/a.jpg?oe=7FFFFFFF');
});

test('a post liked again moves up from far down the list', () => {
  const cached = Array.from({ length: 50 }, (_, k) => post('p' + k));
  const r = C.mergePage(cached, 0, [post('p45'), post('p0')]);
  assert.deepEqual(ids(r.items).slice(0, 3), ['p45', 'p0', 'p1']);
  assert.equal(r.items.length, 50);
  assert.equal(r.moved, 1);
});

test('a walk past the end appends, and repeats within the walk are skipped', () => {
  const r = C.mergePage([post('a')], 0, [post('a'), post('b'), post('a')]);
  assert.deepEqual(ids(r.items), ['a', 'b']);
  assert.equal(r.pos, 2);
});

test('thumbnail expiry comes from the oe= parameter', () => {
  assert.equal(C.expiresAt('https://x.test/a.jpg?stp=1&oe=6B14D818'), 0x6b14d818 * 1000);
  assert.equal(C.expiresAt('https://x.test/a.jpg'), Infinity);
  const now = 0x6b14d818 * 1000;
  assert.equal(C.isStale(post('a', 'https://x.test/a.jpg?oe=6B14D818'), now), true);
  assert.equal(C.isStale(post('a', 'https://x.test/a.jpg?oe=6B150000'), now), false);
  assert.equal(C.isStale({ id: 'a', thumb: null }, now), false);
});
