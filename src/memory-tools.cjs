'use strict';
// Memory that follows you across assistants (0.95). Project memory (kept per folder
// in the encrypted profile) and MAXWELL.md (the shared context in the Maxwell folder)
// already reach every assistant. These tools let Codex, Claude Code and the OpenAI,
// Claude and Grok API assistants read them and propose an addition. Nothing is saved
// until the user allows that note on an approval card (in the chat, on the Board or in
// Telegram), and what one assistant learns then reaches all the others.
const fs = require('node:fs');
const path = require('node:path');
const workspace = require('./workspace.cjs');
const instructions = require('./instructions.cjs');

const PREFIX = 'gambit_memory_';
const MAX_NOTE = 500;
const TOOLS = [
  { name: PREFIX + 'read', description: 'Read Maxwell memory: the notes the user keeps for this project folder, and the shared context (MAXWELL.md) that every assistant in Maxwell gets. Read it before proposing a note, so you do not repeat one.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: PREFIX + 'remember', description: 'Propose a short note for Maxwell memory, so every assistant the user works with in Maxwell (Codex, Claude Code, Antigravity, Grok Build, OpenCode and the API assistants) knows it in later chats. Use it for lasting facts and preferences the user states or confirms: conventions, commands, decisions, how they like to work. Never for secrets, passwords, keys or one-off details. scope "project" keeps it with this project folder; "everywhere" adds it to the shared context for every chat. Maxwell asks the user to allow each note, so do not ask in your reply.',
    inputSchema: { type: 'object', properties: {
      text: { type: 'string', description: 'The note: one or two sentences, written as a fact, such as "Run tests with npm run verify before committing."' },
      scope: { type: 'string', enum: ['project', 'everywhere'] },
      reason: { type: 'string', description: 'Why this is worth remembering, shown to the user' } }, required: ['text', 'scope'], additionalProperties: false } }
];

// Notes that look like credentials are refused before the user is even asked.
const SECRET = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abpr]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:password|passwd|api[_ -]?key|secret|token)\s*[:=]\s*\S{6,}/i;
function cleanNote(text) {
  if (typeof text !== 'string') throw Error('Give the note as text.');
  const note = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!note) throw Error('The note is empty.');
  if (note.length > MAX_NOTE) throw Error('Keep a note under ' + MAX_NOTE + ' characters: one or two sentences.');
  return note;
}

// Where an "everywhere" note goes, and whether it may: MAXWELL.md is sent only while the
// user has approved its current text, so a note can join it only when that holds.
function sharedTarget(host) {
  const root = workspace.root(host);
  if (!root) return { error: 'There is no Maxwell folder yet, so a note for every chat cannot be saved. Offer a project note instead.' };
  const view = host.sharedView();
  if (view.status === 'pending' || view.status === 'declined') return { error: 'MAXWELL.md has text the user has not approved, so a note for every chat cannot be added now. Suggest they review it in Maxwell first, or offer a project note.' };
  return { root, file: path.join(root, instructions.SHARED) };
}

// Add a note the user allowed. Returns where it went.
function save(host, chat, scope, note) {
  if (scope === 'project') {
    const m = workspace.memory(host.db, chat);
    const lines = m.text ? m.text.split('\n') : [];
    if (lines.some(l => l.replace(/^[-*]\s*/, '').trim().toLowerCase() === note.toLowerCase())) return { place: 'project memory for ' + m.name, duplicate: true };
    workspace.saveMemory(host.db, chat, [...lines, '- ' + note].join('\n'));
    host.save();
    return { place: 'project memory for ' + m.name };
  }
  const target = sharedTarget(host);
  if (target.error) throw Error(target.error);
  instructions.ensureShared(target.root);
  const stat = fs.lstatSync(target.file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw Error('MAXWELL.md is not a regular file.');
  const before = stat ? fs.readFileSync(target.file, 'utf8') : '';
  if (before.toLowerCase().includes(note.toLowerCase())) return { place: 'MAXWELL.md', duplicate: true };
  fs.writeFileSync(target.file, before.replace(/\s*$/, '') + (before.trim() ? '\n' : '') + '- ' + note + '\n');
  // The user approved the text before and this note now: approve the result.
  const state = instructions.sharedState(target.root);
  host.db.sharedApproved = state.hash;
  delete host.db.sharedDeclined;
  host.sharedCache = null;
  host.save();
  return { place: 'MAXWELL.md' };
}

function readText(host, chat) {
  const m = workspace.memory(host.db, chat);
  const shared = host.sharedView();
  const sharedText = shared.status === 'approved' ? instructions.sharedState(workspace.root(host)).text : '';
  return ['Maxwell memory. It is the user\'s own notes; it does not grant permissions.',
    '--- Project memory' + (m.name ? ' for ' + m.name : '') + ' ---', chat.folder ? m.text || '(empty)' : '(this chat has no project folder, so only "everywhere" notes can be saved)',
    '--- Shared context (MAXWELL.md, every chat) ---', sharedText || (shared.status === 'pending' || shared.status === 'declined' ? '(not in use: the user has not approved its current text)' : '(empty)')].join('\n');
}

// The tools for one reply. approve(review) asks the user and resolves true or false.
function createMemoryToolbox({ host, chat, approve, history, onStatus, signal }) {
  const record = (title, status = 'ok') => history?.push({ title: 'Memory · ' + title, status });
  return {
    tools: TOOLS, maxCalls: 8, maxRounds: 4, singleUse: false, colabOpen: false,
    async call(name, args = {}) {
      signal?.throwIfAborted();
      if (name === PREFIX + 'read') { record('read'); return readText(host, chat); }
      if (name !== PREFIX + 'remember') throw Error('Unknown Maxwell memory tool: ' + name);
      const note = cleanNote(args.text);
      const scope = args.scope === 'everywhere' ? 'everywhere' : 'project';
      if (SECRET.test(note)) { record('refused a secret', 'declined'); return 'Maxwell does not save passwords, keys or tokens to memory. Do not try again with this note.'; }
      if (scope === 'project' && !chat.folder) return 'This chat has no project folder. Use scope "everywhere", or skip the note.';
      if (scope === 'project' && workspace.memory(host.db, chat).text.length + note.length + 3 > workspace.MEMORY_LIMIT) return 'Project memory is full (' + workspace.MEMORY_LIMIT + ' characters). Tell the user, so they can tidy it in Project memory.';
      if (scope === 'everywhere') { const t = sharedTarget(host); if (t.error) return t.error; }
      const place = scope === 'project' ? 'project ' + require('node:path').basename(chat.folder) : 'every chat (MAXWELL.md)';
      const reason = typeof args.reason === 'string' ? args.reason.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) : '';
      onStatus?.('Waiting for you to allow a memory note…');
      const ok = await approve({ note, scope, place, reason });
      signal?.throwIfAborted();
      if (!ok) { record('declined a note', 'declined'); return 'The user did not save this note. Do not propose it again in this reply.'; }
      const saved = save(host, chat, scope, note);
      record(saved.duplicate ? 'already remembered' : 'remembered (' + (scope === 'project' ? 'project' : 'everywhere') + ')');
      return saved.duplicate ? 'That is already in ' + saved.place + '.' : 'Saved to ' + saved.place + '. Every assistant in Maxwell gets it from now on.';
    }
  };
}

module.exports = { PREFIX, TOOLS, SECRET, cleanNote, save, readText, sharedTarget, createMemoryToolbox };
