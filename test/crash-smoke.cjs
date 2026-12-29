'use strict';
// 0.96: never lose work. Start Maxwell, begin a reply, type a draft in another chat, then
// kill the whole process tree as a crash or power cut would, and open the same profile
// again. The reply written so far, the question, the draft and the open tabs come back.
// Fake replies only; nothing leaves this PC.
//
// Run with no --phase, this process is the controller: it starts the "run" phase,
// kills it once it says READY, then starts the "check" phase on the same profile.
const { app, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const archive = process.argv.includes('--archive');
const phase = (process.argv.find(a => a.startsWith('--phase=')) || '').slice(8);
const profileArg = (process.argv.find(a => a.startsWith('--profile=')) || '').slice(10);
const QUESTION = 'Long task: fix the cart total';
const WRITTEN = 'Step 1: reading the cart code.\nStep 2: the total skips the discount.';
const DRAFT = 'Remember to check the footer too';

// The whole tree ends at once: taskkill /t on Windows, the process group on Linux and macOS.
const platform = require(path.join(__dirname, '..', 'src', 'platform.cjs'));
function child(name, profile, onLine) {
  return new Promise(resolve => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(process.execPath, [__filename, '--phase=' + name, '--profile=' + profile, ...(archive ? ['--archive'] : [])],
      { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...platform.group() });
    let buffer = '';
    const read = chunk => {
      process.stdout.write(chunk);
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1); onLine?.(line, p); }
    };
    p.stdout.on('data', read);
    p.stderr.on('data', chunk => process.stderr.write(chunk));
    const timer = setTimeout(() => { console.log('timed out: ' + name); platform.stopTree(p, { sync: true }); }, 120_000);
    p.on('close', code => { clearTimeout(timer); resolve(code); });
  });
}

async function controller() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-crash-'));
  let ready = false;
  const runCode = await child('run', profile, (line, p) => {
    if (line === 'READY' && !ready) {
      ready = true;
      // A crash: the main process, the window and every helper end at once, with no cleanup.
      platform.stopTree(p, { sync: true });
    }
  });
  assert.ok(ready, 'The run phase never got ready (exit ' + runCode + ')');
  console.log('Killed Maxwell mid-reply (exit ' + runCode + ').');
  const checkCode = await child('check', profile);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  assert.equal(checkCode, 0, 'The check phase failed');
  console.log('PASS crash-smoke');
}

async function maxwell(profile, runCli) {
  app.setPath('userData', profile);
  const src = archive ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
  const { Host } = require(path.join(src, 'host.cjs'));
  const { createWindow } = require(path.join(src, 'window.cjs'));
  const cli = require(path.join(src, 'cli.cjs'));
  cli.listModels = async ({ id }) => cli.fallbackModels(id).map((item, i) => ({ ...item, isDefault: i === 0 }));
  cli.runCli = runCli;
  const host = new Host({ dir: profile, vault: await require(path.join(src, 'vault.cjs')).createVault({ storage: safeStorage, dir: profile, localState: path.join(profile, 'Local State') }), cli,
    api: { checkApi: async () => ({ models: [] }) }, readMeters: async () => ({}), dialog: { directory: async () => '', files: async () => [] } });
  await host.scan();
  const win = await createWindow(host, false);
  const web = win.webContents;
  web.setBackgroundThrottling(false);
  const run = code => web.executeJavaScript(code);
  const until = async (code, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await run('!!(' + code + ')')) return; await wait(50); }
    throw Error('Timed out ' + code + ' ' + await run('document.body.innerText.slice(-600)'));
  };
  await until('typeof state!=="undefined"&&state&&document.querySelector("[data-do=send]")');
  return { host, web, run, until };
}

async function runPhase() {
  const m = await maxwell(profileArg, async o => {
    if (/Long task/.test(o.prompt)) {
      o.onDelta(WRITTEN);
      await new Promise(r => o.signal.addEventListener('abort', r));
      return { text: 'never' };
    }
    return { text: 'ok' };
  });
  const { host, run, until } = m;
  const typeBox = text => run('(()=>{const b=document.querySelector("#message");b.focus();b.value=' + JSON.stringify(text) + ';b.dispatchEvent(new Event("input"));})()');
  // Chat 1: a draft, saved as you type.
  await run('invoke("new")');
  await until('state.chat.turns.length===0');
  const drafted = await run('state.chat.uuid');
  await typeBox(DRAFT);
  for (let i = 0; i < 100 && host.db.threads.find(t => t.uuid === drafted)?.draft !== DRAFT; i++) await wait(50);
  assert.equal(host.db.threads.find(t => t.uuid === drafted).draft, DRAFT, 'the draft reached the profile');
  // Chat 2: a reply that is still writing.
  await run('invoke("new")');
  await until('state.chat.uuid!==' + JSON.stringify(drafted));
  const replying = await run('state.chat.uuid');
  await typeBox(QUESTION);
  await run('document.querySelector("[data-do=send]").click()');
  for (let i = 0; i < 20 && !(await run('state.running||!!document.querySelector("[data-do=confirm]")')); i++) await wait(50);
  if (await run('!!document.querySelector("[data-do=confirm]")')) await run('document.querySelector("[data-do=confirm]").click()');
  for (let i = 0; i < 200 && !host.db.threads.find(t => t.uuid === replying)?.pending?.partial; i++) await wait(25);
  assert.equal(host.db.threads.find(t => t.uuid === replying).pending.partial, WRITTEN, 'the text so far reached the profile');
  await until('openTabs.includes(' + JSON.stringify(drafted) + ')&&openTabs.includes(' + JSON.stringify(replying) + ')');
  for (let i = 0; i < 100 && !(host.db.openTabs?.includes(drafted) && host.db.openTabs?.includes(replying)); i++) await wait(25);
  fs.writeFileSync(path.join(profileArg, 'crash-ids.json'), JSON.stringify({ drafted, replying }));
  console.log('Reply running, draft typed, two tabs open.');
  console.log('READY');
  await new Promise(() => {});
}

async function checkPhase() {
  const { drafted, replying } = JSON.parse(fs.readFileSync(path.join(profileArg, 'crash-ids.json'), 'utf8'));
  const { host, run, until } = await maxwell(profileArg, async () => ({ text: 'ok' }));
  const r = host.db.threads.find(t => t.uuid === replying), d = host.db.threads.find(t => t.uuid === drafted);
  assert.ok(r && d, 'both chats came back');
  assert.equal(r.pending, undefined);
  assert.match(r.failure, /^Maxwell closed before the reply finished/);
  assert.equal(r.partial?.text, WRITTEN, 'the reply written so far came back');
  assert.equal(r.draft, QUESTION, 'the question is back in its message box');
  assert.equal(d.draft, DRAFT, 'the other chat kept its draft');
  console.log('PASS · the profile kept the reply so far, the question and the draft');
  // The window: both tabs, the reply so far under the failure, and each draft in its box.
  await until('openTabs.includes(' + JSON.stringify(drafted) + ')&&openTabs.includes(' + JSON.stringify(replying) + ')');
  console.log('PASS · both tabs are open again');
  await run('invoke("open",' + JSON.stringify(replying) + ')');
  await until('state.chat.uuid===' + JSON.stringify(replying) + '&&document.querySelector("details.notice.partial pre")');
  assert.equal(await run('document.querySelector("details.notice.partial pre").textContent'), WRITTEN);
  assert.match(await run('document.querySelector("details.notice.partial summary").textContent'), /What Codex had written before it ended/);
  assert.equal(await run('document.querySelector("#message").value'), QUESTION);
  await run('invoke("open",' + JSON.stringify(drafted) + ')');
  await until('state.chat.uuid===' + JSON.stringify(drafted));
  assert.equal(await run('document.querySelector("#message").value'), DRAFT);
  console.log('PASS · the window shows the reply so far, the question and the draft');
  host.stopAll();
}

app.whenReady().then(async () => {
  try {
    if (!phase) await controller();
    else if (phase === 'run') await runPhase();
    else await checkPhase();
    app.exit(0);
  } catch (error) {
    console.error('FAIL ' + (phase || 'controller') + ': ' + (error.stack || error.message));
    app.exit(1);
  }
});
