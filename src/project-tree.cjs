'use strict';
// Project files (1.2). The renderer names a chat and relative entries only.
// Resolve each component again after native dialogs, since both the active
// chat and the contents of its folder can change while a dialog is open.
const fs = require('node:fs');
const path = require('node:path');
const { current } = require('./core.cjs');
const { SECRET } = require('./project-tools.cjs');
const { folderKey, within } = require('./platform.cjs');
const { component, verifySource } = require('./projects.cjs');
const { refusal } = require('./folders.cjs');
const { checkDrive, credentialName } = require('./file-reader.cjs');

function privateName(name) {
  return /^(?:\.git(?:\.|$)|\.(?:ssh|aws|gnupg|codex|claude|gemini|nyquest)$)|\.asar$/i.test(name) ||
    SECRET.test(name) || credentialName(name);
}

function valid(name) {
  try { component(name, { created:true }); } catch { return false; }
  return !privateName(name);
}

// Windows and macOS ignore case, so a saved folder such as c:\work\app and the
// real path C:\Work\app are the same place and not a link (1.2).
const same = (a, b, p) => folderKey(a, p) === folderKey(b, p);

function activeFolder(host, data) {
  const chat = current(host.db), folder = host.workFolder(chat);
  if (!folder || chat.uuid !== data.uuid || typeof data.folder !== 'string' || !same(folder, data.folder))
    throw Error('Open Project files again for this chat.');
  if (!path.isAbsolute(folder) || /^[\\/]{2}/.test(folder) || folder.split(/[\\/]/).some(privateName))
    throw Error('Choose a local project folder outside protected folders.');
  return folder;
}

async function openTree(host, data) {
  const folder = activeFolder(host, data);
  // Maxwell keeps branch checkouts in its own protected profile. Only the
  // active checkout (or its project subfolder) can be browsed there (1.2).
  const branch = current(host.db).worktree?.path;
  const managed = host.dir && branch && same(path.dirname(path.resolve(branch)), path.join(host.dir, 'worktrees')) &&
    within(branch, folder);
  // Check policy before touching the disk. verifySource checks existence and
  // each parent for redirects, including parents above the project folder.
  const blocked = dir => !managed && ((host.dir && within(host.dir, dir)) || refusal(dir, {exists:()=>true}));
  if (blocked(folder)) throw Error('Choose a local project folder outside protected folders.');
  if (process.platform === 'win32') {
    // A drive letter can be reassigned while the user considers a copy or deletion.
    await checkDrive(path.parse(path.resolve(folder)).root, new Map());
    activeFolder(host, data);
  }
  return {root:verifySource(folder), blocked};
}

function target({root, blocked}, relative, directory) {
  let file = root;
  if (typeof relative !== 'string' || relative.length > 2048) throw Error('Invalid project path.');
  for (const name of relative ? relative.split('/') : []) {
    if (!valid(name)) throw Error('That name is unavailable in Project files.');
    file = path.join(file, name);
    if (blocked(file)) throw Error('This folder is protected.');
    if (fs.lstatSync(file).isSymbolicLink() || !same(fs.realpathSync.native(file), file))
      throw Error('Links are unavailable in Project files.');
  }
  const stat = fs.lstatSync(file, {bigint:true});
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw Error('Refresh Project files and try again.');
  if (!directory && stat.nlink !== 1n) throw Error('Links are unavailable in Project files.');
  return {file, stat};
}

async function list(tree, folder) {
  const rows = [];
  for await (const entry of await fs.promises.opendir(folder)) {
    if (!valid(entry.name) || (!entry.isDirectory() && !entry.isFile())) continue;
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (tree.blocked(file)) continue;
    } else {
      // Dirent cannot distinguish a hard link from an ordinary file.
      try {
        const stat = await fs.promises.lstat(file);
        if (!stat.isFile() || stat.nlink !== 1) continue;
      } catch { continue; } // A file may disappear while the folder is open.
    }
    rows.push({name:entry.name, directory:entry.isDirectory()});
  }
  return rows.sort((a,b) => b.directory - a.directory || a.name.localeCompare(b.name, undefined, {numeric:true}));
}

function unchanged(before, after) {
  if (before.dev !== after.dev || before.ino !== after.ino ||
      (before.isFile() && (before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs || before.size !== after.size)))
    throw Error('The file or folder changed. Refresh and try again.');
}

async function projectTree(host, op, data, actions) {
  const tree = await openTree(host, data);
  const directory = op === 'treeList' || op === 'treePaste';
  const {file, stat} = target(tree, data.path, directory);
  if (op === 'treeList') {
    const rows = await list(tree, file);
    activeFolder(host, data);
    return rows;
  }
  if (op === 'treePreview') return actions.preview([file]);
  function idle() {
    if (host.active || host.lock || host.jobs?.size || host.swarming)
      throw Error('Wait for replies to finish before changing files.');
  }
  idle();
  if (op === 'treeTrash') {
    if (!await actions.confirm('Move this file to the trash?', file, 'Move to trash')) return false;
    const again = await openTree(host, data);
    idle();
    unchanged(stat, target(again, data.path, false).stat);
    await actions.trash(file);
    return true;
  }
  if (op !== 'treePaste') throw Error('Unknown file action.');
  const source = data.source ? target(tree, data.source, false) : null;
  const name = source ? path.basename(source.file) : data.name;
  if (!valid(name) || (!source && (!(data.bytes instanceof Uint8Array) || data.bytes.length > 32*1024*1024)))
    throw Error('Choose a regular file up to 32 MB with a supported name.');
  const dest = path.join(file, name);
  if (tree.blocked(dest)) throw Error('This folder is protected.');
  if (!await actions.confirm('Copy this file into the project?', dest, 'Copy file')) return false;
  const again = await openTree(host, data);
  idle();
  unchanged(stat, target(again, data.path, true).stat);
  if (source) unchanged(source.stat, target(again, data.source, false).stat);
  try {
    // Exclusive creation also rejects a dangling link at the destination.
    if (source) await fs.promises.copyFile(source.file, dest, fs.constants.COPYFILE_EXCL);
    else await fs.promises.writeFile(dest, data.bytes, {flag:'wx'});
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('A file with that name already exists. Nothing was replaced.');
    throw e;
  }
  return true;
}

module.exports = { projectTree, same };
