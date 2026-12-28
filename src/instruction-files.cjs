'use strict';
// Instruction files in one place (0.95). Each assistant reads its own file from the
// project folder: AGENTS.md (Codex, Antigravity, Grok Build, OpenCode), CLAUDE.md
// (Claude Code) and GEMINI.md (Antigravity). MAXWELL.md in the Maxwell folder goes to
// all of them. The user edits them side by side here. Only those names, only regular
// files (no links), and a save is refused when the file changed on disk since it was
// opened, so an assistant's edit is never overwritten without being seen.
const fs = require('node:fs');
const path = require('node:path');
const instructions = require('./instructions.cjs');
const workspace = require('./workspace.cjs');

const MAX = 256 * 1024;
const READERS = {
  'AGENTS.md': 'Codex, Antigravity, Grok Build and OpenCode read it. Maxwell adds it for the API assistants with project tools.',
  'CLAUDE.md': 'Claude Code reads it. Maxwell adds it for Codex when there is no AGENTS.md.',
  'GEMINI.md': 'Antigravity reads it.',
  [instructions.SHARED]: 'Every assistant in Maxwell gets it at the start of a conversation, in every chat.'
};
const check = (ok, message) => { if (!ok) throw Error(message); };
const stampOf = stat => stat ? stat.size + ':' + Math.round(stat.mtimeMs) : '';

function places(host, chat) {
  const folder = host.workFolder(chat) || chat.folder || '';
  const root = workspace.root(host) || '';
  return [
    ...(folder ? instructions.FILES.map(name => ({ name, dir: folder, where: 'project' })) : []),
    ...(root ? [{ name: instructions.SHARED, dir: root, where: 'maxwell' }] : [])
  ];
}

function readOne({ name, dir, where }) {
  const file = path.join(dir, name);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  const base = { name, where, readers: READERS[name], exists: !!stat, stamp: stampOf(stat) };
  if (!stat) return { ...base, text: '' };
  if (!stat.isFile()) return { ...base, text: '', locked: 'This is a link or folder, not a regular file, so Maxwell does not open it.' };
  if (stat.size > MAX) return { ...base, text: '', locked: 'This file is over 256 KB. Open it in an editor instead.' };
  const raw = fs.readFileSync(file);
  if (raw.includes(0)) return { ...base, text: '', locked: 'This does not look like a text file.' };
  return { ...base, text: raw.toString('utf8').toWellFormed().replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') };
}

function list(host, chat) {
  const folder = host.workFolder(chat) || chat.folder || '';
  return { project: folder ? path.basename(folder) : '', branch: chat.worktree?.branch || '', files: places(host, chat).map(readOne) };
}

function save(host, chat, { name, text, stamp } = {}) {
  const place = places(host, chat).find(p => p.name === name);
  check(place, name === instructions.SHARED ? 'There is no Maxwell folder yet.' : 'Choose a project folder first.');
  check(typeof text === 'string' && text.isWellFormed() && !text.includes('\0'), 'Use plain text.');
  check(Buffer.byteLength(text) <= MAX, 'Keep it under 256 KB.');
  const file = path.join(place.dir, name);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  check(!stat || stat.isFile(), name + ' is a link or folder, not a regular file.');
  check(stampOf(stat) === (typeof stamp === 'string' ? stamp : ''), name + ' changed on disk since you opened it. Reopen it to see the new text.');
  // Keep the file's own line endings.
  const crlf = stat && /\r\n/.test(fs.readFileSync(file, 'utf8').slice(0, 4096));
  const body = text.replace(/\r\n?/g, '\n').replace(/\s*$/, text.trim() ? '\n' : '');
  if (!stat && !body) return list(host, chat);
  const tmp = file + '.maxwell-' + process.pid + '.tmp';
  fs.writeFileSync(tmp, crlf ? body.replace(/\n/g, '\r\n') : body, { flag: 'wx' });
  try { fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  // The user wrote MAXWELL.md here themselves: it is approved as saved.
  if (name === instructions.SHARED) {
    const now = instructions.sharedState(place.dir);
    if (now.hash) host.db.sharedApproved = now.hash; else delete host.db.sharedApproved;
    delete host.db.sharedDeclined;
    host.sharedCache = null;
    host.save();
  }
  return list(host, chat);
}

module.exports = { list, save, READERS, MAX };
