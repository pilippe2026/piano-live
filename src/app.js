import { detectPitch, rms, freqToMidi, midiToName, midiToKey } from './yin.js';
import { parseMidi } from './midi.js';
import { drawKeyboard, drawNotes, FIRST, LAST } from './piano.js';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const micBtn = document.getElementById('mic');
const playBtn = document.getElementById('play');
const midiInput = document.getElementById('midi');
const noteLabel = document.getElementById('note');

const PX_PER_SEC = 140;      // vitesse de défilement
const SILENCE_RMS = 0.003;   // en dessous : pas de note (micro iPhone assez faible)
const MIN_PROB = 0.7;        // confiance minimale de YIN
const STABLE_FRAMES = 2;     // trames identiques avant d'accepter une note
const RELEASE_MS = 90;       // silence toléré avant de clore une note

let mode = 'idle';           // 'idle' | 'live' | 'play'
let audioCtx = null;

// ---------- Mode micro ----------
let analyser = null, micStream = null, sampleBuf = null;
let liveNotes = [];
let current = null;          // note en cours { midi, start, end }
let candidate = { midi: null, count: 0 };
let lastSoundAt = 0;

async function startMic() {
  stopAll();
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  audioCtx = new AudioContext();
  const src = audioCtx.createMediaStreamSource(micStream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 4096;
  sampleBuf = new Float32Array(analyser.fftSize);
  src.connect(analyser);
  liveNotes = []; current = null; candidate = { midi: null, count: 0 };
  mode = 'live';
  micBtn.classList.add('on');
  micBtn.textContent = 'Arrêter le micro';
}

function processMic(nowSec) {
  analyser.getFloatTimeDomainData(sampleBuf);
  const level = rms(sampleBuf);
  let midi = null;
  if (level > SILENCE_RMS) {
    const p = detectPitch(sampleBuf, audioCtx.sampleRate);
    if (p && p.prob >= MIN_PROB) {
      const m = Math.round(freqToMidi(p.freq));
      if (m >= FIRST && m <= LAST) midi = m;
    }
  }
  if (midi !== null) {
    lastSoundAt = nowSec;
    candidate = midi === candidate.midi
      ? { midi, count: candidate.count + 1 }
      : { midi, count: 1 };
    if (candidate.count >= STABLE_FRAMES && (!current || current.midi !== midi)) {
      if (current) current.end = nowSec;
      current = { midi, start: nowSec, end: null };
      liveNotes.push(current);
    }
  } else if (current && (nowSec - lastSoundAt) * 1000 > RELEASE_MS) {
    current.end = nowSec;
    current = null;
    candidate = { midi: null, count: 0 };
  }
  // On ne garde que ce qui est encore visible
  const maxAge = canvas.height / PX_PER_SEC + 2;
  while (liveNotes.length && liveNotes[0].end !== null && nowSec - liveNotes[0].end > maxAge) liveNotes.shift();
  const bars = Math.min(5, Math.round(level / SILENCE_RMS));
  noteLabel.textContent = current
    ? `${midiToName(current.midi)}  (touche ${midiToKey(current.midi)})`
    : `Écoute ${'▮'.repeat(bars)}${'▯'.repeat(5 - bars)}`;
}

// ---------- Mode lecture MIDI ----------
let midiNotes = [], playStart = 0, playing = false, pausedAt = 0;

midiInput.addEventListener('change', async () => {
  const file = midiInput.files[0];
  if (!file) return;
  stopAll();
  midiNotes = parseMidi(await file.arrayBuffer());
  pausedAt = -2; // 2 s d'avance avant la première note
  mode = 'play';
  playBtn.disabled = false;
  playBtn.textContent = 'Lecture';
  noteLabel.textContent = `${midiNotes.length} notes`;
});

function scheduleSound(fromSec) {
  audioCtx = audioCtx || new AudioContext();
  const t0 = audioCtx.currentTime;
  for (const n of midiNotes) {
    if (n.end <= fromSec) continue;
    const start = Math.max(n.start, fromSec);
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * Math.pow(2, (n.midi - 69) / 12);
    const a = t0 + (start - fromSec), b = t0 + (n.end - fromSec);
    gain.gain.setValueAtTime(0.0001, a);
    gain.gain.exponentialRampToValueAtTime(0.15, a + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, b + 0.15);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(a);
    osc.stop(b + 0.2);
    scheduled.push(osc);
  }
}
let scheduled = [];

playBtn.addEventListener('click', () => {
  if (mode !== 'play') return;
  if (!playing) {
    playStart = performance.now() / 1000 - pausedAt;
    playing = true;
    playBtn.textContent = 'Pause';
    scheduleSound(pausedAt);
  } else {
    pausedAt = performance.now() / 1000 - playStart;
    playing = false;
    playBtn.textContent = 'Lecture';
    scheduled.forEach((o) => { try { o.stop(); } catch (_) {} });
    scheduled = [];
  }
});

// ---------- Commun ----------
function stopAll() {
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  scheduled = [];
  micStream = null; analyser = null; playing = false;
  micBtn.classList.remove('on');
  micBtn.textContent = 'Micro';
  playBtn.disabled = true;
  mode = 'idle';
  noteLabel.textContent = '–';
}

micBtn.addEventListener('click', () => {
  if (mode === 'live') stopAll();
  else startMic().catch((e) => { noteLabel.textContent = 'Micro refusé'; console.error(e); });
});

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

function frame() {
  const W = innerWidth, H = innerHeight;
  const kbH = Math.min(170, H * 0.24);
  const top = H - kbH;
  const nowSec = performance.now() / 1000;
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, W, H);

  const active = new Set();
  if (mode === 'live' && analyser) {
    processMic(nowSec);
    drawNotes(ctx, liveNotes, nowSec, top, W, PX_PER_SEC, 'live');
    if (current) active.add(current.midi);
  } else if (mode === 'play') {
    const t = playing ? nowSec - playStart : pausedAt;
    drawNotes(ctx, midiNotes, t, top, W, PX_PER_SEC, 'play');
    for (const n of midiNotes) if (n.start <= t && t < n.end) active.add(n.midi);
  }
  drawKeyboard(ctx, top, W, kbH, active);
  requestAnimationFrame(frame);
}
frame();
