'use strict';
// 0.95: AGENTS.md, CLAUDE.md, GEMINI.md and MAXWELL.md edited side by side.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Host } = require('../src/host.cjs');
const files = require('../src/instruction-files.cjs');
const instructions = require('../src/instructions.cjs');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-inst-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'shop');
  fs.mkdirSync(project);
  const host = { db: { prefs: { projectRoot: root } }, sharedCache: null, save() {}, workFolder: Host.prototype.workFolder };
  host.sharedView = Host.prototype.sharedView.bind(host);
  return { root, project, host, chat: { uuid: 'c1', folder: project } };
}

test('the four files are listed with who reads them', t => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.project, 'AGENTS.md'), '\uFEFFRun npm test.\r\nUse tabs.\r\n');
  const v = files.list(s.host, s.chat);
  assert.equal(v.project, 'shop');
  assert.deepEqual(v.files.map(f => [f.name, f.where, f.exists]), [['AGENTS.md', 'project', true], ['CLAUDE.md', 'project', false], ['GEMINI.md', 'project', false], ['MAXWELL.md', 'maxwell', false]]);
  assert.equal(v.files[0].text, 'Run npm test.\nUse tabs.\n', 'BOM and CRLF are hidden from the editor');
  assert.match(v.files[0].readers, /Codex, Antigravity, Grok Build and OpenCode/);
  assert.match(v.files[1].readers, /Claude Code/);
  // A chat without a folder gets only MAXWELL.md.
  assert.deepEqual(files.list(s.host, { uuid: 'c2' }).files.map(f => f.name), ['MAXWELL.md']);
  // A branch chat edits the files in its worktree.
  const wt = path.join(s.root, 'wt');
  fs.mkdirSync(wt);
  const branchChat = { ...s.chat, worktree: { folder: wt, branch: 'maxwell/x' } };
  assert.equal(files.list(s.host, branchChat).branch, 'maxwell/x');
  files.save(s.host, branchChat, { name: 'CLAUDE.md', text: 'On the branch.', stamp: '' });
  assert.ok(fs.existsSync(path.join(wt, 'CLAUDE.md')));
  assert.ok(!fs.existsSync(path.join(s.project, 'CLAUDE.md')));
});

test('saving keeps line endings, creates new files and refuses a file that changed on disk', t => {
  const s = setup(t);
  const agents = path.join(s.project, 'AGENTS.md');
  fs.writeFileSync(agents, 'One.\r\n');
  let f = files.list(s.host, s.chat).files[0];
  const v = files.save(s.host, s.chat, { name: 'AGENTS.md', text: 'One.\nTwo.\n\n\n', stamp: f.stamp });
  assert.equal(fs.readFileSync(agents, 'utf8'), 'One.\r\nTwo.\r\n');
  assert.notEqual(v.files[0].stamp, f.stamp);
  // Another program (or an assistant) edits it after the dialog opened.
  f = v.files[0];
  fs.writeFileSync(agents, 'Changed by someone else, longer.\r\n');
  assert.throws(() => files.save(s.host, s.chat, { name: 'AGENTS.md', text: 'Mine', stamp: f.stamp }), /changed on disk/);
  assert.equal(fs.readFileSync(agents, 'utf8'), 'Changed by someone else, longer.\r\n');
  // A new file needs an empty stamp, and an empty new file is not created.
  files.save(s.host, s.chat, { name: 'GEMINI.md', text: '   ', stamp: '' });
  assert.ok(!fs.existsSync(path.join(s.project, 'GEMINI.md')));
  files.save(s.host, s.chat, { name: 'GEMINI.md', text: 'Be brief.', stamp: '' });
  assert.equal(fs.readFileSync(path.join(s.project, 'GEMINI.md'), 'utf8'), 'Be brief.\n');
  assert.throws(() => files.save(s.host, s.chat, { name: 'GEMINI.md', text: 'x', stamp: '' }), /changed on disk/);
  assert.deepEqual(fs.readdirSync(s.project).filter(n => n.endsWith('.tmp')), [], 'no temporary files are left');
});

test('only the four names, only regular text files', t => {
  const s = setup(t);
  for (const name of ['README.md', '../AGENTS.md', 'package.json', '']) assert.throws(() => files.save(s.host, s.chat, { name, text: 'x', stamp: '' }), /Choose a project folder/);
  assert.throws(() => files.save(s.host, s.chat, { name: 'AGENTS.md', text: 'a\0b', stamp: '' }), /plain text/);
  assert.throws(() => files.save(s.host, s.chat, { name: 'AGENTS.md', text: 'x'.repeat(files.MAX + 1), stamp: '' }), /256 KB/);
  fs.mkdirSync(path.join(s.project, 'CLAUDE.md'));
  const v = files.list(s.host, s.chat);
  assert.match(v.files[1].locked, /not a regular file/);
  assert.throws(() => files.save(s.host, s.chat, { name: 'CLAUDE.md', text: 'x', stamp: v.files[1].stamp }), /not a regular file/);
  fs.writeFileSync(path.join(s.project, 'GEMINI.md'), Buffer.from([0x50, 0, 0x51]));
  assert.match(files.list(s.host, s.chat).files[2].locked, /not look like a text file/);
  const outside = path.join(s.root, 'secret.txt');
  fs.writeFileSync(outside, 'secret');
  try {
    fs.symlinkSync(outside, path.join(s.project, 'AGENTS.md'), 'file');
  } catch { return; } // Creating links needs Developer Mode on Windows.
  const linked = files.list(s.host, s.chat).files[0];
  assert.equal(linked.text, '');
  assert.match(linked.locked, /link/);
  assert.throws(() => files.save(s.host, s.chat, { name: 'AGENTS.md', text: 'x', stamp: linked.stamp }), /not a regular file/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'secret');
});

test('MAXWELL.md saved by the user here is approved as saved', t => {
  const s = setup(t);
  const file = path.join(s.root, 'MAXWELL.md');
  fs.writeFileSync(file, 'Written by an assistant.\n');
  assert.equal(s.host.sharedView().status, 'pending');
  const f = files.list(s.host, s.chat).files[3];
  assert.equal(f.text, 'Written by an assistant.\n', 'the user sees the text before saving');
  s.host.db.sharedDeclined = 'old';
  files.save(s.host, s.chat, { name: 'MAXWELL.md', text: 'Use British spelling.', stamp: f.stamp });
  assert.equal(s.host.sharedView().status, 'approved');
  assert.equal(s.host.db.sharedApproved, instructions.sharedState(s.root).hash);
  assert.equal(s.host.db.sharedDeclined, undefined);
});

test('the host offers both operations for the open chat only', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'host.cjs'), 'utf8');
  assert.match(src, /op === 'instructionFiles'/);
  assert.match(src, /op === 'instructionSave'\) \{ check\(data\?\.uuid === chat\.uuid/);
});
