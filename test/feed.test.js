const test = require('node:test');
const assert = require('node:assert/strict');

const F = require('../extension/src/feed.js');

// Builds a made-up answer shaped like instagram.com's Likes screen answers.
const KEYS = '(dkc, "media_id", "media_code", "media_product_type", "media_type", "media_image_url", "location_name", "icon", "margin_right", "accessibility_label")';
function item(id, code, ptype, type, url, label) {
  return `(f4i, ${KEYS}, (dkc, "${id}", "${code}", "${ptype}", (ety, ${type}), "${url}", "", "reels", "2dp", "${label}"))`;
}
function answer({ items, cursor }) {
  const rows = `(dkc, (ety, 1984883699), " ", (dkd, (dkc, (f4i, (dkc, "row_info"), (dkc, (dkc, ${items.join(', ')}))))))`;
  const next = cursor
    ? `(dpd, (eud, 1), (dmi, "com.instagram.privacy.activity_center.liked_next", (f4i, (dkc, "page_size", "activity_center_params", "cursor", "container_id", "element_id"), (dkc, "9", "{\\"py/object\\": \\"Params\\", \\"initial_cursor\\": \\"QVFD==\\"}", "${cursor}", "1970383651", "1984883649"))))`
    : '(e22, (e24, null))';
  const json = {
    __ar: 1,
    payload: { layout: { bloks_payload: {
      data: [{ id: 'x', type: 'gs', data: { initial_lispy: '(dqp, false)' } }],
      tree: { a: { '#': '(dpn, (eud, 1))' } },
      embedded_payloads: [{ id: '1', payload: { layout: { bloks_payload: { tree: { b: {
        ' ': [{ c: { '#': '1', $: next } }],
        d: { e: rows },
      } } } } } }],
    } } },
  };
  return 'for (;;);' + JSON.stringify(json);
}

const page = answer({
  cursor: 'QVFDbTdx==',
  items: [
    item('4028_125', 'ReelAbc123', 'clips', 2, 'https:\\/\\/cdn.example.test\\/r.jpg?a=1&b=2', 'Reel, 1 of 3, by @sample.creator, shared November 12, 2026'),
    item('4041_225', 'PhotoXyz99', 'feed', 1, 'https:\\/\\/cdn.example.test\\/p.jpg', 'Photo, 2 of 3, by @a_friend, shared May 26, 2024'),
    item('4042_325', 'Carousel77', 'carousel_container', 8, 'javascript:alert(1)', 'Post, 3 of 3'),
    item('1_1', 'x', 'feed', 1, 'https:\\/\\/cdn.example.test\\/bad.jpg', 'bad code'),
  ],
});

test('reads liked posts from a Likes screen answer', () => {
  const r = F.parseLikesAnswer(page);
  assert.deepEqual(r.items, [
    { id: 'ReelAbc123', kind: 'reel', url: 'https://www.instagram.com/reel/ReelAbc123/', thumb: 'https://cdn.example.test/r.jpg?a=1&b=2', user: { name: 'sample.creator' }, time: Date.parse('November 12, 2026') },
    { id: 'PhotoXyz99', kind: 'photo', url: 'https://www.instagram.com/p/PhotoXyz99/', thumb: 'https://cdn.example.test/p.jpg', user: { name: 'a_friend' }, time: Date.parse('May 26, 2024') },
    { id: 'Carousel77', kind: 'carousel', url: 'https://www.instagram.com/p/Carousel77/', thumb: null, user: { name: null }, time: null },
  ]);
});

test('reads the next-page request, cursor included', () => {
  const r = F.parseLikesAnswer(page);
  assert.deepEqual(r.next, {
    page_size: '9',
    activity_center_params: '{"py/object": "Params", "initial_cursor": "QVFD=="}',
    cursor: 'QVFDbTdx==',
    container_id: '1970383651',
    element_id: '1984883649',
  });
});

test('last page has no next request', () => {
  const r = F.parseLikesAnswer(answer({ items: [item('9_9', 'LastOne11', 'feed', 1, 'https:\\/\\/c.test\\/l.jpg', 'Photo')] }));
  assert.equal(r.items.length, 1);
  assert.equal(r.next, null);
});

test('errors and login answers', () => {
  assert.equal(F.parseLikesAnswer('for (;;);{"__ar":1,"error":1357001,"errorSummary":"Please log in"}').login, true);
  const e = F.parseLikesAnswer('for (;;);{"__ar":1,"error":1357004,"errorSummary":"Sorry, something went wrong"}');
  assert.equal(e.login, false);
  assert.equal(e.error, 'Sorry, something went wrong');
  assert.equal(F.parseLikesAnswer('<html>').format, true);
});

test('expression reader handles nesting, escapes and numbers', () => {
  assert.deepEqual(F.parseExpr('(a, "x\\"y", (b, -1, true, null), word)'), {
    fn: 'a', args: ['x"y', { fn: 'b', args: [-1, true, null] }, 'word'],
  });
});
