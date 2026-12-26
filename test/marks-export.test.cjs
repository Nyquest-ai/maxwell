'use strict';
// Bookmarks, tags and HTML/PDF export (0.91).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const marks = require('../src/marks.cjs');
const exportDoc = require('../src/export-doc.js');
const exportDocument = require('../src/export-document.cjs');
const menus = require('../src/menus.js');

test('tags are trimmed, deduplicated, short and few', () => {
  assert.deepEqual(marks.cleanTags(['#Work', 'work', ' a  b ', 7, '', '##', 'x\u0000y']), ['Work', 'a b', 'x y']);
  assert.equal(marks.cleanTags(Array.from({ length: 20 }, (_, i) => 't' + i)).length, marks.MAX_TAGS);
  assert.equal(marks.cleanTags(['y'.repeat(99)])[0].length, marks.TAG_LENGTH);
  assert.deepEqual(marks.cleanTags('work'), []);
  assert.deepEqual(marks.parseTags('work, #ideas\nlater'), ['work', 'ideas', 'later']);
});

test('bookmarks list every chat but temporary ones, and restore keeps only true marks', () => {
  const threads = [
    { uuid: 'a', title: 'Alpha', turns: [{ question: 'one', answer: 'x', bookmarked: true }, { question: 'two' }] },
    { uuid: 'b', title: 'Temp', temporary: true, turns: [{ question: 'secret', bookmarked: true }] },
    { uuid: 'c', title: 'Gamma', turns: [{ question: '', answer: 'reply   only', bookmarked: true }] }
  ];
  assert.deepEqual(marks.bookmarks(threads).map(b => [b.uuid, b.index, b.text]), [['a', 0, 'one'], ['c', 0, 'reply only']]);
  assert.equal(marks.bookmarks(threads, 1).length, 1);
  const db = { threads: [{ tags: ['ok', 3, 'ok'], turns: [{ bookmarked: 'yes' }, { bookmarked: true }] }, { tags: 'bad', turns: [] }] };
  marks.restore(db);
  assert.deepEqual(db.threads[0].tags, ['ok']);
  assert.equal(db.threads[0].turns[0].bookmarked, undefined);
  assert.equal(db.threads[0].turns[1].bookmarked, true);
  assert.equal(db.threads[1].tags, undefined);
});

test('the exported page escapes the chat, runs no script and loads nothing', () => {
  const html = exportDoc.build({ title: '<script>x</script>', notes: 'n', tags: ['a<b'], at: Date.now(),
    turns: [{ label: 'Codex', model: 'gpt', at: 1, question: '<img src=x onerror=alert(1)>', answer: '**hi**', bookmarked: true }],
    files: [{ name: 'f<.txt', text: '</pre><script>' }] }, md => '<p>' + md + '</p>');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(!/<script/i.test(html));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('#a&lt;b'));
  assert.ok(html.includes('★ Bookmarked'));
  assert.ok(html.includes('<p>**hi**</p>'), 'replies come from the sanitizing renderer');
  assert.doesNotThrow(() => exportDocument.checkRequest({ format: 'pdf', html, title: 't' }));
});

test('export requests are checked and file names are safe', () => {
  const html = exportDoc.build({ title: 'T', turns: [] }, x => x);
  assert.throws(() => exportDocument.checkRequest({ format: 'exe', html }), /HTML or PDF/);
  assert.throws(() => exportDocument.checkRequest({ format: 'html', html: '<html>' }), /laid out/);
  assert.throws(() => exportDocument.checkRequest({ format: 'html', html: html.replace("default-src 'none'", 'default-src *') }), /laid out/);
  assert.equal(exportDocument.fileName('a/b:c?', 'pdf'), 'a b c.pdf');
  assert.equal(exportDocument.fileName('  ', 'html'), 'Maxwell conversation.html');
  assert.equal(exportDocument.fileName('CON', 'html'), 'CON chat.html');
  assert.equal(exportDocument.fileName('dots...', 'pdf'), 'dots.pdf');
});

test('saving asks where, writes HTML directly and returns nothing when cancelled', async t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-export-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const html = exportDoc.build({ title: 'Plan', turns: [] }, x => x);
  let asked;
  const electron = { dialog: { showSaveDialog: async (_w, o) => { asked = o; return { canceled: false, filePath: path.join(dir, 'out.html') }; } } };
  assert.equal(await exportDocument.saveDocument({ electron, win: null, data: { format: 'html', html, title: 'Plan' } }), path.join(dir, 'out.html'));
  assert.equal(asked.defaultPath, 'Plan.html');
  assert.equal(fs.readFileSync(path.join(dir, 'out.html'), 'utf8'), html);
  electron.dialog.showSaveDialog = async () => ({ canceled: true });
  assert.equal(await exportDocument.saveDocument({ electron, win: null, data: { format: 'pdf', html, title: 'Plan' } }), '');
});

test('right-click menus offer bookmarks, tags and every export', () => {
  const keys = items => items.flatMap(i => i.submenu ? keys(i.submenu) : i.key ? [i.key + '=' + i.label] : []);
  const reply = keys(menus.spec({ kind: 'turn', part: 'answer', index: 0 }));
  assert.ok(reply.includes('bookmark=Bookmark message'));
  assert.ok(keys(menus.spec({ kind: 'turn', part: 'answer', index: 0, bookmarked: true })).includes('bookmark=Remove bookmark'));
  assert.ok(keys(menus.spec({ kind: 'turn', part: 'question', index: 0 })).includes('bookmark=Bookmark message'));
  assert.ok(!keys(menus.spec({ kind: 'turn', part: 'stream' })).some(k => k.startsWith('bookmark=')));
  const chat = keys(menus.spec({ kind: 'chat', uuid: 'u' }));
  for (const k of ['chat:tags=Tags…', 'chat:export=Markdown…', 'chat:exportHtml=Web page (HTML)…', 'chat:exportPdf=PDF…']) assert.ok(chat.includes(k), k);
});
