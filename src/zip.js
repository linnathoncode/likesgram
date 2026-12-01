/*
 * Minimal ZIP reader, so the export .zip can be opened as-is without unpacking it.
 * Uses the browser's built-in DecompressionStream; no libraries, nothing leaves the page.
 * Supports stored and deflated entries (what Instagram exports use). No ZIP64, no encryption.
 *
 * Works in the browser (window.LikesZip) and in Node 18+ (module.exports) for tests.
 */
(function (root) {
  'use strict';

  function u16(v, o) { return v.getUint16(o, true); }
  function u32(v, o) { return v.getUint32(o, true); }

  /** Lists entries: [{ name, method, compressedSize, size, offset }]. */
  function listEntries(buf) {
    var bytes = new Uint8Array(buf);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // End of central directory record: last 22 bytes plus up to 64 KB of comment.
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (u32(view, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a ZIP file.');
    var count = u16(view, eocd + 10);
    var cdOffset = u32(view, eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported. Unzip the export and open liked_posts.json instead.');

    var entries = [];
    var p = cdOffset;
    var dec = new TextDecoder();
    for (var n = 0; n < count; n++) {
      if (u32(view, p) !== 0x02014b50) throw new Error('Damaged ZIP central directory.');
      var nameLen = u16(view, p + 28);
      var extraLen = u16(view, p + 30);
      var commentLen = u16(view, p + 32);
      entries.push({
        name: dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)),
        method: u16(view, p + 10),
        compressedSize: u32(view, p + 20),
        size: u32(view, p + 24),
        offset: u32(view, p + 42)
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  /** Returns the entry's content as a string (UTF-8). */
  async function readText(buf, entry) {
    var bytes = new Uint8Array(buf);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var o = entry.offset;
    if (u32(view, o) !== 0x04034b50) throw new Error('Damaged ZIP entry: ' + entry.name);
    var start = o + 30 + u16(view, o + 26) + u16(view, o + 28);
    var data = bytes.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) return new TextDecoder().decode(data);
    if (entry.method !== 8) throw new Error('Unsupported compression in ' + entry.name);
    var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(stream).text();
  }

  var api = { listEntries: listEntries, readText: readText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LikesZip = api;
})(typeof self !== 'undefined' ? self : this);
