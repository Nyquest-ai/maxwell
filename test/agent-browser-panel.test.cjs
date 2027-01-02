'use strict';
// 0.99: the assistant browser panel with a stand-in for Electron: its session rules,
// stopped moves and pop-ups, the page tools, Pause, Take over and Close.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAgentBrowser, TOOL_PREFIX, TARGET, PICKER } = require('../src/agent-browser.cjs');
const CLEAR = 'window.__maxwellPickClear?.()', CANCEL = 'window.__maxwellPickCancel?.()';
const isTarget = code => Array.from({ length: 150 }, (_, i) => TARGET(i + 1)).includes(code);

function fakeElectron({ target = { x: 10, y: 20, field: true } } = {}) {
  const ses = new EventEmitter();
  ses.agent = 'Mozilla/5.0 Chrome/140.0 Electron/38.1.0 maxwell/0.99.0 Safari/537.36';
  ses.getUserAgent = () => ses.agent;
  ses.setUserAgent = a => { ses.agent = a; };
  ses.setPermissionRequestHandler = fn => { ses.request = fn; };
  ses.setPermissionCheckHandler = fn => { ses.check = fn; };
  ses.clearStorageData = async () => { ses.cleared = (ses.cleared || 0) + 1; };
  const views = [];
  class Web extends EventEmitter {
    constructor() {
      super();
      this.url = ''; this.title = ''; this.loading = false; this.closed = false; this.scripts = []; this.input = []; this.typed = [];
      this.history = []; this.shots = [];
      this.navigationHistory = { canGoBack: () => this.history.length > 0, goBack: () => { this.url = this.history.pop(); } };
    }
    getURL() { return this.url; }
    getTitle() { return this.title; }
    isLoading() { return this.loading; }
    isDestroyed() { return this.closed; }
    close() { this.closed = true; }
    setAudioMuted(m) { this.muted = m; }
    setWindowOpenHandler(fn) { this.openHandler = fn; }
    async loadURL(url) {
      if (url.includes('fail')) { const e = Error('net::ERR_NAME_NOT_RESOLVED'); e.code = 'ERR_NAME_NOT_RESOLVED'; throw e; }
      if (this.url) this.history.push(this.url);
      this.url = url; this.title = 'Page at ' + new URL(url).host;
    }
    async executeJavaScriptInIsolatedWorld(world, [{ code }]) {
      this.scripts.push(code);
      if (/typeof el\.select === 'function'/.test(code)) { this.input.push('select in page'); return true; }
      if (/scrollBy/.test(code)) return undefined;
      if (code === CLEAR || code === CANCEL) return undefined;
      if (isTarget(code)) return this.nextTarget;
      return { title: this.title, url: this.url, text: 'Hello from ' + this.url, elements: [{ ref: 1, role: 'link', name: 'Next' }] };
    }
    focus() { this.focused = true; }
    sendInputEvent(e) { this.input.push(e.type); }
    selectAll() { this.input.push('selectAll'); }
    delete() { this.input.push('delete'); }
    async insertText(t) { this.typed.push(t); this.input.push('insertText'); }
    reload() { this.reloaded = true; }
    invalidate() { this.invalidated = (this.invalidated || 0) + 1; }
    async capturePage() { return this.shots.length ? this.shots.shift() : null; }
  }
  class WebContentsView {
    constructor(options) { this.options = options; this.webContents = new Web(); this.visible = true; views.push(this); }
    setVisible(v) { this.visible = v; }
    setBounds(b) { this.bounds = b; }
  }
  const children = [];
  const parent = {
    contentView: { addChildView: v => children.push(v), removeChildView: v => children.splice(children.indexOf(v), 1) },
    destroyed: false, visible: true, minimized: false,
    isDestroyed() { return this.destroyed; }, isVisible() { return this.visible; }, isMinimized() { return this.minimized; }
  };
  const session = { fromPartition: (name, opts) => { ses.partition = [name, opts]; return ses; } };
  return { electron: { WebContentsView, session }, ses, views, children, parent, target };
}
const image = (width, height, empty = false) => ({
  isEmpty: () => empty, getSize: () => ({ width, height }),
  resize: ({ width: w }) => image(w, Math.round(height * w / width)),
  toJPEG: () => Buffer.from('jpeg'), toPNG: () => Buffer.from('png')
});

function setup(opts) {
  const f = fakeElectron(opts), states = [];
  let busy = false;
  const browser = createAgentBrowser({ electron: f.electron, parent: f.parent, push: s => states.push(s), busy: () => busy });
  return { ...f, browser, states, setBusy: b => { busy = b; } };
}

test('its own session: no Electron name, no permissions, no downloads', () => {
  const { ses } = setup();
  assert.deepEqual(ses.partition, ['maxwell-assistant-browser', { cache: true }]);
  assert.equal(ses.agent, 'Mozilla/5.0 Chrome/140.0 Safari/537.36');
  let answer;
  ses.request(null, 'geolocation', a => { answer = a; });
  assert.equal(answer, false);
  assert.equal(ses.check(), false);
  let prevented = false;
  ses.emit('will-download', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
});

test('open makes a locked-down hidden view, shows it where the window says, and reads the page', async () => {
  const { browser, views, children, states } = setup();
  assert.equal(browser.state().open, false);
  browser.setBounds({ x: 10.4, y: 20, width: 600, height: 500 });
  const snap = await browser.open('http://localhost:3000/');
  assert.equal(views.length, 1);
  const view = views[0], prefs = view.options.webPreferences;
  for (const [k, v] of Object.entries({ sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false, disableDialogs: true }))
    assert.equal(prefs[k], v, k);
  assert.equal(view.webContents.muted, true);
  assert.deepEqual(children, [view]);
  assert.deepEqual(view.bounds, { x: 10, y: 20, width: 600, height: 500 });
  assert.equal(view.visible, true);
  assert.equal(snap.url, 'http://localhost:3000/');
  assert.equal(states.at(-1).open, true);
  // Bounds too small or not numbers hide it.
  browser.setBounds({ x: 0, y: 0, width: 20, height: 500 });
  assert.equal(view.visible, false);
  browser.setBounds({ x: 0, y: 0, width: NaN, height: 500 });
  assert.equal(view.visible, false);
  // A failed load leaves a note for the assistant.
  await browser.open('http://localhost/fail');
  assert.match(browser.takeNote(), /The page did not load: net::ERR_NAME_NOT_RESOLVED/);
  assert.equal(browser.takeNote(), '', 'a note is given once');
});

test('moves and pop-ups to sites the chat has not allowed are stopped and shown', async () => {
  const { browser, views } = setup();
  browser.claim('chat1');
  await browser.open('http://localhost/');
  const w = views[0].webContents;
  const move = url => { let stopped = false; w.emit('will-navigate', { preventDefault: () => { stopped = true; } }, url); return stopped; };
  assert.equal(move('http://127.0.0.1:8080/x'), false);
  assert.equal(move('https://evil.example/'), true);
  assert.deepEqual(browser.state().blocked, { url: 'https://evil.example/', host: 'evil.example' });
  assert.match(browser.takeNote(), /Stopped a move to evil\.example/);
  assert.equal(move('file:///C:/Windows/win.ini'), true);
  assert.equal(browser.state().blocked.host, '');
  assert.match(browser.takeNote(), /not http or https/);
  // Allowed sites cover their subdomains.
  browser.allow('chat1', 'www.example.com');
  assert.equal(browser.allowed('chat1', 'docs.example.com'), true);
  assert.equal(browser.allowed('chat2', 'docs.example.com'), false);
  assert.equal(move('https://docs.example.com/a'), false);
  // Pop-ups never open a window; an allowed one loads in the panel.
  assert.deepEqual(w.openHandler({ url: 'https://ads.evil.example/' }), { action: 'deny' });
  assert.match(browser.takeNote(), /pop-up window was blocked/);
  assert.deepEqual(w.openHandler({ url: 'https://example.com/next' }), { action: 'deny' });
  await new Promise(r => setImmediate(r));
  assert.equal(w.getURL(), 'https://example.com/next');
  // The user's Allow on the stopped site opens it and remembers it for the chat.
  move('https://shop.test/cart');
  await browser.allowBlocked();
  assert.equal(w.getURL(), 'https://shop.test/cart');
  assert.equal(browser.allowed('chat1', 'shop.test'), true);
  // A crashed page says so.
  w.emit('render-process-gone');
  assert.match(browser.takeNote(), /stopped working/);
});

test('another chat cannot take the browser while its owner replies', () => {
  const { browser, setBusy } = setup();
  browser.claim('a');
  setBusy(true);
  assert.throws(() => browser.claim('b'), /in use by another chat/);
  browser.claim('a');
  setBusy(false);
  browser.claim('b');
  assert.equal(browser.state().owner, 'b');
});

test('click, type, scroll and back act on the page; password fields and bad numbers are refused', async () => {
  const { browser, views } = setup();
  await assert.rejects(browser.read(), new RegExp('Use ' + TOOL_PREFIX + 'open first'));
  await assert.rejects(browser.scroll('down'), /open first/);
  await assert.rejects(browser.back(), /no earlier page/);
  await browser.open('http://localhost/');
  const w = views[0].webContents;
  await assert.rejects(browser.click(0), /element number/);
  await assert.rejects(browser.click(1.5), /element number/);
  w.nextTarget = { error: 'Element 9 is gone.' };
  await assert.rejects(browser.click(9), /Element 9 is gone/);
  w.nextTarget = { x: 5, y: 6 };
  await browser.click(1);
  assert.deepEqual(w.input.slice(-3), ['mouseMove', 'mouseDown', 'mouseUp']);
  w.nextTarget = { x: 1, y: 1, password: true, field: true };
  await assert.rejects(browser.type(2, 'hunter2'), /password fields/);
  assert.deepEqual(w.typed, []);
  w.nextTarget = { x: 1, y: 1, field: false };
  await assert.rejects(browser.type(2, 'x'), /not a text field/);
  w.nextTarget = { x: 1, y: 1, field: true };
  w.input.length = 0;
  await browser.type(2, 'zebra', true);
  assert.deepEqual(w.typed, ['zebra']);
  // The field's text is selected in the page, awaited, and the typed text replaces it. No
  // webContents.selectAll()/delete(): a late delete emptied the field before Enter on macOS.
  assert.deepEqual(w.input, ['mouseMove', 'mouseDown', 'mouseUp', 'select in page', 'insertText', 'keyDown', 'char', 'keyUp']);
  await browser.scroll('up');
  assert.match(w.scripts.find(s => s.includes('scrollBy')), /-1\*/);
  await browser.open('http://localhost/two');
  await browser.back();
  assert.equal(w.getURL(), 'http://localhost/');
  // Reload and the user's own back button.
  browser.reload();
  assert.equal(w.reloaded, true);
  assert.equal(browser.goBack().url, 'http://localhost/');
});

test('screenshots: refused while Maxwell is hidden, retried until drawn, and kept to 1280 wide', async () => {
  const { browser, views, parent } = setup();
  await assert.rejects(browser.screenshot(), /open first/);
  await browser.open('http://localhost/');
  const w = views[0].webContents;
  await assert.rejects(browser.screenshot(), /hidden or minimized/, 'no bounds: not shown');
  browser.setBounds({ x: 0, y: 0, width: 800, height: 600 });
  parent.minimized = true;
  await assert.rejects(browser.screenshot(), /hidden or minimized/);
  parent.minimized = false;
  w.shots = [image(0, 0, true), image(2560, 1440)];
  const shot = await browser.screenshot();
  assert.equal(w.invalidated, 1);
  assert.deepEqual({ width: shot.width, height: shot.height, url: shot.url }, { width: 1280, height: 720, url: 'http://localhost/' });
  assert.equal(shot.data, Buffer.from('jpeg').toString('base64'));
});

test('the user\'s address is allowed for the chat; Pause holds the tools; Take over hands back with a note', async () => {
  const { browser } = setup();
  await assert.rejects(browser.go('javascript:alert(1)'), /http or https/);
  browser.claim('c');
  const state = await browser.go('example.org/page');
  assert.equal(state.url, 'https://example.org/page');
  assert.equal(browser.allowed('c', 'example.org'), true);
  assert.equal(browser.show().open, true);
  // Pause: tools wait until resumed; Stop rejects the wait.
  browser.pause(true);
  let through = false;
  const waiting = browser.whilePaused().then(() => { through = true; });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(through, false);
  browser.pause(false);
  await waiting;
  assert.equal(through, true);
  browser.pause(true);
  const stop = new AbortController();
  const stopped = browser.whilePaused(stop.signal);
  stop.abort();
  await assert.rejects(stopped, /Stopped/);
  browser.pause(false);
  // Take over pauses the assistant; handing back leaves a note and resumes.
  assert.equal(browser.takeOver(true).takeover, true);
  assert.equal(browser.state().paused, true);
  assert.equal(browser.takeOver(false).paused, false);
  assert.match(browser.takeNote(), /took over the browser and handed it back/);
  assert.equal(browser.takeOver(false).takeover, false, 'handing back twice changes nothing');
});

test('a comment picks part of the page with a picture; close forgets everything', async () => {
  const { browser, views, ses, children } = setup();
  await assert.rejects(browser.comment(), /Open a page first/);
  assert.throws(() => browser.takeOver(true), /Open a page first/);
  browser.claim('c');
  browser.allow('c', 'example.org');
  await browser.open('http://localhost/');
  const w = views[0].webContents;
  w.executeJavaScriptInIsolatedWorld = async (_world, [{ code }]) => {
    if (code === CLEAR) return undefined;
    return { rect: { x: 50, y: 60, width: 100, height: 40 }, view: { width: 800, height: 600 }, selector: 'main > h1', tag: 'h1', text: 'Welcome' };
  };
  w.shots = [image(148, 88)];
  const pick = await browser.comment();
  assert.deepEqual({ ...pick, picture: pick.picture.slice(0, 22) }, { url: 'http://localhost/', selector: 'main > h1', tag: 'h1', text: 'Welcome', picture: 'data:image/png;base64,' });
  assert.equal(browser.state().paused, false, 'the assistant resumes after the pick');
  assert.equal(browser.commentTaken().tag, 'h1');
  assert.equal(browser.commentTaken(), null);
  // Escape in the page: nothing picked.
  w.executeJavaScriptInIsolatedWorld = async () => null;
  assert.equal(await browser.comment(), null);
  const state = await browser.close();
  assert.equal(state.open, false);
  assert.equal(state.owner, '');
  assert.equal(w.closed, true);
  assert.deepEqual(children, []);
  assert.equal(ses.cleared, 1);
  assert.equal(browser.allowed('c', 'example.org'), false);
});

test('Comment retries the same crop while the page is drawing and stops if the page changes', async () => {
  const { browser, views } = setup();
  await browser.open('http://localhost/');
  const w = views[0].webContents, crops = [];
  let outline = false;
  w.executeJavaScriptInIsolatedWorld = async (_world, [{ code }]) => {
    if (code === CLEAR) { outline = false; return; }
    assert.equal(code, PICKER);
    outline = true;
    return { rect: { x: 8, y: 10, width: 100, height: 35 }, view: { width: 800, height: 600 }, tag: 'h1' };
  };
  w.capturePage = async rect => {
    crops.push({ rect, outline, paused: browser.state().paused });
    if (crops.length === 1) throw Error('Current display surface not available for capture');
    if (crops.length === 2) return image(0, 0, true);
    return image(132, 69);
  };
  const pick = await browser.comment();
  assert.equal(pick.picture, 'data:image/png;base64,' + Buffer.from('png').toString('base64'));
  assert.deepEqual(crops, Array(3).fill({ rect: { x: 0, y: 0, width: 132, height: 69 }, outline: true, paused: true }));
  assert.equal(w.invalidated, 2);
  assert.equal(outline, false);
  assert.equal(browser.state().paused, false);
  assert.deepEqual(browser.commentTaken().png, Buffer.from('png'));

  // A redraw must never attach the next page to the previous page's comment.
  let attempts = 0;
  w.capturePage = async () => {
    attempts++;
    w.url = 'http://localhost/next';
    w.emit('did-navigate');
    return image(0, 0, true);
  };
  assert.equal(await browser.comment(), null);
  assert.equal(attempts, 1);
  assert.equal(browser.commentTaken(), null);
  assert.equal(browser.state().paused, false);
});

test('closing the panel during a capture cannot resume the assistant in a reopened panel', async () => {
  const { browser, views } = setup();
  await browser.open('http://localhost/');
  const w = views[0].webContents, started = Promise.withResolvers(), frame = Promise.withResolvers();
  w.executeJavaScriptInIsolatedWorld = async () => ({ rect: { x: 0, y: 0, width: 30, height: 30 } });
  w.capturePage = () => { started.resolve(); return frame.promise; };
  const old = browser.comment();
  await started.promise;
  await browser.close();
  await browser.open('http://localhost/next');
  const escape = Promise.withResolvers();
  views[1].webContents.executeJavaScriptInIsolatedWorld = () => escape.promise;
  const next = browser.comment();
  frame.resolve(image(54, 54));
  assert.equal(await old, null);
  assert.equal(browser.state().picking, true);
  assert.equal(browser.state().paused, true);
  escape.resolve(null);
  assert.equal(await next, null);
  assert.equal(browser.state().paused, false);
});
