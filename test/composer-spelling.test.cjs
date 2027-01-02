'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Run the caption and action from the renderer with a textarea and a recording relay.
const source = ['spelling', 'ui'].map(name => fs.readFileSync(require.resolve('../src/' + name + '.js'), 'utf8')).join('\n');
function setup(draft) {
  const chat = { uuid: 'here', draft, files: [], turns: [] };
  const fixture = { chat, prefs: {} };
  const calls = [], edits = [], nodes = new Map();
  function get(selector) {
    if (!nodes.has(selector)) nodes.set(selector, { style: {}, dataset: {}, setAttribute() {}, addEventListener() {} });
    return nodes.get(selector);
  }
  const box = get('#message'), caption = get('#caption');
  Object.assign(box, {
    value: draft, maxLength: 32000, selectionStart: 0, selectionEnd: 0,
    addEventListener(type, handler) { if (type === 'input') this.input = handler; },
    focus() { document.activeElement = this; },
    select() { this.setSelectionRange(0, this.value.length); },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  });
  const document = {
    querySelector: get, querySelectorAll: () => [], addEventListener() {},
    execCommand(command, showUI, text) {
      edits.push({ command, showUI, text, focused: document.activeElement === box, start: box.selectionStart, end: box.selectionEnd });
      box.value = text;
      box.setSelectionRange(text.length, text.length);
      box.input();
      return true;
    }
  };
  const renderer = vm.runInNewContext(source + '\nstate=fixture; ({resize,act})', {
    fixture, document, window: { relay: { onEvent() {}, async call(op, data) {
      if (op === 'view') return new Promise(() => {});
      calls.push([op, data?.uuid, data?.text]);
    } } },
    setInterval() {}, setTimeout() {}, clearTimeout() {}, saveProject() {}, icon: () => '',
    animationIntent: () => null, selectedTool: () => true, swarmActive: () => false, swarmHere: () => false
  });
  renderer.resize();
  return { box, caption, chat, prefs: fixture.prefs, calls, edits, resize: renderer.resize, fix: () => renderer.act('fixSpelling') };
}

test('Fix all spelling appears as the user types and disappears on a blank draft', () => {
  const f = setup('');
  assert.doesNotMatch(f.caption.innerHTML, /data-do="fixSpelling"/);
  f.box.value = 'Teh';
  f.box.input();
  assert.match(f.caption.innerHTML, /<button [^>]*data-do="fixSpelling"[^>]*>Fix all spelling<\/button>/);
  f.box.value = ' \n ';
  f.box.input();
  assert.doesNotMatch(f.caption.innerHTML, /data-do="fixSpelling"/);
});

const draft = 'Teh speling is wierd.', corrected = 'The spelling is weird.';
for (const width of [0, 2]) {
  test('one edit fixes the draft and keeps the ' + (width ? 'selection' : 'caret'), async () => {
    const f = setup(draft);
    const before = draft.indexOf('is'), after = corrected.indexOf('is');
    f.box.setSelectionRange(before, before + width);
    const pending = f.fix();
    assert.deepEqual(f.edits, [{ command: 'insertText', showUI: false, text: corrected, focused: true, start: 0, end: draft.length }]);
    assert.equal(f.box.value, corrected);
    assert.equal(f.box.selectionStart, after);
    assert.equal(f.box.selectionEnd, after + width);
    await pending;
    assert.equal(f.chat.draft, corrected);
    assert.deepEqual(f.calls, [['draft', 'here', corrected]]);
  });
}

for (const [reason, text, configure] of [
  ['the draft is correct', corrected],
  ['a correction would exceed the limit', draft, f => { f.box.maxLength = draft.length; }],
  ['spellcheck is off', draft, f => { f.prefs.spellcheck = false; }],
  ['the composer is disabled', draft, f => { f.box.disabled = true; }]
]) {
  test('no edit or save when ' + reason, async () => {
    const f = setup(text);
    configure?.(f);
    f.resize();
    if (f.prefs.spellcheck === false || f.box.disabled) assert.doesNotMatch(f.caption.innerHTML, /data-do="fixSpelling"/);
    await f.fix();
    assert.equal(f.box.value, text);
    assert.equal(f.chat.draft, text);
    assert.deepEqual(f.edits, []);
    assert.deepEqual(f.calls, []);
  });
}
