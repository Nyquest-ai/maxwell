'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./own-temp.cjs');
const { smokePty, terminalWindowOptions, waitForOutput } = require('./native-smoke-runtime.cjs');

test('the hidden terminal gets animation frames even when the desktop is not painting (1.2)', () => {
  const options = terminalWindowOptions('preload.cjs');
  assert.equal(options.show, false);
  assert.equal(options.webPreferences.offscreen, true);
});

function terminalPage(textContent) {
  const rows = { textContent };
  const page = {
    document: { querySelector: selector => selector === '.xterm-rows' ? rows : { textContent: 'Running' } },
    MutationObserver: class {
      constructor(check) { this.check = check; }
      observe(target, options) {
        assert.equal(target, rows);
        assert.ok(options.childList && options.characterData && options.subtree);
        page.render = text => { rows.textContent = text; this.check(); };
      }
      disconnect() { page.render = null; }
    },
    setTimeout(fn, ms) { assert.equal(ms, 7500); page.timeout = fn; return fn; },
    clearTimeout(fn) { assert.equal(fn, page.timeout); page.timeout = null; }
  };
  return page;
}

test('the terminal can finish rendering before the smoke starts listening', async () => {
  const page = terminalPage('READY');
  await waitForOutput('READY', page);
  assert.ok(!page.render && !page.timeout);
});

test('only the complete text in the rendered terminal lets the smoke continue', async () => {
  const page = terminalPage('');
  let ready = false;
  const output = waitForOutput('READY', page).then(() => { ready = true; });
  page.render('REA');
  await Promise.resolve();
  assert.equal(ready, false);
  page.render('READY ');
  await output;
  assert.ok(ready);
  assert.ok(!page.render && !page.timeout);
});

test('missing terminal output still fails and disconnects the observer', async () => {
  const page = terminalPage('READY');
  const output = waitForOutput('ECHO:/statusRELAY123', page);
  page.timeout();
  await assert.rejects(output, /timed out.*ECHO:\/statusRELAY123.*Running/);
  assert.equal(page.render, null);
});

function setup() {
  const dir = fs.mkdtempSync(path.join(root, 'native smoke-'));
  const dist = path.join(dir, 'dist');
  const missing = Object.assign(Error('Terminal runtime missing.'), { code: 'NO_PTY' });
  return { dir, dist, platform: 'win32', node: process.execPath, loadPty: () => { throw missing; } };
}

test('a fresh Windows source smoke uses the locked terminal from the offline cache (1.2)', t => {
  const options = setup();
  t.mock.method(childProcess, 'spawnSync', (exe, args, { cwd }) => {
    assert.equal(exe, options.node);
    assert.equal(args[0], path.join(path.dirname(exe), 'node_modules/npm/bin/npm-cli.js'));
    assert.equal(args[1], 'ci');
    assert.deepEqual(args.slice(2, 4), ['--prefix', cwd]);
    for (const flag of ['--offline', '--ignore-scripts', '--no-audit']) assert.ok(args.includes(flag), flag);
    assert.equal(path.dirname(cwd), options.dir);
    for (const file of ['package.json', 'package-lock.json']) {
      assert.deepEqual(fs.readFileSync(path.join(cwd, file)), fs.readFileSync(path.join(__dirname, '../tools', file)));
    }
    const pty = path.join(cwd, 'node_modules/node-pty');
    fs.mkdirSync(pty, { recursive: true });
    fs.writeFileSync(path.join(pty, 'index.json'), '{"from":"cache"}');
    return { status: 0 };
  });
  assert.deepEqual(smokePty(options), { from: 'cache' });
  assert.equal(fs.existsSync(options.dist), false);
});

test('the source smoke keeps the app loader and propagates a broken runtime', t => {
  t.mock.method(childProcess, 'spawnSync', assert.fail);
  const options = setup();
  const runtime = {};
  assert.equal(smokePty({ ...options, loadPty: packaged => {
    assert.equal(packaged, false);
    return runtime;
  } }), runtime);
  const broken = Error('Cannot load ConPTY');
  assert.throws(() => smokePty({ ...options, loadPty: () => { throw broken; } }), broken);
  fs.mkdirSync(path.join(options.dist, 'tools/node_modules/node-pty'), { recursive: true });
  assert.throws(() => smokePty(options), { code: 'NO_PTY' });
});

test('archive and Unix smokes require their staged terminal', t => {
  t.mock.method(childProcess, 'spawnSync', assert.fail);
  const options = setup();
  assert.throws(() => smokePty({ ...options, archive: true }), { code: 'MODULE_NOT_FOUND' });
  for (const platform of ['linux', 'darwin']) {
    assert.throws(() => smokePty({ ...options, platform }), { code: 'NO_PTY' });
  }
});

test('a cold npm cache fails the smoke with the Windows setup step', t => {
  t.mock.method(childProcess, 'spawnSync', () => ({ status: 1, stderr: 'npm error code ENOTCACHED\n' }));
  assert.throws(() => smokePty(setup()), { message: /node-pty.*dist\/tools.*SETUP\.md/, cause: Error('npm error code ENOTCACHED') });
});

test('if Node cannot start npm the smoke keeps the launch error', t => {
  const missing = Error('ENOENT');
  t.mock.method(childProcess, 'spawnSync', () => ({ status: null, error: missing }));
  assert.throws(() => smokePty(setup()), { message: /node-pty.*dist\/tools.*SETUP\.md/, cause: missing });
});
