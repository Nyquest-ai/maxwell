'use strict';
// Maxwell's side of an MCP App (0.97): JSON-RPC over postMessage with the page in the
// sandboxed frame. Requests from anything but that frame are ignored. Everything the
// page asks for goes through appBridge, where the main process checks and asks you.
(async () => {
  const $ = s => document.querySelector(s);
  let info;
  try { info = await window.appBridge.call('info'); }
  catch (e) { $('#main').innerHTML = '<p id="error"></p>'; $('#error').textContent = e.message; return; }
  document.documentElement.dataset.theme = info.theme;
  $('#title').textContent = info.server + ' · ' + info.tool.name;
  document.title = info.tool.name;
  const main = $('#main');
  if (info.border) main.classList.add('border');
  const frame = document.createElement('iframe');
  // Scripts and forms only: no same-origin access, pop-ups, downloads or top navigation.
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  frame.title = info.tool.name;
  frame.src = info.frame;
  main.append(frame);
  const post = message => frame.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const notify = (method, params) => post({ method, params });
  let initialized = false;
  const context = () => ({ theme: info.theme, displayMode: 'inline', availableDisplayModes: ['inline'], platform: 'desktop', locale: info.locale,
    userAgent: 'Maxwell/' + info.version, toolInfo: { tool: info.tool }, containerDimensions: { maxHeight: 1400 } });
  const texts = content => (Array.isArray(content) ? content : [content]).filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n\n');
  window.addEventListener('message', async event => {
    if (event.source !== frame.contentWindow) return;
    const m = event.data;
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return;
    const has = m.id !== undefined && m.id !== null;
    const reply = result => { if (has) post({ id: m.id, result }); };
    const fail = (code, message) => { if (has) post({ id: m.id, error: { code, message: String(message).slice(0, 400) } }); };
    const p = m.params && typeof m.params === 'object' ? m.params : {};
    try {
      switch (m.method) {
        case 'ui/initialize':
          return reply({ protocolVersion: info.protocol, hostInfo: { name: 'Maxwell', version: info.version },
            hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, message: { text: {} } }, hostContext: context() });
        case 'ui/notifications/initialized':
          if (initialized) return;
          initialized = true;
          notify('ui/notifications/tool-input', { arguments: info.input || {} });
          if (info.result) notify('ui/notifications/tool-result', info.result);
          return;
        case 'tools/call':
          return reply(await window.appBridge.call('callTool', { name: p.name, arguments: p.arguments || {} }));
        case 'resources/read':
          return reply(await window.appBridge.call('readResource', { uri: p.uri }));
        case 'ui/open-link':
          await window.appBridge.call('openLink', { url: p.url });
          return reply({});
        case 'ui/message':
          await window.appBridge.call('message', { text: texts(p.content) });
          return reply({});
        case 'ui/update-model-context':
          return reply({});
        case 'ui/request-display-mode':
          return reply({ mode: 'inline' });
        case 'ui/notifications/size-changed':
          if (Number.isFinite(p.height)) window.appBridge.call('resize', { height: p.height }).catch(() => {});
          return;
        case 'ping':
          return reply({});
        case 'notifications/message':
          return;
        default:
          return fail(-32601, 'Method not found');
      }
    } catch (e) { fail(-32000, e && e.message || 'The request failed.'); }
  });
})();
