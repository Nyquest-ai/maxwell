'use strict';
// Automatic update checks and the Update pill's data (0.92).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startChecks, EVERY } = require('../src/update-check.cjs');

function fakeHost(answers) {
  const pushed = [];
  return { pushed, db: { prefs: {} }, calls: 0, push: (k, v) => pushed.push([k, v]),
    async command(op) { assert.equal(op, 'updateCheck'); this.calls++; const a = answers.shift(); if (a instanceof Error) throw a; return a; } };
}
const timers = () => { const t = { started: [], every: [], cleared: 0 };
  return Object.assign(t, { setTimeout: (fn, ms) => { t.started.push([fn, ms]); return 1; }, setInterval: (fn, ms) => { t.every.push([fn, ms]); return 2; },
    clearTimeout: () => t.cleared++, clearInterval: () => t.cleared++ }); };

test('checks after the start and every hour, and tells the window only when the answer changes', async () => {
  const host = fakeHost([{ found: { newer: true, version: '0.93.0' } }, { found: { newer: true, version: '0.93.0' } }, new Error('offline'), { found: { newer: false, version: '0.92.0' } }]);
  const t = timers();
  const c = startChecks({ host, timers: t });
  assert.equal(t.started[0][1], 15000);
  assert.equal(t.every[0][1], EVERY);
  assert.equal(EVERY, 3600000);
  await c.check();
  await c.check();
  await c.check();
  assert.deepEqual(host.pushed, [['update', { version: '0.93.0' }]], 'once, and a failure stays silent');
  await c.check();
  assert.deepEqual(host.pushed.at(-1), ['update', null], 'a withdrawn release clears the pill');
  c.stop();
  assert.equal(t.cleared, 2);
});

test('no check when turned off, while downloading, once downloaded, or after the window closed', async () => {
  const host = fakeHost([]);
  const c = startChecks({ host, timers: timers() });
  host.db.prefs.update = { source: 'github', repo: 'Nyquest-ai/maxwell', auto: false };
  await c.check();
  host.db.prefs.update.auto = true;
  host.updating = true;
  await c.check();
  host.updating = false;
  host.update = { ready: { version: '0.93.0' } };
  await c.check();
  delete host.update;
  await startChecks({ host, alive: () => false, timers: timers() }).check();
  assert.equal(host.calls, 0);
});

test('bringing the window to the front checks again only after 15 minutes', async () => {
  const host = fakeHost([{ found: { newer: false } }, { found: { newer: true, version: '0.95.0' } }]);
  let clock = 1_000_000;
  const c = startChecks({ host, timers: timers(), now: () => clock });
  await c.soon();
  assert.equal(host.calls, 0, 'nothing before the first check');
  await c.check();
  clock += 14 * 60000;
  await c.soon();
  assert.equal(host.calls, 1, 'too soon');
  clock += 60000;
  await c.soon();
  assert.equal(host.calls, 2);
  assert.deepEqual(host.pushed.at(-1), ['update', { version: '0.95.0' }]);
});
