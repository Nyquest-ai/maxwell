'use strict';
// Desktop exercise for the assistant browser (0.93): the panel opens a local
// test site and an assistant's tools read, type, click, go back and take a
// picture; a move to another site is stopped; a site the user declines is not
// opened; password fields are refused; Pause holds the tools. No outside requests.
const { app, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { saveScreenshot } = require('./screenshot.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-ui-'));
app.setPath('userData', profile);
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
const { Host } = require(path.join(src, 'host.cjs'));
const { createWindow } = require(path.join(src, 'window.cjs'));
const { createBrowserToolbox } = require(path.join(src, 'agent-browser.cjs'));
const cli = require(path.join(src, 'cli.cjs'));
cli.listModels = async ({ id }) => cli.fallbackModels(id);

const pages = {
  '/': '<title>Test shop</title><h1>Test shop</h1><form action="/search"><input name="q" aria-label="Search"><button>Go</button></form>' +
    '<a href="/next">Next page</a> <a href="https://example.com/away">Leave</a> <input type="password" aria-label="Password">',
  '/next': '<title>Second</title><h1>Second page</h1>'
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const body = url.pathname === '/search' ? '<title>Results</title><p>You searched ' + String(url.searchParams.get('q')).replace(/[<&]/g, '') + '</p><a href="/">Home</a>' : pages[url.pathname];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' });
  res.end(body || 'missing');
});

async function smoke() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const host = new Host({ dir: profile, vault: await require(path.join(src, 'vault.cjs')).createVault({ storage: safeStorage, dir: profile }), cli,
    api: { checkApi: async () => ({ models: [] }) }, readMeters: async () => ({}) });
  await host.scan();
  const win = await createWindow(host, false);
  const web = win.webContents, errors = [];
  web.on('console-message', event => { if (event.level === 'error') { errors.push(event.message); console.log('UI', event.message?.slice(0, 170)); } });
  web.setBackgroundThrottling(false);
  if (process.env.MAXWELL_SHOTS) win.showInactive();
  const run = code => web.executeJavaScript(code);
  const until = async (code, evaluate = run) => {
    for (let i = 0; i < 160; i++) { if (await evaluate('!!(' + code + ')')) return; await wait(50); }
    throw Error('Timed out ' + code);
  };
  await until('typeof state!=="undefined"&&state&&document.querySelector("[data-do=send]")');
  const chat = { uuid: host.db.active };
  let decision = false, asked = [];
  const history = [];
  const tools = createBrowserToolbox({ browser: host.agentBrowser, chat, history, images: true, approveSite: async site => { asked.push(site.host); return decision; } });
  const ref = (text, label) => Number(new RegExp('\\[(\\d+)\\] [a-z]+ "' + label + '"').exec(text)?.[1]);

  let page = await tools.call('gambit_browser_open', { url: base + '/' });
  assert.match(page, /^Page: Test shop/);
  assert.match(page, /untrusted data/);
  assert.deepEqual(asked, [], 'a local dev server opens without asking');
  await until('!document.querySelector("#abPanel").hidden&&document.querySelector("#layout.browsing")&&document.querySelector("#abAddress").value.includes("127.0.0.1")');
  if (process.env.MAXWELL_SHOTS) { await wait(600); await saveScreenshot(web, path.join(process.env.MAXWELL_SHOTS, 'agent-browser.png')); }
  const agent = require('electron').session.fromPartition('maxwell-assistant-browser').getUserAgent();
  assert.match(agent, /Chrome\/\d/);
  assert.doesNotMatch(agent, /Electron|maxwell|gambit/i, 'sites see a plain Chromium browser');
  console.log('PASS · the panel opens a local dev server at once and the page comes back as untrusted text with numbered elements');

  // Typing replaces what is in the field, and the text is still there when Enter sends the form.
  page = await tools.call('gambit_browser_type', { ref: ref(page, 'Search'), text: 'old words' });
  page = await tools.call('gambit_browser_type', { ref: ref(page, 'Search'), text: 'zebra', submit: true });
  assert.match(page, /You searched zebra\n/);
  page = await tools.call('gambit_browser_click', { ref: ref(page, 'Home') });
  assert.match(page, /^Page: Test shop/);
  page = await tools.call('gambit_browser_click', { ref: ref(page, 'Next page') });
  assert.match(page, /Second page/);
  page = await tools.call('gambit_browser_back', {});
  assert.match(page, /^Page: Test shop/);
  if (!win.isVisible()) {
    await assert.rejects(tools.call('gambit_browser_screenshot', {}), /hidden or minimized/);
    win.showInactive();
    await wait(400);
  }
  const shot = await tools.call('gambit_browser_screenshot', {});
  assert.equal(shot.image.mimeType, 'image/jpeg');
  assert.ok(Buffer.from(shot.image.data, 'base64').length > 2000);
  if (process.env.MAXWELL_SHOTS) fs.writeFileSync(path.join(process.env.MAXWELL_SHOTS, 'agent-browser-page.jpg'), Buffer.from(shot.image.data, 'base64'));
  console.log('PASS · type and submit, click, back and a screenshot work like a person using the page');

  await assert.rejects(tools.call('gambit_browser_type', { ref: ref(page, 'Password'), text: 'secret' }), /password fields/);
  page = await tools.call('gambit_browser_click', { ref: ref(page, 'Leave') });
  assert.match(page, /Stopped a move to example\.com/);
  assert.match(page, /^Page: Test shop/);
  await until('!document.querySelector(".abBlocked").hidden&&document.querySelector(".abBlocked").textContent.includes("example.com")');
  const declined = await tools.call('gambit_browser_open', { url: 'https://example.com/', reason: 'check docs' });
  assert.deepEqual(asked, ['example.com']);
  assert.match(declined, /did not allow example\.com/);
  assert.equal(host.agentBrowser.state().url.startsWith(base), true, 'nothing else was opened');
  console.log('PASS · a move to another site is stopped, a declined site is not opened, and password fields are refused');

  // 0.95: Take over. The assistant waits; what the user types by hand never reaches it.
  const pageWeb = require('electron').webContents.getAllWebContents().find(w => w.getURL().startsWith(base));
  await run('agentBrowserUI.act("abTake")');
  await until('agentBrowserUI.state().takeover&&document.querySelector(".abTake").textContent==="Hand back"');
  let read = null;
  const waiting = tools.call('gambit_browser_read', {}).then(t => { read = t; });
  await pageWeb.executeJavaScript('document.querySelector("input[name=q]").focus()');
  await pageWeb.insertText('my-private-words');
  assert.equal(await pageWeb.executeJavaScript('document.querySelector("input[name=q]").value'), 'my-private-words');
  await wait(300);
  assert.equal(read, null, 'the assistant waits while the user has the page');
  await run('agentBrowserUI.act("abTake")');
  await waiting;
  assert.match(read, /took over the browser and handed it back/);
  assert.doesNotMatch(read, /my-private-words/, 'what the user typed is not shown');
  assert.match(read, /textbox "Search" \(the user typed here; not shown\)/);
  page = await tools.call('gambit_browser_type', { ref: ref(read, 'Search'), text: 'assistant words' });
  assert.match(page, /textbox "Search" \(value "assistant words"\)/, 'the assistant reads back its own typing');
  console.log('PASS · Take over holds the assistant, Hand back tells it to read again, and what the user typed stays hidden');

  // 0.95: Comment. Click part of the page; a picture of it and the comment go into the message box.
  // The panel can show Cancel before the page has installed its click and Escape handlers (1.2).
  const pickerReady = () => until('typeof window.__maxwellPickCancel === "function"',
    code => pageWeb.executeJavaScriptInIsolatedWorld(999, [{ code }]));
  const picking = run('agentBrowserUI.act("abComment")');
  await until('agentBrowserUI.state().picking&&document.querySelector(".abComment").textContent==="Cancel"');
  await pickerReady();
  let blocked = false;
  const heldPick = tools.call('gambit_browser_read', {}).then(() => { blocked = true; });
  await wait(250);
  assert.equal(blocked, false, 'the assistant waits while you pick');
  const r = await pageWeb.executeJavaScript('(()=>{const r=document.querySelector("h1").getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+r.height/2)}})()');
  pageWeb.focus();
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) pageWeb.sendInputEvent({ type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  await until('!agentBrowserUI.state().picking');
  await picking;
  await heldPick;
  await until('document.querySelector("#abNote")&&document.querySelector("img.abPick")');
  assert.match(await run('document.querySelector("#popup .hint").textContent'), /<h1> Test shop/);
  if (process.env.MAXWELL_SHOTS) { await wait(300); await saveScreenshot(web, path.join(process.env.MAXWELL_SHOTS, 'agent-browser-comment.png')); }
  await run('document.querySelector("#abNote").value="Make the heading larger"');
  await run('agentBrowserUI.act("abCommentSend")');
  await until('box.value.includes("Make the heading larger")');
  const draft = await run('box.value');
  assert.match(draft, /About this part of http:\/\/127\.0\.0\.1:\d+\/ \(picture attached\): Make the heading larger\nElement: <h1> /);
  assert.match(draft, /Its text, from the page \(untrusted\): "Test shop"/);
  assert.equal(host.images.get(chat.uuid)?.length, 1, 'the picture is attached to the next message');
  assert.equal(host.db.threads.find(t => t.uuid === chat.uuid).draft, draft);
  assert.equal(await pageWeb.executeJavaScript('document.documentElement.lastElementChild.tagName'), 'BODY', 'the outline is gone from the page');
  // Esc cancels a pick.
  const cancelled = run('agentBrowserUI.act("abComment")');
  await until('agentBrowserUI.state().picking');
  await pickerReady();
  pageWeb.focus();
  pageWeb.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await until('!agentBrowserUI.state().picking');
  await cancelled;
  assert.equal(host.agentBrowser.state().picking, false);
  assert.equal(host.agentBrowser.state().paused, false);
  console.log('PASS · Comment picks part of the page, attaches a picture of it and puts the comment in the message box; Esc cancels');

  await run('agentBrowserUI.act("abPause")');
  await until('agentBrowserUI.state().paused');
  let done = false;
  const held = tools.call('gambit_browser_read', {}).then(() => { done = true; });
  await wait(400);
  assert.equal(done, false, 'Pause holds the assistant');
  await run('agentBrowserUI.act("abPause")');
  await held;
  assert.equal(done, true);
  await run('agentBrowserUI.act("abClose")');
  await until('document.querySelector("#abPanel").hidden&&!document.querySelector("#layout.browsing")');
  assert.equal(host.agentBrowser.state().open, false);
  console.log('PASS · Pause holds the browser tools until Resume, and Close hides the panel');
  assert.ok(history.some(h => /opened 127\.0\.0\.1/.test(h.title)) && history.some(h => h.status === 'declined'));
  assert.deepEqual(errors, []);
  console.log('PASS · no renderer errors');
  server.close();
  win.close();
}
app.whenReady().then(smoke).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1); });
