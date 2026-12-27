'use strict';
// Push a chat's branch and open a pull request (0.94). Maxwell asks first and shows the
// remote, branch and base. It commits any uncommitted work on the branch (your git name
// and hooks), pushes only that branch, then opens the pull request with GitHub CLI (gh)
// when it is installed and signed in. Without gh, a GitHub repository gets its "compare"
// page to open in the browser; other hosts get the pushed branch name.
const childProcess = require('node:child_process');
const { git, gitFailure } = require('./checkpoints.cjs');
const worktrees = require('./worktrees.cjs');

const lines = out => String(out).split('\n').map(x => x.trim()).filter(Boolean);

// owner and repository from a GitHub remote address, or null for any other host.
function github(url) {
  const m = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}
// A remote address with any user name or token taken out, for display.
function scrub(url) { return String(url || '').replace(/^(\w+:\/\/)[^@/\s]+@/, '$1'); }
function compareUrl(gh, base, branch) {
  return 'https://github.com/' + gh.owner + '/' + gh.repo + '/compare/' + encodeURIComponent(base) + '...' + encodeURIComponent(branch) + '?expand=1';
}

function run(exe, args, { cwd, input, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = childProcess.execFile(exe, args, { cwd, encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } },
    (error, stdout, stderr) => error ? reject(Object.assign(Error(String(stderr || error.message).trim() || exe + ' failed'), { stdout, stderr, missing: error.code === 'ENOENT' })) : resolve({ stdout, stderr }));
    if (input !== undefined) child.stdin.end(input);
  });
}
async function ghReady(cwd) {
  try { await run('gh', ['auth', 'status'], { cwd, timeout: 20_000 }); return 'ready'; }
  catch (error) { return error.missing ? 'missing' : 'signedOut'; }
}

async function remoteOf(root) {
  const names = lines(await git(['remote'], { cwd: root }));
  const name = names.includes('origin') ? 'origin' : names[0];
  if (!name) throw Error('This repository has no remote to push to. Add one (for example on GitHub), then try again.');
  const url = (await git(['remote', 'get-url', name], { cwd: root })).trim();
  return { name, url };
}

// What would happen, for the confirmation: nothing is changed.
async function preview(wt, { ghState } = {}) {
  const s = await worktrees.status(wt);
  const remote = await remoteOf(wt.root);
  const base = s.baseBranch || s.into;
  if (!base) throw Error('This branch did not start from a named branch, so there is nothing to open a pull request against.');
  const gh = github(remote.url);
  return { remote: remote.name, url: scrub(remote.url), github: !!gh, branch: wt.branch, base, commits: s.commits, uncommitted: s.uncommitted,
    files: s.files.slice(0, 50), fileCount: s.fileCount, gh: gh ? ghState || await ghReady(wt.path) : 'notGitHub' };
}

function pullUrl(text) { return (/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/.exec(String(text)) || [])[0] || ''; }

async function open(wt, { title, body = '', message, draft = false } = {}) {
  worktrees.valid(wt) || (() => { throw Error('This chat has no branch.'); })();
  const heading = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  if (!heading) throw Error('Enter a title for the pull request.');
  const info = await preview(wt);
  await git(['check-ref-format', '--branch', info.base], { cwd: wt.root }).catch(() => { throw Error('The base branch name is not valid.'); });
  const committed = await worktrees.commitAll(wt, typeof message === 'string' && message.trim() ? message.trim().slice(0, 4000) : 'Maxwell: ' + heading);
  const ahead = Number((await git(['rev-list', '--count', wt.base + '..HEAD'], { cwd: wt.path })).trim()) || 0;
  if (!ahead) return { pushed: false, committed, reason: 'Nothing to send: this branch has no changes yet.' };
  // Push only this branch, with your hooks and credentials. No force.
  await git(['push', '--set-upstream', info.remote, wt.branch + ':' + wt.branch], { cwd: wt.path, hooks: true })
    .catch(error => { throw /identity/i.test(error.message) ? gitFailure('push', error) : Error('git push failed: ' + error.message); });
  const result = { pushed: true, committed, commits: ahead, remote: info.remote, branch: wt.branch, base: info.base };
  const gh = github((await remoteOf(wt.root)).url);
  if (!gh) return result;
  result.compare = compareUrl(gh, info.base, wt.branch);
  if (info.gh !== 'ready') return result;
  try {
    const { stdout } = await run('gh', ['pr', 'create', '--repo', gh.owner + '/' + gh.repo, '--head', wt.branch, '--base', info.base,
      '--title', heading, '--body-file', '-', ...(draft ? ['--draft'] : [])], { cwd: wt.path, input: String(body).slice(0, 60000) });
    result.url = pullUrl(stdout);
  } catch (error) {
    // gh names the existing pull request when there is one.
    const existing = pullUrl(error.stderr || error.message);
    if (existing) { result.url = existing; result.existing = true; }
    else result.ghError = String(error.message).split('\n')[0].slice(0, 300);
  }
  return result;
}

// The pull request's description: what changed, from Maxwell's own record. No secrets,
// command output or file contents.
function describe(chat, info, labels) {
  const by = [...new Set((chat.turns || []).map(t => labels[t.id]).filter(Boolean))];
  const files = info.files.slice(0, 30).map(f => '- `' + String(f).replace(/`/g, "'") + '`').join('\n');
  return ['Made in Maxwell' + (by.length ? ' with ' + by.join(', ') : '') + '.', '',
    ...(files ? ['**Files changed** (' + info.fileCount + ')', files, ...(info.fileCount > 30 ? ['- …and ' + (info.fileCount - 30) + ' more'] : []), ''] : []),
    'Review the changes before merging.'].join('\n');
}

module.exports = { github, scrub, compareUrl, pullUrl, preview, open, describe, ghReady };
