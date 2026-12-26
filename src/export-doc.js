'use strict';
// Export a chat as a web page or PDF (0.91).
// build(source, render) returns one standalone HTML file: no scripts, no
// outside loads (its CSP allows only its own inline styles), readable offline
// and printable. source comes from the host's exportSource op; render turns a
// reply's Markdown into sanitized HTML (DOMPurify in the window, a stub in tests).
const exportDoc=(()=>{
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const when=at=>{try{return at?new Date(at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'';}catch{return '';}};
  const CSS=`:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#1d1d1f;font:15px/1.6 "Segoe UI",system-ui,-apple-system,sans-serif}
main{max-width:820px;margin:0 auto;padding:40px 28px 60px}
header{border-bottom:1px solid #e3e3e8;margin-bottom:28px;padding-bottom:16px}
h1{font-size:26px;line-height:1.25;margin:0 0 6px}
header p{margin:0;color:#6b6b73;font-size:13px}
.tags span{display:inline-block;margin:6px 6px 0 0;padding:1px 8px;border-radius:10px;background:#f0f0f4;color:#45454d;font-size:12px}
section.turn{margin:0 0 26px;break-inside:auto}
.who{display:flex;gap:8px;align-items:baseline;font-weight:600;font-size:13px;color:#45454d;margin:0 0 6px}
.who small{font-weight:400;color:#8a8a93}
.who .mark{color:#b7791f}
.question{background:#f4f4f8;border-radius:10px;padding:10px 14px;white-space:pre-wrap;word-wrap:break-word;margin:0 0 14px}
.answer{word-wrap:break-word}
.answer>:first-child{margin-top:0}
pre{background:#f6f8fa;border:1px solid #e3e3e8;border-radius:8px;padding:10px 12px;overflow:auto;white-space:pre-wrap;word-wrap:break-word;font:13px/1.5 Consolas,"Cascadia Mono",monospace}
code{font-family:Consolas,"Cascadia Mono",monospace;font-size:.92em;background:#f6f8fa;border-radius:4px;padding:0 3px}
pre code{background:none;padding:0}
blockquote{margin:0 0 12px;padding:0 12px;border-left:3px solid #d0d0d8;color:#55555d}
table{border-collapse:collapse;margin:0 0 12px;display:block;overflow:auto}
th,td{border:1px solid #e3e3e8;padding:5px 9px;text-align:left}
a{color:#2b59c3}
.notes,.file{border:1px solid #e3e3e8;border-radius:10px;padding:12px 16px;margin:0 0 22px}
.notes h2,.file h2{font-size:14px;margin:0 0 8px;color:#45454d}
.file pre{margin:0}
footer{margin-top:40px;color:#8a8a93;font-size:12px;text-align:center}
@media print{main{padding:0;max-width:none}.question,pre{break-inside:avoid}a{color:inherit}}`;
  function build(source,render){
    const s=source||{},turns=Array.isArray(s.turns)?s.turns:[],files=Array.isArray(s.files)?s.files:[];
    const title=String(s.title||'Maxwell conversation').slice(0,200);
    const parts=[];
    if(s.notes)parts.push('<section class="notes"><h2>Pinned notes</h2><div class="answer">'+render(String(s.notes))+'</div></section>');
    for(const t of turns){
      parts.push('<section class="turn">'+
        '<p class="who">You'+(t.bookmarked?' <span class="mark" title="Bookmarked">★ Bookmarked</span>':'')+'</p>'+
        '<div class="question">'+esc(t.question)+'</div>'+
        '<p class="who">'+esc(t.label||'Assistant')+(t.model?' <small>'+esc(t.model)+'</small>':'')+(t.at?' <small>'+esc(when(t.at))+'</small>':'')+'</p>'+
        '<div class="answer">'+render(String(t.answer||''))+'</div></section>');
    }
    for(const f of files)parts.push('<section class="file"><h2>File snapshot · '+esc(f.name)+'</h2><pre>'+esc(f.text)+'</pre></section>');
    const count=turns.length;
    return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'+
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="Maxwell">'+
      '<title>'+esc(title)+'</title><style>'+CSS+'</style></head><body><main>'+
      '<header><h1>'+esc(title)+'</h1><p>'+count+' message'+(count===1?'':'s')+(s.at?' · exported '+esc(when(s.at)):'')+'</p>'+
      (Array.isArray(s.tags)&&s.tags.length?'<p class="tags">'+s.tags.map(x=>'<span>#'+esc(x)+'</span>').join('')+'</p>':'')+'</header>'+
      parts.join('\n')+'<footer>Exported from Maxwell</footer></main></body></html>\n';
  }
  return {build,CSS};
})();
if(typeof module!=='undefined')module.exports=exportDoc;
