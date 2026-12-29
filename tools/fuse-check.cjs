'use strict';
// Checks the built dist/Maxwell/Maxwell.exe (0.96): its Electron fuses, the ASAR
// integrity record, and how it behaves. It starts with a throwaway profile, refuses a
// changed app.asar, still runs as Node for the tool bridge and the PDF reader, and
// ignores NODE_OPTIONS and --inspect. Each "ignored" check first shows that plain Node
// does honour the same input, so a pass means the fuse did the work.
// On Linux (1.0) it checks dist/Maxwell/maxwell from tools/build-linux.cjs. Electron has
// no ASAR integrity there, so instead of the changed app.asar it checks that an app folder
// put in place of app.asar is refused (the only-app.asar fuse).
// Run after npm run build (Windows) or node tools/build-linux.cjs (Linux): node tools/fuse-check.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const asar = require('@electron/asar');

const root = path.resolve(__dirname, '..');
const app = path.join(root, 'dist', 'Maxwell');
const windows = process.platform === 'win32', mac = process.platform === 'darwin', linux = !windows && !mac;
// macOS (1.0): Maxwell.app from tools/build-mac.cjs; the fuse wire is in Electron Framework.
const bundle = path.join(app, 'Maxwell.app');
const exe = mac ? path.join(bundle, 'Contents', 'MacOS', 'Maxwell') : path.join(app, windows ? 'Maxwell.exe' : 'maxwell');
const wireFile = mac ? path.join(bundle, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework') : exe;
const NAME = mac ? 'Maxwell.app' : path.basename(exe);
const archive = mac ? path.join(bundle, 'Contents', 'Resources', 'app.asar') : path.join(app, 'resources', 'app.asar');
const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
// Index: run as node, cookie encryption, NODE_OPTIONS, --inspect, ASAR integrity, only app.asar.
const WANT = { 0: '1', 2: '0', 3: '0', 4: linux ? '0' : '1', 5: '1' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function wire(bytes) {
  const at = bytes.indexOf(Buffer.from(SENTINEL));
  assert(at >= 0, 'No fuse wire in ' + NAME);
  const start = at + SENTINEL.length;
  return bytes.slice(start + 2, start + 2 + bytes[start + 1]).toString('ascii');
}
function integrityRecord(bytes) {
  const { NtExecutable, NtExecutableResource } = require('resedit');
  const res = NtExecutableResource.from(NtExecutable.from(bytes, { ignoreCert: true }));
  const entry = res.entries.find(e => e.type === 'INTEGRITY' && e.id === 'ELECTRONASAR');
  assert(entry, 'No INTEGRITY/ELECTRONASAR resource in ' + NAME);
  return JSON.parse(Buffer.from(entry.bin).toString('utf8'));
}
const headerHash = file => crypto.createHash('sha256').update(asar.getRawHeader(file).headerString).digest('hex');

// A copy of a folder, all but one file, as hard links (copies across drives).
function linkTree(from, to, skip, rel = '') {
  fs.mkdirSync(path.join(to, rel), { recursive: true });
  for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) linkTree(from, to, skip, r);
    else if (r !== skip) {
      try { fs.linkSync(path.join(from, r), path.join(to, r)); }
      catch { fs.copyFileSync(path.join(from, r), path.join(to, r)); fs.chmodSync(path.join(to, r), fs.statSync(path.join(from, r)).mode); }
    }
  }
}

function clean(env) {
  const out = { ...env };
  for (const k of Object.keys(out)) if (/^(ELECTRON_|NODE_OPTIONS$)/i.test(k)) delete out[k];
  return out;
}

// Start a Maxwell.exe with the build-check switch: main.cjs loads Maxwell's modules from
// app.asar, prints its version and exits before it opens a profile or takes the
// single-instance lock, so the user's own Maxwell is never touched.
function probe(file, waitMs) {
  const r = spawnSync(file, ['--fuse-probe'], { env: { ...clean(process.env), MAXWELL_FUSE_PROBE: '1' }, windowsHide: true, encoding: 'utf8', timeout: waitMs });
  return { line: /maxwell-fuse-probe (\S+)/.exec(r.stdout || '')?.[1] || '', code: r.status, timedOut: r.error?.code === 'ETIMEDOUT' };
}

function runAsNode(file, args, env = {}) {
  return spawnSync(file, args, { env: { ...clean(process.env), ELECTRON_RUN_AS_NODE: '1', ...env }, windowsHide: true, encoding: 'utf8', timeout: 30_000 });
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-fuses-'));
  const results = [];
  const ok = line => { results.push(line); console.log('ok   ' + line); };
  try {
    const bytes = fs.readFileSync(wireFile);
    const fuses = wire(bytes);
    for (const [i, v] of Object.entries(WANT)) assert.equal(fuses[i], v, 'Fuse ' + i + ' is ' + fuses[i] + ', expected ' + v + ' (wire ' + fuses + ')');
    ok('fuses ' + fuses + ': run as Node on, NODE_OPTIONS off, --inspect off, ASAR integrity ' + (linux ? 'off (not on Linux)' : 'on') + ', only app.asar on');
    if (mac) {
      // Info.plist ElectronAsarIntegrity: { "Resources/app.asar": { algorithm, hash } }.
      const record = JSON.parse(spawnSync('plutil', ['-extract', 'ElectronAsarIntegrity', 'json', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8' }).stdout || '{}');
      assert.deepEqual(Object.keys(record), ['Resources/app.asar'], 'Info.plist has no integrity record for app.asar');
      assert.equal(record['Resources/app.asar'].algorithm, 'SHA256');
      assert.equal(record['Resources/app.asar'].hash, headerHash(archive), 'The integrity record does not match app.asar');
      ok('integrity record in Info.plist matches the app.asar header');
    }
    if (windows) {
      const [record] = integrityRecord(bytes);
      assert.deepEqual({ file: record.file, alg: record.alg }, { file: 'resources\\app.asar', alg: 'SHA256' });
      assert.equal(record.value, headerHash(archive), 'The integrity record does not match app.asar');
      ok('integrity record matches the app.asar header');
    }

    const real = probe(exe, 60_000);
    assert.equal(real.line, require('../package.json').version, NAME + ' did not load its modules' + (real.timedOut ? ' (timed out)' : ' (exit ' + real.code + ')'));
    assert.equal(real.code, 0);
    ok(NAME + ' loads its modules from ' + (linux ? '' : 'the checked ') + 'app.asar');

    // A copy of the app without its app.asar (macOS: the whole bundle, links kept).
    const copy = path.join(temp, 'changed-app');
    if (mac) spawnSync('ditto', [bundle, path.join(copy, 'Maxwell.app')], { stdio: 'inherit' });
    else linkTree(app, copy, path.join('resources', 'app.asar'));
    if (linux) {
      // A loose app folder in place of app.asar, which would print the probe line if it ran.
      // The control: plain Electron, with its default app taken out, runs the same folder.
      const plain = path.join(temp, 'plain-electron'), electron = require('electron');
      linkTree(path.dirname(electron), plain, path.join('resources', 'default_app.asar'));
      for (const dir of [copy, plain]) {
        const loose = path.join(dir, 'resources', 'app');
        fs.mkdirSync(loose, { recursive: true });
        fs.writeFileSync(path.join(loose, 'package.json'), JSON.stringify({ name: 'loose', main: 'main.js' }));
        fs.writeFileSync(path.join(loose, 'main.js'), 'process.stdout.write("maxwell-fuse-probe loose\\n", () => process.exit(0));');
      }
      assert.equal(probe(path.join(plain, path.basename(electron)), 30_000).line, 'loose', 'Control failed: plain Electron did not run the app folder');
      const folder = probe(path.join(copy, NAME), 30_000);
      assert.notEqual(folder.line, 'loose', NAME + ' ran an app folder in place of app.asar');
      ok('an app folder in place of app.asar is refused (' + (folder.timedOut ? 'stopped after 30 s' : 'exit ' + folder.code) + '; plain Electron ran it)');
    } else {
    const changed = fs.readFileSync(archive);
    const size = changed.readUInt32LE(12), at = changed.indexOf('"NOTICE"', 16);
    assert(at > 0 && at < 16 + size, 'No NOTICE entry in the app.asar header');
    changed[at + 6] = 'F'.charCodeAt(0);
    fs.writeFileSync(mac ? path.join(copy, 'Maxwell.app', 'Contents', 'Resources', 'app.asar') : path.join(copy, 'resources', 'app.asar'), changed);
    const tampered = probe(mac ? path.join(copy, 'Maxwell.app', 'Contents', 'MacOS', 'Maxwell') : path.join(copy, 'Maxwell.exe'), 30_000);
    assert.equal(tampered.line, '', NAME + ' ran Maxwell with a changed app.asar');
    assert(!tampered.timedOut && tampered.code !== 0, NAME + ' with a changed app.asar did not stop (exit ' + tampered.code + ')');
    ok('a changed app.asar is refused before Maxwell runs (exit ' + tampered.code + ')');
    }

    const version = runAsNode(exe, ['-e', 'process.stdout.write(require(process.argv[1]).version)', path.join(archive, 'package.json')]);
    assert.equal(version.stdout, require('../package.json').version, 'Run as Node failed: ' + (version.stderr || version.error?.message || ''));
    ok('runs as Node and reads app.asar (tool bridge, PDF reader)');

    const marker = path.join(temp, 'node-options-ran.txt'), hook = path.join(temp, 'hook.cjs');
    fs.writeFileSync(hook, 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "ran")');
    const options = { NODE_OPTIONS: '--require ' + JSON.stringify(hook) };
    runAsNode(process.execPath, ['-e', '0'], options);
    assert(fs.existsSync(marker), 'Control failed: plain Node did not run the NODE_OPTIONS hook');
    fs.rmSync(marker);
    runAsNode(exe, ['-e', '0'], options);
    assert(!fs.existsSync(marker), NAME + ' ran code from NODE_OPTIONS');
    ok('NODE_OPTIONS is ignored (plain Node ran the same hook)');

    // --inspect on the app itself. (Run as Node, kept on for the tool bridge, runs any code it
    // is given anyway, and Electron 45 leaves --inspect working there.)
    const inspect = (file, args) => spawnSync(file, ['--inspect=127.0.0.1:0', ...args, '--fuse-probe'],
      { env: { ...clean(process.env), MAXWELL_FUSE_PROBE: '1' }, windowsHide: true, encoding: 'utf8', timeout: 60_000 });
    const control = inspect(require('electron'), [archive]);
    assert.match(control.stderr || '', /Debugger listening/, 'Control failed: plain Electron did not open a debugger');
    assert.match(control.stdout || '', /maxwell-fuse-probe/, 'Control failed: plain Electron did not run app.asar');
    const fused = inspect(exe, []);
    assert.match(fused.stdout || '', /maxwell-fuse-probe/, NAME + ' did not run with --inspect');
    assert.doesNotMatch(fused.stderr || '', /Debugger listening/, NAME + ' opened a debugger for --inspect');
    ok('--inspect is ignored by the app (plain Electron with the same app.asar opened a debugger)');
  } finally {
    for (let i = 0; i < 20; i++) { try { fs.rmSync(temp, { recursive: true, force: true }); break; } catch { await sleep(250); } }
  }
  return results;
}

if (require.main === module) main().then(r => console.log('PASS · ' + r.length + ' checks'), e => { console.error('FAIL: ' + e.message); process.exitCode = 1; });
module.exports = { main, wire, WANT };
