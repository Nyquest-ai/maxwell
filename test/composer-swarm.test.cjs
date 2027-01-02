'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Render the real toolbar and launcher without an Electron profile or any assistants.
const source = ['swarm-ui', 'ui'].map(name => fs.readFileSync(require.resolve('../src/' + name + '.js'), 'utf8')).join('\n');
function setup(draft, info = () => ({ kind: 'scratch' })) {
  const chat = { uuid: 'here', id: 'codex', draft, files: [], turns: [] };
  const fixture = { chat, labels: { codex: 'Codex' }, prefs: {}, swarms: [], configs: {}, connections: {}, usage: {} };
  const calls = [], nodes = new Map();
  function element() {
    return { style: {}, dataset: {}, classList: { add() {}, toggle() {} }, addEventListener() {},
      setAttribute() {}, replaceChildren() {}, querySelector: element, focus() {}, showModal() { this.open = true; } };
  }
  function get(selector) {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  }
  const box = get('#message'), popup = get('#popup');
  box.value = draft;
  const renderer = vm.runInNewContext(source + `
    state=fixture;
    for(const id of all){state.connections[id]={available:false};state.configs[id]={};state.usage[id]={};}
    drawSelectors=notices=draw=()=>{};
    ({composer,act,incomingSwarm})`, {
    fixture, document: { querySelector: get, querySelectorAll: () => [], addEventListener() {} },
    window: { relay: { onEvent() {}, async call(op, data) {
      if (op === 'view') return new Promise(() => {});
      calls.push([op, data]);
      if (op === 'swarmInfo') return info();
      assert.equal(op, 'draft');
    } } },
    setInterval() {}, setTimeout() {}, clearTimeout() {}, Option: function() {},
    saveProject() {}, activeChoice() {}, apiChip: () => '', icon: () => '', logo: () => '',
    animationIntent: () => null, selectedTool: () => true, gambitMark: () => '', themeSample: '', applyTheme() {}
  });
  function click() {
    renderer.composer();
    const buttons = get('#tools').innerHTML.match(/<button [^>]*data-do="composeSwarm"[^>]*>/g);
    assert.equal(buttons?.length, 1);
    assert.match(buttons[0], /aria-label="[^"]*swarm/i);
    return renderer.act('composeSwarm');
  }
  return { click, box, chat, popup, calls, incomingSwarm: renderer.incomingSwarm };
}

test('the composer Swarm button moves a goal into the launcher without starting a run', async () => {
  const goal = 'a'.repeat(8000);
  const f = setup('  ' + goal + '\n');
  await f.click();
  assert.ok(f.popup.open);
  assert.ok(f.popup.innerHTML.includes('>' + goal + '</textarea>'));
  assert.equal(f.box.value, '');
  assert.equal(f.chat.draft, '');
  assert.deepEqual(f.calls.map(([op]) => op), ['swarmInfo', 'draft']);
  assert.equal(f.calls[1][1].text, '');
});

test('a blank composer opens Swarm without writing a draft', async () => {
  const f = setup('');
  await f.click();
  assert.match(f.popup.innerHTML, /id="swarmGoal"[^>]*><\/textarea>/);
  assert.deepEqual(f.calls.map(([op]) => op), ['swarmInfo']);
});

test('the composer button shows a running swarm and leaves this chat’s draft alone', async () => {
  const f = setup('Keep this message');
  f.incomingSwarm({ uuid: 'run', chatId: 'other', status: 'running', goal: 'Review', workers: [] });
  await f.click();
  assert.match(f.popup.innerHTML, /id="swarmBoard"/);
  assert.equal(f.box.value, 'Keep this message');
  assert.deepEqual(f.calls, []);
});

test('a goal that would be cut off stays in the composer', async () => {
  const draft = 'x'.repeat(8001);
  const f = setup(draft);
  await assert.rejects(f.click(), /8,000/);
  assert.equal(f.box.value, draft);
  assert.equal(f.chat.draft, draft);
  assert.deepEqual(f.calls, []);
});

test('a failed launcher leaves the original draft intact', async () => {
  const f = setup('Keep this message', () => { throw Error('Cannot load swarm'); });
  await assert.rejects(f.click(), /Cannot load swarm/);
  assert.equal(f.box.value, 'Keep this message');
  assert.equal(f.chat.draft, 'Keep this message');
  assert.deepEqual(f.calls.map(([op]) => op), ['swarmInfo']);
});

test('typing while Swarm opens keeps the new text in the composer', async () => {
  const f = setup('Original goal', () => {
    f.box.value = 'New message';
    return { kind: 'scratch' };
  });
  await f.click();
  assert.match(f.popup.innerHTML, />Original goal<\/textarea>/);
  assert.equal(f.box.value, 'New message');
  assert.deepEqual(f.calls.map(([op]) => op), ['swarmInfo']);
});

test('switching chats while Swarm opens keeps the goal out of the other chat', async () => {
  const f = setup('Private goal', () => {
    f.chat.uuid = 'other';
    return { kind: 'scratch' };
  });
  await assert.rejects(f.click(), /chat or folder changed/);
  assert.ok(!f.popup.open);
  assert.equal(f.chat.draft, 'Private goal');
  assert.deepEqual(f.calls.map(([op]) => op), ['swarmInfo']);
});
