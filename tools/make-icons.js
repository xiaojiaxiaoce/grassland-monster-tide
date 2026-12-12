'use strict';
// 生成 PWA 图标 public/icon-192.png 与 public/icon-512.png（零依赖：手写 PNG 编码）。
//   node tools/make-icons.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const T = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = T[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const stride = size * 4 + 1, raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function draw(size) {
  const px = Buffer.alloc(size * size * 4);
  const waves = [[0.645, [28, 127, 168]], [0.762, [53, 198, 214]], [0.879, [127, 216, 255]]];
  const mix = (a, b, t) => a + (b - a) * t;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + 0.5) / size, v = (y + 0.5) / size;
    let r = mix(11, 6, v), g = mix(23, 10, v), b = mix(48, 20, v);
    if (Math.hypot(u - 0.645, v - 0.332) < 0.188 && Math.hypot(u - 0.727, v - 0.277) > 0.168) { r = 207; g = 239; b = 255; }
    for (const w of waves) if (v > w[0] + 0.036 * Math.sin(u * Math.PI * 4 + w[0] * 20)) { r = w[1][0]; g = w[1][1]; b = w[1][2]; }
    const o = (y * size + x) * 4;
    px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
  }
  return png(size, px);
}
const out = path.join(__dirname, '..', 'public');
for (const s of [192, 512]) {
  const f = path.join(out, 'icon-' + s + '.png');
  fs.writeFileSync(f, draw(s));
  console.log('已生成', path.relative(process.cwd(), f), fs.statSync(f).size, '字节');
}
