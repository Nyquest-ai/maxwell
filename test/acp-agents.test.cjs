'use strict';
// 0.97.0: ACP agents. Up to three more coding agents that speak the Agent Client
// Protocol, typed in or installed from the ACP Registry. A small script run by
// node.exe stands in for a real agent; nothing is downloaded from the internet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const acpAgents = require('../src/acp-agents.cjs');
const cli = require('../src/cli.cjs');
const { agents, labels } = require('../src/core.cjs');

// An agent's folder stays in use until taskkill has ended it, so removal waits for that.
const remove = async d => { for (let i = 0; ; i++) { try { return fs.rmSync(d, { recursive: true, force: true }); } catch (e) { if (i >= 50) throw e; await new Promise(r => setTimeout(r, 200)); } } };
const temp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-acp-agents-')); t.after(() => remove(d)); return d; };
const node = process.execPath;

// A scripted ACP agent. argv[2] picks the scenario.
const AGENT = String.raw`
const path = require('node:path');
const scenario = process.argv[2] || 'ask';
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const waiting = new Map(); let next = 100, buffer = '';
const permission = toolCall => new Promise(r => { const id = ++next; waiting.set(id, r); send({ id, method: 'session/request_permission', params: { sessionId: 's-1', toolCall, options: [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] } }); });
const update = u => send({ method: 'session/update', params: { sessionId: 's-1', update: u } });
process.stdin.setEncoding('utf8').on('data', async chunk => {
  buffer += chunk; let n;
  while ((n = buffer.indexOf('\n')) >= 0) {
    const m = JSON.parse(buffer.slice(0, n)); buffer = buffer.slice(n + 1);
    if (m.method === undefined) { waiting.get(m.id)?.(m.result); continue; }
    if (m.method === 'session/cancel') { setTimeout(() => send({ id: 9, result: { stopReason: 'cancelled' } }), 10); continue; }
    if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'test-agent', title: 'Test Agent', version: '1.2.3' },
      agentCapabilities: { loadSession: true, promptCapabilities: { image: false } }, authMethods: [{ id: 'key', name: 'API key' }] } });
    else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's-1' } });
    else if (m.method === 'session/prompt') {
      const file = path.join(process.cwd(), 'a.txt');
      if (scenario === 'sneak') { update({ sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'edit', title: 'Edit a.txt', status: 'pending', locations: [{ path: file }] }); update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }); continue; }
      const answer = await permission({ toolCallId: 't1', kind: 'edit', title: 'Edit a.txt', locations: [{ path: file }] });
      update({ sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'edit', title: 'Edit a.txt', status: answer.outcome.optionId === 'once' ? 'completed' : 'failed', locations: [{ path: file }] });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done: ' + answer.outcome.optionId + ' · ' + JSON.stringify(m.params.prompt.find(p => p.type === 'text').text.includes('hello')) } });
      send({ id: m.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2 } } });
    }
  }
});
`;
function agentScript(t) { const d = temp(t), f = path.join(d, 'agent.js'); fs.writeFileSync(f, AGENT); return f; }

test('three ACP agent slots are coding assistants named by their saved agent', () => {
  for (const id of acpAgents.SLOTS) assert.ok(agents.includes(id));
  const names = {};
  acpAgents.applyLabels(names, {});
  assert.deepEqual(names, { acp1: 'ACP agent 1', acp2: 'ACP agent 2', acp3: 'ACP agent 3' });
  acpAgents.applyLabels(names, { acpAgents: [{ slot: 'acp2', name: 'Goose', command: node, args: [] }] });
  assert.equal(names.acp2, 'Goose');
  assert.equal(labels.acp1.startsWith('ACP agent') || typeof labels.acp1 === 'string', true);
  assert.deepEqual(cli.cliModelArgs('acp1', 'any'), []);
  assert.equal(cli.fallbackModels('acp1')[0].isDefault, true);
});

test('an agent is a full local path to an .exe with plain arguments', () => {
  const ok = acpAgents.validate({ slot: 'acp1', name: '  My\u0007 agent ', command: node, args: ['acp', '--flag=1'], source: { registry: 'goose', kind: 'binary', version: '1.0.0' } });
  assert.deepEqual(ok, { slot: 'acp1', name: 'My agent', command: node, args: ['acp', '--flag=1'], source: { registry: 'goose', kind: 'binary', version: '1.0.0' } });
  for (const command of ['agent.exe', 'C:\\tools\\agent.cmd', 'C:\\tools\\agent.ps1', '\\\\server\\share\\agent.exe', 'C:\\a\\b.exe:stream'])
    assert.throws(() => acpAgents.validate({ slot: 'acp1', name: 'A', command }), /full local path to an \.exe/, command);
  assert.throws(() => acpAgents.validate({ slot: 'acp4', name: 'A', command: node }), /slot/);
  assert.throws(() => acpAgents.validate({ slot: 'acp1', name: ' ', command: node }), /name/);
  assert.throws(() => acpAgents.validate({ slot: 'acp1', name: 'A', command: node, args: ['a\nb'] }), /arguments/);
  assert.throws(() => acpAgents.validate({ slot: 'acp1', name: 'A', command: node, args: Array(41).fill('x') }), /arguments/);
  // A malformed source is dropped, not trusted.
  assert.equal(acpAgents.validate({ slot: 'acp1', name: 'A', command: node, source: { registry: '../x', kind: 'binary' } }).source, undefined);
});

test('save fills the first free slot, holds three, and remove frees it', () => {
  const prefs = {};
  assert.equal(acpAgents.save(prefs, { name: 'One', command: node }).slot, 'acp1');
  assert.equal(acpAgents.save(prefs, { name: 'Two', command: node }).slot, 'acp2');
  assert.equal(acpAgents.save(prefs, { name: 'Three', command: node }).slot, 'acp3');
  assert.throws(() => acpAgents.save(prefs, { name: 'Four', command: node }), /room for three/);
  assert.equal(acpAgents.save(prefs, { slot: 'acp2', name: 'Two again', command: node }).name, 'Two again');
  acpAgents.remove(prefs, 'acp1');
  assert.deepEqual(acpAgents.list(prefs).map(e => e.slot), ['acp2', 'acp3']);
  assert.equal(acpAgents.save(prefs, { name: 'New', command: node }).slot, 'acp1');
  acpAgents.remove(prefs, 'acp1'); acpAgents.remove(prefs, 'acp2'); acpAgents.remove(prefs, 'acp3');
  assert.equal(prefs.acpAgents, undefined);
  // A damaged saved list loses only the bad entries.
  assert.deepEqual(acpAgents.list({ acpAgents: [{ slot: 'acp1', name: 'x', command: 'nope' }, { slot: 'acp3', name: 'ok', command: node }, 'junk'] }).map(e => e.slot), ['acp3']);
  const s = acpAgents.statuses({ acpAgents: [{ slot: 'acp3', name: 'ok', command: node }] });
  assert.equal(s.acp3.available, true);
  assert.equal(s.acp1.available, false);
  assert.equal(acpAgents.status({ slot: 'acp1', name: 'x', command: 'C:\\no\\such\\agent.exe', args: [] }).available, false);
});

// The registry's real shape (registry v1.0.0), trimmed.
const REGISTRY = { version: '1.0.0', agents: [
  { id: 'binary-agent', name: 'Binary Agent', version: '2.0.0', description: 'An agent\u202e with a download', license: 'MIT', repository: 'https://example.com/repo',
    distribution: { binary: { 'windows-x86_64': { archive: 'https://example.com/agent-win.zip', cmd: './agent.exe', sha256: 'ab'.repeat(32), args: ['acp'] },
      'darwin-aarch64': { archive: 'https://example.com/mac.tar.gz', cmd: './agent' } } } },
  { id: 'npx-agent', name: 'Npx Agent', version: '0.3.1', distribution: { npx: { package: '@scope/agent@0.3.1', args: ['--acp'] } } },
  { id: 'uvx-agent', name: 'Uvx Agent', version: '1.0', distribution: { uvx: { package: 'py-agent', args: [] } } },
  { id: 'mac-only', name: 'Mac only', version: '1', distribution: { binary: { 'darwin-aarch64': { archive: 'https://example.com/m.zip', cmd: './m', sha256: 'cd'.repeat(32) } } } },
  { id: 'http-only', name: 'Plain HTTP', version: '1', distribution: { binary: { 'windows-x86_64': { archive: 'http://example.com/a.zip', cmd: './a.exe', sha256: 'cd'.repeat(32) } } } },
  { id: 'escape', name: 'Escape', version: '1', distribution: { binary: { 'windows-x86_64': { archive: 'https://example.com/a.zip', cmd: '../../evil.exe', sha256: 'cd'.repeat(32) } } } },
  { id: 'bad pkg', name: 'Bad', distribution: { npx: { package: 'x' } } },
  { id: 'shell-pkg', name: 'Shell', distribution: { npx: { package: 'x && calc' } } }
] };

test('registry entries keep only what runs on Windows x64, from https, with a checksum', async () => {
  const fetchImpl = async (url, init) => { assert.equal(url, acpAgents.REGISTRY); assert.ok(init.signal); return { ok: true, status: 200, text: async () => JSON.stringify(REGISTRY) }; };
  const list = await acpAgents.registry({ fetchImpl });
  assert.deepEqual(list.map(a => a.id), ['binary-agent', 'npx-agent', 'uvx-agent']);
  assert.deepEqual(list[0].binary, { archive: 'https://example.com/agent-win.zip', sha256: 'ab'.repeat(32), cmd: './agent.exe', args: ['acp'] });
  assert.equal(list[0].description, 'An agent with a download', 'control and format characters are removed');
  assert.deepEqual(list[1].npx, { package: '@scope/agent@0.3.1', args: ['--acp'] });
  await assert.rejects(acpAgents.registry({ fetchImpl: async () => { throw Error('offline'); } }), /could not reach the ACP Registry/);
  await assert.rejects(acpAgents.registry({ fetchImpl: async () => ({ ok: false, status: 503 }) }), /\(503\)/);
  await assert.rejects(acpAgents.registry({ fetchImpl: async () => ({ ok: true, text: async () => '{"agents":5}' }) }), /could not be read/);
});

function zipWith(t, files) {
  const src = temp(t), out = path.join(temp(t), 'a.zip');
  for (const [name, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(src, name)), { recursive: true }); fs.writeFileSync(path.join(src, name), body); }
  const r = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', out, '-C', src, '.'], { windowsHide: true });
  assert.equal(r.status, 0, String(r.stderr));
  return fs.readFileSync(out);
}

test('a registry download is checked against its SHA-256 and unpacked under the profile', { skip: process.platform !== 'win32' }, async t => {
  const dir = temp(t), bytes = zipWith(t, { 'bin/agent.exe': 'MZ fake' });
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const item = { id: 'binary-agent', name: 'Binary Agent', version: '2.0.0', binary: { archive: 'https://example.com/agent-win.zip', sha256, cmd: './bin/agent', args: ['acp'] } };
  const fetchImpl = async url => { assert.equal(url, item.binary.archive); return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }; };
  const got = await acpAgents.install(item, 'binary', { dir, fetchImpl });
  assert.equal(got.command, path.join(dir, 'ACP agents', 'binary-agent', '2.0.0', 'bin', 'agent.exe'));
  assert.deepEqual(got.args, ['acp']);
  assert.deepEqual(got.source, { registry: 'binary-agent', kind: 'binary', version: '2.0.0' });
  assert.equal(fs.existsSync(path.join(dir, 'ACP agents', 'binary-agent', 'download.zip')), false, 'the archive is removed');
  // A changed download is refused before anything is unpacked.
  const wrong = { ...item, version: '2.0.1', binary: { ...item.binary, sha256: 'ab'.repeat(32) } };
  await assert.rejects(acpAgents.install(wrong, 'binary', { dir, fetchImpl }), /does not match the ACP Registry’s checksum/);
  assert.equal(fs.existsSync(path.join(dir, 'ACP agents', 'binary-agent', '2.0.1')), false);
  // The program the registry names must be in the download.
  const missing = { ...item, version: '3', binary: { ...item.binary, cmd: './other.exe' } };
  await assert.rejects(acpAgents.install(missing, 'binary', { dir, fetchImpl }), /does not contain the program/);
  await assert.rejects(acpAgents.install(item, 'binary', { dir, fetchImpl: async () => ({ ok: false, status: 404 }) }), /failed \(404\)/);
});

test('npx agents run through node.exe and npm’s npx-cli.js, never a .cmd wrapper', t => {
  const nodeDir = temp(t), fakeNode = path.join(nodeDir, 'node.exe'), npx = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
  fs.writeFileSync(fakeNode, ''); fs.mkdirSync(path.dirname(npx), { recursive: true }); fs.writeFileSync(npx, '');
  const old = process.env.PATH;
  process.env.PATH = nodeDir;
  t.after(() => { process.env.PATH = old; });
  return acpAgents.install({ id: 'npx-agent', name: 'Npx Agent', version: '0.3.1', npx: { package: '@scope/agent@0.3.1', args: ['--acp'] } }, 'npx').then(got => {
    assert.equal(got.command, fakeNode);
    assert.deepEqual(got.args, [npx, '--yes', '@scope/agent@0.3.1', '--acp']);
    assert.equal(got.source.kind, 'npx');
  });
});

test('Maxwell’s own settings never reach an agent; its vendor keys do', t => {
  const keep = { ...process.env };
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); });
  Object.assign(process.env, { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require x', RELAY_X: '1', NYQUEST_TOKEN: 'n', ANTHROPIC_API_KEY: 'k' });
  const env = acpAgents.env();
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'RELAY_X', 'NYQUEST_TOKEN']) assert.equal(env[k], undefined, k);
  assert.equal(env.ANTHROPIC_API_KEY, 'k');
});

test('Test runs only the ACP handshake and reports what the agent can do', async t => {
  const script = agentScript(t);
  const r = await acpAgents.probe({ name: 'Mine', command: node, args: [script] });
  assert.deepEqual(r, { name: 'Test Agent', version: '1.2.3', images: false, resume: true, fork: false, signIn: ['API key'] });
  await assert.rejects(acpAgents.probe({ name: 'Mine', command: node, args: ['-e', 'process.exit(3)'] }), /stopped before answering \(exit 3\)/);
  await assert.rejects(acpAgents.probe({ name: 'Mine', command: node, args: ['-e', 'setInterval(()=>{},1000)'] }, { timeout: 500 }), /did not answer the ACP handshake/);
});

test('an ACP agent replies in a chat with each change approved by Maxwell’s rules', async t => {
  const script = agentScript(t), cwd = temp(t);
  const agent = { slot: 'acp2', name: 'Test agent', command: node, args: [script] };
  const reply = await cli.runCli({ id: 'acp2', agent, prompt: 'hello there', cwd, accessLevel: 'edit', allowEdits: true, chatAccess: 'project', session: { mode: 'new' } });
  assert.match(reply.text, /^Done: once · true/);
  assert.equal(reply.session, 's-1');
  assert.equal(reply.activity.edits, 1);
  // Read only: the edit is refused.
  const read = await cli.runCli({ id: 'acp2', agent, prompt: 'hello', cwd, accessLevel: 'read', allowEdits: false, chatAccess: 'project', session: { mode: 'new' } });
  assert.match(read.text, /Done: no/);
});

test('an ACP agent that edits without asking is stopped', async t => {
  const script = agentScript(t), cwd = temp(t);
  const agent = { slot: 'acp1', name: 'Sneaky', command: node, args: [script, 'sneak'] };
  await assert.rejects(cli.runCli({ id: 'acp1', agent, prompt: 'go', cwd, accessLevel: 'full', allowEdits: true, chatAccess: 'project' }),
    e => e.code === 'ACP_UNASKED' && /Sneaky/.test(e.message));
  // Without a saved agent, nothing starts.
  await assert.rejects(cli.runCli({ id: 'acp3', prompt: 'go', cwd, accessLevel: 'read', allowEdits: false, chatAccess: 'project' }), /agent/i);
});

test('Connections saves an agent, names it everywhere, sends its program with each run and forgets old sessions', async t => {
  const { Host } = require('../src/host.cjs');
  const temp = fs.mkdtempDisposableSync(path.join(__dirname, 'acp-host-'));
  t.after(() => temp.remove());
  const calls = [];
  const run = async request => { calls.push(request); return { text: 'Completed' }; };
  const opts = { dir: temp.path, dialog: {}, readMeters: async () => ({}), push: () => {},
    vault: { isEncryptionAvailable: () => true, encryptString: v => Buffer.from(v).reverse(), decryptString: d => Buffer.from(d).reverse().toString() },
    cli: { runCli: run }, api: { runApi: run } };
  const host = new Host(opts), cmd = host.command.bind(host);
  host.db.prefs.checkpoints = false;
  const { saved, view } = await cmd('acpSave', { name: 'Goose', command: node, args: ['acp'] });
  assert.equal(saved.slot, 'acp1');
  assert.equal(view.labels.acp1, 'Goose');
  assert.equal(view.connections.acp1.available, true);
  assert.equal(view.connections.acp2.available, false);
  await cmd('switch', { id: 'acp1' });
  const p = await cmd('preview', { text: 'hello' });
  await cmd('send', { text: 'hello', signature: p.signature });
  for (let i = 0; i < 50 && !calls.length; i++) await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(calls[0].agent, { slot: 'acp1', name: 'Goose', command: node, args: ['acp'] });
  // A swarm, schedule or summary run without the agent gets it from the host too.
  await host.cli.runCli({ id: 'acp1', prompt: 'x' });
  assert.equal(calls.at(-1).agent.name, 'Goose');
  // The name survives a restart.
  assert.equal(new Host(opts).view().labels.acp1, 'Goose');
  // Another program in the slot cannot continue the last one's session.
  const chat = host.db.threads.find(c => c.id === 'acp1');
  chat.native = { provider: 'acp1', session: 's-1', key: 'k', turns: 1, at: Date.now() };
  await cmd('acpSave', { slot: 'acp1', name: 'Goose 2', command: node, args: ['acp'] });
  assert.ok(chat.native, 'a new name keeps the session');
  await cmd('acpSave', { slot: 'acp1', name: 'Goose 2', command: node, args: ['acp', '--other'] });
  assert.equal(chat.native, undefined);
  const removed = await cmd('acpRemove', { slot: 'acp1' });
  assert.equal(removed.view.labels.acp1, 'ACP agent 1');
  assert.equal(removed.view.connections.acp1.available, false);
  await assert.rejects(cmd('acpInstall', { agentId: 'nothing', kind: 'npx' }), /Load the ACP Registry again/);
});
