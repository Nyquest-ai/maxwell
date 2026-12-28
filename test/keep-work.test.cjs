'use strict';
// 0.96: never lose work. What a reply had written survives Stop, a failure and a crash,
// and a failed reply no longer overwrites what you typed meanwhile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { Host } = require('../src/host.cjs');
const core = require('../src/core.cjs');

function fixture(t, agent) {
  const tmp = fs.mkdtempDisposableSync(path.join(__dirname, 'relay-keep-'));
  const hosts = [];
  t.after(async () => { for (const h of hosts) h.stopAll(); for (let i = 0; ; i++) { try { return tmp.remove(); } catch (e) { if (i > 40) throw e; await wait(250); } } });
  const profile = path.join(tmp.path, 'profile');
  fs.mkdirSync(profile);
  const vault = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString('utf8') };
  const open = () => {
    const host = new Host({ dir: profile, vault, dialog: {}, readMeters: async () => ({}), push: () => {},
      cli: { discover: async () => ({ codex: { available: true }, claude: { available: true } }), runCli: async o => agent(o) },
      api: { checkApi: async () => ({ models: [] }), runApi: async () => ({ text: 'api' }) } });
    hosts.push(host);
    return host;
  };
  return { open };
}

test('a failed reply puts the question back ahead of a draft typed meanwhile, without repeating it', () => {
  const db = core.initial(), chat = db.threads[0];
  core.start(db, 'Fix the header');
  chat.draft = 'Also check the footer';
  core.finish(db, chat, null, 'Stopped.');
  assert.equal(chat.draft, 'Fix the header\n\nAlso check the footer');
  core.start(db, 'Fix the header');
  chat.draft = 'Fix the header';
  core.finish(db, chat, null, 'Stopped.');
  assert.equal(chat.draft, 'Fix the header');
  core.start(db, 'Second');
  chat.draft = '';
  core.finish(db, chat, null, 'Stopped.');
  assert.equal(chat.draft, 'Second');
});

test('restoring a profile after a crash keeps the reply written so far, and drops a damaged one', () => {
  const db = core.initial(), chat = db.threads[0];
  core.start(db, 'Write the plan');
  chat.pending.partial = 'Step 1: read the cart code.\nStep 2:';
  const restored = core.restore(structuredClone(db)), c = restored.threads[0];
  assert.equal(c.pending, undefined);
  assert.match(c.failure, /^Maxwell closed before the reply finished/);
  assert.deepEqual({ text: c.partial.text, id: c.partial.id }, { text: 'Step 1: read the cart code.\nStep 2:', id: 'codex' });
  assert.equal(c.draft, 'Write the plan');
  for (const partial of [{ text: 5, id: 'codex' }, { text: 'x', id: 'nobody' }, { text: 'x'.repeat(20001), id: 'codex' }, 'text']) {
    const bad = structuredClone(core.initial());
    bad.threads[0].partial = partial;
    assert.equal(core.restore(bad).threads[0].partial, undefined);
  }
});

test('the text so far is saved while a reply streams, kept after Stop, and cleared by the next message', async t => {
  let release;
  const f = fixture(t, async o => {
    if (/Long/.test(o.prompt)) {
      o.onDelta('Reading the cart code. ');
      o.onDelta('Found the bug in total(). ');
      await new Promise(r => { release = r; o.signal.addEventListener('abort', r); });
      return { text: 'done' };
    }
    return { text: 'ok' };
  });
  const host = f.open();
  await host.command('scan');
  const uuid = host.db.active;
  const reply = host.startIn(uuid, 'Long task');
  for (let i = 0; i < 100 && !host.jobs.get(uuid)?.stream.includes('total()'); i++) await wait(10);
  const job = host.jobs.get(uuid);
  // The first delta saved at once; the second waits for the 5-second gap.
  assert.equal(host.db.threads[0].pending.partial, 'Reading the cart code. ');
  host.keepPartial(job, Date.now() + 6000);
  assert.equal(host.db.threads[0].pending.partial, 'Reading the cart code. Found the bug in total(). ');
  // A second Host reading the same profile now, as after a crash, gets the text back.
  const after = f.open();
  const crashed = after.db.threads.find(t => t.uuid === uuid);
  assert.match(crashed.failure, /Maxwell closed before the reply finished/);
  assert.equal(crashed.partial.text, 'Reading the cart code. Found the bug in total(). ');
  after.stopAll();
  // Stop in the running Maxwell keeps the text with the failure.
  await host.command('stop', { uuid });
  await reply;
  const stopped = host.db.threads.find(t => t.uuid === uuid);
  assert.match(stopped.failure, /^Stopped/);
  assert.equal(stopped.partial.text, 'Reading the cart code. Found the bug in total(). ');
  assert.equal(stopped.partial.id, 'codex');
  assert.equal(host.view().chat.partial.text, stopped.partial.text, 'the window gets it');
  await host.startIn(uuid, 'Short one');
  assert.equal(host.db.threads.find(t => t.uuid === uuid).partial, undefined);
  release?.();
});

test('open tabs are kept in the profile, without chats that no longer exist', async t => {
  const f = fixture(t, async () => ({ text: 'ok' }));
  const host = f.open();
  await host.command('scan');
  const first = host.db.active;
  await host.command('new', { id: 'codex' });
  const second = host.db.active;
  await host.command('tabs', { tabs: [first, 'not-a-chat', second, first] });
  assert.deepEqual(host.db.openTabs, [first, second]);
  assert.deepEqual(host.view().openTabs, [first, second]);
  await assert.rejects(host.command('tabs', { tabs: 'x' }), /Tabs changed/);
  host.stopAll();
  const again = f.open();
  assert.deepEqual(again.db.openTabs, [first, second]);
  const db = structuredClone(again.db);
  db.openTabs = [first, 'gone', 7];
  assert.deepEqual(core.restore(db).openTabs, [first]);
  db.openTabs = 'bad';
  assert.equal(core.restore(db).openTabs, undefined);
});
