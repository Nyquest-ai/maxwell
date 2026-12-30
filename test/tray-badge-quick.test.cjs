'use strict';
// Tray status dots and Quick entry (0.91).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const badge = require('../src/tray-badge.cjs');
const quick = require('../src/quick-entry.cjs');

test('an .ico of PNG entries has the right header and offsets', () => {
  const a = Buffer.from('aaaa'), b = Buffer.from('bbbbbb');
  const ico = badge.icoFromPngs([{ size: 16, png: a }, { size: 256, png: b }]);
  assert.equal(ico.readUInt16LE(2), 1, 'icon type');
  assert.equal(ico.readUInt16LE(4), 2, 'two images');
  assert.equal(ico[6], 16);
  assert.equal(ico[22], 0, '256 is written as 0');
  assert.equal(ico.readUInt32LE(6 + 8), 4);
  assert.equal(ico.readUInt32LE(6 + 12), 6 + 32);
  assert.equal(ico.readUInt32LE(22 + 12), 6 + 32 + 4);
  assert.equal(ico.subarray(38).toString(), 'aaaabbbbbb');
});

test('the dot is drawn in the bottom-right corner and leaves the rest alone', () => {
  const size = 32, bitmap = Buffer.alloc(size * size * 4);
  badge.drawDot(bitmap, size, badge.DOTS.working);
  const at = (x, y) => [...bitmap.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
  assert.deepEqual(at(2, 2), [0, 0, 0, 0], 'top-left untouched');
  const r = size * 0.19, ring = size / 14, c = Math.floor(size - r - ring);
  assert.deepEqual(at(c, c), [94, 197, 34, 255], 'BGRA green at the centre');
});

test('review wins over working, and nothing running means no dot', () => {
  assert.equal(badge.trayState([]), '');
  assert.equal(badge.trayState([{ running: true }]), 'working');
  assert.equal(badge.trayState([{ running: true }, { review: true }]), 'review');
});

test('badged icons are cached files, with the plain icon as the fallback', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-badge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let made = 0;
  const image = { isEmpty: () => false, resize: ({ width }) => ({ toBitmap: () => Buffer.alloc(width * width * 4) }) };
  const nativeImage = { createFromPath: () => { made++; return image; }, createFromBitmap: () => ({ toPNG: () => Buffer.from('png') }) };
  const icon = badge.createBadges({ nativeImage, dir, platform: 'win32' });
  assert.equal(icon('C:/x/dark.png', ''), 'C:/x/dark.png');
  assert.equal(icon('C:/x/dark.png', 'other'), 'C:/x/dark.png');
  const file = icon('C:/x/dark.png', 'review');
  assert.equal(file, path.join(dir, 'dark-review.ico'));
  assert.equal(fs.readFileSync(file).readUInt16LE(4), badge.SIZES.length);
  assert.equal(icon('C:/x/dark.png', 'review'), file);
  assert.equal(made, 1, 'cached');
  const broken = badge.createBadges({ nativeImage: { createFromPath: () => ({ isEmpty: () => true }) }, dir });
  assert.equal(broken('C:/x/light.png', 'working'), 'C:/x/light.png');
  assert.equal(badge.createBadges({ dir })('C:/x/a.png', 'working'), 'C:/x/a.png');
});

test('off Windows the badged icon is one .png at the icon\'s own size, since an .ico cannot be loaded there', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-badge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sizes = [];
  const image = { isEmpty: () => false, getSize: () => ({ width: 48, height: 48 }), resize: ({ width }) => ({ toBitmap: () => Buffer.alloc(width * width * 4) }) };
  const nativeImage = { createFromPath: () => image, createFromBitmap: (_b, { width }) => { sizes.push(width); return { toPNG: () => Buffer.from('png') }; } };
  for (const platform of ['linux', 'darwin']) {
    const file = badge.createBadges({ nativeImage, dir, platform })('/x/ink.png', 'working');
    assert.equal(file, path.join(dir, 'ink-working.png'));
    assert.equal(fs.readFileSync(file, 'utf8'), 'png');
  }
  assert.deepEqual(sizes, [48, 48]);
});

test('a badged icon the tray cannot load leaves the plain icon instead of throwing', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-badge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let tray;
  class Tray { constructor(image) { tray = this; this.image = image; }
    setToolTip() {} on() {} destroy() {}
    setImage(i) { if (typeof i === 'string') throw Error('Failed to load image from path'); this.image = i; } }
  // macOS resizes the icon for the menu bar, so the plain icon is known by its mark, not by identity.
  const plain = { plain: true, isEmpty: () => false, resize: ({ width }) => ({ plain: true, toBitmap: () => Buffer.alloc(width * width * 4) }) };
  const electron = {
    app: { isPackaged: false, setLoginItemSettings() {}, on() {}, removeListener() {} }, Tray, Menu: { buildFromTemplate: x => x },
    globalShortcut: { register: () => true, unregister() {} },
    // The badged file reads as empty, as an .ico does on Linux, so the shell passes its path on.
    nativeImage: { createFromPath: file => file === 'x.png' ? plain : { isEmpty: () => true }, createFromBitmap: () => ({ toPNG: () => Buffer.from('png') }) }
  };
  const win = { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {}, close() {}, on() {}, webContents: { setZoomFactor() {}, on() {} } };
  const host = { dir, db: { prefs: {}, active: 'a', threads: [{ uuid: 'a', title: 'Running', updated: 1 }] }, save() {}, busy: () => true };
  require('../src/desktop-shell.cjs').createShell({ electron, win, host, icon: 'x.png', send() {} });
  assert.ok(fs.readdirSync(path.join(dir, 'tray')).length, 'a badged icon was made');
  assert.equal(tray.image.plain, true);
});

test('Quick entry sits centred near the top of the work area and sends only real text', () => {
  assert.deepEqual(quick.placement({ workArea: { x: 100, y: 0, width: 1920, height: 1000 } }), { x: 100 + 640, y: 240, width: 640, height: 168 });
  assert.equal(quick.placement().width, quick.WIDTH);
  assert.deepEqual(quick.checkSubmit({ text: '  Hi\r\nthere ', temporary: true }), { text: 'Hi\nthere', temporary: true });
  assert.deepEqual(quick.checkSubmit({ text: 'Hi', temporary: 'yes' }), { text: 'Hi', temporary: false });
  for (const bad of [null, 'Hi', { text: '   ' }, { text: 5 }, { text: 'x'.repeat(quick.MAX_TEXT + 1) }]) assert.equal(quick.checkSubmit(bad), null);
});
