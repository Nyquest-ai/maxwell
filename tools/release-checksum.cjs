'use strict';
// Write dist/release/Maxwell-Setup-<version>-x64.exe.sha256 for the compiled
// (and, once signing is on, signed) installer, in the "<hash>  <name>" form
// publish-release.cjs and Maxwell's updater check (0.70.0). With --linux, the
// same for the .deb and .tar.gz from tools/build-linux.cjs --package (0.100).
//
//   node tools/release-checksum.cjs [version] [--linux]
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function writeChecksum(dir, name, end = '\r\n') {
  const setup = path.join(dir, name);
  if (!fs.existsSync(setup)) throw Error('No ' + name + ' in ' + dir + '. ' + (name.endsWith('.exe') ? 'Compile Setup first.' : 'Run node tools/build-linux.cjs --package first.'));
  const hash = crypto.createHash('sha256').update(fs.readFileSync(setup)).digest('hex');
  fs.writeFileSync(setup + '.sha256', hash + '  ' + name + end);
  return hash;
}

if (require.main === module) {
  const args = process.argv.slice(2), linux = args.includes('--linux');
  const version = args.find(a => a !== '--linux') || require('../package.json').version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Give a version such as 0.70.0.');
  const names = require('./release-names.cjs'), dir = path.resolve(__dirname, '..', 'dist', 'release');
  // Linux files end with a plain newline, as sha256sum -c expects.
  for (const name of linux ? names.linuxNames(version) : [names.setupName(version)]) console.log(writeChecksum(dir, name, linux ? '\n' : '\r\n') + '  ' + name);
}
module.exports = { writeChecksum };
