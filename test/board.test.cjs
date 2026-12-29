'use strict';
// 0.94: the Board, blocked-alert wording, and pull requests from a chat's branch.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const board = require('../src/board.cjs');
const pr = require('../src/pull-request.cjs');

const now = Date.UTC(2026, 11, 27, 12);
const turn = (over = {}) => ({ id: 'claude', at: now - 60_000, question: 'q', answer: 'Line one\n\n**Done:** fixed the header.', ...over });
function fakeHost(threads, { running = [], reviews = {}, streams = {}, steer = [] } = {}) {
  return {
    db: { threads, prefs: {}, active: 'none' },
    jobs: new Map(running.map(u => [u, { stream: streams[u] || '', status: 'Running a command' }])),
    busy: u => running.includes(u), steerable: u => steer.includes(u),
    extensions: { reviewFor: u => reviews[u] ? { ...reviews[u] } : null }
  };
}

test('cards land in Needs you, Working, Ready to review and Done, newest first', () => {
  const threads = [
    { uuid: 'run', title: 'Refactor', id: 'claude', turns: [], pending: { id: 'claude', at: now - 90_000, request: 'r1' }, updated: now - 90_000, folder: path.resolve(path.sep, 'code', 'shop') },
    { uuid: 'ask', title: 'Tests', id: 'codex', turns: [turn({ id: 'codex' })], pending: { id: 'codex', at: now - 30_000, request: 'r2' }, updated: now - 30_000 },
    { uuid: 'fail', title: 'Broken', id: 'grok', turns: [turn()], failure: 'Grok Build did not finish.', unread: true, updated: now - 5_000 },
    { uuid: 'stopped', title: 'Stopped one', id: 'grok', turns: [turn()], failure: 'Stopped. Check any project changes.', updated: now - 4_000 },
    { uuid: 'branch', title: 'Feature', id: 'claude', turns: [turn({ activity: { files: ['a.js'] } })], updated: now - 20_000,
      worktree: { branch: 'maxwell/feature-abc123', at: now - 100_000 } },
    { uuid: 'merged', title: 'Merged', id: 'claude', turns: [turn({ activity: { files: ['b.js'] } })], updated: now - 21_000,
      worktree: { branch: 'maxwell/merged-1', at: now - 100_000, merged: { at: now - 10_000 } } },
    { uuid: 'old', title: 'Old', id: 'claude', turns: [turn()], updated: now - 10 * 864e5 },
    { uuid: 'arch', title: 'Archived', id: 'claude', turns: [turn()], updated: now, archived: true },
    { uuid: 'tmp', title: 'Temp', id: 'claude', turns: [turn()], updated: now, temporary: true },
    { uuid: 'check', title: 'Lint', id: 'codex', turns: [turn({ check: { ok: false, command: 'npm test' } })], updated: now - 50_000 }
  ];
  const host = fakeHost(threads, { running: ['run', 'ask'], streams: { run: 'Reading files\n\n- updating `cart.js`' }, steer: ['run'],
    reviews: { ask: { ticket: 't1', kind: 'command', command: 'npm   test', risk: 'medium', provider: 'Codex', expiresAt: now + 1e5, details: 'Command: npm test' } } });
  const b = board.items(host, now);
  const col = id => b.cards.find(c => c.uuid === id)?.column;
  assert.equal(col('ask'), 'needs');
  assert.equal(b.cards.find(c => c.uuid === 'ask').why, 'Codex wants to run `npm test`');
  assert.equal(b.cards.find(c => c.uuid === 'ask').approval.ticket, 't1');
  assert.equal(col('run'), 'working');
  const run = b.cards.find(c => c.uuid === 'run');
  assert.deepEqual([run.line, run.steerable, run.request, run.place], ['updating cart.js', true, 'r1', 'shop']);
  assert.equal(col('fail'), 'needs');
  assert.match(b.cards.find(c => c.uuid === 'fail').why, /^Did not finish/);
  assert.equal(col('stopped'), 'done', 'a reply you stopped yourself does not need you');
  assert.equal(col('check'), 'needs');
  assert.equal(col('branch'), 'review');
  assert.equal(b.cards.find(c => c.uuid === 'branch').branch.name, 'feature-abc123');
  assert.equal(col('merged'), 'done', 'merged with nothing new since');
  for (const gone of ['old', 'arch', 'tmp']) assert.equal(col(gone), undefined);
  assert.deepEqual(b.counts, { needs: 3, working: 1, review: 1, done: 2 });
  const ats = b.cards.map(c => c.at);
  assert.deepEqual(ats, [...ats].sort((x, y) => y - x));
});

test('blocked reasons name the action in the app but never the command or site on a notification', () => {
  const cmd = { kind: 'command', command: 'curl https://secret.example/token', risk: 'high', provider: 'Claude Code' };
  assert.equal(board.reason(cmd), 'Claude Code wants to run `curl https://secret.example/token`');
  assert.equal(board.reason(cmd, { secret: false }), 'Claude Code wants to run a high-risk command');
  const site = { kind: 'site', host: 'bank.example', provider: 'Codex' };
  assert.equal(board.reason(site, { secret: false }), 'Codex wants to open a website in the Maxwell browser');
  assert.match(board.reason(site), /bank\.example/);
  assert.equal(board.reason({ server: 'github', tool: 'create_issue', provider: 'OpenAI' }), 'OpenAI wants to use github · create_issue');
  // 0.95: a memory note shows its text on the Board, never in a Windows notification.
  const note = { kind: 'memory', provider: 'Codex', scope: 'everywhere', note: 'Prefers short answers.' };
  assert.equal(board.reason(note), 'Codex wants to remember "Prefers short answers." for every chat');
  assert.equal(board.reason({ ...note, scope: 'project' }, { secret: false }), 'Codex wants to remember a note for this project');
  assert.equal(board.reason(null), '');
  assert.equal(board.lastLine('a\n\n| x | y |\n---\n'), 'x | y');
});

test('GitHub remotes, credentials kept out of display, and pull request links', () => {
  for (const url of ['https://github.com/Nyquest-ai/maxwell.git', 'git@github.com:Nyquest-ai/maxwell.git', 'https://user:tok@github.com/Nyquest-ai/maxwell', 'ssh://git@github.com/Nyquest-ai/maxwell.git'])
    assert.deepEqual(pr.github(url), { owner: 'Nyquest-ai', repo: 'maxwell' }, url);
  assert.equal(pr.github('https://gitlab.com/a/b.git'), null);
  assert.equal(pr.github('https://github.com.evil.example/a/b'), null);
  assert.equal(pr.scrub('https://user:tok@github.com/a/b'), 'https://github.com/a/b');
  assert.equal(pr.compareUrl({ owner: 'a', repo: 'b' }, 'main', 'maxwell/x-1'), 'https://github.com/a/b/compare/main...maxwell%2Fx-1?expand=1');
  assert.equal(pr.pullUrl('Creating...\nhttps://github.com/a/b/pull/42\n'), 'https://github.com/a/b/pull/42');
  const body = pr.describe({ turns: [{ id: 'claude' }, { id: 'codex' }, { id: 'claude' }] }, { files: ['src/a.js', 'odd`name'], fileCount: 2 }, { claude: 'Claude Code', codex: 'Codex' });
  assert.match(body, /^Made in Maxwell with Claude Code, Codex\./);
  assert.match(body, /- `odd'name`/);
});

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
test('Push and open pull request commits the branch, pushes only it, and never touches your checkout', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-pr-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const remote = path.join(tmp, 'remote.git'), repo = path.join(tmp, 'repo');
  git(tmp, 'init', '--bare', '--quiet', '-b', 'main', remote);
  git(tmp, 'init', '--quiet', '-b', 'main', repo);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) git(repo, 'config', k, v);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '.'); git(repo, 'commit', '--quiet', '-m', 'first');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '--quiet', '-u', 'origin', 'main');
  const wt = await require('../src/worktrees.cjs').create({ folder: repo, profileDir: path.join(tmp, 'profile'), title: 'Header colour', uuid: 'u1' });
  await assert.rejects(pr.open(wt, { title: '  ' }), /Enter a title/);
  assert.deepEqual((await pr.open(wt, { title: 'Nothing yet' })).pushed, false);
  const before = await pr.preview(wt, { ghState: 'ready' });
  assert.deepEqual([before.remote, before.base, before.github, before.gh], ['origin', 'main', false, 'notGitHub']);
  fs.writeFileSync(path.join(wt.folder, 'a.txt'), 'two\n');
  const r = await pr.open(wt, { title: 'Header colour', message: 'Make the header blue' });
  assert.deepEqual([r.pushed, r.committed, r.commits, r.branch, r.base, r.url, r.compare], [true, true, 1, wt.branch, 'main', undefined, undefined]);
  assert.equal(git(remote, 'log', '--format=%s', '-1', wt.branch), 'Make the header blue');
  assert.equal(git(remote, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'), 'main is unchanged on the remote');
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n', 'your checkout is untouched');
  git(repo, 'remote', 'remove', 'origin');
  await assert.rejects(pr.preview(wt), /no remote/);
});

test('a secret file card names the file only where details may be shown (0.99)', () => {
  assert.equal(board.reason({ kind: 'file', provider: 'OpenCode', action: 'edit', file: 'config/.env' }), 'OpenCode wants to change config/.env');
  assert.equal(board.reason({ kind: 'file', provider: 'OpenCode', action: 'read', file: 'config/.env' }, { secret: false }), 'OpenCode wants to read a secret file');
});
