'use strict';
// Desktop exercise for 1.1: each assistant's own files on this PC. The side panel shows
// Claude Code's memory, rules and settings with counts; the window opens a memory note,
// warns about unsaved edits, saves, shows settings read-only with a key hidden, adds a
// rule and deletes it with a kept copy, and switches to Codex. Claude Code's and Codex's
// folders are temporary ones (CLAUDE_CONFIG_DIR, CODEX_HOME), never this PC's own.
const { app, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { saveScreenshot } = require('./screenshot.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-ui-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-own-'));
app.setPath('userData', profile);
process.env.CLAUDE_CONFIG_DIR = path.join(work, 'claude-home');
process.env.CODEX_HOME = path.join(work, 'codex-home');
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
const { Host } = require(path.join(src, 'host.cjs'));
const { createWindow } = require(path.join(src, 'window.cjs'));
const cli = require(path.join(src, 'cli.cjs'));
const { claudeName } = require(path.join(src, 'assistant-files.cjs'));

const project = path.join(work, 'shop');
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
put(path.join(project, '.claude', 'rules', 'style.md'), 'Two spaces.\n');
const memory = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', claudeName(path.resolve(project)), 'memory');
put(path.join(memory, 'MEMORY.md'), '- [Testing](feedback_testing.md)\n');
put(path.join(memory, 'feedback_testing.md'), '---\ntype: feedback\n---\nRun the tests before committing.\n');
put(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ model: 'opus', env: { ANTHROPIC_API_KEY: 'sk-ant-smoke' } }, null, 2));
put(path.join(process.env.CODEX_HOME, 'AGENTS.md'), 'Codex: be brief.\n');
cli.listModels = async ({ id }) => cli.fallbackModels(id).map((item, i) => ({ ...item, isDefault: i === 0 }));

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
  const click = async (action, arg) => { const sel = '[data-do="' + action + '"]' + (arg !== undefined ? '[data-arg="' + arg + '"]' : '');
    if (await run('(()=>{const e=document.querySelector(' + JSON.stringify(sel) + ');if(!e)return false;e.click();return true;})()') !== true) throw Error('No button ' + sel + ': ' + await run('document.body.innerText.slice(-400)')); };
  const shot = async name => { if (process.env.MAXWELL_SHOTS) { await wait(400); await saveScreenshot(web, path.join(process.env.MAXWELL_SHOTS, name + '.png')); } };
  const until = async (code, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await run('!!(' + code + ')')) return; await wait(50); }
    throw Error('Timed out ' + code + ' ' + await run('document.body.innerText.slice(-600)'));
  };
  const said = text => until('document.querySelector("#error")?.textContent.includes(' + JSON.stringify(text) + ')');
  await until('typeof state!=="undefined"&&state&&document.querySelector("[data-do=send]")');
  await host.command('switch', { id: 'claude' });
  await host.command('folder');
  await run('call("view").then(v=>draw(v))');
  await until('!!state.chat.folder');

  // The side panel: Claude Code on this PC, with counts.
  await run('document.querySelector("[data-do=panelTab][data-arg=assistants]")?.click()');
  await until('document.querySelector("#inspector .ownFiles")');
  assert.match(await run('document.querySelector("#inspector .ownFiles h3").textContent'), /^Claude Code on this PC$/);
  const counts = await run('Object.fromEntries([...document.querySelectorAll("#inspector .ownFiles [data-do=ownFiles][data-arg*=\\":\\"]")].map(b=>[b.dataset.arg,b.querySelector(".count").textContent]))');
  assert.deepEqual(counts, { 'claude:instructions': '0', 'claude:memory': '2', 'claude:rules': '1', 'claude:settings': '1' });
  await run('document.querySelector("#inspector .ownFiles").scrollIntoView({block:"end"})');
  await shot('own-files-panel');
  console.log('PASS · side panel: Claude Code on this PC with instructions, memory, rules and settings counted');

  // Memory: the notes Claude writes itself, opened and edited.
  await click('ownFiles', 'claude:memory');
  await until('document.querySelector(".ownFilesBody #ownFileText")');
  assert.match(await run('document.querySelector("#popup .dlghead h2").textContent'), /Claude Code’s own files/);
  assert.deepEqual(await run('[...document.querySelectorAll(".ownList [data-do=ownFileOpen]")].map(b=>b.querySelector(".ell").textContent)'), ['feedback_testing.md', 'MEMORY.md']);
  assert.match(await run('document.querySelector("#popup .notice").textContent'), /Auto memory is on/);
  assert.match(await run('document.querySelector("#ownFileText").value'), /Run the tests before committing\./);
  await run('document.querySelector("#ownFileText").value+="Use the staging database.\\n"');
  await click('dismiss');
  await said('unsaved edits');
  assert.equal(await run('!!document.querySelector("#popup[open] .ownFilesBody")'), true);
  await run('document.querySelector("[data-do=ownFileSave]").click()');
  await said('Saved feedback_testing.md');
  assert.equal(fs.readFileSync(path.join(memory, 'feedback_testing.md'), 'utf8'), '---\ntype: feedback\n---\nRun the tests before committing.\nUse the staging database.\n');
  await shot('own-files-memory');
  console.log('PASS · memory: Claude Code’s notes listed, opened, unsaved edits warned about, and saved');

  // Settings: read-only, the key hidden.
  await click('ownFileKind', 'settings');
  await until('document.querySelector(".ownRead")');
  const settings = await run('document.querySelector(".ownRead").textContent');
  assert.match(settings, /"model": "opus"/);
  assert.doesNotMatch(settings, /sk-ant-smoke/);
  assert.match(settings, /•••• hidden/);
  assert.equal(await run('!!document.querySelector("[data-do=ownFileSave]")'), false);
  console.log('PASS · settings: read-only, with the API key hidden');

  // Rules: add one in the project, then delete it with a kept copy.
  await click('ownFileKind', 'rules');
  await until('document.querySelector("[data-do=ownFileAdd]")');
  const projectPlace = await run('document.querySelector("[data-do=ownFileAdd]").dataset.arg');
  await click('ownFileAdd', projectPlace);
  await until('document.querySelector("#ownNewName")');
  await run('(()=>{const s=document.querySelector("#ownNewPlace");if(s){const o=[...s.options].find(o=>o.textContent.includes("shop"));s.value=o.value;s.dispatchEvent(new Event("change"));}document.querySelector("#ownNewName").value="testing";})()');
  await click('ownFileCreate');
  await said('Created testing.md');
  const rule = path.join(project, '.claude', 'rules', 'testing.md');
  assert.ok(fs.existsSync(rule));
  await run('document.querySelector("#ownFileText").value="Run npm test.\\n"');
  await run('document.querySelector("[data-do=ownFileSave]").click()');
  await said('Saved testing.md');
  assert.equal(fs.readFileSync(rule, 'utf8'), 'Run npm test.\n');
  await run('document.querySelector("[data-do=ownFileDelete]").click()');
  await until('document.querySelector("[data-do=ownFileDelete]")?.textContent.includes("click again")');
  await run('document.querySelector("[data-do=ownFileDelete]").click()');
  await said('Deleted testing.md');
  assert.ok(!fs.existsSync(rule));
  const kept = fs.readdirSync(path.join(profile, 'Assistant files removed'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(profile, 'Assistant files removed', kept[0]), 'utf8'), 'Run npm test.\n');
  console.log('PASS · rules: a new project rule created, saved and deleted, with a copy kept in the profile');

  // Another assistant's files from the same window.
  await run('(()=>{const s=document.querySelector("#ownAssistant");s.value="codex";s.dispatchEvent(new Event("change"));})()');
  await until('document.querySelector("#popup .dlghead h2")?.textContent.includes("Codex’s own files")');
  assert.match(await run('document.querySelector("#ownFileText")?.value||""'), /Codex: be brief\./);
  await click('dismiss');
  await until('!document.querySelector("#popup[open]")');
  console.log('PASS · the same window shows Codex’s own files');

  assert.deepEqual(errors, []);
  console.log('PASS · no renderer errors');
  win.close();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
}
app.whenReady().then(smoke).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1); });
