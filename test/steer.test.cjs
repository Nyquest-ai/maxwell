'use strict';
// 0.94: steer a running reply. Claude Code takes stream-json messages on stdin and OpenCode
// takes ACP _session/steering; for every other assistant a steer sends next instead.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { runCli, invocation, _internal } = require('../src/cli.cjs');
const { steerer } = require('../src/acp.cjs');
const { withSteers, STEER_MARK } = require('../src/core.cjs');
const { Host } = require('../src/host.cjs');

function env(t, key, value) {
  const old = process.env[key];
  t.after(() => { if (old == null) delete process.env[key]; else process.env[key] = old; });
  process.env[key] = value;
}
function mockSpawn(t, onStart) {
  env(t, 'RELAY_CLAUDE_PATH', process.execPath);
  const calls = [];
  t.mock.method(childProcess, 'spawn', (exe, args) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 4242, exitCode: null, kill() {},
      send(event) { this.stdout.write(JSON.stringify(event) + '\n'); },
      finish(code = 0) { this.exitCode = code; this.emit('close', code); }
    });
    if (path.basename(exe).toLowerCase() === 'taskkill.exe') return child;
    const call = { args, lines: [], child, ended: false };
    calls.push(call);
    let buffer = '';
    child.stdin.setEncoding('utf8').on('data', chunk => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) { call.lines.push(JSON.parse(buffer.slice(0, i))); buffer = buffer.slice(i + 1); }
      onStart.line?.(child, call);
    });
    child.stdin.on('finish', () => { call.ended = true; onStart.end?.(child, call); });
    return child;
  });
  return calls;
}

test('a steered Claude Code run keeps stdin open as stream-json and closes it once the result takes the message in', async t => {
  const steering = {};
  let sent;
  const calls = mockSpawn(t, {
    line(child, call) {
      if (call.lines.length === 1) {
        child.send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.txt' } }] } });
        setImmediate(async () => { sent = await steering.send('Also end with BANANA.'); });
      }
      if (call.lines.length === 2) {
        assert.equal(call.ended, false, 'stdin stays open while a message waits');
        child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done. BANANA',
          user_message_uuids: call.lines.map(l => l.uuid), usage: { input_tokens: 3, output_tokens: 2 } });
      }
    },
    end(child) { setImmediate(() => child.finish(0)); }
  });
  const result = await runCli({ id: 'claude', prompt: 'Read a.txt', cwd: process.cwd(), steering, onDelta() {} });
  assert.equal(sent, true);
  assert.equal(result.text, 'Done. BANANA');
  const [first, steer] = calls[0].lines;
  assert.ok(calls[0].args.includes('--input-format') && calls[0].args[calls[0].args.indexOf('--input-format') + 1] === 'stream-json');
  assert.equal(first.type, 'user');
  assert.equal(first.message.content[0].text.endsWith('Read a.txt'), true);
  assert.deepEqual([steer.priority, steer.message.content[0].text], ['next', 'Also end with BANANA.']);
  assert.match(steer.uuid, /^[0-9a-f-]{36}$/);
  assert.equal(calls[0].ended, true);
  assert.equal(steering.send, undefined, 'steering ends with the run');
});

test('a message that came too late for the turn gets its own turn, and both answers and counts are kept', async t => {
  const steering = {};
  const calls = mockSpawn(t, {
    async line(child, call) {
      const n = call.lines.length;
      if (n === 1) {
        await new Promise(r => setImmediate(r));
        assert.equal(await steering.send('One more thing'), true);
      } else if (n === 2) {
        // The first turn ends without the late message; Claude Code then answers it in a turn of its own.
        child.send({ type: 'result', subtype: 'success', is_error: false, result: 'First.', user_message_uuids: [call.lines[0].uuid], usage: { input_tokens: 4, output_tokens: 1 } });
        await wait(5);
        assert.equal(call.ended, false, 'still waiting for the late message');
        child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Second.', user_message_uuids: [call.lines[1].uuid], usage: { input_tokens: 6, output_tokens: 2 } });
      }
    },
    end(child) { setImmediate(() => child.finish(0)); }
  });
  const result = await runCli({ id: 'claude', prompt: 'Go', cwd: process.cwd(), steering, onDelta() {} });
  assert.equal(result.text, 'First.\n\nSecond.');
  assert.deepEqual(result.usage, { input: 10, output: 3 });
  assert.equal(calls[0].ended, true);
});

test('after the run ends, or when a build lists no message ids, nothing more is waited for or sent', async () => {
  const writes = [];
  const stdin = { destroyed: false, write: s => writes.push(JSON.parse(s)), end() { this.ended = true; } };
  const steering = {};
  const s = _internal.claudeSteer(steering);
  assert.equal(await (steering.send || (async () => false))('early'), false, 'no stdin yet');
  s.attach(stdin);
  assert.equal(await steering.send('  '), false);
  assert.equal(await steering.send('go left'), true);
  assert.equal(s.pending, 1);
  s.answered({ type: 'result' }, true);
  assert.equal(stdin.ended, true, 'an older build cannot say which messages it took, so stdin closes');
  assert.equal(steering.send, undefined);
  // A failed turn ends the run even with a message waiting.
  const other = {}, s2 = _internal.claudeSteer(other), in2 = { write() {}, end() { this.ended = true; } };
  s2.attach(in2);
  await other.send('x');
  s2.answered({ user_message_uuids: [] }, false);
  assert.equal(in2.ended, true);
  assert.equal(writes[0].priority, 'next');
});

test('the Claude invocation without steering is unchanged: plain text on stdin, closed at once', () => {
  const plain = invocation('claude', 'hello', '', false, '', undefined, false, '', undefined, [], [], {});
  assert.equal(plain.input, 'hello');
  assert.equal(plain.hold, undefined);
  assert.equal(plain.args.includes('--input-format'), false);
  const steered = invocation('claude', 'hello', '', false, '', undefined, false, '', undefined, [], [], { steer: true });
  assert.equal(steered.hold, true);
  const line = JSON.parse(steered.input);
  assert.deepEqual([line.type, line.priority, line.message.content[0].text], ['user', 'next', 'hello']);
});

test('OpenCode steering is true only when OpenCode answers "injected"', async () => {
  const sent = [];
  const rpc = outcome => ({ request: async (method, params) => { sent.push([method, params]); if (outcome instanceof Error) throw outcome; return { outcome }; } });
  assert.equal(await steerer(rpc('injected'), () => 'ses_1')('turn left'), true);
  assert.deepEqual(sent[0], ['_session/steering', { sessionId: 'ses_1', prompt: [{ type: 'text', text: 'turn left' }] }]);
  assert.equal(await steerer(rpc('promptRequired'), () => 'ses_1')('x'), false);
  assert.equal(await steerer(rpc(Error('gone')), () => 'ses_1')('x'), false);
  assert.equal(await steerer(rpc('injected'), () => false)('x'), false, 'not after the reply settled');
  assert.equal(sent.length, 3);
});

test('steered messages join the turn they went into, and a failure keeps them in the draft', () => {
  assert.equal(withSteers('Do it', []), 'Do it');
  assert.equal(withSteers('Do it', [{ text: ' also this ' }, { text: '' }]), 'Do it\n\n' + STEER_MARK + '\nalso this');
});

function fixture(t, agent) {
  const tmp = fs.mkdtempDisposableSync(path.join(__dirname, 'relay-steer-'));
  t.after(async () => { for (let i = 0; ; i++) { try { return tmp.remove(); } catch (e) { if (i > 40) throw e; await wait(250); } } });
  const profile = path.join(tmp.path, 'profile');
  fs.mkdirSync(profile);
  const vault = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString('utf8') };
  const calls = [];
  const host = new Host({ dir: profile, vault, dialog: { directory: async () => profile }, readMeters: async () => ({}), push: () => {},
    cli: { discover: async () => ({ codex: { available: true }, claude: { available: true }, antigravity: { available: true }, opencode: { available: true } }),
      runCli: async o => { calls.push(o); return agent(o, calls.length); } },
    api: { checkApi: async () => ({ models: [] }), runApi: async () => ({ text: 'api' }) } });
  const cmd = host.command.bind(host);
  const send = async text => cmd('send', { uuid: host.db.active, text, signature: (await cmd('preview', { text })).signature });
  return { host, cmd, send, calls };
}
function gate() { let open; const p = new Promise(r => { open = r; }); return { p, open: () => open() }; }
const running = async host => { for (let i = 0; i < 200 && !host.jobs.size; i++) await wait(10); await wait(10); };
async function idle(host, uuid) { for (let i = 0; i < 200 && host.jobs.has(uuid); i++) await wait(10); }

test('Steer puts the message into a running Claude Code reply and records it under the question', async t => {
  const g = gate(), got = [];
  const { host, cmd, send } = fixture(t, async o => {
    o.steering.send = async text => { got.push(text); return true; };
    await g.p;
    delete o.steering.send;
    return { text: 'Answer with the change' };
  });
  await cmd('scan');
  await cmd('switch', { id: 'claude' });
  const uuid = host.db.active;
  const reply = send('Build the page');
  await running(host);
  assert.equal(host.view().steerable, true);
  const r = await cmd('steer', { uuid, text: 'Make the header blue' });
  assert.equal(r.steered, true);
  assert.deepEqual(got, ['Make the header blue']);
  assert.deepEqual(host.db.threads.find(c => c.uuid === uuid).pending.steers.map(s => s.text), ['Make the header blue']);
  g.open();
  await reply; await idle(host, uuid);
  const turn = host.db.threads.find(c => c.uuid === uuid).turns.at(-1);
  assert.equal(turn.question, 'Build the page\n\n' + STEER_MARK + '\nMake the header blue');
  assert.equal(turn.steered, 1);
  assert.equal(host.view().steerable, false);
});

test('an assistant that cannot steer sends the message next instead', async t => {
  const g = gate();
  const { host, cmd, send, calls } = fixture(t, async (o, n) => { if (n === 1) await g.p; return { text: 'Answer ' + n }; });
  await cmd('scan');
  await cmd('switch', { id: 'codex' });
  const uuid = host.db.active;
  const reply = send('First task');
  await running(host);
  const r = await cmd('steer', { uuid, text: 'Then this' });
  assert.equal(r.steered, false);
  assert.equal(host.db.threads.find(c => c.uuid === uuid).queued.text, 'Then this');
  g.open();
  await reply;
  for (let i = 0; i < 200 && calls.length < 2; i++) await wait(10);
  await idle(host, uuid);
  assert.equal(calls.length, 2);
  assert.equal(host.db.threads.find(c => c.uuid === uuid).turns.at(-1).question, 'Then this');
  await assert.rejects(cmd('steer', { uuid, text: 'late' }), /Nothing is running/);
});

test('a steered message is kept in the draft when the reply fails', async t => {
  const g = gate();
  const { host, cmd, send } = fixture(t, async o => { o.steering.send = async () => true; await g.p; throw Error('Claude Code did not finish.'); });
  await cmd('scan');
  await cmd('switch', { id: 'claude' });
  const uuid = host.db.active;
  const reply = send('Task');
  await running(host);
  assert.equal((await cmd('steer', { uuid, text: 'extra' })).steered, true);
  g.open();
  await reply; await idle(host, uuid);
  const chat = host.db.threads.find(c => c.uuid === uuid);
  assert.ok(chat.failure);
  assert.equal(chat.draft, 'Task\n\n' + STEER_MARK + '\nextra');
});
