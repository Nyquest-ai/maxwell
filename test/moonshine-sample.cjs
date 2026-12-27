'use strict';
// A Moonshine model and a speech sample for the real-engine tests. The model is
// RELAY_MOONSHINE_DIR, or the one Maxwell downloaded on this PC (Settings → Voice).
// The speech is the model archive's own JFK sample, or, since the model Maxwell
// downloads has no samples, the same words in one sentence from the Windows voice.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

const MODEL_FILES = ['encoder_model.ort', 'decoder_model_merged.ort', 'tokens.txt'];
const JFK = 'Ask not what your country can do for you. Ask what you can do for your country.';
const SAID = 'Ask not what your country can do for you.';

function installedModel() {
  const root = path.join(process.env.APPDATA || '', 'Maxwell', 'voice-models');
  try { return fs.readdirSync(root).filter(n => n.startsWith('moonshine-')).map(n => path.join(root, n)).find(d => MODEL_FILES.every(f => fs.existsSync(path.join(d, f)))); } catch { return undefined; }
}

function windowsSpeech(folder) {
  if (process.platform !== 'win32') return undefined;
  const file = path.join(folder, 'said.wav');
  const script = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; " +
    "$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); " +
    "$s.SetOutputToWaveFile($env:MAXWELL_SPEECH_FILE, $f); $s.Speak('" + SAID + "'); $s.Dispose()";
  try {
    childProcess.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { env: { ...process.env, MAXWELL_SPEECH_FILE: file }, windowsHide: true, timeout: 30000, stdio: 'ignore' });
    return fs.statSync(file).size > 20000 ? file : undefined;
  } catch { return undefined; }
}

// { modelDir, sample, expected } or {} when this PC has no model. folder holds a
// generated sample; it defaults to a new temporary folder.
function moonshineSample(folder) {
  const modelDir = process.env.RELAY_MOONSHINE_DIR || installedModel();
  if (!modelDir) return {};
  const upstream = [path.join(modelDir, 'test_wavs', '0.wav'), path.join(modelDir, '0.wav')].find(f => fs.existsSync(f));
  if (upstream) return { modelDir, sample: upstream, expected: JFK };
  const said = windowsSpeech(folder || fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-speech-')));
  return said ? { modelDir, sample: said, expected: SAID } : {};
}

module.exports = { moonshineSample, installedModel, MODEL_FILES, JFK, SAID };
