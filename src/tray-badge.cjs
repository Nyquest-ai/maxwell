'use strict';
// Status dots on the tray icon (0.91): amber while a chat waits for your approval,
// green while replies run, none otherwise. Each state is a small .ico made from the
// theme's icon at the sizes Windows uses for the notification area (100% to 200%),
// with a dot drawn in the corner, so it stays sharp at every display scale.
// macOS and Linux cannot load an .ico, so there the state is one .png at the theme
// icon's own size.
const fs = require('node:fs');
const path = require('node:path');

const SIZES = [16, 20, 24, 32];
const DOTS = { working: [34, 197, 94], review: [245, 158, 11] };

// An .ico of PNG images (Windows Vista and later read PNG entries).
function icoFromPngs(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  const entries = Buffer.alloc(16 * images.length);
  let offset = 6 + entries.length;
  images.forEach(({ size, png }, i) => {
    const o = i * 16;
    entries[o] = size >= 256 ? 0 : size; entries[o + 1] = size >= 256 ? 0 : size;
    entries.writeUInt16LE(1, o + 4); entries.writeUInt16LE(32, o + 6);
    entries.writeUInt32LE(png.length, o + 8); entries.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, entries, ...images.map(i => i.png)]);
}

// Draws a dot with a white ring in the bottom-right corner of a BGRA bitmap
// (premultiplied, as Chromium keeps it), smoothing the edges.
function drawDot(bitmap, size, [r, g, b]) {
  const radius = size * 0.19, ring = Math.max(1, size / 14), cx = size - radius - ring, cy = size - radius - ring;
  const blend = (i, [cr, cg, cb], a) => {
    if (a <= 0) return;
    bitmap[i] = Math.round(cb * a + bitmap[i] * (1 - a));
    bitmap[i + 1] = Math.round(cg * a + bitmap[i + 1] * (1 - a));
    bitmap[i + 2] = Math.round(cr * a + bitmap[i + 2] * (1 - a));
    bitmap[i + 3] = Math.round(255 * a + bitmap[i + 3] * (1 - a));
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy), i = (y * size + x) * 4;
    blend(i, [255, 255, 255], Math.min(1, Math.max(0, radius + ring + 0.5 - d)));
    blend(i, [r, g, b], Math.min(1, Math.max(0, radius + 0.5 - d)));
  }
  return bitmap;
}

// The status of the chats the tray shows: 'review', 'working' or ''.
const trayState = chats => chats.some(c => c.review) ? 'review' : chats.some(c => c.running) ? 'working' : '';

// The icon file for a state: the theme's own icon with no dot, else a cached .ico
// (Windows) or .png (macOS, Linux) with one.
function createBadges({ nativeImage, dir, platform = process.platform }) {
  const made = new Map();
  return function icon(base, state) {
    if (!state || !Object.hasOwn(DOTS, state) || !nativeImage?.createFromPath) return base;
    const key = base + '|' + state;
    if (made.has(key)) return made.get(key);
    let result = base;
    try {
      const source = nativeImage.createFromPath(base);
      if (source.isEmpty()) throw Error('No icon');
      const dotted = size => {
        const bitmap = drawDot(Buffer.from(source.resize({ width: size, height: size, quality: 'best' }).toBitmap()), size, DOTS[state]);
        return { size, png: nativeImage.createFromBitmap(bitmap, { width: size, height: size }).toPNG() };
      };
      const windows = platform === 'win32', { width, height } = source.getSize?.() || {};
      const data = windows ? icoFromPngs(SIZES.map(dotted)) : dotted(Math.min(width, height) || SIZES.at(-1)).png;
      fs.mkdirSync(dir, { recursive: true });
      result = path.join(dir, path.basename(base).replace(/\.\w+$/, '') + '-' + state + (windows ? '.ico' : '.png'));
      fs.writeFileSync(result, data);
    } catch { result = base; }
    made.set(key, result);
    return result;
  };
}

module.exports = { SIZES, DOTS, icoFromPngs, drawDot, trayState, createBadges };
