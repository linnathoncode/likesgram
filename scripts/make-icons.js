// Draws the Likesgram heart (the same gradient as extension/icons/logo.svg) into the PNG
// toolbar icons Chrome needs (it doesn't take SVG for those). No dependencies: the heart is the
// classic implicit curve (x² + y² − 1)³ − x²y³ ≤ 0, sampled 6×6 per pixel for smooth edges,
// and the PNG is written by hand with Node's zlib. Run: node scripts/make-icons.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.join(__dirname, '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];
const SAMPLES = 6;

// Same stops as logo.svg, running from the bottom-left corner to the top-right.
const STOPS = [
  [0.0, [0xfe, 0xda, 0x75]],
  [0.25, [0xfa, 0x7e, 0x1e]],
  [0.5, [0xd6, 0x29, 0x76]],
  [0.75, [0x96, 0x2f, 0xbf]],
  [1.0, [0x4f, 0x5b, 0xd5]],
];

function gradient(t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    const [t0, c0] = STOPS[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
    }
  }
  return STOPS[STOPS.length - 1][1];
}

// Heart in a unit box: x, y in [0, 1] with y downwards. The curve spans about x ∈ [-1.14, 1.14],
// y ∈ [-1, 1.25]; a small margin keeps it off the icon edge.
function inHeart(u, v) {
  const margin = 0.06;
  const x = ((u - 0.5) / (1 - 2 * margin)) * 2.36;
  const y = ((0.5 - v) / (1 - 2 * margin)) * 2.36 + 0.14;
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y <= 0;
}

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let pxl = 0; pxl < size; pxl++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          if (inHeart((pxl + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size)) hits++;
        }
      }
      const i = (py * size + pxl) * 4;
      const [r, g, b] = gradient(((pxl + 0.5) / size + (1 - (py + 0.5) / size)) / 2);
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
      px[i + 3] = Math.round((hits / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return px;
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // no filter
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT, { recursive: true });
for (const size of SIZES) {
  const file = path.join(OUT, `icon-${size}.png`);
  fs.writeFileSync(file, png(size, render(size)));
  console.log('wrote ' + path.relative(path.join(__dirname, '..'), file));
}
