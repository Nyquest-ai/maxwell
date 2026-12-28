'use strict';
// 0.96: the Board on Telegram (/board with Stop, Reply and Diff, /steer, /stop N),
// what leaves the PC, and the daily digest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { Host } = require('../src/host.cjs');
const digest = require('../src/digest.cjs');
const { checkSettings } = require('../src/telegram.cjs');

const TOKEN = '123456789:AAEabcdefghijklmnopqrstuvwxyz0123456';
const ME = 424242;

function bot() {
  const calls = [], queue = [], docs = [];
  let waiting = null, update = 1, message = 100;
  const json = body => ({ ok: true, status: 200, json: async () => body });
  const fetch = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)[1];
    if (init.body instanceof FormData) {
      docs.push({ method, chat: init.body.get('chat_id'), caption: init.body.get('caption'), name: init.body.get('document').name, text: await init.body.get('document').text() });
      return json({ ok: true, result: { message_id: ++message } });
    }
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    if (method === 'sendMessage') return json({ ok: true, result: { message_id: ++message } });
    if (method === 'getUpdates') {
      if (body.offset === -1 || body.timeout === 0 || queue.length) return json({ ok: true, result: queue.splice(0) });
      return new Promise((resolve, reject) => {
        waiting = () => resolve(json({ ok: true, result: queue.splice(0) }));
        init.signal.addEventListener('abort', () => reject(Object.assign(Error('aborted'), { name: 'AbortError' })), { once: true });
      });
    }
    return json({ ok: true, result: true });
  };
  const push = u => { queue.push({ update_id: update++, ...u }); const w = waiting; waiting = null; w?.(); };
  const send = (text, { from = ME, chat = ME } = {}) => push({ message: { message_id: update, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: 'private' }, from: { id: from }, text } });
  const press = (data, { from = ME, chat = ME } = {}) => push({ callback_query: { id: 'q' + update, data, from: { id: from }, message: { message_id: 1, chat: { id: chat, type: 'private' } } } });
  const sent = () => calls.filter(c => c.method === 'sendMessage').map(c => c.body);
  const texts = () => sent().map(b => b.text);
  const answers = () => calls.filter(c => c.method === 'answerCallbackQuery').map(c => c.body.text);
  return { calls, fetch, send, press, sent, texts, answers, docs };
}

function fixture(t, agent) {
  const tmp = fs.mkdtempDisposableSync(path.join(__dirname, 'relay-tgboard-'));
  t.after(async () => { host.stopAll(); for (let i = 0; ; i++) { try { return tmp.remove(); } catch (e) { if (i > 40) throw e; await wait(250); } } });
  const dir = path.join(tmp.path, 'shop'), profile = path.join(tmp.path, 'profile');
  fs.mkdirSync(dir); fs.mkdirSync(profile);
  fs.writeFileSync(path.join(dir, 'header.css'), 'h1 { color: black; }\n');
  const vault = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString('utf8') };
  const host = new Host({ dir: profile, vault, dialog: { directory: async () => dir }, readMeters: async () => ({}), push: () => {},
    cli: { discover: async () => ({ codex: { available: true }, claude: { available: true }, antigravity: { available: true } }), runCli: async o => agent(o, host) },
    api: { checkApi: async () => ({ models: [] }), runApi: async () => ({ text: 'api' }) } });
  const b = bot();
  host.remote.fetch = b.fetch;
  host.remote.delay = async () => {};
  return { host, cmd: host.command.bind(host), b, dir };
}
async function on(f, extra = {}) {
  await f.cmd('scan');
  await f.cmd('telegramSettings', { enabled: true, chatId: String(ME), token: TOKEN, tasks: true, ...extra });
  for (let i = 0; i < 100 && !f.host.remote.polling; i++) await wait(10);
}
async function until(fn, what) {
  for (let i = 0; i < 300; i++) { if (await fn()) return; await wait(20); }
  throw Error('timed out: ' + what);
}

// One project chat that edits a file, and one long reply that can be steered.
function agent() {
  let release;
  const steers = [];
  const run = async o => {
    if (/Long task/.test(o.prompt)) {
      o.steering.send = async text => { steers.push(text); return true; };
      o.onDelta('Reading the cart code…\n');
      await new Promise(r => { release = r; o.signal.addEventListener('abort', r); });
      delete o.steering.send;
      return { text: 'Long task done.' };
    }
    if (/Edit the header/.test(o.prompt)) {
      fs.writeFileSync(path.join(o.cwd, 'header.css'), 'h1 { color: blue; }\n');
      return { text: 'Secret plan: changed header.css.', activity: { files: ['header.css'], edits: 1 } };
    }
    return { text: 'ok' };
  };
  return { run, steers, release: () => release?.() };
}

async function projectChat(f, title) {
  await f.cmd('new', { id: 'codex' });
  const uuid = f.host.db.active;
  await f.cmd('folder');
  await f.cmd('edits', { uuid, folder: f.dir, level: 'edit' });
  f.host.db.threads.find(t => t.uuid === uuid).title = title;
  return uuid;
}

test('/board numbers chats by column, hides titles unless chosen, and Stop and /steer act on a running chat', async t => {
  const a = agent();
  const f = fixture(t, a.run);
  await on(f);
  const edited = await projectChat(f, 'Secret header work');
  await f.host.startIn(edited, 'Edit the header');
  await until(() => f.host.db.threads.find(x => x.uuid === edited).turns.length === 1, 'edit reply');
  await f.cmd('new', { id: 'claude' });
  const long = f.host.db.active;
  f.host.startIn(long, 'Long task').catch(() => {});
  await until(() => f.host.steerable(long), 'long reply running');

  f.b.send('/board');
  await until(() => f.b.texts().some(x => x.startsWith('Board ·')), 'board');
  const board = f.b.sent().find(x => x.text.startsWith('Board ·'));
  assert.match(board.text, /Working\n1\. Claude · working, can steer · just now/);
  assert.match(board.text, /2\. Codex · changed 1 file · just now/);
  assert.doesNotMatch(board.text, /Secret|shop/, 'no titles or project names unless chosen');
  assert.match(board.text, /sent only for the Telegram chat/);
  // Stop for the running chat; no Reply or Diff for another chat while sharing is off.
  const buttons = board.reply_markup.inline_keyboard.flat();
  assert.deepEqual(buttons.map(b => b.text), ['Stop 1']);
  assert.equal(buttons[0].callback_data, 'b:s:' + long);

  // /steer 1 goes into the running reply.
  f.b.send('/steer 1 use the blue header');
  await until(() => f.b.texts().some(x => /^Added to 1?\.? ?Claude/.test(x) || /Added to Claude/.test(x)), 'steered');
  assert.deepEqual(a.steers, ['use the blue header']);
  // Reply and Diff for another chat are refused while sharing is off.
  f.b.send('/reply 2');
  await until(() => f.b.texts().some(x => /Reply text is sent only for the Telegram chat/.test(x)), 'reply refused');
  f.b.send('/diff 2');
  await until(() => f.b.texts().some(x => /Diffs are sent only for the Telegram chat/.test(x)), 'diff refused');
  assert.equal(f.b.docs.length, 0);
  assert.ok(!f.b.texts().some(x => /Secret plan/.test(x)));

  // A Stop press from someone else is refused; yours stops the reply.
  f.b.press('b:s:' + long, { from: 777, chat: 777 });
  await until(() => f.b.answers().includes('This board is closed.'), 'stranger refused');
  assert.ok(f.host.jobs.has(long));
  f.b.press('b:s:' + long);
  await until(() => !f.host.jobs.has(long), 'stopped');
  assert.ok(f.b.answers().includes('Stopping…'));
  f.b.send('/stop 9');
  await until(() => f.b.texts().some(x => /No chat 9 on your last \/board/.test(x)), 'unknown number');
});

test('with sharing on, Reply sends the last reply and Diff sends its changes as a file; titles follow the title setting', async t => {
  const a = agent();
  const f = fixture(t, a.run);
  await on(f, { share: true, title: true });
  const edited = await projectChat(f, 'Header work');
  await f.host.startIn(edited, 'Edit the header');
  await until(() => f.host.db.threads.find(x => x.uuid === edited).turns.length === 1, 'edit reply');
  f.b.send('/board');
  await until(() => f.b.texts().some(x => x.startsWith('Board ·')), 'board');
  const board = f.b.sent().find(x => x.text.startsWith('Board ·'));
  assert.match(board.text, /1\. Codex · Header work · shop · changed 1 file/);
  assert.doesNotMatch(board.text, /sent only for the Telegram chat/);
  assert.deepEqual(board.reply_markup.inline_keyboard.flat().map(b => b.text), ['Reply 1', 'Diff 1']);
  f.b.press('b:r:' + edited);
  await until(() => f.b.texts().some(x => /Secret plan: changed header\.css\./.test(x)), 'reply sent');
  f.b.press('b:d:' + edited);
  await until(() => f.b.docs.length === 1, 'diff sent');
  const doc = f.b.docs[0];
  assert.equal(doc.method, 'sendDocument');
  assert.equal(doc.chat, String(ME));
  assert.equal(doc.name, 'maxwell-header-work.diff');
  assert.match(doc.caption, /Codex · Header work · shop · 1 file · \+1 −1/);
  assert.match(doc.text, /--- a\/header\.css\n\+\+\+ b\/header\.css\n@@ .*\n-h1 \{ color: black; \}\n\+h1 \{ color: blue; \}/);
});

test('digest settings, timing and content', async t => {
  assert.equal(checkSettings({ enabled: true, chatId: '1', digest: '08:30' }, true).digest, '08:30');
  assert.equal(checkSettings({ enabled: false, chatId: '1', digest: '08:30' }, true).digest, '', 'off with Telegram off');
  for (const digest of ['8:30', '24:00', '08:60', 'noon']) assert.throws(() => checkSettings({ enabled: true, chatId: '1', digest }, true), /digest time/);
  const at = (h, m, day = 10) => new Date(2026, 11, day, h, m).getTime();
  assert.equal(digest.slot('08:00', at(9, 0)), at(8, 0));
  assert.equal(digest.slot('08:00', at(7, 0)), at(8, 0, 9), 'before today\'s time, the slot is yesterday');
  assert.equal(digest.due('', 0, at(9, 0)), false);
  assert.equal(digest.due('08:00', undefined, at(9, 0)), null, 'turning it on starts the clock');
  assert.equal(digest.due('08:00', at(7, 0), at(9, 0)), true);
  assert.equal(digest.due('08:00', at(8, 5), at(9, 0)), false, 'once a day');
  assert.equal(digest.due('08:00', at(8, 5, 8), at(7, 0)), true, 'the PC was off at 8:00 yesterday');

  const f = fixture(t, async () => ({ text: 'ok' }));
  await on(f, { digest: '08:00' });
  const db = f.host.db, now = Date.now();
  const chat = db.threads[0];
  chat.title = 'Private title';
  chat.turns.push({ id: 'codex', at: now - 3600e3, question: 'q', answer: 'secret answer', activity: { files: ['a.js', 'b.js'] } },
    { id: 'claude', at: now - 1800e3, question: 'q', answer: 'secret answer 2' }, { id: 'codex', at: now - 3 * 864e5, question: 'old', answer: 'old' });
  db.usage.push({ id: 'openai', at: now - 600e3, model: 'gpt-5.5', usage: { input: 1_000_000, output: 0 }, request: 'r1', state: 'ok' });
  const text = digest.build(f.host, { since: now - 864e5, now });
  assert.match(text, /^Maxwell digest · since /);
  assert.match(text, /Replies finished: 2 \(Codex 1, Claude 1\)/);
  assert.match(text, /Files changed: 2 in 1 chat/);
  assert.match(text, /Needs you: 0 · Working: 0 · Ready to review: \d/);
  assert.match(text, /Spent: \$\d+\.\d\d on API keys/);
  assert.doesNotMatch(text, /secret|Private title|a\.js/);
  assert.match(digest.build(f.host, { since: now - 864e5, now, titles: true }), /• Private title · 2 replies/);

  // The first tick starts the clock, the next due tick sends once, and /digest sends one on request.
  delete db.telegramDigestAt;
  assert.equal(f.host.tasks.tick(now), false);
  assert.equal(db.telegramDigestAt, now);
  db.telegramDigestAt = digest.slot('08:00', now) - 60e3;
  assert.equal(f.host.tasks.tick(now), true);
  assert.equal(f.host.tasks.tick(now + 60e3), false);
  await until(() => f.b.texts().some(x => x.startsWith('Maxwell digest')), 'digest sent');
  f.b.send('/digest');
  await until(() => f.b.texts().filter(x => x.startsWith('Maxwell digest')).length === 2, 'digest on request');
});
