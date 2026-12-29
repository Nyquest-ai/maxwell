'use strict';
// Publish dist/release/Maxwell-Setup-<version>-x64.exe and its .sha256 file as
// the GitHub Release for tag v<version>. Push the tag first. The Linux .deb and
// .tar.gz, and the macOS .dmg (1.0) go up too when they are in dist/release, each with its .sha256.
//
//   node tools/publish-release.cjs [version]
//
// Uses GH_TOKEN or GITHUB_TOKEN when set, otherwise the github.com credential
// that git already uses on this PC. The token is never printed.
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const version = process.argv[2] || require('../package.json').version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Give a version such as 0.19.0.');
const repo = /github\.com[/:]([^/]+\/[^/.]+?)(?:\.git)?$/.exec(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim())?.[1];
if (!repo) throw Error('origin is not a GitHub repository.');
const tag = 'v' + version;
const dir = path.join(root, 'dist', 'release');
// Older copies only recognise their own Setup name, so the release also
// carries the same installer under every earlier name, each with its own
// checksum file: Nyquest Maxwell 0.48.0 to 0.62.0 look for Nyquest-Maxwell-Setup,
// Gambit 0.47.0 and earlier for Gambit-Setup. See release-names.cjs.
const names = require('./release-names.cjs');
const setup = path.join(dir, names.setupName(version));
const legacies = names.copies(version);
const sum = setup + '.sha256';
const notes = names.notesFile(root, version);
for (const file of [setup, sum, notes]) if (!fs.existsSync(file)) throw Error('Missing ' + path.relative(root, file));

// Each checksum file must describe the file being uploaded.
function checked(file) {
  const expected = /^([0-9a-f]{64})\s+(\S+)/i.exec(fs.readFileSync(file + '.sha256', 'utf8').trim());
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (!expected || expected[1].toLowerCase() !== hash || expected[2] !== path.basename(file)) throw Error('The .sha256 file does not match ' + path.basename(file) + '.');
  return hash;
}
const actual = checked(setup);
// Linux packages: both or neither.
const linuxFound = names.linuxNames(version).map(name => path.join(dir, name)).filter(file => fs.existsSync(file));
if (linuxFound.length === 1) throw Error('Only ' + path.basename(linuxFound[0]) + ' is in dist/release. Build both Linux packages.');
// The macOS disk image, when there is one; checked and uploaded like the Linux packages.
const linux = [...linuxFound, ...names.macNames(version).map(name => path.join(dir, name)).filter(file => fs.existsSync(file))];
const linuxHashes = new Map(linux.map(file => {
  if (!fs.existsSync(file + '.sha256')) throw Error('Missing ' + path.relative(root, file + '.sha256') + '. Run node tools/release-checksum.cjs ' + (file.endsWith('.dmg') ? '--mac' : '--linux') + '.');
  return [path.basename(file), checked(file)];
}));
// The tag on GitHub must be this commit, and this copy must be up to date.
require('./release-guard.cjs').check(version, { stage: 'publish' });

function token() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const N = String.fromCharCode(10);
  const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https' + N + 'host=github.com' + N + N, encoding: 'utf8' });
  const value = /^password=(.*)$/m.exec(out)?.[1];
  if (!value) throw Error('No GitHub credential is available. Set GH_TOKEN.');
  return value;
}

(async () => {
  const headers = { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'gambit-release' };
  const api = 'https://api.github.com/repos/' + repo;
  let res = await fetch(api + '/releases/tags/' + tag, { headers });
  let release = res.ok ? await res.json() : null;
  if (!release) {
    res = await fetch(api + '/releases', { method: 'POST', headers,
      body: JSON.stringify({ tag_name: tag, name: names.releaseTitle(version), body: fs.readFileSync(notes, 'utf8'), draft: false, prerelease: false }) });
    if (!res.ok) throw Error('GitHub refused to create the release (' + res.status + ').');
    release = await res.json();
    console.log('Created release', tag);
  } else console.log('Release', tag, 'already exists');
  // Never mix installers: a Setup already published, for example by the other PC
  // or the release workflow, must be this exact file.
  for (const [file, hash] of [[setup, actual], ...linux.map(f => [f, linuxHashes.get(path.basename(f))])]) {
    const published = release.assets?.find(a => a.name === path.basename(file));
    if (published && (published.size !== fs.statSync(file).size || (published.digest && published.digest !== 'sha256:' + hash)))
      throw Error(path.basename(file) + ' is already published as a different build. Delete that release first or publish a new version.');
  }
  const uploads = [[path.basename(setup), () => fs.readFileSync(setup)], [path.basename(sum), () => fs.readFileSync(sum)],
    ...legacies.flatMap(legacy => [[legacy, () => fs.readFileSync(setup)], [legacy + '.sha256', () => Buffer.from(actual + '  ' + legacy + '\n')]]),
    ...linux.flatMap(file => [[path.basename(file), () => fs.readFileSync(file)], [path.basename(file) + '.sha256', () => fs.readFileSync(file + '.sha256')]])];
  if (!linuxFound.length) console.log('No Linux packages in dist/release.');
  if (linux.length === linuxFound.length) console.log('No macOS disk image in dist/release.');
  for (const [name, body] of uploads) {
    if (release.assets?.some(a => a.name === name)) { console.log('Already attached', name); continue; }
    const url = release.upload_url.replace(/\{.*$/, '') + '?name=' + encodeURIComponent(name);
    const up = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: body() });
    if (!up.ok) throw Error('Upload failed for ' + name + ' (' + up.status + ').');
    console.log('Attached', name, (await up.json()).size, 'bytes');
  }
  const latest = await (await fetch(api + '/releases/latest', { headers })).json();
  console.log('Latest release:', latest.tag_name, '·', (latest.assets || []).map(a => a.name).join(', '));
  console.log(release.html_url);
})().catch(error => { console.error(error.message); process.exit(1); });
