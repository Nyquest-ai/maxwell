'use strict';
// The Board (0.94): every agent at a glance. Four columns: Needs you, Working, Ready to
// review and Done. Approve or decline, steer, stop and open chats from the cards. It stays
// current while open.
const boardUI=(()=>{
  const COLUMNS=[['needs','Needs you','shield'],['working','Working','spark'],['review','Ready to review','eye'],['done','Done','check']];
  let timer=null,busy=false;
  const since=ms=>{const s=Math.max(0,Math.round((Date.now()-ms)/1000));return s<60?s+'s':s<3600?Math.floor(s/60)+'m':s<86400?Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m':Math.floor(s/86400)+'d';};
  const money=n=>n==null?'':n<0.01?'<$0.01':'$'+n.toFixed(2);
  function card(c){
    const meta=[c.label,c.place&&icon('folder',12)+' '+esc(c.place),c.branch&&icon('branch',12)+' '+esc(c.branch.name)+(c.branch.pr?' · PR':''),
      c.column==='working'&&c.started?since(c.started):c.at?since(c.at)+' ago':'',c.files?c.files+(c.files===1?' file':' files'):'',money(c.cost)].filter(Boolean);
    const a=c.approval;
    const actions=[];
    if(a){
      actions.push(btn('boardAllow','check','Allow','primary','Allow this '+(a.kind==='command'?'command':a.kind==='site'?'site':a.kind==='memory'?'note':a.kind==='chat'?'chat':a.kind==='file'?'file':'tool call'),c.uuid+'|'+a.ticket));
      actions.push(btn('boardDecline','close','Decline','outline','',c.uuid+'|'+a.ticket));
    }
    if(c.column==='working'){
      actions.push(btn('boardSteer','right',c.steerable?'Steer…':'Send next…','outline',c.steerable?'Add to this reply while it works':'Send a message after this reply finishes',c.uuid));
      actions.push(btn('boardStop','stop','Stop','outline','Stop this reply',c.uuid+'|'+(c.request||'')));
    }
    if(c.branch&&c.column==='review')actions.push(btn('boardBranch','branch','Branch…','outline','Merge, open a pull request, keep or discard',c.uuid));
    actions.push(btn('boardOpen','chat','Open','outline','',c.uuid));
    return '<div class="boardCard'+(c.column==='needs'?' warn':'')+(c.unread?' unread':'')+'" data-uuid="'+esc(c.uuid)+'">'+
      '<div class="boardTop">'+logo(c.id,18)+'<b class="ell" title="'+esc(c.title)+'">'+esc(c.title)+'</b></div>'+
      (c.why?'<div class="boardWhy">'+esc(c.why)+'</div>':'')+
      (a?.details&&(a.kind==='command'||a.kind==='memory')?'<pre class="boardDetail">'+esc(a.details.split('\n').filter(l=>!l.startsWith('Folder: ')).join('\n'))+'</pre>':'')+
      (c.line?'<div class="boardLine ell" title="'+esc(c.line)+'">'+esc(c.line)+'</div>':'')+
      '<small class="boardMeta">'+meta.join(' · ')+'</small>'+
      '<div class="boardActions">'+actions.join('')+'</div></div>';
  }
  function html(b){
    if(!b.cards.length)return '<p>Nothing to show yet. Chats that are working, need you, are ready to review or finished in the last three days appear here.</p>';
    return '<div class="board" id="board">'+COLUMNS.map(([k,name,ico])=>{
      const list=b.cards.filter(c=>c.column===k);
      return '<section class="boardCol" data-col="'+k+'"><h3>'+icon(ico,15)+' '+name+' <small>'+list.length+'</small></h3>'+
        (list.length?list.map(card).join(''):'<p class="boardEmpty">'+({needs:'Nothing is waiting for you.',working:'No replies running.',review:'Nothing to review.',done:'No recent replies.'}[k])+'</p>')+'</section>';
    }).join('')+'</div>';
  }
  async function open(){
    const b=await call('board');
    modal('Board',html(b),'<small class="grow">Updates live · Ctrl + B</small>'+btn('dismiss','','Close','primary'),true);
    dlg.classList.add('board-view');
    watch();
  }
  async function refresh(){
    if(busy||!dlg.open||!$('#board,.board-view .dlgbody'))return stop();
    busy=true;
    try{
      const b=await call('board');
      const body=dlg.querySelector('.board-view .dlgbody');
      // Keep the scroll position and leave a card the user is acting on alone.
      if(body&&!body.contains(document.activeElement)||document.activeElement===body){const top=body.scrollTop;body.innerHTML=html(b);body.scrollTop=top;}
    }catch{}finally{busy=false;}
  }
  function watch(){stop();timer=setInterval(()=>{if(!dlg.open||!dlg.classList.contains('board-view'))return stop();refresh();},2000);}
  function stop(){clearInterval(timer);timer=null;}
  // Replies finishing elsewhere refresh an open Board at once.
  function finished(){if(dlg.open&&dlg.classList.contains('board-view'))refresh();}
  async function act(op,arg){
    const [uuid,extra]=String(arg||'').split('|');
    if(op==='boardOpen'){closeDialog();return invoke('open',uuid);}
    if(op==='boardAllow'||op==='boardDecline'){
      await call('boardDecide',{uuid,ticket:extra,allow:op==='boardAllow'});
      say(op==='boardAllow'?'Allowed.':'Declined.');
      return refresh();
    }
    if(op==='boardStop'){await call('stop',{uuid,request:extra||undefined});say('Stopping…');return refresh();}
    if(op==='boardBranch'){closeDialog();await invoke('open',uuid);return branchUI.open();}
    if(op==='boardSteer'){
      stop();
      return modal('Add to the reply','<p>Your message goes into the running reply when the assistant can take it in (Claude Code and OpenCode), or is sent after it finishes.</p>'+
        '<textarea id="boardSteerText" rows="4" maxlength="16000" autofocus placeholder="Change direction, add a detail…"></textarea>',
        btn('board','','Back','outline')+btn('boardSteerSend','right','Send','primary','',uuid));
    }
    if(op==='boardSteerSend'){
      const text=$('#boardSteerText')?.value.trim();
      if(!text)throw Error('Write your message first.');
      const r=await call('steer',{uuid,text});
      say(r.steered?'Added to the reply while it works.':r.ended?'That reply had finished. Open the chat to send it.':'Sends after this reply finishes.');
      return open();
    }
  }
  return {open,act,finished,stop};
})();
