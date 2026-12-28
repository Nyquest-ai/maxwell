'use strict';
// ACP agents (0.97): up to three more coding agents that speak the Agent Client
// Protocol, added without a Maxwell release. Each runs like OpenCode: over ACP, with
// the chat's folder and access, every permission request decided by Maxwell's rules
// and the approval cards, and a reply stopped if the agent edits or runs something
// without asking first.
//
// An agent is a program and its arguments, typed in or picked from the ACP Registry
// (https://agentclientprotocol.com, registry.json on cdn.agentclientprotocol.com).
// From the registry, a "binary" agent is downloaded once, checked against the
// registry's SHA-256 and unpacked under the profile; an npx agent runs through
// Node's own npx-cli.js and a uvx agent through uvx.exe, never through cmd or
// PowerShell. Nothing is installed or run until you choose Add.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const SLOTS = ['acp1', 'acp2', 'acp3'];
const REGISTRY = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
const PLATFORM = 'windows-x86_64';
const MAX_REGISTRY = 4 * 1024 * 1024, MAX_ARCHIVE = 400 * 1024 * 1024;
const isSlot = id => SLOTS.includes(id);
const plain = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n && v.isWellFormed() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
const localExe = p => plain(p, 1024) && path.isAbsolute(p) && !/^[\\/]{2}/.test(p) &&
  (process.platform !== 'win32' || /^[a-z]:[\\/][^:*?"<>|]*\.exe$/i.test(p));
const clean = (v, n) => typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '';
function check(ok, message) { if (!ok) throw Error(message); }

// One saved agent: { slot, name, command, args, source? }.
function validate(entry) {
  check(entry && typeof entry === 'object', 'Choose an ACP agent.');
  check(isSlot(entry.slot), 'Choose an agent slot.');
  const name = clean(entry.name, 40);
  check(name.length >= 1, 'Give the agent a name.');
  check(localExe(entry.command), 'Choose the agent’s program: a full local path to an .exe file.');
  const args = entry.args ?? [];
  check(Array.isArray(args) && args.length <= 40 && args.every(a => typeof a === 'string' && a.length <= 2048 && !/[\0\r\n]/.test(a)) &&
    args.join(' ').length <= 8000, 'Use up to 40 arguments, one per line.');
  const out = { slot: entry.slot, name, command: entry.command, args: [...args] };
  const s = entry.source;
  if (s && typeof s === 'object' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(s.registry || '') && ['binary', 'npx', 'uvx'].includes(s.kind))
    out.source = { registry: s.registry, kind: s.kind, version: /^[\w.+-]{1,40}$/.test(s.version || '') ? s.version : '' };
  return out;
}
function list(prefs = {}) {
  const out = [], seen = new Set();
  for (const e of Array.isArray(prefs.acpAgents) ? prefs.acpAgents : []) {
    try { const v = validate(e); if (!seen.has(v.slot)) { seen.add(v.slot); out.push(v); } } catch { /* dropped */ }
  }
  return out.sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot));
}
const find = (prefs, id) => list(prefs).find(e => e.slot === id) || null;
// Names show wherever the assistant's label does.
function applyLabels(labels, prefs) {
  SLOTS.forEach((slot, i) => { labels[slot] = find(prefs, slot)?.name || 'ACP agent ' + (i + 1); });
}
function status(entry) {
  if (!entry) return { available: false, path: '', detail: 'Add an ACP agent in Connections.', acp: true };
  const found = !!fs.statSync(entry.command, { throwIfNoEntry: false })?.isFile();
  return { available: found, path: entry.command, version: entry.source?.version || '', acp: true, args: entry.args,
    ...(entry.source && { source: entry.source }), detail: found ? 'Runs over ACP' : 'Program not found. Add the agent again.' };
}
const statuses = prefs => Object.fromEntries(SLOTS.map(slot => [slot, status(find(prefs, slot))]));
// Save into a free slot (or the given one), or remove one.
function save(prefs, entry) {
  const current = list(prefs);
  const slot = entry.slot && isSlot(entry.slot) ? entry.slot : SLOTS.find(s => !current.some(e => e.slot === s));
  check(slot, 'Maxwell has room for three ACP agents. Remove one first.');
  const next = validate({ ...entry, slot });
  prefs.acpAgents = [...current.filter(e => e.slot !== slot), next];
  return next;
}
function remove(prefs, slot) {
  check(isSlot(slot), 'Choose an agent slot.');
  prefs.acpAgents = list(prefs).filter(e => e.slot !== slot);
  if (!prefs.acpAgents.length) delete prefs.acpAgents;
}

// ---- The ACP Registry -------------------------------------------------------------
const PACKAGE = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?:@[\w.+-]+)?$/i;
const HTTPS = v => typeof v === 'string' && v.length <= 600 && /^https:\/\/[^\s"'<>]+$/.test(v);
const argList = a => Array.isArray(a) && a.length <= 20 && a.every(x => typeof x === 'string' && x.length <= 300 && !/[\0\r\n]/.test(x)) ? [...a] : [];
// One registry entry, with only what runs on Windows x64.
function entryOf(a) {
  if (!a || typeof a !== 'object' || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(a.id || '')) return null;
  const d = a.distribution || {}, out = { id: a.id, name: clean(a.name, 60) || a.id, version: /^[\w.+-]{1,40}$/.test(a.version || '') ? a.version : '',
    description: clean(a.description, 300), license: clean(a.license, 60), repository: HTTPS(a.repository) ? a.repository : '' };
  const b = d.binary?.[PLATFORM];
  if (b && HTTPS(b.archive) && /^[a-f0-9]{64}$/i.test(b.sha256 || '') && /\.(zip|tar\.gz|tgz)$/i.test(new URL(b.archive).pathname) &&
      typeof b.cmd === 'string' && /^(?:\.\/)?[\w.\/-]{1,200}$/.test(b.cmd) && !b.cmd.split('/').includes('..'))
    out.binary = { archive: b.archive, sha256: b.sha256.toLowerCase(), cmd: b.cmd, args: argList(b.args) };
  if (d.npx && PACKAGE.test(d.npx.package || '')) out.npx = { package: d.npx.package, args: argList(d.npx.args) };
  if (d.uvx && PACKAGE.test(d.uvx.package || '')) out.uvx = { package: d.uvx.package, args: argList(d.uvx.args) };
  return out.binary || out.npx || out.uvx ? out : null;
}
async function registry({ fetchImpl = globalThis.fetch } = {}) {
  let response;
  try { response = await fetchImpl(REGISTRY, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } }); }
  catch { throw Error('Maxwell could not reach the ACP Registry. Check your connection.'); }
  check(response.ok, 'The ACP Registry answered with an error (' + response.status + ').');
  const text = await response.text();
  check(text.length <= MAX_REGISTRY, 'The ACP Registry list is too large.');
  let data;
  try { data = JSON.parse(text); } catch { throw Error('The ACP Registry list could not be read.'); }
  check(Array.isArray(data?.agents), 'The ACP Registry list could not be read.');
  return data.agents.slice(0, 400).map(entryOf).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

// Real executables on PATH, then the usual install folders; never .cmd or .ps1 wrappers.
function onPath(file, extra = []) {
  const dirs = [...(process.env.PATH || '').split(path.delimiter).map(p => p.replace(/^"|"$/g, '')), ...extra]
    .filter(d => d && path.isAbsolute(d));
  for (const d of dirs) { const f = path.join(d, file); if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return f; }
  return '';
}
function nodeLauncher() {
  const node = onPath('node.exe', [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs')]);
  check(node, 'This agent needs Node.js. Install Node.js from nodejs.org, then try again.');
  const npx = path.join(path.dirname(node), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  check(fs.existsSync(npx), 'Node.js was found without npm’s npx. Reinstall Node.js, then try again.');
  return { node, npx };
}
function uvxLauncher() {
  const uvx = onPath('uvx.exe', [path.join(os.homedir(), '.local', 'bin')]);
  check(uvx, 'This agent needs uv (uvx.exe). Install uv from docs.astral.sh/uv, then try again.');
  return uvx;
}

// The launch for one registry agent. A binary is downloaded, verified and unpacked
// into <dir>\ACP agents\<id>\<version>; npx and uvx agents download themselves when run.
async function install(item, kind, { dir, fetchImpl = globalThis.fetch, tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') } = {}) {
  const source = { registry: item.id, kind, version: item.version };
  if (kind === 'npx') {
    check(item.npx, 'This agent has no npx package.');
    const { node, npx } = nodeLauncher();
    return { name: item.name, command: node, args: [npx, '--yes', item.npx.package, ...item.npx.args], source };
  }
  if (kind === 'uvx') {
    check(item.uvx, 'This agent has no uvx package.');
    return { name: item.name, command: uvxLauncher(), args: [item.uvx.package, ...item.uvx.args], source };
  }
  check(kind === 'binary' && item.binary, 'This agent has no download for Windows x64.');
  const root = path.join(dir, 'ACP agents', item.id), target = path.join(root, item.version || 'current');
  let response;
  try { response = await fetchImpl(item.binary.archive, { signal: AbortSignal.timeout(10 * 60_000) }); }
  catch { throw Error('Maxwell could not download ' + item.name + '. Check your connection.'); }
  check(response.ok, 'The download of ' + item.name + ' failed (' + response.status + ').');
  const bytes = Buffer.from(await response.arrayBuffer());
  check(bytes.length > 0 && bytes.length <= MAX_ARCHIVE, 'The download of ' + item.name + ' is empty or too large.');
  check(crypto.createHash('sha256').update(bytes).digest('hex') === item.binary.sha256,
    'The download of ' + item.name + ' does not match the ACP Registry’s checksum, so Maxwell did not unpack it.');
  fs.mkdirSync(root, { recursive: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  const archive = path.join(root, 'download' + (/\.zip$/i.test(new URL(item.binary.archive).pathname) ? '.zip' : '.tar.gz'));
  fs.writeFileSync(archive, bytes);
  try {
    // Windows' own bsdtar unpacks zip and tar.gz and refuses absolute and ".." paths.
    const r = spawnSync(tar, ['-xf', archive, '-C', target], { windowsHide: true, timeout: 5 * 60_000 });
    check(r.status === 0, 'Maxwell could not unpack ' + item.name + '.');
  } finally { fs.rmSync(archive, { force: true }); }
  let command = path.resolve(target, item.binary.cmd);
  if (!/\.exe$/i.test(command) && fs.existsSync(command + '.exe')) command += '.exe';
  check(command.startsWith(target + path.sep) && fs.statSync(command, { throwIfNoEntry: false })?.isFile() && /\.exe$/i.test(command),
    item.name + '’s download does not contain the program the registry names.');
  return { name: item.name, command, args: item.binary.args, source };
}

// Start the agent and run only the ACP handshake: no session, no prompt, no usage.
function env() {
  const out = { ...process.env, NO_COLOR: '1' };
  for (const key of Object.keys(out)) if (/^(ELECTRON_|NODE_OPTIONS$|NYQUEST_|LOCAL_API_KEY$|RELAY_|CODEX_APP_|CODEX_THREAD_ID$|CODEX_SESSION_ID$|CODEX_TOOL_CALL_ID$)/i.test(key)) delete out[key];
  return out;
}
async function probe(entry, { timeout = 120_000 } = {}) {
  const e = validate({ ...entry, slot: entry.slot || 'acp1', name: entry.name || 'Agent' });
  const { peer, PROTOCOL } = require('./acp.cjs');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-acp-probe-'));
  const child = spawn(e.command, e.args, { cwd, shell: false, windowsHide: true, env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '', timer;
  child.stderr.setEncoding('utf8').on('data', c => { stderr = (stderr + c).slice(-4000); });
  const rpc = peer(child, { onRequest: async () => { throw Object.assign(Error('Method not found'), { code: -32601 }); }, onNotify() {}, onActivity() {} });
  const end = () => { try { child.stdin.end(); } catch {} try { spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); } catch {} try { fs.rmSync(cwd, { recursive: true, force: true }); } catch {} };
  try {
    const init = await Promise.race([
      rpc.request('initialize', { protocolVersion: PROTOCOL, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'maxwell', title: 'Maxwell', version: require('../package.json').version } }),
      new Promise((_, reject) => { child.on('error', () => reject(Error('Could not start ' + e.name + '. Check the program path.'))); }),
      new Promise((_, reject) => { child.on('close', code => reject(Error(e.name + ' stopped before answering (exit ' + code + ').' + (stderr.trim() ? ' It said: ' + clean(stderr, 300) : '')))); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error(e.name + ' did not answer the ACP handshake within ' + Math.round(timeout / 1000) + ' seconds.')), timeout); })]);
    check(init?.protocolVersion === PROTOCOL, e.name + ' speaks a different ACP version (' + clean(String(init?.protocolVersion), 20) + ').');
    const info = init.agentInfo || {}, caps = init.agentCapabilities || {};
    return { name: clean(info.title || info.name, 80), version: clean(info.version, 40), images: caps.promptCapabilities?.image === true,
      resume: !!caps.sessionCapabilities?.resume || caps.loadSession === true, fork: !!caps.sessionCapabilities?.fork,
      signIn: (Array.isArray(init.authMethods) ? init.authMethods : []).map(m => clean(m?.name || m?.id, 60)).filter(Boolean).slice(0, 6) };
  } finally { clearTimeout(timer); rpc.fail(Error('Closed.')); end(); }
}

module.exports = { SLOTS, REGISTRY, isSlot, validate, list, find, applyLabels, status, statuses, save, remove, entryOf, registry, install, probe, env, onPath };
