'use strict';
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');

function terminalWindowOptions(preload) {
  // xterm draws on animation frames. A hidden desktop window can stop getting
  // frames with READY already in the terminal buffer but the rows still blank (1.2).
  return {
    show: false, width: 1200, height: 780,
    webPreferences: { preload, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false }
  };
}

// Runs in the renderer. The first frame can land on either side of the
// openTerminal reply, so check the current rows as well as later changes.
function waitForOutput(text, page = window) {
  const rows = page.document.querySelector('.xterm-rows');
  return new Promise((resolve, reject) => {
    const observer = new page.MutationObserver(check);
    const timer = page.setTimeout(() => {
      observer.disconnect();
      const state = page.document.querySelector('.nt-state')?.textContent;
      reject(Error('Terminal check timed out on ' + text + ' (' + state + ')'));
    }, 7500);
    function check() {
      if (!rows.textContent.includes(text)) return;
      observer.disconnect();
      page.clearTimeout(timer);
      resolve();
    }
    observer.observe(rows, { childList: true, characterData: true, subtree: true });
    check();
  });
}

function smokePty({ archive, loadPty, node, dir, platform = process.platform, dist = path.resolve(__dirname, '../dist') }) {
  const installed = path.join(dist, 'tools/node_modules/node-pty');
  if (archive) return require(installed);
  try { return loadPty(false); }
  catch (error) {
    // Never cover up a broken installation. Linux and macOS build their own runtime.
    if (error.code !== 'NO_PTY' || platform !== 'win32' || fs.lstatSync(installed, { throwIfNoEntry: false })) throw error;
  }

  // A new Windows worktree has no dist/tools (1.2). Use the locked prebuild
  // from npm's cache in the smoke's own folder so npm ci cannot clear shared tools.
  const tools = path.join(dir, 'tools');
  fs.mkdirSync(tools);
  for (const file of ['package.json', 'package-lock.json']) {
    fs.copyFileSync(path.join(__dirname, '../tools', file), path.join(tools, file));
  }
  const npm = path.join(path.dirname(node), 'node_modules/npm/bin/npm-cli.js');
  const args = [npm, 'ci', '--prefix', tools, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier'];
  const result = childProcess.spawnSync(node, args, { cwd: tools, windowsHide: true, encoding: 'utf8' });
  if (result.status !== 0) {
    // The runner prints only the tail of the log. Keep the setup step visible.
    const cause = result.error || Error(result.stderr.trim() || 'npm ci failed.');
    throw Error('native-smoke needs node-pty. Install the terminal runtime in dist/tools as shown in SETUP.md.', { cause });
  }
  return require(path.join(tools, 'node_modules/node-pty'));
}

module.exports = { smokePty, terminalWindowOptions, waitForOutput };
