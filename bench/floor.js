// Floor of a page-by-page walk under mergePage's contract (a new list per page): one slice of
// the list per page, nothing else.
const N = 20000, PAGE = 12;
const items = Array.from({ length: N }, (_, i) => ({ id: 'p' + i }));
const run = () => { let a = items; for (let i = 0; i < N; i += PAGE) a = a.slice(); return a; };
for (let i = 0; i < 3; i++) run();
const t0 = performance.now(); for (let i = 0; i < 10; i++) run();
console.log(`floor N=${N}: ${Math.ceil(N / PAGE)} list copies = ${((performance.now() - t0) / 10).toFixed(2)} ms per walk`);
