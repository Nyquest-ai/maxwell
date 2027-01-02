'use strict';
// Project files (1.2). Keep folder contents out of chat state and only read
// expanded folders. A detached branch can never populate another chat.
const projectTreeUI=(()=>{
  const panel=document.querySelector('#projectTree'), toggle=document.querySelector('#treeToggle');
  let scope, copied='', destination='', selected;
  const request=path=>({...scope,path});
  function button(label,action,symbol){
    const b=document.createElement('button');
    b.title=label;
    b.setAttribute('aria-label',label);
    if(symbol)b.innerHTML=icon(symbol,15);
    else b.textContent=label;
    b.onclick=action;
    return b;
  }
  function close(){
    panel.hidden=true;
    toggle.setAttribute('aria-expanded','false');
    panel.replaceChildren();
    selected=null;
    copied=destination='';
  }
  function select(row,path){
    selected?.classList.remove('chosen');
    selected=row;
    row.classList.add('chosen');
    destination=path;
    panel.querySelector('.treeTarget').textContent='Paste into '+(path||leaf(scope.folder));
  }
  async function change(op,data){
    const current=scope;
    try{
      if(await window.relay.files(op,data)&&scope===current&&!panel.hidden){
        say(op==='treeTrash'?'Moved to trash.':'File copied.');
        if(op==='treePaste'&&destination===data.path){
          // Replace the branch so a pending read cannot undo the refresh.
          if(destination&&selected.firstChild.getAttribute('aria-expanded')==='false'){
            selected.firstChild.click();
          }else{
            const branch=selected.nextElementSibling;
            const next=branch.cloneNode(false);
            branch.replaceWith(next);
            list(next,destination);
          }
        }else refresh();
      }
    }catch(e){say(e.message);}
  }
  // Only the Paste button uses the file copied in this panel. A clipboard
  // event can contain just text, even after a project file was copied (1.2).
  async function pasteFile(files){
    if(!files?.length)return;
    const current=scope, file=files[0];
    const data=request(destination);
    if(files.length!==1||file.size>32*1024*1024)return say('Choose one file up to 32 MB.');
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(!panel.hidden&&scope===current)
        await change('treePaste',{...data,name:file.name,bytes});
    }catch{say('Could not read that file.');}
  }
  async function list(container,parent){
    container.textContent='Loading…';
    try{
      const rows=await window.relay.files('treeList',request(parent));
      if(!container.isConnected)return;
      container.textContent=rows.length?'':'No visible files';
      for(const {name,directory} of rows){
        const path=parent?parent+'/'+name:name;
        const row=document.createElement('div');
        row.className='treeRow';
        const label=button(name,()=>{
          if(!directory){
            if(state.running)return say('Wait for the reply to finish before opening a file.');
            return openFiles(null,request(path));
          }
          select(row,path);
          const open=label.getAttribute('aria-expanded')==='true';
          label.setAttribute('aria-expanded',String(!open));
          if(open)row.nextElementSibling.remove();
          else{
            const children=document.createElement('div');
            children.className='treeBranch';
            row.after(children);
            list(children,path);
          }
        });
        label.className='treeName';
        row.append(label);
        if(directory){
          label.setAttribute('aria-expanded','false');
          label.insertAdjacentHTML('afterbegin',icon('folder',15));
        }else{
          row.append(button('Copy '+name,()=>{
            copied=path;
            panel.querySelector('.treePaste').disabled=false;
            say('Select a folder and click Paste.');
          },'copy'),button('Move '+name+' to trash',()=>change('treeTrash',request(path)),'trash'));
        }
        container.append(row);
      }
    }catch(e){container.textContent=e.message;}
  }
  function refresh(){
    const bar=document.createElement('div'), target=document.createElement('div');
    const root=document.createElement('div'), contents=document.createElement('div');
    const input=document.createElement('input');
    input.type='file';
    input.hidden=true;
    input.onchange=()=>{if(input.isConnected)pasteFile(input.files);input.value='';};
    const insert=button('Paste',()=>change('treePaste',{...request(destination),source:copied}));
    insert.className='treePaste';
    insert.disabled=!copied;
    bar.className='treeBar';
    bar.append(button('Add file',()=>input.click()),insert,button('Refresh',refresh),
      button('Close project files',()=>{close();toggle.focus();},'close'));
    target.className='treeTarget';
    root.className='treeRow';
    const home=button(leaf(scope.folder),()=>select(root,''));
    home.className='treeName';
    home.title=scope.folder;
    root.append(home);
    contents.className='treeContents';
    panel.replaceChildren(bar,input,target,root,contents);
    select(root,'');
    list(contents,'');
    panel.focus();
  }
  toggle.onclick=()=>{
    if(!panel.hidden)return close();
    panel.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    refresh();
  };
  panel.onpaste=e=>{
    if(!e.clipboardData?.files?.length)return;
    e.preventDefault();
    return pasteFile(e.clipboardData.files);
  };
  panel.onkeydown=e=>{
    if(e.key==='Escape'){close();toggle.focus();}
  };
  return {sync({uuid,folder,worktree}){
    // Starting or leaving a branch changes the working folder without
    // changing the chat. Drop its rows and copied file together (1.2).
    if(folder&&worktree)folder=worktree.folder;
    if(scope?.uuid!==uuid||scope?.folder!==folder){
      close();
      scope={uuid,folder};
      toggle.hidden=!folder;
    }
  }};
})();
