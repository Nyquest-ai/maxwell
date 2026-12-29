'use strict';
// The context meter for API assistants (0.98). An API reply reports the tokens of each
// call; the model's context window comes only from the provider's own model list
// (Anthropic max_input_tokens, xAI context_length, Gemini inputTokenLimit, and the
// same names from OpenAI-compatible servers that send them) or, for a local model,
// from the context size set in Settings. OpenAI's list has no window, so OpenAI chats
// show no meter rather than a guess. Windows are kept in the profile per assistant
// and model; listing models sends no conversation.
const { localContext } = require('./core.cjs');

const MIN = 1024, MAX = 10_000_000, PER_PROVIDER = 400;
const FIELDS = ['max_input_tokens', 'context_length', 'context_window', 'inputTokenLimit', 'input_token_limit', 'max_context_length'];
const size = n => Number.isSafeInteger(n) && n >= MIN && n <= MAX;
const modelId = id => typeof id === 'string' && /^[^\x00-\x1F\x7F<>]{1,256}$/.test(id) ? id.replace(/^models\//, '') : '';

// { model: window } from a /models response's data array.
function fromList(data) {
  const out = {};
  for (const m of Array.isArray(data) ? data.slice(0, 1000) : []) {
    const id = modelId(m?.id ?? m?.name);
    if (!id) continue;
    const n = FIELDS.map(f => m[f] ?? m.top_provider?.[f]).find(size);
    if (n) out[id] = n;
  }
  return out;
}
function remember(db, provider, windows) {
  const entries = Object.entries(windows || {}).filter(([k, v]) => modelId(k) && size(v)).slice(0, PER_PROVIDER);
  if (!entries.length) return false;
  db.modelWindows ||= {};
  db.modelWindows[provider] = Object.fromEntries(entries);
  return true;
}
function windowFor(db, provider, model) {
  if (provider === 'local') return localContext(db.prefs);
  const id = modelId(model);
  return id && size(db.modelWindows?.[provider]?.[id]) ? db.modelWindows[provider][id] : 0;
}
// { used, size } for an API reply: its last call's input and output against the window.
function contextFor(db, provider, model, response) {
  const u = response?.usage;
  const used = Number.isSafeInteger(response?.lastCall) ? response.lastCall : u && Number.isSafeInteger(u.input) && Number.isSafeInteger(u.output) ? u.input + u.output : NaN;
  const window = windowFor(db, provider, model);
  return Number.isSafeInteger(used) && used > 0 && window ? { used, size: window } : undefined;
}
// Profile check on start.
function restore(db) {
  if (db.modelWindows === undefined) return;
  if (!db.modelWindows || typeof db.modelWindows !== 'object' || Array.isArray(db.modelWindows)) { delete db.modelWindows; return; }
  for (const [provider, list] of Object.entries(db.modelWindows)) {
    if (!/^[a-z]{2,20}$/.test(provider) || !list || typeof list !== 'object' || Array.isArray(list)) { delete db.modelWindows[provider]; continue; }
    for (const [k, v] of Object.entries(list)) if (!modelId(k) || modelId(k) !== k || !size(v)) delete list[k];
    if (!Object.keys(list).length) delete db.modelWindows[provider];
  }
}

module.exports = { FIELDS, fromList, remember, windowFor, contextFor, restore };
