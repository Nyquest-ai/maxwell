'use strict';
// Each assistant's own files on this PC (1.1).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const files = require('../src/assistant-files.cjs');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-own-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), folder = path.join(root, 'shop'), profile = path.join(root, 'profile');
  for (const d of [home, folder, profile]) fs.mkdirSync(d, { recursive: true });
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const host = { dir: profile, workFolder: chat => chat.folder || '' };
  const chat = { folder };
  const deps = { home, env: {} };
  const find = (list, key, name) => list.groups.find(g => g.key === key).items.find(i => i.name === name);
  return { root, home, folder, profile, put, host, chat, deps, find };
}

test('each assistant lists its own places, yours and the project’s', t => {
  const { home, folder } = setup(t);
  const places = id => files.catalog(id, { folder, home, env: {} }).flatMap(g => g.places.map(p => g.key + ' ' + p.scope + ' ' + path.relative(p.scope === 'user' ? home : folder, p.path).replaceAll('\\', '/')));
  const claude = places('claude');
  for (const want of ['instructions user .claude/CLAUDE.md', 'instructions project CLAUDE.local.md', 'rules user .claude/rules', 'rules project .claude/rules',
    'agents user .claude/agents', 'commands project .claude/commands', 'styles user .claude/output-styles', 'settings project .claude/settings.local.json']) assert.ok(claude.includes(want), want);
  assert.ok(claude.some(p => /^memory project \.\.\/home\/\.claude\/projects\/.+-shop\/memory$/.test(p)), 'auto memory under ~/.claude/projects');
  const codex = places('codex');
  for (const want of ['instructions user .codex/AGENTS.override.md', 'memory user .codex/memories_v2', 'memory user .codex/memories', 'rules user .codex/rules', 'rules project .codex/rules', 'commands user .codex/prompts', 'settings user .codex/config.toml'])
    assert.ok(codex.includes(want), want);
  const agy = places('antigravity');
  for (const want of ['instructions user .gemini/GEMINI.md', 'instructions project .agents/AGENTS.md', 'rules user .gemini/config/rules', 'rules project .agents/rules', 'settings user .gemini/config/mcp_config.json'])
    assert.ok(agy.includes(want), want);
  assert.ok(places('opencode').includes('agents user .config/opencode/agents') && places('opencode').includes('commands project .opencode/commands'));
  assert.ok(places('grok').includes('rules project .grok/rules') && places('grok').includes('settings user .grok/config.toml'));
  // Without a project folder, only yours.
  assert.ok(files.catalog('claude', { home, env: {} }).every(g => g.places.every(p => p.scope === 'user')));
  // Environment overrides, as each CLI honours them.
  const custom = path.join(home, 'elsewhere');
  assert.ok(files.catalog('claude', { home, env: { CLAUDE_CONFIG_DIR: custom } })[0].places[0].path.startsWith(custom));
  assert.ok(files.catalog('codex', { home, env: { CODEX_HOME: custom } })[0].places[0].path.startsWith(custom));
});

test('Claude Code’s memory folder is named after the project folder, as Claude Code names it', t => {
  assert.equal(files.claudeName('C:\\Users\\Mike\\.claude'), 'C--Users-Mike--claude');
  assert.equal(files.claudeName('/home/pat/my shop'), '-home-pat-my-shop');
  const { home, folder, put, host, chat, deps } = setup(t);
  // autoMemoryDirectory in your settings moves it.
  put(path.join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/notes/claude' }));
  const memory = files.catalog('claude', { folder, home, env: {} }).find(g => g.key === 'memory');
  assert.equal(memory.places[0].path, path.join(os.homedir(), 'notes', 'claude'));
  put(path.join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryEnabled: false }));
  assert.match(files.list(host, chat, { id: 'claude' }, deps).groups.find(g => g.key === 'memory').status, /Auto memory is off/);
  assert.match(files.list(host, chat, { id: 'claude' }, { ...deps, env: {} }).groups.find(g => g.key === 'memory').status, /off/);
});

test('files are read, saved only when unchanged on disk, created from a starter and deleted with a kept copy', t => {
  const { home, folder, profile, put, host, chat, deps, find } = setup(t);
  const memoryDir = files.catalog('claude', { folder, home, env: {} }).find(g => g.key === 'memory').places[0].path;
  put(path.join(memoryDir, 'MEMORY.md'), '- [Testing](feedback_testing.md)\r\n');
  put(path.join(memoryDir, 'feedback_testing.md'), '---\ntype: feedback\n---\nRun the tests before committing.\n');
  put(path.join(home, '.claude', 'CLAUDE.md'), 'Use pnpm.\n');
  let list = files.list(host, chat, { id: 'claude' }, deps);
  assert.deepEqual(list.groups.find(g => g.key === 'memory').items.map(i => i.name), ['feedback_testing.md', 'MEMORY.md']);
  const summary = files.summary(host, chat, 'claude', deps);
  assert.equal(summary.groups.find(g => g.key === 'memory').count, 2);
  assert.equal(summary.groups.find(g => g.key === 'instructions').count, 1, 'only files that exist are counted');
  // Read and save, keeping Windows line endings.
  const index = find(list, 'memory', 'MEMORY.md');
  const doc = files.read(host, chat, { id: 'claude', ref: index.ref }, deps);
  assert.equal(doc.text, '- [Testing](feedback_testing.md)\n');
  const saved = files.save(host, chat, { id: 'claude', ref: index.ref, text: doc.text + '- [Redis](reference_redis.md)', stamp: doc.stamp }, deps);
  assert.equal(fs.readFileSync(path.join(memoryDir, 'MEMORY.md'), 'utf8'), '- [Testing](feedback_testing.md)\r\n- [Redis](reference_redis.md)\r\n');
  // An edit by Claude in between is never overwritten.
  fs.appendFileSync(path.join(memoryDir, 'MEMORY.md'), '- [Claude](user_role.md)\r\n');
  assert.throws(() => files.save(host, chat, { id: 'claude', ref: index.ref, text: 'mine', stamp: saved.stamp }, deps), /changed on disk/);
  // A project file that does not exist yet is listed, and saving creates it.
  const local = find(list, 'instructions', 'CLAUDE.local.md');
  assert.equal(local.exists, false);
  files.save(host, chat, { id: 'claude', ref: local.ref, text: 'My sandbox is localhost:3001', stamp: '' }, deps);
  assert.equal(fs.readFileSync(path.join(folder, 'CLAUDE.local.md'), 'utf8'), 'My sandbox is localhost:3001\n');
  // A new subagent starts from the starter, in a folder made for it.
  const agents = files.list(host, chat, { id: 'claude' }, deps).groups.find(g => g.key === 'agents');
  const projectAgents = agents.places.find(p => p.scope === 'project');
  const made = files.create(host, chat, { id: 'claude', group: 'agents', place: projectAgents.index, name: 'reviewer' }, deps);
  assert.equal(made.name, 'reviewer.md');
  assert.match(fs.readFileSync(path.join(folder, '.claude', 'agents', 'reviewer.md'), 'utf8'), /^---\nname: reviewer\ndescription: /);
  assert.throws(() => files.create(host, chat, { id: 'claude', group: 'agents', place: projectAgents.index, name: 'reviewer' }, deps), /already exists/);
  for (const bad of ['../x', 'a/b', '.hidden', 'con:', '']) assert.throws(() => files.create(host, chat, { id: 'claude', group: 'agents', place: projectAgents.index, name: bad }, deps), /short name/, bad);
  assert.throws(() => files.create(host, chat, { id: 'claude', group: 'instructions', place: 0, name: 'x' }, deps), /can’t add/);
  // Delete keeps a copy in the profile.
  const topic = find(files.list(host, chat, { id: 'claude' }, deps), 'memory', 'feedback_testing.md');
  const before = files.read(host, chat, { id: 'claude', ref: topic.ref }, deps);
  const gone = files.remove(host, chat, { id: 'claude', ref: topic.ref, stamp: before.stamp }, deps);
  assert.ok(!fs.existsSync(path.join(memoryDir, 'feedback_testing.md')));
  assert.equal(fs.readFileSync(gone.kept, 'utf8'), '---\ntype: feedback\n---\nRun the tests before committing.\n');
  assert.ok(gone.kept.startsWith(path.join(profile, 'Assistant files removed')));
  // Instruction files are not deleted from here.
  const user = find(files.list(host, chat, { id: 'claude' }, deps), 'instructions', 'CLAUDE.md');
  assert.throws(() => files.remove(host, chat, { id: 'claude', ref: user.ref, stamp: files.read(host, chat, { id: 'claude', ref: user.ref }, deps).stamp }, deps), /can’t delete/);
});

test('only catalogue places: other paths, other endings and links are refused', t => {
  const { home, folder, put, host, chat, deps } = setup(t);
  put(path.join(folder, '.claude', 'rules', 'style.md'), 'Two spaces.\n');
  put(path.join(folder, '.claude', 'rules', 'notes.txt'), 'not a rule');
  put(path.join(folder, 'secret.md'), 'outside');
  const rules = files.list(host, chat, { id: 'claude' }, deps).groups.find(g => g.key === 'rules');
  assert.deepEqual(rules.items.map(i => i.name), ['style.md'], 'only .md rules');
  const index = rules.items[0].ref.split(':')[1];
  for (const ref of ['rules:' + index + ':../../secret.md', 'rules:' + index + ':notes.txt', 'rules:' + index + ':..', 'rules:99:style.md', 'nope:0:', 'instructions:0:x', 42])
    assert.throws(() => files.read(host, chat, { id: 'claude', ref }, deps), /Choose a file|not in the list/, String(ref));
  assert.throws(() => files.list(host, chat, { id: 'chatgpt' }, deps), /Choose Claude Code/);
  // A link in a rules folder is listed but not opened or written.
  try {
    fs.symlinkSync(path.join(folder, 'secret.md'), path.join(folder, '.claude', 'rules', 'linked.md'));
  } catch { return t.skip('This system did not allow a symbolic link.'); }
  const linked = files.list(host, chat, { id: 'claude' }, deps).groups.find(g => g.key === 'rules').items.find(i => i.name === 'linked.md');
  assert.equal(linked.link, true);
  assert.match(files.read(host, chat, { id: 'claude', ref: linked.ref }, deps).locked, /link/);
  assert.throws(() => files.save(host, chat, { id: 'claude', ref: linked.ref, text: 'x', stamp: '' }, deps), /link/);
  assert.equal(fs.readFileSync(path.join(folder, 'secret.md'), 'utf8'), 'outside');
});

test('settings and Codex memories are read-only, with secret-looking values hidden', t => {
  const { home, put, host, chat, deps, find } = setup(t);
  put(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', apiKeyHelper: '/bin/key', env: { ANTHROPIC_API_KEY: 'sk-ant-123', DEBUG: '1' }, permissions: { allow: ['Bash(npm test)'] } }, null, 2));
  put(path.join(home, '.codex', 'config.toml'), 'model = "gpt-5"\nopenai_api_key = "sk-1"\n[features]\nmemories = true\n[mcp_servers.github]\ncommand = "gh"\nenv = { GITHUB_TOKEN = "ghp_x", HOME = \'/h\' }\n[mcp_servers.db.env]\nPASSWORD = "p"\nURL = "postgres://u:p@h"\n');
  put(path.join(home, '.codex', 'memories_v2', 'memory_summary.md'), 'Pat prefers pnpm.\n');
  const claude = files.list(host, chat, { id: 'claude' }, deps);
  const settings = files.read(host, chat, { id: 'claude', ref: find(claude, 'settings', 'settings.json').ref }, deps);
  assert.equal(settings.readOnly, true);
  assert.doesNotMatch(settings.text, /sk-ant-123|"1"/);
  assert.match(settings.text, /"model": "opus"/);
  assert.match(settings.text, /"ANTHROPIC_API_KEY": "•••• hidden"/);
  assert.match(settings.text, /"apiKeyHelper": "•••• hidden"/);
  assert.match(settings.text, /Bash\(npm test\)/);
  assert.throws(() => files.save(host, chat, { id: 'claude', ref: find(claude, 'settings', 'settings.json').ref, text: '{}', stamp: settings.stamp }, deps), /read-only/);
  const codex = files.list(host, chat, { id: 'codex' }, deps);
  const toml = files.read(host, chat, { id: 'codex', ref: find(codex, 'settings', 'config.toml').ref }, deps).text;
  assert.doesNotMatch(toml, /sk-1|ghp_x|"p"|postgres|'\/h'/);
  assert.match(toml, /model = "gpt-5"/);
  assert.match(toml, /command = "gh"/);
  assert.match(codex.groups.find(g => g.key === 'memory').status, /Codex memories are on/);
  const memory = find(codex, 'memory', 'memory_summary.md');
  assert.equal(files.read(host, chat, { id: 'codex', ref: memory.ref }, deps).text, 'Pat prefers pnpm.\n');
  assert.throws(() => files.save(host, chat, { id: 'codex', ref: memory.ref, text: 'x', stamp: '' }, deps), /writes these itself/);
  assert.equal(files.tomlFlag('[features]\nmemories = false\n', 'features', 'memories'), false);
  assert.equal(files.tomlFlag('features.memories = true\n', 'features', 'memories'), true);
});

test('an Antigravity rule without a trigger is flagged, since Antigravity skips it', t => {
  const { home, put, host, chat, deps, find } = setup(t);
  put(path.join(home, '.gemini', 'config', 'rules', 'good.md'), '---\ntrigger: always_on\n---\nBe brief.\n');
  put(path.join(home, '.gemini', 'config', 'rules', 'bad.md'), 'Be brief.\n');
  const list = files.list(host, chat, { id: 'antigravity' }, deps);
  assert.equal(files.read(host, chat, { id: 'antigravity', ref: find(list, 'rules', 'good.md').ref }, deps).note, '');
  assert.match(files.read(host, chat, { id: 'antigravity', ref: find(list, 'rules', 'bad.md').ref }, deps).note, /skips this rule/);
  const made = files.create(host, chat, { id: 'antigravity', group: 'rules', place: 0, name: 'tests' }, deps);
  assert.equal(made.note, '', 'the starter has a trigger');
});
