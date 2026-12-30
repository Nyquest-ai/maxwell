'use strict';
// The Linux port: what differs between Windows, Linux and macOS, each tested on every system.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const platform = require('../src/platform.cjs');

test('folders compare as each system does: case matters only on Linux', () => {
  assert.equal(platform.folderKey('C:\\Code\\Shop\\', 'win32'), 'c:\\code\\shop');
  assert.equal(platform.folderKey('C:\\', 'win32'), 'c:\\');
  assert.equal(platform.folderKey('/home/pat/Shop/', 'linux'), '/home/pat/Shop');
  assert.equal(platform.folderKey('/Users/pat/Shop/', 'darwin'), '/users/pat/shop');
  assert.equal(platform.folderKey('/', 'linux'), '/');
  assert.equal(platform.within('/home/pat/shop', '/home/pat/shop/src', 'linux'), true);
  assert.equal(platform.within('/home/pat/shop', '/home/pat/Shop/src', 'linux'), false);
  assert.equal(platform.within('/home/pat/shop', '/home/pat/shopping', 'linux'), false);
  assert.equal(platform.within('/Users/pat/shop', '/users/PAT/shop/src', 'darwin'), true);
  assert.equal(platform.within('C:\\Code', 'c:\\code\\app', 'win32'), true);
  assert.equal(platform.within('/', '/etc', 'linux'), true);
});

test('protected folders: the system, programs, settings and keys on each system', () => {
  const linux = platform.protectedFolders({ platform: 'linux', env: { XDG_CONFIG_HOME: '/home/pat/cfg' }, home: '/home/pat' });
  for (const d of ['/etc', '/usr', '/root', '/home/pat/.ssh', '/home/pat/.config', '/home/pat/cfg']) assert.ok(linux.trees.includes(d), d);
  for (const d of ['/home/pat', '/home', '/mnt']) assert.ok(linux.exact.includes(d), d);
  assert.ok(!linux.trees.includes('/tmp') && !linux.trees.includes('/home/pat/code'));
  const mac = platform.protectedFolders({ platform: 'darwin', env: {}, home: '/Users/pat' });
  for (const d of ['/System', '/Library', '/Applications', '/Users/pat/Library', '/Users/pat/.ssh']) assert.ok(mac.trees.includes(d), d);
  const win = platform.protectedFolders({ platform: 'win32', env: { SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\pat\\AppData\\Local' }, home: 'C:\\Users\\pat' });
  assert.deepEqual(win.exact, ['C:\\Users\\pat']);
  assert.ok(win.trees.includes('C:\\Users\\pat\\AppData') && win.trees.includes('C:\\Windows'));
  assert.equal(platform.systemWords('win32'), 'Windows, program or app-settings folders');
  assert.equal(platform.systemWords('linux'), 'system, program or app-settings folders');
});

test('stopping a run reaches its whole tree: taskkill on Windows, the process group elsewhere', () => {
  const child = Object.assign(new EventEmitter(), { pid: 4321, exitCode: null, signalCode: null, killed: [], kill(s) { this.killed.push(s); } });
  const killed = [];
  platform.stopTree(child, { platform: 'linux', kill: (pid, sig) => killed.push([pid, sig]) });
  assert.deepEqual(killed, [[-4321, 'SIGKILL']]);
  // Without a group only the child is stopped.
  platform.stopTree(child, { platform: 'darwin', kill: () => { throw Object.assign(Error('no group'), { code: 'ESRCH' }); } });
  assert.deepEqual(child.killed, ['SIGKILL']);
  const calls = [];
  platform.stopTree(child, { platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, sync: true, spawnSync: (exe, args) => { calls.push([exe, args]); return { status: 0 }; } });
  assert.deepEqual(calls, [['C:\\Windows\\System32\\taskkill.exe', ['/pid', '4321', '/t', '/f']]]);
  // A finished child is left alone.
  platform.stopTree({ ...child, exitCode: 0 }, { platform: 'linux', kill: () => assert.fail('already exited') });
  assert.deepEqual(platform.group('linux'), { detached: true });
  assert.deepEqual(platform.group('win32'), {});
});

test('the usual install folders join PATH on Linux and macOS, after the user\'s own', () => {
  const opts = { platform: 'linux', home: '/home/pat', readdir: () => ['v24.1.0', 'v24.10.0', 'junk'] };
  const dirs = platform.userBinDirs(opts);
  assert.deepEqual(dirs.slice(0, 2), ['/home/pat/.local/bin', '/home/pat/.npm-global/bin']);
  assert.ok(dirs.indexOf('/home/pat/.nvm/versions/node/v24.10.0/bin') < dirs.indexOf('/home/pat/.nvm/versions/node/v24.1.0/bin'), 'newest nvm Node first');
  assert.ok(dirs.includes('/snap/bin') && !dirs.includes('/opt/homebrew/bin'));
  assert.ok(platform.userBinDirs({ ...opts, platform: 'darwin' }).includes('/opt/homebrew/bin'));
  assert.deepEqual(platform.userBinDirs({ platform: 'win32', home: 'C:\\Users\\pat' }), []);
  const joined = platform.withUserPath('/usr/bin:/home/pat/bin', opts).split(':');
  assert.deepEqual(joined.slice(0, 3), ['/usr/bin', '/home/pat/bin', '/home/pat/.local/bin']);
  assert.equal(joined.filter(d => d === '/usr/bin').length, 1);
  assert.equal(platform.withUserPath('C:\\x', { platform: 'win32' }), 'C:\\x');
});

test('Linux asks for the Secret Service unless KDE or the user chose a keyring', () => {
  const store = (env, argv = []) => platform.passwordStore({ platform: 'linux', env, argv });
  assert.equal(store({ XDG_CURRENT_DESKTOP: 'sway' }), 'gnome-libsecret');
  assert.equal(store({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }), 'gnome-libsecret');
  assert.equal(store({ XDG_CURRENT_DESKTOP: 'KDE' }), '');
  assert.equal(store({}, ['maxwell', '--password-store=kwallet6']), '');
  assert.equal(platform.passwordStore({ platform: 'win32', env: {}, argv: [] }), '');
});

test('the add-ons (FFmpeg, document tools) are found beside the app folder on every system (1.0)', () => {
  // Windows and Linux: <folder>/Maxwell/resources/app.asar/src; macOS: inside Maxwell.app.
  assert.equal(platform.addonRoot('C:\\x\\dist\\Maxwell\\resources\\app.asar\\src', 'win32'), 'C:\\x\\dist');
  assert.equal(platform.addonRoot('/x/dist/Maxwell/resources/app.asar/src', 'linux'), '/x/dist');
  assert.equal(platform.addonRoot('/x/dist/Maxwell/Maxwell.app/Contents/Resources/app.asar/src', 'darwin'), '/x/dist');
  // From a source checkout: dist beside src.
  assert.equal(platform.addonRoot('/x/relay/src', 'darwin'), '/x/relay/dist');
  assert.equal(platform.addonRoot('C:\\x\\relay\\src', 'win32'), 'C:\\x\\relay\\dist');
});

test('macOS system links: /var, /tmp and /etc read as /private, and the temporary folder without them (1.1)', () => {
  const platform = require('../src/platform.cjs');
  assert.equal(platform.systemPath('/var/folders/ab/T/shot.png', 'darwin'), '/private/var/folders/ab/T/shot.png');
  assert.equal(platform.systemPath('/tmp', 'darwin'), '/private/tmp');
  assert.equal(platform.systemPath('/etc/hosts', 'darwin'), '/private/etc/hosts');
  for (const p of ['/variable/x', '/Users/me/tmp/x', '/private/var/x']) assert.equal(platform.systemPath(p, 'darwin'), p);
  assert.equal(platform.systemPath('/var/x', 'linux'), '/var/x');
  assert.equal(platform.systemPath('C:\\tmp', 'win32'), 'C:\\tmp');
  const env = { TMPDIR: '/var/folders/ab/T/' };
  assert.equal(platform.realTemp({ platform: 'darwin', env, tmpdir: () => '/var/folders/ab/T', realpath: () => '/private/var/folders/ab/T' }), '/private/var/folders/ab/T');
  assert.equal(env.TMPDIR, '/private/var/folders/ab/T');
  const same = { TMPDIR: '/Users/me/t' };
  assert.equal(platform.realTemp({ platform: 'darwin', env: same, tmpdir: () => '/Users/me/t', realpath: d => d }), '');
  assert.equal(same.TMPDIR, '/Users/me/t');
  assert.equal(platform.realTemp({ platform: 'win32', env: {}, tmpdir: () => 'C:\\T', realpath: () => 'D:\\T' }), '');
});

// On a Mac (GitHub's runners too): the real /tmp and /var/folders, not a test folder (1.1).
test('on macOS a file in /tmp or the system temporary folder opens for preview', { skip: process.platform !== 'darwin' }, async () => {
  const fs = require('node:fs'), path = require('node:path'), { local } = require('../src/file-reader.cjs');
  for (const base of ['/tmp', require('node:child_process').execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim()]) {
    const dir = fs.mkdtempSync(path.join(base, 'maxwell-mac-'));
    try {
      const file = path.join(dir, 'Screenshot: 10.42.png');
      fs.writeFileSync(file, 'x');
      assert.ok((await local(file)).isFile(), file);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
