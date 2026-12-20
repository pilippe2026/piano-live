import { detectPitch, spectralPitch, rms, freqToMidi, midiToName, midiToKey } from './yin.js';
import { parseMidi } from './midi.js';
import { startPrecise } from './precise.js';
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
const DISPLAY_DELAY = 1.0;   // retard d'affichage en mode IA (s)
const ONSET_RATIO = 3;       // pic de nouveauté spectrale = nouvelle note

let mode = 'idle';           // 'idle' | 'live' | 'play'
let audioCtx = null;

// ---------- Mode micro ----------
let analyser = null, micStream = null, sampleBuf = null;
let specDb = null, specMag = null, prevMag = null, fluxBuf = null, fluxAvg = 0;
let liveNotes = [];
let current = null;          // note en cours { midi, start, end }
let candidate = { midi: null, count: 0 };
let lastSoundAt = 0;
let heldMidi = null;         // dernière note attaquée (repérée par le spectre)

let stopPrecise = null, micLevel = 0;

async function startMic() {
  stopAll();
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  liveNotes = []; current = null;
  mode = 'live';
  micBtn.classList.add('on');
  micBtn.textContent = 'Arrêter le micro';
  noteLabel.textContent = 'Chargement de l’IA…';
  stopPrecise = await startPrecise(
    micStream,
    (notes) => { liveNotes.push(...notes); },
    (lvl) => { micLevel = lvl; },
  );
}

function processPrecise(nowSec) {
  const maxAge = canvas.height / PX_PER_SEC + 2;
  while (liveNotes.length && nowSec - liveNotes[0].end > maxAge) liveNotes.shift();
  const bars = Math.min(5, Math.round(micLevel / SILENCE_RMS));
  const last = liveNotes[liveNotes.length - 1];
  noteLabel.textContent = last && nowSec - last.end < 2
    ? `${midiToName(last.midi)}  (touche ${midiToKey(last.midi)})`
    : `Écoute ${'▮'.repeat(bars)}${'▯'.repeat(5 - bars)}`;
}

function processMic(nowSec) {
  analyser.getFloatTimeDomainData(sampleBuf);
  const level = rms(sampleBuf);
  // Spectre et « nouveauté » (ce qui vient d'apparaître depuis l'image précédente)
  analyser.getFloatFrequencyData(specDb);
  let flux = 0;
  for (let i = 0; i < specDb.length; i++) {
    const m = Math.pow(10, specDb[i] / 20);
    const d = m - prevMag[i];
    fluxBuf[i] = d > 0 ? d : 0;
    flux += fluxBuf[i];
    prevMag[i] = specMag[i] = m;
  }
  const onset = flux > ONSET_RATIO * fluxAvg && flux > 1e-3;
  fluxAvg = 0.9 * fluxAvg + 0.1 * flux;

  let midi = null;
  if (level > SILENCE_RMS) {
    if (onset) {
      // Nouvelle note : on cherche la hauteur dans ce qui vient d'apparaître,
      // même si la note précédente résonne encore.
      const s = spectralPitch(fluxBuf, audioCtx.sampleRate, analyser.fftSize, FIRST, LAST);
      if (s) { heldMidi = s.midi; candidate = { midi: s.midi, count: STABLE_FRAMES - 1 }; }
    }
    const p = detectPitch(sampleBuf, audioCtx.sampleRate);
    if (p && p.prob >= MIN_PROB) {
      const m = Math.round(freqToMidi(p.freq));
      if (m >= FIRST && m <= LAST) midi = m;
    }
    // YIN perdu (plusieurs notes mêlées) : on garde la dernière note attaquée.
    // YIN ne corrige la note attaquée que d'une octave (erreur classique du spectre).
    if (heldMidi !== null && (midi === null || (midi - heldMidi) % 12 !== 0)) midi = heldMidi;
  } else {
    heldMidi = null;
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
  if (stopPrecise) { stopPrecise(); stopPrecise = null; }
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
  if (mode === 'live') {
    // Les notes arrivent avec ~1 s de retard : on décale l'affichage d'autant.
    const t = nowSec - DISPLAY_DELAY;
    processPrecise(nowSec);
    drawNotes(ctx, liveNotes, t, top, W, PX_PER_SEC, 'live');
    for (const n of liveNotes) if (n.start <= t && t < n.end) active.add(n.midi);
  } else if (mode === 'play') {
    const t = playing ? nowSec - playStart : pausedAt;
    drawNotes(ctx, midiNotes, t, top, W, PX_PER_SEC, 'play');
    for (const n of midiNotes) if (n.start <= t && t < n.end) active.add(n.midi);
  }
  drawKeyboard(ctx, top, W, kbH, active);
  requestAnimationFrame(frame);
}
frame();
