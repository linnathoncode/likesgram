const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const os = require('node:os');

const P = require('../src/parser.js');
const Z = require('../src/zip.js');

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

test('parsePostUrl handles posts, reels, tv and username-prefixed links', () => {
  assert.deepEqual(P.parsePostUrl('https://www.instagram.com/p/AbCdEfGhIjK/'), { kind: 'p', id: 'AbCdEfGhIjK' });
  assert.deepEqual(P.parsePostUrl('https://instagram.com/reel/Xy_z-12345/?igsh=1'), { kind: 'reel', id: 'Xy_z-12345' });
  assert.deepEqual(P.parsePostUrl('https://www.instagram.com/reels/Xyz12345/'), { kind: 'reel', id: 'Xyz12345' });
  assert.deepEqual(P.parsePostUrl('https://www.instagram.com/tv/Tv12345/'), { kind: 'tv', id: 'Tv12345' });
  assert.deepEqual(P.parsePostUrl('https://www.instagram.com/someone/p/Pp12345/'), { kind: 'p', id: 'Pp12345' });
  assert.equal(P.parsePostUrl('https://www.instagram.com/someone/'), null);
  assert.equal(P.parsePostUrl(42), null);
});

test('older layout: extracts link, author and time; merge dedupes and sorts newest first', () => {
  const raw = P.extractLikes(fixture('liked_posts_old.json'));
  assert.equal(raw.length, 3);
  const merged = P.mergeLikes([raw]);
  assert.deepEqual(merged, [
    { id: 'RrEeLl12345', kind: 'reel', author: 'José_cafe', time: 1700000000000 },
    { id: 'AbCdEfGhIjK', kind: 'p', author: 'sample_author', time: 1695000000000 }
  ]);
});

test('newer layout: finds the nested username', () => {
  const merged = P.mergeLikes([P.extractLikes(fixture('liked_posts_new.json'))]);
  assert.deepEqual(merged, [
    { id: 'NnEeWw98765', kind: 'reel', author: 'new_author', time: 1730000000000 },
    { id: 'PpOoSsTt111', kind: 'p', author: null, time: 1720000000000 }
  ]);
});

test('fixText repairs Instagram mojibake and leaves real text alone', () => {
  assert.equal(P.fixText('JosÃ©'), 'José');
  assert.equal(P.fixText('José'), 'José');
  assert.equal(P.fixText('emoji 😀'), 'emoji 😀');
  assert.equal(P.fixText('plain'), 'plain');
});

test('pickLikeFiles prefers liked_posts and skips comment likes', () => {
  assert.deepEqual(P.pickLikeFiles([
    'your_instagram_activity/likes/liked_posts.json',
    'your_instagram_activity/likes/liked_comments.json',
    'personal_information/info.json'
  ]), ['your_instagram_activity/likes/liked_posts.json']);
  assert.deepEqual(P.pickLikeFiles(['likes/liked_comments.json', 'likes/likes_other.json']), ['likes/likes_other.json']);
  assert.deepEqual(P.pickLikeFiles(['a.json', 'b.html']), ['a.json']);
});

test('embed and post URLs', () => {
  assert.equal(P.embedUrl({ id: 'Abc12', kind: 'reel' }), 'https://www.instagram.com/reel/Abc12/embed/');
  assert.equal(P.embedUrl({ id: 'Abc12', kind: 'tv' }), 'https://www.instagram.com/p/Abc12/embed/');
  assert.equal(P.postUrl({ id: 'Abc12', kind: 'p' }), 'https://www.instagram.com/p/Abc12/');
});

test('zip reader opens an export-shaped archive (deflated and stored)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'likesgram-'));
  const inner = path.join(dir, 'your_instagram_activity', 'likes');
  fs.mkdirSync(inner, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'liked_posts_new.json'), path.join(inner, 'liked_posts.json'));
  fs.writeFileSync(path.join(inner, 'liked_comments.json'), '{}');
  for (const [flag, name] of [['-9', 'deflated.zip'], ['-0', 'stored.zip']]) {
    const zipPath = path.join(dir, name);
    execFileSync('zip', ['-q', '-r', flag, zipPath, 'your_instagram_activity'], { cwd: dir });
    const buf = fs.readFileSync(zipPath);
    const entries = Z.listEntries(buf);
    const wanted = P.pickLikeFiles(entries.map((e) => e.name));
    assert.deepEqual(wanted, ['your_instagram_activity/likes/liked_posts.json']);
    const entry = entries.find((e) => e.name === wanted[0]);
    const posts = P.extractLikes(JSON.parse(await Z.readText(buf, entry)));
    assert.equal(posts.length, 2);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
