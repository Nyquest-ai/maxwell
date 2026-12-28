'use strict';
// MCP Apps (0.97) in real Electron: a tool's page in its own hidden window. It starts
// the MCP Apps handshake, gets the tool's input and result, calls a tool (approved by a
// stubbed dialog) and reports back through ui/message. It must not reach Maxwell's host
// page, storage or any undeclared site, and an http link is refused without a dialog.
const electron = require('electron');
const { app } = electron;
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-mcp-app-'));
app.setPath('userData', profile);
const src = process.argv.includes('--archive') ? path.join(root, 'dist', 'Maxwell', 'resources/app.asar/src') : path.join(root, 'src');
require(path.join(src, 'file-window.cjs')).registerScheme();
const apps = require(path.join(src, 'mcp-apps.cjs'));

const PAGE = `<!doctype html><meta charset="utf-8"><p id="p">page</p><script>
const out = { blocked: [] }; let id = 0; const pending = {};
const rpc = (method, params) => new Promise(r => { const i = ++id; pending[i] = r; parent.postMessage({ jsonrpc: '2.0', id: i, method, params }, '*'); });
const note = (method, params) => parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
document.addEventListener('securitypolicyviolation', e => out.blocked.push(e.violatedDirective.split(' ')[0] + ' ' + e.blockedURI));
addEventListener('message', e => {
  if (e.source !== parent) return;
  const m = e.data;
  if (m.id && pending[m.id]) { pending[m.id](m); delete pending[m.id]; return; }
  if (m.method === 'ui/notifications/tool-input') out.input = m.params;
  if (m.method === 'ui/notifications/tool-result') { out.result = m.params; finish(); }
});
(async () => {
  const init = await rpc('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'smoke', version: '1' }, appCapabilities: {} });
  out.host = init.result.hostInfo.name; out.mode = init.result.hostContext.displayMode; out.tool = init.result.hostContext.toolInfo.tool.name;
  try { out.parent = parent.document.title; } catch { out.parent = 'blocked'; }
  try { localStorage.setItem('x', '1'); out.storage = 'open'; } catch { out.storage = 'blocked'; }
  try { await fetch('https://example.invalid/data'); out.fetch = 'reached'; } catch { out.fetch = 'blocked'; }
  note('ui/notifications/initialized', {});
})();
async function finish() {
  out.call = (await rpc('tools/call', { name: 'refresh', arguments: { n: 1 } })).result;
  out.unknown = (await rpc('ui/unknown', {})).error?.code;
  out.link = (await rpc('ui/open-link', { url: 'http://insecure.example/' })).error ? 'refused' : 'opened';
  out.mode2 = (await rpc('ui/request-display-mode', { mode: 'fullscreen' })).result?.mode;
  await rpc('ui/message', { role: 'user', content: [{ type: 'text', text: JSON.stringify(out) }] });
}
</script>`;

async function smoke() {
  const asked = [], opened = [], calls = [];
  class Hidden extends electron.BrowserWindow { show() {} }
  const stubbed = { ...electron, BrowserWindow: Hidden,
    dialog: { showMessageBox: async (_win, options) => { asked.push(options.message); return { response: 1 }; } },
    shell: { openExternal: async url => { opened.push(url); } } };
  const message = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('The page did not report back within 30 seconds.')), 30_000);
    const { window } = apps.open({ server: 'Smoke server', theme: 'dark',
      page: { html: PAGE, csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, prefersBorder: true },
      tool: { name: 'show', description: 'Shows', inputSchema: { type: 'object' } }, input: { range: 'week' },
      result: { content: [{ type: 'text', text: 'chart data' }], structuredContent: { points: [1, 2] }, isError: false },
      callTool: async (name, args) => { calls.push([name, args]); return { content: [{ type: 'text', text: 'refreshed' }], isError: false }; },
      readResource: async uri => ({ contents: [{ uri, text: '' }] }),
      onMessage: text => { clearTimeout(timer); resolve({ text, window }); } }, { electron: stubbed });
  });
  const { text, window } = await message;
  const out = JSON.parse(text);
  assert.equal(out.host, 'Maxwell');
  assert.equal(out.mode, 'inline');
  assert.equal(out.tool, 'show');
  assert.deepEqual(out.input, { arguments: { range: 'week' } });
  assert.deepEqual(out.result.structuredContent, { points: [1, 2] });
  console.log('PASS · the page starts the MCP Apps handshake and gets the tool input and result');
  assert.equal(out.parent, 'blocked', 'no access to Maxwell’s host page');
  assert.equal(out.storage, 'blocked', 'no storage');
  assert.equal(out.fetch, 'blocked', 'no undeclared site');
  assert.ok(out.blocked.some(b => b.startsWith('connect-src https://example.invalid')), JSON.stringify(out.blocked));
  console.log('PASS · the page cannot reach Maxwell’s host page, storage or an undeclared site');
  assert.deepEqual(calls, [['refresh', { n: 1 }]]);
  assert.deepEqual(out.call, { content: [{ type: 'text', text: 'refreshed' }], isError: false });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Smoke server’s page wants to run refresh/);
  console.log('PASS · a tool call from the page asks first, then returns the result');
  assert.equal(out.unknown, -32601);
  assert.equal(out.link, 'refused');
  assert.deepEqual(opened, []);
  assert.equal(out.mode2, 'inline');
  console.log('PASS · unknown requests and http links are refused; the page stays inline');
  window.destroy();
}

// Electron still holds the profile here; run-smokes removes the whole temp folder afterwards.
app.whenReady().then(smoke).then(() => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {} app.exit(0); })
  .catch(e => { console.error('FAIL ·', e.stack || e.message); app.exit(1); });
