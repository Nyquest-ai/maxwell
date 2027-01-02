'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fix } = require('../src/spelling.js');

test('fixes all occurrences across lines and preserves spacing, punctuation and case', () => {
  const draft = '  Teh   adress,\n\t“teh”  ADRESS! I recieved teh mesage.  ';
  const expected = '  The   address,\n\t“the”  ADDRESS! I received the message.  ';
  const result = fix(draft);
  assert.equal(result.text, expected);
  assert.equal(result.count, 7);
  assert.equal(fix(expected).count, 0);
});

test('catches swapped, doubled and missing letters beyond the listed misspellings', () => {
  assert.equal(fix('Documetn the keyboaard setings.').text, 'Document the keyboard settings.');
  const clean = 'I chose this form from two options. They are meting out rewards. Maxwell, Codex and OpenAI. Filling and scrapping.';
  assert.equal(fix(clean).text, clean);
});

test('leaves code, commands, identifiers, paths, mentions and addresses intact', () => {
  const literals = [
    '`teh speling`', '```js\nconst teh = "speling";\n```', '~~~\nteh\n~~~',
    'https://example.org/teh?q=speling#teh', 'teh+adn@example.com', '@teh', '#teh',
    '/teh', '--teh', 'src/teh/speling.js', 'C:\\teh\\adn.txt', 'teh.md',
    'my_teh', 'teh2', '2teh', 'tEh', 'éteh', 'teh\u0301', 'teh-adn'
  ].join(' ');
  assert.equal(fix('Teh '+literals+' [teh](teh) adn more.').text, 'The '+literals+' [the](teh) and more.');
  assert.equal(fix('Teh draft\n```\nspeling').text, 'The draft\n```\nspeling');
});

test('maps both ends of a selection as words grow or shrink, including after emoji', () => {
  const draft = '🙂 speling helllo adress';
  const start = draft.indexOf('helllo');
  const fixed = fix(draft, start, draft.length);
  assert.equal(fixed.text.slice(fixed.start, fixed.end), 'hello address');
  assert.equal(fixed.end, fixed.text.length);
  assert.equal(fix(draft, start + 2).start, start + 3);
  assert.equal(fix(draft, 0).start, 0);
});

test('checks the entire message up to the composer limit', () => {
  const draft = 'teh '.repeat(8000);
  const fixed = fix(draft, draft.length);
  assert.equal(fixed.count, 8000);
  assert.equal(fixed.text, 'the '.repeat(8000));
  assert.equal(fixed.start, 32000);
});
