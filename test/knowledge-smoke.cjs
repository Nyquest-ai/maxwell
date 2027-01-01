'use strict';
// Desktop exercise for 0.97: a Knowledge folder picked from the Shared context panel,
// searched by Codex over Maxwell's tool bridge with a cited passage in its reply; and an
// ACP agent added, shown as an assistant and removed in Connections. Fake replies
// only; nothing leaves this PC and no agent program is started.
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
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-knowledge-'));
// Knowledge folders follow the extra-folder rules, which refuse AppData (where %TEMP% is).
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const reference = fs.mkdtempSync(path.join(root, 'dist', 'smoke-knowledge-'));
app.setPath('userData', profile);
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
const { Host } = require(path.join(src, 'host.cjs'));
const { createWindow } = require(path.join(src, 'window.cjs'));
const cli = require(path.join(src, 'cli.cjs'));

const project = path.join(work, 'shop');
fs.mkdirSync(project);
fs.mkdirSync(path.join(reference, 'policies'));
fs.writeFileSync(path.join(reference, 'policies', 'refunds.md'), '# Refunds\n\nRefunds over $500 need a manager.\n');
fs.writeFileSync(path.join(reference, 'notes.txt'), 'Deploys happen on Tuesdays.\n');
fs.writeFileSync(path.join(reference, '.env'), 'SECRET=1\n');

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
  seen.tools = o.bridge ? (await bridgeCall(o.bridge, 'list')).tools.map(t => t.name) : [];
  if (!seen.tools.includes('gambit_knowledge_search')) return { text: 'no knowledge tools' };
  const r = await bridgeCall(o.bridge, 'call', { name: 'gambit_knowledge_search', arguments: { query: 'refund manager' } });
  return { text: 'Refunds over $500 need a manager (policies/refunds.md, lines 1–3).\n\n' + r.text };
};

async function smoke() {
  const picks = [project, reference];
  const host = new Host({ dir: profile, vault: await require(path.join(src, 'vault.cjs')).createVault({ storage: safeStorage, dir: profile }), cli,
    api: { checkApi: async () => ({ models: [] }) }, readMeters: async () => ({}), dialog: { directory: async () => picks.shift() ?? null, files: async () => [] } });
  await host.scan();
  host.db.prefs.projectRoot = work;
  host.db.prefs.memoryTools = false;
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
  await run('chatPanel.act("panelTab","assistants");inspector()');
  await until('document.querySelector("#inspector [data-do=knowledge]")');

  // Knowledge folder: from the Shared context panel, picked in the folder dialog.
  assert.match(await run('document.querySelector("#inspector [data-do=knowledge]").textContent'), /Add a Knowledge folder/);
  await click('knowledge');
  await until('document.querySelector("#popup[open]") && /No Knowledge folder yet/.test(document.querySelector("#popup").textContent)');
  await click('knowledgeChoose');
  await until('/2 files to search/.test(document.querySelector("#popup")?.textContent||"")');
  assert.ok(await run('document.querySelector("#popup").textContent.includes(' + JSON.stringify(reference) + ')'));
  await shot('knowledge-dialog');
  assert.equal(await run('state.knowledge'), true);
  assert.match(await run('document.querySelector("#inspector [data-do=knowledge]").textContent'), /^\s*Knowledge folder\s*$/);
  await click('dismiss');
  await until('!document.querySelector("#popup[open]")');
  console.log('PASS · knowledge: a folder picked from Shared context shows its searchable files (secrets skipped)');

  // Codex searches it over the bridge and cites the passage.
  await run('(()=>{const b=document.querySelector("#message");b.focus();b.value="Who approves big refunds?";b.dispatchEvent(new Event("input"));})()');
  await click('send');
  for (let i = 0; i < 20 && !(await run('state.running||!!document.querySelector("[data-do=confirm]")')); i++) await wait(50);
  if (await run('!!document.querySelector("[data-do=confirm]")')) await click('confirm');
  const uuid = await run('state.chat.uuid');
  for (let i = 0; i < 200 && !host.db.threads.find(t => t.uuid === uuid).turns.length; i++) await wait(50);
  const turn = host.db.threads.find(t => t.uuid === uuid).turns.at(-1);
  assert.deepEqual(seen.tools.filter(n => n.startsWith('gambit_knowledge_')), ['gambit_knowledge_search', 'gambit_knowledge_read', 'gambit_knowledge_list']);
  assert.match(turn.answer, /\[1\] policies\/refunds\.md, lines 1–3\n# Refunds/);
  assert.doesNotMatch(turn.answer, /SECRET/);
  await until('/policies\\/refunds\\.md, lines 1–3/.test(document.querySelector("#stream").textContent)');
  await shot('knowledge-reply');
  console.log('PASS · knowledge: Codex gets the three Knowledge tools over the bridge and its reply cites the passage');

  // Removed again: the next reply gets no Knowledge tools.
  await click('knowledge');
  await until('document.querySelector("[data-do=knowledgeClear]")');
  await click('knowledgeClear');
  await until('/No Knowledge folder yet/.test(document.querySelector("#popup")?.textContent||"")');
  assert.equal(await run('state.knowledge'), false);
  await click('dismiss');
  console.log('PASS · knowledge: Remove clears it for this project');

  // ACP agents: Connections offers Add an ACP agent; a saved agent becomes an assistant.
  await run('invoke("connect")');
  await until('document.querySelector("[data-do=acpAdd]")');
  await click('acpAdd');
  await until('document.querySelector("#acpNewCommand")');
  assert.match(await run('document.querySelector("#popup").textContent'), /Agent Client Protocol[\s\S]*ACP Registry[\s\S]*Load the list/);
  await run(`(()=>{document.querySelector("#acpNewName").value="Smoke Agent";document.querySelector("#acpNewCommand").value=${JSON.stringify(process.execPath)};document.querySelector("#acpNewArgs").value="acp\\n--quiet";})()`);
  await shot('acp-add');
  await click('acpSave');
  await until('state.connections.acp1?.path');
  assert.deepEqual(host.db.prefs.acpAgents, [{ slot: 'acp1', name: 'Smoke Agent', command: process.execPath, args: ['acp', '--quiet'] }]);
  await until('/Smoke Agent/.test(document.querySelector("#popup")?.textContent||"")');
  assert.ok(await run('!!document.querySelector("#acpCommand")'), 'the saved agent opens in Connections');
  await shot('acp-saved');
  await click('dismiss');
  await until('!document.querySelector("#popup[open]")');
  await run('invoke("choose")');
  await until('document.querySelector("[data-do=switch][data-arg=acp1]")');
  assert.match(await run('document.querySelector("[data-do=switch][data-arg=acp1]").textContent'), /Smoke Agent/);
  await click('dismiss');
  await until('!document.querySelector("#popup[open]")');
  await run('invoke("connect")');
  await until('document.querySelector("[data-do=setup][data-arg=acp1]")');
  await click('setup', 'acp1');
  await until('document.querySelector("[data-do=acpRemove]")');
  await click('acpRemove', 'acp1');
  await until('!state.connections.acp1?.path');
  assert.equal(host.db.prefs.acpAgents, undefined);
  await click('dismiss');
  console.log('PASS · ACP agents: Add an ACP agent in Connections saves a program as a new assistant, listed by name, and Remove takes it away');

  assert.deepEqual(errors, []);
  console.log('PASS · no renderer errors');
  win.close();
  for (const dir of [work, reference]) try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
app.whenReady().then(smoke).then(() => app.exit(0)).catch(e => { console.error(e); try { fs.rmSync(reference, { recursive: true, force: true }); } catch {} app.exit(1); });
