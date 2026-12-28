'use strict';
// MCP Apps (0.97, SEP-1865): a tool's own page, shown in a window of its own.
//
// The window has an in-memory session of its own (no cookies or storage shared with
// Maxwell or other pages) and loads two things from the maxwell-app: scheme: a small
// host page from Maxwell (mcp-app.html and mcp-app.js), and the server's page in a
// sandboxed iframe on its own origin, with no same-origin access. The page's
// Content-Security-Policy comes from the domains it declares, https only; webRequest
// cancels anything else as a second layer. Permissions, downloads, pop-ups and
// navigation away are refused.
//
// The page talks to the host page with JSON-RPC over postMessage. It may ask Maxwell
// to run its own server's tools (only those the server lets a page call; Maxwell asks
// you first), read the server's resources, open an https link (Maxwell asks first) or
// put text in your message box (never sent by itself).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SCHEME = 'maxwell-app';
const PARTITION = 'mcp-apps';
const PROTOCOL = '2026-01-26';
const HOST_FILES = { '/mcp-app.js': ['mcp-app.js', 'text/javascript; charset=utf-8'] };
const apps = new Map(); // token -> app
const byContents = new Map(); // webContents id -> token

const sources = list => list.map(h => 'https://' + h).join(' ');
// The page's policy: the spec's restrictive default, widened only by declared https domains.
function frameCsp(csp = {}) {
  const r = sources(csp.resourceDomains || []), c = sources(csp.connectDomains || []), f = sources(csp.frameDomains || []), b = sources(csp.baseUriDomains || []);
  const plus = v => v ? ' ' + v : '';
  return ["default-src 'none'", "script-src 'self' 'unsafe-inline'" + plus(r), "style-src 'self' 'unsafe-inline'" + plus(r),
    "img-src 'self' data: blob:" + plus(r), "font-src 'self' data:" + plus(r), "media-src 'self' data: blob:" + plus(r),
    'connect-src ' + (c || "'none'"), 'frame-src ' + (f || "'none'"), 'base-uri ' + (b || "'none'"),
    "form-action 'none'", "object-src 'none'", "worker-src 'none'"].join('; ');
}
const viewerCsp = token => "default-src 'none'; script-src " + SCHEME + "://host; style-src 'unsafe-inline'; img-src data:; frame-src " +
  SCHEME + '://f' + token + "; base-uri 'none'; form-action 'none'; object-src 'none'";
const matches = (host, list) => list.some(d => d.startsWith('*.') ? host.endsWith(d.slice(1)) && host.length > d.length - 1 : host === d);
// Whether one request from an app window may go out.
function allowed(url, app) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  if (u.protocol === SCHEME + ':') return u.host === 'host' || u.host === 'f' + app?.token;
  if (u.protocol !== 'https:' || !app || u.username || u.password) return false;
  const { resourceDomains = [], connectDomains = [], frameDomains = [] } = app.csp || {};
  return matches(u.host.toLowerCase(), [...resourceDomains, ...connectDomains, ...frameDomains]);
}
const headers = (type, csp) => ({ 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': csp });
// One maxwell-app: request: the host page for a window, its script, or a window's page.
function serve(url, read = f => fs.readFileSync(path.join(__dirname, f))) {
  let u;
  try { u = new URL(url); } catch { return { status: 404 }; }
  if (u.protocol !== SCHEME + ':' || u.search || u.username) return { status: 404 };
  if (u.host === 'host') {
    const page = /^\/([0-9a-f]{24})\/$/.exec(u.pathname);
    if (page && apps.has(page[1])) return { status: 200, body: read('mcp-app.html'), headers: headers('text/html; charset=utf-8', viewerCsp(page[1])) };
    const file = Object.hasOwn(HOST_FILES, u.pathname) ? HOST_FILES[u.pathname] : null;
    return file ? { status: 200, body: read(file[0]), headers: headers(file[1], "default-src 'none'") } : { status: 404 };
  }
  const frame = /^f([0-9a-f]{24})$/.exec(u.host), app = frame && apps.get(frame[1]);
  if (!app || u.pathname !== '/') return { status: 404 };
  return { status: 200, body: Buffer.from(app.html, 'utf8'), headers: headers('text/html; charset=utf-8', frameCsp(app.csp)) };
}

let prepared = false;
function prepare(electron) {
  if (prepared) return;
  prepared = true;
  const ses = electron.session.fromPartition(PARTITION);
  ses.protocol.handle(SCHEME, request => {
    const r = serve(request.url);
    return new Response(r.body || null, { status: r.status, headers: r.headers });
  });
  ses.webRequest.onBeforeRequest((details, done) => {
    const token = byContents.get(details.webContentsId);
    done({ cancel: !allowed(details.url, token && apps.get(token)) });
  });
  ses.setPermissionRequestHandler((_web, _permission, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler?.(() => false);
  ses.on('will-download', event => event.preventDefault());
  electron.ipcMain.handle('maxwell:app', async (event, op, data) => {
    const token = byContents.get(event.sender.id), app = token && apps.get(token);
    if (!app || event.senderFrame !== event.sender.mainFrame) throw Error('Invalid origin.');
    try { return { value: await app.handle(op, data && typeof data === 'object' ? data : {}) }; }
    catch (e) { return { error: String(e?.message || 'The request failed.').slice(0, 400) }; }
  });
}

// 'dark' or 'light' from a theme's background colour (#rrggbb), by relative luminance.
function shade(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if (!m) return 'dark';
  const [r, g, b] = m.slice(1).map(h => { const c = parseInt(h, 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.25 ? 'dark' : 'light';
}
const text = (v, n) => typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, n) : '';
// spec: { title, server, page:{html,csp,prefersBorder}, tool:{name,description,inputSchema}, input, result,
//   theme, callTool(name,args), readResource(uri), onMessage(text), parent }
function open(spec, { electron = require('electron') } = {}) {
  prepare(electron);
  const { BrowserWindow, dialog, shell } = electron;
  const token = crypto.randomBytes(12).toString('hex');
  const dark = spec.theme === 'dark';
  const win = new BrowserWindow({ width: 820, height: 640, minWidth: 360, minHeight: 240, show: false, autoHideMenuBar: true,
    title: 'Maxwell · ' + text(spec.server, 80) + ' · ' + text(spec.tool?.name, 80), backgroundColor: dark ? '#191923' : '#ffffff',
    webPreferences: { partition: PARTITION, preload: path.join(__dirname, 'mcp-app-preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, webviewTag: false, spellcheck: false, devTools: false, navigateOnDragDrop: false, safeDialogs: true } });
  const web = win.webContents, contentsId = web.id;
  const allowedTools = new Set();
  let asking = false;
  const ask = async options => {
    if (asking) throw Error('Answer the open question first.');
    asking = true;
    try { return (await dialog.showMessageBox(win, { type: 'question', title: 'Maxwell · MCP App', noLink: true, defaultId: 0, cancelId: 0, ...options })).response; }
    finally { asking = false; }
  };
  const app = { token, html: spec.page.html, csp: spec.page.csp, win,
    async handle(op, data) {
      if (op === 'info') return { server: text(spec.server, 120), tool: spec.tool, input: spec.input ?? {}, result: spec.result ?? null,
        theme: dark ? 'dark' : 'light', frame: SCHEME + '://f' + token + '/', border: spec.page.prefersBorder !== false,
        version: require('../package.json').version, protocol: PROTOCOL, locale: electron.app?.getLocale?.() || 'en-US' };
      if (op === 'callTool') {
        const name = data.name, args = data.arguments ?? {};
        if (typeof name !== 'string' || !name || name.length > 256 || !args || typeof args !== 'object' || Array.isArray(args)) throw Error('Invalid tool call.');
        if (!allowedTools.has(name)) {
          const shown = JSON.stringify(args, null, 2);
          const choice = await ask({ message: text(spec.server, 80) + '’s page wants to run ' + text(name, 120) + '.',
            detail: (shown.length > 1500 ? shown.slice(0, 1500) + '\n…' : shown) + '\n\nThis can change files or external data. The result goes back to the page.',
            buttons: ['Deny', 'Allow once', 'Allow ' + text(name, 60) + ' in this window'] });
          if (choice === 0) throw Error('The user declined this tool call.');
          if (choice === 2) allowedTools.add(name);
        }
        return spec.callTool(name, args);
      }
      if (op === 'readResource') {
        if (typeof data.uri !== 'string' || data.uri.length > 4096) throw Error('Invalid resource.');
        return spec.readResource(data.uri);
      }
      if (op === 'openLink') {
        let u;
        try { u = new URL(data.url); } catch { throw Error('Invalid link.'); }
        if (u.protocol !== 'https:' || u.username || u.password || data.url.length > 2048) throw Error('Maxwell opens only https links.');
        const choice = await ask({ message: 'Open this link in your browser?', detail: u.href + '\n\nThe page from ' + text(spec.server, 80) + ' asked to open it.', buttons: ['Cancel', 'Open link'] });
        if (choice !== 1) throw Error('The user declined to open the link.');
        await shell.openExternal(u.href);
        return {};
      }
      if (op === 'message') {
        const t = typeof data.text === 'string' ? data.text.slice(0, 8000).toWellFormed() : '';
        if (!t.trim()) throw Error('Empty message.');
        spec.onMessage?.(t);
        return {};
      }
      if (op === 'resize') {
        const h = Math.round(Number(data.height));
        if (Number.isFinite(h) && !win.isDestroyed() && !win.isMaximized()) {
          const [w] = win.getContentSize();
          win.setContentSize(w, Math.min(1400, Math.max(200, h + 48)));
        }
        return {};
      }
      throw Error('Unknown request.');
    } };
  apps.set(token, app);
  byContents.set(web.id, token);
  web.setWindowOpenHandler(() => ({ action: 'deny' }));
  web.on('will-navigate', event => event.preventDefault());
  // The page stays on its own origin: no navigation of the frame away from it.
  web.on('will-frame-navigate', event => { if (!event.isMainFrame && event.url !== SCHEME + '://f' + token + '/') event.preventDefault(); });
  web.on('will-attach-webview', event => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.once('closed', () => { apps.delete(token); byContents.delete(contentsId); });
  web.loadURL(SCHEME + '://host/' + token + '/').catch(() => { if (!win.isDestroyed()) win.destroy(); });
  return { token, window: win };
}

module.exports = { SCHEME, PARTITION, PROTOCOL, shade, frameCsp, viewerCsp, allowed, serve, open, _apps: apps };
