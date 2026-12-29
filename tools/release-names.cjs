'use strict';
// Setup file names and release titles by version. The app was Gambit up to
// 0.47.0, Nyquest Maxwell from 0.48.0 and Maxwell from 0.63.0. An installed
// copy only recognises its own Setup name, so each release also carries the
// same installer under every earlier name.
const fs = require('node:fs');
const path = require('node:path');
const { newer } = require('./release-guard.cjs');

const renamed = version => !newer('0.63.0', version);
const setupName = version => (renamed(version) ? 'Maxwell' : 'Nyquest-Maxwell') + '-Setup-' + version + '-x64.exe';
const copies = version => [...(renamed(version) ? ['Nyquest-Maxwell'] : []), 'Gambit'].map(name => name + '-Setup-' + version + '-x64.exe');
// The Linux packages (1.0): a .deb for /opt/Maxwell and a .tar.gz to run from a folder.
// src/updater.cjs looks for the same names.
const linuxNames = version => ['maxwell_' + version + '_amd64.deb', 'Maxwell-' + version + '-linux-x64.tar.gz'];
// The macOS disk image (1.0), for Apple silicon. src/updater.cjs looks for the same name.
const macNames = version => ['Maxwell-' + version + '-mac-arm64.dmg'];
const releaseTitle = version => (renamed(version) ? 'Maxwell ' : 'Nyquest Maxwell ') + version;
// Since 0.70 release notes are committed in docs/release-notes, so the release
// workflow and every PC publish the same text. Earlier notes stayed in dist/release.
const notesFile = (root, version) => {
  const committed = path.join(root, 'docs', 'release-notes', version + '.md');
  const local = path.join(root, 'dist', 'release', 'notes-' + version + '.md');
  return fs.existsSync(committed) || !fs.existsSync(local) ? committed : local;
};

module.exports = { setupName, copies, linuxNames, macNames, releaseTitle, notesFile };
