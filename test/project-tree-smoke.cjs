'use strict';
// Offscreen Electron test (1.2). Only synthetic files reach the reader.
const {app,safeStorage,dialog}=require('electron');
const fs=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const src=join(__dirname,'..',process.argv.includes('--archive')?'dist/Maxwell/resources/app.asar/src':'src');
require(join(src,'file-window.cjs')).registerScheme();
// macOS reaches the temporary folder through the /var link, which Project files refuses as a root.
const temp=fs.realpathSync.native(fs.mkdtempSync(join(require('node:os').tmpdir(),'Maxwell-tree-')));
app.setPath('userData',temp);

async function run(folder){
  const {Host}=require(join(src,'host.cjs'));
  const {current}=require(join(src,'core.cjs'));
  const host=new Host({dir:temp,vault:await require(join(src,'vault.cjs')).createVault({storage:safeStorage,dir:temp}),
    readMeters:async()=>({}),dialog:{},cli:{fallbackModels:()=>[]},api:{}});
  fs.mkdirSync(join(folder,'src'),{recursive:true});
  fs.writeFileSync(join(folder,'sample.txt'),'Preview this');
  current(host.db).folder=folder;
  const win=await require(join(src,'window.cjs')).createWindow(host,false);
  const js=expr=>win.webContents.executeJavaScript(expr);
  const until=async expr=>{
    for(let i=0;i<100;i++){if(await js('Boolean('+expr+')'))return;await wait(80);}
    throw Error(expr+' timed out. '+await js('document.querySelector("#projectTree").textContent+document.querySelector("#toast").textContent'));
  };
  const click=selector=>js('document.querySelector('+JSON.stringify(selector)+').click()');
  const preview=async(selector,text)=>{
    await click(selector);
    await until('document.querySelector(".readerMain")');
    assert.equal(await js('document.querySelector("#readerText")?.textContent'),text);
    await click('[data-file="close"]');
  };
  await until('!document.querySelector("#treeToggle").hidden');
  assert.equal(await js('document.querySelector("#projectTree").hidden'),true);
  await click('#treeToggle');
  await until('document.querySelector(".treeContents .treeName")');
  assert.equal(await js('document.querySelector(".treePaste").disabled'),true);
  await click('[title="Copy sample.txt"]');
  await click('.treeName[title="src"]');
  await until('document.querySelector(".treeBranch")?.textContent==="No visible files"');
  let expected='sample.txt';
  let confirmations=0;
  dialog.showMessageBox=async(_,options)=>{
    confirmations++;
    assert.equal(options.detail,join(folder,'src',expected));
    return {response:1};
  };
  // A text paste must never act like a click on Paste, even with a file ready (1.2).
  await js(`(async()=>{
    const clipboardData=new DataTransfer();
    clipboardData.setData('text/plain','Just text');
    document.querySelector('#projectTree').dispatchEvent(new ClipboardEvent('paste',{clipboardData}));
    // Wait for the main process to receive any file request from the paste.
    await call('view');
  })()`);
  assert.equal(confirmations,0);
  assert.deepEqual(fs.readdirSync(join(folder,'src')),[]);
  assert.equal(await js('document.querySelector(".treePaste").disabled'),false);
  await click('.treePaste');
  await until('document.querySelector("#toast").textContent==="File copied."');
  assert.equal(confirmations,1);
  assert.equal(fs.readFileSync(join(folder,'src','sample.txt'),'utf8'),'Preview this');
  await until('document.querySelector(".treeBranch .treeName")?.textContent==="sample.txt"');
  expected='pasted.txt';
  await js(`(()=>{
    const clipboardData=new DataTransfer();
    clipboardData.items.add(new File(['From clipboard'],'pasted.txt'));
    document.querySelector('#projectTree').dispatchEvent(new ClipboardEvent('paste',{clipboardData}));
  })()`);
  await until('document.querySelector(".treeBranch")?.textContent.includes("pasted.txt")');
  assert.equal(confirmations,2);
  assert.equal(fs.readFileSync(join(folder,'src','pasted.txt'),'utf8'),'From clipboard');
  // Different contents expose a preview that opens the original instead of the copy.
  fs.writeFileSync(join(folder,'sample.txt'),'Original at the root');
  await preview('.treeBranch .treeName[title="sample.txt"]','Preview this');

  // A branch changes this chat's files without changing its ID or project (1.2).
  await click('[title="Copy pasted.txt"]');
  assert.equal(await js('document.querySelector(".treePaste").disabled'),false);
  const path=join(temp,'worktrees','example'), branch=join(path,'app');
  fs.mkdirSync(branch,{recursive:true});
  fs.writeFileSync(join(branch,'sample.txt'),'Only on this branch');
  current(host.db).worktree={root:folder,path,folder:branch,branch:'maxwell/example',base:'a'.repeat(40)};
  await js('call("view").then(v=>draw(v))');
  assert.equal(await js('document.querySelector("#projectTree").hidden'),true);
  await click('#treeToggle');
  await until('document.querySelector(\'.treeContents .treeName[title="sample.txt"]\')');
  assert.equal(await js('document.querySelector(".treePaste").disabled'),true);
  assert.equal(await js('!!document.querySelector(".treeContents .treeName[title=src]")'),false);
  await preview('.treeContents .treeName[title="sample.txt"]','Only on this branch');
  await click('#treeToggle');
  assert.equal(await js('document.querySelector("#projectTree").hidden'),true);
  console.log('PASS project tree toggle, nested copy, clipboard paste, local preview and branch files');
  win.close();
}
app.whenReady().then(async()=>{
  // Windows and macOS keep system temp in protected folders (1.2).
  const parent=process.platform==='linux'?require('node:os').tmpdir():__dirname;
  const folder=fs.realpathSync.native(fs.mkdtempSync(join(parent,'Maxwell-tree-')));
  try{await run(folder);}
  finally{fs.rmSync(folder,{recursive:true,force:true});}
}).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);});
