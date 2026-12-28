'use strict';
// Tasks from Telegram. Text sent to the bot from the configured private chat
// goes to one Maxwell chat, the Telegram chat, as if typed there. It runs with
// that chat's assistant, folder and access, which start as a scratch chat with
// no project and are changed only in Maxwell. Approvals still ask as usual, and
// High-risk commands still need Maxwell. Only replies to these tasks are sent
// back to Telegram.
const { labels, providers, thread } = require('./core.cjs');
const inbox = require('./inbox.cjs');
const boardItems = require('./board.cjs');
const digest = require('./digest.cjs');
const path = require('node:path');

const COLUMN = { needs: 'Needs you', working: 'Working', review: 'Ready to review', done: 'Done' };
const NUMBERS_MS = 60 * 60_000, BOARD_MAX = 15, REPLY_MAX = 12000;

const NAMES = { codex: 'codex', claude: 'claude', 'claude code': 'claude', antigravity: 'antigravity', agy: 'antigravity', gemini: 'antigravity',
  openai: 'openai', gpt: 'openai', chatgpt: 'openai', anthropic: 'anthropic', grok: 'xai', xai: 'xai', 'gemini api': 'googleai', googleai: 'googleai', nyquest: 'nyquest', local: 'local' };
const HELP = ['Maxwell tasks from Telegram',
  'Send any message to give it to the assistant in your Telegram chat in Maxwell.',
  '/new [task] start a fresh Telegram chat (same assistant and project)',
  '/use codex|claude|antigravity|opencode|openai|anthropic|grok|googleai|nyquest|local',
  '/board every chat that needs you, is working or is ready, with Stop, Reply and Diff',
  '/steer N text add to chat N\'s running reply (N from /board; none = Telegram chat)',
  '/stop [N] stop chat N, or the Telegram chat',
  '/reply N and /diff N send chat N\'s last reply or its changes',
  '/digest the daily summary now',
  '/status what is running and waiting',
  '/inbox what needs you in Maxwell',
  '/last send the last reply again',
  'Project folder and access are set on the Telegram chat in Maxwell.'].join('\n');

function plain(text, max) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

class RemoteTasks {
  constructor(host) { this.host = host; this.numbers = new Map(); this.numbered = 0; }
  get remote() { return this.host.remote; }
  say(text) { return this.remote.send(text).catch(error => this.remote.log(error?.code || 'TELEGRAM_ERROR')); }
  chat() {
    const db = this.host.db;
    return typeof db.telegramChat === 'string' ? db.threads.find(t => t.uuid === db.telegramChat) : undefined;
  }
  where(chat) {
    if (!chat) return 'No Telegram chat yet. Send a task to start one.';
    const access = chat.folder ? this.host.accessFor(chat) : 'read';
    return 'Telegram chat: ' + labels[chat.id] + ' · ' + (chat.folder ? 'project ' + plain(require('node:path').basename(chat.folder), 60) + ' · ' +
      ({ read: 'read only', edit: 'project edits', full: 'full access' }[access] || access) : 'no project folder');
  }
  async message(text) {
    while (this.host.transaction) await this.host.transaction.promise;
    const t = text.trim();
    const m = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(t);
    if (!m) return this.task(t, false);
    const cmd = m[1].toLowerCase(), arg = (m[2] || '').trim();
    if (cmd === 'start' || cmd === 'help') return this.say(HELP + '\n\n' + this.where(this.chat()));
    if (cmd === 'status') return this.say(this.status());
    if (cmd === 'inbox') return this.say(inbox.text(this.host));
    if (cmd === 'new') {
      if (this.busy(this.chat())) return this.say('Still working on the last task. Send /stop first.');
      this.create(arg, this.chat());
      return arg ? this.task(arg, false) : this.say('Started a fresh Telegram chat. ' + this.where(this.chat()));
    }
    if (cmd === 'use') return this.use(arg);
    if (cmd === 'board') return this.board();
    if (cmd === 'digest') return this.say(this.digestText());
    if (cmd === 'stop') {
      if (arg) { const chat = this.pick(arg); return chat ? this.stop(chat) : this.say(this.unknown(arg)); }
      const chat = this.chat(), job = chat && this.host.jobs.get(chat.uuid);
      if (!job) return this.say('Nothing is running in the Telegram chat.');
      job.controller.abort();
      return this.say('Stopping ' + labels[chat.id] + '.');
    }
    if (cmd === 'steer') {
      const n = /^(\d{1,3})\s+([\s\S]+)$/.exec(arg);
      const chat = n ? this.pick(n[1]) : this.chat(), text = n ? n[2].trim() : arg;
      if (!chat) return this.say(n ? this.unknown(n[1]) : 'No Telegram chat yet. Send a task to start one.');
      if (!text) return this.say('Write what to add, for example: /steer 2 use the blue header');
      return this.steer(chat, text);
    }
    if (cmd === 'reply' || cmd === 'diff') {
      const chat = arg ? this.pick(arg) : this.chat();
      if (!chat) return this.say(arg ? this.unknown(arg) : 'No Telegram chat yet. Send a task to start one.');
      return cmd === 'reply' ? this.reply(chat) : this.diff(chat);
    }
    if (cmd === 'last') {
      const last = this.chat()?.turns.at(-1);
      return this.say(last ? this.result(this.chat(), last) : 'No reply yet.');
    }
    return this.say('Unknown command. Send /help.');
  }
  busy(chat) { return !!chat && (this.host.jobs.has(chat.uuid) || !!chat.pending); }
  create(text, previous) {
    const db = this.host.db;
    const chat = thread(previous?.id || this.host.db.threads.find(t => t.uuid === db.active)?.id || 'codex');
    chat.title = ('Telegram · ' + (plain(text, 100) || 'tasks')).slice(0, 120);
    chat.remote = 'telegram';
    // A fresh chat keeps the project and access the user set on the last one.
    if (previous?.folder) {
      chat.folder = previous.folder;
      if (previous.projectDir) chat.projectDir = previous.projectDir;
      if (previous.accessByFolder) chat.accessByFolder = structuredClone(previous.accessByFolder);
    }
    db.threads.unshift(chat);
    db.telegramChat = chat.uuid;
    this.host.save();
    this.host.push('refresh', { uuid: chat.uuid });
    return chat;
  }
  use(name) {
    const id = NAMES[name.toLowerCase()] || (providers.includes(name.toLowerCase()) ? name.toLowerCase() : '');
    if (!id || !providers.includes(id)) return this.say('Choose one of: codex, claude, antigravity, opencode, openai, anthropic, grok, nyquest, local.');
    const chat = this.chat() || this.create('', null);
    if (this.busy(chat)) return this.say('Still working on the last task. Send /stop first.');
    if (!this.host.view().connections[id]?.available) return this.say(labels[id] + ' is not set up in Maxwell. Open Connections there first.');
    chat.id = id;
    delete chat.native;
    this.host.save();
    this.host.push('refresh', { uuid: chat.uuid });
    return this.say('The Telegram chat now uses ' + labels[id] + '.');
  }
  // Only the Telegram chat's text leaves the PC, unless "share" is on.
  shareable(chat) { return chat?.uuid === this.host.db.telegramChat || this.remote.config.share; }
  name(chat, n) {
    const c = this.remote.config;
    return (n ? n + '. ' : '') + (labels[chat.id] || 'Chat') + (chat.uuid === this.host.db.telegramChat ? ' · Telegram chat'
      : c.title ? ' · ' + plain(chat.title, 60) + (chat.folder ? ' · ' + plain(path.basename(chat.folder), 40) : '') : '');
  }
  pick(arg) {
    const n = Number(String(arg).trim());
    if (!Number.isInteger(n) || Date.now() - this.numbered > NUMBERS_MS) return null;
    const uuid = this.numbers.get(n);
    return uuid ? this.host.db.threads.find(t => t.uuid === uuid) || null : null;
  }
  unknown(arg) { return 'No chat ' + plain(arg, 10) + ' on your last /board. Send /board again.'; }
  ago(at) {
    const m = Math.max(0, Math.round((Date.now() - (at || 0)) / 60_000));
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
  }
  // Every chat that needs you, is working, is ready to review or just finished, numbered for /steer, /stop, /reply and /diff.
  board() {
    const host = this.host, c = this.remote.config, view = boardItems.items(host);
    const cards = view.cards.filter(x => x.column !== 'done').concat(view.cards.filter(x => x.column === 'done').slice(0, 5)).slice(0, BOARD_MAX);
    if (!cards.length) return this.say('The Board is empty: nothing is working, waiting or ready to review.');
    this.numbers = new Map(); this.numbered = Date.now();
    const lines = ['Board · ' + Object.entries(COLUMN).filter(([k]) => k !== 'done').map(([k, w]) => w + ' ' + view.counts[k]).join(' · ')];
    const buttons = [];
    let column = '';
    cards.forEach((card, i) => {
      const n = i + 1, chat = host.db.threads.find(t => t.uuid === card.uuid);
      if (!chat) return;
      this.numbers.set(n, card.uuid);
      if (card.column !== column) { column = card.column; lines.push('', COLUMN[column]); }
      // Why it waits: the command or note only when those are shown on approval cards.
      const review = card.approval ? host.extensions.reviewFor?.(card.uuid) : null;
      const why = review ? boardItems.reason(review, { secret: c.commands }) + ' (approve on its card or in Maxwell)'
        : card.column === 'working' ? (card.steerable ? 'working, can steer' : 'working') + (card.status && this.shareable(chat) ? ': ' + plain(card.status, 60) : '')
        : card.column === 'needs' && /^Did not finish/.test(card.why) ? 'did not finish'
        : card.column === 'needs' ? 'check failed'
        : card.files ? 'changed ' + card.files + (card.files === 1 ? ' file' : ' files') : card.column === 'review' ? 'ready to review' : 'finished';
      lines.push(this.name(chat, n) + ' · ' + why + ' · ' + this.ago(card.at) + (card.cost ? ' · $' + card.cost.toFixed(2) : ''));
      const row = [];
      if (card.column === 'working') row.push({ text: 'Stop ' + n, callback_data: 'b:s:' + card.uuid });
      else if (this.shareable(chat) && chat.turns.length) {
        row.push({ text: 'Reply ' + n, callback_data: 'b:r:' + card.uuid });
        if (chat.turns.at(-1)?.checkpoint?.files?.length) row.push({ text: 'Diff ' + n, callback_data: 'b:d:' + card.uuid });
      }
      if (row.length) buttons.push(row);
    });
    if (view.cards.length > cards.length) lines.push('', '…and ' + (view.cards.length - cards.length) + ' more in Maxwell (Ctrl + B).');
    if (!c.share) lines.push('', 'Reply text and diffs are sent only for the Telegram chat. Turn on sharing in Maxwell’s Telegram settings for every chat.');
    return this.remote.send(lines.join('\n'), { max: 2, buttons: buttons.slice(0, 20) }).catch(error => this.remote.log(error?.code || 'TELEGRAM_ERROR'));
  }
  // A button press on /board.
  action(kind, uuid) {
    const chat = this.host.db.threads.find(t => t.uuid === uuid);
    if (!chat) return this.say('That chat is gone.');
    return kind === 'stop' ? this.stop(chat) : kind === 'reply' ? this.reply(chat) : this.diff(chat);
  }
  stop(chat) {
    const job = this.host.jobs.get(chat.uuid);
    if (!job) return this.say('Nothing is running in ' + this.name(chat) + '.');
    job.controller.abort();
    return this.say('Stopping ' + this.name(chat) + '.');
  }
  async steer(chat, text) {
    if (!this.host.jobs.has(chat.uuid)) return this.say('Nothing is running in ' + this.name(chat) + '. Send the message as a task instead.');
    try {
      const r = await this.host.steer({ uuid: chat.uuid, text });
      return this.say(r.steered ? 'Added to ' + this.name(chat) + '’s running reply.' : r.ended ? 'That reply had already finished. Nothing was added.'
        : labels[chat.id] + ' can’t take additions while it works. Maxwell will send it as the next message when this reply ends.');
    } catch (error) { return this.say('Could not add it: ' + plain(error.message, 200)); }
  }
  reply(chat) {
    if (!this.shareable(chat)) return this.say('Reply text is sent only for the Telegram chat. Turn on sharing in Maxwell’s Telegram settings to get it for every chat.');
    const last = chat.turns.at(-1);
    if (!last) return this.say('No reply yet in ' + this.name(chat) + '.');
    const r = this.result(chat, last);
    return this.say(r.length > REPLY_MAX ? r.slice(0, REPLY_MAX) + '\n… The rest is in Maxwell.' : r);
  }
  async diff(chat) {
    if (!this.shareable(chat)) return this.say('Diffs are sent only for the Telegram chat. Turn on sharing in Maxwell’s Telegram settings to get them for every chat.');
    const cp = chat.turns.at(-1)?.checkpoint;
    if (!cp?.files?.length) return this.say('The last reply in ' + this.name(chat) + ' changed no files Maxwell can show.');
    let d;
    try { d = await require('./checkpoints.cjs').diff(cp); } catch (error) { return this.say('Could not read the changes: ' + plain(error.message, 200)); }
    const text = d.files.map(f => '--- a/' + f.path + '\n+++ b/' + f.path + '\n' + (f.binary ? 'Binary file changed\n' : f.hunks.length ? f.hunks.join('')
      : f.truncated ? '(too large to include; open the review in Maxwell)\n' : '')).join('\n');
    const slug = plain(chat.title, 40).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
    const caption = this.name(chat) + ' · ' + d.files.length + (d.files.length === 1 ? ' file' : ' files') + ' · +' + (d.added || 0) + ' −' + (d.removed || 0);
    try { await this.remote.document('maxwell-' + (slug || 'changes') + '.diff', text, caption); }
    catch (error) { this.remote.log(error?.code || 'TELEGRAM_ERROR'); return this.say('Telegram did not take the file: ' + plain(error.message, 200)); }
  }
  digestText(now = Date.now()) {
    const db = this.host.db;
    return digest.build(this.host, { since: Number.isFinite(db.telegramDigestAt) ? db.telegramDigestAt : now - 864e5, now, titles: this.remote.config.title });
  }
  // Called every minute: send the daily digest when its time has come.
  tick(now = Date.now()) {
    const c = this.remote.config, db = this.host.db;
    if (!this.remote.on || !c.digest) return false;
    const due = digest.due(c.digest, db.telegramDigestAt, now);
    if (due === null) { db.telegramDigestAt = now; this.host.save({ indexOnly: true }); return false; }
    if (!due) return false;
    const text = this.digestText(now);
    db.telegramDigestAt = now;
    this.host.save({ indexOnly: true });
    this.remote.send(text, { max: 1 }).catch(error => this.remote.log(error?.code || 'TELEGRAM_ERROR'));
    return true;
  }
  status() {
    const host = this.host, lines = [];
    for (const job of host.jobs.values()) {
      const chat = host.db.threads.find(t => t.uuid === job.uuid);
      lines.push('• ' + labels[job.id] + ' · ' + plain(chat?.title, 60) + (host.extensions.reviewFor?.(job.uuid) ? ' · waiting for approval' : job.status ? ' · ' + plain(job.status, 60) : ''));
    }
    return [lines.length ? 'Running:\n' + lines.join('\n') : 'Nothing is running.', this.where(this.chat())].join('\n\n');
  }
  result(chat, turn) {
    const head = labels[turn.id] + ' · ' + plain(chat.title, 80) + (turn.switchedFrom ? '\n' + labels[turn.id] + ' answered because ' + labels[turn.switchedFrom.id] + ' reached a limit.' : '');
    const check = turn.check ? turn.check.ok ? '\n\nCheck passed: ' + turn.check.command
      : turn.check.declined ? '\n\nCheck not run.' : turn.check.error ? '\n\nCheck could not finish.' : '\n\nCheck failed: ' + turn.check.command + ' (exit ' + turn.check.exitCode + ')' : '';
    return head + '\n\n' + turn.answer + check;
  }
  async task(text, fresh) {
    const host = this.host;
    if (host.exclusive || host.swarming) return this.say('Maxwell is running a Swarm, plan or media job. Try again when it finishes.');
    let chat = fresh ? null : this.chat();
    if (this.busy(chat)) return this.say('Still working on the last task. Send /stop to stop it, or wait for the reply.');
    if (!chat) chat = this.create(text, null);
    const uuid = chat.uuid, label = labels[chat.id];
    let reply;
    try {
      reply = host.startIn(uuid, text);
      const job = host.jobs.get(uuid);
      if (job) job.remote = true;
    } catch (error) { return this.say('Could not start: ' + plain(error.message, 300)); }
    this.say(label + ' is working on it.');
    try { await reply; }
    catch (error) { return this.say('Could not start: ' + plain(error.message, 300)); }
    // A limit refusal may continue on the next assistant first.
    while (host.followUps.has(uuid)) await host.followUps.get(uuid);
    const live = host.db.threads.find(t => t.uuid === uuid);
    if (!live) return;
    if (live.failure) return this.say(label + ' could not finish: ' + plain(live.failure, 600));
    const last = live.turns.at(-1);
    if (last) return this.say(this.result(live, last));
  }
}

module.exports = { RemoteTasks, NAMES, HELP };
