'use strict';
// What differs between Windows, Linux and macOS (the Linux port). Everything here takes
// the platform as an option, so each system's rules are tested on every system.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PLATFORM = process.platform;
const windows = PLATFORM === 'win32', mac = PLATFORM === 'darwin', linux = PLATFORM === 'linux';
const pathOf = p => (p === 'win32' ? path.win32 : path.posix);

// Windows and macOS (by default) treat FOLDER and folder as the same; Linux does not.
const caseless = (p = PLATFORM) => p === 'win32' || p === 'darwin';

// A folder's identity for comparisons: resolved, without a trailing separator, and
// lower case where the file system ignores case.
function folderKey(dir, p = PLATFORM) {
  const ps = pathOf(p);
  const full = ps.resolve(String(dir));
  const root = ps.parse(full).root;
  const trimmed = full === root ? root : full.replace(/[\\/]+$/, '');
  return caseless(p) ? trimmed.toLowerCase() : trimmed;
}
function within(parent, child, p = PLATFORM) {
  const a = folderKey(parent, p), c = folderKey(child, p), sep = pathOf(p).sep;
  return c === a || c.startsWith(a.endsWith(sep) ? a : a + sep);
}

// Spawn options for a child Maxwell may have to stop together with whatever it starts.
// On Linux and macOS it leads its own process group; Windows uses taskkill /t instead.
const group = (p = PLATFORM) => (p === 'win32' ? {} : { detached: true });

// Stop a child and its subprocesses. sync waits (for cleanup on exit).
function stopTree(child, { platform: p = PLATFORM, env = process.env, sync = false, spawn = childProcess.spawn, spawnSync = childProcess.spawnSync, kill = process.kill } = {}) {
  if (!child?.pid || child.exitCode != null || child.signalCode != null) return;
  const fallback = () => { if (child.exitCode == null && child.signalCode == null) { try { child.kill('SIGKILL'); } catch {} } };
  if (p === 'win32') {
    const exe = path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'taskkill.exe');
    const args = ['/pid', String(child.pid), '/t', '/f'], options = { shell: false, windowsHide: true, stdio: 'ignore', timeout: 4000 };
    if (sync) { try { if (spawnSync(exe, args, options).status !== 0) fallback(); } catch { fallback(); } return; }
    const killer = spawn(exe, args, options);
    killer.on('error', fallback).on('exit', code => { if (code !== 0) fallback(); });
    return;
  }
  // A child started with group() leads a process group of the same number. Without
  // one there is no such group, and only the child itself is stopped.
  try { kill(-child.pid, 'SIGKILL'); } catch { fallback(); }
}

// Folders never shared with assistants: the system, programs, every app's settings
// and keys, and the user folder itself. exact: refused only as themselves; trees: with
// everything inside.
function protectedFolders({ platform: p = PLATFORM, env = process.env, home = os.homedir() } = {}) {
  const ps = pathOf(p);
  const at = (...parts) => (home ? ps.join(home, ...parts) : '');
  if (p === 'win32') {
    return {
      exact: [home].filter(Boolean),
      trees: [env.SystemRoot || env.windir || 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData,
        at('AppData'), env.APPDATA, env.LOCALAPPDATA].filter(Boolean)
    };
  }
  const keys = [at('.ssh'), at('.gnupg'), at('.aws'), at('.kube'), at('.docker'), at('.config'), at('.local'), at('.cache')];
  if (p === 'darwin') {
    return {
      exact: [home, '/Users', '/Volumes'].filter(Boolean),
      trees: ['/System', '/Library', '/Applications', '/bin', '/sbin', '/usr', '/private', '/etc', '/var', '/opt', '/cores',
        at('Library'), at('Applications'), ...keys].filter(Boolean)
    };
  }
  return {
    exact: [home, '/home', '/mnt', '/media', '/run/media'].filter(Boolean),
    trees: ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/opt', '/proc', '/root', '/run', '/sbin',
      '/snap', '/srv', '/sys', '/usr', '/var', env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME, ...keys].filter(Boolean)
  };
}
// Where Linux and macOS installers put the coding CLIs and Node. An app started from the
// desktop does not read the shell's startup files, so their PATH additions (npm's prefix,
// nvm, bun, the CLIs' own installers) are missing; Maxwell looks in these too.
function userBinDirs({ platform: p = PLATFORM, home = os.homedir(), readdir = d => fs.readdirSync(d) } = {}) {
  if (p === 'win32' || !home) return [];
  const at = (...parts) => path.posix.join(home, ...parts);
  let nvm = [];
  try {
    nvm = readdir(at('.nvm', 'versions', 'node')).filter(v => /^v\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(v => at('.nvm', 'versions', 'node', v, 'bin'));
  } catch { /* No nvm. */ }
  return [at('.local', 'bin'), at('.npm-global', 'bin'), at('.bun', 'bin'), at('.opencode', 'bin'), at('.grok', 'bin'), at('.volta', 'bin'),
    ...nvm, ...(p === 'darwin' ? ['/opt/homebrew/bin'] : []), '/usr/local/bin', '/usr/bin', '/bin', ...(p === 'linux' ? ['/snap/bin'] : [])];
}
// PATH with those folders added after the ones already there.
function withUserPath(value = '', options = {}) {
  if ((options.platform || PLATFORM) === 'win32') return value;
  const parts = String(value || '').split(':').filter(Boolean);
  for (const dir of userBinDirs(options)) if (!parts.includes(dir)) parts.push(dir);
  return parts.join(':');
}

// The terminal's plain shell: PowerShell from the system folder on Windows; elsewhere the
// user's login shell when it is a real, listed shell, otherwise bash or sh.
function plainShell({ platform: p = PLATFORM, env = process.env, user = () => os.userInfo(), exists = f => fs.statSync(f, { throwIfNoEntry: false })?.isFile(),
  shells = () => fs.readFileSync('/etc/shells', 'utf8') } = {}) {
  if (p === 'win32') {
    const root = env.SystemRoot || env.SYSTEMROOT || '';
    if (!/^[a-z]:\\[^"<>|?*]*$/i.test(root)) return null;
    return { name: 'PowerShell', path: path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoLogo'] };
  }
  let listed = [];
  try { listed = shells().split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('/')); } catch { /* No list: only the fallbacks. */ }
  let mine = '';
  try { mine = user().shell || ''; } catch { mine = env.SHELL || ''; }
  const pick = [mine, env.SHELL].find(s => s && path.posix.isAbsolute(s) && listed.includes(s) && exists(s)) ||
    ['/bin/bash', '/bin/zsh', '/bin/sh'].find(exists);
  return pick ? { name: 'Terminal', path: pick, args: ['-l'] } : null;
}

// Linux: which keyring Chromium should use. It picks one from the desktop's name and,
// on desktops it does not know (i3, Sway and others), stores secrets with a fixed
// password instead. Maxwell asks for the Secret Service (libsecret) there, which
// GNOME Keyring, KeePassXC and others provide; KDE keeps KWallet. A --password-store
// the user gave wins. The vault refuses Chromium's fallback either way.
function passwordStore({ platform: p = PLATFORM, env = process.env, argv = process.argv } = {}) {
  if (p !== 'linux' || argv.some(a => String(a).startsWith('--password-store'))) return '';
  return /kde/i.test(String(env.XDG_CURRENT_DESKTOP || '') + ':' + String(env.DESKTOP_SESSION || '')) ? '' : 'gnome-libsecret';
}

// The folder with the optional add-ons (tools/gambit-media, tools/gambit-docs): beside the
// app's own folder, as dist/tools is beside dist/Maxwell. From src inside app.asar that is four
// folders up on Windows and Linux (<folder>/resources/app.asar/src) and six on macOS, where
// the archive is inside the bundle (<folder>/Maxwell.app/Contents/Resources/app.asar/src).
// From a source checkout it is dist.
function addonRoot(srcDir, p = PLATFORM) {
  const ps = pathOf(p);
  if (ps.basename(ps.dirname(srcDir)) !== 'app.asar') return ps.resolve(srcDir, '..', 'dist');
  return ps.resolve(srcDir, ...Array(p === 'darwin' ? 6 : 4).fill('..'));
}

// macOS's own links from the top of the disk: /var, /tmp and /etc lead into /private.
// They belong to the system, so a path through them is read as the path they lead to
// (1.1); every other link is still a link.
const MAC_LINKS = ['/var', '/tmp', '/etc'];
function systemPath(file, p = PLATFORM) {
  if (p !== 'darwin' || typeof file !== 'string') return file;
  const top = MAC_LINKS.find(d => file === d || file.startsWith(d + '/'));
  return top ? '/private' + file : file;
}
// The temporary folder without those links, for Maxwell's own temporary files (1.1).
function realTemp({ platform: p = PLATFORM, env = process.env, tmpdir = os.tmpdir, realpath = d => fs.realpathSync(d) } = {}) {
  if (p !== 'darwin') return '';
  try { const real = realpath(tmpdir()); if (real && real !== tmpdir()) { env.TMPDIR = real; return real; } } catch { /* Keep the system's. */ }
  return '';
}

// The words for those folders in a refusal.
const systemWords = (p = PLATFORM) => (p === 'win32' ? 'Windows, program or app-settings folders' : 'system, program or app-settings folders');

module.exports = { PLATFORM, windows, mac, linux, caseless, folderKey, within, group, stopTree, protectedFolders, systemWords, userBinDirs, withUserPath, plainShell, passwordStore, addonRoot, systemPath, realTemp };
