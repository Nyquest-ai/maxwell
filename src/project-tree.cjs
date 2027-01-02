'use strict';
// Project files (1.2). The renderer names a chat and relative entries only.
// Resolve each component again after native dialogs, since both the active
// chat and the contents of its folder can change while a dialog is open.
const fs = require('node:fs');
const path = require('node:path');
const { current } = require('./core.cjs');
const { SECRET } = require('./project-tools.cjs');
const { folderKey } = require('./platform.cjs');

function valid(name) {
  return typeof name === 'string' && !!name && !/[\\/:<>"|?*\x00-\x1f]/.test(name) &&
    !/[. ]$/.test(name) && !/^(?:\.git|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) &&
    !/\.asar$/i.test(name) && !SECRET.test(name);
}

// Windows and macOS ignore case, so a saved folder such as c:\work\app and the
// real path C:\Work\app are the same place and not a link (1.2).
const same = (a, b, p) => folderKey(a, p) === folderKey(b, p);

function target(host, data, relative, directory) {
  const chat = current(host.db);
  if (!chat.folder || chat.uuid !== data.uuid || typeof data.folder !== 'string' || !same(chat.folder, data.folder))
    throw Error('Open Project files again for this chat.');
  const root = path.resolve(chat.folder);
  if (!path.isAbsolute(chat.folder) || root === path.parse(root).root ||
      !same(fs.realpathSync.native(root), root)) throw Error('Choose a local project folder without links.');
  let file = root;
  if (typeof relative !== 'string' || relative.length > 2048) throw Error('Invalid project path.');
  for (const name of relative ? relative.split('/') : []) {
    if (!valid(name)) throw Error('That name is unavailable in Project files.');
    file = path.join(file, name);
    if (fs.lstatSync(file).isSymbolicLink() || !same(fs.realpathSync.native(file), file))
      throw Error('Links are unavailable in Project files.');
  }
  const stat = fs.statSync(file);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw Error('Refresh Project files and try again.');
  return file;
}

async function projectTree(host, op, data, actions) {
  const entry = () => target(host, data, data.path, op !== 'treePreview' && op !== 'treeTrash');
  const file = entry();
  if (op === 'treeList') {
    const rows = await fs.promises.readdir(file, { withFileTypes:true });
    return rows.filter(e => valid(e.name) && (e.isDirectory() || e.isFile()))
      .map(e => ({ name:e.name, directory:e.isDirectory() }))
      .sort((a,b) => b.directory - a.directory || a.name.localeCompare(b.name, undefined, {numeric:true}));
  }
  if (op === 'treePreview') return actions.preview([file]);
  function idle() {
    if (host.active || host.lock || host.jobs?.size || host.swarming)
      throw Error('Wait for replies to finish before changing files.');
  }
  idle();
  if (op === 'treeTrash') {
    const before = fs.statSync(file);
    if (!await actions.confirm('Move this file to the trash?', file, 'Move to trash')) return false;
    idle();
    const after = fs.statSync(entry());
    if (before.ino !== after.ino || before.ctimeMs !== after.ctimeMs) throw Error('The file changed. Refresh and try again.');
    await actions.trash(file);
    return true;
  }
  if (op !== 'treePaste') throw Error('Unknown file action.');
  const source = data.source ? target(host, data, data.source, false) : null;
  const name = source ? path.basename(source) : data.name;
  if (!valid(name) || (!source && (!(data.bytes instanceof Uint8Array) || data.bytes.length > 32*1024*1024)))
    throw Error('Choose a regular file up to 32 MB with a supported name.');
  const dest = path.join(file, name);
  if (!await actions.confirm('Copy this file into the project?', dest, 'Copy file')) return false;
  idle();
  entry();
  try {
    // Exclusive creation also rejects a dangling link at the destination.
    if (source) await fs.promises.copyFile(target(host, data, data.source, false), dest, fs.constants.COPYFILE_EXCL);
    else await fs.promises.writeFile(dest, data.bytes, {flag:'wx'});
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('A file with that name already exists. Nothing was replaced.');
    throw e;
  }
  return true;
}

module.exports = { projectTree, same };
