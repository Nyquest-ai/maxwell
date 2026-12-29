'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { childEnv, cliModelArgs, LOGIN_ARGS } = require('./cli.cjs');

function size({ cols, rows }) {
  return Number.isInteger(cols) && cols >= 2 && cols <= 600 &&
    Number.isInteger(rows) && rows >= 1 && rows <= 250;
}

// Setup (0.62.0 and later) installs the runtime in app\terminal next to the
// executable. The portable ZIP keeps it in tools beside the app folder. In the macOS
// app (1.0) it is in Contents/Resources/terminal, since Contents/MacOS holds only programs.
function ptyDirs(packaged, exe = process.execPath, platform = process.platform) {
  const dirs = !packaged ? [path.resolve(__dirname, '../dist/tools')]
    : platform === 'darwin' ? [path.resolve(path.dirname(exe), '../Resources/terminal')]
    : [path.resolve(path.dirname(exe), 'terminal'), path.resolve(path.dirname(exe), '../tools')];
  return dirs.map(base => path.join(base, 'node_modules', 'node-pty'));
}

function loadPty(packaged, exe = process.execPath, exists = require('node:fs').existsSync) {
  const dir = ptyDirs(packaged, exe).find(d => exists(path.join(d, 'package.json')));
  if (!dir) throw Object.assign(Error('Terminal runtime missing.'), { code: 'NO_PTY' });
  return require(dir);
}

// PowerShell is the one shell. Only the host picks it: Windows PowerShell from
// the system folder, never a name looked up on PATH.
function powershell(env = process.env) {
  return require('./platform.cjs').plainShell({ platform: 'win32', env })?.path || '';
}

// A plain shell sees what a normal PowerShell window would, without
// Maxwell's own settings, tokens or Electron variables.
function shellEnv(env = process.env) {
  const out = { ...env };
  for (const key of Object.keys(out)) {
    if (/^(ELECTRON_|NODE_OPTIONS$|NYQUEST_|LOCAL_API_KEY$|RELAY_|CODEX_APP_|CODEX_THREAD_ID$|CODEX_SESSION_ID$|CODEX_TOOL_CALL_ID$|NO_COLOR$)/i.test(key)) delete out[key];
  }
  return out;
}

// One foreground session per window. Only the host supplies a working folder
// and executable. The renderer cannot pass startup arguments or environment.
function attachNative(win, host, electron = require('electron'), load = loadPty) {
  const { ipcMain, app } = electron;
  const web = win.webContents;
  let session = null;
  const channel = 'relay:terminal';
  function stop() {
    const old = session;
    session = null;
    try { old?.pty?.kill(); } catch { /* Already exited. */ }
  }
  function emit(owner, event) {
    if (owner === session && !web.isDestroyed()) web.send('relay:terminal-output', { token: owner.token, ...event });
  }
  async function start(data) {
    const shell = data.id === 'powershell';
    // Sign-in (1.0, Linux and macOS): the CLI's own fixed login command, in the work folder.
    const login = data.login === true && !shell;
    if (session || host.active || host.lock) return { error: 'Finish the current task first.' };
    const { id } = data;
    if (!['codex', 'claude', 'antigravity', 'grok', 'opencode', 'powershell'].includes(id) || !size(data)) return { error: 'Choose an installed CLI.' };
    const owner = { token: randomUUID() };
    session = owner;
    try {
      const view = host.view();
      const cwd = login ? host.blank : view.chat.folder || host.blank;
      if (!path.isAbsolute(cwd) || /^[\\/]{2}/.test(cwd) || !(await fs.stat(cwd)).isDirectory()) throw Error();
      // The plain shell (id 'powershell' for every system): PowerShell on Windows, the login shell elsewhere.
      const plain = shell ? require('./platform.cjs').plainShell() : null;
      const cli = shell ? { available: !!plain, path: plain?.path || '' } : (await host.cli.discover())[id];
      if (session !== owner || web.isDestroyed() || host.active) throw Error();
      if (!cli?.available || !path.isAbsolute(cli.path) || (process.platform === 'win32' && !/\.exe$/i.test(cli.path))) {
        session = null;
        return { error: shell ? (process.platform === 'win32' ? 'Windows PowerShell was not found on this PC.' : 'No shell was found on this computer.') : 'CLI unavailable. Check Connections.' };
      }
      const env = { ...(shell ? shellEnv() : childEnv(id, view.configs?.[id]?.effort)), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
      delete env.NO_COLOR;
      // Only persisted, validated options can influence the interactive client.
      const saved = shell || login ? undefined : view.configs?.[id];
      let args;
      try { args = shell ? plain.args : login ? [...LOGIN_ARGS[id]] : saved ? cliModelArgs(id, saved.model, saved.effort) : []; }
      catch {
        session = null;
        return { error: 'Check the selected model and reasoning level, then reopen the terminal.' };
      }
      let runtime;
      try { runtime = load(app.isPackaged); }
      catch {
        session = null;
        return { error: process.platform === 'win32' ? 'The terminal runtime is not installed. Update with Setup 0.62.0 or later, or keep the tools folder next to a portable copy.' : 'The terminal runtime is not part of this copy of Maxwell.' };
      }
      const pty = owner.pty = runtime.spawn(cli.path, args, {
        // The pinned Windows runtime includes conpty.dll. Using it avoids
        // the system backend's console reattachment race on manual stop.
        name: 'xterm-256color', cwd, cols: data.cols, rows: data.rows, env, ...(process.platform === 'win32' && { useConpty: true, useConptyDll: true })
      });
      pty.on?.('error', () => {
        if (session !== owner) return;
        emit(owner, { kind: 'exit', exitCode: 1 });
        stop();
      });
      pty.onData(text => emit(owner, { kind: 'data', text }));
      pty.onExit(({ exitCode }) => {
        emit(owner, { kind: 'exit', exitCode });
        if (session === owner) session = null;
        // node-pty 1.1.0 leaves its Windows output worker and stdin pipe
        // alive on natural exit. Dispose these handles without killing a
        // process by an already-released PID. Recheck when upgrading.
        pty._agent?._conoutSocketWorker?.dispose?.();
        pty._agent?.inSocket?.destroy?.();
      });
      return { token: owner.token, cwd: cwd === host.blank ? 'Maxwell work folder' : cwd,
        model: args.includes('--model') ? args[args.indexOf('--model') + 1] : '', effort: saved?.effort || '' };
    } catch {
      if (session === owner) stop();
      return { error: 'Could not start the terminal. Check the project folder, CLI and Maxwell tools installation.' };
    }
  }
  ipcMain.handle(channel, async (event, op, data) => {
    if (web.isDestroyed() || event.sender !== web || !event.senderFrame || event.senderFrame !== web.mainFrame) {
      throw Error('Invalid origin.');
    }
    if (!data || typeof data !== 'object') return { error: 'Invalid terminal request.' };
    if (op === 'start') return start(data);
    if (!session?.pty || data.token !== session.token) return { error: 'Terminal closed.' };
    try {
      if (op === 'stop') stop();
      else if (op === 'write' && typeof data.text === 'string' && data.text.length <= 131072) session.pty.write(data.text);
      else if (op === 'resize' && size(data)) session.pty.resize(data.cols, data.rows);
      else return { error: 'Unsupported terminal input.' };
      return {};
    } catch { return { error: 'The terminal is no longer available.' }; }
  });
  web.on('render-process-gone', stop);
  web.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) stop();
  });
  win.once('closed', () => {
    stop();
    ipcMain.removeHandler(channel);
  });
}

module.exports = { attachNative, loadPty, ptyDirs, powershell, shellEnv };
