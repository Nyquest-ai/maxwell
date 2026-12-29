'use strict';
// The profile key (0.76). Electron 45 deprecates safeStorage's synchronous
// encryptString and decryptString, and Electron 46 removes them, while every
// profile save in storage.cjs is synchronous. So Maxwell keeps one random
// 256-bit key, wrapped with safeStorage's asynchronous API (Windows DPAPI, the
// same protection as before), unlocks it once at startup, and encrypts the
// profile with AES-256-GCM using that key, synchronously. Chromium protects its
// own data the same way.
//
// The first start of 0.76 converts each profile file written by earlier
// versions. It first copies every one, untouched, into "Profile before 0.76",
// so going back to an older Maxwell only needs those files copied back.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAGIC = Buffer.from('MXV1');
const KEY_FILE = 'profile.key';
const BEFORE = 'Profile before 0.76';
const UNAVAILABLE = 'Windows encryption is unavailable. Maxwell needs the local Windows user profile.';
// Linux port: Electron's Linux fallback ("basic_text") encrypts with a fixed, published
// password, so Maxwell refuses it and asks for a keyring instead.
const NO_KEYRING = 'Maxwell needs your desktop keyring (GNOME Keyring, KWallet or another Secret Service) to protect your keys and chats. Sign in to a desktop session with one running, then open Maxwell again.';
const NO_KEYCHAIN = 'The macOS Keychain is unavailable. Maxwell needs it to protect your keys and chats.';
const unavailable = p => (p === 'win32' ? UNAVAILABLE : p === 'darwin' ? NO_KEYCHAIN : NO_KEYRING);

const isCurrent = bytes => Buffer.isBuffer(bytes) && bytes.length >= MAGIC.length + 28 && bytes.subarray(0, MAGIC.length).equals(MAGIC);

function seal(key, text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}
function open(key, bytes) {
  const iv = bytes.subarray(4, 16), tag = bytes.subarray(16, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]).toString('utf8');
}

function writeAtomic(file, bytes) {
  const tmp = file + '.tmp-' + crypto.randomUUID();
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx', flush: true, mode: 0o600 });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

// The key file and its copy; a damaged key file falls back to the copy. A key
// that cannot be unlocked is an error: making a new one would lose the profile.
async function unlock(storage, dir, { localState = '', wait = 15_000 } = {}) {
  const file = path.join(dir, KEY_FILE), copy = file + '.bak';
  const present = [file, copy].filter(f => fs.existsSync(f));
  for (const f of present) {
    try {
      const { result, shouldReEncrypt } = await storage.decryptStringAsync(fs.readFileSync(f));
      const key = Buffer.from(result, 'base64');
      if (key.length !== 32) throw Error('bad key');
      if (shouldReEncrypt || f !== file || !fs.existsSync(copy)) await store(storage, dir, key);
      return key;
    } catch { /* Try the copy. */ }
  }
  if (present.length) throw Error('Maxwell could not unlock its profile key with this Windows account. Your profile has not been changed.');
  const key = crypto.randomBytes(32);
  await store(storage, dir, key);
  // safeStorage wraps the key with Chromium's own key, which Chromium writes to
  // "Local State" about 10 seconds later. Killed before then, a new profile could
  // never be unlocked again (found by crash-smoke, 0.96). On the first start of a
  // new profile, wait for that write before anything is saved with the key.
  if (localState) await persisted(localState, wait);
  return key;
}
async function persisted(file, wait, step = 100) {
  const has = () => { try { return /"os_crypt"\s*:\s*\{[^}]*"encrypted_key"/.test(fs.readFileSync(file, 'utf8')); } catch { return false; } };
  for (const end = Date.now() + wait; !has() && Date.now() < end;) await new Promise(r => setTimeout(r, step));
  return has();
}
async function store(storage, dir, key) {
  const wrapped = await storage.encryptStringAsync(key.toString('base64'));
  writeAtomic(path.join(dir, KEY_FILE), wrapped);
  writeAtomic(path.join(dir, KEY_FILE + '.bak'), wrapped);
}

// Profile files: the index, its three backups, and each chat with its backup.
function profileFiles(dir) {
  const files = ['relay-v1.bin', 'relay-v1.bin.bak1', 'relay-v1.bin.bak2', 'relay-v1.bin.bak3'].map(n => path.join(dir, n));
  const threads = path.join(dir, 'threads');
  try {
    for (const entry of fs.readdirSync(threads, { withFileTypes: true })) {
      if (entry.isFile() && /^[a-f0-9-]{36}\.bin(?:\.bak)?$/i.test(entry.name)) files.push(path.join(threads, entry.name));
    }
  } catch { /* No chats yet. */ }
  return files.filter(f => fs.lstatSync(f, { throwIfNoEntry: false })?.isFile());
}

// Converts files written by earlier versions. Each original is copied first;
// a file that cannot be read is left as it is for storage.cjs's own recovery.
async function migrate(storage, dir, key) {
  const legacy = profileFiles(dir).filter(f => !isCurrent(fs.readFileSync(f)));
  if (!legacy.length) return { converted: 0, failed: 0 };
  const before = path.join(dir, BEFORE);
  for (const f of legacy) {
    const target = path.join(before, path.relative(dir, f));
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(f, target, fs.constants.COPYFILE_EXCL);
  }
  let converted = 0, failed = 0;
  for (const f of legacy) {
    try {
      const { result } = await storage.decryptStringAsync(fs.readFileSync(f));
      writeAtomic(f, seal(key, result));
      converted++;
    } catch { failed++; }
  }
  return { converted, failed };
}

// The vault storage.cjs and host.cjs use: synchronous, as before.
async function createVault({ storage, dir, localState = '', platform = process.platform }) {
  const available = typeof storage.isAsyncEncryptionAvailable === 'function' ? await storage.isAsyncEncryptionAvailable() : storage.isEncryptionAvailable();
  if (!available) throw Error(unavailable(platform));
  if (platform === 'linux' && typeof storage.getSelectedStorageBackend === 'function' && ['basic_text', 'unknown'].includes(storage.getSelectedStorageBackend())) throw Error(NO_KEYRING);
  fs.mkdirSync(dir, { recursive: true });
  const key = await unlock(storage, dir, { localState });
  const migrated = await migrate(storage, dir, key);
  return {
    migrated,
    isEncryptionAvailable: () => true,
    encryptString: text => seal(key, text),
    decryptString(bytes) {
      if (isCurrent(bytes)) return open(key, bytes);
      // A file migration could not convert: read it the old way while Electron still can.
      if (typeof storage.decryptString === 'function') return storage.decryptString(bytes);
      throw Error('This profile file is in an older format Maxwell can no longer read.');
    }
  };
}

// The untouched copies made by the 0.76 conversion. They keep chats and keys
// that were deleted later, so Settings → Diagnostics can remove them (0.80).
function oldCopies(dir) {
  const root = path.join(dir, BEFORE);
  const stat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return null;
  let files = 0, bytes = 0;
  const walk = folder => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) { files++; bytes += fs.statSync(full).size; }
    }
  };
  walk(root);
  return { files, bytes };
}
function removeOldCopies(dir) {
  const root = path.join(dir, BEFORE);
  const stat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('The old profile copies are not a plain folder. Nothing was removed.');
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  return true;
}

module.exports = { createVault, unlock, persisted, isCurrent, profileFiles, oldCopies, removeOldCopies, MAGIC, KEY_FILE, BEFORE };
