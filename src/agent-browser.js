'use strict';
// The assistant browser panel (0.93). The page itself is a separate, sandboxed
// native view placed over #abView (src/agent-browser.cjs); this draws only the
// bar around it from the state the main process sends. No page script, cookie
// or content enters this window: only the address, title and loading state.
const agentBrowserUI=(()=>{
  let s={open:false}, last='';
  const panel=()=>document.getElementById('abPanel');
  const ask=(op,extra={})=>call('agentBrowser',{op,...extra});
  // Where the page goes, in this window's CSS pixels; nothing while a dialog is open,
  // since the page would cover it.
  function place(){
    const view=document.getElementById('abView');
    const hidden=!s.open||!view||dlg.open||!!document.getElementById('updating');
    const r=hidden?null:view.getBoundingClientRect();
    const rect=r&&r.width>40&&r.height>40?{x:r.left,y:r.top,width:r.width,height:r.height}:null;
    const key=JSON.stringify(rect);
    if(key===last)return;
    last=key;
    ask('bounds',{rect}).catch(()=>{});
  }
  function skeleton(p){
    p.innerHTML='<div class="abBar">'+mini('abBack','left','Back')+mini('abReload','sync','Reload')+
      '<input id="abAddress" spellcheck="false" autocomplete="off" aria-label="Address" placeholder="Address, such as localhost:3000">'+
      '<button type="button" class="outline abPause" data-do="abPause"></button>'+mini('abClose','close','Close the browser · clears its cookies')+'</div>'+
      '<div class="abInfo" role="status"></div><div class="abBlocked" hidden></div><div id="abView"><p class="abEmpty">Assistants open pages here when a task needs a website. Local dev servers open at once; any other site asks you first. This browser has none of your sign-ins.</p></div>';
    p.querySelector('#abAddress').addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();act('abGo',e.target.value);}
    });
    new ResizeObserver(place).observe(p.querySelector('#abView'));
  }
  function render(){
    const p=panel();
    if(!p)return;
    document.getElementById('layout')?.classList.toggle('browsing',!!s.open);
    p.hidden=!s.open;
    if(s.open&&!p.firstChild)skeleton(p);
    if(s.open){
      const who=state?.list?.find(t=>t.uuid===s.owner);
      const address=p.querySelector('#abAddress');
      if(document.activeElement!==address)address.value=s.url&&s.url!=='about:blank'?s.url:'';
      p.querySelector('[data-do=abBack]').disabled=!s.canBack;
      const pause=p.querySelector('.abPause');
      pause.textContent=s.paused?'Resume':'Pause';
      pause.title=s.paused?'Let the assistant use the browser again':'Stop the assistant from using the browser until you resume';
      p.querySelector('.abInfo').innerHTML=(s.loading?'<span class="abSpin"></span>':icon('globe',13))+
        '<span class="ell">'+esc(s.paused?'Paused: the assistant waits until you resume':who?metalabel(who.id)+' · '+who.title:'Maxwell browser')+'</span><small>Private · no sign-ins</small>';
      const blocked=p.querySelector('.abBlocked');
      blocked.hidden=!s.blocked;
      blocked.innerHTML=s.blocked?icon('lock',13)+'<span class="ell">Stopped a move to '+esc(s.blocked.host||s.blocked.url)+'</span>'+(s.blocked.host?btn('abAllow','check','Allow site','link','Allow this site for this chat and open it'):''):'';
      p.querySelector('.abEmpty')?.toggleAttribute('hidden',!!s.url&&s.url!=='about:blank');
    }
    last='';
    requestAnimationFrame(place);
  }
  // A dialog over the window hides the page until it closes.
  new MutationObserver(place).observe(dlg,{attributes:true,attributeFilter:['open']});
  window.addEventListener('resize',place);
  async function act(op,arg){
    if(op==='abShow'){s=await ask('show')||s;render();return;}
    if(op==='abGo'){s=await ask('go',{url:String(arg||'').trim()})||s;render();return;}
    if(op==='abBack'){s=await ask('back')||s;return render();}
    if(op==='abReload'){s=await ask('reload')||s;return render();}
    if(op==='abPause'){s=await ask('pause',{on:!s.paused})||s;return render();}
    if(op==='abAllow'){s=await ask('allow')||s;return render();}
    if(op==='abClose'){s=await ask('close')||{open:false};return render();}
  }
  function update(value){if(value&&typeof value==='object'){s=value;render();}}
  return {act,update,render,place,state:()=>s};
})();
