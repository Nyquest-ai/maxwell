'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { projectTree, same } = require('../src/project-tree.cjs');

test('Project files follows the active chat and closes even when two chats share a folder',()=>{
  const panel={hidden:true,replaceChildren(){this.cleared=true;}};
  const toggle={hidden:true,setAttribute(name,value){this[name]=value;}};
  const document={querySelector:selector=>({'#treeToggle':toggle,'#projectTree':panel})[selector]};
  const script=fs.readFileSync(path.join(__dirname,'../src/project-tree.js'),'utf8');
  const ui=require('node:vm').runInNewContext(script+'\nprojectTreeUI',{document});
  const chat={uuid:'one',folder:'project'};
  ui.sync(chat);
  assert.equal(toggle.hidden,false);
  assert.equal(panel.hidden,true);
  panel.hidden=false;
  panel.cleared=false;
  ui.sync({...chat});
  assert.equal(panel.hidden,false);
  ui.sync({...chat,uuid:'two'});
  assert.equal(panel.hidden,true);
  assert.equal(panel.cleared,true);
  assert.equal(toggle['aria-expanded'],'false');
  ui.sync({uuid:'two',folder:''});
  assert.equal(toggle.hidden,true);
});

function fixture(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-')));
  t.after(() => fs.rmSync(base, { recursive:true, force:true }));
  const folder = path.join(base,'project');
  fs.mkdirSync(path.join(folder,'src'),{recursive:true});
  fs.writeFileSync(path.join(folder,'a.txt'),'original');
  const chat = {uuid:'one',folder};
  const host = {db:{active:'one',threads:[chat,{uuid:'two',folder}]}};
  const actions = {confirm:async()=>true, preview:files=>files};
  const run = (op,relative='',extra={}) => projectTree(host,op,{...chat,path:relative,...extra},actions);
  return {folder,host,actions,run};
}

test('lists one level with folders first and previews only project files',async t=>{
  const {folder,run}=fixture(t);
  fs.mkdirSync(path.join(folder,'.git'));
  fs.writeFileSync(path.join(folder,'.env'),'private');
  fs.writeFileSync(path.join(folder,'src','b.txt'),'nested');
  assert.deepEqual(await run('treeList'),[{name:'src',directory:true},{name:'a.txt',directory:false}]);
  assert.deepEqual(await run('treeList','src'),[{name:'b.txt',directory:false}]);
  assert.deepEqual(await run('treePreview','src/b.txt'),[path.join(folder,'src','b.txt')]);
  for(const name of ['../outside','.git','.env','src/../a.txt','src\\x',folder,'a.txt:stream'])
    await assert.rejects(run('treePreview',name),/unavailable/);
  await assert.rejects(run('treeList','',{folder:path.dirname(folder)}),/this chat/);
});

test('folder comparisons ignore case only where the file system does',()=>{
  assert.equal(same('c:\\Work\\App','C:\\work\\app\\','win32'),true);
  assert.equal(same('/Users/me/App','/users/me/app','darwin'),true);
  assert.equal(same('/home/me/App','/home/me/app','linux'),false);
  assert.equal(same('C:\\work\\app','C:\\work\\apps','win32'),false);
});

test('a saved folder whose case differs from the disk still lists, copies and trashes',{
  skip:process.platform!=='win32'&&process.platform!=='darwin'&&'case-sensitive file system',
},async t=>{
  const {folder,host,actions}=fixture(t);
  // Change the case of the whole saved path, as a typed or older saved folder might have.
  const other=folder===folder.toUpperCase()?folder.toLowerCase():folder.toUpperCase();
  assert.notEqual(other,folder);
  const chat={uuid:'one',folder:other};
  host.db.threads[0]=chat;
  const trashed=[];
  actions.trash=file=>trashed.push(file);
  const run=(op,relative='',extra={})=>projectTree(host,op,{...chat,path:relative,...extra},actions);
  assert.deepEqual(await run('treeList'),[{name:'src',directory:true},{name:'a.txt',directory:false}]);
  assert.equal(await run('treePaste','src',{source:'a.txt'}),true);
  assert.equal(fs.readFileSync(path.join(folder,'src','a.txt'),'utf8'),'original');
  assert.equal(await run('treeTrash','src/a.txt'),true);
  assert.equal(trashed.length,1);
  assert.equal(same(trashed[0],path.join(folder,'src','a.txt')),true);
  // The renderer may send back either spelling, but never another folder.
  assert.deepEqual(await run('treeList','',{folder}),[{name:'src',directory:true},{name:'a.txt',directory:false}]);
  await assert.rejects(run('treeList','',{folder:path.dirname(folder)}),/this chat/);
});

test('rejects linked folders even when they contain a regular file',async t=>{
  const {folder,run}=fixture(t);
  fs.symlinkSync(path.dirname(folder),path.join(folder,'link'),'junction');
  assert.equal((await run('treeList')).some(e=>e.name==='link'),false);
  await assert.rejects(run('treeList','link'),/Links/);
  await assert.rejects(run('treeTrash','link/project/a.txt'),/Links/);
});

test('pastes local bytes and project copies exclusively into the selected folder',async t=>{
  const {folder,run}=fixture(t);
  const bytes=new Uint8Array([0,255,64]);
  await run('treePaste','src',{name:'b.bin',bytes});
  assert.deepEqual(fs.readFileSync(path.join(folder,'src','b.bin')),Buffer.from(bytes));
  await run('treePaste','src',{source:'a.txt'});
  await assert.rejects(run('treePaste','src',{name:'a.txt',bytes}),/already exists/);
  assert.equal(fs.readFileSync(path.join(folder,'src','a.txt'),'utf8'),'original');
  await assert.rejects(run('treePaste','',{name:'../outside',bytes}),/supported name/);
  await assert.rejects(run('treePaste','',{source:'../outside'}),/unavailable/);
});

test('trash needs confirmation and checks the chat and file again afterwards',async t=>{
  const {folder,host,actions,run}=fixture(t);
  const calls=[];
  actions.trash=file=>calls.push(file);
  actions.confirm=()=>false;
  assert.equal(await run('treeTrash','a.txt'),false);
  assert.equal(await run('treePaste','src',{source:'a.txt'}),false);
  assert.deepEqual(await run('treeList','src'),[]);
  actions.confirm=()=>{host.db.active='two';return true;};
  await assert.rejects(run('treeTrash','a.txt'),/this chat/);
  host.db.active='one';
  actions.confirm=()=>{fs.renameSync(path.join(folder,'a.txt'),path.join(folder,'old'));fs.writeFileSync(path.join(folder,'a.txt'),'new');return true;};
  await assert.rejects(run('treeTrash','a.txt'),/changed/);
  await assert.rejects(run('treeTrash','src'),/Refresh/);
  host.active=true;
  await assert.rejects(run('treeTrash','a.txt'),/Wait/);
  assert.deepEqual(calls,[]);
  host.active=false;
  actions.confirm=()=>true;
  assert.equal(await run('treeTrash','a.txt'),true);
  assert.deepEqual(calls,[path.join(folder,'a.txt')]);
});
