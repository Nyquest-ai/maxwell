'use strict';
// 0.99: the Maxwell viewer window with a stand-in for Electron: locked-down pages, where
// each kind of window may go, the browser bar's actions and the preview console.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const vm = require('node:vm');

const fake = { windows: [], views: [], sessions: new Map(), opened: [], copied: [], handlers: new Map(), menus: [] };
let nextId = 1;
class Web extends EventEmitter {
  constructor() {
    super();
    this.id = nextId++; this.url = ''; this.title = ''; this.loading = false; this.closed = false; this.sent = []; this.zoom = 0; this.devtools = false;
    this.mainFrame = { main: true };
    this.back = []; this.forward = [];
    this.navigationHistory = { canGoBack: () => this.back.length > 0, canGoForward: () => this.forward.length > 0,
      goBack: () => { this.forward.push(this.url); this.url = this.back.pop(); }, goForward: () => { this.back.push(this.url); this.url = this.forward.pop(); } };
  }
  async loadURL(url) { if (this.url) this.back.push(this.url); this.url = url; this.loaded = url; }
  async loadFile(file, opts) { this.file = file; this.fileOptions = opts; }
  getURL() { return this.url; }
  getTitle() { return this.title; }
  isLoading() { return this.loading; }
  isDestroyed() { return this.closed; }
  close() { this.closed = true; }
  send(channel, data) { this.sent.push([channel, data]); }
  setWindowOpenHandler(fn) { this.openHandler = fn; }
  focus() { this.focused = (this.focused || 0) + 1; }
  reload() { this.reloads = (this.reloads || 0) + 1; }
  stop() { this.stopped = true; }
  print() { this.printed = true; }
  isDevToolsOpened() { return this.devtools; }
  openDevTools(o) { this.devtools = o; }
  closeDevTools() { this.devtools = false; }
  getZoomLevel() { return this.zoom; }
  setZoomLevel(z) { this.zoom = z; }
}
class WebContentsView {
  constructor(options) { this.options = options; this.webContents = new Web(); this.visible = true; fake.views.push(this); }
  setBounds(b) { this.bounds = b; }
  setVisible(v) { this.visible = v; }
}
class BaseWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options; this.children = []; this.destroyed = false; this.shown = false; this.bounds = { width: 1100, height: 820 };
    this.contentView = { addChildView: v => this.children.push(v) };
    fake.windows.push(this);
  }
  isDestroyed() { return this.destroyed; }
  getContentBounds() { return this.bounds; }
  setTitle(t) { this.title = t; }
  setMenu(m) { this.menu = m; }
  show() { this.shown = true; }
  close() { this.destroyed = true; this.emit('closed'); }
}
function session(name) {
  const s = new EventEmitter();
  s.setPermissionRequestHandler = fn => { s.request = fn; };
  s.setPermissionCheckHandler = fn => { s.check = fn; };
  s.setDevicePermissionHandler = fn => { s.device = fn; };
  s.setDisplayMediaRequestHandler = fn => { s.media = fn; };
  fake.sessions.set(name, s);
  return s;
}
const electron = {
  BaseWindow, WebContentsView,
  Menu: { buildFromTemplate: t => { fake.menus.push(t); return t; } },
  clipboard: { writeText: t => fake.copied.push(t) },
  ipcMain: { handle: (name, fn) => fake.handlers.set(name, fn) },
  session: { fromPartition: name => fake.sessions.get(name) || session(name) },
  shell: { openExternal: u => fake.opened.push(['web', u]), openPath: p => fake.opened.push(['file', p]) }
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
const viewer = require('../src/web-viewer.cjs');
Module._load = load;

const tick = () => new Promise(r => setImmediate(r));
const nav = (web, event, url, main = true) => { let stopped = false; web.emit(event, { isMainFrame: main, url, preventDefault: () => { stopped = true; } }, url); return stopped; };
const item = (menu, label) => menu.flatMap(m => m.submenu || [m]).find(i => i.label === label);
const bar = win => {
  const id = win.maxwellViews.bar().id;
  const web = fake.views.find(v => v.webContents.id === id).webContents;
  return (op, data = {}, frame = web.mainFrame) => fake.handlers.get('maxwell:webbar')({ sender: web, senderFrame: frame }, op, data);
};

test('a web link opens in a locked-down page under Maxwell\'s bar, in its own session', () => {
  const win = viewer.openViewer({ url: 'https://example.com/docs' });
  const web = win.webContents, page = fake.views.find(v => v.webContents === web);
  const prefs = page.options.webPreferences;
  for (const [k, v] of Object.entries({ partition: viewer.PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, plugins: false, javascript: true }))
    assert.equal(prefs[k], v, k);
  assert.equal(prefs.preload, undefined, 'the page has no preload');
  assert.equal(web.loaded, 'https://example.com/docs');
  assert.equal(win.shown, true);
  // Bar on top, page below.
  const barView = fake.views.find(v => v.webContents === win.maxwellViews.bar());
  assert.match(barView.options.webPreferences.preload, /web-bar-preload\.cjs$/);
  assert.equal(barView.options.webPreferences.devTools, false);
  assert.match(barView.webContents.file, /web-bar\.html$/);
  assert.deepEqual(barView.bounds, { x: 0, y: 0, width: 1100, height: 44 });
  assert.deepEqual(page.bounds, { x: 0, y: 44, width: 1100, height: 776 });
  // Every permission is refused; downloads ask where to save.
  const s = fake.sessions.get(viewer.PARTITION);
  let answer;
  s.request(null, 'camera', a => { answer = a; });
  assert.equal(answer, false);
  assert.equal(s.check(), false);
  assert.equal(s.device(), false);
  let media;
  s.media(null, m => { media = m; });
  assert.deepEqual(media, {});
  let saveOptions;
  s.emit('will-download', {}, { setSaveDialogOptions: o => { saveOptions = o; } });
  assert.match(saveOptions.title, /Save download/);
  // The bar's own session never downloads.
  let barStopped = false;
  fake.sessions.get('maxwell-webbar').emit('will-download', { preventDefault: () => { barStopped = true; } });
  assert.equal(barStopped, true);
  // The title names the page and host.
  web.title = 'Docs';
  web.emit('page-title-updated', { preventDefault() {} });
  assert.equal(win.title, 'Docs · example.com · Maxwell viewer');
  win.close();
  assert.equal(web.closed, true);
  assert.equal(barView.webContents.closed, true);
});

test('a web page moves between web pages only; other schemes open nowhere, pop-ups open in place', () => {
  const win = viewer.openViewer({ url: 'https://example.com/' });
  const web = win.webContents;
  assert.equal(nav(web, 'will-navigate', 'https://other.example/'), false);
  assert.equal(nav(web, 'will-redirect', 'file:///C:/Windows/win.ini'), true);
  assert.equal(nav(web, 'will-navigate', 'javascript:alert(1)'), true);
  assert.equal(nav(web, 'will-navigate', 'file:///x', false), false, 'subframes are checked separately');
  assert.equal(nav(web, 'will-frame-navigate', 'https://frame.example/', false), false);
  assert.equal(nav(web, 'will-frame-navigate', 'file:///C:/x.html', false), true);
  assert.equal(nav(web, 'will-frame-navigate', 'about:blank', false), false);
  let attach = false;
  web.emit('will-attach-webview', { preventDefault: () => { attach = true; } });
  assert.equal(attach, true);
  assert.deepEqual(web.openHandler({ url: 'https://popup.example/' }), { action: 'deny' });
  assert.equal(web.loaded, 'https://popup.example/');
  const before = fake.windows.length;
  web.openHandler({ url: 'mailto:a@example.com' });
  assert.equal(fake.windows.length, before, 'nothing opens for other schemes');
  win.close();
});

test('a chosen PDF or page stays on its file; a page runs no scripts and has no bar', () => {
  assert.throws(() => viewer.openViewer({ mode: 'pdf', file: 'relative.pdf' }), /web links and the files you choose/);
  assert.throws(() => viewer.openViewer({ url: 'file:///C:/x' }), /web links/);
  const file = path.resolve('docs', 'guide.pdf');
  const pdf = viewer.openViewer({ mode: 'pdf', file, name: 'guide.pdf' });
  const start = pdf.webContents.loaded;
  assert.match(start, /^file:\/\/\/.*guide\.pdf$/);
  assert.equal(pdf.maxwellViews.bar(), undefined);
  assert.equal(fake.views.find(v => v.webContents === pdf.webContents).options.webPreferences.plugins, true);
  assert.equal(nav(pdf.webContents, 'will-navigate', start + '#page=2'), false);
  assert.equal(nav(pdf.webContents, 'will-navigate', 'https://example.com/'), true, 'links open in a new web viewer instead');
  assert.equal(fake.windows.at(-1).webContents.loaded, 'https://example.com/');
  fake.windows.at(-1).close();
  assert.equal(nav(pdf.webContents, 'will-frame-navigate', 'chrome-extension://viewer/index.html', false), false);
  assert.equal(nav(pdf.webContents, 'will-frame-navigate', 'https://example.com/', false), true);
  assert.equal(pdf.title, 'guide.pdf · Maxwell viewer');
  item(pdf.menu, 'Open with its default app').click();
  assert.deepEqual(fake.opened.at(-1), ['file', file]);
  pdf.close();
  const page = viewer.openViewer({ mode: 'page', file: path.resolve('a.html'), name: 'a.html' });
  assert.equal(fake.views.find(v => v.webContents === page.webContents).options.webPreferences.javascript, false);
  assert.equal(nav(page.webContents, 'will-navigate', page.webContents.loaded + '#x'), true);
  page.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', page.webContents.loaded, true);
  assert.equal(page.title, 'Could not load a.html · Maxwell viewer');
  page.close();
});

test('the bar: addresses, searches, history, reload and refusing other senders', async () => {
  const win = viewer.openViewer({ blank: true });
  const web = win.webContents, call = bar(win);
  assert.equal(web.loaded, 'about:blank');
  assert.equal(win.title, 'Maxwell browser');
  assert.equal(call('state').state.blank, true);
  assert.deepEqual(call('go', { text: '' }), { error: 'Type a web address or search words', url: '' });
  call('go', { text: 'example.org' });
  assert.equal(web.loaded, 'https://example.org/');
  call('go', { text: 'best pizza' });
  assert.equal(web.loaded, 'https://duckduckgo.com/?q=best%20pizza');
  assert.equal(call('state').state.security, 'secure');
  call('back');
  assert.equal(web.url, 'https://example.org/');
  call('forward');
  assert.equal(web.url, 'https://duckduckgo.com/?q=best%20pizza');
  call('reload'); call('stop'); call('focusPage');
  assert.equal(web.reloads, 1);
  assert.equal(web.stopped, true);
  call('external');
  assert.deepEqual(fake.opened.at(-1), ['web', 'https://duckduckgo.com/?q=best%20pizza']);
  call('devtools');
  assert.deepEqual(web.devtools, { mode: 'detach', activate: true });
  call('devtools');
  assert.equal(web.devtools, false);
  assert.throws(() => call('nope'), /Unknown browser action/);
  // Console actions belong to previews.
  assert.deepEqual(call('consoleSend'), { error: 'No chat for this preview' });
  call('consoleToggle', { open: true });
  assert.equal(win.maxwellViews.panel(), undefined);
  // Only the bar's main frame may call.
  assert.throws(() => call('state', {}, { child: true }), /Invalid origin/);
  assert.throws(() => fake.handlers.get('maxwell:webbar')({ sender: web, senderFrame: web.mainFrame }, 'state', {}), /Invalid origin/);
  // State changes reach the bar once per turn.
  const barWeb = win.maxwellViews.bar();
  barWeb.sent.length = 0;
  web.emit('did-start-loading'); web.emit('did-stop-loading');
  await tick();
  assert.equal(barWeb.sent.filter(([, e]) => e.kind === 'state').length, 1);
  // Menu: zoom, copy address, focus the bar.
  item(win.menu, 'Zoom in').click();
  assert.equal(web.zoom, 0.5);
  item(win.menu, 'Actual size').click();
  assert.equal(web.zoom, 0);
  item(win.menu, 'Copy address').click();
  assert.equal(fake.copied.at(-1), 'https://duckduckgo.com/?q=best%20pizza');
  item(win.menu, 'Go to address').click();
  assert.deepEqual(barWeb.sent.at(-1), ['maxwell:webbar-event', { kind: 'focus' }]);
  // Resizing lays the views out again.
  win.bounds = { width: 800, height: 600 };
  win.emit('resize');
  assert.deepEqual(fake.views.find(v => v.webContents === web).bounds, { x: 0, y: 44, width: 800, height: 556 });
  win.close();
  assert.throws(() => call('state'), /Invalid origin/, 'a closed window\'s bar is forgotten');
});

test('a refused address stays visible through delayed page updates until an edit or navigation (1.2)', async t => {
  const win = viewer.openViewer({ url: 'https://example.org/search' });
  t.after(() => win.close());
  const web = win.webContents, call = bar(win);
  // Drive the real bar, keeping delivery of page updates separate from the reply to Go.
  const nodes = {};
  const document = { getElementById: id => nodes[id] ??= {
    addEventListener(name, fn) { this[name] = fn; }, select() {}, setAttribute() {}, classList: { toggle() {} }
  } };
  let receive;
  const webBar = { call: async (op, data) => call(op, data), on: fn => { receive = fn; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/web-bar.js'), 'utf8'), { document, window: { webBar }, location: {} });
  await tick();
  const search = call('state').state;
  assert.equal(nodes.address.value, search.url);
  await web.loadURL('http://127.0.0.1:8080/');
  const refuse = async () => {
    nodes.address.focus();
    nodes.address.value = 'javascript:alert(1)';
    await nodes.bar.submit({ preventDefault() {} });
    assert.equal(nodes.lock.textContent, 'Type a web address or search words');
  };
  await refuse();
  receive({ kind: 'state', state: { ...search, loading: true } });
  assert.equal(nodes.lock.textContent, 'Type a web address or search words');
  receive({ kind: 'state', state: call('state').state });
  web.title = 'Renamed';
  receive({ kind: 'state', state: call('state').state });
  assert.equal(nodes.lock.textContent, 'Type a web address or search words');
  nodes.address.input();
  assert.equal(nodes.lock.textContent, 'Local', 'editing clears the refusal');
  await refuse();
  await web.loadURL('https://example.org/next');
  receive({ kind: 'state', state: call('state').state });
  assert.equal(nodes.lock.textContent, 'Secure', 'a new address clears the refusal');
});

test('a preview stays on this PC, logs its console, and sends it to the chat', async () => {
  assert.throws(() => viewer.openViewer({ mode: 'preview', url: 'https://example.com/' }), /web links/);
  const sentToChat = [];
  let shots = 0;
  const win = viewer.openViewer({ mode: 'preview', url: 'http://localhost:5173/', chat: () => 'Shop chat', toChat: t => sentToChat.push(t),
    shot: async () => { shots++; return {}; } });
  const web = win.webContents, call = bar(win);
  assert.equal(fake.views.find(v => v.webContents === web).options.webPreferences.partition, viewer.PREVIEW_PARTITION);
  assert.equal(nav(web, 'will-navigate', 'http://127.0.0.1:5173/cart'), false);
  assert.equal(nav(web, 'will-navigate', 'https://cdn.example/'), true, 'other addresses open in a web viewer');
  assert.equal(fake.windows.at(-1).webContents.loaded, 'https://cdn.example/');
  fake.windows.at(-1).close();
  assert.deepEqual(call('go', { text: 'pizza near me' }), { error: 'Preview opens local addresses', url: 'http://localhost:5173/' });
  call('go', { text: 'localhost:3000/a' });
  assert.equal(web.loaded, 'http://localhost:3000/a');
  web.openHandler({ url: 'http://localhost:3000/popup' });
  assert.equal(web.loaded, 'http://localhost:3000/popup');
  web.emit('did-navigate', {}, 'http://localhost:3000/popup');
  web.title = 'Shop';
  web.emit('page-title-updated', { preventDefault() {} });
  assert.equal(win.title, 'Shop · localhost:3000 · Maxwell preview');
  // The console: page messages, but not Electron's own warning.
  web.emit('console-message', { level: 'error', message: 'Uncaught TypeError: x is undefined', lineNumber: 12, sourceId: 'http://localhost:3000/app.js' });
  web.emit('console-message', { level: 'info', message: '%cElectron Security Warning (Insecure CSP)' });
  web.emit('console-message', { level: 'warning', message: 'Slow image' });
  web.emit('console-message', { message: 42 });
  web.emit('render-process-gone', {}, { reason: 'oom' });
  web.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/', true);
  assert.match(win.title, /^localhost:3000 is not responding/);
  web.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'http://localhost:3000/', true);
  const entries = call('consoleList').entries;
  assert.deepEqual(entries.map(e => e.level), ['mark', 'error', 'warning', 'error', 'error']);
  assert.equal(entries[1].source, 'app.js:12');
  assert.equal(call('state').state.errors, 3);
  // The panel opens under the page, and gets the entries shortly.
  call('consoleToggle', { open: true });
  const panel = fake.views.find(v => v.webContents === win.maxwellViews.panel());
  assert.equal(panel.webContents.fileOptions.hash, 'console');
  assert.deepEqual(panel.bounds, { x: 0, y: 820 - 230, width: 1100, height: 230 });
  web.emit('console-message', { level: 'log', message: 'ready' });
  await new Promise(r => setTimeout(r, 160));
  assert.equal(panel.webContents.sent.at(-1)[1].kind, 'entries');
  assert.deepEqual(call('consoleSend', { problems: true }), { ok: true });
  assert.match(sentToChat[0], /^Errors and warnings from http:\/\/localhost:3000\/popup \(Maxwell preview\):/);
  assert.doesNotMatch(sentToChat[0], /ready/);
  call('consoleClear');
  assert.deepEqual(call('consoleSend'), { error: 'Nothing to add' });
  call('consoleToggle', { open: false });
  assert.equal(panel.visible, false);
  // Screenshot to the chat says so in the title.
  call('shot');
  await tick();
  assert.equal(shots, 1);
  assert.equal(win.title, 'Screenshot attached to Shop chat · Maxwell preview');
  item(win.menu, 'Console').click();
  assert.equal(panel.visible, true);
  win.close();
});
