'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

// /film opens the converter in dist/tools again after the downloads. Use the
// same reviewed copy for the samples, even on a checkout where only the
// wheel from SETUP.md has been unpacked (1.2). Keep the smoke offline.
async function prepareFFmpeg(dist, digest, preflight) {
  const tools = path.join(dist, 'tools');
  const media = path.join(tools, 'gambit-media');
  const exe = path.join(media, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (!fs.lstatSync(exe, { throwIfNoEntry: false })) {
    const wheel = path.join(dist, 'ffmpeg-wheel');
    const bin = path.join(wheel, 'imageio_ffmpeg/binaries');
    const programs = fs.existsSync(bin) ? fs.readdirSync(bin, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.startsWith('ffmpeg-')) : [];
    if (programs.length !== 1)
      throw Error('web-generate-smoke needs one FFmpeg build. Install imageio-ffmpeg==0.8.2 into dist/ffmpeg-wheel as shown in SETUP.md.');
    const source = path.join(bin, programs[0].name);
    if (path.relative(source, fs.realpathSync(source))) throw Error('The FFmpeg wheel must be in this checkout.');
    const bytes = fs.readFileSync(source);
    if (createHash('sha256').update(bytes).digest('hex') !== digest)
      throw Error('FFmpeg could not be verified. Check the wheel against SETUP.md.');
    for (const dir of [tools, media]) {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir);
      if (!fs.lstatSync(dir).isDirectory()) throw Error('Expected a local directory at ' + dir);
    }
    // Keep the wheel's licenses beside the converter, as in SETUP.md.
    const info = 'imageio_ffmpeg-0.8.2.dist-info';
    if (!fs.existsSync(path.join(media, info)))
      fs.cpSync(path.join(wheel, info), path.join(media, info), {
        recursive: true, force: false, filter: file => !fs.lstatSync(file).isSymbolicLink()
      });
    fs.writeFileSync(exe, bytes, { flag: 'wx', mode: 0o755 });
  }
  // Check an existing installation too, before the first fixture can run it.
  await preflight();
  return exe;
}

module.exports = { prepareFFmpeg };
