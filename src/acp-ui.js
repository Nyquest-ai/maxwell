'use strict';
// ACP agents in Connections (0.97): up to three more coding agents that speak the
// Agent Client Protocol, typed in or picked from the ACP Registry. Registry text is
// someone else's data, so everything from it is escaped and links are shown, not opened.
const acpUI=(()=>{
  let registry=null, installed=null;
  const slots=['acp1','acp2','acp3'];
  const isSlot=id=>slots.includes(id);
  const configured=id=>!isSlot(id)||!!state.connections[id]?.path;
  const lines=v=>String(v||'').split('\n').map(l=>l.replace(/\r$/,'')).filter(l=>l.trim().length);
  const form=(prefix,e={})=>`<label>Name<input id="${prefix}Name" maxlength="40" value="${esc(e.name||'')}" placeholder="My agent"></label>
    <label>Program<input id="${prefix}Command" maxlength="1024" spellcheck="false" value="${esc(e.command||'')}" placeholder="C:\\Tools\\agent\\agent.exe"></label>
    <label>Arguments, one per line<textarea id="${prefix}Args" rows="3" spellcheck="false" placeholder="acp">${esc((e.args||[]).join('\n'))}</textarea></label>`;
  const values=prefix=>({name:$('#'+prefix+'Name').value.trim(),command:$('#'+prefix+'Command').value.trim(),args:lines($('#'+prefix+'Args').value)});
  const rule='<p>Each agent runs like OpenCode: in the chat’s folder with its access, every change and command decided by Maxwell’s rules and approval cards. If an agent edits a file or runs a command without asking first, Maxwell stops the reply. Agents sign in and bill on their own; run the program once in a terminal if it needs a sign-in.</p>';
  // The Connections section for a saved agent.
  function fields(id){
    const c=state.connections[id], s=c.source;
    return `<p>${esc(c.detail||'')}</p>${rule}
      ${s?'<small>From the ACP Registry · '+esc(s.registry)+(s.version?' '+esc(s.version):'')+' · '+(s.kind==='binary'?'downloaded':'runs with '+esc(s.kind))+'</small>':''}
      ${form('acp',{name:metalabel(id),command:c.path,args:c.args})}
      <div class="row">${btn('acpTest','sync','Test','outline','','acp')}${btn('acpSave','check','Save agent','outline','',id)}${btn('acpRemove','close','Remove','outline','',id)}</div><div id="acpResult"></div>`;
  }
  function add(){
    if(slots.every(configured))return say('Maxwell has room for three ACP agents. Remove one in Connections first.');
    installed=null;
    modal('Add an ACP agent',`<div class="fields">
      <p>The <b>Agent Client Protocol</b> lets coding agents work in apps like Maxwell. Pick one from the ACP Registry, or type in a program you already have.</p>${rule}
      <h3>ACP Registry</h3><div id="acpRegistry">${registry?list():'<p>'+btn('acpRegistry','globe','Load the list','outline')+' <small>Fetches registry.json from cdn.agentclientprotocol.com. Nothing is installed until you choose.</small></p>'}</div>
      <h3>Program</h3>${form('acpNew')}<div id="acpResult"></div></div>`,
      btn('acpTest','sync','Test','outline','','acpNew')+btn('acpSave','check','Add agent','primary'),true);
  }
  function list(){
    if(!registry.length)return '<p>The registry lists no agents that run on Windows x64.</p>';
    return '<div class="acpList">'+registry.map(a=>`<div class="acpRow"><div><b>${esc(a.name)}</b> <small>${esc(a.version)}${a.license?' · '+esc(a.license):''}</small>
      <small>${esc(a.description)}</small>${a.repository?'<small class="path">'+esc(a.repository)+'</small>':''}</div><div class="row">
      ${a.binary?btn('acpInstall','import','Download','outline','Download the Windows x64 build, check it against the registry’s SHA-256 and unpack it in your Maxwell profile',a.id+'|binary'):''}
      ${a.npx?btn('acpInstall','','npx','outline','Run with Node.js npx: '+a.npx.package,a.id+'|npx'):''}
      ${a.uvx?btn('acpInstall','','uvx','outline','Run with uv: '+a.uvx.package,a.id+'|uvx'):''}</div></div>`).join('')+'</div>';
  }
  async function load(){
    say('Loading the ACP Registry…');
    const r=await call('acpRegistry');
    registry=r.agents;
    const box=$('#acpRegistry');
    if(box)box.innerHTML=list();
    say(registry.length+' agents run on Windows x64');
  }
  async function install(arg){
    const [id,kind]=String(arg).split('|');
    say(kind==='binary'?'Downloading and checking…':'Finding '+kind+'…');
    const r=await call('acpInstall',{agentId:id,kind});
    installed=r;
    $('#acpNewName').value=r.name;$('#acpNewCommand').value=r.command;$('#acpNewArgs').value=r.args.join('\n');
    say(kind==='binary'?'Downloaded and checked. Testing…':'Testing… The first npx or uvx run downloads the agent.');
    return test('acpNew');
  }
  async function test(prefix){
    const v=values(prefix), out=$('#acpResult');
    if(out)out.innerHTML='<small>Starting '+esc(v.name||'the agent')+'…</small>';
    try{
      const r=await call('acpProbe',v);
      if(out)out.innerHTML='<div class="notice">'+esc(r.name||v.name)+(r.version?' '+esc(r.version):'')+' answered over ACP.'+
        (r.signIn.length?' Sign-in: '+esc(r.signIn.join(', '))+'.':'')+(r.images?' Accepts pictures.':'')+(r.resume?' Can continue its sessions.':'')+'</div>';
      say('The agent answered');
    }catch(e){ if(out)out.innerHTML='<div class="notice warn">'+esc(e.message)+'</div>'; throw e; }
  }
  async function save(slot){
    const prefix=slot?'acp':'acpNew', v=values(prefix);
    const source=!slot&&installed&&installed.command===v.command?installed.source:slot?state.connections[slot].source:undefined;
    const r=await call('acpSave',{...v,...(slot&&{slot}),...(source&&{source})});
    state=r.view;draw(state);installed=null;
    setup(r.saved.slot);say(r.saved.name+' saved');
  }
  async function remove(slot){
    const r=await call('acpRemove',{slot});
    state=r.view;draw(state);
    setup('codex');say('Agent removed');
  }
  function act(op,arg){
    if(op==='acpAdd')return add();
    if(op==='acpRegistry')return load();
    if(op==='acpInstall')return install(arg);
    if(op==='acpTest')return test(arg||'acpNew');
    if(op==='acpSave')return save(isSlot(arg)?arg:'');
    if(op==='acpRemove')return remove(arg);
  }
  return { slots, isSlot, configured, fields, act };
})();
