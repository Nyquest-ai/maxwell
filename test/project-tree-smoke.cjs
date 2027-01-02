'use strict';
// Offscreen Electron test (1.2). Only synthetic files reach the reader.
const {app,safeStorage,dialog}=require('electron');
const fs=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
require('../src/file-window.cjs').registerScheme();
// macOS reaches the temporary folder through the /var link, which Project files refuses as a root.
const temp=fs.realpathSync.native(fs.mkdtempSync(join(require('node:os').tmpdir(),'Maxwell-tree-')));
app.setPath('userData',temp);

async function run(){
  const {Host}=require('../src/host.cjs');
  const host=new Host({dir:temp,vault:await require('../src/vault.cjs').createVault({storage:safeStorage,dir:temp}),
    readMeters:async()=>({}),dialog:{},cli:{fallbackModels:()=>[]},api:{}});
  const folder=join(temp,'project');
  fs.mkdirSync(join(folder,'src'),{recursive:true});
  fs.writeFileSync(join(folder,'sample.txt'),'Preview this');
  require('../src/core.cjs').current(host.db).folder=folder;
  const win=await require('../src/window.cjs').createWindow(host,false);
  const js=expr=>win.webContents.executeJavaScript(expr);
  const until=async expr=>{
    for(let i=0;i<100;i++){if(await js('Boolean('+expr+')'))return;await wait(80);}
    throw Error(expr+' timed out. '+await js('document.querySelector("#projectTree").textContent+document.querySelector("#toast").textContent'));
  };
  const click=selector=>js('document.querySelector('+JSON.stringify(selector)+').click()');
  await until('!document.querySelector("#treeToggle").hidden');
  assert.equal(await js('document.querySelector("#projectTree").hidden'),true);
  await click('#treeToggle');
  await until('document.querySelector(".treeContents .treeName")');
  await click('[title="Copy sample.txt"]');
  await click('.treeName[title="src"]');
  await until('document.querySelector(".treeBranch")?.textContent==="No visible files"');
  let expected='sample.txt';
  dialog.showMessageBox=async(_,options)=>{
    assert.equal(options.detail,join(folder,'src',expected));
    return {response:1};
  };
  await click('.treePaste');
  await until('document.querySelector("#toast").textContent==="File copied."');
  assert.equal(fs.readFileSync(join(folder,'src','sample.txt'),'utf8'),'Preview this');
  await until('document.querySelector(".treeBranch .treeName")?.textContent==="sample.txt"');
  expected='pasted.txt';
  await js(`(()=>{
    const clipboardData=new DataTransfer();
    clipboardData.items.add(new File(['From clipboard'],'pasted.txt'));
    document.querySelector('#projectTree').dispatchEvent(new ClipboardEvent('paste',{clipboardData}));
  })()`);
  await until('document.querySelector(".treeBranch")?.textContent.includes("pasted.txt")');
  assert.equal(fs.readFileSync(join(folder,'src','pasted.txt'),'utf8'),'From clipboard');
  await click('.treeBranch .treeName[title="sample.txt"]');
  await until('document.querySelector(".readerMain")');
  await click('[data-file="close"]');
  await click('#treeToggle');
  assert.equal(await js('document.querySelector("#projectTree").hidden'),true);
  console.log('PASS project tree toggle, nested copy, clipboard paste and local preview');
  win.close();
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);});
