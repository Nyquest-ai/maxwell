'use strict';
// Each assistant's own files on this PC (1.1). The side panel shows the chat assistant's
// instructions, memory, rules, subagents, commands and settings with how many of each there
// are; the window lists them by kind, edits the ones meant for editing, shows settings and
// generated memories read-only, adds new ones from a starter and deletes with a kept copy.
const ownFilesUI=(()=>{
  let data=null,kind='',ref='',doc=null,draft=null,adding=-1,confirmDelete='',warned=false;
  const SCOPE={user:'Yours, every project',project:'This project'};
  const group=()=>data?.groups.find(g=>g.key===kind);
  const changed=()=>doc&&draft!==null&&draft!==doc.text;
  function keep(){const box=$('#ownFileText');if(box&&doc&&!doc.readOnly&&!doc.locked)draft=box.value;}
  // The side panel section for the chat's assistant.
  function side(){
    const s=state.ownFiles;
    if(!s)return '';
    const shown=s.groups.filter(g=>g.count||['instructions','memory','settings'].includes(g.key));
    return `<section class="context ownFiles"><div class="sectionhead"><h3>${esc(s.name)} on this PC</h3>${mini('ownFiles','folder','All of '+s.name+'’s own files')}</div>
      ${shown.map(g=>btn('ownFiles',g.icon,esc(g.label)+' <span class="count">'+g.count+'</span>',g.count?'':'quiet',s.name+'’s '+g.label.toLowerCase()+' on this PC',s.id+':'+g.key)).join('')}</section>`;
  }
  function itemRow(i){
    const mark=i.ref===ref&&changed()?' <small class="accent">edited</small>':!i.exists?' <small>not created yet</small>':i.link?' <small>link</small>':'';
    return btn('ownFileOpen',i.exists?'note':'plus','<span><span class="ell">'+esc(i.name)+mark+'</span><small>'+esc(SCOPE[i.scope])+'</small></span>',i.ref===ref?'selected':'',i.where,i.ref);
  }
  function places(g){
    if(!g.create||!g.places.length)return '';
    if(adding>=0){
      const p=g.places.find(x=>x.index===adding)||g.places[0];
      return '<div class="ownNew"><label>New in '+esc(SCOPE[p.scope].toLowerCase())+'<input id="ownNewName" maxlength="80" placeholder="name" autofocus></label>'+
        (g.places.length>1?'<select id="ownNewPlace">'+g.places.map(x=>'<option value="'+x.index+'" '+(x.index===p.index?'selected':'')+'>'+esc(x.path)+'</option>').join('')+'</select>':'')+
        '<div class="row">'+btn('ownFileCreate','check','Create','primary')+btn('ownFileAdd','close','Cancel','link','','-1')+'</div></div>';
    }
    return btn('ownFileAdd','plus','New '+g.label.replace(/s$/,'').toLowerCase(),'link','Add a file in one of these folders',String(g.places[0].index));
  }
  function editor(g){
    if(!doc)return '<p class="sub">'+(g.items.length?'Choose a file.':'There are none yet.')+'</p>';
    const head='<p><b>'+esc(doc.name)+'</b> · '+esc(SCOPE[doc.scope])+'<br><small class="ell" title="'+esc(doc.path)+'">'+esc(doc.path)+'</small></p>';
    if(doc.locked)return head+'<div class="notice warn">'+icon('lock')+esc(doc.locked)+'</div>';
    const note=doc.note?'<div class="notice warn">'+icon('info')+esc(doc.note)+'</div>':'';
    if(doc.readOnly)return head+note+'<pre class="paper ownRead">'+esc(doc.text||'(empty)')+'</pre>';
    return head+note+'<textarea id="ownFileText" rows="18" spellcheck="false" placeholder="'+(doc.exists?'':'Not created yet. Write here and save to create it.')+'">'+esc(draft??doc.text)+'</textarea>';
  }
  function draw(){
    warned=false;
    const g=group();
    if(!g)return;
    const body='<div class="ownHead"><label class="inline">Assistant <select id="ownAssistant">'+data.others.map(a=>'<option value="'+a.id+'" '+(a.id===data.id?'selected':'')+'>'+esc(a.name)+'</option>').join('')+'</select></label>'+
      '<div class="settingsPages">'+data.groups.map(x=>btn('ownFileKind',x.icon,esc(x.label)+' <span class="count">'+x.items.filter(i=>i.exists).length+'</span>',x.key===kind?'selected':'','',x.key)).join('')+'</div></div>'+
      '<p class="sub">'+esc(g.hint)+(g.readOnly?'':' Maxwell never saves over a file that changed on disk since you opened it.')+(data.project?'':' Choose a project folder to see the project’s files too.')+'</p>'+(g.status?'<div class="notice">'+icon('info')+esc(g.status)+'</div>':'')+
      '<div class="settings ownFilesBody"><div class="tabs ownList">'+g.items.map(itemRow).join('')+places(g)+'</div><div class="fields">'+editor(g)+'</div></div>';
    const exists=doc?.exists&&!doc.locked;
    const foot='<small class="grow">'+(g.readOnly?'Read-only here.':'')+'</small>'+
      (doc?btn('ownFileShow','folder','Show folder','link','',doc.ref):btn('ownFileFolder','folder','Show folder','link','',g.places[0]?String(g.places[0].index):''))+
      (exists?btn('ownFileEditor','external','Open in editor','link','Open it in the program your system uses for this file',doc.ref):'')+
      (exists&&g.remove?btn('ownFileDelete','trash',confirmDelete===doc.ref?'Delete: click again':'Delete','outline','A copy is kept in Maxwell’s profile, under Assistant files removed',doc.ref):'')+
      btn('dismiss','','Close','outline')+(doc&&!doc.readOnly&&!doc.locked?btn('ownFileSave','check','Save '+esc(doc.name),'primary','',doc.ref):'');
    modal(esc(data.name)+'’s own files',body,foot,true);
    $('#ownAssistant')?.addEventListener('change',e=>{if(!blocks())open(e.target.value).catch(err=>say(err.message));else e.target.value=data.id;});
    $('#ownNewPlace')?.addEventListener('change',e=>{adding=Number(e.target.value);});
  }
  async function load(name){
    ref=name;draft=null;confirmDelete='';
    doc=name?await call('assistantFileRead',{uuid:state.chat.uuid,id:data.id,ref:name}):null;
  }
  async function open(assistant,which){
    const id=assistant||state.ownFiles?.id||'claude';
    data=await call('assistantFiles',{uuid:state.chat.uuid,id});
    kind=data.groups.some(g=>g.key===which)?which:(data.groups.find(g=>g.items.some(i=>i.exists))||data.groups[0]).key;
    adding=-1;
    await load((group().items.find(i=>i.exists)||group().items[0])?.ref||'');
    draw();
  }
  async function refresh(name){
    data=await call('assistantFiles',{uuid:state.chat.uuid,id:data.id});
    if(!group())kind=data.groups[0].key;
    await load(name&&group().items.some(i=>i.ref===name)?name:(group().items.find(i=>i.exists)||group().items[0])?.ref||'');
    draw();
  }
  async function act(op,arg){
    if(op==='ownFiles'){const [a,k]=String(arg||'').split(':');return open(a||undefined,k);}
    if(op==='ownFileKind'){if(blocks())return;kind=arg;adding=-1;await load((group().items.find(i=>i.exists)||group().items[0])?.ref||'');return draw();}
    if(op==='ownFileOpen'){if(arg!==ref&&blocks())return;await load(arg);return draw();}
    if(op==='ownFileAdd'){keep();adding=Number(arg);return draw();}
    if(op==='ownFileCreate'){
      const name=$('#ownNewName')?.value.trim();
      if(!name)return say('Give it a name.');
      const made=await call('assistantFileCreate',{uuid:state.chat.uuid,id:data.id,group:kind,place:adding,name});
      adding=-1;await refresh(made.ref);
      state.ownFiles&&(state=await call('view'),inspector());
      return say('Created '+made.name+'.');
    }
    if(op==='ownFileSave'){
      keep();
      doc=await call('assistantFileSave',{uuid:state.chat.uuid,id:data.id,ref:arg,text:draft??doc.text,stamp:doc.stamp||''});
      draft=null;await refresh(arg);
      state=await call('view');inspector();
      return say('Saved '+doc.name+'. '+data.name+' reads it next time it starts.');
    }
    if(op==='ownFileDelete'){
      if(confirmDelete!==arg){confirmDelete=arg;return draw();}
      const gone=await call('assistantFileDelete',{uuid:state.chat.uuid,id:data.id,ref:arg,stamp:doc.stamp});
      await refresh('');
      state=await call('view');inspector();
      return say('Deleted '+gone.removed+'. A copy is in Maxwell’s profile, under Assistant files removed.');
    }
    if(op==='ownFileEditor')return call('assistantFileOpen',{uuid:state.chat.uuid,id:data.id,ref:arg});
    if(op==='ownFileShow')return call('assistantFileFolder',{uuid:state.chat.uuid,id:data.id,ref:arg});
    if(op==='ownFileFolder')return call('assistantFileFolder',{uuid:state.chat.uuid,id:data.id,group:kind,place:Number(arg)});
  }
  // Leaving a file with unsaved edits warns once; doing it again discards them.
  function blocks(){
    if(!dlg.open||!$('.ownFilesBody'))return false;
    keep();
    if(!changed()||warned){warned=false;return false;}
    warned=true;say(doc.name+' has unsaved edits. Save, or do that again to discard them.');
    return true;
  }
  return {open,act,blocks,side};
})();
