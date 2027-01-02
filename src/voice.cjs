'use strict';
// Voice input (0.40). Windows' own offline dictation (System.Speech) runs in a
// Windows PowerShell child process with a fixed script. Audio stays on this PC
// and is never saved; only recognized text comes back, as JSON lines. One
// session at a time. It stops when asked, after a long silence or a time limit.
const { spawn } = require('node:child_process');
const path = require('node:path');

const SILENCE_MS = 90_000, LIMIT_MS = 10 * 60_000;
const CULTURE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

// Passed as -Command (it has no double quotes). A line on stdin asks it to
// finish the phrase in progress and exit.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Say($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
try { Add-Type -AssemblyName System.Speech } catch { Say @{ type = 'error'; code = 'NO_SPEECH' }; exit 3 }
$all = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
$want = $env:GAMBIT_CULTURE
$info = $all | Where-Object { $_.Culture.Name -eq $want } | Select-Object -First 1
if (-not $info) { $info = $all | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $want.Split('-')[0] } | Select-Object -First 1 }
if (-not $info) { $info = $all | Select-Object -First 1 }
if (-not $info) { Say @{ type = 'error'; code = 'NO_RECOGNIZER' }; exit 3 }
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($info)
$engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
try {
  if ($env:GAMBIT_VOICE_WAV) { $engine.SetInputToWaveFile($env:GAMBIT_VOICE_WAV) } else { $engine.SetInputToDefaultAudioDevice() }
} catch { Say @{ type = 'error'; code = 'NO_MIC' }; exit 4 }
Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier rec | Out-Null
Register-ObjectEvent $engine SpeechHypothesized -SourceIdentifier hyp | Out-Null
Register-ObjectEvent $engine AudioLevelUpdated -SourceIdentifier lvl | Out-Null
Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier done | Out-Null
$engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
Say @{ type = 'ready'; culture = $info.Culture.Name }
# Console.In blocks even when read 'async' on .NET Framework; the raw stream does not.
# Any input, or Maxwell closing the pipe, finishes the session.
$buffer = New-Object byte[] 64
$stdin = [Console]::OpenStandardInput().ReadAsync($buffer, 0, 64)
$stopping = $false
$last = [DateTime]::MinValue
while ($true) {
  if (-not $stopping -and $stdin.IsCompleted) { $stopping = $true; $engine.RecognizeAsyncStop() }
  $e = Wait-Event -Timeout 1
  if (-not $e) { continue }
  Remove-Event -EventIdentifier $e.EventIdentifier
  switch ($e.SourceIdentifier) {
    'rec' { $r = $e.SourceEventArgs.Result; if ($r.Confidence -ge 0.15) { Say @{ type = 'text'; text = $r.Text } } }
    'hyp' { Say @{ type = 'partial'; text = $e.SourceEventArgs.Result.Text } }
    'lvl' { $now = [DateTime]::UtcNow; if (($now - $last).TotalMilliseconds -ge 150) { $last = $now; Say @{ type = 'level'; level = $e.SourceEventArgs.AudioLevel } } }
    'done' { Say @{ type = 'end' }; exit 0 }
  }
}
`;

// Windows online speech (1.3): the WinRT recognizer that Windows voice typing
// uses. It is more accurate than System.Speech, but Microsoft's service hears
// the audio, so it only runs when chosen in Settings and when Windows' own
// online speech recognition setting is on (Windows refuses it otherwise; the
// registry check just gives a clearer message before trying). It cannot read a
// WAV file, so there is no GAMBIT_VOICE_WAV here. WinRT async calls are waited
// on through AsTask, which Windows PowerShell 5.1 has no syntax for.
// Passed as -Command like SCRIPT, so it has no double quotes (or backticks).
const ONLINE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Say($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.SpeechRecognition.SpeechRecognizer, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
} catch { Say @{ type = 'error'; code = 'NO_SPEECH' }; exit 3 }
$privacy = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Speech_OneCore\Settings\OnlineSpeechPrivacy' -Name HasAccepted -ErrorAction SilentlyContinue
if (-not $privacy -or $privacy.HasAccepted -ne 1) { Say @{ type = 'error'; code = 'NO_ONLINE' }; exit 3 }
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$opTask = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' } | Select-Object -First 1
$actTask = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Await($op, [Type]$type) { $t = $opTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait() | Out-Null; $t.Result }
function Done($action) { $t = $actTask.Invoke($null, @($action)); $t.Wait() | Out-Null }
# Privacy policy not accepted (0x80045509), access denied (0x80070005), no capture device (0xC00DABE0).
# detail is for tests and diagnosis; Maxwell shows only the message for the code.
function Fail($err, $exit) {
  $x = $err.Exception; while ($x.InnerException) { $x = $x.InnerException }
  $code = switch ($x.HResult) { -2147199735 { 'NO_ONLINE' } -2147024891 { 'NO_MIC' } -1072845856 { 'NO_MIC' } default { 'FAILED' } }
  Say @{ type = 'error'; code = $code; detail = ('{0:X8} {1}' -f $x.HResult, $x.Message) }; exit $exit
}
$langs = @([Windows.Media.SpeechRecognition.SpeechRecognizer]::SupportedTopicLanguages)
$want = $env:GAMBIT_CULTURE
$lang = $langs | Where-Object { $_.LanguageTag -eq $want } | Select-Object -First 1
if (-not $lang) { $lang = $langs | Where-Object { $_.LanguageTag.Split('-')[0] -eq $want.Split('-')[0] } | Select-Object -First 1 }
if (-not $lang) { $lang = [Windows.Media.SpeechRecognition.SpeechRecognizer]::SystemSpeechLanguage }
if (-not $lang) { Say @{ type = 'error'; code = 'NO_RECOGNIZER' }; exit 3 }
try {
  $rec = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer($lang)
  # No constraints means the predefined dictation grammar; PowerShell cannot call Add on the WinRT list anyway.
  $compiled = Await ($rec.CompileConstraintsAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult])
} catch { Fail $_ 3 }
switch ([string]$compiled.Status) {
  'Success' { }
  'TopicLanguageNotSupported' { Say @{ type = 'error'; code = 'NO_RECOGNIZER' }; exit 3 }
  'NetworkFailure' { Say @{ type = 'error'; code = 'NO_NETWORK' }; exit 3 }
  default { Say @{ type = 'error'; code = 'FAILED'; detail = [string]$compiled.Status }; exit 3 }
}
$session = $rec.ContinuousRecognitionSession
# Maxwell times out silence itself (90 s), so Windows' own shorter default must not end the session first.
$session.AutoStopSilenceTimeout = [TimeSpan]::FromMinutes(11)
# Windows PowerShell cannot subscribe to WinRT events, and a script block
# handler would run on a WinRT thread with no runspace. So each handler is a
# compiled expression that only queues its arguments; the loop below reads them.
$queue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[object]'
function Hook($target, $name, $tag) {
  $X = [System.Linq.Expressions.Expression]
  $ev = $target.GetType().GetEvent($name)
  $ps = [System.Linq.Expressions.ParameterExpression[]]@($ev.EventHandlerType.GetMethod('Invoke').GetParameters() | ForEach-Object { $X::Parameter($_.ParameterType) })
  $item = $X::NewArrayInit([object], [System.Linq.Expressions.Expression[]]@($X::Constant($tag, [object]), $X::Convert($ps[1], [object])))
  $body = $X::Call($X::Constant($queue), $queue.GetType().GetMethod('Enqueue'), [System.Linq.Expressions.Expression[]]@($item))
  $handler = $X::Lambda($ev.EventHandlerType, $body, $ps).Compile()
  # WinRT events are added through WindowsRuntimeMarshal, with the add and remove accessors as delegates.
  $T = $ev.EventHandlerType; $Token = [System.Runtime.InteropServices.WindowsRuntime.EventRegistrationToken]
  $h = $X::Parameter($T); $k = $X::Parameter($Token)
  $add = $X::Lambda([System.Func[object, object]].GetGenericTypeDefinition().MakeGenericType($T, $Token), $X::Call($X::Constant($target), $ev.GetAddMethod(), [System.Linq.Expressions.Expression[]]@($h)), [System.Linq.Expressions.ParameterExpression[]]@($h)).Compile()
  $remove = $X::Lambda([System.Action[object]].GetGenericTypeDefinition().MakeGenericType($Token), $X::Call($X::Constant($target), $ev.GetRemoveMethod(), [System.Linq.Expressions.Expression[]]@($k)), [System.Linq.Expressions.ParameterExpression[]]@($k)).Compile()
  [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeMarshal].GetMethod('AddEventHandler').MakeGenericMethod($T).Invoke($null, @($add, $remove, $handler)) | Out-Null
}
try {
  Hook $session 'ResultGenerated' 'rec'
  Hook $rec 'HypothesisGenerated' 'hyp'
  Hook $session 'Completed' 'done'
} catch { Fail $_ 3 }
try { Done ($session.StartAsync()) } catch { Fail $_ 4 }
Say @{ type = 'ready'; culture = $rec.CurrentLanguage.LanguageTag }
$buffer = New-Object byte[] 64
$stdin = [Console]::OpenStandardInput().ReadAsync($buffer, 0, 64)
$stopping = $false
$item = $null
while ($true) {
  # StopAsync finishes the phrase in progress; Completed follows it.
  if (-not $stopping -and $stdin.IsCompleted) { $stopping = $true; try { $null = $session.StopAsync() } catch { Say @{ type = 'end' }; exit 0 } }
  if (-not $queue.TryDequeue([ref]$item)) { Start-Sleep -Milliseconds 80; continue }
  $args2 = $item[1]
  switch ($item[0]) {
    'rec' { $r = $args2.Result; if ([string]$r.Confidence -ne 'Rejected') { Say @{ type = 'text'; text = $r.Text } } }
    'hyp' { Say @{ type = 'partial'; text = $args2.Hypothesis.Text } }
    'done' {
      switch ([string]$args2.Status) {
        'NetworkFailure' { Say @{ type = 'error'; code = 'NO_NETWORK' }; exit 5 }
        'MicrophoneUnavailable' { Say @{ type = 'error'; code = 'NO_MIC' }; exit 5 }
        'AudioQualityFailure' { Say @{ type = 'error'; code = 'FAILED'; detail = 'AudioQualityFailure' }; exit 5 }
        'Unknown' { Say @{ type = 'error'; code = 'FAILED'; detail = 'Unknown' }; exit 5 }
      }
      Say @{ type = 'end' }; exit 0
    }
  }
}
`;

const MESSAGES = {
  NO_SPEECH: 'Windows speech recognition is not available on this PC.',
  NO_RECOGNIZER: 'Windows has no speech recognizer for your language. Add one in Windows Settings → Time & language → Speech, or use Windows voice typing (Win + H).',
  NO_MIC: 'No microphone is available, or Windows blocked it. Check Windows Settings → Privacy & security → Microphone, and allow desktop apps.',
  NO_ONLINE: 'Windows online speech is turned off. Turn on Online speech recognition in Windows Settings → Privacy & security → Speech, or choose Windows dictation in Maxwell Settings.',
  NO_NETWORK: 'Windows online speech could not reach Microsoft\'s speech service. Check your internet connection, or choose Windows dictation in Maxwell Settings.',
  FAILED: 'Voice input stopped unexpectedly. Windows voice typing (Win + H) also works in the message box.'
};

// Spoken punctuation that the desktop recognizer leaves as words.
function tidy(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = t.replace(/\s*\bnew paragraph\b\s*/gi, '\n\n').replace(/\s*\bnew line\b\s*/gi, '\n')
    .replace(/\s*\b(?:question mark)\b/gi, '?').replace(/\s*\bexclamation (?:mark|point)\b/gi, '!')
    .replace(/\s*\b(?:full stop)\b/gi, '.').replace(/\s+\bcomma\b/gi, ',').replace(/\s+\bperiod$/i, '.');
  return t.slice(0, 4000);
}

function windowsCulture() {
  const tag = Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  return CULTURE.test(tag) ? tag : 'en-US';
}

// One session at a time. emit(event) receives {type:'state'|'text'|'partial'|'level'|'error', ...}.
// script (1.3): SCRIPT for Windows dictation, ONLINE_SCRIPT for Windows online speech.
function createVoice({ emit, run = spawn, now = () => Date.now(), env = process.env, culture = windowsCulture, script = SCRIPT } = {}) {
  let child = null, timer = null, started = 0, heard = 0, ended = false;
  const send = event => { try { emit(event); } catch {} };
  function finish(error) {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    timer = null;
    const was = child;
    child = null;
    try { was?.kill(); } catch {}
    if (error) send({ type: 'error', message: MESSAGES[error] || MESSAGES.FAILED });
    send({ type: 'state', listening: false });
  }
  function start(options = {}) {
    if (child) return { listening: true };
    const tag = typeof options.culture === 'string' && CULTURE.test(options.culture) ? options.culture : culture();
    const SystemRoot = env.SystemRoot || 'C:\\Windows';
    const exe = path.join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const childEnv = { SystemRoot, GAMBIT_CULTURE: tag, ...(options.wav && script === SCRIPT && { GAMBIT_VOICE_WAV: options.wav }) };
    for (const key of ['windir', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PSModulePath']) if (env[key]) childEnv[key] = env[key];
    ended = false;
    started = heard = now();
    child = run(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, shell: false, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    const mine = child;
    let buffer = '', failed = '';
    mine.stdout.setEncoding?.('utf8');
    mine.stdout.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 1_000_000) buffer = buffer.slice(-100_000);
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line.startsWith('{')) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.type === 'ready') send({ type: 'state', listening: true, culture: String(event.culture || tag).slice(0, 20) });
        else if (event.type === 'text') { const text = tidy(event.text); heard = now(); if (text) send({ type: 'text', text }); }
        else if (event.type === 'partial') { heard = now(); send({ type: 'partial', text: String(event.text || '').slice(0, 300) }); }
        else if (event.type === 'level') send({ type: 'level', level: Math.max(0, Math.min(100, Number(event.level) || 0)) });
        else if (event.type === 'error') failed = Object.hasOwn(MESSAGES, event.code) ? event.code : 'FAILED';
        else if (event.type === 'end') { if (child === mine) finish(); }
      }
    });
    mine.stderr?.on('data', () => {});
    mine.on('error', () => { if (child === mine) finish('FAILED'); });
    mine.on('exit', code => { if (child === mine) finish(failed || (code ? 'FAILED' : '')); });
    timer = setInterval(() => {
      const t = now();
      if (t - heard > SILENCE_MS || t - started > LIMIT_MS) stop();
    }, 5000);
    timer.unref?.();
    send({ type: 'state', listening: true, starting: true });
    return { listening: true };
  }
  function stop() {
    const mine = child;
    if (!mine) return { listening: false };
    // Finish the phrase in progress, then make sure it ends.
    try { mine.stdin.end('stop\n'); } catch {}
    setTimeout(() => { if (child === mine) finish(); }, 2500).unref?.();
    return { listening: false };
  }
  return { start, stop, active: () => !!child, close: () => { if (child) finish(); } };
}

// Voice engine choice (0.69): Windows dictation, or offline Moonshine when
// chosen in Settings. A session keeps the engine it started with.
// onlyMoonshine (1.0): Linux and macOS have no Windows dictation, so Moonshine always.
// online (1.3): Windows online speech, only when chosen; without it, Windows dictation.
function createVoiceChoice({ windows, moonshine, online, choice, onlyMoonshine = false }) {
  let current = null;
  const pick = () => {
    const chosen = choice();
    if (onlyMoonshine || chosen === 'moonshine') return moonshine();
    return chosen === 'online' && online ? online : windows;
  };
  return {
    start(options) { if (current?.active()) return { listening: true }; current = pick(); return current.start(options); },
    stop() { return current ? current.stop() : { listening: false }; },
    active: () => !!current?.active(),
    close() { current?.close(); }
  };
}

module.exports = { createVoice, createVoiceChoice, tidy, windowsCulture, MESSAGES, SCRIPT, ONLINE_SCRIPT };
