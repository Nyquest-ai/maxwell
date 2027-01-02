'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./own-temp.cjs');
const { smokePty } = require('./native-smoke-runtime.cjs');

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
