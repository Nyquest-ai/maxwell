'use strict';
// Desktop exercise for 0.94: steer a running Claude Code reply from the message box,
// the Board (working, needs you with Allow, done), and Push and open pull request from a
// chat's branch to a local remote. Fake replies only; nothing leaves this PC.
const { app, safeStorage, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { saveScreenshot } = require('./screenshot.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-ui-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-board-'));
app.setPath('userData', profile);
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
const { Host } = require(path.join(src, 'host.cjs'));
const { createWindow } = require(path.join(src, 'window.cjs'));
const cli = require(path.join(src, 'cli.cjs'));
const { STEER_MARK } = require(path.join(src, 'core.cjs'));

// A project in git with a local "remote", so the pull request step can push for real.
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
const repo = path.join(work, 'shop'), remote = path.join(work, 'remote.git');
fs.mkdirSync(repo);
git(work, 'init', '--bare', '--quiet', '-b', 'main', remote);
git(repo, 'init', '--quiet', '-b', 'main');
for (const [k, v] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.com'], ['commit.gpgsign', 'false']]) git(repo, 'config', k, v);
fs.writeFileSync(path.join(repo, 'header.css'), 'h1 { color: black; }\n');
git(repo, 'add', '.'); git(repo, 'commit', '--quiet', '-m', 'first');
git(repo, 'remote', 'add', 'origin', remote);
git(repo, 'push', '--quiet', '-u', 'origin', 'main');

cli.listModels = async ({ id }) => cli.fallbackModels(id).map((item, i) => ({ ...item, isDefault: i === 0 }));
let host, release;
const steers = [];
const gate = new Promise(r => { release = r; });
cli.runCli = async o => {
  if (/Long task/.test(o.prompt)) {
    o.steering.send = async text => { steers.push(text); return true; };
    o.onDelta('Reading the cart code…\n');
    await Promise.race([gate, new Promise(r => o.signal.addEventListener('abort', r))]);
    delete o.steering.send;
    return { text: 'Done, and the header is blue.' };
  }
  if (/Run the tests/.test(o.prompt)) {
    const job = [...host.jobs.values()].find(j => j.controller.signal === o.signal);
    const ok = await host.extensions.approveCommand({ cwd: o.cwd, command: 'npm test', reason: 'Check the change' }, o.signal, { uuid: job.uuid, id: 'codex', request: job.request });
    return { text: 'Tests ran: ' + ok };
  }
  if (/Edit the header/.test(o.prompt)) {
    fs.writeFileSync(path.join(o.cwd, 'header.css'), 'h1 { color: blue; }\n');
    return { text: 'Changed header.css.', activity: { files: ['header.css'], edits: 1 } };
  }
  return { text: 'ok' };
};

async function smoke() {
  host = new Host({ dir: profile, vault: await require(path.join(src, 'vault.cjs')).createVault({ storage: safeStorage, dir: profile }), cli,
    api: { checkApi: async () => ({ models: [] }) }, readMeters: async () => ({}), dialog: { directory: async () => repo, files: async () => [] } });
  await host.scan();
  const win = await createWindow(host, false);
  const web = win.webContents, errors = [];
  web.on('console-message', event => { if (event.level === 'error') { errors.push(event.message); console.log('UI', event.message?.slice(0, 170)); } });
  web.setBackgroundThrottling(false);
  if (process.env.MAXWELL_SHOTS) win.showInactive();
  const run = code => web.executeJavaScript(code);
  const click = (action, arg) => run('document.querySelector(' + JSON.stringify('[data-do="' + action + '"]' + (arg ? '[data-arg="' + arg + '"]' : '')) + ').click()');
  const typeBox = text => run('(()=>{const b=document.querySelector("#message");b.focus();b.value=' + JSON.stringify(text) + ';b.dispatchEvent(new Event("input"));})()');
  const shot = async name => { if (process.env.MAXWELL_SHOTS) { await wait(400); await saveScreenshot(web, path.join(process.env.MAXWELL_SHOTS, name + '.png')); } };
  const until = async (code, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await run('!!(' + code + ')')) return; await wait(50); }
    throw Error('Timed out ' + code + ' ' + await run('document.body.innerText.slice(-600)'));
  };
  const send = async text => {
    await typeBox(text);
    await click('send');
    for (let i = 0; i < 20 && !(await run('state.running||!!document.querySelector("[data-do=confirm]")')); i++) await wait(50);
    if (await run('!!document.querySelector("[data-do=confirm]")')) await click('confirm');
  };
  await until('typeof state!=="undefined"&&state&&document.querySelector("[data-do=send]")');

  // Steer: a running Claude Code reply takes the message; Enter steers instead of queueing.
  await host.command('switch', { id: 'claude' });
  await run('call("view").then(v=>draw(v))');
  await send('Long task: tidy the cart');
  await until('state.running&&document.querySelector("[data-do=steer]")');
  const long = await run('state.chat.uuid');
  await typeBox('Also make the header blue');
  web.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  await until('document.querySelector("#toast")?.textContent.includes("Added to the reply")');
  await until('document.querySelector(".pending-slot .question")?.textContent.includes(' + JSON.stringify(STEER_MARK) + ')');
  assert.deepEqual(steers, ['Also make the header blue']);
  assert.equal(await run('document.querySelector("#message").value'), '');
  await shot('steer');
  console.log('PASS · Enter steers a running Claude Code reply and the message shows under the question');

  // A second chat waits for approval while the first still works.
  await run('invoke("new")');
  await host.command('switch', { id: 'codex' });
  await run('call("view").then(v=>draw(v))');
  await send('Run the tests');
  const ask = await run('state.chat.uuid');
  for (let i = 0; i < 100 && !host.extensions.reviewFor(ask); i++) await wait(50);
  assert.ok(host.extensions.reviewFor(ask), 'the approval is waiting');

  // The Board: Needs you (with the reason and Allow), Working (with Steer…).
  await run('invoke("board")');
  await until('document.querySelector(".board-view #board")');
  await until('document.querySelector(\'.boardCol[data-col="working"] .boardCard[data-uuid="' + long + '"] [data-do=boardSteer]\')');
  await until('document.querySelector(\'.boardCol[data-col="needs"] .boardCard[data-uuid="' + ask + '"]\')');
  assert.match(await run('document.querySelector(\'.boardCard[data-uuid="' + ask + '"] .boardWhy\').textContent'), /Codex wants to run `npm test`/);
  await shot('board');
  await run('document.querySelector(\'.boardCard[data-uuid="' + ask + '"] [data-do=boardAllow]\').click()');
  for (let i = 0; i < 100 && !host.db.threads.find(t => t.uuid === ask).turns.length; i++) await wait(50);
  assert.equal(host.db.threads.find(t => t.uuid === ask).turns.at(-1).answer, 'Tests ran: true');
  console.log('PASS · the Board shows who needs you and why, and Allow answers the approval');

  // Steer from a Board card, then let the long reply finish: it moves to Done with both messages.
  await run('document.querySelector(\'.boardCard[data-uuid="' + long + '"] [data-do=boardSteer]\').click()');
  await until('document.querySelector("#boardSteerText")');
  await run('document.querySelector("#boardSteerText").value="And keep the footer"');
  await click('boardSteerSend');
  await until('document.querySelector(".board-view #board")');
  assert.deepEqual(steers, ['Also make the header blue', 'And keep the footer']);
  release();
  await until('document.querySelector(\'.boardCol[data-col="done"] .boardCard[data-uuid="' + long + '"]\')');
  const q = host.db.threads.find(t => t.uuid === long).turns.at(-1).question;
  assert.equal(q, 'Long task: tidy the cart\n\n' + STEER_MARK + '\nAlso make the header blue\n\n' + STEER_MARK + '\nAnd keep the footer');
  await click('dismiss');
  await until('!document.querySelector("#popup[open]")');
  console.log('PASS · steering from a Board card, and the finished reply moves to Done with every message kept');

  // Pull request: a branch chat edits, then Push and open pull request pushes only the branch.
  await run('invoke("new")');
  await host.command('switch', { id: 'claude' });
  await host.command('folder');
  await run('call("view").then(v=>draw(v))');
  await until('!!state.chat.folder');
  const r = await run('call("branchCreate",{uuid:state.chat.uuid}).then(r=>{draw(r.view);return r.worktree.branch;})');
  await send('Edit the header');
  await until('!state.running&&state.chat.turns.length===1');
  await run('invoke("board")');
  await until('document.querySelector(\'.boardCol[data-col="review"] [data-do=boardBranch]\')');
  await click('boardBranch', await run('state.chat.uuid'));
  await until('document.querySelector("[data-do=branchPr]")');
  await click('branchPr');
  await until('document.querySelector("#prTitle")');
  assert.match(await run('document.querySelector(".dlgbody").textContent'), /not on GitHub/);
  await shot('pull-request');
  await click('branchPrSend');
  await until('/Branch pushed/.test(document.querySelector("#popup h2")?.textContent)');
  assert.equal(git(remote, 'log', '--format=%s', '-1', r), 'Maxwell: Edit the header');
  assert.equal(git(remote, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'), 'main is unchanged');
  assert.equal(fs.readFileSync(path.join(repo, 'header.css'), 'utf8'), 'h1 { color: black; }\n', 'the checkout is untouched');
  assert.ok(host.db.threads.find(t => t.worktree?.branch === r).worktree.pr, 'the push is remembered');
  console.log('PASS · Push and open pull request commits and pushes only the branch');

  assert.deepEqual(errors, []);
  console.log('PASS · no renderer errors');
  void dialog;
  win.close();
}
app.whenReady().then(smoke).then(() => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* the smoke runner removes its temp folder */ } app.exit(0); }).catch(e => { console.error(e); app.exit(1); });
