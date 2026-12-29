'use strict';
// Write dist/release/Maxwell-Setup-<version>-x64.exe.sha256 for the compiled
// (and, once signing is on, signed) installer, in the "<hash>  <name>" form
// publish-release.cjs and Maxwell's updater check (0.70.0). With --linux, the
// same for the .deb and .tar.gz from tools/build-linux.cjs --package (1.0).
//
// --mac does the macOS disk images from tools/build-mac.cjs --package (1.0): whichever of the
// Apple silicon and Intel images is in dist/release, each built on its own kind of Mac.
//
//   node tools/release-checksum.cjs [version] [--linux | --mac]
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function writeChecksum(dir, name, end = '\r\n') {
  const setup = path.join(dir, name);
  if (!fs.existsSync(setup)) throw Error('No ' + name + ' in ' + dir + '. ' + (name.endsWith('.exe') ? 'Compile Setup first.' : name.endsWith('.dmg') ? 'Run node tools/build-mac.cjs --package first.' : 'Run node tools/build-linux.cjs --package first.'));
  const hash = crypto.createHash('sha256').update(fs.readFileSync(setup)).digest('hex');
  fs.writeFileSync(setup + '.sha256', hash + '  ' + name + end);
  return hash;
}

if (require.main === module) {
  const args = process.argv.slice(2), linux = args.includes('--linux'), mac = args.includes('--mac');
  const version = args.find(a => !a.startsWith('--')) || require('../package.json').version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Give a version such as 0.70.0.');
  const names = require('./release-names.cjs'), dir = path.resolve(__dirname, '..', 'dist', 'release');
  // Linux and macOS files end with a plain newline, as sha256sum -c and shasum -c expect.
  const macs = names.macNames(version).filter(name => fs.existsSync(path.join(dir, name)));
  for (const name of linux ? names.linuxNames(version) : mac ? (macs.length ? macs : [names.macName(version, process.arch)]) : [names.setupName(version)]) console.log(writeChecksum(dir, name, linux || mac ? '\n' : '\r\n') + '  ' + name);
}
module.exports = { writeChecksum };
