'use strict';
// Checks the built dist/Maxwell/Maxwell.exe (0.96): its Electron fuses, the ASAR
// integrity record, and how it behaves. It starts with a throwaway profile, refuses a
// changed app.asar, still runs as Node for the tool bridge and the PDF reader, and
// ignores NODE_OPTIONS and --inspect. Each "ignored" check first shows that plain Node
// does honour the same input, so a pass means the fuse did the work.
// Run after npm run build: node tools/fuse-check.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const asar = require('@electron/asar');
const { NtExecutable, NtExecutableResource } = require('resedit');

const root = path.resolve(__dirname, '..');
const app = path.join(root, 'dist', 'Maxwell');
const exe = path.join(app, 'Maxwell.exe');
const archive = path.join(app, 'resources', 'app.asar');
const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
// Index: run as node, cookie encryption, NODE_OPTIONS, --inspect, ASAR integrity, only app.asar.
const WANT = { 0: '1', 2: '0', 3: '0', 4: '1', 5: '1' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function wire(bytes) {
  const at = bytes.indexOf(Buffer.from(SENTINEL));
  assert(at >= 0, 'No fuse wire in Maxwell.exe');
  const start = at + SENTINEL.length;
  return bytes.slice(start + 2, start + 2 + bytes[start + 1]).toString('ascii');
}
function integrityRecord(bytes) {
  const res = NtExecutableResource.from(NtExecutable.from(bytes, { ignoreCert: true }));
  const entry = res.entries.find(e => e.type === 'INTEGRITY' && e.id === 'ELECTRONASAR');
  assert(entry, 'No INTEGRITY/ELECTRONASAR resource in Maxwell.exe');
  return JSON.parse(Buffer.from(entry.bin).toString('utf8'));
}
const headerHash = file => crypto.createHash('sha256').update(asar.getRawHeader(file).headerString).digest('hex');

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
    const bytes = fs.readFileSync(exe);
    const fuses = wire(bytes);
    for (const [i, v] of Object.entries(WANT)) assert.equal(fuses[i], v, 'Fuse ' + i + ' is ' + fuses[i] + ', expected ' + v + ' (wire ' + fuses + ')');
    ok('fuses ' + fuses + ': run as Node on, NODE_OPTIONS off, --inspect off, ASAR integrity on, only app.asar on');
    const [record] = integrityRecord(bytes);
    assert.deepEqual({ file: record.file, alg: record.alg }, { file: 'resources\\app.asar', alg: 'SHA256' });
    assert.equal(record.value, headerHash(archive), 'The integrity record does not match app.asar');
    ok('integrity record matches the app.asar header');

    const real = probe(exe, 60_000);
    assert.equal(real.line, require('../package.json').version, 'Maxwell.exe did not load its modules' + (real.timedOut ? ' (timed out)' : ' (exit ' + real.code + ')'));
    assert.equal(real.code, 0);
    ok('Maxwell.exe loads its modules from the checked app.asar');

    // A copy whose app.asar header was changed by one letter. Other files are hard links.
    const copy = path.join(temp, 'changed-app');
    (function link(rel) {
      fs.mkdirSync(path.join(copy, rel), { recursive: true });
      for (const e of fs.readdirSync(path.join(app, rel), { withFileTypes: true })) {
        const r = path.join(rel, e.name);
        if (e.isDirectory()) link(r);
        else if (r !== path.join('resources', 'app.asar')) fs.linkSync(path.join(app, r), path.join(copy, r));
      }
    })('');
    const changed = fs.readFileSync(archive);
    const size = changed.readUInt32LE(12), at = changed.indexOf('"NOTICE"', 16);
    assert(at > 0 && at < 16 + size, 'No NOTICE entry in the app.asar header');
    changed[at + 6] = 'F'.charCodeAt(0);
    fs.writeFileSync(path.join(copy, 'resources', 'app.asar'), changed);
    const tampered = probe(path.join(copy, 'Maxwell.exe'), 30_000);
    assert.equal(tampered.line, '', 'Maxwell.exe ran Maxwell with a changed app.asar');
    assert(!tampered.timedOut && tampered.code !== 0, 'Maxwell.exe with a changed app.asar did not stop (exit ' + tampered.code + ')');
    ok('a changed app.asar is refused before Maxwell runs (exit ' + tampered.code + ')');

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
    assert(!fs.existsSync(marker), 'Maxwell.exe ran code from NODE_OPTIONS');
    ok('NODE_OPTIONS is ignored (plain Node ran the same hook)');

    // --inspect on the app itself. (Run as Node, kept on for the tool bridge, runs any code it
    // is given anyway, and Electron 45 leaves --inspect working there.)
    const inspect = (file, args) => spawnSync(file, ['--inspect=127.0.0.1:0', ...args, '--fuse-probe'],
      { env: { ...clean(process.env), MAXWELL_FUSE_PROBE: '1' }, windowsHide: true, encoding: 'utf8', timeout: 60_000 });
    const control = inspect(require('electron'), [archive]);
    assert.match(control.stderr || '', /Debugger listening/, 'Control failed: plain Electron did not open a debugger');
    assert.match(control.stdout || '', /maxwell-fuse-probe/, 'Control failed: plain Electron did not run app.asar');
    const fused = inspect(exe, []);
    assert.match(fused.stdout || '', /maxwell-fuse-probe/, 'Maxwell.exe did not run with --inspect');
    assert.doesNotMatch(fused.stderr || '', /Debugger listening/, 'Maxwell.exe opened a debugger for --inspect');
    ok('--inspect is ignored by the app (plain Electron with the same app.asar opened a debugger)');
  } finally {
    for (let i = 0; i < 20; i++) { try { fs.rmSync(temp, { recursive: true, force: true }); break; } catch { await sleep(250); } }
  }
  return results;
}

if (require.main === module) main().then(r => console.log('PASS · ' + r.length + ' checks'), e => { console.error('FAIL: ' + e.message); process.exitCode = 1; });
module.exports = { main, wire, WANT };
