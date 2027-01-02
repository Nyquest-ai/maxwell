'use strict';
// Voice input (0.40). Windows dictation uses System.Speech on this PC by
// default. Both Windows engines run a fixed script in Windows PowerShell and
// return JSON lines. Maxwell saves the draft, never the audio.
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

// WinRT dictation (1.3) streams microphone audio to Microsoft. Only the
// process calling WinRT can check its package identity. An Electron archive
// or a Windows installer alone does not give powershell.exe that identity.
// Keep the native calls separate so tests can exercise the session without
// loading a recognizer. WinRT cannot take a WAV file instead of the microphone.
const ONLINE_NATIVE = String.raw`
function Get-SpeechPackage {
  [Windows.ApplicationModel.Package, Windows.ApplicationModel, ContentType = WindowsRuntime]::Current
}
function New-Recognizer {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.SpeechRecognition.SpeechRecognizer, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
  } catch { Say @{ type = 'error'; code = 'NO_SPEECH' }; exit 3 }
  $langs = @([Windows.Media.SpeechRecognition.SpeechRecognizer]::SupportedTopicLanguages)
  $want = $env:GAMBIT_CULTURE
  $lang = $langs | Where-Object { $_.LanguageTag -eq $want } | Select-Object -First 1
  if (-not $lang) { $lang = $langs | Where-Object { $_.LanguageTag.Split('-')[0] -eq $want.Split('-')[0] } | Select-Object -First 1 }
  if (-not $lang) { $lang = [Windows.Media.SpeechRecognition.SpeechRecognizer]::SystemSpeechLanguage }
  if (-not $lang) { Say @{ type = 'error'; code = 'NO_RECOGNIZER' }; exit 3 }
  $rec = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer($lang)
  # PowerShell 5.1 needs AsTask to wait for WinRT. No constraints means dictation.
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
  $opTask = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' -and $_.GetGenericArguments().Count -eq 1 }
  $script:actTask = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' }
  $task = $opTask.MakeGenericMethod([Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult]).Invoke($null, @($rec.CompileConstraintsAsync()))
  $task.Wait()
  switch ([string]$task.Result.Status) {
    'Success' { return $rec }
    'TopicLanguageNotSupported' { Say @{ type = 'error'; code = 'NO_RECOGNIZER' }; exit 3 }
    'NetworkFailure' { Say @{ type = 'error'; code = 'NO_NETWORK' }; exit 3 }
    default { Say @{ type = 'error'; code = 'FAILED' }; exit 3 }
  }
}
function Done($action) { $actTask.Invoke($null, @($action)).Wait() }
# Windows PowerShell cannot subscribe to WinRT events, and a script block
# handler would run on a WinRT thread with no runspace. So each handler is a
# compiled expression that only queues its arguments; the loop below reads them.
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
`;

const ONLINE_SESSION = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Say($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Fail($err, $exit) {
  $x = $err.Exception; while ($x.InnerException) { $x = $x.InnerException }
  $code = switch ($x.HResult) {
    0x80073D54 { 'NO_PACKAGE' }
    0x80045509 { 'NO_ONLINE' }
    0x80070005 { 'NO_MIC' }
    0xC00DABE0 { 'NO_MIC' }
    default { 'FAILED' }
  }
  Say @{ type = 'error'; code = $code }; exit $exit
}
# Stopping or losing the parent during setup must never open the microphone.
$buffer = New-Object byte[] 64
$stdin = [Console]::OpenStandardInput().ReadAsync($buffer, 0, 64)
try {
  if (-not (Get-SpeechPackage)) { Say @{ type = 'error'; code = 'NO_PACKAGE' }; exit 3 }
} catch { Fail $_ 3 }
$privacy = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Speech_OneCore\Settings\OnlineSpeechPrivacy' -Name HasAccepted -ErrorAction SilentlyContinue
if (-not $privacy -or $privacy.HasAccepted -ne 1) { Say @{ type = 'error'; code = 'NO_ONLINE' }; exit 3 }
try {
  $rec = New-Recognizer
  $session = $rec.ContinuousRecognitionSession
  # Let Maxwell enforce its own silence and session limits.
  $session.AutoStopSilenceTimeout = [TimeSpan]::FromMinutes(11)
  $queue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[object]'
  Hook $session 'ResultGenerated' 'rec'
  Hook $rec 'HypothesisGenerated' 'hyp'
  Hook $session 'Completed' 'done'
} catch { Fail $_ 3 }
if ($stdin.IsCompleted) { Say @{ type = 'end' }; exit 0 }
try { Done ($session.StartAsync()) } catch { Fail $_ 4 }
if (-not $stdin.IsCompleted) { Say @{ type = 'ready'; culture = $rec.CurrentLanguage.LanguageTag } }
$stopping = $false
$item = $null
while ($true) {
  # StopAsync finishes the phrase in progress; Completed follows it.
  if (-not $stopping -and $stdin.IsCompleted) { $stopping = $true; try { $null = $session.StopAsync() } catch { Say @{ type = 'end' }; exit 0 } }
  if (-not $queue.TryDequeue([ref]$item)) { Start-Sleep -Milliseconds 80; continue }
  $args2 = $item[1]
  switch ($item[0]) {
    'rec' { $r = $args2.Result; if ([string]$r.Confidence -ne 'Rejected') { Say @{ type = 'text'; text = $r.Text } } }
    'hyp' { if (-not $stopping) { Say @{ type = 'partial'; text = $args2.Hypothesis.Text } } }
    'done' {
      switch ([string]$args2.Status) {
        'NetworkFailure' { Say @{ type = 'error'; code = 'NO_NETWORK' }; exit 5 }
        'MicrophoneUnavailable' { Say @{ type = 'error'; code = 'NO_MIC' }; exit 5 }
        'Success' { }
        'TimeoutExceeded' { }
        'UserCanceled' { }
        default { Say @{ type = 'error'; code = 'FAILED' }; exit 5 }
      }
      Say @{ type = 'end' }; exit 0
    }
  }
}
`;
const ONLINE_SCRIPT = ONLINE_NATIVE + ONLINE_SESSION;

const MESSAGES = {
  NO_SPEECH: 'Windows speech recognition is not available on this PC.',
  NO_RECOGNIZER: 'Windows has no speech recognizer for your language. Add one in Windows Settings → Time & language → Speech, or use Windows voice typing (Win + H).',
  NO_MIC: 'No microphone is available, or Windows blocked it. Check Windows Settings → Privacy & security → Microphone, and allow desktop apps.',
  NO_PACKAGE: 'This version of Maxwell can’t start Windows online speech directly. Press Win + H in the message box, or choose Windows dictation in Settings.',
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
  let child = null, timer = null, started = 0, heard = 0, ready = false, stopping = false;
  const send = event => { try { emit(event); } catch {} };
  function finish(error) {
    if (!child) return;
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
    ready = stopping = false;
    started = heard = now();
    child = run(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, shell: false, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    const mine = child;
    let buffer = '';
    mine.stdout.setEncoding?.('utf8');
    mine.stdout.on('data', chunk => {
      // A closed helper can still have words in the pipe. Never put them in a new draft.
      if (child !== mine) return;
      buffer += chunk;
      if (buffer.length > 1_000_000) buffer = buffer.slice(-100_000);
      let at;
      while (child === mine && (at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line.startsWith('{')) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.type === 'ready' && !stopping) {
          ready = true;
          send({ type: 'state', listening: true, culture: String(event.culture || tag).slice(0, 20) });
        }
        else if (event.type === 'text') { const text = tidy(event.text); heard = now(); if (text) send({ type: 'text', text }); }
        else if (event.type === 'partial' && !stopping) { heard = now(); send({ type: 'partial', text: String(event.text || '').slice(0, 300) }); }
        else if (event.type === 'level') send({ type: 'level', level: Math.max(0, Math.min(100, Number(event.level) || 0)) });
        else if (event.type === 'error') finish(Object.hasOwn(MESSAGES, event.code) ? event.code : 'FAILED');
        else if (event.type === 'end') finish();
      }
    });
    mine.stderr?.on('data', () => {});
    mine.stdin.on?.('error', () => { if (child === mine) finish(); });
    mine.on('error', () => { if (child === mine) finish('FAILED'); });
    // stdout can still contain the final phrase or refusal when 'exit' fires.
    mine.on('close', code => { if (child === mine) finish(code ? 'FAILED' : ''); });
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
    if (!mine || stopping) return { listening: false };
    stopping = true;
    // During online setup there's no phrase to finish. Don't give StartAsync
    // another 2.5 seconds to open the microphone after the user cancels (1.3).
    if (!ready && script === ONLINE_SCRIPT) finish();
    else {
      try { mine.stdin.end('stop\n'); } catch { finish(); }
      setTimeout(() => { if (child === mine) finish(); }, 2500).unref?.();
    }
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

module.exports = { createVoice, createVoiceChoice, tidy, windowsCulture, MESSAGES, SCRIPT, ONLINE_SCRIPT, ONLINE_SESSION };
