'use strict';
// 0.98: the context meter for API assistants. Windows come only from the provider's
// model list (or, for a local model, the size set in Settings); the meter uses the
// last call of a reply, not the sum of its tool rounds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mw = require('../src/model-windows.cjs');
const { Host } = require('../src/host.cjs');
const { setTimeout: wait } = require('node:timers/promises');

test('windows are read from the names providers use, and nothing is guessed', () => {
  assert.deepEqual(mw.fromList([
    { id: 'claude-x', max_input_tokens: 1_000_000 },
    { id: 'grok-y', context_length: 256000 },
    { id: 'models/gemini-z', inputTokenLimit: 1_048_576 },
    { id: 'router/m', top_provider: { context_length: 131072 } },
    { id: 'gpt-6', object: 'model' },
    { id: 'tiny', context_length: 12 },
    { id: 'bad<id>', context_length: 8192 }
  ]), { 'claude-x': 1_000_000, 'grok-y': 256000, 'gemini-z': 1_048_576, 'router/m': 131072 });
});

test('the meter: last call against the window; local uses the Settings size; unknown models get none', () => {
  const db = { prefs: { localContext: 16384 } };
  assert.equal(mw.remember(db, 'anthropic', { 'claude-x': 200000 }), true);
  assert.equal(mw.remember(db, 'openai', {}), false);
  assert.deepEqual(mw.contextFor(db, 'anthropic', 'claude-x', { usage: { input: 9000, output: 1000 }, lastCall: 6000 }), { used: 6000, size: 200000 });
  assert.deepEqual(mw.contextFor(db, 'anthropic', 'claude-x', { usage: { input: 9000, output: 1000 } }), { used: 10000, size: 200000 });
  assert.deepEqual(mw.contextFor(db, 'local', 'llama', { usage: { input: 4000, output: 96 } }), { used: 4096, size: 16384 });
  assert.equal(mw.contextFor(db, 'openai', 'gpt-6', { usage: { input: 10, output: 1 } }), undefined);
  assert.equal(mw.contextFor(db, 'anthropic', 'claude-x', {}), undefined);
  db.modelWindows.bad = { x: 5 };
  db.modelWindows.anthropic['claude-y'] = 'big';
  mw.restore(db);
  assert.deepEqual(db.modelWindows, { anthropic: { 'claude-x': 200000 } });
});

test('host: an API reply gets its meter once the model list says the window, read once in the background', async t => {
  const tmp = fs.mkdtempDisposableSync(path.join(__dirname, 'relay-host-test-'));
  t.after(() => tmp.remove());
  const vault = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString('utf8') };
  let lists = 0;
  const events = [];
  const host = new Host({ dir: tmp.path, vault, readMeters: async () => ({}), push: (name, data) => events.push(name), dialog: { directory: async () => tmp.path },
    cli: { discover: async () => ({}), runCli: async () => ({ text: '' }) },
    api: { checkApi: async () => { lists++; return { models: ['claude-x'], windows: { 'claude-x': 200000 } }; },
      runApi: async () => ({ text: 'Done', usage: { input: 30000, output: 2000 }, lastCall: 18000 }) } });
  host.db.prefs.memoryTools = false;
  const cmd = host.command.bind(host);
  await cmd('scan');
  await cmd('config', { id: 'anthropic', budget: 50, key: 'sk-ant-test', model: 'claude-x' });
  await cmd('switch', { id: 'anthropic' });
  const send = async text => cmd('send', { uuid: host.db.active, text, signature: (await cmd('preview', { text })).signature });
  const chat = () => host.db.threads.find(c => c.uuid === host.db.active);
  await send('First');
  for (let i = 0; i < 50 && !chat().turns[0].context; i++) await wait(10);
  assert.equal(lists, 1);
  assert.deepEqual(chat().turns[0].context, { used: 18000, size: 200000 });
  assert.ok(events.includes('refresh'));
  assert.deepEqual(host.db.modelWindows, { anthropic: { 'claude-x': 200000 } });
  await send('Second');
  assert.deepEqual(chat().turns[1].context, { used: 18000, size: 200000 }, 'known now: it goes with the reply');
  assert.equal(lists, 1, 'the list is read once');
});

test('the preview estimates the cost of what is sent for pay-per-token API chats with a known price (0.98)', async t => {
  const tmp = fs.mkdtempDisposableSync(path.join(__dirname, 'relay-host-test-'));
  t.after(() => tmp.remove());
  const vault = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString('utf8') };
  const host = new Host({ dir: tmp.path, vault, readMeters: async () => ({}), push: () => {}, dialog: { directory: async () => tmp.path },
    cli: { discover: async () => ({ codex: { available: true } }), runCli: async () => ({ text: '' }) },
    api: { checkApi: async () => ({ models: [] }), runApi: async () => ({ text: 'ok' }) } });
  const cmd = host.command.bind(host);
  await cmd('scan');
  await cmd('config', { id: 'openai', budget: 50, key: 'sk-test', model: 'gpt-6.2-sol' });
  await cmd('switch', { id: 'openai' });
  const p = await cmd('preview', { text: 'Hello there' });
  assert.equal(p.cost.model, 'gpt-6.2-sol');
  assert.equal(p.cost.outputRate, 10);
  assert.ok(Math.abs(p.cost.input - p.tokens * 2 / 1e6) < 1e-12);
  host.db.prefs.prices = { 'gpt-6.2-sol': [4, 0.1, 20] };
  assert.ok(Math.abs((await cmd('preview', { text: 'Hello there' })).cost.input - p.tokens * 4 / 1e6) < 1e-12, 'custom prices win');
  await cmd('config', { id: 'openai', budget: 50, model: 'gpt-unknown-x' });
  assert.equal((await cmd('preview', { text: 'Hello' })).cost, undefined, 'no price, no guess');
  await cmd('switch', { id: 'codex' });
  assert.equal((await cmd('preview', { text: 'Hello' })).cost, undefined, 'CLI sign-ins usually draw on a plan');
});
