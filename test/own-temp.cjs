'use strict';
// Gives one test file its own temporary folder: os.tmpdir() points there while the
// file's tests run, and it is removed afterwards, so tests leave nothing in %TEMP%.
// Each test file runs in its own process, so the change stays inside that file.
const { after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const before = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
// What an earlier run could not remove (a loaded DLL) goes once it is an hour old.
for (const name of fs.readdirSync(os.tmpdir())) {
  if (!/^maxwell-test-[A-Za-z0-9]{6}$/.test(name)) continue;
  const full = path.join(os.tmpdir(), name);
  try { if (Date.now() - fs.statSync(full).mtimeMs > 3600_000) fs.rmSync(full, { recursive: true, force: true }); } catch { /* still in use */ }
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-test-'));
process.env.TEMP = process.env.TMP = process.env.TMPDIR = root;

after(() => {
  for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  // A DLL a test loaded (conpty.dll) can stay locked until the process ends.
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left for Windows to clear */ }
});

module.exports = { root };
