'use strict';
// 0.40.0: voice input through Windows dictation on this PC.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const voice = require('../src/voice.cjs');

function fakeRun() {
  const runs = [];
  const run = (exe, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.written = '';
    child.stdin = { end: text => { child.written += text; }, write: text => { child.written += text; } };
    child.kill = () => { child.killed = true; };
    runs.push({ exe, args, options, child });
    return child;
  };
  return { run, runs };
}
const say = (child, ...events) => child.stdout.emit('data', events.map(e => JSON.stringify(e)).join('\n') + '\n');

test('the helper is Windows PowerShell with a fixed script, a checked language and no secrets in its environment', () => {
  const { run, runs } = fakeRun();
  const events = [];
  const v = voice.createVoice({ emit: e => events.push(e), run, env: { SystemRoot: 'C:\\Windows', TEMP: 'C:\\T', OPENAI_API_KEY: 'sk-secret', GAMBIT_VOICE_WAV: 'x.wav' }, culture: () => 'en-GB' });
  v.start({ culture: 'fr-FR; rm -rf' });
  const { exe, args, options } = runs[0];
  assert.equal(exe, path.join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(args[4], voice.SCRIPT);
  assert.ok(!voice.SCRIPT.includes('"'));
  assert.equal(options.shell, false);
  assert.equal(options.env.GAMBIT_CULTURE, 'en-GB');
  assert.equal(options.env.OPENAI_API_KEY, undefined);
  assert.equal(options.env.GAMBIT_VOICE_WAV, undefined);
  assert.deepEqual(events, [{ type: 'state', listening: true, starting: true }]);
  // A second start while listening does not start another helper.
  v.start();
  assert.equal(runs.length, 1);
  v.close();
});

test('recognized text, partial text and levels come back as events, even when lines arrive in pieces', () => {
  const { run, runs } = fakeRun();
  const events = [];
  const v = voice.createVoice({ emit: e => events.push(e), run, culture: () => 'en-US' });
  v.start();
  const child = runs[0].child;
  child.stdout.emit('data', 'WARNING: noise\n{"type":"ready","culture":"en-US"}\n{"type":"partial","te');
  child.stdout.emit('data', 'xt":"add a"}\n{"type":"level","level":250}\n{"type":"text","text":"Add a test comma then run it period"}\n');
  child.stdout.emit('data', '{"type":"text","text":"new paragraph"}\nnot json\n');
  assert.deepEqual(events.slice(1), [
    { type: 'state', listening: true, culture: 'en-US' },
    { type: 'partial', text: 'add a' },
    { type: 'level', level: 100 },
    { type: 'text', text: 'Add a test, then run it.' },
    { type: 'text', text: '\n\n' }]);
  assert.ok(v.active());
  say(child, { type: 'end' });
  assert.deepEqual(events.at(-1), { type: 'state', listening: false });
  assert.ok(!v.active());
});

test('spoken punctuation becomes punctuation; ordinary words stay', () => {
  assert.equal(voice.tidy('is this right question mark'), 'is this right?');
  assert.equal(voice.tidy('great exclamation point new line next'), 'great!\nnext');
  assert.equal(voice.tidy('the period of time was long'), 'the period of time was long');
  assert.equal(voice.tidy('done full stop'), 'done.');
  assert.equal(voice.tidy('  '), '');
});

test('Windows problems become clear messages and end the session', () => {
  for (const [code, pattern] of [['NO_RECOGNIZER', /no speech recognizer/], ['NO_MIC', /microphone/i], ['NO_SPEECH', /not available/], ['WHAT', /stopped unexpectedly/]]) {
    const { run, runs } = fakeRun();
    const events = [];
    const v = voice.createVoice({ emit: e => events.push(e), run, culture: () => 'en-US' });
    v.start();
    say(runs[0].child, { type: 'error', code });
    runs[0].child.emit('exit', 3);
    assert.match(events.find(e => e.type === 'error').message, pattern, code);
    assert.deepEqual(events.at(-1), { type: 'state', listening: false });
    assert.ok(!v.active());
  }
  const { run, runs } = fakeRun();
  const events = [];
  voice.createVoice({ emit: e => events.push(e), run, culture: () => 'en-US' }).start();
  runs[0].child.emit('error', Error('spawn failed'));
  assert.match(events.find(e => e.type === 'error').message, /stopped unexpectedly/);
});

test('Stop asks the helper to finish its phrase and ends it if it does not', async () => {
  const { run, runs } = fakeRun();
  const events = [];
  const v = voice.createVoice({ emit: e => events.push(e), run, culture: () => 'en-US' });
  v.start();
  v.stop();
  assert.equal(runs[0].child.written, 'stop\n');
  assert.ok(v.active());
  await wait(2700);
  assert.ok(runs[0].child.killed);
  assert.ok(!v.active());
  assert.deepEqual(events.at(-1), { type: 'state', listening: false });
});

test('Windows online speech runs its own fixed script with the same checked environment, and never a WAV file (1.3)', () => {
  const { run, runs } = fakeRun();
  const v = voice.createVoice({ emit() {}, run, script: voice.ONLINE_SCRIPT, env: { SystemRoot: 'C:\\Windows', ANTHROPIC_API_KEY: 'sk-ant' }, culture: () => 'de-DE' });
  v.start({ wav: 'C:\\x.wav', culture: 'en-GB' });
  const { args, options } = runs[0];
  assert.equal(args[4], voice.ONLINE_SCRIPT);
  assert.notEqual(voice.ONLINE_SCRIPT, voice.SCRIPT);
  // -Command text: a double quote would end it early, and a backtick would end the JS template.
  assert.ok(!voice.ONLINE_SCRIPT.includes('"'));
  assert.ok(!voice.ONLINE_SCRIPT.includes('`'));
  // It uses the WinRT recognizer, and Windows' own online speech setting gates it.
  assert.match(voice.ONLINE_SCRIPT, /Windows\.Media\.SpeechRecognition\.SpeechRecognizer/);
  assert.match(voice.ONLINE_SCRIPT, /Windows\.ApplicationModel\.Package.*::Current/);
  assert.ok(voice.ONLINE_SCRIPT.endsWith(voice.ONLINE_SESSION));
  assert.match(voice.ONLINE_SCRIPT, /OnlineSpeechPrivacy/);
  assert.match(voice.ONLINE_SCRIPT, /AutoStopSilenceTimeout/);
  assert.equal(options.env.GAMBIT_CULTURE, 'en-GB');
  assert.equal(options.env.GAMBIT_VOICE_WAV, undefined);
  assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
  v.close();
  // Windows dictation still takes a WAV file (the live test below relies on it).
  const other = fakeRun();
  voice.createVoice({ emit() {}, run: other.run, env: { SystemRoot: 'C:\\Windows' }, culture: () => 'en-US' }).start({ wav: 'C:\\x.wav' });
  assert.equal(other.runs[0].options.env.GAMBIT_VOICE_WAV, 'C:\\x.wav');
  assert.equal(other.runs[0].args[4], voice.SCRIPT);
});

test('online speech problems say what to turn on, and end the session (1.3)', () => {
  for (const [code, pattern] of [['NO_ONLINE', /Online speech recognition.*Privacy & security → Speech/], ['NO_NETWORK', /internet connection/], ['NO_MIC', /microphone/i], ['NO_PACKAGE', /Win \+ H.*message box/]]) {
    const { run, runs } = fakeRun();
    const events = [];
    const v = voice.createVoice({ emit: e => events.push(e), run, script: voice.ONLINE_SCRIPT, culture: () => 'en-US' });
    v.start();
    say(runs[0].child, { type: 'error', code });
    runs[0].child.emit('exit', 3);
    assert.match(events.find(e => e.type === 'error').message, pattern, code);
    assert.deepEqual(events.at(-1), { type: 'state', listening: false });
    assert.ok(!v.active());
  }
  // Every code the script can report has a message, so none falls back to "stopped unexpectedly".
  for (const code of new Set(voice.ONLINE_SCRIPT.match(/code = '([A-Z_]+)'/g).map(m => m.slice(8, -1)))) assert.ok(Object.hasOwn(voice.MESSAGES, code), code);
});

test('Settings can choose Windows online speech; an unknown or missing choice stays on Windows dictation (1.3)', () => {
  const log = [];
  const make = name => { let on = false; return { start: () => { log.push(name); on = true; return { listening: true }; }, stop: () => { on = false; return { listening: false }; }, active: () => on, close: () => { on = false; } }; };
  const windows = make('windows'), online = make('online');
  let choice = 'online';
  const v = voice.createVoiceChoice({ windows, online, moonshine: () => { throw Error('Moonshine must not load'); }, choice: () => choice });
  v.start(); v.stop();
  choice = 'nonsense'; v.start(); v.stop();
  choice = undefined; v.start(); v.stop();
  assert.deepEqual(log, ['online', 'windows', 'windows']);
  // Off Windows there is no online engine, so the choice falls back rather than failing.
  const noOnline = voice.createVoiceChoice({ windows, moonshine: () => windows, choice: () => 'online' });
  log.length = 0;
  noOnline.start();
  assert.deepEqual(log, ['windows']);
});

test('cancelling online startup kills the helper immediately and discards queued speech (1.3)', () => {
  const { run, runs } = fakeRun(), events = [];
  const v = voice.createVoice({ emit: e => events.push(e), run, script: voice.ONLINE_SCRIPT });
  v.start();
  const first = runs[0].child;
  v.stop();
  assert.ok(first.killed);
  assert.equal(v.active(), false);
  assert.deepEqual(events.at(-1), { type: 'state', listening: false });
  v.start();
  const count = events.length;
  say(first, { type: 'ready' }, { type: 'partial', text: 'old' }, { type: 'text', text: 'old words' }, { type: 'end' });
  first.emit('close', 1);
  assert.equal(events.length, count);
  assert.ok(v.active());
  v.close();
  assert.ok(runs[1].child.killed);
});

test('online Stop finishes the last phrase once, while closing discards it (1.3)', () => {
  const { run, runs } = fakeRun(), events = [];
  const v = voice.createVoice({ emit: e => events.push(e), run, script: voice.ONLINE_SCRIPT });
  v.start();
  const child = runs[0].child;
  say(child, { type: 'ready', culture: 'en-US' }, { type: 'partial', text: 'add a' });
  v.stop();
  v.stop();
  assert.equal(child.written, 'stop\n');
  child.emit('exit', 0);
  say(child, { type: 'text', text: 'Add a test.' }, { type: 'end' }, { type: 'text', text: 'too late' });
  child.emit('close', 0);
  assert.deepEqual(events.slice(1), [
    { type: 'state', listening: true, culture: 'en-US' },
    { type: 'partial', text: 'add a' }, { type: 'text', text: 'Add a test.' },
    { type: 'state', listening: false }
  ]);
  v.start();
  say(runs[1].child, { type: 'ready' });
  v.close();
  assert.ok(runs[1].child.killed);
  say(runs[1].child, { type: 'text', text: 'discarded' });
  assert.deepEqual(events.at(-1), { type: 'state', listening: false });
});

// WinRT takes live microphone input and can send it to Microsoft. Only run by
// explicit request, with the normal privacy and package checks still in place.
test('Windows online speech starts and recognizes a spoken sentence on this PC (1.3)', {
  skip: process.platform !== 'win32' || process.env.MAXWELL_TEST_ONLINE_SPEECH !== '1'
}, async t => {
  const events = [];
  let recognized = false;
  const v = voice.createVoice({ script: voice.ONLINE_SCRIPT, emit(e) {
    // Keep microphone text out of test diagnostics, even on failure.
    if (e.type === 'text') recognized ||= /test.*settings page/i.test(e.text);
    else if (e.type !== 'partial') events.push(e);
  } });
  t.after(() => v.close());
  v.start();
  for (let i = 0; i < 300 && v.active() && !recognized; i++) await wait(100);
  v.stop();
  for (let i = 0; i < 100 && v.active(); i++) await wait(100);
  v.close();
  const error = events.find(e => e.type === 'error');
  assert.equal(error, undefined, error?.message);
  assert.ok(events.some(e => e.type === 'state' && e.listening && e.culture), 'it reported ready with a language');
  assert.ok(recognized, 'say “Please add a test for the settings page”');
  assert.deepEqual(events.at(-1), { type: 'state', listening: false });
});

// Exercise the same PowerShell session loop without loading the native WinRT
// functions. The stand-in only produces its final result when asked to stop.
async function onlineSession(t, setup = '', cancel = false) {
  const script = String.raw`
function Get-SpeechPackage { 'test' }
function Get-ItemProperty { @{ HasAccepted = 1 } }
function Hook($target, $name, $tag) { $target.handlers[$name] = $tag }
function Done($action) {}
function New-Recognizer {
  $s = [pscustomobject]@{ AutoStopSilenceTimeout = $null; handlers = @{} }
  $s | Add-Member ScriptMethod StartAsync {
    $queue.Enqueue(@($rec.handlers.HypothesisGenerated, @{ Hypothesis = @{ Text = 'write a' } }))
  }
  $s | Add-Member ScriptMethod StopAsync {
    $queue.Enqueue(@($this.handlers.ResultGenerated, @{ Result = @{ Text = 'bad guess'; Confidence = 'Rejected' } }))
    $queue.Enqueue(@($this.handlers.ResultGenerated, @{ Result = @{ Text = 'Write a test.'; Confidence = 'High' } }))
    $queue.Enqueue(@($this.handlers.Completed, @{ Status = 'Success' }))
  }
  [pscustomobject]@{ CurrentLanguage = @{ LanguageTag = 'en-US' }; ContinuousRecognitionSession = $s; handlers = @{} }
}
` + setup + voice.ONLINE_SESSION;
  assert.doesNotMatch(script, /Windows\.Media\.SpeechRecognition/);
  const events = [];
  // Write directly to the pipe for the startup test so the controller's
  // forced shutdown timer cannot make an unresponsive helper look successful.
  const run = (...args) => {
    const child = spawn(...args);
    if (cancel) child.stdin.end('stop\n');
    return child;
  };
  const v = voice.createVoice({ script, run, emit(e) {
    events.push(e);
    if (e.type === 'partial') v.stop();
  } });
  t.after(() => v.close());
  v.start();
  for (let i = 0; i < 200 && v.active(); i++) await wait(50);
  assert.ok(!v.active(), 'the session finished');
  return events;
}

test('past the setting check, a WinRT consent refusal maps to the Windows speech setting (1.3)', { skip: process.platform !== 'win32' }, async t => {
  const check = /^\$privacy = .*\r?\n^if \(-not \$privacy.*$/m;
  assert.match(voice.ONLINE_SCRIPT, check);
  const events = await onlineSession(t, "function Done { throw [Runtime.InteropServices.COMException]::new('denied', 0x80045509) }");
  const error = events.find(e => e.type === 'error');
  assert.ok(error);
  assert.notEqual(error.message, voice.MESSAGES.FAILED);
  assert.equal(error.message, voice.MESSAGES.NO_ONLINE);
  assert.equal(events.length, 3, 'no ready or speech event');
  assert.deepEqual(events.at(-1), { type: 'state', listening: false });
});

test('missing package identity or Windows consent prevents recognizer creation (1.3)', { skip: process.platform !== 'win32' }, async t => {
  for (const [setup, code] of [
    ["function Get-SpeechPackage { throw [Runtime.InteropServices.COMException]::new('unpackaged', 0x80073D54) }", 'NO_PACKAGE'],
    ['function Get-ItemProperty { @{ HasAccepted = 0 } }', 'NO_ONLINE'],
    ['function Get-ItemProperty {}', 'NO_ONLINE']
  ]) {
    const events = await onlineSession(t, setup + "\nfunction New-Recognizer { throw 'unexpected recognizer' }");
    assert.deepEqual(events, [
      { type: 'state', listening: true, starting: true },
      { type: 'error', message: voice.MESSAGES[code] },
      { type: 'state', listening: false }
    ]);
  }
});

test('the online session delivers a hypothesis, rejects a poor guess and finishes the phrase on Stop (1.3)', { skip: process.platform !== 'win32' }, async t => {
  assert.deepEqual(await onlineSession(t), [
    { type: 'state', listening: true, starting: true },
    { type: 'state', listening: true, culture: 'en-US' },
    { type: 'partial', text: 'write a' },
    { type: 'text', text: 'Write a test.' },
    { type: 'state', listening: false }
  ]);
});

test('an online stop already in the pipe prevents StartAsync (1.3)', { skip: process.platform !== 'win32' }, async t => {
  const events = await onlineSession(t, "function Done { throw 'unexpected start' }", true);
  assert.deepEqual(events, [{ type: 'state', listening: true, starting: true }, { type: 'state', listening: false }]);
});

// Real Windows dictation, fed a sentence spoken by Windows' own voice. Skipped
// where Windows has no recognizer or voice (such as Windows Server).
test('Windows dictation recognizes a spoken sentence on this PC', { skip: process.platform !== 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-voice-'));
  // The speech helper can hold the WAV a moment after it exits; retry, and never fail the test on cleanup.
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {} });
  const wav = path.join(dir, 'speech.wav');
  try {
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile($env:WAV); $s.Speak('Please add a test for the settings page.'); $s.Dispose()"],
      { env: { ...process.env, WAV: wav }, windowsHide: true, timeout: 30000 });
  } catch { return t.skip('Windows has no speech voice here'); }
  const events = [];
  const v = voice.createVoice({ emit: e => events.push(e) });
  v.start({ wav });
  for (let i = 0; i < 300 && v.active(); i++) await wait(100);
  v.close();
  const error = events.find(e => e.type === 'error');
  if (error && /no speech recognizer|not available/.test(error.message)) return t.skip('Windows has no recognizer here');
  assert.equal(error, undefined);
  const heard = events.filter(e => e.type === 'text').map(e => e.text).join(' ').toLowerCase();
  assert.match(heard, /test/);
  assert.match(heard, /settings|page/);
});
