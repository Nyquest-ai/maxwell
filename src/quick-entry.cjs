'use strict';
// Quick entry (0.91), like the Claude app's: Ctrl + Alt + M from any app opens a small
// box over whatever you are doing. Type and press Enter: Maxwell opens on a new chat
// with the message and sends it the usual way (a send that needs a review still asks).
// Escape, or clicking elsewhere, puts it away. The box can only hand over text.
const path = require('node:path');

const WIDTH = 640, HEIGHT = 168, MAX_TEXT = 32000;

// Where the box goes: centred on the display under the pointer, a quarter of the way down.
function placement(display) {
  const area = display?.workArea || { x: 0, y: 0, width: 1280, height: 800 };
  return { x: Math.round(area.x + (area.width - WIDTH) / 2), y: Math.round(area.y + area.height * 0.24), width: WIDTH, height: HEIGHT };
}
// What the box may send back.
function checkSubmit(value) {
  if (!value || typeof value !== 'object' || typeof value.text !== 'string') return null;
  const text = value.text.replace(/\r\n/g, '\n').trim();
  if (!text || text.length > MAX_TEXT) return null;
  return { text, temporary: value.temporary === true };
}

function createQuickEntry({ electron, info, submit, openMain }) {
  const { BrowserWindow, ipcMain, screen } = electron;
  let win = null;
  function make() {
    win = new BrowserWindow({ show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, width: WIDTH, height: HEIGHT, title: 'Maxwell quick entry', backgroundColor: info().background,
      webPreferences: { preload: path.join(__dirname, 'quick-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
        webviewTag: false, devTools: false, spellcheck: true } });
    win.setAlwaysOnTop(true, 'pop-up-menu');
    const web = win.webContents;
    web.on('will-navigate', event => event.preventDefault());
    web.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('blur', () => hide());
    win.on('closed', () => { win = null; });
    win.loadFile(path.join(__dirname, 'quick.html'));
    return win;
  }
  const fromBox = event => win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  const onSubmit = (event, value) => {
    if (!fromBox(event)) return;
    const message = checkSubmit(value);
    if (!message) return;
    hide();
    submit(message);
  };
  const onCancel = event => { if (fromBox(event)) hide(); };
  const onOpen = event => { if (fromBox(event)) { hide(); openMain(); } };
  ipcMain.on('maxwell:quick-submit', onSubmit);
  ipcMain.on('maxwell:quick-cancel', onCancel);
  ipcMain.on('maxwell:quick-open', onOpen);
  function show() {
    if (!win || win.isDestroyed()) make();
    const display = screen?.getDisplayNearestPoint?.(screen.getCursorScreenPoint()) || screen?.getPrimaryDisplay?.();
    win.setBounds(placement(display));
    win.setBackgroundColor(info().background);
    const send = () => win.webContents.send('maxwell:quick-show', info());
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
    win.show();
    win.focus();
  }
  function hide() { if (win && !win.isDestroyed() && win.isVisible()) win.hide(); }
  const toggle = () => (win && !win.isDestroyed() && win.isVisible() ? hide() : show());
  function destroy() {
    ipcMain.removeListener('maxwell:quick-submit', onSubmit);
    ipcMain.removeListener('maxwell:quick-cancel', onCancel);
    ipcMain.removeListener('maxwell:quick-open', onOpen);
    if (win && !win.isDestroyed()) win.destroy();
  }
  return { show, hide, toggle, destroy, window: () => win };
}

module.exports = { WIDTH, HEIGHT, MAX_TEXT, placement, checkSubmit, createQuickEntry };
