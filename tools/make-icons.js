// Generates icons/icon-{180,192,512}.png (no dependencies). node tools/make-icons.js
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const SS = 4; // supersampling
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const [pr, pg, pb] = pixel((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
        r += pr; g += pg; b += pb;
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r / SS / SS; raw[o + 1] = g / SS / SS; raw[o + 2] = b / SS / SS; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
// felt green background, a white card tilted slightly, red diamond, gold check
function pixel(x, y) {
  const bg = [11, 61, 46];
  // card (rotated -8deg around center)
  const a = -8 * Math.PI / 180, cx = 0.5, cy = 0.52;
  const rx = Math.cos(a) * (x - cx) - Math.sin(a) * (y - cy) + cx;
  const ry = Math.sin(a) * (x - cx) + Math.cos(a) * (y - cy) + cy;
  if (inRoundRect(rx, ry, 0.27, 0.2, 0.73, 0.84, 0.05)) {
    // diamond
    if (Math.abs(rx - 0.5) / 0.14 + Math.abs(ry - 0.52) / 0.19 <= 1) return [214, 34, 34];
    return [253, 253, 251];
  }
  // gold border ring
  if (!inRoundRect(x, y, 0.05, 0.05, 0.95, 0.95, 0.18) && inRoundRect(x, y, 0.02, 0.02, 0.98, 0.98, 0.2)) return [245, 197, 66];
  return bg;
}
const dir = path.join(__dirname, '..', 'icons');
fs.mkdirSync(dir, { recursive: true });
for (const s of [180, 192, 512]) fs.writeFileSync(path.join(dir, 'icon-' + s + '.png'), png(s, pixel));
console.log('icons written');
