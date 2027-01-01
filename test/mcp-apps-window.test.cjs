'use strict';
// 1.2: the MCP App window itself (src/mcp-apps.cjs open and prepare), with a stand-in for
// Electron. These tests pin down what a tool's page may and may not do from its window:
// the session refuses permissions, downloads and off-list requests; the page's requests
// reach Maxwell only from the window's own top frame; tool calls and links ask first.
const test = require('node:test');
const assert = require('node:assert/strict');
const apps = require('../src/mcp-apps.cjs');

// One stand-in Electron for the whole file: prepare() wires the session only once per process.
function fakeElectron() {
  const e = { partitions: [], protocolHandlers: {}, beforeRequest: null, permissionRequest: null, permissionCheck: null, deviceCheck: null,
    sessionEvents: {}, ipc: {}, windows: [], answers: [], asked: [], opened: [], pendingAnswer: null, loadFails: false };
  const ses = {
    protocol: { handle: (scheme, fn) => { e.protocolHandlers[scheme] = fn; } },
    webRequest: { onBeforeRequest: fn => { e.beforeRequest = fn; } },
    setPermissionRequestHandler: fn => { e.permissionRequest = fn; },
    setPermissionCheckHandler: fn => { e.permissionCheck = fn; },
    setDevicePermissionHandler: fn => { e.deviceCheck = fn; },
    on: (name, fn) => { e.sessionEvents[name] = fn; }
  };
  e.session = { fromPartition: p => { e.partitions.push(p); return ses; } };
  e.ipcMain = { handle: (name, fn) => { e.ipc[name] = fn; } };
  let nextId = 100;
  e.BrowserWindow = class {
    constructor(options) {
      this.options = options; this.shown = false; this.destroyed = false; this.maximized = false; this.size = [820, 640]; this.once_ = {};
      const handlers = {};
      this.webContents = { id: nextId++, handlers, mainFrame: { main: true },
        on: (name, fn) => { handlers[name] = fn; },
        setWindowOpenHandler: fn => { this.webContents.openHandler = fn; },
        loadURL: url => { this.loaded = url; return e.loadFails ? Promise.reject(Error('load failed')) : Promise.resolve(); } };
      e.windows.push(this);
    }
    once(name, fn) { this.once_[name] = fn; }
    show() { this.shown = true; }
    destroy() { this.destroyed = true; }
    isDestroyed() { return this.destroyed; }
    isMaximized() { return this.maximized; }
    getContentSize() { return this.size; }
    setContentSize(w, h) { this.size = [w, h]; }
  };
  e.dialog = { showMessageBox: async (win, options) => {
    e.asked.push({ win, options });
    // A pending answer holds only the next question open, so a second question (a broken
    // one-at-a-time guard) gets a normal answer and fails an assertion instead of hanging.
    if (e.pendingAnswer) { const pending = e.pendingAnswer; e.pendingAnswer = null; return pending; }
    return { response: e.answers.length ? e.answers.shift() : 0 };
  } };
  e.shell = { openExternal: async url => { e.opened.push(url); } };
  e.app = { getLocale: () => 'nl-NL' };
  return e;
}
const electron = fakeElectron();

const PAGE = { html: '<p>page</p>', csp: { connectDomains: ['api.example.com'], resourceDomains: [], frameDomains: [], baseUriDomains: [] } };
function openApp(t, extra = {}) {
  const calls = { tools: [], resources: [], messages: [] };
  const spec = { server: 'Charts', page: PAGE, tool: { name: 'show', description: 'Chart', inputSchema: { type: 'object' } },
    input: { range: 'week' }, result: { content: [] }, theme: 'dark',
    callTool: async (name, args) => { calls.tools.push({ name, args }); return { content: [{ type: 'text', text: 'ran ' + name }] }; },
    readResource: async uri => { calls.resources.push(uri); return { contents: [{ uri, text: 'r' }] }; },
    onMessage: text => calls.messages.push(text), ...extra };
  const { token, window: win } = apps.open(spec, { electron });
  t.after(() => win.once_.closed?.());
  const web = win.webContents;
  // A request from the window's own top frame, as the preload sends it.
  const send = (op, data, sender = web, frame = web.mainFrame) => electron.ipc['maxwell:app']({ sender, senderFrame: frame }, op, data);
  return { token, win, web, send, calls };
}

test('the window is sandboxed, titled with plain text and loads its host page on the app scheme', async t => {
  const { token, win } = openApp(t, { server: 'Evil\u202e\nName', tool: { name: 'sh\u0000ow' } });
  assert.match(token, /^[0-9a-f]{24}$/);
  const o = win.options;
  assert.equal(o.title, 'Maxwell · Evil Name · sh ow', 'each run of control and format characters becomes one space');
  assert.equal(o.backgroundColor, '#191923');
  assert.equal(o.show, false);
  for (const [k, v] of Object.entries({ partition: apps.PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false, navigateOnDragDrop: false }))
    assert.equal(o.webPreferences[k], v, k);
  assert.match(o.webPreferences.preload, /mcp-app-preload\.cjs$/);
  assert.equal(win.loaded, 'maxwell-app://host/' + token + '/');
  assert.equal(win.shown, false);
  win.once_['ready-to-show']();
  assert.equal(win.shown, true, 'shown once ready, not before');
  const light = openApp(t, { theme: 'light' });
  assert.equal(light.win.options.backgroundColor, '#ffffff');
});

test('the app session refuses permissions, downloads and requests outside the page’s declared domains', async t => {
  const { token, web } = openApp(t);
  openApp(t);
  assert.deepEqual(electron.partitions, [apps.PARTITION], 'the session is set up once, however many windows open');
  let granted;
  electron.permissionRequest(null, 'media', v => { granted = v; });
  assert.equal(granted, false);
  assert.equal(electron.permissionCheck(null, 'clipboard-read'), false);
  assert.equal(electron.deviceCheck({ deviceType: 'usb' }), false);
  let prevented = false;
  electron.sessionEvents['will-download']({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  const decide = (url, webContentsId) => new Promise(resolve => electron.beforeRequest({ url, webContentsId }, resolve));
  assert.deepEqual(await decide('https://api.example.com/v1', web.id), { cancel: false });
  assert.deepEqual(await decide('https://evil.example/', web.id), { cancel: true });
  assert.deepEqual(await decide('maxwell-app://f' + token + '/', web.id), { cancel: false });
  assert.deepEqual(await decide('https://api.example.com/v1', 99999), { cancel: true }, 'a window Maxwell did not open reaches nothing outside');
  // The scheme handler answers with the host page's policy, and 404 for anything else.
  const page = await electron.protocolHandlers[apps.SCHEME]({ url: 'maxwell-app://f' + token + '/' });
  assert.equal(page.status, 200);
  assert.equal(await page.text(), '<p>page</p>');
  assert.match(page.headers.get('Content-Security-Policy'), /connect-src https:\/\/api\.example\.com;/);
  const missing = await electron.protocolHandlers[apps.SCHEME]({ url: 'maxwell-app://f' + token + '/x' });
  assert.equal(missing.status, 404);
});

test('the page cannot open windows, navigate away, attach webviews or move its frame off its origin', t => {
  const { token, web } = openApp(t);
  assert.deepEqual(web.openHandler({ url: 'https://evil.example/' }), { action: 'deny' });
  const event = extra => { const ev = { prevented: false, preventDefault() { ev.prevented = true; }, ...extra }; return ev; };
  const nav = event();
  web.handlers['will-navigate'](nav);
  assert.equal(nav.prevented, true);
  const view = event();
  web.handlers['will-attach-webview'](view);
  assert.equal(view.prevented, true);
  const away = event({ isMainFrame: false, url: 'https://evil.example/' });
  web.handlers['will-frame-navigate'](away);
  assert.equal(away.prevented, true);
  const own = event({ isMainFrame: false, url: 'maxwell-app://f' + token + '/' });
  web.handlers['will-frame-navigate'](own);
  assert.equal(own.prevented, false, 'the frame may load its own page');
});

test('requests reach Maxwell only from the window’s own top frame, and failures come back as short errors', async t => {
  const { web, send } = openApp(t, { readResource: async () => { throw Error('x'.repeat(1000)); } });
  await assert.rejects(send('info', {}, { id: 424242, mainFrame: {} }), /Invalid origin/);
  await assert.rejects(send('info', {}, web, { main: false }), /Invalid origin/, 'a sub-frame of the window is refused');
  const failed = await send('readResource', { uri: 'ui://a' });
  assert.equal(failed.error, 'x'.repeat(400));
  assert.deepEqual(await send('nonsense', {}), { error: 'Unknown request.' });
  assert.deepEqual(await send('readResource', 'not an object'), { error: 'Invalid resource.' }, 'non-object data is treated as empty');
});

test('info tells the page about its tool, theme, frame and Maxwell', async t => {
  const { token, send } = openApp(t);
  const { value } = await send('info');
  assert.deepEqual(value, { server: 'Charts', tool: { name: 'show', description: 'Chart', inputSchema: { type: 'object' } }, input: { range: 'week' },
    result: { content: [] }, theme: 'dark', frame: 'maxwell-app://f' + token + '/', border: true, version: require('../package.json').version,
    protocol: apps.PROTOCOL, locale: 'nl-NL' });
  const bare = openApp(t, { input: undefined, result: undefined, theme: 'sand', page: { ...PAGE, prefersBorder: false } });
  const v = (await bare.send('info')).value;
  assert.deepEqual([v.input, v.result, v.theme, v.border], [{}, null, 'light', false]);
});

test('a page’s tool call asks first: Deny stops it, Allow once asks again, Allow in this window does not', async t => {
  const { win, send, calls } = openApp(t);
  electron.asked.length = 0;
  electron.answers.push(0);
  assert.deepEqual(await send('callTool', { name: 'refresh', arguments: { a: 1 } }), { error: 'The user declined this tool call.' });
  assert.equal(calls.tools.length, 0, 'a declined call never reaches the server');
  assert.equal(electron.asked[0].win, win, 'the question belongs to the app window');
  assert.match(electron.asked[0].options.message, /^Charts’s page wants to run refresh\.$/);
  assert.match(electron.asked[0].options.detail, /"a": 1/);
  assert.equal(electron.asked[0].options.cancelId, 0, 'closing the question denies');
  electron.answers.push(1);
  assert.deepEqual(await send('callTool', { name: 'refresh', arguments: { a: 2 } }), { value: { content: [{ type: 'text', text: 'ran refresh' }] } });
  electron.answers.push(2);
  await send('callTool', { name: 'refresh' });
  assert.equal(electron.asked.length, 3, 'Allow once does not remember');
  await send('callTool', { name: 'refresh', arguments: { b: 1 } });
  assert.equal(electron.asked.length, 3, 'Allow in this window remembers the tool');
  assert.deepEqual(calls.tools.map(c => c.args), [{ a: 2 }, {}, { b: 1 }]);
  electron.answers.push(0);
  assert.deepEqual(await send('callTool', { name: 'other' }), { error: 'The user declined this tool call.' }, 'only that tool is remembered');
  // A fresh window starts with nothing allowed.
  const second = openApp(t);
  electron.answers.push(0);
  assert.deepEqual(await second.send('callTool', { name: 'refresh' }), { error: 'The user declined this tool call.' });
});

test('malformed tool calls are refused without asking, and long arguments are cut in the question', async t => {
  const { send, calls } = openApp(t);
  electron.asked.length = 0;
  for (const data of [{}, { name: '' }, { name: 5 }, { name: 'x'.repeat(257) }, { name: 'a', arguments: [] }, { name: 'a', arguments: 'str' }])
    assert.deepEqual(await send('callTool', data), { error: 'Invalid tool call.' }, JSON.stringify(data));
  assert.equal(electron.asked.length, 0);
  electron.answers.push(0);
  await send('callTool', { name: 'big', arguments: { blob: 'y'.repeat(5000) } });
  const detail = electron.asked[0].options.detail;
  assert.ok(detail.includes('\n…\n\nThis can change files or external data.'), 'the arguments are cut with an ellipsis');
  assert.ok(detail.length < 1700);
  assert.equal(calls.tools.length, 0);
});

test('only one question at a time per window', async t => {
  const { send } = openApp(t);
  electron.asked.length = 0;
  electron.answers.length = 0;
  let answer;
  electron.pendingAnswer = new Promise(resolve => { answer = resolve; });
  // Whatever fails below, release the held question so no later test waits on it.
  t.after(() => { electron.pendingAnswer = null; answer({ response: 0 }); });
  const first = send('callTool', { name: 'refresh' });
  await new Promise(setImmediate);
  assert.equal(electron.asked.length, 1, 'the first question is open');
  try {
    assert.deepEqual(await send('openLink', { url: 'https://example.com/' }), { error: 'Answer the open question first.' });
    assert.equal(electron.asked.length, 1, 'the second request is refused without asking');
  } finally { answer({ response: 1 }); }
  assert.ok((await first).value, 'the first question still completes');
  electron.answers.push(1);
  assert.ok((await send('callTool', { name: 'refresh' })).value, 'a new question may be asked after the first is answered');
});

test('resources are read from the page’s own server only with a sensible URI', async t => {
  const { send, calls } = openApp(t);
  assert.deepEqual(await send('readResource', { uri: 'ui://charts/data' }), { value: { contents: [{ uri: 'ui://charts/data', text: 'r' }] } });
  assert.deepEqual(await send('readResource', { uri: 7 }), { error: 'Invalid resource.' });
  assert.deepEqual(await send('readResource', { uri: 'ui://' + 'x'.repeat(4096) }), { error: 'Invalid resource.' });
  assert.deepEqual(calls.resources, ['ui://charts/data']);
});

test('links open in the browser only if https, without credentials, and after the user agrees', async t => {
  const { send } = openApp(t);
  electron.opened.length = 0;
  electron.asked.length = 0;
  assert.deepEqual(await send('openLink', { url: 'not a link' }), { error: 'Invalid link.' });
  for (const url of ['http://example.com/', 'file:///C:/Windows/win.ini', 'javascript:alert(1)', 'https://user:pw@example.com/', 'https://example.com/' + 'a'.repeat(2048)])
    assert.deepEqual(await send('openLink', { url }), { error: 'Maxwell opens only https links.' }, url.slice(0, 40));
  assert.equal(electron.asked.length, 0, 'refused links are not even offered');
  electron.answers.push(0);
  assert.deepEqual(await send('openLink', { url: 'https://example.com/a b' }), { error: 'The user declined to open the link.' });
  assert.match(electron.asked[0].options.detail, /^https:\/\/example\.com\/a%20b\n\nThe page from Charts asked to open it\.$/);
  electron.answers.push(1);
  assert.deepEqual(await send('openLink', { url: 'https://example.com/ok' }), { value: {} });
  assert.deepEqual(electron.opened, ['https://example.com/ok']);
});

test('a message from the page goes into the message box, trimmed to size and well-formed, never empty', async t => {
  const { send, calls } = openApp(t);
  assert.deepEqual(await send('message', { text: '   ' }), { error: 'Empty message.' });
  assert.deepEqual(await send('message', { text: 42 }), { error: 'Empty message.' });
  assert.deepEqual(await send('message', { text: 'Summarize \ud800' }), { value: {} });
  await send('message', { text: 'z'.repeat(9000) });
  assert.deepEqual(calls.messages, ['Summarize \ufffd', 'z'.repeat(8000)]);
  const silent = openApp(t, { onMessage: undefined });
  assert.deepEqual(await silent.send('message', { text: 'hi' }), { value: {} }, 'a spec without onMessage still answers');
});

test('the page may resize its window within limits, but not a maximized or closed one', async t => {
  const { win, send } = openApp(t);
  await send('resize', { height: 400 });
  assert.deepEqual(win.size, [820, 448], 'room for the host page bar');
  await send('resize', { height: 10 });
  assert.deepEqual(win.size, [820, 200]);
  await send('resize', { height: 99999 });
  assert.deepEqual(win.size, [820, 1400]);
  assert.deepEqual(await send('resize', { height: 'tall' }), { value: {} });
  assert.deepEqual(win.size, [820, 1400], 'a non-number changes nothing');
  win.maximized = true;
  await send('resize', { height: 300 });
  assert.deepEqual(win.size, [820, 1400]);
  win.maximized = false;
  win.destroyed = true;
  await send('resize', { height: 300 });
  assert.deepEqual(win.size, [820, 1400]);
});

test('closing the window forgets it, and a page that fails to load closes its window', async t => {
  const { token, win, web, send } = openApp(t);
  assert.ok(apps._apps.has(token));
  win.once_.closed();
  assert.equal(apps._apps.has(token), false);
  assert.equal(apps.serve('maxwell-app://f' + token + '/').status, 404);
  await assert.rejects(send('info'), /Invalid origin/, 'a closed window’s contents cannot reach Maxwell');
  const decision = await new Promise(resolve => electron.beforeRequest({ url: 'https://api.example.com/', webContentsId: web.id }, resolve));
  assert.deepEqual(decision, { cancel: true });
  electron.loadFails = true;
  try {
    const broken = openApp(t);
    await new Promise(setImmediate);
    assert.equal(broken.win.destroyed, true);
  } finally { electron.loadFails = false; }
});
