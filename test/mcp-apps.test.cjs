'use strict';
// 0.97.0: MCP Apps (SEP-1865). A tool's own page, shown in a separate sandboxed window;
// and the 2026-07-28 multi round-trip pause, explained instead of a protocol error.
const test = require('node:test');
const assert = require('node:assert/strict');
const { McpClient, appUi, appCsp, origins } = require('../src/mcp-client.cjs');
const apps = require('../src/mcp-apps.cjs');
const { initial, current } = require('../src/core.cjs');
const { Extensions } = require('../src/extensions.cjs');

const discovery = { supportedVersions: ['2026-07-28'], capabilities: { tools: {}, resources: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'Pages', version: '1' } } };
const ok = (req, result) => Response.json({ jsonrpc: '2.0', id: req.id, result });
const schema = { type: 'object' };
const TOOLS = [
  { name: 'show', description: 'Shows a chart', inputSchema: schema, _meta: { ui: { resourceUri: 'ui://pages/chart', visibility: ['model', 'app'] } } },
  { name: 'refresh', description: 'Only for the page', inputSchema: schema, _meta: { ui: { resourceUri: 'ui://pages/chart', visibility: ['app'] } } },
  { name: 'secret_model', description: 'Only for the model', inputSchema: schema, _meta: { ui: { visibility: ['model'] } } },
  { name: 'legacy', description: 'Old key', inputSchema: schema, _meta: { 'ui/resourceUri': 'ui://pages/old' } },
  { name: 'plain', description: 'No page', inputSchema: schema }
];
const PAGE = '<!doctype html><p>chart</p>';
function serve(t, extra = () => null) {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, opts) => {
    const msg = opts.body ? JSON.parse(opts.body) : {};
    calls.push(msg);
    const custom = extra(msg);
    if (custom) return custom;
    if (msg.method === 'server/discover') return ok(msg, discovery);
    if (msg.method === 'tools/list') return ok(msg, { tools: TOOLS });
    if (msg.method === 'resources/list') return ok(msg, { resources: [] });
    if (msg.method === 'resources/templates/list') return ok(msg, { resourceTemplates: [] });
    if (msg.method === 'resources/read') return ok(msg, { contents: [{ uri: msg.params.uri, mimeType: 'text/html;profile=mcp-app', text: PAGE,
      _meta: { ui: { csp: { connectDomains: ['https://api.example.com', 'http://plain.example.com', 'javascript:alert(1)'], resourceDomains: ['https://cdn.example.com', '*.static.example.com'] }, prefersBorder: false } } }] });
    if (msg.method === 'tools/call') return ok(msg, { content: [{ type: 'text', text: 'ran ' + msg.params.name }], structuredContent: { points: [1, 2, 3] }, _meta: { note: 'x' } });
    return Response.json({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no' } });
  });
  return calls;
}
async function connected(t) {
  const c = new McpClient({ transport: 'http', url: 'https://example.invalid/mcp' });
  t.after(() => c.close());
  await c.connect();
  return c;
}

test('tool page metadata: the current and deprecated keys, and who may call the tool', () => {
  assert.deepEqual(appUi({ ui: { resourceUri: 'ui://a/b', visibility: ['app'] } }), { resourceUri: 'ui://a/b', visibility: ['app'] });
  assert.deepEqual(appUi({ 'ui/resourceUri': 'ui://a/b' }), { resourceUri: 'ui://a/b', visibility: ['model', 'app'] });
  assert.equal(appUi({ ui: { resourceUri: 'https://evil.example/page' } }), null, 'only ui:// pages');
  assert.deepEqual(appUi({ ui: { visibility: ['nobody'] } }), null, 'an unknown visibility falls back to both');
  assert.equal(appUi(undefined), null);
  assert.deepEqual(origins(['https://a.example.com', 'http://b.example.com', 'c.example.com/x', 'javascript:1', '*.d.example.com', 'e.example.com:8443', 'localhost']),
    ['a.example.com', '*.d.example.com', 'e.example.com:8443']);
  assert.deepEqual(appCsp({}), { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] });
});

test('tools only a page may call stay out of the model’s list and cannot be called by the model', async t => {
  const calls = serve(t);
  const c = await connected(t);
  const items = await c.list();
  assert.deepEqual(items.tools.map(x => x.name), ['show', 'secret_model', 'legacy', 'plain']);
  assert.deepEqual(items.appTools.map(x => x.name), ['refresh']);
  assert.deepEqual(items.tools[0].ui, { resourceUri: 'ui://pages/chart', visibility: ['model', 'app'] });
  await assert.rejects(c.callTool('refresh', {}), /only for its own page/);
  await assert.rejects(c.callTool('secret_model', {}, { app: true }), /cannot be called from its page/);
  assert.equal(calls.filter(m => m.method === 'tools/call').length, 0, 'nothing reached the server');
  const fromPage = await c.callTool('refresh', {}, { app: true, raw: true });
  assert.deepEqual(fromPage.raw, { content: [{ type: 'text', text: 'ran refresh' }], isError: false, structuredContent: { points: [1, 2, 3] }, _meta: { note: 'x' } });
  const plain = await c.callTool('plain', {});
  assert.equal(plain.raw, undefined, 'raw results only when asked');
});

test('a page is read only for a listed tool, as MCP App HTML, with https domains only', async t => {
  serve(t, msg => msg.method === 'resources/read' && msg.params.uri === 'ui://pages/old'
    ? ok(msg, { contents: [{ uri: msg.params.uri, mimeType: 'text/html', text: '<p>not an app</p>' }] }) : null);
  const c = await connected(t);
  await c.list();
  const page = await c.readUi('ui://pages/chart');
  assert.equal(page.html, PAGE);
  assert.deepEqual(page.csp, { connectDomains: ['api.example.com'], resourceDomains: ['cdn.example.com', '*.static.example.com'], frameDomains: [], baseUriDomains: [] });
  assert.equal(page.prefersBorder, false);
  await assert.rejects(c.readUi('ui://pages/unlisted'), /choose a tool with a page/);
  await assert.rejects(c.readUi('ui://pages/old'), /not an MCP App/);
  assert.equal(c.uiFor('show').resourceUri, 'ui://pages/chart');
});

test('a server pausing for input (2026-07-28 multi round-trip) gets a plain explanation', async t => {
  serve(t, msg => msg.method === 'tools/call' ? ok(msg, { resultType: 'input_required', inputRequests: { a: { method: 'elicitation/create' } }, requestState: 'x' }) : null);
  const c = await connected(t);
  await c.list();
  await assert.rejects(c.callTool('plain', {}), /paused to ask for more input, such as a sign-in, a choice or a form/);
});

test('the page’s policy starts from the spec default and adds only declared https domains', () => {
  assert.equal(apps.frameCsp({}), "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; worker-src 'none'");
  const csp = apps.frameCsp({ connectDomains: ['api.example.com'], resourceDomains: ['*.cdn.example.com'], frameDomains: [], baseUriDomains: [] });
  assert.match(csp, /script-src 'self' 'unsafe-inline' https:\/\/\*\.cdn\.example\.com;/);
  assert.match(csp, /connect-src https:\/\/api\.example\.com;/);
  assert.match(apps.viewerCsp('a'.repeat(24)), /frame-src maxwell-app:\/\/faaaaaaaaaaaaaaaaaaaaaaaa;/);
});

test('an app window may reach only its own page, Maxwell’s host page and its declared domains', () => {
  const app = { token: 'b'.repeat(24), csp: { resourceDomains: ['*.cdn.example.com'], connectDomains: ['api.example.com'], frameDomains: [] } };
  for (const url of ['https://api.example.com/v1', 'https://x.cdn.example.com/lib.js', 'maxwell-app://host/mcp-app.js', 'maxwell-app://f' + app.token + '/', 'data:image/png;base64,AA', 'blob:maxwell-app://x/1'])
    assert.equal(apps.allowed(url, app), true, url);
  for (const url of ['https://cdn.example.com/lib.js', 'https://evil.example/', 'http://api.example.com/', 'wss://api.example.com/', 'file:///C:/Windows/win.ini',
    'maxwell-app://f' + 'c'.repeat(24) + '/', 'https://user:pw@api.example.com/', 'gambit-file://asset/x', 'not a url'])
    assert.equal(apps.allowed(url, app), false, url);
  assert.equal(apps.allowed('https://api.example.com/', null), false, 'an unknown window gets nothing from outside');
});

test('the scheme serves a window’s host page and page only while it is open, with their policies', () => {
  const token = 'd'.repeat(24);
  apps._apps.set(token, { token, html: '<p>hi</p>', csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] } });
  try {
    const read = f => Buffer.from('file:' + f);
    const host = apps.serve('maxwell-app://host/' + token + '/', read);
    assert.equal(host.status, 200);
    assert.equal(String(host.body), 'file:mcp-app.html');
    assert.match(host.headers['Content-Security-Policy'], /frame-src maxwell-app:\/\/fd{24};/);
    const page = apps.serve('maxwell-app://f' + token + '/', read);
    assert.equal(String(page.body), '<p>hi</p>');
    assert.match(page.headers['Content-Security-Policy'], /^default-src 'none'; script-src 'self' 'unsafe-inline'; /);
    assert.equal(page.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(String(apps.serve('maxwell-app://host/mcp-app.js', read).body), 'file:mcp-app.js');
    for (const url of ['maxwell-app://host/' + 'e'.repeat(24) + '/', 'maxwell-app://f' + token + '/other', 'maxwell-app://f' + token + '/?x=1', 'maxwell-app://host/../main.cjs', 'maxwell-app://host/preload.cjs'])
      assert.equal(apps.serve(url, read).status, 404, url);
  } finally { apps._apps.delete(token); }
  assert.equal(apps.serve('maxwell-app://f' + token + '/').status, 404, 'closed windows serve nothing');
});

test('Plugins & MCP: a tool with a page offers Open page, asks first, and its page calls tools as the app', async t => {
  const db = initial();
  db.mcpServers = [{ key: 'k1', name: 'Pages', config: { transport: 'http', url: 'https://example.invalid/mcp' } }];
  const events = { reviews: [], calls: [], opened: [], pushed: [] };
  class FakeClient {
    async connect() { this.connected = true; return { serverInfo: { name: 'Pages', version: '1' } }; }
    async list() { return { tools: [{ name: 'show', description: 'Chart', inputSchema: schema, ui: { resourceUri: 'ui://pages/chart', visibility: ['model', 'app'] } }], appTools: [], resources: [], templates: [], prompts: [] }; }
    uiFor(name) { return name === 'show' ? { resourceUri: 'ui://pages/chart', visibility: ['model', 'app'] } : null; }
    async callTool(name, args, options) { events.calls.push({ name, args, app: !!options?.app, raw: !!options?.raw }); return { text: 'ran', isError: false, truncated: false, ...(options?.raw && { raw: { content: [{ type: 'text', text: 'ran' }], isError: false } }) }; }
    async readUi(uri) { return { uri, html: PAGE, csp: { connectDomains: ['api.example.com'], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, prefersBorder: true }; }
    async readResource(uri) { return { text: 'resource ' + uri }; }
    async close() { this.connected = false; }
  }
  const host = { db, jobs: new Map(), dialog: { reviewExtension: async r => { events.reviews.push(r); return true; } },
    push: (name, value) => events.pushed.push([name, value]), openApp: spec => events.opened.push(spec) };
  const ext = host.extensions = new Extensions(host, FakeClient);
  t.after(() => ext.close());
  const chat = current(db);
  const cmd = (action, data = {}) => ext.command({ uuid: chat.uuid, id: chat.id, key: 'k1', action, ...data });
  await cmd('connect');
  const result = await cmd('execute', { group: 'tools', item: 'show', args: { range: 'week' } });
  assert.equal(result.text, 'ran');
  assert.equal(result.raw, undefined, 'the raw result stays in the main process');
  assert.equal(result.app.uri, 'ui://pages/chart');
  assert.deepEqual(events.calls[0], { name: 'show', args: { range: 'week' }, app: false, raw: true });
  const listed = await cmd('appRuns');
  assert.deepEqual(listed.map(r => [r.server, r.tool, r.live]), [['Pages', 'show', true]]);
  await cmd('openApp', { run: result.app.run });
  assert.match(events.reviews.at(-1).message, /Open the page for show from Pages\?/);
  assert.match(events.reviews.at(-1).detail, /except: api\.example\.com/);
  const spec = events.opened[0];
  assert.equal(spec.server, 'Pages');
  assert.deepEqual(spec.input, { range: 'week' });
  assert.deepEqual(spec.result, { content: [{ type: 'text', text: 'ran' }], isError: false });
  assert.equal(spec.tool.name, 'show');
  assert.deepEqual(await spec.callTool('refresh', { a: 1 }), { content: [{ type: 'text', text: 'ran' }], isError: false });
  assert.deepEqual(events.calls.at(-1), { name: 'refresh', args: { a: 1 }, app: true, raw: true });
  assert.deepEqual(await spec.readResource('ui://pages/data'), { contents: [{ uri: 'ui://pages/data', mimeType: 'text/plain', text: 'resource ui://pages/data' }] });
  spec.onMessage('Summarize this chart');
  assert.deepEqual(events.pushed.at(-1), ['appMessage', { uuid: chat.uuid, server: 'Pages', text: 'Summarize this chart' }]);
  // Declining the review opens nothing.
  host.dialog.reviewExtension = async () => false;
  await assert.rejects(cmd('openApp', { run: result.app.run }), /Cancelled/);
  assert.equal(events.opened.length, 1);
  await assert.rejects(cmd('openApp', { run: 'nope' }), /no longer here/);
  // After a disconnect the page cannot reach the server.
  host.dialog.reviewExtension = async () => true;
  await cmd('disconnect');
  await assert.rejects(spec.callTool('refresh', {}), /disconnected/);
});

test('a tool page is dark or light to match the Maxwell theme, whatever the theme is called', () => {
  const { colors } = require('../src/appearance.cjs');
  assert.deepEqual(Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, apps.shade(v)])),
    { ink: 'dark', plum: 'dark', sage: 'light', sand: 'light', light: 'light', dark: 'dark' });
  assert.equal(apps.shade(undefined), 'dark');
});
