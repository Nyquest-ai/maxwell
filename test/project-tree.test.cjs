'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Host } = require('../src/host.cjs');
const { projectTree, same } = require('../src/project-tree.cjs');

function renderer(files) {
  const nodes=[];
  const panel={hidden:true,replaceChildren(){this.cleared=true;},focus(){},
    querySelector:selector=>nodes.findLast(n=>'.'+n.className===selector)};
  const toggle={hidden:true,setAttribute(name,value){this[name]=value;}};
  const document={querySelector:selector=>({'#treeToggle':toggle,'#projectTree':panel})[selector],
    createElement(){
      const node={classList:{add(){},remove(){}},setAttribute(){},append(){},isConnected:true};
      nodes.push(node);
      return node;
    }};
  const script=fs.readFileSync(path.join(__dirname,'../src/project-tree.js'),'utf8');
  const ui=require('node:vm').runInNewContext(script+'\nprojectTreeUI',{
    document,window:{relay:{files}},say(){},icon:()=>'',leaf:path.basename
  });
  return {ui,panel,toggle,button:title=>nodes.findLast(n=>n.title===title)};
}

test('Project files follows the active chat and closes even when two chats share a folder',()=>{
  const {ui,panel,toggle}=renderer();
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
  const branch={uuid:'two',folder:'project',worktree:{folder:'branch'}};
  ui.sync(branch);
  panel.hidden=false;
  ui.sync({...branch,folder:''});
  assert.equal(panel.hidden,true);
  assert.equal(toggle.hidden,true);
});

test('only the Paste button uses the copied project file, and switching branches clears it',async()=>{
  const requests=[];
  const {ui,panel,toggle,button}=renderer((op,data)=>{
    if(op==='treeList')return [{name:'a.txt',directory:false}];
    assert.equal(op,'treePaste');
    requests.push(data);
    return false;
  });
  const chat={uuid:'one',folder:'project'};
  ui.sync(chat);
  toggle.onclick();
  await Promise.resolve();
  button('Copy a.txt').onclick();
  assert.equal(button('Paste').disabled,false);
  const paste=files=>panel.onpaste({clipboardData:{files,getData:()=>'Just text'},preventDefault(){}});
  await paste([]);
  await paste(undefined);
  assert.equal(requests.length,0);
  await button('Paste').onclick();
  assert.equal(requests.length,1);
  assert.equal(requests[0].source,'a.txt');
  const file=new File(['bytes'],'b.txt');
  await paste([file]);
  assert.equal(requests.length,2);
  assert.equal(requests[1].name,'b.txt');
  assert.equal(requests[1].source,undefined);
  assert.equal(Buffer.from(requests[1].bytes).toString(),'bytes');

  const pending=paste([file]);
  ui.sync({...chat,worktree:{folder:'branch'}});
  assert.equal(panel.hidden,true);
  toggle.onclick();
  await pending;
  assert.equal(requests.length,2);
  assert.equal(button('Paste').disabled,true);
  assert.ok(button('branch'));
  button('Copy a.txt').onclick();
  await button('Paste').onclick();
  assert.equal(requests[2].folder,'branch');
  ui.sync(chat);
  assert.equal(panel.hidden,true);
});

function fixture(t, driveType = ()=>'3') {
  // Exercise the same Windows drive checks without launching PowerShell for
  // every test path. The Electron smoke uses the real drive probe.
  if(process.platform==='win32')t.mock.method(require('node:child_process'),'execFile',
    (_exe,_args,opts,done)=>done(null,driveType(opts.env.GAMBIT_DRIVE)));
  // System temp lives in protected AppData on Windows and /private on macOS.
  const parent = process.platform==='linux' ? os.tmpdir() : __dirname;
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(parent, 'tree-')));
  t.after(() => fs.rmSync(base, { recursive:true, force:true }));
  const folder = path.join(base,'project');
  fs.mkdirSync(path.join(folder,'src'),{recursive:true});
  fs.writeFileSync(path.join(folder,'a.txt'),'original');
  const chat = {uuid:'one',folder};
  const host = {db:{active:'one',threads:[chat,{uuid:'two',folder}]},dir:path.join(base,'profile'),
    workFolder:Host.prototype.workFolder};
  const actions = {confirm:async()=>true, preview:files=>files};
  const run = (op,relative='',extra={}) => projectTree(host,op,
    {uuid:chat.uuid,folder:host.workFolder(chat),path:relative,...extra},actions);
  return {folder,host,chat,actions,run};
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

test('list, preview, both kinds of paste and trash stay in the working folder of a branch',async t=>{
  const {folder,host,chat,actions,run}=fixture(t);
  const checkout=path.join(host.dir,'worktrees','example');
  const branch=path.join(checkout,'app');
  fs.mkdirSync(path.join(branch,'src'),{recursive:true});
  fs.writeFileSync(path.join(branch,'a.txt'),'branch');
  fs.writeFileSync(path.join(branch,'only-here.txt'),'new');
  chat.worktree={path:checkout,folder:branch};
  assert.deepEqual((await run('treeList')).map(r=>r.name),['src','a.txt','only-here.txt']);
  assert.deepEqual(await run('treePreview','a.txt'),[path.join(branch,'a.txt')]);
  await assert.rejects(run('treeList','',{folder}),/this chat/);
  await assert.rejects(run('treeTrash','a.txt',{folder}),/this chat/);
  await assert.rejects(run('treePaste','src',{folder,source:'a.txt'}),/this chat/);

  await run('treePaste','src',{source:'a.txt'});
  await run('treePaste','src',{name:'b.txt',bytes:Buffer.from('clipboard')});
  assert.equal(fs.readFileSync(path.join(branch,'src','a.txt'),'utf8'),'branch');
  assert.equal(fs.readFileSync(path.join(branch,'src','b.txt'),'utf8'),'clipboard');
  assert.deepEqual(fs.readdirSync(path.join(folder,'src')),[]);
  const trashed=[];
  actions.trash=file=>trashed.push(file);
  await run('treeTrash','a.txt');
  assert.deepEqual(trashed,[path.join(branch,'a.txt')]);
  assert.equal(fs.readFileSync(path.join(folder,'a.txt'),'utf8'),'original');

  // A pasted or stale path cannot grant access to this checkout after leaving it.
  delete chat.worktree;
  await assert.rejects(run('treePreview','a.txt',{folder:branch}),/this chat/);
  chat.folder=branch;
  await assert.rejects(run('treeList'),/protected/);
});

test('changing branches during confirmation cancels the original file action',async t=>{
  const {folder,host,chat,actions,run}=fixture(t);
  const branch=path.join(host.dir,'worktrees','second');
  fs.mkdirSync(path.join(branch,'src'),{recursive:true});
  fs.writeFileSync(path.join(branch,'a.txt'),'other');
  actions.trash=assert.fail;
  actions.confirm=()=>{chat.worktree={path:branch,folder:branch};return true;};
  await assert.rejects(run('treePaste','src',{source:'a.txt'}),/this chat/);
  actions.confirm=()=>{delete chat.worktree;return true;};
  await assert.rejects(run('treeTrash','a.txt'),/this chat/);
  for(const dir of [folder,branch])assert.deepEqual(fs.readdirSync(path.join(dir,'src')),[]);
});

test('network paths, drives, home, system folders and the Maxwell profile are refused before file access',async t=>{
  const {folder,host,chat,run}=fixture(t);
  const stat=t.mock.method(fs,'lstatSync',assert.fail);
  const realpath=t.mock.method(fs.realpathSync,'native',assert.fail);
  for(const dir of ['//server.invalid/share/project','\\\\server.invalid\\share\\project',
    path.parse(folder).root,os.homedir(),process.platform==='win32'?process.env.SystemRoot:'/etc',host.dir]){
    chat.folder=dir;
    await assert.rejects(run('treeList'),/local project folder/);
    await assert.rejects(run('treePaste','',{name:'new.txt',bytes:Buffer.from('x')}),/local project folder/);
  }
  chat.worktree={path:path.join(host.dir,'worktrees','test'),folder:host.dir};
  await assert.rejects(run('treeList'),/protected/);
  chat.worktree.path=path.join(host.dir,'worktrees')+path.sep+'..';
  await assert.rejects(run('treeList'),/protected/);
  assert.equal(stat.mock.callCount(),0);
  assert.equal(realpath.mock.callCount(),0);
});

test('a mapped Windows network drive is rejected before inspecting the project',{skip:process.platform!=='win32'},async t=>{
  const probe=t.mock.fn(letter=>{
    assert.equal(letter,'Z');
    return '4';
  });
  const {chat,run}=fixture(t,probe);
  chat.folder='Z:\\remote-project';
  const stat=t.mock.method(fs,'lstatSync',assert.fail);
  await assert.rejects(run('treeList'),/local drive/);
  assert.equal(probe.mock.callCount(),1);
  assert.equal(stat.mock.callCount(),0);
});

test('a drive reassigned during confirmation cannot receive a copy',{skip:process.platform!=='win32'},async t=>{
  let type='3';
  const {folder,run,actions}=fixture(t,()=>type);
  actions.confirm=()=>{type='4';return true;};
  await assert.rejects(run('treePaste','src',{source:'a.txt'}),/local drive/);
  assert.deepEqual(fs.readdirSync(path.join(folder,'src')),[]);
});

test('protected folders below the project stay hidden and cannot be requested directly',async t=>{
  const {folder,chat,run}=fixture(t);
  const home=path.join(folder,'user');
  fs.mkdirSync(home);
  t.mock.method(os,'homedir',()=>home);
  assert.equal((await run('treeList')).some(row=>row.name==='user'),false);
  await assert.rejects(run('treeList','user'),/protected/);
  await assert.rejects(run('treePaste','user',{source:'a.txt'}),/protected/);
  assert.deepEqual(fs.readdirSync(home),[]);
  chat.folder=path.join(home,process.platform==='win32'?'AppData':'.config');
  await assert.rejects(run('treeList'),/protected/);
});

test('credential names are hidden and refused for preview, copies, pasted bytes and trash',async t=>{
  const {folder,run,actions}=fixture(t);
  const names=['key.PPK','vault.dpapi','credentials.csv','id_ed25519.bak','secret.yaml','.pypirc'];
  for(const name of names)fs.writeFileSync(path.join(folder,name),'private');
  for(const name of ['.ssh','.aws','.gnupg'])fs.mkdirSync(path.join(folder,name));
  assert.deepEqual((await run('treeList')).map(r=>r.name),['src','a.txt']);
  actions.confirm=assert.fail;
  actions.preview=assert.fail;
  for(const name of names){
    await assert.rejects(run('treePreview',name),/unavailable/);
    await assert.rejects(run('treeTrash',name),/unavailable/);
    await assert.rejects(run('treePaste','src',{source:name}),/unavailable/);
    await assert.rejects(run('treePaste','src',{name,bytes:Buffer.from('x')}),/supported name/);
  }
  await assert.rejects(run('treeList','.ssh'),/unavailable/);
  await assert.rejects(run('treePaste','.aws',{source:'a.txt'}),/unavailable/);
  assert.deepEqual(fs.readdirSync(path.join(folder,'src')),[]);
});

test('hard links are hidden and blocked, including links created during confirmation',async t=>{
  const {folder,run,actions}=fixture(t);
  const original=path.join(folder,'a.txt'), alias=path.join(folder,'other.txt');
  const outside=path.join(path.dirname(folder),'outside.txt');
  fs.writeFileSync(outside,'outside');
  fs.linkSync(outside,alias);
  assert.deepEqual((await run('treeList')).map(r=>r.name),['src','a.txt']);
  actions.confirm=actions.trash=actions.preview=assert.fail;
  await assert.rejects(run('treePreview','other.txt'),/Links/);
  await assert.rejects(run('treeTrash','other.txt'),/Links/);
  await assert.rejects(run('treePaste','src',{source:'other.txt'}),/Links/);
  actions.confirm=()=>{fs.linkSync(original,path.join(folder,'new-link.txt'));return true;};
  await assert.rejects(run('treePaste','src',{source:'a.txt'}),/Links/);
  assert.deepEqual(fs.readdirSync(path.join(folder,'src')),[]);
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

test('paste refuses a replacement source or destination after confirmation',async t=>{
  const {folder,run,actions}=fixture(t);
  const source=path.join(folder,'a.txt'), dest=path.join(folder,'src');
  actions.confirm=()=>{
    fs.renameSync(source,path.join(folder,'before.txt'));
    fs.writeFileSync(source,'replacement');
    return true;
  };
  await assert.rejects(run('treePaste','src',{source:'a.txt'}),/changed/);
  assert.deepEqual(fs.readdirSync(dest),[]);
  const previous=path.join(folder,'previous');
  actions.confirm=()=>{
    fs.renameSync(dest,previous);
    fs.mkdirSync(dest);
    return true;
  };
  await assert.rejects(run('treePaste','src',{name:'b.txt',bytes:Buffer.from('new')}),/changed/);
  assert.deepEqual(fs.readdirSync(dest),[]);
  assert.deepEqual(fs.readdirSync(previous),[]);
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
