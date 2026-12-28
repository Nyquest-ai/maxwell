'use strict';
// The daily digest on Telegram (0.96): what finished, what failed, what waits
// for you and what it cost since the last digest. Counts and money only, plus
// chat titles when "Include the chat title" is on. No reply text, commands or
// file names. Sent at the chosen time, or when Maxwell next runs if the PC was
// off then.
const { labels } = require('./core.cjs');
const costs = require('./costs.cjs');
const board = require('./board.cjs');

const WEEK = 7 * 864e5;

// The most recent scheduled time at or before now, for "HH:MM" local time.
function slot(time, now = Date.now()) {
  const [h, m] = String(time).split(':').map(Number);
  const at = new Date(now);
  at.setHours(h, m, 0, 0);
  if (at.getTime() > now) at.setDate(at.getDate() - 1);
  return at.getTime();
}

// Whether a digest is due. The first check after turning it on only starts the clock.
function due(time, last, now = Date.now()) {
  if (!time) return false;
  if (!Number.isFinite(last)) return null;
  return last < slot(time, now);
}

function clean(text, max) {
  const t = String(text ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

function build(host, { since, now = Date.now(), titles = false } = {}) {
  const db = host.db, from = Math.max(Number.isFinite(since) ? since : now - 864e5, now - WEEK);
  const done = {}, chats = [];
  let replies = 0, failed = 0, files = 0, changedChats = 0;
  for (const t of db.threads) {
    if (t.temporary) continue;
    const turns = (t.turns || []).filter(x => (x.at || 0) >= from && (x.at || 0) <= now);
    for (const x of turns) { replies++; done[x.id] = (done[x.id] || 0) + 1; }
    const changed = new Set(turns.flatMap(x => [...(x.checkpoint?.files || []).map(f => f.path), ...(x.activity?.files || [])])).size;
    if (changed) { files += changed; changedChats++; }
    const fail = t.failure && !String(t.failure).startsWith('Stopped') && (t.updated || 0) >= from;
    if (fail) failed++;
    if (turns.length || fail) chats.push({ title: t.title, n: turns.length, fail, at: t.updated || 0 });
  }
  // Money from the send log, the same numbers as the Usage page.
  const { prices } = costs.settings(db.prefs);
  let billed = 0, value = 0;
  for (const e of db.usage || []) {
    if (!e.usage || !(e.at >= from && e.at <= now) || e.id === 'local') continue;
    const cost = costs.estimate(e.usage, e.model || db.configs?.[e.id]?.model || '', prices);
    if (cost === null) continue;
    if (costs.BILLED.has(e.id)) billed += cost; else value += cost;
  }
  const month = costs.summary(db, now).billed.month;
  const view = board.items(host, now);
  const by = Object.entries(done).sort((a, b) => b[1] - a[1]).map(([id, n]) => (labels[id] || id) + ' ' + n).join(', ');
  const lines = ['Maxwell digest · since ' + new Date(from).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }),
    'Replies finished: ' + replies + (by ? ' (' + by + ')' : ''),
    ...(failed ? ['Did not finish: ' + failed] : []),
    ...(files ? ['Files changed: ' + files + ' in ' + changedChats + (changedChats === 1 ? ' chat' : ' chats')] : []),
    'Needs you: ' + view.counts.needs + ' · Working: ' + view.counts.working + ' · Ready to review: ' + view.counts.review,
    'Spent: ' + costs.money(billed) + ' on API keys' + (value ? ' · ' + costs.money(value) + ' of plan use' : '') + ' · this month ' + costs.money(month)];
  if (titles && chats.length) {
    chats.sort((a, b) => b.at - a.at);
    lines.push('', ...chats.slice(0, 8).map(c => '• ' + clean(c.title, 70) + (c.fail ? ' · did not finish' : ' · ' + c.n + (c.n === 1 ? ' reply' : ' replies'))));
    if (chats.length > 8) lines.push('…and ' + (chats.length - 8) + ' more');
  }
  if (!replies && !failed && !view.counts.needs && !view.counts.working) lines.splice(1, lines.length - 1, 'Nothing happened since the last digest.');
  return lines.join('\n');
}

module.exports = { build, due, slot };
