import { detectPitch, spectralPitch, rms, freqToMidi, midiToName, midiToKey } from './yin.js';
import { parseMidi } from './midi.js';
import { startPrecise, getSensitivity, setSensitivity } from './precise.js';
import { hasModel, loadModel, startLearned, startLearning } from './learn.js';
import { decodeAudio, transcribe, listen, cancelJob, trimStart, findChords, MAX_MIN } from './transcribe.js';
import { SR } from './engine.js';
import { drawNight, drawKeyboard, drawNotes, viewFor, FULL_VIEW, FIRST, LAST } from './piano.js';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const stage = $('stage'), home = $('home'), topBar = $('top'), msg = $('msg');
const micBtn = $('mic'), playBtn = $('play'), zoomBtn = $('zoom'), seek = $('seek');
const fileInput = $('file'), work = $('work'), workText = $('worktext'), workBar = $('workbar');
const choices = $('choices');
const tools = $('tools'), rateBtn = $('rate'), soundBtn = $('sound');
const noteLabel = $('note'), nextLabel = $('next'), info = $('info'), level = $('level');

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
let learned = null;           // écoute avec le piano appris (sans retard)
let lesson = null;            // séance d'apprentissage en cours
let displayDelay = DISPLAY_DELAY;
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
  const model = loadModel();
  if (model) { // piano appris : reconnaissance directe, sans retard
    learned = await startLearned(stream, model, getSensitivity,
      (n) => { if (mine === session) liveNotes.push(n); },
      (lvl) => { micLevel = lvl * SILENCE_RMS * 5; });
    if (mine !== session) { learned.stop(); learned = null; return; }
    displayDelay = 0;
    stopPrecise = () => { learned.stop(); learned = null; };
    return;
  }
  displayDelay = DISPLAY_DELAY;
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
  while (liveNotes.length && nowSec - (liveNotes[0].end ?? Infinity) > maxAge) liveNotes.shift();
  if (!stopPrecise) return; // l'IA se charge encore
  level.firstElementChild.style.transform = `scaleX(${Math.min(1, micLevel / SILENCE_RMS / 5)})`;
  const last = liveNotes[liveNotes.length - 1];
  if (nowSec < sensShownUntil) return;
  setText(info, last && nowSec - (last.end ?? nowSec) < 2
    ? `Touche ${midiToKey(last.midi)} sur 88`
    : learned ? 'Je vous écoute' : 'Je vous écoute · « Apprendre mon piano » rend l’écoute plus juste');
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

// ---------- Mode morceau (fichier audio ou MIDI) ----------
const LEAD_IN = -2;          // 2 s d'avance avant la première note
const LOOKAHEAD = 1.5;       // le son du piano est programmé 1,5 s à l'avance
const RATES = [1, 0.75, 0.5];
let songNotes = [], chords = [], playStart = 0, playing = false, pausedAt = 0, duration = 0;
let rate = 1;                // vitesse de lecture
let original = null;         // <audio> du fichier d'origine (null pour un MIDI)
let useOriginal = false;     // son entendu : l'original ou le piano
let nextNote = 0;            // première note pas encore programmée

fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  fileInput.value = ''; // permet de rouvrir le même fichier
  if (!file) return;
  stopAll();
  const mine = session;
  const cancelled = () => mine !== session;
  try {
    const data = await file.arrayBuffer();
    if (cancelled()) return;
    const isMidi = String.fromCharCode(...new Uint8Array(data, 0, Math.min(4, data.byteLength))) === 'MThd';
    const notes = isMidi ? parseMidi(data) : await analyse(data, cancelled);
    if (cancelled()) return;
    if (!notes.length) { stopAll(); showMessage('Aucune note trouvée dans ce fichier.'); return; }
    openSong(notes, file.name.replace(/\.[^.]+$/, ''), isMidi ? null : file);
  } catch (e) {
    if (cancelled()) return;
    console.error(e);
    stopAll();
    showMessage(e.userMessage || (e.name === 'EncodingError'
      ? 'Ce fichier n’est pas lisible. Choisissez un fichier MP3, M4A, WAV ou MIDI.'
      : 'Le morceau n’a pas pu être analysé. Vérifiez votre connexion, puis réessayez.'));
  }
});

async function analyse(data, cancelled) {
  showWork(0);
  const samples = await decodeAudio(data);
  if (cancelled()) return [];
  if (samples.length / SR > MAX_MIN * 60) {
    throw Object.assign(new Error('trop long'), { userMessage: `Ce morceau dépasse ${MAX_MIN} minutes. Choisissez-en un plus court.` });
  }
  return transcribe(samples, (p) => { if (!cancelled()) showWork(p); });
}

// Écoute d'une musique jouée dans la pièce, puis transcription.
let listening = null;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function startListening() {
  stopAll();
  const mine = session;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  if (mine !== session) { stream.getTracks().forEach((t) => t.stop()); return; }
  micStream = stream;
  let count = 0, heard = 0, seconds = 0;
  const l = await listen(stream, (lvl, s) => {
    if (mine !== session) return;
    seconds = s; heard = Math.max(heard * 0.8, lvl);
    workBar.value = Math.min(1, Math.sqrt(heard) * 2);
    setText(workText, `J’écoute… ${clock(s)}${count ? ` · ${count} notes` : ''}`);
    if (s >= MAX_MIN * 60) finishListening();
  }, (p) => {
    if (mine !== session) return;
    count = p.count;
    if (!listening) showWork(Math.min(1, p.done / seconds));
  });
  if (mine !== session) { l.stop(); return; }
  listening = l;
  stream.getAudioTracks()[0].addEventListener('ended', finishListening); // micro coupé par le téléphone
  showWork(0);
  setText(workText, 'J’écoute… 0:00');
  $('finish').hidden = false;
  mode = 'listen';
  keepAwake();
}

async function finishListening() {
  if (!listening) return;
  const mine = session, l = listening;
  listening = null;
  $('finish').hidden = true;
  setText(workText, 'Recherche des notes…');
  workBar.removeAttribute('value'); // barre animée, en attendant la première mesure
  const done = l.finish();
  micStream.getTracks().forEach((t) => t.stop());
  micStream = null;
  try {
    const notes = trimStart(await done);
    if (mine !== session) return;
    if (!notes.length) { stopAll(); showMessage('Aucune note entendue. Rapprochez le téléphone de la musique, puis réessayez.'); return; }
    openSong(notes, 'Musique écoutée', null);
  } catch (e) {
    if (mine !== session) return;
    console.error(e); stopAll();
    showMessage('L’analyse n’a pas abouti. Vérifiez votre connexion, puis réessayez.');
  }
}
$('listen').addEventListener('click', () => {
  startListening().catch((e) => {
    console.error(e); stopAll();
    showMessage(e.name === 'NotAllowedError'
      ? 'Le micro est bloqué. Autorisez-le pour ce site dans les réglages, puis réessayez.'
      : 'L’écoute n’a pas pu démarrer. Réessayez.');
  });
});
$('finish').addEventListener('click', finishListening);

function showWork(p) {
  work.hidden = false;
  choices.hidden = true;
  setText(workText, `Recherche des notes… ${Math.round(p * 100)} %`);
  workBar.value = p;
}

// file : son d'origine à réécouter, ou null (fichier MIDI, musique écoutée au micro)
function openSong(notes, title, file) {
  songNotes = notes;
  duration = 0;
  range = { min: LAST, max: FIRST };
  for (const n of notes) {
    duration = Math.max(duration, n.end);
    range.min = Math.min(range.min, n.midi);
    range.max = Math.max(range.max, n.midi);
  }
  chords = findChords(notes, duration);
  if (file) {
    original = new Audio(URL.createObjectURL(file));
    original.preload = 'auto';
    original.preservesPitch = original.webkitPreservesPitch = true; // ralentir sans changer la hauteur
  }
  useOriginal = !!file;
  soundBtn.hidden = !file;
  setSoundLabel();
  setRate(1);
  pausedAt = LEAD_IN;
  seek.max = duration;
  showPlayer('play');
  info.textContent = title;
  work.hidden = true;
}

// Position dans le morceau (s). Avec le son d'origine, c'est lui qui donne l'heure.
function songTime() {
  if (!playing) return pausedAt;
  const now = performance.now() / 1000;
  let t = (now - playStart) * rate;
  if (useOriginal && t >= 0 && !original.ended) {
    if (original.paused) startOriginal(t);
    const gap = original.currentTime - t;
    if (Math.abs(gap) > 0.06) { t += gap; playStart = now - t / rate; }
  }
  return t;
}

function startOriginal(t) {
  if (t >= original.duration) return;
  original.play().catch((e) => { if (e.name !== 'AbortError') { console.error(e); pause(); } });
}

// Programme le son des notes à venir (son « piano »)
function scheduleSound(t) {
  const until = t + LOOKAHEAD * rate;
  for (; nextNote < songNotes.length && songNotes[nextNote].start < until; nextNote++) {
    const n = songNotes[nextNote];
    if (n.end <= t) continue;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * Math.pow(2, (n.midi - 69) / 12);
    const a = audioCtx.currentTime + Math.max(0, n.start - t) / rate;
    const b = Math.max(a + 0.02, audioCtx.currentTime + (n.end - t) / rate);
    gain.gain.setValueAtTime(0.0001, a);
    gain.gain.exponentialRampToValueAtTime(0.15, a + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, b + 0.15);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(a);
    osc.stop(b + 0.2);
    osc.onended = () => scheduled.delete(osc);
    scheduled.add(osc);
  }
}
const scheduled = new Set();

function setPlayIcon() {
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  playBtn.querySelector('path').setAttribute('d', playing ? 'M5 3h4v14H5zM11 3h4v14h-4z' : 'M5 2.5v15L17.5 10z');
}

function play() {
  playStart = performance.now() / 1000 - pausedAt / rate;
  playing = true;
  if (useOriginal) {
    original.playbackRate = rate;
    original.currentTime = Math.max(0, pausedAt);
    // Safari n'autorise le son que pendant un appui : on lance, puis on attend la fin de l'avance.
    startOriginal(Math.max(0, pausedAt));
    if (pausedAt < 0) original.pause();
  } else {
    audioCtx = audioCtx || new AudioContext();
    audioCtx.resume();
    nextNote = 0;
    scheduleSound(pausedAt);
  }
  setPlayIcon();
}

function pause() {
  if (playing) pausedAt = songTime();
  playing = false;
  original?.pause();
  scheduled.forEach((o) => { try { o.stop(); } catch (_) {} });
  scheduled.clear();
  setPlayIcon();
  dirty = true;
}

// Applique un changement (position, vitesse, son) sans interrompre la lecture
function change(apply) {
  const was = playing;
  if (was) pause();
  apply();
  if (was) play();
  dirty = true;
}

playBtn.addEventListener('click', () => {
  if (mode !== 'play') return;
  if (playing) pause(); else play();
});
$('rewind').addEventListener('click', () => change(() => { pausedAt = Math.max(LEAD_IN, pausedAt - 5); }));

function setRate(r) {
  rate = r;
  rateBtn.textContent = `${r * 100} %`;
  rateBtn.setAttribute('aria-label', `Vitesse ${r * 100} %`);
}
rateBtn.addEventListener('click', () => change(() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])));

function setSoundLabel() {
  soundBtn.textContent = useOriginal ? 'Original' : 'Piano';
  soundBtn.setAttribute('aria-label', `Son entendu : ${useOriginal ? 'original' : 'piano'}`);
}
soundBtn.addEventListener('click', () => change(() => { useOriginal = !useOriginal; setSoundLabel(); }));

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
  level.hidden = mode !== 'live' && mode !== 'learn';
  sens.hidden = mode !== 'live';
  for (const b of learnBtns) b.hidden = mode !== 'learn';
  seek.hidden = tools.hidden = mode !== 'play';
  level.firstElementChild.style.transform = 'scaleX(0)';
  noteLabel.textContent = nextLabel.textContent = '';
  setPlayIcon();
  keepAwake();
  dirty = true;
}

// L'écran reste allumé : les mains sont sur le piano, pas sur le téléphone.
let wake = null;
async function keepAwake() {
  if (mode === 'idle' || document.hidden || !navigator.wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (mode === 'idle') { lock.release(); return; }
    wake?.release();
    wake = lock;
  } catch (_) {}
}
document.addEventListener('visibilitychange', keepAwake);

function stopAll() {
  session++;
  if (stopPrecise) { stopPrecise(); stopPrecise = null; }
  if (lesson) { lesson.stop(); lesson = null; }
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  if (original) { original.pause(); URL.revokeObjectURL(original.src); original = null; }
  scheduled.clear();
  wake?.release(); wake = null;
  work.hidden = true;
  choices.hidden = false;
  $('finish').hidden = true;
  if (listening) { listening.stop(); listening = null; }
  cancelJob();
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
$('open').addEventListener('click', () => fileInput.click());
$('cancel').addEventListener('click', stopAll);

// ---------- Apprentissage du piano ----------
const learnBtn = $('learn');
const learnBtns = [$('lprev'), $('lskip'), $('ldone')];
let target = 60;
const setLearnLabel = () => { learnBtn.lastChild.textContent = hasModel() ? 'Réapprendre mon piano' : 'Apprendre mon piano'; };
setLearnLabel();

async function startLesson() {
  stopAll();
  const mine = session;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  if (mine !== session) { stream.getTracks().forEach((t) => t.stop()); return; }
  micStream = stream;
  showPlayer('learn');
  lesson = await startLearning(stream, (s) => {
    if (s.phase === 'done' || s.phase === 'cancel') {
      lesson = null; stopAll(); setLearnLabel();
      showMessage(s.phase === 'done'
        ? `C’est appris : ${s.learned} touches sur 88. Appuyez sur « Jouer en direct ».` : s.text);
      return;
    }
    target = s.midi;
    range = { min: target - 6, max: target + 6 };
    setText(noteLabel, s.phase === 'noise' ? '' : midiToName(target));
    setText(info, s.text || `Jouez la touche ${midiToKey(target)} sur 88 et laissez-la sonner · ${s.learned} apprises`);
  });
  if (mine !== session) { lesson?.stop(); lesson = null; }
}
learnBtn.addEventListener('click', () => {
  startLesson().catch((e) => {
    console.error(e); stopAll();
    showMessage(e.name === 'NotAllowedError'
      ? 'Le micro est bloqué. Autorisez-le pour ce site dans les réglages, puis réessayez.'
      : 'L’apprentissage n’a pas pu démarrer. Réessayez.');
  });
});
$('lprev').addEventListener('click', () => lesson?.back());
$('lskip').addEventListener('click', () => lesson?.skip());
$('ldone').addEventListener('click', () => lesson?.finish());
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

// Accord en cours et accord suivant
function showChord(t) {
  const i = chords.findIndex((c) => c.end > t);
  const now = i >= 0 && chords[i].start <= t ? chords[i] : null;
  const next = i >= 0 ? chords[now ? i + 1 : i] : null;
  setText(noteLabel, now ? now.name : '');
  setText(nextLabel, next ? `puis ${next.name}` : '');
}

function frame() {
  requestAnimationFrame(frame);
  const moving = moveView();
  if (!moving && !dirty && mode !== 'live' && mode !== 'learn' && !playing) return; // rien ne bouge : on économise la batterie
  dirty = false;
  const kbH = keyboardHeight();
  const top = H - kbH;
  const ceiling = topBar.offsetHeight;
  const nowSec = performance.now() / 1000;
  ctx.drawImage(backdrop, 0, 0, W, H);

  const active = new Set();
  if (mode === 'live') {
    // Les notes arrivent avec ~1 s de retard : on décale l'affichage d'autant.
    const t = nowSec - displayDelay;
    learned?.tick(nowSec);
    processPrecise(nowSec);
    for (const n of liveNotes) {
      range.min = Math.min(range.min, n.midi);
      range.max = Math.max(range.max, n.midi);
      if (n.start <= t && t < (n.end ?? Infinity)) active.add(n.midi);
    }
    drawNotes(ctx, liveNotes, t, ceiling, top, W, PX_PER_SEC, 'live', view);
  } else if (mode === 'play') {
    let t = songTime();
    if (playing && t > duration + 1) { pause(); t = pausedAt = LEAD_IN; } // fin : retour au début
    if (playing && !useOriginal) scheduleSound(t);
    for (const n of songNotes) if (n.start <= t && t < n.end) active.add(n.midi);
    drawNotes(ctx, songNotes, t, ceiling, top, W, PX_PER_SEC, 'play', view);
    showChord(t);
    if (active.size) setText(info, [...active].sort((x, y) => x - y).map(midiToName).join(' ')); // sinon : dernières notes ou titre
    if (!resumeAfterSeek) seek.value = Math.max(0, t);
    seek.style.setProperty('--p', `${(Math.max(0, t) / duration) * 100}%`);
  }
  if (mode === 'learn') {
    lesson?.tick(nowSec);
    active.add(target);
    level.firstElementChild.style.transform = 'scaleX(1)';
  }
  if (mode === 'live') showActive(active, nowSec);
  drawKeyboard(ctx, top, W, kbH, active, view, safeBottom);
}

setZoom(true);
new ResizeObserver(resize).observe(stage);
resize();
frame();
