const test = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
require('../extension/src/dates.js');
const D = global.window.LikesDates;

const sec = (y, m, d) => Math.floor(new Date(y, m - 1, d).getTime() / 1000);

test('custom range runs from local midnight to the last second of the end day', () => {
  assert.deepEqual(D.toRange({ from: '2026-03-03', to: '2026-04-09' }), { start: sec(2026, 3, 3), end: sec(2026, 4, 10) - 1 });
});

test('swapped ends are put in order, and open ends send -1', () => {
  assert.deepEqual(D.toRange({ from: '2026-04-09', to: '2026-03-03' }), { start: sec(2026, 3, 3), end: sec(2026, 4, 10) - 1 });
  assert.deepEqual(D.toRange({ from: '2026-03-03', to: '' }), { start: sec(2026, 3, 3), end: -1 });
  assert.deepEqual(D.toRange({ from: '', to: '2026-03-03' }), { start: -1, end: sec(2026, 3, 4) - 1 });
});

test('no filter and empty custom dates mean any time', () => {
  assert.equal(D.toRange(null), null);
  assert.equal(D.toRange({ from: '', to: '' }), null);
  assert.equal(D.label(null), 'Any time');
});

test('presets are worked out from today', () => {
  const now = new Date();
  const y = now.getFullYear();
  assert.deepEqual(D.toRange({ preset: 'lastyear' }), { start: sec(y - 1, 1, 1), end: sec(y, 1, 1) - 1 });
  assert.deepEqual(D.toRange({ preset: '7d' }), { start: Math.floor(new Date(y, now.getMonth(), now.getDate() - 6) / 1000), end: -1 });
  assert.equal(D.label({ preset: '30d' }), 'Last 30 days');
});

test('only known filters are accepted from storage', () => {
  assert.ok(D.valid(null));
  assert.ok(D.valid({ preset: 'year' }));
  assert.ok(!D.valid({ preset: 'forever' }));
  assert.ok(!D.valid({ from: 'soon' }));
  assert.ok(!D.valid('30d'));
});
