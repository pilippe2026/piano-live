import { detectPitch, spectralPitch, rms, freqToMidi, midiToName, midiToKey } from './yin.js';
import { parseMidi } from './midi.js';
import { startPrecise, getSensitivity, setSensitivity } from './precise.js';
import { drawNight, drawKeyboard, drawNotes, viewFor, FULL_VIEW, FIRST, LAST } from './piano.js';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const stage = $('stage'), home = $('home'), topBar = $('top'), msg = $('msg');
const micBtn = $('mic'), playBtn = $('play'), zoomBtn = $('zoom'), seek = $('seek');
const midiInput = $('midi');
const noteLabel = $('note'), info = $('info'), level = $('level');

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
const sens = document.getElementById('sens');
let sensShownUntil = 0;
sens.value = getSensitivity();
const fillSens = () => sens.style.setProperty('--p', `${sens.value * 100}%`);
fillSens();
sens.addEventListener('input', () => {
  setSensitivity(Number(sens.value));
  fillSens();
  sensShownUntil = performance.now() / 1000 + 1.5;
  setText(info, `Sensibilité ${Math.round(sens.value * 100)} %`);
});

let session = 0;             // change à chaque arrêt : annule un démarrage en cours

async function startMic() {
  stopAll();
  const mine = session;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  if (mine !== session) { stream.getTracks().forEach((t) => t.stop()); return; }
  micStream = stream;
  liveNotes = []; current = null; micLevel = 0;
  range = { min: 60, max: 72 };
  showPlayer('live');
  info.textContent = 'Chargement de l’IA…';
  const stop = await startPrecise(
    micStream,
    (notes) => { if (mine === session) liveNotes.push(...notes); },
    (lvl) => { micLevel = lvl; },
  );
  if (mine !== session) { stop(); return; }
  stopPrecise = stop;
}

function processPrecise(nowSec) {
  const maxAge = innerHeight / PX_PER_SEC + 2;
  while (liveNotes.length && nowSec - liveNotes[0].end > maxAge) liveNotes.shift();
  if (!stopPrecise) return; // l'IA se charge encore
  level.firstElementChild.style.transform = `scaleX(${Math.min(1, micLevel / SILENCE_RMS / 5)})`;
  const last = liveNotes[liveNotes.length - 1];
  if (nowSec < sensShownUntil) return;
  setText(info, last && nowSec - last.end < 2
    ? `Touche ${midiToKey(last.midi)} sur 88` : 'Je vous écoute');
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
const LEAD_IN = -2;          // 2 s d'avance avant la première note
let midiNotes = [], playStart = 0, playing = false, pausedAt = 0, duration = 0;

midiInput.addEventListener('change', async () => {
  const file = midiInput.files[0];
  if (!file) return;
  stopAll();
  const mine = session;
  let notes = [];
  try { notes = parseMidi(await file.arrayBuffer()); } catch (e) { console.error(e); }
  midiInput.value = ''; // permet de rouvrir le même fichier
  if (mine !== session) return;
  if (!notes.length) { showMessage('Aucune note trouvée. Choisissez un fichier .mid ou .midi.'); return; }
  midiNotes = notes;
  duration = 0;
  range = { min: LAST, max: FIRST };
  for (const n of notes) {
    duration = Math.max(duration, n.end);
    range.min = Math.min(range.min, n.midi);
    range.max = Math.max(range.max, n.midi);
  }
  pausedAt = LEAD_IN;
  seek.max = duration;
  showPlayer('play');
  info.textContent = file.name.replace(/\.midi?$/i, '');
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

function setPlayIcon() {
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  playBtn.querySelector('path').setAttribute('d', playing ? 'M5 3h4v14H5zM11 3h4v14h-4z' : 'M5 2.5v15L17.5 10z');
}

function play() {
  playStart = performance.now() / 1000 - pausedAt;
  playing = true;
  scheduleSound(pausedAt);
  setPlayIcon();
}

function pause() {
  if (playing) pausedAt = performance.now() / 1000 - playStart;
  playing = false;
  scheduled.forEach((o) => { try { o.stop(); } catch (_) {} });
  scheduled = [];
  setPlayIcon();
  dirty = true;
}

playBtn.addEventListener('click', () => {
  if (mode !== 'play') return;
  if (playing) pause(); else play();
});

// Déplacement dans le morceau : silence pendant le geste, reprise au relâchement
let resumeAfterSeek = false;
seek.addEventListener('input', () => {
  if (playing) { pause(); resumeAfterSeek = true; }
  pausedAt = Number(seek.value);
  dirty = true;
});
seek.addEventListener('change', () => {
  if (resumeAfterSeek && mode === 'play') play();
  resumeAfterSeek = false;
});

// ---------- Écrans ----------
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function showMessage(text) { msg.textContent = text; msg.hidden = !text; }

function showPlayer(newMode) {
  mode = newMode;
  home.hidden = true;
  topBar.hidden = false;
  level.hidden = sens.hidden = mode !== 'live';
  seek.hidden = playBtn.hidden = mode !== 'play';
  level.firstElementChild.style.transform = 'scaleX(0)';
  noteLabel.textContent = '';
  setPlayIcon();
  dirty = true;
}

function stopAll() {
  session++;
  if (stopPrecise) { stopPrecise(); stopPrecise = null; }
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  scheduled = [];
  micStream = null; analyser = null; playing = false; resumeAfterSeek = false;
  mode = 'idle';
  home.hidden = false;
  topBar.hidden = true;
  showMessage('');
  dirty = true;
}

micBtn.addEventListener('click', () => {
  startMic().catch((e) => {
    console.error(e);
    stopAll();
    showMessage(e.name === 'NotAllowedError'
      ? 'Le micro est bloqué. Autorisez-le pour ce site dans les réglages, puis réessayez.'
      : 'L’écoute n’a pas pu démarrer. Vérifiez votre connexion, puis réessayez.');
  });
});
$('open').addEventListener('click', () => midiInput.click());
$('back').addEventListener('click', stopAll);

// ---------- Cadrage du clavier ----------
let zoomed = true;
let range = { min: 60, max: 72 };   // notes à garder visibles
let view = viewFor(range.min, range.max);
const still = matchMedia('(prefers-reduced-motion: reduce)');

function setZoom(on) {
  zoomed = on;
  zoomBtn.textContent = on ? '88 touches' : 'Zoom';
  dirty = true;
}
zoomBtn.addEventListener('click', () => setZoom(!zoomed));

// Rapproche la vue de sa cible ; renvoie true tant qu'elle bouge
function moveView() {
  const to = zoomed ? viewFor(range.min, range.max) : FULL_VIEW;
  const d0 = to.x0 - view.x0, d1 = to.x1 - view.x1;
  if (!d0 && !d1) return false;
  view = still.matches || Math.abs(d0) + Math.abs(d1) < 0.02
    ? to : { x0: view.x0 + d0 * 0.15, x1: view.x1 + d1 * 0.15 };
  return true;
}

// ---------- Dessin ----------
const backdrop = document.createElement('canvas');
let W = 0, H = 0, safeBottom = 0, dirty = true;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  W = stage.clientWidth; H = stage.clientHeight;
  for (const cv of [canvas, backdrop]) { cv.width = W * dpr; cv.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cc = backdrop.getContext('2d');
  cc.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawNight(cc, W, H - keyboardHeight());
  safeBottom = parseFloat(getComputedStyle(home).scrollPaddingBottom) || 0;
  dirty = true;
}
const keyboardHeight = () => (W > H ? Math.min(220, H * 0.3) : H * 0.22);

function showActive(active, nowSec) {
  const midis = [...active].sort((a, b) => a - b);
  if (midis.length) {
    lastActiveAt = nowSec;
    setText(noteLabel, midis.length === 1 ? midiToName(midis[0])
      : [...new Set(midis.map((m) => midiToName(m).replace(/-?\d+$/, '')))].join(' '));
  } else if (nowSec - lastActiveAt > 1.5) setText(noteLabel, '');
}
let lastActiveAt = 0;

function frame() {
  requestAnimationFrame(frame);
  const moving = moveView();
  if (!moving && !dirty && mode !== 'live' && !playing) return; // rien ne bouge : on économise la batterie
  dirty = false;
  const kbH = keyboardHeight();
  const top = H - kbH;
  const ceiling = topBar.offsetHeight;
  const nowSec = performance.now() / 1000;
  ctx.drawImage(backdrop, 0, 0, W, H);

  const active = new Set();
  if (mode === 'live') {
    // Les notes arrivent avec ~1 s de retard : on décale l'affichage d'autant.
    const t = nowSec - DISPLAY_DELAY;
    processPrecise(nowSec);
    for (const n of liveNotes) {
      range.min = Math.min(range.min, n.midi);
      range.max = Math.max(range.max, n.midi);
      if (n.start <= t && t < n.end) active.add(n.midi);
    }
    drawNotes(ctx, liveNotes, t, ceiling, top, W, PX_PER_SEC, 'live', view);
  } else if (mode === 'play') {
    let t = playing ? nowSec - playStart : pausedAt;
    if (playing && t > duration + 1) { pause(); t = pausedAt = LEAD_IN; lastActiveAt = 0; } // fin : retour au début
    for (const n of midiNotes) if (n.start <= t && t < n.end) active.add(n.midi);
    drawNotes(ctx, midiNotes, t, ceiling, top, W, PX_PER_SEC, 'play', view);
    if (!resumeAfterSeek) seek.value = Math.max(0, t);
    seek.style.setProperty('--p', `${(Math.max(0, t) / duration) * 100}%`);
  }
  if (mode !== 'idle') showActive(active, nowSec);
  drawKeyboard(ctx, top, W, kbH, active, view, safeBottom);
}

setZoom(true);
new ResizeObserver(resize).observe(stage);
resize();
frame();
