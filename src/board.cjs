'use strict';
// The Board (0.94): every chat that is working, needs you, is ready to review or recently
// finished, as cards in four columns, so you can see all your agents at once and act
// without opening each chat. Read-only: actions use the existing commands (open, stop,
// steer, approve).
const path = require('node:path');
const { labels } = require('./core.cjs');
const costs = require('./costs.cjs');

const DONE_DAYS = 3, DONE_MAX = 20, CARDS_MAX = 120;
const COLUMNS = ['needs', 'working', 'review', 'done'];

// One line from a reply: the last non-empty line, without Markdown marks.
function lastLine(text, max = 160) {
  const lines = String(text || '').split('\n').map(l => l.replace(/^[\s>#*\-+|`]+|[*_`|]+$/g, '').replace(/\*\*|__|`/g, '').trim()).filter(l => l && !/^[-=]{3,}$/.test(l));
  const line = lines.at(-1) || '';
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
}

// Why a chat is waiting for you, for the Board and Windows notifications. With
// secret === false (notifications, which can show on the lock screen) it names the kind
// of action only: no command, address or tool arguments.
function reason(review, { secret = true } = {}) {
  if (!review) return '';
  const who = review.provider || 'The assistant';
  if (review.kind === 'command') {
    const risk = review.risk === 'high' ? 'a high-risk command' : review.risk === 'medium' ? 'a command (medium risk)' : 'a command';
    return who + ' wants to run ' + (secret && review.command ? '`' + String(review.command).replace(/\s+/g, ' ').slice(0, 120) + '`' : risk);
  }
  if (review.kind === 'memory') return who + ' wants to remember ' + (secret && review.note ? '"' + String(review.note).slice(0, 120) + '"' : 'a note') + (review.scope === 'everywhere' ? ' for every chat' : ' for this project');
  if (review.kind === 'file') return who + ' wants to ' + ({ read: 'read', search: 'search', edit: 'change', delete: 'delete', move: 'move' }[review.action] || 'use') + ' ' + (secret && review.file ? String(review.file).slice(0, 80) : 'a secret file');
  if (review.kind === 'chat') return who + ' wants to read ' + (secret && review.title ? 'the chat "' + String(review.title).slice(0, 80) + '"' : 'another chat');
  if (review.kind === 'site') return who + ' wants to open ' + (secret && review.host ? String(review.host).slice(0, 80) : 'a website') + ' in the Maxwell browser';
  return who + ' wants to use ' + String(review.server || 'a tool').slice(0, 60) + (review.tool ? ' · ' + String(review.tool).slice(0, 60) : '');
}

// A branch with edits since it started, or since it was last merged or pushed.
function branchWork(t) {
  const wt = t.worktree, since = Math.max(wt.at || 0, wt.merged?.at || 0, wt.pr?.at || 0);
  return t.turns.some(x => (x.at || 0) >= since && (x.checkpoint?.files?.length || x.activity?.files?.length || x.activity?.edits));
}

function card(host, t, now) {
  const job = host.jobs.get(t.uuid);
  const review = host.extensions?.reviewFor?.(t.uuid) || null;
  const running = !!host.busy?.(t.uuid);
  const last = t.turns.at(-1);
  const check = last?.check;
  const failed = !!t.failure && !String(t.failure).startsWith('Stopped');
  const files = new Set([...(last?.checkpoint?.files || []).map(f => f.path), ...(last?.activity?.files || [])]).size;
  const branch = t.worktree?.branch ? { name: t.worktree.branch.replace(/^(?:maxwell|gambit)\//, ''), ...(t.worktree.pr && { pr: t.worktree.pr.url || true }) } : null;
  let column = 'done', why = '';
  if (review) { column = 'needs'; why = reason(review); }
  else if (running) column = 'working';
  else if (failed && (t.unread || now - (t.updated || 0) < DONE_DAYS * 864e5)) { column = 'needs'; why = 'Did not finish: ' + String(t.failure).split('\n')[0].slice(0, 140); }
  else if (check && !check.ok && !check.declined) { column = 'needs'; why = 'Check failed: ' + String(check.command || '').slice(0, 80); }
  else if (t.compare && t.compare.kept === undefined) { column = 'review'; why = 'Comparison ready to review'; }
  else if (branch && branchWork(t)) { column = 'review'; why = 'Changes on branch ' + branch.name; }
  else if (t.unread && files) { column = 'review'; why = files === 1 ? 'Changed 1 file' : 'Changed ' + files + ' files'; }
  const at = running ? t.pending?.at || t.updated : t.updated;
  if (column === 'done' && (!last || now - (at || 0) > DONE_DAYS * 864e5)) return null;
  const spent = costs.chatCost(t, host.db.prefs);
  return {
    uuid: t.uuid, title: String(t.title || 'Chat').slice(0, 120), id: running ? t.pending?.id || t.id : last?.id || t.id, label: labels[running ? t.pending?.id || t.id : last?.id || t.id] || '',
    column, why, at: at || 0, unread: !!t.unread && t.uuid !== host.db.active,
    place: t.folder ? path.basename(t.folder) : '', ...(branch && { branch }),
    line: running ? lastLine(job?.stream) || String(job?.status || 'Working…').slice(0, 160) : failed ? '' : lastLine(last?.answer),
    status: running ? String(job?.status || '').slice(0, 120) : '',
    files, cost: spent.priced ? Math.round(spent.total * 10000) / 10000 : null,
    ...(running && { request: t.pending?.request || '', steerable: !!host.steerable?.(t.uuid), started: t.pending?.at || 0 }),
    ...(review && { approval: { ticket: review.ticket, kind: review.kind || 'tool', expiresAt: review.expiresAt, risk: review.risk || '', details: String(review.details || '').slice(0, 2000) } })
  };
}

function items(host, now = Date.now()) {
  const cards = [];
  for (const t of host.db.threads) {
    if (t.archived || t.temporary) continue;
    const c = card(host, t, now);
    if (c) cards.push(c);
  }
  // Newest first; Done keeps only the latest few.
  cards.sort((a, b) => b.at - a.at);
  let done = 0;
  const shown = cards.filter(c => c.column !== 'done' || ++done <= DONE_MAX).slice(0, CARDS_MAX);
  const counts = Object.fromEntries(COLUMNS.map(k => [k, shown.filter(c => c.column === k).length]));
  return { cards: shown, counts, at: now };
}

module.exports = { items, reason, lastLine, COLUMNS };
