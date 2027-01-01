'use strict';
// Desktop exercise for 0.95: instruction files side by side (edit, show beside, copy,
// save, unsaved-edits warning, a file changed on disk), and memory across assistants:
// Codex proposes a note through Maxwell's tool bridge, the user allows it on the card,
// and it lands in MAXWELL.md, approved. Fake replies only; nothing leaves this PC.
const { app, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { saveScreenshot } = require('./screenshot.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-ui-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-context-'));
app.setPath('userData', profile);
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
const { Host } = require(path.join(src, 'host.cjs'));
const { createWindow } = require(path.join(src, 'window.cjs'));
const cli = require(path.join(src, 'cli.cjs'));

const project = path.join(work, 'shop');
fs.mkdirSync(project);
fs.writeFileSync(path.join(project, 'AGENTS.md'), 'Run npm test before committing.\r\n');
fs.writeFileSync(path.join(project, 'CLAUDE.md'), 'Use British spelling.\n');

// Call a Maxwell tool the way a CLI's MCP client does, over the reply's bridge.
function bridgeCall(bridge, method, extra = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(bridge.pipe);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => { buffer += chunk; const i = buffer.indexOf('\n'); if (i >= 0) { socket.end(); resolve(JSON.parse(buffer.slice(0, i))); } });
    socket.on('error', reject);
    socket.write(JSON.stringify({ id: 1, key: bridge.server.env.GAMBIT_BRIDGE_KEY, method, ...extra }) + '\n');
  });
}

cli.listModels = async ({ id }) => cli.fallbackModels(id).map((item, i) => ({ ...item, isDefault: i === 0 }));
const seen = {};
cli.runCli = async o => {
  if (/Remember/.test(o.prompt)) {
    seen.tools = (await bridgeCall(o.bridge, 'list')).tools.map(t => t.name);
    const r = await bridgeCall(o.bridge, 'call', { name: 'gambit_memory_remember', arguments: { text: 'The user prefers short answers.', scope: 'everywhere', reason: 'They said so twice' } });
    const again = await bridgeCall(o.bridge, 'call', { name: 'gambit_memory_read', arguments: {} });
    return { text: r.text + '\n' + again.text };
  }
  return { text: 'ok' };
};

async function smoke() {
  const host = new Host({ dir: profile, vault: await require(path.join(src, 'vault.cjs')).createVault({ storage: safeStorage, dir: profile }), cli,
    api: { checkApi: async () => ({ models: [] }) }, readMeters: async () => ({}), dialog: { directory: async () => project, files: async () => [] } });
  await host.scan();
  host.db.prefs.projectRoot = work;
  const win = await createWindow(host, false);
  const web = win.webContents, errors = [];
  web.on('console-message', event => { if (event.level === 'error') { errors.push(event.message); console.log('UI', event.message?.slice(0, 170)); } });
  web.setBackgroundThrottling(false);
  if (process.env.MAXWELL_SHOTS) win.showInactive();
  const run = code => web.executeJavaScript(code);
  const click = async (action, arg) => { const sel = '[data-do="' + action + '"]' + (arg ? '[data-arg="' + arg + '"]' : '');
    if (await run('(()=>{const e=document.querySelector(' + JSON.stringify(sel) + ');if(!e)return false;e.click();return true;})()') !== true) throw Error('No button ' + sel + ': ' + await run('document.body.innerText.slice(-400)')); };
  const shot = async name => { if (process.env.MAXWELL_SHOTS) { await wait(400); await saveScreenshot(web, path.join(process.env.MAXWELL_SHOTS, name + '.png')); } };
  const until = async (code, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await run('!!(' + code + ')')) return; await wait(50); }
    throw Error('Timed out ' + code + ' ' + await run('document.body.innerText.slice(-600)'));
  };
  await until('typeof state!=="undefined"&&state&&document.querySelector("[data-do=send]")');
  await host.command('switch', { id: 'codex' });
  await host.command('folder');
  await run('call("view").then(v=>draw(v))');
  await until('!!state.chat.folder');

  // Instruction files: AGENTS.md opens first, the others are tabs, CLAUDE.md shows beside.
  await run('invoke("instructions")');
  await until('document.querySelector(".instructionFiles #instructionText")');
  assert.equal(await run('document.querySelector("#instructionText").value'), 'Run npm test before committing.\n');
  assert.deepEqual(await run('[...document.querySelectorAll(".instructionFiles .tabs button")].map(b=>b.dataset.arg)'), ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'MAXWELL.md']);
  assert.match(await run('document.querySelector(".instructionFiles .fields p").textContent'), /Codex, Antigravity, Grok Build and OpenCode read it/);
  await run('document.querySelector("#instructionText").value+="Keep commits small.\\n"');
  await run('(()=>{const s=document.querySelector("#instructionBeside");s.value="CLAUDE.md";s.dispatchEvent(new Event("change"));})()');
  await until('document.querySelector(".instructionPanes.two .instructionBeside pre")');
  assert.equal(await run('document.querySelector(".instructionBeside pre").textContent'), 'Use British spelling.\n');
  assert.match(await run('document.querySelector("#instructionText").value'), /Keep commits small/, 'edits survive redrawing');
  assert.match(await run('document.querySelector(\'.tabs [data-arg="AGENTS.md"]\').textContent'), /edited/);
  await shot('instruction-files');
  // Closing with unsaved edits warns once.
  await click('dismiss');
  await until('document.querySelector("#error")?.textContent.includes("unsaved edits")');
  assert.equal(await run('!!document.querySelector("#popup[open] .instructionFiles")'), true);
  await click('instructionSave', 'AGENTS.md');
  await until('document.querySelector("#error")?.textContent.includes("Saved AGENTS.md")');
  assert.equal(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8'), 'Run npm test before committing.\r\nKeep commits small.\r\n', 'Windows line endings kept');
  // GEMINI.md is new: copy CLAUDE.md's text into it and save.
  await click('instructionTab', 'GEMINI.md');
  await until('document.querySelector(\'.tabs [data-arg="GEMINI.md"].selected\')');
  await run('(()=>{const s=document.querySelector("#instructionBeside");s.value="AGENTS.md";s.dispatchEvent(new Event("change"));})()');
  await until('document.querySelector(\'[data-do=instructionCopy][data-arg="AGENTS.md"]\')');
  await click('instructionCopy', 'AGENTS.md');
  await until('document.querySelector("#instructionText").value.includes("Keep commits small")');
  await click('instructionSave', 'GEMINI.md');
  await until('document.querySelector("#error")?.textContent.includes("Saved GEMINI.md")');
  assert.equal(fs.readFileSync(path.join(project, 'GEMINI.md'), 'utf8'), 'Run npm test before committing.\nKeep commits small.\n');
  // Changed on disk after opening: the save is refused and nothing is lost on disk.
  await click('instructionTab', 'CLAUDE.md');
  await until('document.querySelector(\'.tabs [data-arg="CLAUDE.md"].selected\')');
  fs.writeFileSync(path.join(project, 'CLAUDE.md'), 'Edited by Claude Code meanwhile, longer.\n');
  await run('document.querySelector("#instructionText").value="Mine"');
  await click('instructionSave', 'CLAUDE.md');
  await until('document.querySelector("#error")?.textContent.includes("changed on disk")');
  assert.equal(fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8'), 'Edited by Claude Code meanwhile, longer.\n');
  // Close discards on the second try.
  await click('dismiss'); await wait(100); await click('dismiss');
  await until('!document.querySelector("#popup[open]")');
  console.log('PASS · instruction files: tabs with who reads each, show beside, copy, save with line endings kept, unsaved-edits warning, and no overwrite of a file changed on disk');

  // Memory: Codex proposes a note over the bridge; the card asks; Remember saves it to MAXWELL.md.
  await run('(()=>{const b=document.querySelector("#message");b.focus();b.value="Remember how I like answers";b.dispatchEvent(new Event("input"));})()');
  await click('send');
  for (let i = 0; i < 20 && !(await run('state.running||!!document.querySelector("[data-do=confirm]")')); i++) await wait(50);
  if (await run('!!document.querySelector("[data-do=confirm]")')) await click('confirm');
  await until('document.querySelector("#exReview")');
  assert.match(await run('document.querySelector("#exReview").textContent'), /Remember a note · Codex[\s\S]*Maxwell memory \/ Every chat[\s\S]*Note: The user prefers short answers\./);
  assert.equal(await run('document.querySelector("#exReview .primary").textContent'), 'Remember');
  await shot('memory-card');
  await run('document.querySelector("#exReview .primary").click()');
  const uuid = await run('state.chat.uuid');
  for (let i = 0; i < 100 && !host.db.threads.find(t => t.uuid === uuid).turns.length; i++) await wait(50);
  const answer = host.db.threads.find(t => t.uuid === uuid).turns.at(-1).answer;
  assert.match(answer, /Saved to MAXWELL\.md/);
  assert.match(answer, /--- Shared context \(MAXWELL\.md, every chat\) ---\n- The user prefers short answers\./);
  assert.ok(seen.tools.includes('gambit_memory_remember') && seen.tools.includes('gambit_memory_read'));
  assert.match(fs.readFileSync(path.join(work, 'MAXWELL.md'), 'utf8'), /- The user prefers short answers\.\n$/);
  assert.equal(host.sharedView().status, 'approved');
  // The next message to any assistant starts with it.
  const preview = await host.command('preview', { text: 'Hello' });
  assert.match(JSON.stringify(preview), /The user prefers short answers/);
  // Settings can turn the tools off.
  await host.command('prefs', { ...host.db.prefs, memoryTools: false });
  assert.equal(host.db.prefs.memoryTools, false);
  seen.tools = null;
  await run('(()=>{const b=document.querySelector("#message");b.focus();b.value="Remember again";b.dispatchEvent(new Event("input"));})()');
  cli.runCli = async o => { seen.tools = o.bridge ? (await bridgeCall(o.bridge, 'list')).tools.map(t => t.name) : []; return { text: 'ok' }; };
  await click('send');
  for (let i = 0; i < 20 && !(await run('state.running||!!document.querySelector("[data-do=confirm]")')); i++) await wait(50);
  if (await run('!!document.querySelector("[data-do=confirm]")')) await click('confirm');
  for (let i = 0; i < 100 && !seen.tools; i++) await wait(50);
  assert.equal(seen.tools.some(n => n.startsWith('gambit_memory_')), false);
  console.log('PASS · memory: Codex proposes a note over the tool bridge, Remember saves it to MAXWELL.md approved, the next message carries it, and Settings turns it off');

  assert.deepEqual(errors, []);
  console.log('PASS · no renderer errors');
  win.close();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
}
app.whenReady().then(smoke).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1); });
