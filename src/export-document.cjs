'use strict';
// Save a chat as a web page or PDF (0.91). The window builds the page
// (src/export-doc.js); this asks where to save it and writes it. A PDF is
// printed from a hidden window that runs no script, loads nothing from outside
// and cannot navigate, then the temporary page is removed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_HTML = 40 * 1024 * 1024;
const FORMATS = {
  html: { name: 'Web page', extensions: ['html'] },
  pdf: { name: 'PDF', extensions: ['pdf'] }
};

function checkRequest(data) {
  const format = data?.format, html = data?.html;
  if (!Object.hasOwn(FORMATS, format)) throw Error('Choose HTML or PDF.');
  if (typeof html !== 'string' || !html.startsWith('<!doctype html>') || html.length > MAX_HTML) throw Error('This chat could not be laid out for export.');
  // The page carries its own lock: no script, no outside loads.
  if (!html.includes('content="default-src \'none\'; style-src \'unsafe-inline\'"')) throw Error('This chat could not be laid out for export.');
  return { format, html, title: typeof data.title === 'string' ? data.title : '' };
}

// A safe default file name from the chat title.
function fileName(title, format) {
  const base = String(title || '').replace(/[\u0000-\u001f<>:"/\\|?*\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80)
    || 'Maxwell conversation';
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base);
  return (reserved ? base + ' chat' : base) + '.' + format;
}

async function printPdf({ BrowserWindow, session, html, pageSize = 'Letter' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-export-'));
  const file = path.join(dir, 'chat.html');
  fs.writeFileSync(file, html, 'utf8');
  const partition = 'maxwell-export-' + process.pid;
  const ses = session?.fromPartition(partition, { cache: false });
  const page = require('node:url').pathToFileURL(file).href;
  ses?.webRequest.onBeforeRequest((details, done) => done({ cancel: details.url !== page }));
  const win = new BrowserWindow({ show: false, width: 900, height: 1100,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      images: false, spellcheck: false, devTools: false, ...(ses && { session: ses }) } });
  try {
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadFile(file);
    return await win.webContents.printToPDF({ pageSize, printBackground: true, margins: { marginType: 'default' } });
  } finally {
    if (!win.isDestroyed()) win.destroy();
    ses?.webRequest.onBeforeRequest(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Returns the saved path, or '' when the save dialog was cancelled.
async function saveDocument({ electron, win, data }) {
  const { format, html, title } = checkRequest(data);
  const d = await electron.dialog.showSaveDialog(win, { defaultPath: fileName(title, format), filters: [FORMATS[format]] });
  if (d.canceled || !d.filePath) return '';
  if (format === 'html') fs.writeFileSync(d.filePath, html, 'utf8');
  else fs.writeFileSync(d.filePath, await printPdf({ BrowserWindow: electron.BrowserWindow, session: electron.session, html }));
  return d.filePath;
}

module.exports = { MAX_HTML, FORMATS, checkRequest, fileName, printPdf, saveDocument };
