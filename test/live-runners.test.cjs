'use strict';
require('./own-temp.cjs'); // nothing left in %TEMP%
// Running live checks (0.75): results are recorded as automatic, a check that
// cannot run here is reported without a record, and errors become a failure.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { spawn } = childProcess;
const runners = require('../src/live-runners.cjs');
const live = require('../src/live-checks.cjs');

const host = () => ({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-runner-')), clis: {} });
// Replaces obj[key] for one test. Restores run newest first from a single hook, so stubbing
// the same key twice in a test still ends with the original, never an earlier fake (1.2).
const undo = new WeakMap();
function stub(t, obj, key, value) {
  let stack = undo.get(t);
  if (!stack) { stack = []; undo.set(t, stack); t.after(() => { while (stack.length) stack.pop()(); }); }
  const had = Object.hasOwn(obj, key), saved = obj[key];
  stack.push(() => { if (had) obj[key] = saved; else delete obj[key]; });
  if (value === undefined) delete obj[key]; else obj[key] = value;
}
function swap(t, id, fn) { stub(t, runners.RUNNERS, id, fn); }

test('every automatic check is a live check, and the guided ones have no runner', () => {
  assert.equal(typeof runners.RUNNERS['easy-swarm'], 'function', 'Easy Swarm runs since 0.77');
  const ids = live.CHECKS.map(c => c.id);
  for (const id of Object.keys(runners.AUTO)) { assert.ok(ids.includes(id), id); assert.equal(typeof runners.RUNNERS[id], 'function', id); }
  assert.deepEqual(Object.keys(runners.SELF), ['update']);
  for (const id of ['colab-a', 'update']) assert.ok(!runners.RUNNERS[id], id);
  const listed = live.list(host().dir);
  assert.equal(listed.find(c => c.id === 'ocr').auto, runners.AUTO.ocr);
  assert.equal(listed.find(c => c.id === 'update').self, runners.SELF.update);
  assert.equal(listed.find(c => c.id === 'colab-a').auto, '');
});

test('a run records its result as automatic, with the version', async t => {
  const h = host();
  swap(t, 'ocr', async () => ({ result: 'pass', note: 'read it' }));
  assert.deepEqual(await runners.run('ocr', { host: h, version: '0.75.0' }), { ran: true, result: 'pass', note: 'read it' });
  const last = live.list(h.dir).find(c => c.id === 'ocr').last;
  assert.equal(last.result, 'pass');
  assert.equal(last.note, 'Automatic: read it');
  assert.equal(last.version, '0.75.0');
});

test('a check that cannot run here is not recorded; an error is a recorded failure', async t => {
  const h = host();
  await assert.rejects(runners.run('grok-pictures', { host: h, version: '0.75.0' }).then(r => { if (!r.ran) throw Error(r.note); }), /Grok Build is not installed/);
  assert.equal(live.list(h.dir).find(c => c.id === 'grok-pictures').last, null);
  swap(t, 'ocr', async () => { throw Error('Boom at C:\\Users\\x\\file.png'); });
  const r = await runners.run('ocr', { host: h, version: '0.75.0' });
  assert.equal(r.result, 'fail');
  assert.equal(live.list(h.dir).find(c => c.id === 'ocr').last.note, 'Automatic: Boom at <path>');
  await assert.rejects(runners.run('colab-a', { host: h, version: '0.75.0' }), /needs you/);
});

test('one check runs at a time', async t => {
  const h = host();
  let release;
  swap(t, 'ocr', () => new Promise(r => { release = () => r({ result: 'pass', note: '' }); }));
  const first = runners.run('ocr', { host: h, version: '0.75.0' });
  await assert.rejects(runners.run('ocr', { host: h, version: '0.75.0' }), /already running/);
  release();
  await first;
});

test('PCM16 WAV samples become floats and words compare loosely', () => {
  const data = Buffer.alloc(8); data.writeInt16LE(16384, 0); data.writeInt16LE(-32768, 2);
  const head = Buffer.alloc(36); head.write('RIFF', 0); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  const chunk = Buffer.alloc(8); chunk.write('data', 0); chunk.writeUInt32LE(4, 4);
  const samples = runners.pcm16(Buffer.concat([head, chunk, data.subarray(0, 4)]));
  assert.deepEqual([...samples], [0.5, -1]);
  assert.throws(() => runners.pcm16(Buffer.alloc(44)), /could not be read/);
  assert.deepEqual(runners.words('The QUICK, brown fox.'), ['the', 'quick', 'brown', 'fox']);
});

test('PCM16 skips padded metadata and reads only complete samples from a short recording', () => {
  const recording = wav([-16384, 8192, 32767]);
  // An odd-sized WAV chunk has a padding byte outside its declared size (1.2).
  const metadata = Buffer.from('JUNK\x03\0\0\0abc\0', 'ascii');
  const bytes = Buffer.concat([recording.subarray(0, 36), metadata, recording.subarray(36)]);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  assert.deepEqual([...runners.pcm16(bytes.subarray(0, -1))], [-0.5, 0.25]);
});

test('Easy Swarm needs two signed-in coding assistants, and says so without recording', async () => {
  const h = { ...host(), view: () => ({ connections: { claude: { available: true, signedIn: true }, codex: { available: false } } }) };
  const r = await runners.run('easy-swarm', { host: h, version: '0.77.0' });
  assert.deepEqual(r, { ran: false, note: 'Easy Swarm needs two signed-in coding assistants; this PC has only Claude.' });
  assert.equal(live.list(h.dir).find(c => c.id === 'easy-swarm').last, null);
});

test('Easy Swarm skips the check before opening a chat if every assistant is unavailable or signed out', async () => {
  const { h, calls } = swarmHost({ connections: { claude: { available: false }, codex: { available: true, signedIn: false } } });
  assert.deepEqual(await runners.run('easy-swarm', { host: h }), { ran: false, note: 'Easy Swarm needs two signed-in coding assistants; this PC has none.' });
  assert.deepEqual(calls, []);
  assert.equal(live.list(h.dir).find(c => c.id === 'easy-swarm').last, null);
});

test('Easy Swarm identifies the only available assistant even without a display name', async t => {
  stub(t, require('../src/core.cjs'), 'labels', {});
  const { h } = swarmHost({ connections: { codex: { available: true } } });
  assert.deepEqual(await runners.run('easy-swarm', { host: h }), { ran: false, note: 'Easy Swarm needs two signed-in coding assistants; this PC has only codex.' });
});

test('OpenCode passes even when Windows still holds its folder at cleanup (0.82.2)', async () => {
  let held = '';
  const h = { dir: host().dir, clis: { opencode: { available: true } }, options: id => ({ id, model: '' }),
    cli: { async runCli({ cwd, prompt }) {
      fs.writeFileSync(path.join(cwd, 'live-check.txt'), /exactly: (\S+)/.exec(prompt)[1]);
      // Like OpenCode shutting down: a process still running in the folder after the reply ends
      // makes Windows refuse to delete it for a moment.
      held = cwd;
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 800)'], { cwd, stdio: 'ignore' });
      await new Promise(r => child.once('spawn', r));
      return { text: 'done' };
    } } };
  const out = await runners.RUNNERS.opencode({ host: h });
  assert.equal(out.result, 'pass', out.note);
  assert.ok(!fs.existsSync(held), 'the folder is removed once released');
});

test('discard never throws', async () => {
  await assert.doesNotReject(runners.discard(path.join(os.tmpdir(), 'maxwell-missing-' + Date.now())));
});

test('a folder still locked after cleanup retries is left for a later sweep', async t => {
  const dir = host().dir;
  const held = fs.mkdtempSync(path.join(dir, 'maxwell-live-opencode-'));
  const other = fs.mkdtempSync(path.join(dir, 'maxwell-live-grok-'));
  const now = Math.max(fs.statSync(held).mtimeMs, fs.statSync(other).mtimeMs) + 3600_000;
  const busy = Object.assign(Error('in use'), { code: 'EPERM' });
  const remove = t.mock.method(fs.promises, 'rm', async () => { throw busy; });
  await assert.doesNotReject(runners.discard(held));
  assert.equal(remove.mock.calls[0].arguments[0], held);

  const rmSync = fs.rmSync;
  const sweepRemove = t.mock.method(fs, 'rmSync', (file, opts) => {
    if (file === held) throw busy;
    return rmSync(file, opts);
  });
  assert.equal(runners.sweep({ dir, now }), 1);
  assert.deepEqual(fs.readdirSync(dir), [path.basename(held)]);
  sweepRemove.mock.restore();
  assert.equal(runners.sweep({ dir, now }), 1);
  assert.deepEqual(fs.readdirSync(dir), []);
});

// ---- Runner paths without the real tools (1.2) ----
// Each fake stands in for one outside thing (Electron, a CLI, the MCP server, Windows speech,
// the swarm) and records what the runner asked of it, so the tests check what the runner does.

const leftovers = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('maxwell-live-'));

// Only skip the pause between screenshots. A run still gets its own timeout.
function skipCaptureDelays(t) {
  const wait = global.setTimeout;
  t.mock.method(global, 'setTimeout', (fn, ms, ...args) => wait(fn, ms === 300 ? 0 : ms, ...args));
}

// A hidden window whose first `throws` captures fail and next `empties` come back blank.
function fakeElectron({ empties = 0, throws = 0 } = {}) {
  const seen = { urls: [], options: null, captures: 0, destroyed: 0, png: Buffer.from('png-' + Math.random()) };
  class BrowserWindow {
    constructor(options) {
      seen.options = options; this.dead = false;
      this.webContents = { capturePage: async () => {
        seen.captures++;
        if (seen.captures <= throws) throw Error('GPU busy');
        if (seen.captures <= throws + empties) return { isEmpty: () => true };
        return { isEmpty: () => false, toPNG: () => seen.png };
      } };
    }
    async loadURL(url) { seen.urls.push(url); }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; seen.destroyed++; }
  }
  seen.text = () => /^<body[^>]*>(.*)<\/body>$/s.exec(decodeURIComponent(seen.urls.at(-1).split(',')[1]))[1];
  return { electron: { BrowserWindow }, seen };
}

test('sweep removes only this app\'s hour-old check folders and never follows a link', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-sweep-'));
  const now = Date.now() + 2 * 3600_000;
  const make = name => { fs.mkdirSync(path.join(dir, name)); return path.join(dir, name); };
  make('maxwell-live-ocr-abc123');
  fs.writeFileSync(path.join(make('maxwell-live-easy-swarm-Z9y8X7'), 'a.txt'), 'x');
  const young = make('maxwell-live-ocr-young1');
  fs.utimesSync(young, new Date(now - 600_000), new Date(now - 600_000));
  make('maxwell-live-ocr-abc12'); // five characters: not a mkdtemp name
  make('other-live-ocr-abc123');
  fs.writeFileSync(path.join(dir, 'maxwell-live-ocr-file01'), 'a file, not a folder');
  const target = make('kept-target');
  fs.writeFileSync(path.join(target, 'keep.txt'), 'mine');
  fs.symlinkSync(target, path.join(dir, 'maxwell-live-ocr-link01'), 'junction');

  assert.equal(runners.sweep({ dir, now }), 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['kept-target', 'maxwell-live-ocr-abc12', 'maxwell-live-ocr-file01', 'maxwell-live-ocr-link01', 'maxwell-live-ocr-young1', 'other-live-ocr-abc123']);
  assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'mine', 'a linked folder\'s contents are never touched');
  assert.equal(runners.sweep({ dir: path.join(dir, 'missing'), now }), 0);
});

test('OCR reads the page Maxwell drew and fails with what it read otherwise', async t => {
  skipCaptureDelays(t);
  const ocr = require('../src/ocr.cjs');
  const { electron, seen } = fakeElectron({ empties: 1, throws: 1 });
  let given;
  stub(t, ocr, 'recognize', async input => { given = input; return { text: 'MAXWELL  live-check\nreads this page' }; });
  assert.deepEqual(await runners.RUNNERS.ocr({ electron }), { result: 'pass', note: 'OCR read the test page correctly.' });
  assert.equal(given.type, 'image');
  assert.equal(given.mime, 'image/png');
  assert.equal(given.bytes, seen.png, 'OCR gets the captured page, after a failed and a blank capture');
  assert.equal(seen.captures, 3);
  assert.equal(seen.text(), 'Maxwell live check<br>reads this page');
  assert.equal(seen.options.show, false);
  assert.equal(seen.options.webPreferences.sandbox, true);
  assert.equal(seen.options.webPreferences.javascript, false);
  assert.equal(seen.destroyed, 1);

  stub(t, ocr, 'recognize', async () => ({ text: 'Maxwel1 live chek' }));
  assert.deepEqual(await runners.RUNNERS.ocr({ electron: fakeElectron().electron }), { result: 'fail', note: 'OCR read: Maxwel1 live chek' });
});

test('a page that never draws is a recorded failure, and the window is closed', async t => {
  skipCaptureDelays(t);
  const ocr = require('../src/ocr.cjs');
  stub(t, ocr, 'recognize', async () => { throw Error('OCR should not be asked'); });
  const { electron, seen } = fakeElectron({ empties: Infinity });
  const h = host();
  const r = await runners.run('ocr', { host: h, electron, version: '1.2.2' });
  assert.deepEqual(r, { ran: true, result: 'fail', note: 'Maxwell could not draw the test picture.' });
  assert.equal(seen.captures, 8);
  assert.equal(seen.destroyed, 1);
  assert.equal(live.list(h.dir).find(c => c.id === 'ocr').last.note, 'Automatic: Maxwell could not draw the test picture.');
});

test('Grok Build gets the picture read-only and must name its word', async () => {
  for (const [reply, result] of [[w => '  ' + w.toLowerCase() + '.', 'pass'], [() => 'I see a BANANA', 'fail']]) {
    const { electron, seen } = fakeElectron();
    let asked;
    const h = { dir: host().dir, clis: { grok: { available: true } }, options: id => ({ provider: id, model: 'grok-x' }),
      cli: { async runCli(o) { asked = o; assert.ok(fs.statSync(o.cwd).isDirectory()); return { text: reply(seen.text()) }; } } };
    const signal = new AbortController().signal;
    const out = await runners.RUNNERS['grok-pictures']({ host: h, electron, signal });
    const word = seen.text();
    assert.match(word, /^[A-Z]{6}$/);
    assert.equal(out.result, result, out.note);
    assert.equal(out.note, result === 'pass' ? 'Grok Build read ' + word + ' from the picture.' : 'Grok Build replied "I see a BANANA" for ' + word + '.');
    assert.equal(asked.provider, 'grok');
    assert.equal(asked.model, 'grok-x');
    assert.equal(asked.allowEdits, false);
    assert.equal(asked.accessLevel, 'read');
    assert.equal(asked.signal, signal);
    assert.deepEqual(asked.images, [{ mime: 'image/png', data: seen.png.toString('base64'), name: 'live-check.png' }]);
    assert.ok(!fs.existsSync(asked.cwd), 'the temporary folder is removed');
  }
});

test('Grok Build progress alone cannot pass the check without a final reply', async () => {
  const { electron, seen } = fakeElectron();
  const h = { ...host(), clis: { grok: { available: true } }, options: () => ({}),
    cli: { async runCli({ onStatus, onDelta }) {
      onStatus('Reading');
      onDelta(seen.text());
    } } };
  const result = await runners.run('grok-pictures', { host: h, electron });
  assert.deepEqual(result, { ran: true, result: 'fail', note: 'Grok Build replied "" for ' + seen.text() + '.' });
  assert.equal(live.list(h.dir).find(c => c.id === 'grok-pictures').last.result, 'fail');
});

test('OpenCode fails when the file is missing or holds something else, and asks for project edits', async () => {
  const cases = [[() => {}, 'OpenCode did not create the file.'], [cwd => fs.writeFileSync(path.join(cwd, 'live-check.txt'), 'maxwell-0000000\n'), 'The file held "maxwell-0000000".']];
  for (const [act, note] of cases) {
    let asked;
    const h = { dir: host().dir, clis: { opencode: { available: true } }, options: id => ({ provider: id }),
      cli: { async runCli(o) { asked = o; act(o.cwd); return { text: 'done' }; } } };
    assert.deepEqual(await runners.RUNNERS.opencode({ host: h }), { result: 'fail', note });
    assert.equal(asked.provider, 'opencode');
    assert.equal(asked.allowEdits, true);
    assert.equal(asked.accessLevel, 'edit');
    assert.equal(asked.chatAccess, 'project');
    assert.match(asked.prompt, /live-check\.txt .*exactly: maxwell-\d{7}\n/s);
    assert.ok(!fs.existsSync(asked.cwd));
  }
  const r = await runners.run('opencode', { host: host(), version: '1.2.2' });
  assert.deepEqual(r, { ran: false, note: 'OpenCode is not installed. Install it from Connections, then run this check again.' });
});

// The Time server stand-in refuses to list or call before it is connected.
function fakeMcp(t, { tools = [{ name: 'get_current_time' }], answer = { text: '{"timezone":"Asia/Tokyo"}' }, resolve, connectError } = {}) {
  const presets = require('../src/mcp-presets.cjs'), mcp = require('../src/mcp-client.cjs');
  const log = [], seen = {};
  stub(t, presets, 'resolvePreset', async (id, opts) => {
    seen.id = id; seen.opts = opts; seen.workExisted = fs.statSync(opts.work).isDirectory();
    if (resolve) return resolve();
    return { config: { command: 'uvx', args: ['mcp-server-time'] } };
  });
  stub(t, mcp, 'McpClient', class {
    constructor(config, opts) { log.push(['new', config.command, opts.timeoutMs]); }
    async connect() {
      log.push('connect');
      // Listing tools has to wait for the server's handshake to finish.
      await new Promise(r => setImmediate(r));
      if (connectError) throw connectError;
      this.on = true;
    }
    async list() { if (!this.on) throw Error('not connected'); log.push('list'); return { tools }; }
    async callTool(name, args) { if (!this.on) throw Error('not connected'); log.push(['call', name, args]); return answer; }
    async close() { log.push('close'); throw Error('already closed'); }
  });
  return { log, seen };
}

test('the Time starter connects, lists, asks for Tokyo, and always closes and cleans up', async t => {
  const h = host();
  const { log, seen } = fakeMcp(t);
  assert.deepEqual(await runners.RUNNERS['mcp-starter']({ host: h }), { result: 'pass', note: 'The Time starter server connected and answered a tool call.' });
  assert.deepEqual(log, [['new', 'uvx', 240_000], 'connect', 'list', ['call', 'get_current_time', { timezone: 'Asia/Tokyo' }], 'close']);
  assert.equal(seen.id, 'time');
  assert.equal(seen.opts.profile, h.dir);
  assert.ok(seen.workExisted);
  assert.ok(!fs.existsSync(seen.opts.work), 'the work folder is removed');
});

test('the Time starter fails without its tool or with a wrong answer', async t => {
  const a = fakeMcp(t, { tools: [{ name: 'convert_time' }] });
  assert.deepEqual(await runners.RUNNERS['mcp-starter']({ host: host() }), { result: 'fail', note: 'The Time server did not offer get_current_time.' });
  assert.deepEqual(a.log.slice(-2), ['list', 'close'], 'no call without the tool, and the client still closes');
  fakeMcp(t, { answer: { isError: true, text: 'Asia/Tokyo is unknown' } });
  assert.deepEqual(await runners.RUNNERS['mcp-starter']({ host: host() }), { result: 'fail', note: 'The Time server answered: Asia/Tokyo is unknown' });
  fakeMcp(t, { answer: { text: 'Europe/London 12:00' } });
  assert.deepEqual(await runners.RUNNERS['mcp-starter']({ host: host() }), { result: 'fail', note: 'The Time server answered: Europe/London 12:00' });
});

test('a Time server connection failure is recorded even if closing also fails', async t => {
  const h = host();
  const { log, seen } = fakeMcp(t, { connectError: Error('Handshake failed') });
  const out = await runners.run('mcp-starter', { host: h });
  assert.deepEqual(out, { ran: true, result: 'fail', note: 'Handshake failed' });
  assert.deepEqual(log, [['new', 'uvx', 240_000], 'connect', 'close']);
  assert.ok(!fs.existsSync(seen.opts.work));
  assert.equal(live.list(h.dir).find(c => c.id === 'mcp-starter').last.note, 'Automatic: Handshake failed');
});

test('the Time starter is skipped, not recorded, when its server cannot be set up', async t => {
  const h = host();
  const { log, seen } = fakeMcp(t, { resolve: () => { throw Error('uv is not installed.'); } });
  assert.deepEqual(await runners.run('mcp-starter', { host: h, version: '1.2.2' }), { ran: false, note: 'uv is not installed.' });
  assert.deepEqual(log, [], 'no client is made');
  assert.ok(!fs.existsSync(seen.opts.work));
  assert.equal(live.list(h.dir).find(c => c.id === 'mcp-starter').last, null);
});

// ---- Moonshine ----
function wav(ints) {
  const data = Buffer.alloc(ints.length * 2);
  ints.forEach((v, i) => data.writeInt16LE(v, i * 2));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
// Never zero, so the speech cannot be mistaken for the silence after it.
const SPOKEN = Array.from({ length: 20000 }, (_, i) => ((i * 37) % 2000) - 1000 || 7);

function fakeVoice(t, { ready = true, heard = ['The quick brown fox', 'jumps over the lazy dog.'], speech = true, engineError, killError } = {}) {
  const model = require('../src/voice-model.cjs'), moon = require('../src/voice-moonshine.cjs');
  const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-model-'));
  const seen = { downloads: [], spoken: null, posted: [], killed: 0, fetched: [] };
  stub(t, model, 'status', () => ({ ready, dir: modelDir }));
  stub(t, model, 'download', async (dir, opts) => { seen.downloads.push({ dir, opts }); await opts.fetch('https://example.invalid/model'); });
  stub(t, moon, 'vadCopy', dir => path.join(dir, 'silero_vad.onnx'));
  stub(t, childProcess, 'spawnSync', (cmd, args, opts) => {
    seen.spoken = { cmd, say: opts.env.MAXWELL_SAY, file: opts.env.MAXWELL_WAV };
    if (!speech) return { status: 1 };
    fs.writeFileSync(opts.env.MAXWELL_WAV, wav(SPOKEN));
    return { status: 0 };
  });
  const electron = {
    net: { fetch: async (...a) => { seen.fetched.push(a); return { ok: true }; } },
    utilityProcess: { fork(file, args, opts) {
      seen.fork = { file, opts };
      const child = new EventEmitter();
      child.kill = () => { seen.killed++; if (killError) throw killError; };
      child.postMessage = m => {
        seen.posted.push(m);
        if (m.type === 'start') setImmediate(() => {
          seen.beforeReady = seen.posted.slice();
          child.emit('message', engineError ? { type: 'error', ...engineError } : { type: 'ready' });
        });
        if (m.type === 'stop' && heard) setImmediate(() => { for (const text of heard) child.emit('message', { type: 'text', text }); child.emit('exit'); });
        if (m.type === 'audio') seen.gotAudio?.();
      };
      return child;
    } }
  };
  return { electron, seen, modelDir };
}

test('Moonshine gets the spoken sentence followed by a second of silence, and passes when it hears it', async t => {
  const { electron, seen, modelDir } = fakeVoice(t);
  const out = await runners.RUNNERS.moonshine({ host: host(), electron });
  assert.deepEqual(out, { result: 'pass', note: 'Moonshine heard "The quick brown fox jumps over the lazy dog.".' });
  assert.deepEqual(seen.downloads, [], 'a ready model is not downloaded again');
  assert.equal(seen.spoken.cmd, 'powershell.exe');
  assert.equal(seen.spoken.say, 'The quick brown fox jumps over the lazy dog.');
  assert.equal(path.basename(seen.fork.file), 'voice-engine.cjs');

  const [start, ...rest] = seen.posted;
  assert.deepEqual(start, { type: 'start', files: { encoder: path.join(modelDir, 'encoder_model.ort'), decoder: path.join(modelDir, 'decoder_model_merged.ort'), tokens: path.join(modelDir, 'tokens.txt'), vad: path.join(modelDir, 'silero_vad.onnx') } });
  assert.deepEqual(seen.beforeReady, [start], 'audio waits until the model is ready');
  assert.deepEqual(rest.at(-1), { type: 'stop' });
  const chunks = rest.slice(0, -1);
  assert.ok(chunks.length > 0 && chunks.every(m => m.type === 'audio' && m.samples.length > 0 && m.samples.length <= 16000), 'audio goes in chunks of up to a second');
  const sent = chunks.flatMap(m => [...m.samples]);
  assert.equal(sent.length, SPOKEN.length + 16000);
  assert.deepEqual(sent.slice(0, SPOKEN.length), SPOKEN.map(v => Math.fround(v / 32768)), 'first the speech itself');
  assert.ok(sent.slice(SPOKEN.length).every(v => v === 0), 'then a second of silence');
  assert.ok(!fs.existsSync(seen.spoken.file), 'the speech folder is removed');
});

test('Moonshine allows two missed words, not three', async t => {
  const two = fakeVoice(t, { heard: ['quick brown fox jumps over lazy dog'] });
  assert.equal((await runners.RUNNERS.moonshine({ host: host(), electron: two.electron })).result, 'pass');
  const three = fakeVoice(t, { heard: ['quick brown fox jumps over lazy'] });
  assert.deepEqual(await runners.RUNNERS.moonshine({ host: host(), electron: three.electron }), { result: 'fail', note: 'Moonshine heard: quick brown fox jumps over lazy' });
  const none = fakeVoice(t, { heard: [] });
  assert.deepEqual(await runners.RUNNERS.moonshine({ host: host(), electron: none.electron }), { result: 'fail', note: 'Moonshine heard: nothing' });
});

test('Moonshine downloads its model first when it is not ready, through Electron\'s network', async t => {
  const h = host();
  const { electron, seen } = fakeVoice(t, { ready: false });
  const signal = new AbortController().signal;
  assert.equal((await runners.RUNNERS.moonshine({ host: h, electron, signal })).result, 'pass');
  assert.equal(seen.downloads.length, 1);
  assert.equal(seen.downloads[0].dir, h.dir);
  assert.equal(seen.downloads[0].opts.signal, signal);
  assert.deepEqual(seen.fetched, [['https://example.invalid/model']]);
});

test('Moonshine is skipped without Windows speech, and an engine error is a failure', async t => {
  const h = host();
  const mute = fakeVoice(t, { speech: false });
  const r = await runners.run('moonshine', { host: h, electron: mute.electron, version: '1.2.2' });
  assert.deepEqual(r, { ran: false, note: 'Windows speech synthesis is not available on this PC, so Moonshine cannot be checked automatically.' });
  assert.equal(mute.seen.fork, undefined, 'the engine is not started');
  assert.equal(live.list(h.dir).find(c => c.id === 'moonshine').last, null);

  const { electron, seen } = fakeVoice(t, { engineError: { code: 'no-model' } });
  const e = await runners.run('moonshine', { host: h, electron, version: '1.2.2' });
  assert.deepEqual(e, { ran: true, result: 'fail', note: 'Moonshine could not run: no-model' });
  assert.equal(seen.killed, 1);
  assert.deepEqual(leftovers(), []);
});

test('Moonshine reports the engine error even if the process has already exited', async t => {
  const { electron, seen } = fakeVoice(t, { engineError: { code: 'MODEL', detail: 'Missing decoder' }, killError: Error('Already exited') });
  await assert.rejects(runners.RUNNERS.moonshine({ host: host(), electron }), { message: 'Moonshine could not run: Missing decoder' });
  assert.equal(seen.killed, 1);
  assert.deepEqual(seen.posted.map(m => m.type), ['start']);
  assert.ok(!fs.existsSync(path.dirname(seen.spoken.file)));
});

test('stopping Moonshine ends the engine and rejects', async t => {
  const { electron, seen } = fakeVoice(t, { heard: null });
  const controller = new AbortController();
  seen.gotAudio = () => controller.abort();
  await assert.rejects(runners.RUNNERS.moonshine({ host: host(), electron, signal: controller.signal }), { message: 'Stopped.' });
  assert.equal(seen.killed, 1);
});

// ---- run() ----
test('a check that runs past five minutes is stopped and recorded, and the next one can run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = host();
  let signal;
  swap(t, 'ocr', o => new Promise((_, reject) => { signal = o.signal; o.signal.addEventListener('abort', () => reject(Error('aborted'))); }));
  const pending = runners.run('ocr', { host: h, version: '1.2.2' });
  t.mock.timers.tick(5 * 60_000 - 1);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.deepEqual(await pending, { ran: true, result: 'fail', note: 'Stopped after 5 minutes.' });
  assert.equal(live.list(h.dir).find(c => c.id === 'ocr').last.note, 'Automatic: Stopped after 5 minutes.');

  swap(t, 'ocr', async () => { throw 'plain words'; });
  assert.deepEqual(await runners.run('ocr', { host: h, version: '1.2.2' }), { ran: true, result: 'fail', note: 'plain words' });
  const recorded = [];
  swap(t, 'ocr', async () => ({ result: 'pass', note: 'ok' }));
  await runners.run('ocr', { host: h, version: '1.2.2', record: (...a) => recorded.push(a) });
  assert.deepEqual(recorded, [[h.dir, 'ocr', 'pass', 'Automatic: ok', '1.2.2']]);
});

test('only real runners run, not inherited names', async () => {
  for (const id of ['toString', 'constructor', '__proto__']) await assert.rejects(runners.run(id, { host: host(), version: '1.2.2' }), /needs you/, id);
});

test('stubs restore the original even when one key is stubbed twice', async t => {
  const obj = { a: 1 };
  await t.test('inner', t2 => { stub(t2, obj, 'a', 2); stub(t2, obj, 'a', 3); stub(t2, obj, 'b', 4); });
  assert.deepEqual(obj, { a: 1 });
});

// ---- Easy Swarm ----
const hasGit = childProcess.spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
// Git in these tests sees no user, system or XDG config, no templates (so no hooks), no global
// ignore or attributes files, and no GIT_* variables from an outer repository or hook.
function isolateGit(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-git-home-'));
  fs.writeFileSync(path.join(home, '.gitconfig'), '');
  fs.mkdirSync(path.join(home, 'templates'));
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) stub(t, process.env, key, undefined);
  stub(t, process.env, 'HOME', home);
  stub(t, process.env, 'XDG_CONFIG_HOME', path.join(home, 'xdg'));
  stub(t, process.env, 'GIT_CONFIG_GLOBAL', path.join(home, '.gitconfig'));
  stub(t, process.env, 'GIT_CONFIG_NOSYSTEM', '1');
  stub(t, process.env, 'GIT_ATTR_NOSYSTEM', '1');
  stub(t, process.env, 'GIT_TEMPLATE_DIR', path.join(home, 'templates'));
}

// A host whose swarm commands record what they were asked. By default a merge writes the
// worker's file into the repository, as a real merge of its branch would.
function swarmHost(opts = {}) {
  const calls = [], pushes = [], seen = {};
  let input;
  const connections = opts.connections || { claude: { available: true, signedIn: false }, codex: { available: true }, grok: { available: true, signedIn: true }, opencode: { available: true } };
  const h = {
    dir: host().dir, saves: 0,
    db: { active: 'mine', threads: [{ uuid: 'mine' }], swarms: [] },
    view: () => ({ connections }),
    save() { h.saves++; },
    push(kind, data) { pushes.push([kind, data]); },
    async command(name, args) {
      calls.push([name, args]);
      const db = h.db, record = () => db.swarms.find(r => r.uuid === args.runId);
      if (name === 'new') { db.threads.push({ uuid: 'temp' }); db.active = 'temp'; return {}; }
      if (name === 'swarmPreview') {
        input = args;
        const chat = db.threads.find(c => c.uuid === db.active);
        seen.folder = chat.folder;
        seen.title = chat.title;
        opts.preview?.(chat.folder);
        return { signature: 'sig-1' };
      }
      if (name === 'swarmStart') {
        assert.equal(args.signature, 'sig-1');
        if (!opts.stayOnTemp) h.swarming = { chat: db.active };
        await new Promise(r => setImmediate(r));
        seen.activeWhileWorking = db.active;
        if (opts.noRecord) return {};
        const rec = { uuid: 'run-1', goal: args.goal, workers: args.assignments.map(a => ({ id: a.id, status: 'done', answer: 'Added   the file.', branch: { name: 'swarm/' + a.id } })) };
        opts.workers?.(rec);
        db.swarms.push({ uuid: 'other-run', goal: 'someone else', workers: [] }, rec);
        return {};
      }
      if (name === 'swarmBranchMerge') {
        assert.ok(record(), 'merge gets the run id');
        const task = input.assignments.find(a => a.id === args.worker).task;
        const [, file, content] = /named (\S+) .*?exactly: ([^\n]+)/s.exec(task);
        if (opts.merge) return { result: opts.merge(args.worker, file, content, seen.folder) };
        fs.writeFileSync(path.join(seen.folder, file), content + '\n');
        return { result: { merged: true } };
      }
      if (name === 'swarmBranchRemove') { record().workers.find(w => w.id === args.worker).branch.removed = true; if (opts.removeFails) throw Error('busy'); return {}; }
      if (name === 'delete') {
        if (opts.deleteFails) throw Error('Chat is busy');
        db.threads = db.threads.filter(c => c.uuid !== db.active);
        db.active = null;
        return {};
      }
      throw Error('unexpected command ' + name);
    }
  };
  return { h, calls, pushes, seen, input: () => input };
}
const named = (calls, name) => calls.filter(c => c[0] === name).map(c => c[1]);
const noGit = !hasGit && 'git is not installed';

test('Easy Swarm runs two signed-in assistants on branches of a fresh repository, then cleans up', { skip: noGit }, async t => {
  isolateGit(t);
  const { h, calls, pushes, seen, input } = swarmHost({ removeFails: true, preview(folder) {
    const git = (...args) => childProcess.execFileSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true }).trim();
    // Compare while both paths exist. On macOS /var can resolve to /private/var.
    assert.equal(fs.realpathSync(git('rev-parse', '--show-toplevel')), fs.realpathSync(folder), 'the chat folder is the repository root');
    assert.equal(git('log', '--format=%s'), 'Start');
    assert.equal(git('branch', '--show-current'), 'main');
    assert.equal(git('ls-files'), 'README.md');
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('config', '--local', 'user.name'), 'Maxwell live check');
    assert.equal(git('config', '--local', 'user.email'), 'live-check@maxwell.invalid');
  } });
  const out = await runners.RUNNERS['easy-swarm']({ host: h });
  assert.deepEqual(out, { result: 'pass', note: 'Codex and Grok Build each worked on a branch, and both merges landed on main.' });
  assert.match(path.basename(seen.folder), /^maxwell-live-swarm-/);
  assert.equal(seen.title, 'Live check · Easy Swarm');

  // The swarm: the first two signed-in assistants (Claude is signed out), on branches.
  const asked = input();
  assert.deepEqual(asked.assignments.map(a => a.id), ['codex', 'grok']);
  assert.equal(asked.write, true);
  assert.equal(asked.branches, true);
  assert.equal(seen.activeWhileWorking, 'mine', 'the user is back on their chat while the swarm works');
  assert.deepEqual(named(calls, 'swarmBranchMerge'), [{ runId: 'run-1', worker: 'codex' }, { runId: 'run-1', worker: 'grok' }]);

  // Cleanup, even though removing a branch failed.
  assert.deepEqual(named(calls, 'swarmBranchRemove'), [{ runId: 'run-1', worker: 'codex', discard: true, confirm: true }, { runId: 'run-1', worker: 'grok', discard: true, confirm: true }]);
  assert.deepEqual(h.db.swarms.map(r => r.uuid), ['other-run'], 'only this run\'s record goes');
  assert.deepEqual(h.db.threads.map(c => c.uuid), ['mine']);
  assert.equal(h.db.active, 'mine');
  assert.deepEqual(named(calls, 'delete'), [], 'the chat the user has open is not deleted');
  assert.deepEqual(pushes, [['refresh', { uuid: 'mine' }], ['refresh', { uuid: 'mine' }]]);
  assert.ok(h.saves >= 2);
  assert.ok(!fs.existsSync(seen.folder), 'the repository is removed');
});

test('Easy Swarm fails when a merged file is missing or different', { skip: noGit }, async t => {
  isolateGit(t);
  const both = swarmHost({ merge: (id, file, content, folder) => {
    if (id === 'grok') fs.writeFileSync(path.join(folder, file), content + ' and more\n');
    return { merged: true };
  } });
  assert.deepEqual(await runners.RUNNERS['easy-swarm']({ host: both.h }), { result: 'fail', note: 'After merging, the file from Codex and Grok Build was missing or different.' });
  assert.ok(!fs.existsSync(both.seen.folder));

  const one = swarmHost({ merge: (id, file, content, folder) => { if (id === 'codex') fs.writeFileSync(path.join(folder, file), content); return { merged: true }; } });
  assert.deepEqual(await runners.RUNNERS['easy-swarm']({ host: one.h }), { result: 'fail', note: 'After merging, the file from Grok Build was missing or different.' });
});

test('Easy Swarm fails on a refused merge or a worker without a branch, and removes only live branches', { skip: noGit }, async t => {
  isolateGit(t);
  const refused = swarmHost({ merge: () => ({ merged: false, reason: 'conflict in README.md' }) });
  assert.deepEqual(await runners.RUNNERS['easy-swarm']({ host: refused.h }), { result: 'fail', note: 'Codex’s branch did not merge: conflict in README.md (done: Added the file.)' });
  assert.deepEqual(named(refused.calls, 'swarmBranchMerge').map(a => a.worker), ['codex'], 'stops at the first refusal');

  const unbranched = swarmHost({ workers: rec => { rec.workers[0].branch.removed = true; rec.workers[1].branch = null; rec.workers[1].status = 'failed'; } });
  assert.deepEqual(await runners.RUNNERS['easy-swarm']({ host: unbranched.h }), { result: 'fail', note: 'Grok Build did not get a branch (failed).' });
  assert.deepEqual(named(unbranched.calls, 'swarmBranchRemove'), [], 'a removed branch and a missing one are left alone');
  assert.deepEqual(unbranched.h.db.swarms.map(r => r.uuid), ['other-run']);
});

test('Easy Swarm reports a missing worker and leaves the user in the chat they switched to', { skip: noGit }, async t => {
  isolateGit(t);
  const { h, calls, pushes, seen } = swarmHost({ workers(record) {
    record.workers.pop();
    h.db.threads.push({ uuid: 'another' });
    h.db.active = 'another';
  } });
  const result = await runners.RUNNERS['easy-swarm']({ host: h });
  assert.deepEqual(result, { result: 'fail', note: 'Grok Build did not get a branch (missing).' });
  assert.deepEqual(named(calls, 'swarmBranchMerge'), [{ runId: 'run-1', worker: 'codex' }]);
  assert.deepEqual(named(calls, 'swarmBranchRemove'), [{ runId: 'run-1', worker: 'codex', discard: true, confirm: true }]);
  assert.deepEqual(h.db.threads.map(c => c.uuid), ['mine', 'another']);
  assert.equal(h.db.active, 'another');
  assert.deepEqual(pushes.at(-1), ['refresh', { uuid: 'another' }]);
  assert.ok(!fs.existsSync(seen.folder));
});

test('a refused swarm merge shows the available explanation and cleans up both branches', { skip: noGit }, async t => {
  isolateGit(t);
  const cases = [
    [{ merged: false, message: 'Branch is busy' }, { error: 'Could not\n  write' }, 'Branch is busy (failed: Could not write)'],
    [undefined, { answer: '' }, 'no changes (failed: )']
  ];
  for (const [merge, worker, explanation] of cases) {
    const { h, calls, seen } = swarmHost({ merge: () => merge, workers(record) {
      Object.assign(record.workers[0], { status: 'failed', ...worker });
    } });
    const out = await runners.RUNNERS['easy-swarm']({ host: h });
    assert.deepEqual(out, { result: 'fail', note: 'Codex’s branch did not merge: ' + explanation });
    assert.deepEqual(named(calls, 'swarmBranchRemove').map(a => a.worker), ['codex', 'grok']);
    assert.deepEqual(h.db.swarms.map(r => r.uuid), ['other-run']);
    assert.ok(!fs.existsSync(seen.folder));
  }
});

test('Easy Swarm returns to the previous chat and removes the repository even if deleting its chat fails', { skip: noGit }, async t => {
  isolateGit(t);
  const { h, calls, seen } = swarmHost({ stayOnTemp: true, deleteFails: true });
  const out = await runners.RUNNERS['easy-swarm']({ host: h });
  assert.equal(out.result, 'pass', out.note);
  assert.equal(named(calls, 'delete').length, 1);
  assert.equal(h.db.active, 'mine');
  assert.deepEqual(h.db.swarms.map(r => r.uuid), ['other-run']);
  assert.ok(!fs.existsSync(seen.folder));
});

test('Easy Swarm deletes its chat when the user is still on it, and says when the swarm never started', { skip: noGit }, async t => {
  isolateGit(t);
  const { h, calls, pushes, seen } = swarmHost({ stayOnTemp: true, noRecord: true });
  assert.deepEqual(await runners.RUNNERS['easy-swarm']({ host: h }), { result: 'fail', note: 'The swarm did not start.' });
  assert.equal(seen.activeWhileWorking, 'temp', 'no switch when the swarm is not in this chat');
  assert.equal(named(calls, 'delete').length, 1);
  assert.deepEqual(named(calls, 'swarmBranchRemove'), []);
  assert.deepEqual(h.db.threads.map(c => c.uuid), ['mine']);
  assert.equal(h.db.active, 'mine', 'back on the chat the user had open');
  assert.deepEqual(pushes, [['refresh', { uuid: 'mine' }]]);
  assert.ok(!fs.existsSync(seen.folder));
});
