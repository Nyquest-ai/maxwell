'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { root } = require('./own-temp.cjs');
const { prepareFFmpeg } = require('./web-generate-media.cjs');

// Tiny stand-ins exercise setup without installing or running a converter.
const bytes = Buffer.from('reviewed test binary');
const digest = createHash('sha256').update(bytes).digest('hex');
const license = 'imageio_ffmpeg-0.8.2.dist-info/licenses/LICENSE';
function setup() {
  const dist = fs.mkdtempSync(path.join(fs.realpathSync(root), 'dist-'));
  const exe = path.join(dist, 'tools/gambit-media', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const bin = path.join(dist, 'ffmpeg-wheel/imageio_ffmpeg/binaries');
  function unpack(data = bytes) {
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'ffmpeg-test-build'), data);
    const file = path.join(dist, 'ffmpeg-wheel', license);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'test license');
  }
  return { dist, exe, unpack };
}

test('web generation stages the verified wheel for both samples and /film (1.2)', async () => {
  const { dist, exe, unpack } = setup();
  unpack();
  let checked = false;
  const file = await prepareFFmpeg(dist, digest, async () => {
    assert.deepEqual(fs.readFileSync(exe), bytes);
    fs.accessSync(exe, fs.constants.X_OK);
    checked = true;
  });
  assert.equal(file, exe);
  assert.equal(checked, true);
  assert.equal(fs.readFileSync(path.join(path.dirname(exe), license), 'utf8'), 'test license');
});

test('a staged converter works without an unpacked wheel', async () => {
  const { dist, exe } = setup();
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, bytes);
  assert.equal(await prepareFFmpeg(dist, digest, async () => {
    assert.deepEqual(fs.readFileSync(exe), bytes);
  }), exe);
});

test('web generation reports the setup step when neither FFmpeg nor the wheel is present', async () => {
  const { dist, exe } = setup();
  await assert.rejects(prepareFFmpeg(dist, digest, assert.fail), /imageio-ffmpeg==0\.8\.2.*SETUP\.md/);
  assert.equal(fs.existsSync(exe), false);
});

test('web generation refuses a different wheel before it can install a program', async () => {
  const { dist, exe, unpack } = setup();
  unpack('different build');
  await assert.rejects(prepareFFmpeg(dist, digest, assert.fail), /verified/);
  assert.equal(fs.existsSync(exe), false);
});

test('an existing converter must pass the film check and is never overwritten', async () => {
  const { dist, exe, unpack } = setup();
  unpack();
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, 'existing');
  const rejected = Error('film check failed');
  await assert.rejects(prepareFFmpeg(dist, digest, async () => { throw rejected; }), rejected);
  assert.equal(fs.readFileSync(exe, 'utf8'), 'existing');
});
