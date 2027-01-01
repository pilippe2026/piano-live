import { midiToName } from './names.js';
import { parseMidi, writeMidi } from './midi.js';
import { decodeAudio, transcribe, listen, cancelJob, trimTake, findChords, MAX_MIN } from './transcribe.js';
import { SR } from './engine.js';
import { SOUNDS, strum, enliven, letRing, loadSound, createOutput, playNote } from './sound.js';
import { saveSong, listSongs, getSound, updateSong, markOpened, moveSongs, deleteSong } from './store.js';
import { familyCode, showCode, readCode, serverState, createFamily, joinFamily, leaveFamily, sync } from './family.js';
import { foldersOf, matches, sameName } from './folders.js';
import { makePdf } from './pdf.js';
import { VERSION, followUpdates } from './version.js';
import { drawKeyboard, drawNotes, viewFor, FULL_VIEW, FIRST, LAST } from './piano.js';
import { WORLDS } from './worlds.js';
import { arrange } from './tab.js';
import { SIZES, RAMP, faster, handsOf, passagesOf } from './practice.js';
import { toSteps, createFollower } from './follow.js';
import { startLive } from './live.js';
import { drawTab, drawNeck, fretsFor } from './guitar.js';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const stage = $('stage'), home = $('home'), topBar = $('top'), msg = $('msg');
const playBtn = $('play'), zoomBtn = $('zoom'), seek = $('seek');
const fileInput = $('file'), work = $('work'), workText = $('worktext'), workBar = $('workbar');
const choices = $('choices');
const tools = $('tools'), rateBtn = $('rate'), soundBtn = $('sound');
const noteLabel = $('note'), nextLabel = $('next'), info = $('info'), saveBtn = $('save'), exportBtn = $('export');

// Instrument choisi à l'accueil : il vaut pour tous les morceaux, nouveaux ou enregistrés.
let instrument = 'piano';
try { if (localStorage.getItem('pl-instrument') === 'guitar') instrument = 'guitar'; } catch (_) {}
const onGuitar = () => instrument === 'guitar';

const PX_PER_SEC = 140;      // vitesse de défilement

let mode = 'idle';           // 'idle' | 'listen' | 'play'
let audioCtx = null;

let micStream = null;
let session = 0;             // change à chaque arrêt : annule un démarrage en cours

// ---------- Mode morceau (fichier audio ou MIDI) ----------
const LEAD_IN = -2;          // 2 s d'avance avant la première note
let song = null;             // morceau ouvert : { name, notes, sound, mic, saved }
const LOOKAHEAD = 1.5;       // le son du piano est programmé 1,5 s à l'avance
const RATES = [1, 0.75, 0.5];
let songNotes = [], chords = [], playStart = 0, playing = false, pausedAt = 0, duration = 0;
let rate = 1;                // vitesse de lecture
let original = null;         // <audio> du fichier d'origine (null pour un MIDI)
let useOriginal = false;     // son entendu : l'original ou le piano
let nextNote = 0;            // première note pas encore programmée

let picking = false;         // sélecteur de fichiers ouvert
fileInput.addEventListener('cancel', () => { picking = false; });
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  picking = false;
  fileInput.value = ''; // permet de rouvrir le même fichier
  if (file) openFile(file);
});

// Sur ordinateur, on peut aussi déposer un fichier sur l'accueil
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file && mode === 'idle' && work.hidden && !document.querySelector('dialog[open]')) openFile(file);
});

async function openFile(file) {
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
    openSong({ name: file.name.replace(/\.[^.]+$/, ''), notes, sound: isMidi ? null : file });
    if (familyCode()) keepOpened().catch(console.error);
  } catch (e) {
    if (cancelled()) return;
    console.error(e);
    stopAll();
    showMessage(e.userMessage || (e.name === 'EncodingError'
      ? 'Ce fichier n’est pas lisible. Choisissez un fichier MP3, M4A, WAV ou MIDI.'
      : 'Le morceau n’a pas pu être analysé. Vérifiez votre connexion, puis réessayez.'));
  }
}

async function analyse(data, cancelled) {
  showWork(0);
  const samples = await decodeAudio(data);
  if (cancelled()) return [];
  if (samples.length / SR > MAX_MIN * 60) {
    throw Object.assign(new Error('trop long'), { userMessage: `Ce morceau dépasse ${MAX_MIN} minutes. Choisissez-en un plus court.` });
  }
  return transcribe(samples, (p) => { if (!cancelled()) showWork(p); });
}

// Écoute au micro, puis transcription : même procédé pour une musique et pour son propre piano.
let listening = null;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function startListening() {
  stopAll();
  if (navigator.audioSession) navigator.audioSession.type = 'auto'; // le micro d'abord (voir play)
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
    const { notes, sound } = trimTake(await done);
    if (mine !== session) return;
    if (!notes.length) { stopAll(); showMessage('Aucune note entendue. Rapprochez le téléphone de l’instrument ou de la musique, puis réessayez.'); return; }
    const when = new Date().toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    openSong({ name: `Morceau du ${when}`, notes, sound, mic: true });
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

// sound : son d'origine à réécouter (Blob), ou null pour un fichier MIDI
function openSong(opened) {
  learn = null;
  song = opened;
  const { sound } = song;
  const notes = songNotes = onGuitar() ? strum(letRing(enliven(arrange(song.notes)))) : enliven(song.notes);
  if (onGuitar()) frets = fretsFor(notes);
  duration = 0;
  range = { min: LAST, max: FIRST };
  for (const n of notes) {
    duration = Math.max(duration, n.end);
    range.min = Math.min(range.min, n.midi);
    range.max = Math.max(range.max, n.midi);
  }
  chords = findChords(notes, duration);
  if (sound) {
    original = new Audio(URL.createObjectURL(sound));
    original.preload = 'auto';
    original.preservesPitch = original.webkitPreservesPitch = true; // ralentir sans changer la hauteur
  }
  useOriginal = !!sound && !song.mic; // au micro, le piano enregistré sonne mieux que le téléphone
  saveBtn.hidden = !!song.saved;
  exportBtn.hidden = !song.saved;
  prepareSound();
  setSoundLabel();
  setZoom(true);
  setRate(1);
  showDrill();
  pausedAt = LEAD_IN;
  seek.max = duration;
  showPlayer();
  info.textContent = song.name;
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
    if (n.end <= t || silent(n)) continue;
    const a = audioCtx.currentTime + Math.max(0, n.start - t) / rate + (n.delay || 0);
    const b = Math.max(a + 0.05, audioCtx.currentTime + (Math.max(n.end, n.ring || 0) - t) / rate);
    const voice = playNote(audioCtx, output, n, a, b, () => scheduled.delete(voice), chosenSound());
    if (voice) scheduled.add(voice);
  }
}
const scheduled = new Set();
let output = null;

// Enregistrements du piano, chargés dès l'ouverture du morceau
let soundState = 'loading', waiting = false, loadId = 0; // 'loading', 'ready' ou 'failed'
function prepareSound() {
  const mine = ++loadId;
  soundState = 'loading';
  return loadSound(songNotes, chosenSound()).then(() => {
    if (mine !== loadId) return;
    soundState = 'ready';
    if (waiting) { waiting = false; play(); }
  }).catch((e) => {
    if (mine !== loadId) return;
    console.error(e);
    soundState = 'failed';
    if (waiting) { waiting = false; setText(info, 'Ce son n’a pas pu être chargé. Vérifiez votre connexion.'); }
  });
}

function setPlayIcon() {
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  playBtn.querySelector('path').setAttribute('d', playing ? 'M5 3h4v14H5zM11 3h4v14h-4z' : 'M5 2.5v15L17.5 10z');
}

function play() {
  // iPhone : son en qualité normale après le micro, et audible même en mode silencieux
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  if (!useOriginal) {
    if (!audioCtx) { audioCtx = new AudioContext(); output = createOutput(audioCtx, onGuitar()); }
    audioCtx.resume();
    if (soundState !== 'ready') { // la lecture démarre dès que le son est prêt
      waiting = true;
      setText(info, 'Chargement du son…');
      if (soundState === 'failed') prepareSound();
      return;
    }
  }
  playStart = performance.now() / 1000 - pausedAt / rate;
  playing = true;
  if (useOriginal) {
    original.playbackRate = rate;
    original.currentTime = Math.max(0, pausedAt);
    // Safari n'autorise le son que pendant un appui : on lance, puis on attend la fin de l'avance.
    startOriginal(Math.max(0, pausedAt));
    if (pausedAt < 0) original.pause();
  } else {
    nextNote = 0;
    scheduleSound(pausedAt);
  }
  setPlayIcon();
}

function pause() {
  if (playing) pausedAt = songTime();
  waiting = false;
  playing = false;
  original?.pause();
  scheduled.forEach((v) => v.stop());
  scheduled.clear();
  setPlayIcon();
  dirty = true;
}

// Applique un changement (position, vitesse, son) sans interrompre la lecture
function change(apply) {
  const was = playing || waiting;
  if (was) pause();
  apply();
  if (was) play();
  dirty = true;
}

function toggle() {
  if (mode !== 'play' || learn?.ear) return;
  if (playing || waiting) pause(); else play();
}
const rewind = () => {
  if (learn?.ear) { if (ear) follow(ear.pos - 5); return; }
  change(() => { pausedAt = Math.max(learn?.loop ? startOf(learn.loop) : LEAD_IN, pausedAt - 5); });
};
playBtn.addEventListener('click', toggle);
canvas.addEventListener('click', toggle); // toucher les notes : lecture ou pause
$('rewind').addEventListener('click', rewind);
// Au clavier de l'ordinateur : espace et flèche gauche
addEventListener('keydown', (e) => {
  if (mode !== 'play' || document.querySelector('dialog[open]') || e.target === seek || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); if (!e.repeat) toggle(); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); rewind(); }
});

// Bouton de réglage : ce qu'il règle, puis sa valeur
const setLabel = (button, what, value) => button.replaceChildren(el('small', { textContent: what }), value);

function setRate(r) {
  rate = r;
  setLabel(rateBtn, 'Vitesse', `${Math.round(r * 100)} %`);
}
rateBtn.addEventListener('click', () => change(() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])));

// Son choisi pour chaque instrument, gardé sur l'appareil
const chosen = {};
for (const kind of ['piano', 'guitar']) {
  let id = null;
  try { id = localStorage.getItem(`pl-son-${kind}`); } catch (_) {}
  chosen[kind] = SOUNDS[kind].find((s) => s.id === id) || SOUNDS[kind][0];
}
const chosenSound = () => chosen[instrument];

function setSoundLabel() {
  setLabel(soundBtn, 'Son', useOriginal ? 'Original' : chosenSound().name);
}
soundBtn.addEventListener('click', () => {
  const choice = (name, about, on, apply) => {
    const b = el('button', { onclick: () => { $('soundbox').close(); if (!on) change(() => { apply(); setSoundLabel(); }); } },
      el('b', { textContent: name }), el('span', { textContent: about }));
    b.setAttribute('aria-pressed', on);
    return b;
  };
  $('soundlist').replaceChildren(
    ...(original && !alone() ? [choice('Original', song.mic ? 'L’enregistrement du micro' : 'Le son du fichier', useOriginal, () => { useOriginal = true; })] : []),
    ...SOUNDS[instrument].map((s) => choice(s.name, s.about, !useOriginal && s === chosenSound(), () => {
      useOriginal = false;
      if (s === chosenSound()) return;
      chosen[instrument] = s;
      try { localStorage.setItem(`pl-son-${instrument}`, s.id); } catch (_) {}
      prepareSound();
    })));
  $('soundbox').showModal();
});
$('soundclose').addEventListener('click', () => $('soundbox').close());

// Déplacement dans le morceau : silence pendant le geste, reprise au relâchement
let resumeAfterSeek = false;
seek.addEventListener('input', () => {
  if (playing) { pause(); resumeAfterSeek = true; }
  pausedAt = Number(seek.value);
  if (ear) { clearTimeout(ear.timer); ear.follower = null; ear.pos = pausedAt; } // reprend au relâchement
  dirty = true;
});
seek.addEventListener('change', () => {
  if (learn) seekLearn();
  if (resumeAfterSeek && mode === 'play') play();
  resumeAfterSeek = false;
});

// ---------- Apprentissage ----------
// learn : réglages en cours, ou null. { ear, hand, hear, size, ramp, hands, passages, index, loop, turns }
//   ear   true : l'app écoute et attend la bonne note ; false : on joue avec elle
//   loop  passage répété { from, to }, ou null pour tout le morceau
let learn = null, draft = null;
let ear = null;              // écoute en cours : { pos, steps, first, follower, stream, stop }
const learnBox = $('learnbox'), drillInfo = $('drillinfo');
const COUNT_IN = 1.5;        // élan avant chaque tour (s)
const alone = () => !!learn && learn.hand !== 'both';
const mine = (n) => !alone() || learn.hands[learn.hand].has(n);
const inLoop = (n) => !learn?.loop || (n.start >= learn.loop.from - 0.001 && n.start < learn.loop.to - 0.001);
const silent = (n) => !!learn && (!inLoop(n) || (alone() && learn.hear !== 'all' && mine(n) !== (learn.hear === 'mine')));
const startOf = (loop) => loop.from - (useOriginal ? 0 : COUNT_IN * rate);

function drawChoices() {
  for (const seg of learnBox.querySelectorAll('[data-set]')) for (const b of seg.children) {
    b.setAttribute('aria-pressed', String(draft[seg.dataset.set] || '') === b.dataset.v);
  }
  $('how').hidden = $('handset').hidden = onGuitar();
  $('hearset').hidden = draft.ear || draft.hand === 'both';
  $('ramprow').hidden = draft.ear || !(draft.size || draft.mark);
  $('ramp').checked = draft.ramp;
  const { mark } = draft, at = clock(Math.max(0, pausedAt));
  $('markfrom').textContent = mark ? `Début ${clock(mark.from)}` : `Début ici (${at})`;
  $('markto').textContent = mark && mark.to < duration ? `Fin ${clock(mark.to)}` : `Fin ici (${at})`;
  $('markfrom').setAttribute('aria-pressed', !!mark && mark.from > 0);
  $('markto').setAttribute('aria-pressed', !!mark && mark.to < duration);
  $('learnstop').hidden = !learn;
  $('learngo').textContent = learn ? 'Reprendre' : 'Commencer';
}
$('learn').addEventListener('click', () => {
  if (playing || waiting) pause();
  if (ear) pausedAt = ear.pos;
  stopEar();
  draft = learn ? { ...learn } : { ear: false, hand: 'both', hear: 'all', size: 'medium', mark: null, ramp: true };
  if (onGuitar()) Object.assign(draft, { ear: false, hand: 'both' });
  drawChoices();
  learnBox.returnValue = '';
  learnBox.showModal();
});
for (const seg of learnBox.querySelectorAll('[data-set]')) seg.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  draft[seg.dataset.set] = seg.dataset.set === 'ear' ? !!b.dataset.v : b.dataset.v;
  if (seg.dataset.set === 'size') draft.mark = null;
  drawChoices();
});
// Passage choisi à la main : la position actuelle devient son début ou sa fin
function setMark(side) {
  const at = Math.max(0, Math.min(duration, pausedAt)), m = { from: 0, to: duration, ...draft.mark, [side]: at };
  if (m.to - m.from < 0.5) { if (side === 'from') m.to = duration; else m.from = 0; }
  if (m.to - m.from < 0.5) return; // tout début ou toute fin du morceau : rien à répéter
  draft.mark = m; draft.size = '';
  drawChoices();
}
$('markfrom').addEventListener('click', () => setMark('from'));
$('markto').addEventListener('click', () => setMark('to'));
$('ramp').addEventListener('change', () => { draft.ramp = $('ramp').checked; });
$('learnclose').addEventListener('click', () => learnBox.close());
$('learnstop').addEventListener('click', () => learnBox.close('stop'));
$('learngo').addEventListener('click', () => {
  learnBox.close('go');
  startLearning();             // pendant l'appui : Safari l'exige pour le son et le micro
});
learnBox.addEventListener('close', () => {
  if (learnBox.returnValue === 'stop') { learn = null; setRate(1); showDrill(); }
  else if (!learnBox.returnValue && learn?.ear) startEar(); // annulé : l'écoute reprend
});

function startLearning() {
  const before = learn;
  learn = { ...draft, turns: 0, hands: before?.hands || (onGuitar() ? null : handsOf(songNotes)) };
  learn.passages = learn.size ? passagesOf(songNotes, duration, SIZES[learn.size]) : learn.mark ? [learn.mark] : [];
  if (alone() && useOriginal) { useOriginal = false; setSoundLabel(); } // un enregistrement ne se sépare pas
  const same = before?.loop && before.size === learn.size && before.mark === learn.mark; // même passage qu'avant
  if (!learn.ear && learn.ramp && learn.passages.length && !(same && before.ramp && !before.ear)) setRate(RAMP.from);
  setPassage(same ? before.index : passageAt(pausedAt), !learn.passages.length && pausedAt > 0 && pausedAt < duration);
  if (learn.ear) startEar(); else play();
}

function passageAt(t) {
  const i = learn.passages.findIndex((p) => t < p.to - 0.05);
  return i < 0 ? learn.passages.length - 1 : i;
}

// Se place au début du passage i. stay : garder la position actuelle.
function setPassage(i, stay = false) {
  learn.index = i;
  learn.loop = learn.passages[i] || null;
  learn.turns = 0;
  if (!stay) pausedAt = learn.loop ? startOf(learn.loop) : LEAD_IN;
  showDrill();
}
function movePassage(by) {
  const i = learn.index + by;
  if (!learn.passages[i]) return;
  if (learn.ear) { setPassage(i); follow(learn.loop.from); return; }
  change(() => { if (learn.ramp) setRate(RAMP.from); setPassage(i); });
}
$('prevpass').addEventListener('click', () => movePassage(-1));
$('nextpass').addEventListener('click', () => movePassage(1));

function showDrill() {
  const listens = !!learn?.ear;
  $('drill').hidden = !learn;
  $('learn').setAttribute('aria-pressed', !!learn);
  playBtn.hidden = rateBtn.hidden = soundBtn.hidden = listens;
  $('skip').hidden = !listens;
  // Le clavier se rapproche des notes à jouer
  const shown = songNotes.filter((n) => mine(n) && inLoop(n));
  if (shown.length) range = { min: Math.min(...shown.map((n) => n.midi)), max: Math.max(...shown.map((n) => n.midi)) };
  dirty = true;
  if (!learn) return;
  const many = learn.passages.length > 1;
  $('passage').hidden = !learn.loop;
  $('prevpass').hidden = $('nextpass').hidden = !many;
  $('prevpass').disabled = !learn.index;
  $('nextpass').disabled = learn.index >= learn.passages.length - 1;
  setText($('passname'), many ? `Passage ${learn.index + 1} sur ${learn.passages.length}` : 'Mon passage');
  if (!listens) showTurn();
}
function showTurn() {
  const hand = { left: 'Main gauche', right: 'Main droite', both: '' }[learn.hand];
  setText(drillInfo, [hand, learn.loop && `tour ${learn.turns + 1}`].filter(Boolean).join(' · '));
}

// Fin d'un tour : le passage recommence, un peu plus vite si on l'a demandé
function nextTurn() {
  change(() => {
    learn.turns++;
    if (learn.ramp && rate < RAMP.to) setRate(faster(rate));
    pausedAt = startOf(learn.loop);
    showTurn();
  });
}

function seekLearn() {
  if (learn.passages.length && !(learn.loop && pausedAt >= learn.loop.from && pausedAt < learn.loop.to)) setPassage(passageAt(pausedAt), learn.passages.length > 1);
  if (ear) follow(pausedAt);
}

// L'app écoute et attend la bonne note
let earId = 0;
async function startEar() {
  stopEar();
  const id = earId, gone = () => id !== earId;
  let stream = null;
  setText(drillInfo, 'Préparation de l’écoute…');
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'auto';
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (gone()) { stream.getTracks().forEach((t) => t.stop()); return; }
    const stop = await startLive(stream, hear, (e) => { if (!gone()) earFailed(e); });
    if (gone()) { stop(); stream.getTracks().forEach((t) => t.stop()); return; }
    ear = { pos: pausedAt, stream, stop };
    stream.getAudioTracks()[0].addEventListener('ended', () => { if (!gone()) earFailed(new Error('micro coupé')); });
    follow(Math.max(pausedAt, learn.loop?.from ?? 0));
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    if (!gone()) earFailed(e);
  }
}
function earFailed(e) {
  console.error(e);
  stopEar();
  setText(drillInfo, e.name === 'NotAllowedError' ? 'Le micro est bloqué. Autorisez-le pour ce site dans les réglages, puis touchez « Apprendre ».'
    : 'L’écoute s’est arrêtée. Touchez « Apprendre » pour la relancer ; la première fois, une connexion est nécessaire.');
}
function stopEar() {
  earId++;
  if (!ear) return;
  clearTimeout(ear.timer);
  ear.stop();
  ear.stream.getTracks().forEach((t) => t.stop());
  ear = null;
}

// Attend les notes à partir de l'instant t du morceau
function follow(t) {
  clearTimeout(ear.timer);
  ear.steps = toSteps(songNotes.filter((n) => mine(n) && inLoop(n)));
  const i = ear.steps.findIndex((s) => s.start >= t - 0.05);
  ear.first = i < 0 ? Math.max(0, ear.steps.length - 1) : i;
  ear.follower = createFollower(ear.steps, ear.first);
  if (!ear.steps.length) { setText(drillInfo, 'Cette main ne joue pas ici.'); return; }
  showWanted();
}
function hear(onsets, t) {
  if (ear?.follower && !ear.follower.done) { ear.heardAt = t; if (ear.follower.hear(onsets, t)) stepped(); }
}
$('skip').addEventListener('click', () => {
  if (!ear?.follower || ear.follower.done) return;
  ear.follower.skip(ear.heardAt);
  stepped();
});
function stepped() {
  if (!ear.follower.done) { showWanted(); return; }
  const { missed } = ear.follower;
  setText(drillInfo, `${missed ? `Terminé, ${missed} note${missed > 1 ? 's' : ''} passée${missed > 1 ? 's' : ''}.` : 'Bravo, tout y est !'} On recommence…`);
  dirty = true;
  ear.timer = setTimeout(() => follow(learn.loop?.from ?? 0), 2500);
}
function showWanted() {
  const s = ear.steps[ear.follower.index];
  setText(drillInfo, `À vous : ${[...s.keys].sort((x, y) => x - y).map((m) => (ear.follower.found.has(m) ? `✓ ${midiToName(m)}` : midiToName(m))).join('  ')}`);
  dirty = true;
}

// ---------- Écrans ----------
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function showMessage(text) { msg.textContent = text; msg.hidden = !text; }

function showPlayer() {
  mode = 'play';
  home.hidden = true;
  topBar.hidden = false;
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
  learn = null; stopEar();
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  if (original) { original.pause(); URL.revokeObjectURL(original.src); original = null; }
  scheduled.clear();
  loadId++;
  song = null; waiting = false;
  wake?.release(); wake = null;
  work.hidden = true;
  choices.hidden = false;
  $('finish').hidden = true;
  if (listening) { listening.stop(); listening = null; }
  cancelJob();
  micStream = null; playing = false; resumeAfterSeek = false;
  mode = 'idle';
  home.hidden = false;
  topBar.hidden = true;
  showMessage('');
  dirty = true;
}

$('open').addEventListener('click', () => { picking = true; fileInput.click(); });
$('cancel').addEventListener('click', stopAll);

$('back').addEventListener('click', async () => {
  if (playing || waiting) pause();
  if (song?.mic && !song.saved && !(await saveCurrent(true))) return;
  stopAll();
  refreshRecent();
});

// ---------- Mes morceaux ----------
const nameBox = $('namebox'), nameInput = $('name'), nameError = $('nameerror');
const library = $('library'), list = $('songs');

// Demande un nom. action(nom) enregistre ; la fenêtre ne se ferme que si elle réussit.
// Renvoie 'ok', 'no' (refus) ou '' (annulé).
function askName(title, value, refuse, action) {
  $('nametitle').textContent = title;
  $('namerefuse').hidden = !refuse;
  nameInput.value = value;
  nameInput.setAttribute('aria-label', title);
  nameError.hidden = true;
  nameBox.returnValue = '';
  nameBox.showModal();
  nameInput.select();
  return new Promise((done) => {
    let busy = false;
    $('nameform').onsubmit = async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) { nameInput.focus(); return; }
      if (busy) return;
      busy = true;
      try { await action(name); nameBox.close('ok'); }
      catch (err) {
        console.error(err);
        nameError.textContent = err.userMessage || (err.name === 'QuotaExceededError'
          ? 'Il n’y a plus assez de place sur l’appareil. Supprimez un morceau, puis réessayez.'
          : 'L’enregistrement n’a pas abouti. Réessayez.');
        nameError.hidden = false;
      }
      busy = false;
    };
    nameBox.onclose = () => done(nameBox.returnValue);
  });
}
$('namerefuse').addEventListener('click', () => nameBox.close('no'));
$('namecancel').addEventListener('click', () => nameBox.close(''));

// Enregistre le morceau ouvert. Renvoie false si l'utilisateur a annulé.
async function saveCurrent(leaving) {
  const s = song;
  const answer = await askName(leaving ? 'Enregistrer ce morceau ?' : 'Enregistrer le morceau', s.name, leaving, async (name) => {
    s.id = await saveSong({ name, date: Date.now(), duration, notes: s.notes, mic: !!s.mic }, s.sound);
    s.name = name; s.saved = true;
    refreshRecent();
    syncNow();
  });
  if (answer === 'ok' && song === s) { saveBtn.hidden = true; exportBtn.hidden = false; setText(info, `« ${s.name} » est dans Mes morceaux`); }
  return answer !== '';
}
// En famille, un fichier ouvert rejoint « Mes morceaux » sans rien demander, une seule fois.
async function keepOpened() {
  const s = song, length = duration;
  const same = (await listSongs()).find((o) => o.name === s.name && o.notes.length === s.notes.length && Math.abs(o.duration - length) < 0.01);
  if (same) { s.score = same.score; s.id = same.id; await markOpened(s.id); }
  else s.id = await saveSong({ name: s.name, date: Date.now(), duration: length, notes: s.notes, mic: false }, s.sound);
  s.saved = true;
  refreshRecent();
  if (song === s) { saveBtn.hidden = true; exportBtn.hidden = false; }
  syncNow();
}
saveBtn.addEventListener('click', () => { if (playing || waiting) pause(); saveCurrent(false); });

// Remet un fichier à l'utilisateur : menu de partage sur téléphone, téléchargement ailleurs.
const phone = matchMedia('(pointer: coarse)').matches;
async function deliver(blob, title, extension) {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || 'Morceau';
  const file = new File([blob], `${name}.${extension}`, { type: blob.type });
  if (phone && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; console.error(e); } // refusé : on télécharge
  }
  const link = el('a', { href: URL.createObjectURL(file), download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

// Choix de l'export
let exported = null;
function openExport(s, manage = false) { // manage : depuis la liste, on peut aussi renommer et supprimer
  exported = s;
  $('move').hidden = $('rename').hidden = $('remove').hidden = !manage;
  $('toscore').textContent = onGuitar() ? 'Tablature à imprimer' : 'Partition à imprimer';
  $('exporttitle').textContent = s.name;
  $('exportbox').showModal();
}
exportBtn.addEventListener('click', () => { if (playing || waiting) pause(); openExport(song); });
$('rename').addEventListener('click', async () => {
  const s = exported;
  $('exportbox').close();
  await askName('Renommer le morceau', s.name, false, (name) => updateSong(s.id, { name }));
  refreshList(); syncNow();
});
$('remove').addEventListener('click', () => {
  const s = exported;
  $('exportbox').close();
  askDelete('Supprimer ce morceau ?', `« ${s.name} » sera effacé ${familyCode() ? 'pour toute la famille' : 'de cet appareil'}.`, async () => {
    await deleteSong(s.id, !!familyCode());
    if (s.folder) setEmpty([...emptyFolders, s.folder]); // le dossier reste, même vide
    refreshList(); syncNow();
  });
});
// Demande confirmation, puis lance action()
function askDelete(title, text, action) {
  $('deltitle').textContent = title;
  $('deltext').textContent = text;
  $('delok').onclick = async () => {
    $('delbox').close();
    try { await action(); } catch (e) { libraryError(e); }
  };
  $('delbox').showModal();
}
$('exportclose').addEventListener('click', () => $('exportbox').close());
$('tomidi').addEventListener('click', () => {
  $('exportbox').close();
  deliver(new Blob([writeMidi(exported.notes, exported.name, onGuitar() ? 25 : 0)], { type: 'audio/midi' }), exported.name, 'mid');
});
$('toscore').addEventListener('click', () => { $('exportbox').close(); openScore(exported); });

// ---------- Partition ----------
const scoreBox = $('scorebox'), pagesBox = $('pages'), scoreText = $('scoretext');
const meterSel = $('meter'), speedSel = $('speed');
let scoreWorker = null, scoreJob = 0, scored = null, pdf = null;

function openScore(s) {
  scored = { id: s.id, name: s.name, notes: s.notes, guitar: onGuitar(), options: { meter: 'auto', speed: 1, shift: 0, ...s.score }, from: s };
  meterSel.value = scored.options.meter;
  speedSel.value = String(scored.options.speed);
  $('scoretitle').textContent = s.name;
  scoreBox.showModal();
  drawScore();
}

function clearPages() {
  for (const img of pagesBox.children) URL.revokeObjectURL(img.src);
  pagesBox.replaceChildren();
  pdf = null;
  $('getpdf').disabled = $('print').disabled = true;
}

async function drawScore() {
  const job = ++scoreJob, current = scored;
  const stale = () => job !== scoreJob;
  clearPages();
  scoreText.hidden = false;
  scoreText.textContent = 'Écriture de la partition…';
  try {
    const { pages, meter } = await engrave(job, current);
    if (stale()) return;
    meterSel.options[0].textContent = current.options.meter === 'auto' ? `Auto (${meter})` : 'Auto';
    const images = await Promise.all(pages.map(async (svg, i) => {
      const img = new Image(2480, 3508);
      img.alt = `Partition, page ${i + 1} sur ${pages.length}`;
      // Safari a besoin d'une taille en pixels pour dessiner un SVG dans le PDF.
      img.src = URL.createObjectURL(new Blob([svg.replace('<svg ', '<svg width="2480" height="3508" ')], { type: 'image/svg+xml' }));
      await img.decode();
      return img;
    }));
    if (stale()) { images.forEach((img) => URL.revokeObjectURL(img.src)); return; }
    pagesBox.replaceChildren(...images);
    pagesBox.scrollTop = 0;
    $('print').disabled = false;
    scoreText.textContent = 'Préparation du PDF…';
    // Préparé d'avance : un téléphone n'ouvre le partage que juste après l'appui.
    const file = await makePdf(images, current.name);
    if (stale()) return;
    pdf = file;
    $('getpdf').disabled = false;
    scoreText.hidden = true;
  } catch (e) {
    if (stale()) return;
    console.error(e);
    scoreText.textContent = pagesBox.children.length ? 'Le PDF n’a pas pu être préparé.'
      : 'La partition n’a pas pu être écrite. La première fois, une connexion est nécessaire.';
  }
}

function engrave(id, { notes, name, guitar, options }) {
  scoreWorker ??= new Worker(new URL('./score-worker.js', import.meta.url), { type: 'module' });
  return new Promise((ok, ko) => {
    const fail = (message) => { scoreWorker?.terminate(); scoreWorker = null; ko(new Error(message)); };
    scoreWorker.onerror = (e) => fail(e.message || 'gravure impossible');
    scoreWorker.onmessage = ({ data: m }) => { if (m.id !== id) return; if (m.error) fail(m.error); else ok(m); };
    scoreWorker.postMessage({ id, notes, options: { ...options, title: name, guitar } });
  });
}

// Un réglage change : la partition est réécrite, et le réglage gardé avec le morceau.
function setScore(change) {
  Object.assign(scored.options, change);
  scored.from.score = { ...scored.options };
  updateSong(scored.id, { score: scored.from.score }).then(syncNow).catch(console.error);
  drawScore();
}
meterSel.addEventListener('change', () => setScore({ meter: meterSel.value, shift: 0 }));
speedSel.addEventListener('change', () => setScore({ speed: Number(speedSel.value), shift: 0 }));
$('shift').addEventListener('click', () => setScore({ shift: (scored.options.shift + 1) % 12 }));
$('getpdf').textContent = phone ? 'Enregistrer ou imprimer' : 'Enregistrer en PDF';
$('getpdf').addEventListener('click', () => { if (pdf) deliver(pdf, scored.name, 'pdf'); });
$('print').hidden = phone; // sur téléphone, « Imprimer » est dans le menu de partage
$('print').addEventListener('click', () => {
  $('paper').replaceChildren(...[...pagesBox.children].map((img) => img.cloneNode()));
  print();
});
addEventListener('afterprint', () => $('paper').replaceChildren());
$('scoreclose').addEventListener('click', () => scoreBox.close());
scoreBox.addEventListener('close', () => {
  scoreJob++;
  clearPages();
  scoreWorker?.terminate(); scoreWorker = null; // rend la mémoire
});

const el = (tag, props, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

// ---------- Dossiers ----------
let songs = [];              // morceaux de l'appareil, relus à chaque changement
let folder = '';             // dossier ouvert, '' = tous les morceaux
const searchInput = $('search');
const EMPTY = 'pl-dossiers'; // dossiers encore vides, sur cet appareil seulement
let emptyFolders = [];
try { emptyFolders = JSON.parse(localStorage.getItem(EMPTY)) || []; } catch (_) {}
function setEmpty(names) {
  emptyFolders = [...new Set(names)];
  try { localStorage.setItem(EMPTY, JSON.stringify(emptyFolders)); } catch (_) {}
}
const folders = () => foldersOf(songs, emptyFolders);
const plural = (n) => (n ? `${n} morceau${n > 1 ? 'x' : ''}` : 'Vide');

async function showList() {
  songs = await listSongs();
  const used = new Set(songs.map((s) => s.folder));
  if (emptyFolders.some((f) => used.has(f))) setEmpty(emptyFolders.filter((f) => !used.has(f)));
  if (folder && !folders().some((f) => f.name === folder)) folder = ''; // renommé ou vidé par un proche
  drawList();
}

function drawList() {
  const query = searchInput.value.trim();
  $('libback').hidden = !folder;
  $('libtitle').textContent = folder || 'Mes morceaux';
  searchInput.placeholder = folder ? 'Rechercher dans ce dossier' : 'Rechercher un morceau';
  searchInput.setAttribute('aria-label', searchInput.placeholder);
  $('libtools').hidden = !!query;
  $('foldernew').hidden = !!folder;
  $('folderadd').hidden = $('foldername').hidden = $('folderdel').hidden = !folder;
  library.classList.toggle('inside', !!folder || !!query); // la place va aux morceaux
  $('credit').hidden = !!folder || !!query;

  // Depuis « Mes morceaux », la recherche porte aussi sur les morceaux déjà rangés.
  const shown = songs.filter((s) => (folder ? s.folder === folder : query || !s.folder) && matches(s.name, query));
  const dirs = folder ? [] : folders().filter((f) => matches(f.name, query));
  $('empty').hidden = shown.length + dirs.length > 0;
  $('empty').textContent = query ? `Aucun résultat pour « ${query} »${folder ? ' dans ce dossier' : ''}.`
    : folder ? 'Ce dossier est vide.'
    : 'Aucun morceau pour l’instant. Touchez « Écouter » à l’accueil, puis « Enregistrer ».';
  list.replaceChildren(...dirs.map((f) => {
    const b = el('button', { className: 'song folder' });
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h5.2l2.2 2.4H20a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>';
    b.append(el('span', {}, el('b', { textContent: f.name }), el('span', { textContent: plural(f.count) })));
    b.onclick = () => openFolder(f.name);
    return el('li', {}, b);
  }), ...shown.map((s) => {
    const day = new Date(s.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const where = !folder && s.folder ? `${s.folder} · ` : '';
    const openBtn = el('button', { className: 'song' }, el('b', { textContent: s.name }), el('span', { textContent: `${where}${day} · ${clock(s.duration)}` }));
    openBtn.onclick = () => openSaved(s);
    const more = el('button', { className: 'more', textContent: '⋯' });
    more.setAttribute('aria-label', `Options de ${s.name}`);
    more.onclick = () => openExport(s, true);
    return el('li', {}, openBtn, more);
  }));
}
function openFolder(name) {
  folder = name;
  searchInput.value = '';
  drawList();
  library.scrollTop = 0;
}
searchInput.addEventListener('input', () => { drawList(); library.scrollTop = 0; });
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchInput.blur(); }); // referme le clavier du téléphone
$('libback').addEventListener('click', () => openFolder(''));

// Range des morceaux ; un dossier qui se vide reste affiché ici.
async function putInFolder(moved, name) {
  await moveSongs(moved.map((s) => s.id), name);
  setEmpty([...emptyFolders, ...moved.map((s) => s.folder).filter((f) => f && f !== name)]);
}
// Demande le nom d'un dossier, puis lance action(nom). Deux dossiers ne peuvent pas porter le même nom.
const askFolder = (title, value, action) => askName(title, value, false, async (name) => {
  if (folders().some((f) => f.name !== value && sameName(f.name, name))) {
    throw Object.assign(new Error('nom déjà pris'), { userMessage: 'Un dossier porte déjà ce nom.' });
  }
  await action(name);
});
const libraryChanged = () => { syncNow(); return refreshList(); };

$('foldernew').addEventListener('click', () => askFolder('Nouveau dossier', '', (name) => {
  setEmpty([...emptyFolders, name]);
  openFolder(name);
}));
$('foldername').addEventListener('click', () => {
  const old = folder;
  askFolder('Renommer le dossier', old, async (name) => {
    if (name === old) return;
    await moveSongs(songs.filter((s) => s.folder === old).map((s) => s.id), name);
    setEmpty([...emptyFolders.filter((f) => f !== old), name]); // retiré par showList s'il contient des morceaux
    folder = name;
    await libraryChanged();
  });
});
$('folderdel').addEventListener('click', () => {
  const name = folder, count = songs.filter((s) => s.folder === name).length;
  askDelete('Supprimer ce dossier ?', count
    ? `« ${name} » sera supprimé${familyCode() ? ' pour toute la famille' : ''}. ${count > 1 ? `Ses ${count} morceaux sont conservés et reviennent` : 'Son morceau est conservé et revient'} dans « Mes morceaux ».`
    : `« ${name} » est vide.`, async () => {
    await moveSongs(songs.filter((s) => s.folder === name).map((s) => s.id), '');
    setEmpty(emptyFolders.filter((f) => f !== name));
    folder = '';
    libraryChanged();
  });
});

// Ranger un morceau, depuis ses options
$('move').addEventListener('click', () => {
  const s = exported;
  $('exportbox').close();
  const choose = async (name) => {
    $('movebox').close();
    try { await putInFolder([s], name); libraryChanged(); } catch (e) { libraryError(e); }
  };
  const choice = (name, text) => {
    const here = (s.folder || '') === name;
    return el('button', { textContent: here ? `✓ ${text}` : text, disabled: here, onclick: () => choose(name) });
  };
  $('movelist').replaceChildren(...folders().map((f) => choice(f.name, f.name)), ...(s.folder ? [choice('', 'Sortir du dossier')] : []));
  $('movenew').onclick = () => {
    $('movebox').close();
    askFolder('Nouveau dossier', '', async (name) => { await putInFolder([s], name); await libraryChanged(); });
  };
  $('movebox').showModal();
});
$('moveclose').addEventListener('click', () => $('movebox').close());

// Ajouter plusieurs morceaux au dossier ouvert : d'abord ceux qui ne sont pas rangés
$('folderadd').addEventListener('click', () => {
  const name = folder;
  const others = songs.filter((s) => s.folder !== name).sort((a, b) => !!a.folder - !!b.folder);
  const boxes = others.map(() => el('input', { type: 'checkbox' }));
  const count = () => { $('pickok').disabled = !boxes.some((b) => b.checked); };
  $('picktitle').textContent = `Ajouter à « ${name} »`;
  $('picklist').replaceChildren(...(others.length ? others.map((s, i) => el('label', {}, boxes[i],
    el('span', { className: 'song' }, el('b', { textContent: s.name }), el('span', { textContent: s.folder ? `Dans ${s.folder}` : 'Non rangé' }))))
    : [el('p', { textContent: 'Aucun autre morceau à ajouter.' })]));
  $('picklist').onchange = count;
  count();
  $('pickform').onsubmit = async (e) => {
    e.preventDefault();
    $('pickbox').close();
    try { await putInFolder(others.filter((_, i) => boxes[i].checked), name); libraryChanged(); } catch (err) { libraryError(err); }
  };
  $('pickbox').showModal();
  $('pickbox').scrollTop = 0;
});
$('pickcancel').addEventListener('click', () => $('pickbox').close());

// Les deux derniers morceaux ouverts ou ajoutés, à un appui de l'accueil
let recentTurn = 0;
async function showRecent() {
  const turn = ++recentTurn, last = (s) => Math.max(s.date, s.opened || 0);
  const songs = (await listSongs()).sort((a, b) => last(b) - last(a)).slice(0, 2);
  if (turn !== recentTurn) return; // une demande plus récente est en cours
  $('recent').hidden = !songs.length;
  $('recentlist').replaceChildren(...songs.map((s) => {
    const b = el('button', { className: 'song' });
    b.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.5v15L17.5 10z"/></svg>';
    b.append(el('b', { textContent: s.name }), el('span', { textContent: clock(s.duration) }));
    b.onclick = () => openSaved(s);
    return b;
  }));
}
const refreshRecent = () => showRecent().catch((e) => { console.error(e); $('recent').hidden = true; });
function libraryError(e) {
  console.error(e);
  $('empty').hidden = false;
  $('empty').textContent = 'Vos morceaux n’ont pas pu être lus. Fermez l’application, puis rouvrez-la.';
}
const refreshList = () => { refreshRecent(); return showList().catch(libraryError); };

async function openSaved(s) {
  const mine = session;
  try {
    const sound = await getSound(s.id);
    if (mine !== session) return;
    library.close();
    stopAll();
    openSong({ ...s, sound: sound || null, saved: true });
    markOpened(s.id).then(refreshRecent).catch(console.error);
  } catch (e) { if (!library.open) library.showModal(); libraryError(e); }
}
$('mine').addEventListener('click', () => { searchInput.value = ''; library.showModal(); refreshList(); showFamily(); syncNow(); });
$('libclose').addEventListener('click', () => library.close());
$('delcancel').addEventListener('click', () => $('delbox').close());
try { localStorage.removeItem('pl-sens'); } catch (_) {} // réglage des versions 0.7 à 0.13, devenu inutile

// Toucher à côté d'une fenêtre la ferme
for (const box of [library, $('exportbox'), $('movebox'), $('soundbox')]) box.addEventListener('click', (e) => {
  const r = box.getBoundingClientRect();
  if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) box.close();
});

// ---------- Version ----------
// La nouvelle version s'installe seule. L'écran n'est rechargé que si personne ne s'en sert.
let touched = false, left = 0;
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { touched = true; }, true);
const updates = followUpdates((state, ready = false) => {
  $('version').textContent = ready ? `Nouvelle version : ${state}` : `Version ${VERSION} · ${state}`;
  $('version').classList.toggle('ready', ready);
}, () => !touched && mode === 'idle');
$('version').addEventListener('click', updates.apply);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { left = Date.now(); return; }
  // De retour après une minute, à l'accueil : comme une nouvelle ouverture
  if (Date.now() - left > 60000 && mode === 'idle' && work.hidden && !picking && !document.querySelector('dialog[open]')) touched = false;
  updates.check();
});

// ---------- Famille ----------
const famBox = $('fambox'), famText = $('famtext'), famError = $('famerror');
let server = 'none';

// Échange avec la famille, sans bloquer l'écran
async function syncNow() {
  if (!familyCode()) return;
  setText(famText, 'Mise à jour…');
  const ok = await sync(refreshList);
  if (familyCode()) setText(famText, ok ? 'Partagés avec la famille, à jour' : 'Partage en attente de connexion');
}
async function showFamily() {
  if (!familyCode()) server = await serverState();
  const joined = !!familyCode();
  $('family').hidden = !joined && server === 'none'; // service pas encore installé, ou hors ligne
  $('fambtn').textContent = joined ? 'Famille' : 'Partager';
  if (!joined) setText(famText, 'Vos morceaux restent sur cet appareil');
}
function openFamily(code = '') {
  const joined = !!familyCode(), create = !joined && server === 'new';
  $('famin').hidden = !joined;
  $('famout').hidden = joined;
  $('famcode').textContent = showCode(familyCode());
  $('famintro').textContent = create
    ? 'Vos morceaux enregistrés seront visibles par les personnes que vous inviterez, et les leurs par vous.'
    : 'Vos morceaux et ceux de la famille seront réunis sur tous les appareils. Le code se trouve dans l’invitation.';
  $('famfield').hidden = create;
  $('famfield').value = code && showCode(code);
  $('famgo').textContent = create ? 'Créer le partage' : 'Rejoindre';
  famError.hidden = true;
  famBox.showModal();
}
$('famout').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('famgo').disabled) return;
  const fail = (text) => { famError.textContent = text; famError.hidden = false; };
  const create = server === 'new', code = readCode($('famfield').value);
  if (!create && !code) { fail('Ce code n’est pas complet : il compte 12 lettres et chiffres.'); return; }
  $('famgo').disabled = true;
  try {
    await (create ? createFamily() : joinFamily(code));
    famBox.close();
    if (location.hash) history.replaceState(null, '', location.pathname);
    if (!library.open) library.showModal();
    showFamily(); refreshList(); syncNow();
    if (create) openFamily(); // montre le code et l'invitation
  } catch (err) {
    console.error(err);
    if (err.status === 409) server = 'ready';
    fail(err.status === 401 ? 'Ce code n’est pas reconnu. Vérifiez-le, puis réessayez.'
      : err.status === 409 ? 'Le partage vient d’être créé sur un autre appareil. Demandez-lui une invitation.'
      : 'Le partage ne répond pas. Vérifiez votre connexion, puis réessayez.');
  }
  $('famgo').disabled = false;
});
$('fambtn').addEventListener('click', () => openFamily());
$('famcancel').addEventListener('click', () => famBox.close());
$('famclose').addEventListener('click', () => famBox.close());
$('famleave').addEventListener('click', async () => { leaveFamily(); famBox.close(); await showFamily(); });
$('faminvite').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#famille=${showCode(familyCode())}`;
  const text = `Rejoins nos morceaux de piano. Si l’application est déjà sur ton écran d’accueil, ouvre « Mes morceaux », puis « Partager », et saisis ce code : ${showCode(familyCode())}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Piano Live', text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); $('faminvite').textContent = 'Invitation copiée'; }
  } catch (e) { if (e.name !== 'AbortError') console.error(e); }
});
famBox.addEventListener('close', () => { $('faminvite').textContent = 'Inviter'; });
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
addEventListener('online', syncNow);
syncNow();
// Lien d'invitation ouvert
function readInvite() {
  const code = location.hash.startsWith('#famille=') && readCode(location.hash);
  if (!code || familyCode() || famBox.open) return;
  server = 'ready';
  openFamily(code);
}
addEventListener('hashchange', readInvite);
readInvite();

// ---------- Cadrage du clavier ----------
let zoomed = true;
let range = { min: 60, max: 72 };   // notes à garder visibles
let view = viewFor(range.min, range.max);
const still = matchMedia('(prefers-reduced-motion: reduce)');

function setZoom(on) {
  zoomed = on;
  setLabel(zoomBtn, onGuitar() ? 'Manche' : 'Clavier', on ? 'Zoomé' : 'Entier');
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

// ---------- Instrument ----------
let frets = 12;                     // cases du manche visibles

function setInstrument(next) {
  instrument = next;
  for (const b of $('instruments').children) b.setAttribute('aria-pressed', b.dataset.id === next);
  setText($('kinds'), next === 'guitar' ? 'Une musique ou votre guitare, en tablature' : 'Une musique ou votre piano : vous obtenez les notes');
}
for (const b of $('instruments').children) b.addEventListener('click', () => {
  setInstrument(b.dataset.id);
  dirty = true;
  try { localStorage.setItem('pl-instrument', instrument); } catch (_) {}
});
setInstrument(instrument);

// ---------- Univers ----------
let world = WORLDS.find((w) => w.id === document.documentElement.dataset.world) || WORLDS[0];

function setWorld(next) {
  world = next;
  document.documentElement.dataset.world = world.id;
  document.querySelector('meta[name="theme-color"]').content = world.bar;
  setText($('worldname'), world.name);
  for (const b of $('worlds').children) b.setAttribute('aria-pressed', b.dataset.id === world.id);
}
$('worlds').append(...WORLDS.map((w) => {
  const b = document.createElement('button');
  b.dataset.id = w.id;
  b.title = w.name;
  b.setAttribute('aria-label', `Univers ${w.name}`);
  b.addEventListener('click', () => {
    setWorld(w);
    try { localStorage.setItem('pl-univers', w.id); } catch (_) {}
    resize();
  });
  return b;
}));
setWorld(world);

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
  world.backdrop(cc, W, H - keyboardHeight());
  safeBottom = parseFloat(getComputedStyle(home).scrollPaddingBottom) || 0;
  dirty = true;
}
const keyboardHeight = () => (W > H ? Math.min(220, H * 0.3) : H * 0.22);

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
  if (!moving && !dirty && !playing) return; // rien ne bouge : on économise la batterie
  dirty = false;
  const kbH = keyboardHeight();
  const top = H - kbH;
  const ceiling = topBar.offsetHeight;
  ctx.drawImage(backdrop, 0, 0, W, H);

  const active = new Set();
  let played = [], now = 0;
  const guitar = onGuitar();
  let good = null;
  let fingers = [], coming = [];
  if (mode === 'play') {
    if (ear?.follower) { // la musique glisse jusqu'à la note attendue
      const s = ear.steps[Math.min(ear.follower.index, ear.steps.length - 1)];
      if (s) {
        const gap = s.start + 0.001 - ear.pos;
        ear.pos = still.matches || Math.abs(gap) < 0.003 ? s.start + 0.001 : ear.pos + gap * 0.2;
        if (ear.pos !== s.start + 0.001) dirty = true;
        pausedAt = ear.pos;
      }
    }
    if (playing && learn?.loop && songTime() >= learn.loop.to + (learn.loop.to >= duration ? 0.5 : 0)) nextTurn();
    let t = songTime();
    if (playing && t > duration + 2) { pause(); t = pausedAt = LEAD_IN; } // fin : retour au début
    if (playing && !useOriginal) scheduleSound(t);
    if (ear?.follower && !ear.follower.done) {
      good = ear.follower.found;
      for (const m of ear.steps[ear.follower.index]?.keys || []) active.add(m);
    } else for (const n of songNotes) if (n.start <= t && t < n.end && (!learn || (mine(n) && inLoop(n)))) active.add(n.midi);
    if (guitar) {
      fingers = songNotes.filter((n) => n.start <= t && t < n.end);
      const next = songNotes.find((n) => n.start > t);
      if (next && next.start - t < 1.5) coming = songNotes.filter((n) => n.start > t && n.start < next.start + 0.05);
      drawTab(ctx, world, songNotes, chords, t, ceiling, top, W, PX_PER_SEC, still.matches);
    } else played = drawNotes(ctx, world, songNotes, t, ceiling, top, W, PX_PER_SEC, view, still.matches, learn ? (n) => !mine(n) || !inLoop(n) : undefined);
    now = t;
    // Les notes se fondent dans le décor sous les commandes
    const dpr = canvas.width / W;
    for (let i = 0; i < 28 && !guitar; i++) {
      ctx.globalAlpha = 1 - i / 28;
      ctx.drawImage(backdrop, 0, (ceiling + i * 2) * dpr, W * dpr, 2 * dpr, 0, ceiling + i * 2, W, 2);
    }
    ctx.globalAlpha = 1;
    showChord(t);
    if (active.size) setText(info, [...active].sort((x, y) => x - y).map(midiToName).join(' ')); // sinon : dernières notes ou titre
    if (!resumeAfterSeek) seek.value = Math.max(0, t);
    setText($('time'), `${clock(Math.max(0, Math.min(t, duration)))} / ${clock(duration)}`);
    seek.style.setProperty('--p', `${(Math.max(0, t) / duration) * 100}%`);
  }
  if (guitar) {
    drawNeck(ctx, world, top, W, kbH, fingers, coming, mode !== 'play' ? 12 : zoomed ? frets : Math.max(19, frets), safeBottom);
    return;
  }
  drawKeyboard(ctx, world, top, W, kbH, active, view, safeBottom, good);
  if (!still.matches) world.over?.(ctx, played, now, top);
}

setZoom(true);
new ResizeObserver(resize).observe(stage);
resize();
refreshRecent();
updates.check();
frame();
