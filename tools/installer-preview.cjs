'use strict';
// Builds a preview of Setup's pages and look (0.93) that installs nothing:
//   node tools/installer-preview.cjs <makensis.exe> <x86-unicode plugins folder>
// Run dist/setup-preview/Maxwell-Setup-preview.exe for the Install page and
// progress, or with /UPDATE for the update card. Needs dist/Maxwell (npm run build).
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

const [makensis, pluginArg] = process.argv.slice(2);
assert(makensis && fs.existsSync(makensis), 'Give the path to makensis.exe.');
assert(pluginArg && fs.existsSync(pluginArg), 'Give the x86-unicode plugins folder.');
const root = path.resolve(__dirname, '..');
const payload = path.join(root, 'dist', 'Maxwell');
assert(fs.existsSync(path.join(payload, 'Maxwell.ico')), 'Run npm run build first.');
const stage = path.join(root, 'dist', 'setup-preview');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
const { version } = require('../package.json');
const output = path.join(stage, 'Maxwell-Setup-preview.exe');
const defines = { version, output, plugins: fs.realpathSync(pluginArg), payload, targetExe: '0', targetAsar: '0', sizeKiB: '1',
  extra: 'What\'s new: a preview of Setup that changes nothing on this PC. ' };
const write = (name, lines) => fs.writeFileSync(path.join(stage, name), '\uFEFF' + lines.join('\r\n') + '\r\n');
write('release.nsh', Object.entries(defines).map(([k, v]) => { assert(!/[$"\r\n]/.test(v)); return '!define ' + k + ' "' + v + '"'; }));
write('payload.nsh', []);
write('installed-files.nsh', []);
for (const name of ['installer.nsi', 'installer-look.nsh']) fs.copyFileSync(path.join(__dirname, name), path.join(stage, name));
execFileSync(makensis, ['/V2', '/DPREVIEW', path.join(stage, 'installer.nsi')], { stdio: 'inherit' });
console.log(output);
