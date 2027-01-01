'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { attachReference, ReferenceDialogTimeout } = require('../src/gemini-reference.cjs');

const title = 'Creating content from images and files';
// Exercise the actual isolated script with synthetic elements and a synthetic
// paste event. No clipboard, file, account, network or Electron session.
function fixture() {
  const f = {actions:[], statuses:[], states:[], abort:new AbortController()};
  class Element {
    constructor(parent, selectors, attrs = {}) {
      this.parentElement = parent;
      this.selectors = selectors;
      this.attrs = attrs;
      this.children = [];
      this.isConnected = true;
      parent?.children.push(this);
    }
    getAttribute(key) { return this.attrs[key]; }
    getBoundingClientRect() { return {width:100,height:64}; }
    contains(el) { return this === el || this.children.some(node => node.contains(el)); }
    matches(selector) { return selector.split(',').some(value => this.selectors.includes(value)); }
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); }
    querySelectorAll(selector) {
      return this.children.flatMap(node => node.isConnected ?
        [...(node.matches(selector) ? [node] : []),...node.querySelectorAll(selector)] : []);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
    focus() { document.activeElement = this; }
    click() { f.actions.push('unexpected click'); }
  }
  const document = new Element(null,[]);
  const main = new Element(document,[]);
  const root = new Element(main,[]);
  const editor = new Element(root,[]);
  const location = new URL('https://gemini.google.com/videos');
  editor.innerText = 'Animate the scene';
  const state = {
    root, editor, token:'fixture', stage:'filled', referenceRequested:true,
    videoModeLabel:'deselect videos', composerPage:'/videos', prompt:editor.innerText
  };
  f.state = state;
  f.account = new Element(main,['[aria-label^="Google Account" i]']);
  f.mode = new Element(root,['button'],{'aria-label':'Deselect Videos'});
  f.preview = () => new Element(root,['file-preview']);
  f.dialog = (kind = 'heading', label = title) => {
    main.selectors = ['[inert]'];
    const dialog = new Element(document,['[role="dialog"]']);
    const heading = new Element(dialog,['h2']);
    heading.textContent = label;
    if (kind === 'label') dialog.attrs['aria-label'] = label;
    if (kind === 'labelledby') {
      dialog.attrs['aria-labelledby'] = 'heading';
      document.getElementById = id => id === 'heading' ? heading : null;
    }
    new Element(dialog,['button'],{'aria-label':'Agree'});
    Object.defineProperty(dialog,'textContent',{get(){throw Error('Do not read the dialog body');}});
    return () => {
      dialog.isConnected = false;
      main.selectors = [];
    };
  };
  f.challenge = () => new Element(document,['iframe[src*="recaptcha"]']);
  editor.dispatchEvent = event => {
    f.actions.push(event.type);
    f.files = event.clipboardData.files;
    f.onPaste?.();
  };
  class DataTransfer {
    files = [];
    items = {add:file => this.files.push(file)};
  }
  class ClipboardEvent {
    constructor(type,props) { this.type = type; Object.assign(this,props); }
  }
  const page = vm.createContext({
    document, location, __gambitMedia:state, DataTransfer, ClipboardEvent, File,
    Uint8Array:{fromBase64:data => Buffer.from(data,'base64')}
  });
  page.window = page.top = page;
  f.document = document;
  f.url = () => location.href;
  f.element = (parent,selectors,attrs) => new Element(parent ?? root,selectors,attrs);
  const web = {
    getURL:() => f.url(),
    async executeJavaScriptInIsolatedWorld(world,[{code}],gesture) {
      assert.equal(world,1847);
      assert.equal(gesture,false);
      const result = vm.runInContext(code,page,{timeout:500});
      f.states.push(result);
      f.onStep?.(result);
      return result;
    }
  };
  f.run = (reference = {bytes:Buffer.from('synthetic'),mime:'image/png'}) => attachReference(web,{
    signal:f.abort.signal, reference,
    token:'fixture', world:1847, status:message => { f.statuses.push(message); f.onStatus?.(message); }
  });
  return f;
}

test('one human-cleared notice permits the same preview or one that appears after clearing', async () => {
  await Promise.all(['heading','label','labelledby'].map(async kind => {
    const f = fixture();
    let preview, close, reviews = 0;
    f.onPaste = () => {
      if (kind !== 'label') preview = f.preview();
      close = f.dialog(kind);
    };
    f.onStep = state => {
      if (state === 'review' && ++reviews === 2) {
        assert.equal(f.state.reference,undefined);
        close();
        preview ??= f.preview();
      }
    };
    await f.run();
    assert.deepEqual(f.states,['pasted','review','review','uploading','ready']);
    assert.equal(f.state.reference,preview);
    assert.equal(f.state.editor.innerText,f.state.prompt);
    assert.deepEqual(f.actions,['paste']);
    assert.equal(f.files.length,1);
    assert.equal(f.statuses.length,2);
    assert.match(f.statuses[0],/Creating content from images and files/);
    assert.match(f.statuses[1],/Checking/);
  }));
});

test('a pre-existing dialog, unrelated or multiple dialogs, and challenges never enter review', async () => {
  const before = fixture();
  before.dialog();
  await assert.rejects(before.run(),/before the image/);
  assert.deepEqual(before.actions,[]);
  await Promise.all([
    f => f.dialog('heading',title + ' for paid plans'),
    f => { f.dialog(); f.dialog('label'); },
    f => { f.dialog(); f.challenge(); }
  ].map(async setup => {
    const f = fixture();
    f.onPaste = () => setup(f);
    await assert.rejects(f.run(),/not submitted/);
    assert.deepEqual(f.actions,['paste']);
    assert.deepEqual(f.statuses,[]);
    assert.equal(f.state.reference,undefined);
  }));
});

test('clearing the notice cannot substitute an attachment, edit the prompt, or skip mode and account checks', async () => {
  await Promise.all([
    (f,original) => { original.isConnected = false; f.preview(); },
    (f,original) => { original.isConnected = false; },
    f => f.preview(),
    f => { f.state.editor.innerText = 'Other prompt'; },
    f => { f.account.isConnected = false; },
    f => { f.mode.isConnected = false; }
  ].map(async change => {
    const f = fixture();
    let close, original;
    f.onPaste = () => { original = f.preview(); close = f.dialog(); };
    f.onStep = state => {
      if (state === 'review') { close(); change(f,original); }
    };
    await assert.rejects(f.run(),/not submitted/);
    assert.deepEqual(f.actions,['paste']);
    assert.equal(f.state.reference,undefined);
  }));
});

test('cancellation during review stops immediately with no additional paste or dialog interaction', async () => {
  const f = fixture();
  f.onPaste = () => f.dialog();
  f.onStatus = () => f.abort.abort();
  await assert.rejects(f.run(),{name:'AbortError'});
  assert.deepEqual(f.states,['pasted','review']);
  assert.deepEqual(f.actions,['paste']);
  assert.equal(f.state.reference,undefined);
});

test('a persistent notice times out with a safe, specific error and no resubmission', async t => {
  const f = fixture();
  const now = Date.now;
  let offset = 0;
  t.mock.method(Date,'now',() => now()+offset);
  f.onPaste = () => f.dialog();
  f.onStatus = () => { offset = 120001; };
  await assert.rejects(f.run(),error => error instanceof ReferenceDialogTimeout &&
    error.message.includes(title) && error.message.includes('not submitted'));
  assert.deepEqual(f.actions,['paste']);
  assert.equal(f.statuses.length,1);
  assert.equal(f.state.reference,undefined);
});

test('only a PNG, WebP or JPEG up to 20 MiB is accepted, before the page is touched', async () => {
  for (const reference of [
    {bytes:'synthetic',mime:'image/png'},
    {bytes:Buffer.alloc(0),mime:'image/png'},
    {bytes:Buffer.alloc(20*1024*1024+1),mime:'image/png'},
    {bytes:Buffer.from('synthetic'),mime:'image/gif'},
    {bytes:Buffer.from('synthetic'),mime:'image/svg+xml'}
  ]) {
    const f = fixture();
    await assert.rejects(f.run(reference),/Choose an image up to 20 MiB/);
    assert.deepEqual(f.states,[]);
    assert.deepEqual(f.actions,[]);
  }
  // Exactly 20 MiB is still within the limit.
  const f = fixture();
  f.onPaste = () => f.preview();
  await f.run({bytes:Buffer.alloc(20*1024*1024),mime:'image/png'});
  assert.equal(f.files[0].size,20*1024*1024);
});

test('each accepted type is pasted as one file with the matching name, type and bytes', async () => {
  for (const [mime,name] of [['image/png','reference.png'],['image/jpeg','reference.jpg'],['image/webp','reference.webp']]) {
    const f = fixture();
    f.onPaste = () => f.preview();
    await f.run({bytes:Buffer.from('bytes of '+mime),mime});
    assert.equal(f.files.length,1);
    assert.equal(f.files[0].name,name);
    assert.equal(f.files[0].type,mime);
    assert.equal(await f.files[0].text(),'bytes of '+mime);
  }
});

test('the host refuses to run the page script outside the plain Gemini video or app composer', async () => {
  for (const url of [
    'https://gemini.google.com/videos#frag',
    'https://user:pass@gemini.google.com/videos',
    'https://gemini.google.com.evil.example/videos',
    'http://gemini.google.com/videos',
    'https://gemini.google.com/app/abc123',
    'https://gemini.google.com/settings'
  ]) {
    const f = fixture();
    f.url = () => url;
    await assert.rejects(f.run(),/before the image/,url);
    assert.deepEqual(f.states,[],url);
    assert.deepEqual(f.actions,[],url);
  }
  // Account-scoped and app paths are allowed.
  for (const url of ['https://gemini.google.com/u/1/videos','https://gemini.google.com/app/']) {
    const f = fixture();
    f.url = () => url;
    f.onPaste = () => f.preview();
    await f.run();
    assert.deepEqual(f.actions,['paste'],url);
  }
});

test('the page script declines to paste when the composer is not exactly as the host left it', async () => {
  const cases = {
    'other token': [f => { f.state.token = 'other'; },'wrong'],
    'not requested': [f => { f.state.referenceRequested = false; },'wrong'],
    'not filled': [f => { f.state.stage = 'sent'; },'wrong'],
    'already attached': [f => { f.state.reference = {}; },'wrong'],
    'editor detached': [f => { f.state.editor.isConnected = false; },'changed'],
    'prompt edited': [f => { f.state.editor.innerText = 'Something else'; },'changed'],
    'inline image in prompt': [f => f.element(f.state.editor,['img']),'changed'],
    'other composer page': [f => { f.state.composerPage = '/app'; },'changed'],
    'conversation started': [f => f.element(f.document,['user-query']),'attention'],
    'sign-in form': [f => f.element(f.document,['input[type=password]']),'attention'],
    'quota notice': [f => f.element(f.document,['[data-test-id="quota-exceeded"]']),'attention'],
    'two attachments': [f => { f.preview(); f.preview(); },'ambiguous'],
    'one attachment already': [f => f.preview(),'changed'],
    'video mode off': [f => { f.mode.isConnected = false; },'changed'],
    'signed out': [f => { f.account.isConnected = false; },'attention'],
    'dialog open': [f => f.dialog(),'attention'],
    'editor hidden': [f => { f.state.editor.getBoundingClientRect = () => ({width:0,height:0}); },'changed'],
    'focus refused': [f => { f.state.editor.focus = () => {}; },'changed']
  };
  for (const [name,[setup,expected]] of Object.entries(cases)) {
    const f = fixture();
    setup(f);
    await assert.rejects(f.run(),/before the image/,name);
    assert.deepEqual(f.states,[expected],name);
    assert.deepEqual(f.actions,[],name);
    assert.equal(f.state.pasted,undefined,name);
  }
});

test('hidden sign-in fields and nested preview parts do not block the paste', async () => {
  const f = fixture();
  const hidden = f.element(f.document,['[hidden]']);
  f.element(hidden,['input[type=password]']);
  f.onPaste = () => {
    const preview = f.preview();
    f.element(preview,['[aria-label^="Remove file" i]']);
  };
  await f.run();
  assert.deepEqual(f.states,['pasted','uploading','ready']);
});

test('the image is ready only after uploads finish and the same preview is seen twice', async () => {
  const f = fixture();
  let preview, bar, image, first, steps = 0;
  f.onStep = () => {
    steps++;
    if (steps === 2) {
      preview = first = f.preview();
      bar = f.element(preview,['[role="progressbar"]']);
      image = f.element(preview,['img']);
      Object.assign(image,{complete:false,naturalWidth:0});
    }
    if (steps === 3) bar.isConnected = false;
    if (steps === 4) Object.assign(image,{complete:true,naturalWidth:640});
    if (steps === 5) { first.isConnected = false; preview = f.preview(); }
  };
  await f.run();
  // waiting (no preview), uploading (progress bar), uploading (image still
  // loading), uploading (first sighting), uploading (swapped preview), ready.
  assert.deepEqual(f.states,['pasted','waiting','uploading','uploading','uploading','uploading','ready']);
  assert.equal(f.state.reference,preview);
  assert.notEqual(f.state.reference,first);
  assert.deepEqual(f.actions,['paste']);
});

test('an upload error, a second attachment or a lost paste stops without submitting', async () => {
  const cases = {
    'upload error': [f => { f.preview(); f.element(null,['[role="alert"]']); },'error'],
    'second attachment': [f => { f.preview(); f.preview(); },'ambiguous'],
    'conversation started': [f => { f.preview(); f.element(f.document,['model-response']); },'attention'],
    'paste flag lost': [f => { f.preview(); f.onStep = s => { if (s === 'pasted') f.state.pasted = false; }; },'ambiguous']
  };
  for (const [name,[setup,expected]] of Object.entries(cases)) {
    const f = fixture();
    f.onPaste = () => setup(f);
    await assert.rejects(f.run(),/could not verify the image attachment/,name);
    assert.deepEqual(f.states,['pasted',expected],name);
    assert.deepEqual(f.actions,['paste'],name);
    assert.equal(f.state.reference,undefined,name);
  }
});

test('a preview that is not yet visible keeps waiting until it shows', async () => {
  const f = fixture();
  let preview, steps = 0;
  f.onPaste = () => {
    preview = f.preview();
    preview.getBoundingClientRect = () => ({width:0,height:0});
  };
  f.onStep = () => {
    if (++steps === 3) delete preview.getBoundingClientRect;
  };
  await f.run();
  assert.deepEqual(f.states,['pasted','waiting','waiting','uploading','ready']);
  assert.equal(f.state.reference,preview);
});
