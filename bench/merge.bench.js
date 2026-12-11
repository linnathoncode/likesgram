// Walk-merge and stale-check cost for big like lists. Run: node bench/merge.bench.js
// Compares bench/cache-old.js (the version before the optimization branch) with src/cache.js.
const Old = require('./cache-old.js').LikesCache;
const New = require('../src/cache.js').LikesCache;

const PAGE = 12;
const future = Math.floor(Date.now() / 1000 + 86400 * 3).toString(16);
const post = (i) => ({ id: 'p' + i, code: 'c' + i, thumb: 'https://cdn.example/x.jpg?stp=1&oe=' + future + '&_nc=' + i });

// Walk a list from the top, page by page, merging each page into the cache.
function walk(Cache, cached, fresh) {
  let items = cached.map((x) => ({ ...x })), pos = 0;
  for (let i = 0; i < fresh.length; i += PAGE) {
    const r = Cache.mergePage(items, pos, fresh.slice(i, i + PAGE).map((x) => ({ ...x })));
    items = r.items; pos = r.pos;
  }
  return items;
}

function time(fn) {
  fn();
  let n = 0; const t0 = performance.now(); let t = t0;
  while (t - t0 < 800 || n < 3) { fn(); n++; t = performance.now(); }
  return (t - t0) / n;
}

for (const N of [1000, 5000, 20000]) {
  const all = Array.from({ length: N }, (_, i) => post(i));
  const scenarios = {
    'first walk (empty cache)': [[], all],
    're-walk, nothing changed': [all, all],
    're-walk, 50 new + 50 unliked': [all.slice(50), Array.from({ length: 50 }, (_, i) => post(N + i)).concat(all.slice(100))],
  };
  for (const [name, [cached, fresh]] of Object.entries(scenarios)) {
    const a = walk(Old, cached, fresh).map((x) => x.id).join();
    const b = walk(New, cached, fresh).map((x) => x.id).join();
    if (a !== b) throw new Error('results differ: ' + name);
    const to = time(() => walk(Old, cached, fresh)), tn = time(() => walk(New, cached, fresh));
    console.log(`N=${String(N).padEnd(6)} ${name.padEnd(30)} old ${to.toFixed(2).padStart(9)} ms   new ${tn.toFixed(2).padStart(8)} ms`);
  }
  const now = Date.now();
  const so = time(() => { for (const it of all) Old.isStale(it, now); });
  const sn = time(() => { for (const it of all) New.isStale(it, now); });
  console.log(`N=${String(N).padEnd(6)} ${'isStale over whole list'.padEnd(30)} old ${so.toFixed(2).padStart(9)} ms   new ${sn.toFixed(2).padStart(8)} ms`);
}
