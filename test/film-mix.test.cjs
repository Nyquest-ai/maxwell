'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const childProcess=require('node:child_process');
const {execFileSync}=childProcess;
const {createHash}=require('node:crypto');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {analyzeVideo,mixFilm,preflight}=require('../src/film-mix.cjs');
const {detect}=require('../src/file-detect.cjs');
const exe=path.resolve(__dirname,'../dist/tools/gambit-media/ffmpeg'+(process.platform==='win32'?'.exe':''));
const windows={skip:!['win32','linux'].includes(process.platform)||!fs.existsSync(exe)?'Media engine not staged':false};
function sample(args){
  return execFileSync(exe,['-hide_banner','-nostdin','-loglevel','error',...args,'pipe:1'],{windowsHide:true});
}
function pulse(t0,t1,length){
  return 'aevalsrc=if(between(t\\,'+t0+'\\,'+(t0+.05)+')+between(t\\,'+t1+'\\,'+(t1+.05)+')\\,0.5*sin(2*PI*t*650)\\,0):s=48000:d='+length;
}
function movie(sound){
  return sample(['-f','lavfi','-i','color=c=blue:s=120x90:r=20:d=2',
    ...(sound?['-f','lavfi','-i',sound,'-c:a','libopus']:[]),'-c:v','libvpx-vp9','-f','webm']);
}
function song(input){return sample(['-f','lavfi','-i',input,'-c:a','libmp3lame','-f','mp3']);}

test('a shot with sharp impacts matches two offset musical accents and retains the original timing',windows,async()=>{
  await preflight();
  const video=movie(pulse(.4,1.25,2)),music=song(pulse(.8,1.65,3.5));
  const analysis=await analyzeVideo({bytes:video});
  assert.equal(analysis.detector,'audio');
  assert.equal(analysis.hits.length,2);
  assert(Math.abs(analysis.hits[0]-.4)<.04 && Math.abs(analysis.hits[1]-1.25)<.04);
  const result=await mixFilm({video,music,analysis});
  assert.equal(result.matched,2);
  assert(Math.abs(result.offset-.4)<.05);
  assert(Math.abs(result.duration-2)<.05);
  assert.equal(detect(result.bytes).format,'mp4');
});

test('silent static film and shorter music loop to a complete MP4 without fabricated hits',windows,async()=>{
  const video=movie(),music=song('sine=frequency=440:duration=0.7');
  const analysis=await analyzeVideo({bytes:video});
  assert.equal(analysis.hasAudio,false);
  assert.deepEqual(analysis.hits,[]);
  const result=await mixFilm({video,music,analysis});
  assert.equal(result.matched,0);
  assert.equal(result.offset,0);
  assert.equal(detect(result.bytes).format,'mp4');
  const recheck=await analyzeVideo({bytes:result.bytes});
  assert(recheck.hasAudio);
  assert(Math.abs(recheck.duration-2)<.05);
  await assert.rejects(mixFilm({video,music:song('anullsrc=r=48000:d=2'),analysis}),/silent/);
});

test('rejected media and canceled requests cannot run a mix',async()=>{
  const bytes=Buffer.from('#EXTM3U\n#EXTINF:10,\nhttps://example.org/fragment.mp4');
  await assert.rejects(analyzeVideo({bytes}),/Unsupported/);
  await assert.rejects(mixFilm({video:bytes,music:bytes}),/Unsupported/);
  const signal=AbortSignal.abort();
  for(const request of [preflight(signal),analyzeVideo({bytes,signal}),mixFilm({signal})])
    await assert.rejects(request,{name:'AbortError'});
});

// (1.2) Keep the scoring tests runnable before the media engine is staged.
// Only the converter is simulated. The mixer still verifies a file, stages
// both inputs, reads the finished output and removes its working directory.
const mp4=Buffer.from('000000186674797069736f6d0000020069736f6d6d703432','hex');
const webm=Buffer.from('1a45dfa37765626d','hex');
const wav=Buffer.from('RIFF0000WAVE');
const noAudio={stderr:"Stream map '0:a:0' matches no streams."};
const frameSize=40*24;
const frames=count=>Buffer.alloc(count*frameSize);

// At 12 kHz each 10 ms window holds 120 samples.
function pcm(length,...accents){
  const samples=new Int16Array(length*120);
  for(const i of accents)samples.fill(16384,i*120,(i+1)*120);
  return Buffer.from(samples.buffer);
}

function fixture(t){
  const scratch=fs.mkdtempDisposableSync(path.join(__dirname,'film-mix-'));
  const root=fs.realpathSync(scratch.path);
  const binary=path.join(root,'tools/gambit-media',path.basename(exe));
  const temp=path.join(root,'temp');
  t.after(()=>{
    try{assert.deepEqual(fs.readdirSync(temp),[],'staged media should be removed');}
    finally{scratch.remove();}
  });
  fs.mkdirSync(temp);
  fs.mkdirSync(path.dirname(binary),{recursive:true});
  const marker=Buffer.from('test converter');
  fs.writeFileSync(binary,marker);
  t.mock.method(os,'tmpdir',()=>temp);
  t.mock.method(require('../src/platform.cjs'),'addonRoot',()=>root);
  t.mock.property(require('../src/media-reader.cjs'),'FFMPEG_DIGEST',createHash('sha256').update(marker).digest('hex'));

  const f={binary,frames:frames(100),audio:noAudio,music:pcm(200,40,140),
    output:mp4,progress:'out_time_us=2000000\n',inspections:[],kills:[]};
  t.mock.method(childProcess,'spawn',(file,args,options)=>{
    assert.equal(file,binary);
    const {stdio}=options;
    const input=fs.readFileSync(stdio[0]);
    const child=new EventEmitter();
    child.stderr=new EventEmitter();
    if(stdio[1]==='pipe')child.stdout=new EventEmitter();
    child.kill=signal=>f.kills.push(signal);
    let reply;
    if(args.includes('rawvideo')){
      f.inspections.push(input);
      reply=f.frames;
    }else if(args.includes('s16le')){
      reply=detect(input).kind==='video'?f.audio:f.music;
    }else if(args.includes('-filter_complex')){
      f.mix={video:input,music:fs.readFileSync(stdio[3]),args,options,filter:args[args.indexOf('-filter_complex')+1]};
      fs.writeSync(stdio[1],f.output);
      if(f.outputSize)fs.ftruncateSync(stdio[1],f.outputSize);
    }else{
      assert.ok(args.includes('-progress'));
      assert.deepEqual(input,f.output);
      reply=Buffer.from(f.progress);
    }
    queueMicrotask(()=>{
      f.onRun?.();
      if(reply instanceof Error)return child.emit('error',reply);
      if(reply?.stderr)child.stderr.emit('data',reply.stderr);
      else if(reply)child.stdout.emit('data',reply);
      child.emit('close',reply?.stderr?1:0);
    });
    return child;
  });

  // The mixer captures spawn, the binary path and its digest at import.
  // Leave the original module available to the real converter tests above.
  const id=require.resolve('../src/film-mix.cjs'),original=require.cache[id];
  delete require.cache[id];
  try{return Object.assign(f,require(id));}
  finally{require.cache[id]=original;}
}

test('empty, oversized and wrong-kind sources are rejected before conversion',async()=>{
  for(const bytes of [new Uint8Array(mp4),Buffer.alloc(0),Buffer.alloc(64*1024*1024+1)]){
    await assert.rejects(analyzeVideo({bytes}),/Invalid film source size/);
  }
  await assert.rejects(analyzeVideo({bytes:wav}),/Unsupported film source format/);
  await assert.rejects(mixFilm({video:mp4,music:webm}),/Unsupported film source format/);
});

test('the converter is verified again before staging a video',async t=>{
  const f=fixture(t);
  await f.preflight();
  t.mock.method(fs.promises,'mkdtemp',assert.fail);
  fs.appendFileSync(f.binary,'changed');
  await assert.rejects(f.analyzeVideo({bytes:mp4}),/could not be verified/);
  t.mock.method(fs.promises,'realpath',async file=>file+'.elsewhere');
  await assert.rejects(f.preflight(),/converter is unavailable/);
});

test('video length is checked at both ends before decoding audio',async t=>{
  const f=fixture(t);
  f.audio={stderr:'broken audio'};
  for(const count of [19,3001]){
    f.frames=frames(count);
    await assert.rejects(f.analyzeVideo({bytes:webm}),/between 0\.4 and 60 seconds/);
  }
  f.audio=noAudio;
  for(const count of [20,3000]){
    f.frames=frames(count);
    assert.deepEqual(await f.analyzeVideo({bytes:webm}),{duration:count/50,hits:[],hasAudio:false,detector:'none'});
  }
});

test('silent audio falls back to motion and ignores a much weaker change',async t=>{
  const f=fixture(t);
  f.frames=frames(150);
  f.frames.fill(255,20*frameSize,65*frameSize);
  f.frames.fill(32,115*frameSize);
  f.audio=pcm(300);
  assert.deepEqual(await f.analyzeVideo({bytes:mp4}),{duration:3,hits:[.4,1.3],hasAudio:true,detector:'motion'});
});

test('audio cues take priority over motion and exclude edge and duplicate hits',async t=>{
  const f=fixture(t);
  f.frames.fill(255,50*frameSize);
  f.audio=pcm(200,5,40,70,140,196);
  const result=await f.analyzeVideo({bytes:mp4});
  assert.deepEqual(result,{duration:2,hits:[.4,1.4],hasAudio:true,detector:'audio'});
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.hits));
});

test('only the five strongest audio cues survive, in playback order',async t=>{
  const f=fixture(t);
  f.frames=frames(300);
  f.audio=pcm(600,40,140,240,340,440,540);
  // The quietest hit comes first and the loudest comes last.
  const samples=new Int16Array(f.audio.buffer);
  samples.fill(8192,40*120,41*120);
  samples.fill(24576,540*120,541*120);
  const result=await f.analyzeVideo({bytes:mp4});
  assert.deepEqual(result.hits,[1.4,2.4,3.4,4.4,5.4]);
});

test('a missing video soundtrack is optional, but damaged audio and missing music are errors',async t=>{
  const f=fixture(t);
  f.audio={stderr:'Invalid packet in audio stream'};
  await assert.rejects(f.analyzeVideo({bytes:webm}),/could not decode or mix/);
  f.audio=noAudio;
  f.music=noAudio;
  await assert.rejects(f.mixFilm({video:webm,music:wav}),/could not decode or mix/);
  assert.equal(f.mix,undefined);
});

test('canceling an active decode stops the converter and preserves the abort reason',async t=>{
  const f=fixture(t),controller=new AbortController();
  const reason=Error('user stopped the mix');
  f.onRun=()=>controller.abort(reason);
  await assert.rejects(f.analyzeVideo({bytes:mp4,signal:controller.signal}),err=>err===reason);
  assert.deepEqual(f.kills,['SIGKILL']);
});

test('a busy file during cleanup neither hides a launch error nor leaves the other input behind',async t=>{
  const f=fixture(t);
  f.frames=Error('converter failed to launch');
  const unlink=t.mock.method(fs.promises,'unlink');
  unlink.mock.mockImplementationOnce(async()=>{throw Error('file in use');});
  await assert.rejects(f.mixFilm({video:mp4,music:wav}),err=>err===f.frames);
  const [busy]=unlink.mock.calls[0].arguments;
  const dir=path.dirname(busy);
  assert.equal(path.dirname(dir),os.tmpdir());
  assert.deepEqual(fs.readdirSync(dir),[path.basename(busy)]);
  fs.unlinkSync(busy);
  fs.rmdirSync(dir);
});

test('the converter is stopped if it runs past 45 seconds or returns over 10 MiB',async t=>{
  const f=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  f.onRun=()=>t.mock.timers.tick(45000);
  await assert.rejects(f.analyzeVideo({bytes:mp4}),/time or data limit/);
  f.onRun=undefined;
  f.frames=Buffer.alloc(10*1024*1024+1);
  await assert.rejects(f.analyzeVideo({bytes:mp4}),/time or data limit/);
  assert.deepEqual(f.kills,['SIGKILL','SIGKILL']);
});

test('matching video bytes reuse the analysis and align two accents without changing speed',async t=>{
  const f=fixture(t);
  f.audio=pcm(200,40,140);
  f.music=pcm(350,80,180);
  f.output=Buffer.concat([mp4,Buffer.from('mixed')]);
  f.progress='out_time_us=500000\nout_time_us=2000000\n';
  const analysis=await f.analyzeVideo({bytes:mp4});
  const result=await f.mixFilm({video:Buffer.from(mp4),music:wav,analysis});
  assert.deepEqual(f.inspections,[mp4]);
  assert.deepEqual(result,{bytes:f.output,duration:2,hits:[.4,1.4],matched:2,offset:.4,rate:1});
  assert.match(f.mix.filter,/atrim=start=0\.4,/);
  assert.match(f.mix.filter,/\[song\]\[fx\]amix=inputs=2/);
  assert.doesNotMatch(f.mix.filter,/aloop|atempo/);
});

test('a small tempo change aligns accents that are farther apart than the video cues',async t=>{
  const f=fixture(t);
  f.audio=pcm(200,40,140);
  f.music=pcm(350,80,182);
  const {matched,offset,rate}=await f.mixFilm({video:webm,music:wav});
  assert.equal(matched,2);
  assert.ok(rate>1 && rate<=1.03);
  assert.ok(Math.abs(offset+.4*rate-.8)<.01);
  assert.ok(Math.abs(offset+1.4*rate-1.82)<.01);
  assert.ok(f.mix.filter.includes('atempo='+rate+','));
});

test('switching to a silent clip discards old cues and loops quiet music with capped gain',async t=>{
  const f=fixture(t);
  f.audio=pcm(200,40);
  const analysis=await f.analyzeVideo({bytes:mp4});
  f.audio=noAudio;
  f.music=Buffer.from(new Int16Array(70*120).fill(256).buffer);
  const result=await f.mixFilm({video:webm,music:wav,analysis});
  assert.deepEqual(f.inspections,[mp4,webm]);
  assert.deepEqual(result,{bytes:mp4,duration:2,hits:[],matched:0,offset:0,rate:1});
  assert.match(f.mix.filter,/aloop=loop=-1:size=33600,/);
  assert.match(f.mix.filter,/volume=10\.00dB/);
  assert.doesNotMatch(f.mix.filter,/\[0:a:0\]|amix/);
});

test('a supplied analysis cannot invent cues and a static shot skips a long silent intro',async t=>{
  const f=fixture(t);
  f.music=pcm(450,230);
  const analysis={duration:8,hits:[1],hasAudio:true};
  const result=await f.mixFilm({video:mp4,music:wav,analysis});
  assert.deepEqual(result,{bytes:mp4,duration:2,hits:[],matched:0,offset:2.22,rate:1});
  assert.match(f.mix.filter,/atrim=start=2\.22,/);
});

test('the mix reads only inherited descriptors, disables MOV references and copies the video',async t=>{
  const f=fixture(t);
  await f.mixFilm({video:mp4,music:wav});
  const {video,music,args,options}=f.mix;
  const values=flag=>args.flatMap((arg,i)=>arg===flag?[args[i+1]]:[]);
  assert.deepEqual(video,mp4);
  assert.deepEqual(music,wav);
  assert.equal(options.shell,false);
  assert.deepEqual(values('-protocol_whitelist'),['fd','fd']);
  assert.deepEqual(values('-i'),['fd:','fd:']);
  assert.deepEqual(values('-fd'),['0','3']);
  assert.deepEqual(values('-f'),['mov','wav','mp4']);
  assert.deepEqual(values('-enable_drefs'),['0']);
  assert.deepEqual(values('-use_absolute_path'),['0']);
  assert.deepEqual(values('-map'),['0:V:0','[mix]']);
  assert.deepEqual(values('-c:v'),['copy']);
  assert.deepEqual(values('-c:a'),['aac']);
});

test('short or silent soundtracks are refused before rendering',async t=>{
  const f=fixture(t);
  for(const music of [pcm(24,10),pcm(200)]){
    f.music=music;
    await assert.rejects(f.mixFilm({video:mp4,music:wav}),/empty or silent/);
  }
  assert.equal(f.mix,undefined);
});

test('the final progress timestamp must exist and agree with the original duration',async t=>{
  const f=fixture(t);
  for(const progress of ['progress=end\n','out_time_us=2000000\nout_time_us=2150000\n']){
    f.progress=progress;
    await assert.rejects(f.mixFilm({video:mp4,music:wav}),/duration could not be verified/);
  }
});

test('finished films must be nonempty MP4s smaller than 64 MiB',async t=>{
  const f=fixture(t);
  f.output=Buffer.alloc(0);
  await assert.rejects(f.mixFilm({video:mp4,music:wav}),/64 MiB/);
  f.output=webm;
  await assert.rejects(f.mixFilm({video:mp4,music:wav}),/MP4 validation/);
  f.output=mp4;
  f.outputSize=64*1024*1024;
  await assert.rejects(f.mixFilm({video:mp4,music:wav}),/64 MiB/);
});
