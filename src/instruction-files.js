'use strict';
// Instruction files (0.95): AGENTS.md, CLAUDE.md and GEMINI.md in the chat's project
// folder, and MAXWELL.md for every chat, edited side by side. Edits on each tab are kept
// until the dialog closes; Save writes the open tab. Show beside puts another file next
// to the one you edit, so you can copy what you need.
const instructionsUI=(()=>{
  let data=null,tab='',beside='',edits={},warned=false;
  const file=name=>data?.files.find(f=>f.name===name);
  const text=name=>name in edits?edits[name]:file(name)?.text||'';
  const changed=name=>name in edits&&edits[name]!==(file(name)?.text||'');
  function keep(){const box=$('#instructionText');if(box&&tab)edits[tab]=box.value;}
  function tabButton(f){
    const mark=changed(f.name)?' <small class="accent">edited</small>':!f.exists?' <small>new</small>':'';
    return btn('instructionTab','note','<span>'+esc(f.name)+mark+'<small>'+(f.where==='maxwell'?'Every chat':'Project')+'</small></span>',tab===f.name?'selected':'','',f.name);
  }
  function draw(){
    warned=false;
    const f=file(tab);
    if(!f)return;
    const others=data.files.filter(o=>o.name!==tab&&(o.exists||text(o.name)));
    const side=beside&&beside!==tab&&file(beside);
    const where=f.where==='maxwell'?'the Maxwell folder':esc(data.project)+(data.branch?' (branch '+esc(data.branch)+')':'');
    const body='<div class="settings instructionFiles"><div class="tabs">'+data.files.map(tabButton).join('')+'</div><div class="fields">'+
      '<p><b>'+esc(f.name)+'</b> in '+where+'. '+esc(f.readers)+(f.name==='MAXWELL.md'?' Saving here approves the text you save.':'')+'</p>'+
      (f.locked?'<div class="notice warn">'+icon('note')+esc(f.locked)+'</div>':
        '<div class="instructionPanes'+(side?' two':'')+'"><textarea id="instructionText" rows="18" spellcheck="false" autofocus placeholder="'+
          esc(f.where==='maxwell'?'Who you are, how you like to work, conventions every assistant should follow.':'Build and test commands, project layout, conventions, things to avoid.')+'">'+esc(text(tab))+'</textarea>'+
          (side?'<div class="instructionBeside"><small>'+esc(side.name)+'</small><pre class="paper">'+esc(text(side.name)||'(empty)')+'</pre></div>':'')+'</div>'+
        '<div class="row">'+(others.length?'<label class="inline">Show beside <select id="instructionBeside"><option value="">Nothing</option>'+
          others.map(o=>'<option '+(o.name===beside?'selected':'')+' value="'+esc(o.name)+'">'+esc(o.name)+'</option>').join('')+'</select></label>'+
          btn('instructionCopy','copy','Use text from '+esc(side?side.name:others[0].name),'link','Replace this text with the other file’s text',side?side.name:others[0].name):'')+
          btn('instructionDraft','spark','Ask '+esc(metalabel(state.chat.id))+' to draft it','link','Put a request in the message box; nothing is sent until you send it',tab)+'</div>')+
      '</div></div>';
    modal('Instruction files',body,'<small class="grow">Only regular files. Maxwell will not overwrite a file that changed on disk.</small>'+
      btn('dismiss','','Close','outline')+(f.locked?'':btn('instructionSave','check','Save '+esc(f.name),'primary','',tab)),true);
    $('#instructionBeside')?.addEventListener('change',e=>{keep();beside=e.target.value;draw();});
  }
  async function open(name){
    data=await call('instructionFiles',{uuid:state.chat.uuid});
    if(!data.files.length)throw Error('Choose a project folder first.');
    edits={};beside='';warned=false;
    tab=file(name)?name:(data.files.find(f=>f.exists&&f.where==='project')||data.files[0]).name;
    draw();
  }
  const DRAFT={
    'MAXWELL.md':'Draft text for MAXWELL.md, the shared context every assistant in Maxwell gets in every chat. Ask me a few short questions first about who I am, how I like to work and the conventions to follow, then show me the text. Do not write the file.',
    other:name=>'Draft '+name+' for this project. Read the code first, then write short, specific instructions for coding assistants: build, test and lint commands, the layout, conventions and things to avoid. Show me the text in your reply; do not write the file.'
  };
  async function act(op,arg){
    if(op==='instructions')return open(arg);
    if(op==='instructionTab'){keep();tab=arg;if(beside===tab)beside='';return draw();}
    if(op==='instructionCopy'){keep();edits[tab]=text(arg);return draw();}
    if(op==='instructionDraft'){
      keep();
      if(blocks())return;
      return draftMessage(arg==='MAXWELL.md'?DRAFT['MAXWELL.md']:DRAFT.other(arg));
    }
    if(op==='instructionSave'){
      keep();
      const f=file(arg);
      data=await call('instructionSave',{uuid:state.chat.uuid,name:arg,text:text(arg),stamp:f.stamp});
      delete edits[arg];
      draw();
      if(arg==='MAXWELL.md'){state=await call('view');notices();}
      return say('Saved '+arg+'.');
    }
  }
  // Closing with unsaved edits warns once; doing it again discards them.
  function blocks(){
    if(!dlg.open||!$('.instructionFiles'))return false;
    keep();
    const names=Object.keys(edits).filter(changed);
    if(!names.length||warned){warned=false;return false;}
    warned=true;say(names.join(' and ')+(names.length===1?' has':' have')+' unsaved edits. Save, or do that again to discard them.');
    return true;
  }
  return {open,act,blocks};
})();
