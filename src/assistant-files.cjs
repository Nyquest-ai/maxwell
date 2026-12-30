'use strict';
// Each coding assistant's own files on this PC (1.1): what Claude Code, Codex, Antigravity,
// OpenCode and Grok Build read and keep outside Maxwell. Their personal and project
// instructions, the memory they write themselves, rules, subagents, commands and settings,
// in the places each one's documentation gives. The side panel shows how many there are;
// the window lists them and edits the ones meant to be edited.
//
// Only the places in the catalogue below, only regular files (a link is listed but not
// opened), text up to 256 KB, and a save is refused when the file changed on disk since it
// was read. Settings and Codex's generated memories are read-only here, with values that
// look like keys or tokens hidden. A deleted file is kept in the profile first.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MAX = 256 * 1024;
const PER_PLACE = 200;
const ASSISTANTS = ['claude', 'codex', 'antigravity', 'opencode', 'grok'];
const NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', grok: 'Grok Build' };
const check = (ok, message) => { if (!ok) throw Error(message); };
const stampOf = stat => stat ? stat.size + ':' + Math.round(stat.mtimeMs) : '';
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._ -]{0,119}$/;
const NEW_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/;

// Claude Code keeps a project's auto memory in <config>/projects/<name>/memory, where <name>
// is the repository's folder (shared by its worktrees) with every other character than a
// letter or digit turned into "-". Long names are cut at 200 and get a hash, which Maxwell
// finds by the start of the name.
const gitRoots = new Map();
function repositoryRoot(folder) {
  const hit = gitRoots.get(folder);
  if (hit && Date.now() - hit.at < 600000) return hit.root;
  let root = folder;
  try {
    const common = execFileSync('git', ['-C', folder, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (common && path.basename(common) === '.git') root = path.dirname(common);
    else if (common) root = execFileSync('git', ['-C', folder, 'rev-parse', '--show-toplevel'],
      { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || folder;
  } catch { /* Not a git repository: the folder itself. */ }
  root = path.resolve(root);
  gitRoots.set(folder, { at: Date.now(), root });
  return root;
}
const claudeName = dir => String(dir).replace(/[^a-zA-Z0-9]/g, '-');
function claudeMemory(config, folder, settings) {
  const custom = settings.find(s => typeof s.autoMemoryDirectory === 'string')?.autoMemoryDirectory;
  if (custom && (custom.startsWith('~/') || path.isAbsolute(custom))) return custom.startsWith('~/') ? path.join(os.homedir(), custom.slice(2)) : custom;
  if (!folder) return '';
  const projects = path.join(config, 'projects');
  const name = claudeName(repositoryRoot(folder));
  if (name.length <= 200 || fs.existsSync(path.join(projects, name))) return path.join(projects, name, 'memory');
  try {
    const found = fs.readdirSync(projects).find(n => n.startsWith(name.slice(0, 200) + '-'));
    if (found) return path.join(projects, found, 'memory');
  } catch { /* No projects folder yet. */ }
  return path.join(projects, name.slice(0, 200), 'memory');
}

function readJson(file) {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > MAX) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
function readText(file) {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isFile() && stat.size <= MAX ? fs.readFileSync(file, 'utf8') : '';
  } catch { return ''; }
}
// [features] memories = true in Codex's config.toml.
function tomlFlag(text, table, key) {
  let current = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const head = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
    if (head) { current = head[1]; continue; }
    const m = /^([A-Za-z0-9_.-]+)\s*=\s*(true|false)\b/.exec(line);
    if (!m) continue;
    if (current === table && m[1] === key) return m[2] === 'true';
    if (!current && m[1] === table + '.' + key) return m[2] === 'true';
  }
  return undefined;
}

// The places, per assistant. A place is one file, or a folder of files with given endings.
// scope: 'user' (every project on this PC) or 'project' (the chat's folder).
function catalog(id, { folder = '', home = os.homedir(), env = process.env } = {}) {
  const file = (scope, p) => ({ scope, kind: 'file', path: p });
  const dir = (scope, p, extra = {}) => ({ scope, kind: 'dir', path: p, ...extra });
  const project = (...parts) => folder ? path.join(folder, ...parts) : '';
  const only = list => list.filter(p => p.path);
  if (id === 'claude') {
    const config = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    const settingsFiles = [path.join(config, 'settings.json'), project('.claude', 'settings.json'), project('.claude', 'settings.local.json')].filter(Boolean);
    const settings = settingsFiles.map(readJson).filter(Boolean);
    const memory = claudeMemory(config, folder, settings);
    const autoOff = env.CLAUDE_CODE_DISABLE_AUTO_MEMORY === '1' || settings.reduce((on, s) => typeof s.autoMemoryEnabled === 'boolean' ? s.autoMemoryEnabled : on, true) === false;
    return [
      { key: 'instructions', label: 'Instructions', icon: 'note', ext: ['.md'], hint: 'Read at the start of every session. Yours apply to every project; CLAUDE.local.md is your own, for this project only, and stays out of git.',
        places: only([file('user', path.join(config, 'CLAUDE.md')), file('project', project('CLAUDE.md')), file('project', project('.claude', 'CLAUDE.md')), file('project', project('CLAUDE.local.md'))]) },
      { key: 'memory', label: 'Memory', icon: 'book', ext: ['.md'], create: true, remove: true,
        hint: 'Notes Claude Code writes itself as you work (auto memory). MEMORY.md is the index; its first 200 lines load in every session, and Claude reads the other notes when it needs them.',
        status: (autoOff ? 'Auto memory is off' : 'Auto memory is on') + ' (change it with /memory in Claude Code).',
        places: only(memory ? [dir(folder ? 'project' : 'user', memory)] : []) },
      { key: 'rules', label: 'Rules', icon: 'check', ext: ['.md'], create: true, remove: true, recursive: true,
        hint: 'Instructions split by topic. A rule with paths: in its frontmatter loads only when Claude works on matching files.',
        places: only([dir('user', path.join(config, 'rules')), dir('project', project('.claude', 'rules'), { recursive: true })]) },
      { key: 'agents', label: 'Subagents', icon: 'swarm', ext: ['.md'], create: true, remove: true,
        hint: 'Helpers Claude can hand work to, each with its own instructions, tools and model.',
        template: name => '---\nname: ' + name + '\ndescription: When Claude should use this subagent.\n---\n\nWhat this subagent does and how.\n',
        places: only([dir('user', path.join(config, 'agents')), dir('project', project('.claude', 'agents'))]) },
      { key: 'commands', label: 'Commands', icon: 'terminal', ext: ['.md'], create: true, remove: true,
        hint: 'Your own slash commands: /name runs the text in the file.',
        places: only([dir('user', path.join(config, 'commands')), dir('project', project('.claude', 'commands'))]) },
      { key: 'styles', label: 'Output styles', icon: 'theme', ext: ['.md'], create: true, remove: true,
        hint: 'Ways Claude Code can answer, chosen with /output-style.',
        places: only([dir('user', path.join(config, 'output-styles')), dir('project', project('.claude', 'output-styles'))]) },
      { key: 'settings', label: 'Settings', icon: 'settings', ext: ['.json'], readOnly: true,
        hint: 'Permissions, hooks, environment and model. Shown read-only with secret-looking values hidden; open the file in your editor to change it.',
        places: only(settingsFiles.map((p, i) => file(i ? 'project' : 'user', p))) }
    ];
  }
  if (id === 'codex') {
    const codex = env.CODEX_HOME || path.join(home, '.codex');
    const memoriesOn = tomlFlag(readText(path.join(codex, 'config.toml')), 'features', 'memories') === true;
    return [
      { key: 'instructions', label: 'Instructions', icon: 'note', ext: ['.md'],
        hint: 'AGENTS.md is read in every session; AGENTS.override.md, when it has text, is read instead of the AGENTS.md beside it.',
        places: only([file('user', path.join(codex, 'AGENTS.md')), file('user', path.join(codex, 'AGENTS.override.md')), file('project', project('AGENTS.md')), file('project', project('AGENTS.override.md'))]) },
      { key: 'memory', label: 'Memories', icon: 'book', ext: ['.md', '.json', '.jsonl', '.txt'], readOnly: true, recursive: true,
        hint: 'What Codex has learned about you and your work. Codex generates these; review them here and turn them off or delete them in Codex (Settings → Personalization, or /memories).',
        status: memoriesOn ? 'Codex memories are on.' : 'Codex memories are off (the default). Turn them on with [features] memories = true in config.toml.',
        places: only([dir('user', path.join(codex, 'memories_v2'), { recursive: true }), dir('user', path.join(codex, 'memories'), { recursive: true })]) },
      { key: 'rules', label: 'Rules', icon: 'check', ext: ['.rules'], create: true, remove: true,
        hint: 'Which commands Codex may run without asking. Approving “always” in Codex adds to default.rules. Project rules load only in a trusted project.',
        template: () => '# Codex rules, for example:\n# prefix_rule(pattern = ["git", "status"], decision = "allow")\n',
        places: only([dir('user', path.join(codex, 'rules')), dir('project', project('.codex', 'rules'))]) },
      { key: 'commands', label: 'Prompts', icon: 'terminal', ext: ['.md'], create: true, remove: true,
        hint: 'Your own prompts, run as /prompts:name.',
        places: only([dir('user', path.join(codex, 'prompts'))]) },
      { key: 'settings', label: 'Settings', icon: 'settings', ext: ['.toml'], readOnly: true,
        hint: 'Model, approvals, sandbox, features and MCP servers. Shown read-only with secret-looking values hidden.',
        places: only([file('user', path.join(codex, 'config.toml')), file('project', project('.codex', 'config.toml'))]) }
    ];
  }
  if (id === 'antigravity') {
    const gemini = path.join(home, '.gemini');
    return [
      { key: 'instructions', label: 'Instructions and memory', icon: 'note', ext: ['.md'],
        hint: 'Always active. Yours apply to every project; when you ask Antigravity to remember something, it adds it to your GEMINI.md.',
        places: only([file('user', path.join(gemini, 'GEMINI.md')), file('user', path.join(gemini, 'AGENTS.md')), file('user', path.join(gemini, 'config', 'GEMINI.md')), file('user', path.join(gemini, 'config', 'AGENTS.md')),
          file('project', project('AGENTS.md')), file('project', project('GEMINI.md')), file('project', project('.agents', 'AGENTS.md')), file('project', project('.agents', 'GEMINI.md'))]) },
      { key: 'rules', label: 'Rules', icon: 'check', ext: ['.md'], create: true, remove: true, frontmatter: 'trigger',
        hint: 'Each rule starts with frontmatter that sets its trigger: always_on, model_decision (with a description), glob (with globs) or manual. Antigravity skips a rule without one.',
        template: () => '---\ntrigger: always_on\n---\n\nThe rule.\n',
        places: only([dir('user', path.join(gemini, 'config', 'rules')), dir('project', project('.agents', 'rules'))]) },
      { key: 'settings', label: 'Settings', icon: 'settings', ext: ['.json'], readOnly: true,
        hint: 'Antigravity’s settings and MCP servers. Shown read-only with secret-looking values hidden.',
        places: only([file('user', path.join(gemini, 'config', 'config.json')), file('user', path.join(gemini, 'config', 'mcp_config.json'))]) }
    ];
  }
  if (id === 'opencode') {
    const config = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');
    return [
      { key: 'instructions', label: 'Instructions', icon: 'note', ext: ['.md'], hint: 'Read in every session: yours for every project, and the project’s AGENTS.md.',
        places: only([file('user', path.join(config, 'AGENTS.md')), file('project', project('AGENTS.md'))]) },
      { key: 'agents', label: 'Agents', icon: 'swarm', ext: ['.md'], create: true, remove: true, recursive: true,
        hint: 'Agents with their own prompt, model and permissions. mode: subagent makes one a helper the main agent can call.',
        template: () => '---\ndescription: What this agent is for.\nmode: subagent\n---\n\nWhat this agent does and how.\n',
        places: only([dir('user', path.join(config, 'agents')), dir('user', path.join(config, 'agent')), dir('project', project('.opencode', 'agents')), dir('project', project('.opencode', 'agent'))]) },
      { key: 'commands', label: 'Commands', icon: 'terminal', ext: ['.md'], create: true, remove: true,
        hint: 'Your own slash commands.',
        places: only([dir('user', path.join(config, 'commands')), dir('user', path.join(config, 'command')), dir('project', project('.opencode', 'commands')), dir('project', project('.opencode', 'command'))]) },
      { key: 'settings', label: 'Settings', icon: 'settings', ext: ['.json', '.jsonc'], readOnly: true,
        hint: 'Providers, models, agents and permissions. Shown read-only with secret-looking values hidden.',
        places: only([file('user', path.join(config, 'opencode.json')), file('user', path.join(config, 'opencode.jsonc')), file('project', project('opencode.json')), file('project', project('opencode.jsonc'))]) }
    ];
  }
  if (id === 'grok') {
    const grok = env.GROK_HOME || path.join(home, '.grok');
    return [
      { key: 'instructions', label: 'Instructions', icon: 'note', ext: ['.md'], hint: 'Grok Build reads AGENTS.md, and CLAUDE.md files too, from the project folder up to the repository root.',
        places: only([file('project', project('AGENTS.md')), file('project', project('CLAUDE.md')), file('project', project('CLAUDE.local.md'))]) },
      { key: 'rules', label: 'Rules', icon: 'check', ext: ['.md'], create: true, remove: true,
        hint: 'Every .md file in .grok/rules is read with the instructions.',
        places: only([dir('project', project('.grok', 'rules'))]) },
      { key: 'settings', label: 'Settings', icon: 'settings', ext: ['.toml'], readOnly: true,
        hint: 'Grok Build’s settings. Shown read-only with secret-looking values hidden; /settings in Grok Build changes them.',
        places: only([file('user', path.join(grok, 'config.toml'))]) }
    ];
  }
  return [];
}

const folderOf = (host, chat) => host.workFolder(chat) || chat.folder || '';
const groupsFor = (host, chat, id, deps) => {
  check(ASSISTANTS.includes(id), 'Choose Claude Code, Codex, Antigravity, OpenCode or Grok Build.');
  return catalog(id, { folder: folderOf(host, chat), ...deps });
};

// A folder place's files: regular files with the place's endings, links listed as locked.
function filesIn(place, group) {
  const out = [];
  let base;
  try { base = fs.realpathSync(place.path); } catch { return out; }
  if (!fs.statSync(base).isDirectory()) return out;
  const depth = place.recursive || group.recursive ? 4 : 1;
  const walk = (dir, rel, level) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    for (const e of entries) {
      if (out.length >= PER_PLACE) return;
      if (!SEGMENT.test(e.name)) continue;
      const relPath = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (level < depth) walk(path.join(dir, e.name), relPath, level + 1); continue; }
      if (!group.ext.includes(path.extname(e.name).toLowerCase())) continue;
      if (e.isSymbolicLink()) out.push({ rel: relPath, link: true });
      else if (e.isFile()) out.push({ rel: relPath });
    }
  };
  walk(base, '', 1);
  return out;
}

const refOf = (group, index, rel) => group.key + ':' + index + ':' + rel;
function items(group) {
  const list = [];
  group.places.forEach((place, index) => {
    if (place.kind === 'file') {
      const stat = fs.lstatSync(place.path, { throwIfNoEntry: false });
      list.push({ ref: refOf(group, index, ''), name: path.basename(place.path), where: path.dirname(place.path), scope: place.scope, exists: !!stat, link: !!stat && !stat.isFile() });
    } else {
      for (const f of filesIn(place, group)) list.push({ ref: refOf(group, index, f.rel), name: f.rel, where: place.path, scope: place.scope, exists: true, link: !!f.link });
    }
  });
  return list;
}
const count = group => items(group).filter(i => i.exists).length;

// The file a ref names, after checking it is one of the catalogue's places.
function locate(groups, ref) {
  const m = typeof ref === 'string' && /^([a-z]+):(\d{1,3}):(.*)$/s.exec(ref);
  check(m, 'Choose a file from the list.');
  const group = groups.find(g => g.key === m[1]);
  const place = group?.places[Number(m[2])];
  check(place, 'This file is not in the list any more. Refresh it.');
  if (place.kind === 'file') { check(m[3] === '', 'Choose a file from the list.'); return { group, place, file: place.path, base: path.dirname(place.path) }; }
  const parts = m[3].split('/');
  check(parts.length >= 1 && parts.length <= ((place.recursive || group.recursive) ? 4 : 1) && parts.every(p => SEGMENT.test(p) && p !== '..' && !p.endsWith('.')), 'Choose a file from the list.');
  check(group.ext.includes(path.extname(m[3]).toLowerCase()), 'Choose a file from the list.');
  return { group, place, file: path.join(place.path, ...parts), base: place.path };
}
// A regular file inside its place (links are refused), or nothing yet.
function inspect({ file, base }) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  check(stat.isFile(), 'This is a link or folder, not a regular file, so Maxwell does not open it. Open it in your editor instead.');
  const real = fs.realpathSync(file), realBase = fs.realpathSync(base);
  const rel = path.relative(realBase, real);
  check(rel && !rel.startsWith('..') && !path.isAbsolute(rel), 'This file is outside its folder.');
  return stat;
}

// Values that look like keys, tokens or passwords, and everything under env, are hidden.
const SECRET_KEY = /(?:key|token|secret|passw(?:or)?d|auth|credential|cookie|bearer|session)/i;
const HIDDEN = '•••• hidden';
function maskJson(text) {
  let out = text.replace(/("((?:[^"\\]|\\.)*)"\s*:\s*)"((?:[^"\\]|\\.)*)"/g, (all, head, key) => SECRET_KEY.test(key) ? head + '"' + HIDDEN + '"' : all);
  out = out.replace(/("(?:env|environment|headers)"\s*:\s*\{)([^{}]*)\}/gi, (all, head, body) =>
    head + body.replace(/("(?:[^"\\]|\\.)*"\s*:\s*)"(?:[^"\\]|\\.)*"/g, (_, k) => k + '"' + HIDDEN + '"') + '}');
  return out;
}
function maskToml(text) {
  let table = '';
  return text.split(/\r?\n/).map(raw => {
    const head = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?/.exec(raw);
    if (head) { table = head[1]; return raw; }
    const m = /^(\s*)([A-Za-z0-9_."-]+)(\s*=\s*)(.+)$/.exec(raw);
    if (!m) return raw;
    const inEnv = /(?:^|\.)(?:env|environment|headers|http_headers)$/i.test(table);
    if (inEnv || SECRET_KEY.test(m[2])) return m[1] + m[2] + m[3] + '"' + HIDDEN + '"';
    if (/^(?:env|environment|headers|http_headers)$/i.test(m[2].replace(/"/g, '')) && /^\{/.test(m[4].trim()))
      return m[1] + m[2] + m[3] + m[4].replace(/=\s*("(?:[^"\\]|\\.)*"|'[^']*')/g, '= "' + HIDDEN + '"');
    return raw;
  }).join('\n');
}
const masked = (name, text) => /\.toml$/i.test(name) ? maskToml(text) : /\.jsonc?$/i.test(name) ? maskJson(text) : text;

// An Antigravity rule needs frontmatter with a known trigger, or Antigravity skips it.
function frontmatterNote(group, text) {
  if (group.frontmatter !== 'trigger') return '';
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const trigger = fm && /^trigger:\s*["']?([a-z_]+)/m.exec(fm[1])?.[1];
  return ['always_on', 'model_decision', 'glob', 'manual'].includes(trigger) ? '' : 'Antigravity skips this rule: it needs frontmatter with trigger: always_on, model_decision, glob or manual.';
}

function summary(host, chat, id, deps) {
  if (!ASSISTANTS.includes(id)) return null;
  const groups = groupsFor(host, chat, id, deps);
  return { id, name: NAMES[id], groups: groups.map(g => ({ key: g.key, label: g.label, icon: g.icon, count: count(g) })) };
}

function list(host, chat, { id } = {}, deps) {
  const groups = groupsFor(host, chat, id, deps);
  const folder = folderOf(host, chat);
  return {
    id, name: NAMES[id], project: folder ? path.basename(folder) : '',
    others: ASSISTANTS.map(a => ({ id: a, name: NAMES[a] })),
    groups: groups.map(g => ({ key: g.key, label: g.label, icon: g.icon, hint: g.hint, status: g.status || '', readOnly: !!g.readOnly, create: !!g.create, remove: !!g.remove,
      places: g.places.map((p, index) => ({ index, scope: p.scope, path: p.path, kind: p.kind })).filter(p => p.kind === 'dir'),
      items: items(g) }))
  };
}

function read(host, chat, { id, ref } = {}, deps) {
  const at = locate(groupsFor(host, chat, id, deps), ref);
  const base = { ref, name: path.basename(at.file), path: at.file, scope: at.place.scope, readOnly: !!at.group.readOnly };
  let stat;
  try { stat = inspect(at); } catch (e) { return { ...base, text: '', exists: true, locked: e.message }; }
  if (!stat) return { ...base, text: '', exists: false, stamp: '' };
  if (stat.size > MAX) return { ...base, text: '', exists: true, stamp: stampOf(stat), locked: 'This file is over 256 KB. Open it in your editor instead.' };
  const raw = fs.readFileSync(at.file);
  if (raw.includes(0)) return { ...base, text: '', exists: true, stamp: stampOf(stat), locked: 'This does not look like a text file.' };
  let text = raw.toString('utf8').toWellFormed().replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (at.group.readOnly && at.group.key === 'settings') text = masked(at.file, text);
  return { ...base, text, exists: true, stamp: stampOf(stat), note: frontmatterNote(at.group, text) };
}

function write(file, text, crlf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.maxwell-' + process.pid + '.tmp';
  fs.writeFileSync(tmp, crlf ? text.replace(/\n/g, '\r\n') : text, { flag: 'wx' });
  try { fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

function save(host, chat, { id, ref, text, stamp } = {}, deps) {
  const at = locate(groupsFor(host, chat, id, deps), ref);
  check(!at.group.readOnly, at.group.key === 'settings' ? 'Settings are read-only here. Open the file in your editor to change it.' : NAMES[id] + ' writes these itself. Review them here, and change them in ' + NAMES[id] + '.');
  check(typeof text === 'string' && text.isWellFormed() && !text.includes('\0'), 'Use plain text.');
  check(Buffer.byteLength(text) <= MAX, 'Keep it under 256 KB.');
  const stat = inspect(at);
  check(stampOf(stat) === (typeof stamp === 'string' ? stamp : ''), path.basename(at.file) + ' changed on disk since you opened it. Reopen it to see the new text.');
  const crlf = stat && /\r\n/.test(fs.readFileSync(at.file, 'utf8').slice(0, 4096));
  const body = text.replace(/\r\n?/g, '\n').replace(/\s*$/, text.trim() ? '\n' : '');
  if (!stat && !body) return read(host, chat, { id, ref }, deps);
  write(at.file, body, crlf);
  return read(host, chat, { id, ref }, deps);
}

// A new file in one of a group's folders, started from the group's template.
function create(host, chat, { id, group: key, place: index, name } = {}, deps) {
  const groups = groupsFor(host, chat, id, deps);
  const group = groups.find(g => g.key === key);
  check(group?.create, 'You can’t add a file here.');
  const place = group.places[Number(index)];
  check(place?.kind === 'dir', 'Choose where to add it.');
  let file = typeof name === 'string' ? name.trim() : '';
  if (!group.ext.includes(path.extname(file).toLowerCase())) file += group.ext[0];
  const stem = file.slice(0, -path.extname(file).length);
  check(NEW_NAME.test(file) && stem && !stem.endsWith('.') && !stem.endsWith(' '), 'Use a short name with letters, digits, spaces, dots, dashes or underscores.');
  const ref = refOf(group, Number(index), file);
  const at = locate(groups, ref);
  check(!fs.lstatSync(at.file, { throwIfNoEntry: false }), file + ' already exists.');
  const existing = fs.lstatSync(place.path, { throwIfNoEntry: false });
  check(!existing || existing.isDirectory(), 'The folder for these files is not a folder.');
  write(at.file, group.template ? group.template(stem) : '', false);
  return read(host, chat, { id, ref }, deps);
}

// Delete, keeping a copy under the profile's "Assistant files removed".
function remove(host, chat, { id, ref, stamp } = {}, deps) {
  const at = locate(groupsFor(host, chat, id, deps), ref);
  check(at.group.remove && at.place.kind === 'dir', 'You can’t delete this one here.');
  const stat = inspect(at);
  check(stat, 'It is already gone.');
  check(stampOf(stat) === stamp, path.basename(at.file) + ' changed on disk since you opened it. Reopen it first.');
  const keep = path.join(host.dir, 'Assistant files removed');
  fs.mkdirSync(keep, { recursive: true });
  const copy = path.join(keep, new Date().toISOString().replace(/[:.]/g, '-') + ' ' + id + ' ' + at.group.key + ' ' + path.basename(at.file));
  fs.copyFileSync(at.file, copy, fs.constants.COPYFILE_EXCL);
  fs.rmSync(at.file);
  return { removed: path.basename(at.file), kept: copy };
}

// For Open in editor and Show folder: the file, or a place's folder.
function target(host, chat, { id, ref, group: key, place: index } = {}, deps) {
  const groups = groupsFor(host, chat, id, deps);
  if (ref) { const at = locate(groups, ref); return { file: at.file, exists: !!inspect(at) }; }
  const place = groups.find(g => g.key === key)?.places[Number(index)];
  check(place, 'Choose a folder from the list.');
  return { dir: place.kind === 'dir' ? place.path : path.dirname(place.path) };
}

module.exports = { ASSISTANTS, NAMES, MAX, catalog, summary, list, read, save, create, remove, target, claudeName, maskJson, maskToml, tomlFlag };
