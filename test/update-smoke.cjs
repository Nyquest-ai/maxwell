'use strict';
// Desktop exercise for Settings → Updates with a folder source, then the
// one-click Update pill in the top bar (0.92; before, a notice), with the version under the name. The installer launch and the quit
// are replaced, so nothing is installed and this window stays open. On Linux (1.0) the
// folder holds the .deb, and the pill saves the checked package in Downloads instead.
const { app, safeStorage, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(__dirname,'..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'relay-ui-'));
const share = fs.mkdtempSync(path.join(os.tmpdir(),'gambit-share-'));
app.setPath('userData',profile);
const linux=process.platform!=='win32';
const downloads=fs.mkdtempSync(path.join(os.tmpdir(),'gambit-downloads-'));
app.setPath('downloads',downloads);
const shown=[],boxes=[];
const mac=process.platform==='darwin';
if(linux){shell.showItemInFolder=file=>{shown.push(file);};shell.openPath=async file=>{shown.push(file);return '';};dialog.showMessageBox=async(win,box)=>{boxes.push(box||win);return {response:0};};}
const src = process.argv.includes('--archive')?path.join(root,'dist','Maxwell','resources/app.asar/src'):path.join(root,'src');
const { Host } = require(path.join(src,'host.cjs'));
const { createWindow } = require(path.join(src,'window.cjs'));
const cli = require(path.join(src,'cli.cjs'));
const updater = require(path.join(src,'updater.cjs'));
const launched=[];let quit=0;
updater.launchInstaller=async(...args)=>{launched.push(args);};
updater.copyKind=()=>'installed';
app.quit=()=>{quit++;};
const name=mac?'Maxwell-99.0.0-mac-'+process.arch+'.dmg':linux?'maxwell_99.0.0_amd64.deb':'Gambit-Setup-99.0.0-x64.exe', bytes=Buffer.from('fixture installer');
fs.writeFileSync(path.join(share,name),bytes);
fs.writeFileSync(path.join(share,name+'.sha256'),crypto.createHash('sha256').update(bytes).digest('hex')+'  '+name+'\r\n');
cli.listModels = async ({id}) => cli.fallbackModels(id);
async function smoke() {
  const host=new Host({dir:profile,vault:await require(path.join(src,'vault.cjs')).createVault({storage:safeStorage,dir:profile}),cli,api:{checkApi:async()=>({models:[]})},readMeters:async()=>({})});
  await host.scan();
  const win=await createWindow(host,false);
  const web=win.webContents;
  web.on('console-message',event=>{if(event.level==='error')console.log('UI',event.message?.slice(0,170));});
  const run=code=>web.executeJavaScript(code);
  const click=action=>run('document.querySelector('+JSON.stringify('[data-do="'+action+'"]')+').click()');
  const until=async code=>{
    for(let i=0;i<160;i++){if(await run('!!('+code+')'))return;await wait(50);}
    throw Error('Timed out '+code+' '+await run('document.body.innerText.slice(-500)'));
  };
  await until('document.querySelector("[data-do=send]")');
  assert.equal(await run('document.querySelector("#appVersion").textContent'),'v'+require(path.join(src,'..','package.json')).version);
  assert.equal(await run('!!document.querySelector("#win .updatePill")'),false,'no pill without an update');
  await click('prefs');await until('document.querySelector("[data-do=updates]")');
  await click('updates');await until('document.querySelector("#updSource")');
  assert.match(await run('document.querySelector("#popup").innerText'),/Installed version: \d+\.\d+\.\d+/);
  await run(`(()=>{const s=document.querySelector('#updSource');s.value='folder';s.onchange({target:s});document.querySelector('#updPath').value=${JSON.stringify(share)};})()`);
  assert.equal(await run('document.querySelector("#updGithub").hidden'),true);
  assert.equal(await run('document.querySelector("details.upd-source").open'),false,'source settings start folded');
  await click('updateCheck');
  await until('document.querySelector("#popup [data-do=updateNow]")');
  assert.match(await run('document.querySelector("#popup").innerText'),mac?/Maxwell 99\.0\.0 is available[\s\S]*Download update saves the checked disk image/:linux?/Maxwell 99\.0\.0 is available[\s\S]*Download update saves the checked \.deb/:/Maxwell 99\.0\.0 is available[\s\S]*No Setup pages to click through/);
  assert.equal(await run('document.querySelector("#popup [data-do=updateNow]").innerText.trim()'),linux?'Download update':'Update now');
  assert.equal(host.db.prefs.update.source,'folder');
  fs.mkdirSync(path.join(root,'dist','preview'),{recursive:true});
  await wait(500);
  fs.writeFileSync(path.join(root,'dist','preview','update-now.png'),(await web.capturePage()).toPNG());
  console.log('PASS · Settings → Updates checks a folder and offers one '+(linux?'Download update':'Update now')+' button');
  await run('document.querySelector("#popup").close()');
  await until('document.querySelector("#win .updatePill")');
  assert.equal(await run('document.querySelector("#win .updatePill").innerText.trim()'),'Update to 99.0.0');
  assert.ok(!(await run('document.querySelector("#notices").innerText')).includes('is available'),'the pill replaces the notice');
  if(process.env.MAXWELL_SHOTS){win.showInactive();await wait(400);fs.writeFileSync(path.join(process.env.MAXWELL_SHOTS,'update-pill.png'),(await web.capturePage()).toPNG());}
  await run('document.querySelector("#win .updatePill").click()');
  if(linux){
    // Linux: download, verify, then the package lands in Downloads and the file manager shows it.
    for(let i=0;i<200&&!shown.length;i++)await wait(50);
    assert.equal(shown.length,1,'the file manager shows the package once');
    assert.equal(shown[0],path.join(downloads,name));
    assert.deepEqual(fs.readFileSync(shown[0]),bytes);
    assert.match(boxes[0].message,/Maxwell 99\.0\.0 is in your Downloads folder/);
    assert.match(boxes[0].detail,mac?/Drag Maxwell from the disk image to Applications/:/sudo apt install/);
    assert.equal(launched.length,0,'nothing is installed on Linux');
    assert.equal(quit,0,'Maxwell stays open');
    assert.equal(await run('!!document.querySelector("#updating")'),false);
    console.log('PASS · On '+(mac?'macOS':'Linux')+' the Update to … pill downloads, verifies and saves the '+(mac?'disk image':'.deb')+' in Downloads');
  }else{
  // One click on the pill: download, verify, then install with reopen and quit. No confirmation.
  for(let i=0;i<200&&!launched.length;i++)await wait(50);
  assert.equal(launched.length,1,'Setup launched once');
  assert.match(await run('document.querySelector("#updating")?.innerText||""'),/Updating Maxwell to 99\.0\.0/,'Maxwell says it is updating before it closes (0.93)');
  if(process.env.MAXWELL_SHOTS){await wait(300);fs.writeFileSync(path.join(process.env.MAXWELL_SHOTS,'updating.png'),(await web.capturePage()).toPNG());}
  const [file,pid,,exe,opts]=launched[0];
  assert.deepEqual(fs.readFileSync(file),bytes);
  assert.equal(file,host.update.ready.file);
  assert.equal(pid,process.pid);assert.equal(exe,process.execPath);
  assert.deepEqual(opts,{reopen:true});
  assert.equal(quit,1,'Maxwell closes for Setup');
  console.log('PASS · The Update to … pill downloads, verifies, starts Setup in update mode and closes, with no extra clicks');
  }
  fs.rmSync(path.dirname(host.update.ready.file),{recursive:true,force:true});
  // Reopened after a Setup that failed: the notice says so and offers Try again.
  host.updateFailed={code:5,version:'0.0.1'};
  web.reload();
  await until('document.querySelector("#notices [data-do=updateNow]")&&document.querySelector("#notices").innerText.includes("still closing")');
  await click('dismissUpdated');
  await until('!document.querySelector("#notices").innerText.includes("still closing")');
  assert.equal(host.updateFailed,null);
  console.log('PASS · A failed update says so after Maxwell reopens, and the notice can be dismissed');
  win.close();
}
app.whenReady().then(smoke).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);});
