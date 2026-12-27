'use strict';
// Work on a branch: a chat's agent edits a separate git worktree, then the
// user merges it into their checkout, keeps the branch or discards it.
const branchUI=(()=>{
  const plural=(n,word)=>n+' '+word+(n===1?'':'s');
  function fileList(files,total){
    if(!files?.length)return '';
    return '<ul class="branchFiles">'+files.slice(0,12).map(f=>'<li class="ell" title="'+esc(f)+'">'+esc(f)+'</li>').join('')+'</ul>'+(total>12?'<p>…and '+(total-12)+' more</p>':'');
  }
  async function open(){
    const uuid=state.chat.uuid;
    const info=await call('branchStatus',{uuid});
    if(state.chat.uuid!==uuid)return;
    if(!info.worktree){
      if(info.error)return modal('Work on a branch','<p>'+esc(info.error)+'</p>',btn('dismiss','','Close','primary'));
      return modal('Work on a branch','<p>Give this chat its own copy of the repository on a new branch. The agent edits that copy, so other chats and your own checkout are not touched. When you are happy with the result, merge it into your branch.</p>'+
        '<p>The branch starts from your current commit'+(info.repo.branch?' on <b>'+esc(info.repo.branch)+'</b>':'')+'. '+
        (info.repo.dirty?'<b>'+plural(info.repo.dirty,'uncommitted change')+' in your folder will not be included.</b> Commit them first if the agent needs them.':'Your folder has no uncommitted changes.')+'</p>'+
        '<p>The branch folder is kept in Maxwell’s profile folder. Undo snapshots and Review keep working there.</p>',
        btn('dismiss','','Cancel','outline')+btn('branchCreate','branch','Start branch','primary'));
    }
    const w=info.worktree,s=info.status;
    if(!s)return modal('Branch · '+esc(w.branch),'<div class="notice warn">'+esc(info.error||'The branch could not be read.')+'</div><p>You can discard the branch to return this chat to the project folder.</p>',
      btn('branchDiscard','trash','Discard branch','danger'));
    const ready=s.commits||s.uncommitted;
    modal('Branch · '+esc(w.branch),
      '<div class="spendStats"><div><small>Changes on the branch</small><strong>'+plural(s.fileCount,'file')+'</strong><small>'+plural(s.commits,'commit')+(s.uncommitted?' · '+plural(s.uncommitted,'uncommitted change'):'')+'</small></div>'+
      '<div><small>Merges into</small><strong>'+esc(s.into||'(no branch)')+'</strong><small>'+(s.intoDirty?plural(s.intoDirty,'uncommitted change')+' in your folder':'Your folder is clean')+'</small></div>'+
      '<div><small>Started from</small><strong>'+esc(s.baseBranch||'detached HEAD')+'</strong><small>'+esc(w.base.slice(0,9))+'</small></div></div>'+
      fileList(s.files,s.fileCount)+
      '<label>Commit message for uncommitted changes<input id="branchMessage" maxlength="4000" value="'+esc('Maxwell: '+state.chat.title)+'"></label>'+
      '<p><b>Merge</b> commits any uncommitted work on the branch with your git name and hooks, then merges it into <b>'+esc(s.into||'your branch')+'</b> if git finds no conflicts. Nothing is pushed. '+
      '<b>Keep branch</b> removes the branch folder and returns this chat to your project folder, keeping the branch for later. <b>Discard</b> deletes the folder and the branch.</p>'+
      (s.intoDirty?'<div class="notice warn">Commit or stash the changes in your project folder before merging.</div>':'')+
      (s.conflicts?.length?'<div class="notice warn">Merging now would conflict in '+plural(s.conflicts.length,'file')+': '+esc(s.conflicts.slice(0,5).join(', '))+'. Ask the agent to merge '+esc(s.into)+' into its branch and resolve them.</div>':'')+
      (w.pr?'<p>'+icon('external',14)+' Pull request '+(w.pr.url?'<a href="#" data-do="branchPrLink" data-arg="'+esc(w.pr.url)+'">'+esc(w.pr.url.replace(/^https:\/\/github\.com\//,''))+'</a>':'branch pushed')+' · push again to update it.</p>':''),
      btn('branchDiscard','trash','Discard','danger')+btn('branchKeep','folder','Keep branch','outline')+
      (ready?btn('branchPr','external',w.pr?'Push again…':'Open pull request…','outline'):'')+
      (ready&&s.into&&!s.intoDirty&&!s.conflicts?.length?btn('branchMerge','check','Merge into '+esc(s.into),'primary'):''),true);
  }
  async function act(op){
    const uuid=state.chat.uuid;
    if(op==='branchCreate'){
      say('Starting a branch…');
      const r=await call('branchCreate',{uuid});
      draw(r.view);
      await open();
      return say('Working on '+r.worktree.branch);
    }
    if(op==='branchMerge'){
      say('Merging…');
      const r=await call('branchMerge',{uuid,message:$('#branchMessage')?.value||''});
      draw(r.view);
      const m=r.result;
      if(m.conflicts?.length)return modal('Merge stopped','<p>Git found conflicts with <b>'+esc(m.into)+'</b> in '+plural(m.conflicts.length,'file')+'. Nothing in your project folder changed'+(m.committed?'. The branch’s uncommitted work was committed on the branch':'')+'.</p>'+fileList(m.conflicts,m.conflicts.length)+
        '<p>Ask the agent in this chat to merge <b>'+esc(m.into)+'</b> into its branch and resolve the conflicts, then merge again.</p>',btn('dismiss','','Close','primary'));
      await open();
      return say(m.merged?'Merged '+plural(m.commits,'commit')+' into '+m.into+' · '+m.hash:m.reason||'Nothing to merge');
    }
    if(op==='branchPr')return pullRequest(uuid);
    if(op==='branchPrSend'){
      say('Pushing the branch…');
      const r=await call('branchPr',{uuid,confirm:true,title:$('#prTitle').value,body:$('#prBody').value,message:$('#prMessage').value,draft:$('#prDraft').checked});
      draw(r.view);
      const m=r.result;
      if(!m.pushed)return modal('Nothing pushed','<p>'+esc(m.reason||'The branch has no changes yet.')+'</p>',btn('dismiss','','Close','primary'));
      const link=m.url||m.compare;
      return modal(m.url?(m.existing?'Pull request updated':'Pull request opened'):'Branch pushed',
        '<p>Pushed '+plural(m.commits,'commit')+' on <b>'+esc(m.branch)+'</b> to '+esc(m.remote)+(m.committed?', after committing the uncommitted work on the branch':'')+'.</p>'+
        (m.url?'<p>'+(m.existing?'The pull request into <b>'+esc(m.base)+'</b> already existed and now has these commits.':'Opened a pull request into <b>'+esc(m.base)+'</b>.')+'</p>'
          :m.compare?'<p>'+(m.ghError?'GitHub CLI could not open the pull request: '+esc(m.ghError)+'. ':'')+'Open GitHub to create the pull request into <b>'+esc(m.base)+'</b>.</p>'
          :'<p>Open a pull request into <b>'+esc(m.base)+'</b> on your Git host.</p>'),
        btn('dismiss','','Close',link?'outline':'primary')+(link?btn('branchPrLink','external',m.url?'Open pull request':'Open on GitHub','primary','',link):''));
    }
    if(op==='branchKeep'){
      const r=await call('branchKeep',{uuid});
      draw(r.view);
      return say('Kept branch '+r.result.branch+'. This chat works in your project folder again.');
    }
    if(op==='branchDiscard'){
      return modal('Discard this branch?','<p>The branch folder and the branch are deleted, including any work that was not merged. This chat then works in your project folder again.</p>',
        btn('dismiss','','Cancel','outline')+btn('branchDiscardConfirm','trash','Discard branch','danger'));
    }
    if(op==='branchDiscardConfirm'){
      const r=await call('branchDiscard',{uuid,confirm:true});
      draw(r.view);
      return say('Discarded '+r.result.branch);
    }
  }
  // Pull request (0.94): shows where the branch goes first; nothing is pushed until you confirm.
  async function pullRequest(uuid){
    say('Checking the remote…');
    const {info,title,body}=await call('branchPrPreview',{uuid});
    if(state.chat.uuid!==uuid)return;
    const how={ready:'GitHub CLI is signed in, so Maxwell opens the pull request for you.',missing:'GitHub CLI (gh) is not installed, so Maxwell pushes the branch and opens GitHub for you to finish the pull request.',
      signedOut:'GitHub CLI is not signed in (run gh auth login), so Maxwell pushes the branch and opens GitHub for you to finish the pull request.',notGitHub:'This remote is not on GitHub, so Maxwell pushes the branch for you to open the pull request there.'}[info.gh]||'';
    modal('Open a pull request',
      '<div class="spendStats"><div><small>Branch</small><strong class="ell">'+esc(info.branch)+'</strong><small>'+plural(info.commits,'commit')+(info.uncommitted?' · '+plural(info.uncommitted,'uncommitted change'):'')+'</small></div>'+
      '<div><small>Into</small><strong>'+esc(info.base)+'</strong><small>'+esc(info.remote)+' · <span class="ell">'+esc(info.url)+'</span></small></div></div>'+
      fileList(info.files,info.fileCount)+
      '<label>Title<input id="prTitle" maxlength="240" value="'+esc(title)+'"></label>'+
      '<label>Description<textarea id="prBody" rows="6" maxlength="60000">'+esc(body)+'</textarea></label>'+
      (info.uncommitted?'<label>Commit message for uncommitted changes<input id="prMessage" maxlength="4000" value="'+esc('Maxwell: '+title)+'"></label>':'<input id="prMessage" type="hidden" value="">')+
      (info.gh==='ready'?'<label class="check"><input id="prDraft" type="checkbox"> Open as a draft</label>':'<input id="prDraft" type="checkbox" hidden>')+
      '<p>'+esc(how)+' Maxwell '+(info.uncommitted?'commits the uncommitted work with your git name and hooks, then ':'')+'pushes only <b>'+esc(info.branch)+'</b> with your git credentials. It never force-pushes, and your own checkout is not touched.</p>',
      btn('dismiss','','Cancel','outline')+btn('branchPrSend','external','Push and open pull request','primary'),true);
  }
  return {open,act};
})();
