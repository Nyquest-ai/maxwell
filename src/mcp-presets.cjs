'use strict';
// Starter MCP servers (0.66). A preset only fills in the Add shared server form:
// the user reviews and saves it there, and Connect asks again before the
// program runs, exactly as for a server they typed. Packages are pinned to a
// version, programs are found by full path (Node only in Program Files, as for
// plugin servers; uvx in uv's own install folders), and nothing is downloaded
// or run here. On Linux and macOS (the Linux port) Node and uvx come from their
// installers' standard folders, never from PATH.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const NODE_MIN = 24;
const PRESETS = [
  { id: 'filesystem', name: 'Files', kind: 'npm', pkg: '@modelcontextprotocol/server-filesystem', version: '2.5.0', folder: true,
    about: 'Read, search and edit files, limited to this chat\'s project folder.' },
  { id: 'git', name: 'Git', kind: 'uvx', pkg: 'mcp-server-git', version: '2026.12.18', folder: true, bin: 'mcp-server-git',
    about: 'Status, diffs, log and commits in this chat\'s project repository.' },
  { id: 'fetch', name: 'Fetch', kind: 'uvx', pkg: 'mcp-server-fetch', version: '2026.12.18', bin: 'mcp-server-fetch',
    about: 'Fetch a web page and return it as Markdown.' },
  { id: 'github', name: 'GitHub', kind: 'http', url: 'https://api.githubcopilot.com/mcp/readonly',
    about: 'Repositories, issues and pull requests, read only. Needs a GitHub personal access token.',
    help: 'Paste a GitHub personal access token. The /readonly address offers read tools only; remove /readonly to allow changes.' },
  { id: 'memory', name: 'Memory', kind: 'npm', pkg: '@modelcontextprotocol/server-memory', version: '2.2.4', memory: true,
    about: 'A small knowledge graph the assistants can add to and search, kept on this PC.' },
  { id: 'thinking', name: 'Sequential thinking', kind: 'npm', pkg: '@modelcontextprotocol/server-sequential-thinking', version: '2.2.2',
    about: 'A step-by-step thinking tool for long problems.' },
  { id: 'time', name: 'Time', kind: 'uvx', pkg: 'mcp-server-time', version: '2026.12.18', bin: 'mcp-server-time',
    about: 'The current time and time zone conversions.' }
];

const NODE_HELP = 'Install Node.js ' + NODE_MIN + ' or later from nodejs.org (the Windows installer puts it in Program Files), then try again.';
const UV_HELP = 'Install uv from docs.astral.sh/uv (it provides uvx), then try again. You can also choose uvx.exe yourself with Browse.';
const NODE_HELP_UNIX = 'Install Node.js ' + NODE_MIN + ' or later (from nodejs.org, your package manager, Homebrew or nvm), then try again.';
const UV_HELP_UNIX = 'Install uv from docs.astral.sh/uv (it provides uvx), then try again. You can also choose uvx yourself with Browse.';
const help = (p, windows, unix) => (p === 'win32' ? windows : unix);

function fail(message) { throw Error(message); }
const file = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// Node.js from its standard install folder only.
function nodePaths(env) {
  const root = env.ProgramFiles || env.PROGRAMFILES;
  if (!root) return null;
  const dir = path.win32.join(root, 'nodejs');
  return { node: path.win32.join(dir, 'node.exe'), npx: path.win32.join(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js') };
}
// Linux and macOS: Node from the standard folders of nodejs.org's packages, Linux
// packages, Homebrew, nvm and Volta; npx from the npm that came with that Node.
function nodeCandidates({ platform = process.platform, home = require('node:os').homedir(), readdir = d => fs.readdirSync(d) } = {}) {
  if (platform === 'win32') return [];
  const at = (...p) => path.posix.join(home, ...p);
  let nvm = [];
  try { nvm = readdir(at('.nvm', 'versions', 'node')).filter(v => /^v\d+\.\d+\.\d+$/.test(v)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(v => at('.nvm', 'versions', 'node', v)); } catch {}
  const roots = ['/usr/local', '/usr', ...(platform === 'darwin' ? ['/opt/homebrew'] : []), ...nvm];
  return [...roots.map(r => ({ node: r + '/bin/node', npx: r + '/lib/node_modules/npm/bin/npx-cli.js' })),
    { node: at('.volta', 'bin', 'node'), npx: '' }].filter(c => c.npx);
}

// uvx from the uv installer, WinGet or Cargo, never from PATH.
function uvxCandidates(env, platform = process.platform, unixHome = env.HOME) {
  if (platform !== 'win32') {
    return [env.UV_INSTALL_DIR && path.posix.join(env.UV_INSTALL_DIR, 'uvx'), unixHome && path.posix.join(unixHome, '.local', 'bin', 'uvx'),
      unixHome && path.posix.join(unixHome, '.cargo', 'bin', 'uvx'), ...(platform === 'darwin' ? ['/opt/homebrew/bin/uvx'] : []), '/usr/local/bin/uvx']
      .filter(p => p && path.posix.isAbsolute(p));
  }
  const home = env.USERPROFILE, local = env.LOCALAPPDATA;
  return [
    env.UV_INSTALL_DIR && path.win32.join(env.UV_INSTALL_DIR, 'uvx.exe'),
    home && path.win32.join(home, '.local', 'bin', 'uvx.exe'),
    local && path.win32.join(local, 'Microsoft', 'WinGet', 'Links', 'uvx.exe'),
    home && path.win32.join(home, '.cargo', 'bin', 'uvx.exe')
  ].filter(p => p && path.win32.isAbsolute(p));
}

function nodeVersion(node) {
  return new Promise(resolve => execFile(node, ['--version'], { windowsHide: true, timeout: 10000 }, (error, out) => {
    const m = !error && /^v(\d+)\./.exec(String(out).trim());
    resolve(m ? Number(m[1]) : 0);
  }));
}

// The form fields for a preset: { name, config, note }. config is checked again by validateConfig when saved.
async function resolvePreset(id, { env = process.env, folder = '', work, profile, exists = file, version = nodeVersion, mkdir = d => fs.mkdirSync(d, { recursive: true }),
  platform = process.platform, home, readdir } = {}) {
  const ps = platform === 'win32' ? path.win32 : path.posix;
  const preset = PRESETS.find(p => p.id === id);
  if (!preset) fail('Choose a starter server.');
  if (preset.kind === 'http') return { name: preset.name, config: { transport: 'http', url: preset.url, auth: 'bearer' }, note: preset.help };
  if (preset.folder && !folder) fail(preset.name + ' works in a project folder. Choose a folder for this chat first.');
  const args = [];
  let command;
  if (preset.kind === 'npm') {
    const paths = platform === 'win32' ? nodePaths(env) : nodeCandidates({ platform, ...(home && { home }), ...(readdir && { readdir }) }).find(c => exists(c.node) && exists(c.npx));
    const nodeHelp = help(platform, NODE_HELP, NODE_HELP_UNIX);
    if (!paths || !exists(paths.node) || !exists(paths.npx)) fail('Node.js was not found. ' + nodeHelp);
    const major = await version(paths.node);
    if (major < NODE_MIN) fail(preset.name + ' needs Node.js ' + NODE_MIN + ' or later' + (major ? ' (this ' + (platform === 'win32' ? 'PC' : 'computer') + ' has ' + major + ')' : '') + '. ' + nodeHelp);
    command = paths.node;
    args.push(paths.npx, '--yes', preset.pkg + '@' + preset.version);
    if (preset.folder) args.push(folder);
  } else {
    command = uvxCandidates(env, platform, home || env.HOME).find(exists);
    if (!command) fail('uvx was not found. ' + help(platform, UV_HELP, UV_HELP_UNIX));
    args.push('--from', preset.pkg + '==' + preset.version, preset.bin);
    if (preset.folder) args.push('--repository', folder);
  }
  const config = { transport: 'stdio', command, args, env: {}, cwd: folder || work };
  let note = 'The first connection downloads ' + preset.pkg + ' ' + preset.version + (preset.kind === 'npm' ? ' from npm' : ' from PyPI') + '.';
  if (preset.memory) {
    const dir = ps.join(profile, 'mcp-memory');
    mkdir(dir);
    config.env.MEMORY_FILE_PATH = ps.join(dir, 'memory.jsonl');
    note += ' Memories are saved as plain text in ' + config.env.MEMORY_FILE_PATH + '.';
  }
  return { name: preset.name, config, note };
}

// What the renderer lists.
const catalog = () => PRESETS.map(({ id, name, kind, about, folder }) => ({ id, name, about, folder: !!folder,
  runtime: kind === 'npm' ? 'Needs Node.js ' + NODE_MIN + '+' : kind === 'uvx' ? 'Needs uv' : 'Remote server' }));

module.exports = { PRESETS, NODE_MIN, catalog, resolvePreset, nodePaths, nodeCandidates, uvxCandidates };
