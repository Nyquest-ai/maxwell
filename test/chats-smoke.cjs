'use strict';
// Desktop exercise for 0.98: Codex looks up another chat in the project over Maxwell's
// tool bridge and asks to read it; the Share another chat card waits for the user and
// the transcript reaches the reply only after Share chat. Then an API chat: the preview
// shows the estimated cost of what is sent, and after the reply the context meter shows
// the last call against the window from the provider's model list. Fake replies only.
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
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-chats-'));
app.setPath('userData', profile);
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
const { Host } = require(path.join(src, 'host.cjs'));
const { createWindow } = require(path.join(src, 'window.cjs'));
const cli = require(path.join(src, 'cli.cjs'));
const project = path.join(work, 'shop');
fs.mkdirSync(project);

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
  const tools = o.bridge ? (await bridgeCall(o.bridge, 'list')).tools.map(t => t.name) : [];
  if (!tools.includes('gambit_chats_find')) { seen.first = tools; return { text: 'We chose blue buttons and Stripe for checkout.' }; }
  seen.tools = tools;
  seen.found = (await bridgeCall(o.bridge, 'call', { name: 'gambit_chats_find', arguments: {} })).text;
  const r = await bridgeCall(o.bridge, 'call', { name: 'gambit_chats_read', arguments: { chat: 'c1', reason: 'To follow the earlier decision' } });
  return { text: 'From the other chat:\n' + r.text };
};

async function smoke() {
  const api = {
    checkApi: async () => ({ models: ['gpt-6.2-sol'], windows: { 'gpt-6.2-sol': 200000 } }),
    runApi: async () => ({ text: 'Done', usage: { input: 30000, output: 2000 }, lastCall: 18000 })
  };
  const host = new Host({ dir: profile, vault: await require(path.join(src, 'vault.cjs')).createVault({ storage: safeStorage, dir: profile }), cli, api,
    readMeters: async () => ({}), dialog: { directory: async () => project, files: async () => [] } });
  await host.scan();
  host.db.prefs.projectRoot = work;
  host.db.prefs.memoryTools = false;
  const win = await createWindow(host, false);
  const web = win.webContents, errors = [];
  web.on('console-message', event => { if (event.level === 'error') { errors.push(event.message); console.log('UI', event.message?.slice(0, 170)); } });
  web.setBackgroundThrottling(false);
  if (process.env.MAXWELL_SHOTS) win.showInactive();
  const run = code => web.executeJavaScript(code);
  const shot = async name => { if (process.env.MAXWELL_SHOTS) { await wait(400); await saveScreenshot(web, path.join(process.env.MAXWELL_SHOTS, name + '.png')); } };
  const until = async (code, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await run('!!(' + code + ')')) return; await wait(50); }
    throw Error('Timed out ' + code + ' ' + await run('document.body.innerText.slice(-600)'));
  };
  const type = text => run('(()=>{const b=document.querySelector("#message");b.focus();b.value=' + JSON.stringify(text) + ';b.dispatchEvent(new Event("input"));})()');
  const send = async () => {
    await run('document.querySelector("[data-do=send]").click()');
    for (let i = 0; i < 20 && !(await run('state.running||!!document.querySelector("[data-do=confirm]")')); i++) await wait(50);
    if (await run('!!document.querySelector("[data-do=confirm]")')) await run('document.querySelector("[data-do=confirm]").click()');
  };
  const turns = uuid => host.db.threads.find(t => t.uuid === uuid).turns;
  await until('typeof state!=="undefined"&&state&&document.querySelector("[data-do=send]")');

  // A first Codex chat in the project decides something.
  await host.command('switch', { id: 'codex' });
  await host.command('folder');
  await run('call("view").then(v=>draw(v))');
  await until('!!state.chat.folder');
  await host.command('rename', { text: 'Checkout plan' });
  await type('Plan the checkout');
  await send();
  const first = await run('state.chat.uuid');
  for (let i = 0; i < 100 && !turns(first).length; i++) await wait(50);
  assert.ok(Array.isArray(seen.first) && !seen.first.some(n => n.startsWith('gambit_chats_')), 'no chats tools while there is no other chat');

  // A second chat in the same project asks for it.
  await host.command('new', { id: 'codex' });
  await host.command('folder');
  await run('call("view").then(v=>draw(v))');
  await until('!!state.chat.folder&&state.chat.uuid!==' + JSON.stringify(first));
  const second = await run('state.chat.uuid');
  await type('What did we decide for checkout?');
  await send();
  await until('document.querySelector("#exReview")');
  assert.match(await run('document.querySelector("#exReview").textContent'), /Share another chat · Codex[\s\S]*Maxwell chats \/ Read “Checkout plan”[\s\S]*wants to read another chat in this project[\s\S]*Chat: Checkout plan\nWith: Codex · 1 turn[\s\S]*Reason: To follow the earlier decision/);
  assert.equal(await run('document.querySelector("#exReview .primary").textContent'), 'Share chat');
  assert.match(seen.found, /c1 · "Checkout plan" · Codex/);
  assert.doesNotMatch(seen.found, /Stripe/, 'find shares titles only');
  await shot('chat-card');
  await run('document.querySelector("#exReview .primary").click()');
  for (let i = 0; i < 100 && !turns(second).length; i++) await wait(50);
  assert.match(turns(second).at(-1).answer, /Transcript of the Maxwell chat "Checkout plan" \(Codex\)[\s\S]*We chose blue buttons and Stripe/);
  console.log('PASS · chats: Codex finds the other project chat by title, the Share chat card asks, and only then the transcript arrives');

  // An API chat: the preview estimates the cost; the meter follows the reply.
  await host.command('config', { id: 'openai', budget: 50, key: 'sk-smoke', model: 'gpt-6.2-sol' });
  await host.command('new', { id: 'openai' });
  await run('call("view").then(v=>draw(v))');
  await until('state.chat.id==="openai"');
  await type('Summarize the plan');
  await run('invoke("preview")');
  await until('/Estimated cost: about/.test(document.querySelector("#popup")?.textContent||"")');
  assert.match(await run('document.querySelector("#popup").textContent'), /Estimated cost: about (<\$0\.01|\$\d+\.\d\d) for what is sent to gpt-6\.2-sol, plus the reply at \$10 per million tokens/);
  await shot('cost-preview');
  await run('document.querySelector("[data-do=dismiss]").click()');
  await until('!document.querySelector("#popup[open]")');
  const third = await run('state.chat.uuid');
  await send();
  for (let i = 0; i < 100 && !turns(third).at(-1)?.context; i++) await wait(50);
  assert.deepEqual(turns(third).at(-1).context, { used: 18000, size: 200000 });
  await run('call("view").then(v=>draw(v))');
  await until('/Context 9% · 18k of 200k/.test(document.querySelector("#caption, .caption, body").textContent)');
  await shot('api-meter');
  console.log('PASS · API chats: the preview shows the estimated cost of what is sent, and the context meter shows the last call against the listed window');

  assert.deepEqual(errors, []);
  console.log('PASS · no renderer errors');
  win.close();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
}
app.whenReady().then(smoke).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1); });
