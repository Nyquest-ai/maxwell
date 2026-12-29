'use strict';
// 0.99: quick entry's window, with a stand-in for Electron. The box only hands over text,
// only from its own main frame, and puts itself away on Escape, Enter or a click elsewhere.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const quick = require('../src/quick-entry.cjs');

function fakeElectron() {
  const ipc = new EventEmitter(), made = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.visible = false; this.destroyed = false; this.loading = true; this.sent = []; this.log = [];
      const web = new EventEmitter();
      web.mainFrame = { name: 'main' };
      web.isLoading = () => this.loading;
      web.send = (channel, data) => this.sent.push([channel, data]);
      web.setWindowOpenHandler = fn => { this.openHandler = fn; };
      this.webContents = web;
      made.push(this);
    }
    setAlwaysOnTop(...a) { this.log.push(['top', ...a]); }
    loadFile(file) { this.file = file; }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    setBounds(b) { this.bounds = b; }
    setBackgroundColor(c) { this.background = c; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() { this.focused = true; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    finishLoad() { this.loading = false; this.webContents.emit('did-finish-load'); }
  }
  const screen = {
    getCursorScreenPoint: () => ({ x: 2000, y: 10 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 1920, y: 0, width: 1600, height: 900 } })
  };
  return { electron: { BrowserWindow, ipcMain: ipc, screen }, ipc, made };
}

function setup() {
  const f = fakeElectron(), sent = [];
  let opened = 0, background = '#101010';
  const box = quick.createQuickEntry({ electron: f.electron, info: () => ({ background, theme: 'ink' }), submit: m => sent.push(m), openMain: () => { opened++; } });
  const from = win => ({ sender: win.webContents, senderFrame: win.webContents.mainFrame });
  return { ...f, box, sent, from, opened: () => opened, setBackground: c => { background = c; } };
}

test('show makes one locked-down window on the display under the pointer', () => {
  const { box, made } = setup();
  assert.equal(box.window(), null, 'nothing is made until first use');
  box.show();
  assert.equal(made.length, 1);
  const win = made[0];
  const web = win.options.webPreferences;
  assert.equal(web.sandbox, true);
  assert.equal(web.contextIsolation, true);
  assert.equal(web.nodeIntegration, false);
  assert.equal(web.webviewTag, false);
  assert.equal(web.devTools, false);
  assert.match(web.preload, /quick-preload\.cjs$/);
  assert.equal(win.options.skipTaskbar, true);
  assert.match(win.file, /quick\.html$/);
  assert.deepEqual(win.log[0], ['top', true, 'pop-up-menu']);
  assert.deepEqual(win.bounds, { x: 1920 + 480, y: 216, width: quick.WIDTH, height: quick.HEIGHT });
  assert.equal(win.visible, true);
  assert.equal(win.focused, true);
  // The theme is sent once the page has loaded.
  assert.deepEqual(win.sent, []);
  win.finishLoad();
  assert.deepEqual(win.sent, [['maxwell:quick-show', { background: '#101010', theme: 'ink' }]]);
  // Navigation and new windows are refused.
  let prevented = false;
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(win.openHandler({ url: 'https://example.com' }), { action: 'deny' });
});

test('toggle hides and shows; a click elsewhere hides; the window is reused', () => {
  const { box, made, setBackground } = setup();
  box.toggle();
  const win = made[0];
  win.finishLoad();
  assert.equal(win.visible, true);
  box.toggle();
  assert.equal(win.visible, false);
  setBackground('#fafafa');
  box.toggle();
  assert.equal(made.length, 1);
  assert.equal(win.background, '#fafafa');
  assert.deepEqual(win.sent.at(-1), ['maxwell:quick-show', { background: '#fafafa', theme: 'ink' }], 'sent at once when already loaded');
  win.emit('blur');
  assert.equal(win.visible, false);
  // Closed by Windows: the next show makes a new one.
  win.emit('closed');
  assert.equal(box.window(), null);
  box.show();
  assert.equal(made.length, 2);
});

test('only the box itself can submit, cancel or open Maxwell, and only valid text is sent', () => {
  const { box, made, ipc, sent, from, opened } = setup();
  box.show();
  const win = made[0];
  // Another page, or a frame inside the box, is ignored.
  const stranger = new EventEmitter();
  ipc.emit('maxwell:quick-submit', { sender: stranger, senderFrame: win.webContents.mainFrame }, { text: 'Hi' });
  ipc.emit('maxwell:quick-submit', { sender: win.webContents, senderFrame: { name: 'child' } }, { text: 'Hi' });
  ipc.emit('maxwell:quick-open', { sender: stranger, senderFrame: null });
  ipc.emit('maxwell:quick-cancel', { sender: stranger, senderFrame: null });
  assert.deepEqual(sent, []);
  assert.equal(opened(), 0);
  assert.equal(win.visible, true);
  // Empty or malformed text keeps the box open.
  ipc.emit('maxwell:quick-submit', from(win), { text: '   ' });
  ipc.emit('maxwell:quick-submit', from(win), 'Hi');
  assert.deepEqual(sent, []);
  assert.equal(win.visible, true);
  ipc.emit('maxwell:quick-submit', from(win), { text: ' Plan the week\r\n', temporary: true });
  assert.deepEqual(sent, [{ text: 'Plan the week', temporary: true }]);
  assert.equal(win.visible, false);
  box.show();
  ipc.emit('maxwell:quick-cancel', from(win));
  assert.equal(win.visible, false);
  box.show();
  ipc.emit('maxwell:quick-open', from(win));
  assert.equal(opened(), 1);
  assert.equal(win.visible, false);
});

test('destroy removes the listeners and the window; with no display it falls back', () => {
  const { box, made, ipc } = setup();
  assert.equal(ipc.listenerCount('maxwell:quick-submit'), 1);
  box.show();
  box.destroy();
  assert.equal(made[0].destroyed, true);
  for (const name of ['maxwell:quick-submit', 'maxwell:quick-cancel', 'maxwell:quick-open']) assert.equal(ipc.listenerCount(name), 0);
  // A screen module without a nearest display uses the primary one, then a default.
  const f = fakeElectron();
  f.electron.screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => null, getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 1000 } }) };
  const other = quick.createQuickEntry({ electron: f.electron, info: () => ({ background: '#000' }), submit() {}, openMain() {} });
  other.show();
  assert.deepEqual(f.made[0].bounds, { x: 180, y: 240, width: quick.WIDTH, height: quick.HEIGHT });
  other.destroy();
});
