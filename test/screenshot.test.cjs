'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const timers = require('node:timers/promises');
const { captureScreenshot, saveScreenshot } = require('./screenshot.cjs');

const image = { isEmpty: () => false, toPNG: () => Buffer.from('picture') };
const empty = { isEmpty: () => true };

function fixture(t, ...frames) {
  const log = [], waits = [];
  t.mock.method(console, 'log', line => log.push(line));
  t.mock.method(timers, 'setTimeout', async ms => waits.push(ms));
  const web = {
    invalidate: t.mock.fn(),
    capturePage: t.mock.fn(async () => {
      const frame = frames.shift();
      if (frame instanceof Error) throw frame;
      return frame;
    })
  };
  return { web, log, waits };
}

test('a ready screenshot needs one capture and no retry log or delay', async t => {
  const { web, log, waits } = fixture(t, image);
  assert.equal(await captureScreenshot(web, 'home'), image);
  assert.equal(web.capturePage.mock.callCount(), 1);
  assert.equal(web.invalidate.mock.callCount(), 0);
  assert.deepEqual(log, []);
  assert.deepEqual(waits, []);
});

test('UI screenshots log each retry and save only the first nonempty frame (1.2)', async t => {
  const { web, log, waits } = fixture(t, Error('Failed to capture page: UnknownVizError'), empty,
    Error('Current display surface not available'), image);
  const write = t.mock.method(fs, 'writeFileSync', () => {});
  const file = path.join('preview', 'chat.png');
  await saveScreenshot(web, file);
  assert.deepEqual(write.mock.calls.map(call => call.arguments), [[file, image.toPNG()]]);
  assert.equal(web.capturePage.mock.callCount(), 4);
  assert.equal(web.invalidate.mock.callCount(), 3);
  assert.deepEqual(waits, [300, 300, 300]);
  assert.equal(log.length, 3);
  assert.match(log[0], /RETRY.*chat\.png.*1\/5.*UnknownVizError/);
  assert.match(log[1], /RETRY.*chat\.png.*2\/5.*empty/i);
  assert.match(log[2], /RETRY.*chat\.png.*3\/5.*display surface not available/);
});

test('six failed captures throw the last Chromium error without logging or waiting for another retry', async t => {
  const failures = Array.from({ length: 6 }, () => Error('UnknownVizError'));
  const { web, log, waits } = fixture(t, ...failures, image);
  await assert.rejects(captureScreenshot(web, 'settings'), error => error === failures[5]);
  assert.equal(web.capturePage.mock.callCount(), 6);
  assert.deepEqual(waits, [300, 300, 300, 300, 300]);
  assert.equal(log.length, 5);
  assert.match(log[4], /RETRY.*settings.*5\/5.*UnknownVizError/);
});

test('an empty final frame fails even with the viewer’s longer waits', async t => {
  const { web, waits } = fixture(t, empty, empty, empty);
  await assert.rejects(captureScreenshot(web, 'viewer', [300, 450]), /Empty screenshot for viewer/);
  assert.deepEqual(waits, [300, 450]);
});

test('unrelated capture errors fail immediately', async t => {
  const failure = Error('Object has been destroyed');
  const { web, log, waits } = fixture(t, failure, image);
  await assert.rejects(captureScreenshot(web, 'home'), error => error === failure);
  assert.equal(web.capturePage.mock.callCount(), 1);
  assert.deepEqual(log, []);
  assert.deepEqual(waits, []);
});

test('a window closed during capture cannot redraw, so keep the original error', async t => {
  const failure = Error('UnknownVizError');
  const { web, log, waits } = fixture(t, failure, image);
  web.isDestroyed = () => true;
  await assert.rejects(captureScreenshot(web, 'home'), error => error === failure);
  assert.equal(web.capturePage.mock.callCount(), 1);
  assert.equal(web.invalidate.mock.callCount(), 0);
  assert.deepEqual(log, []);
  assert.deepEqual(waits, []);
});
