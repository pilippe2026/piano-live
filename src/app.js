import { midiToName } from './names.js';
import { parseMidi, writeMidi } from './midi.js';
import { decodeAudio, transcribe, listen, cancelJob, trimTake, findChords, MAX_MIN } from './transcribe.js';
import { SR } from './engine.js';
import { loadPiano, createOutput, playNote } from './sound.js';
import { saveSong, listSongs, getSound, renameSong, deleteSong } from './store.js';
import { drawNight, drawKeyboard, drawNotes, viewFor, FULL_VIEW, FIRST, LAST } from './piano.js';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const stage = $('stage'), home = $('home'), topBar = $('top'), msg = $('msg');
const playBtn = $('play'), zoomBtn = $('zoom'), seek = $('seek');
const fileInput = $('file'), work = $('work'), workText = $('worktext'), workBar = $('workbar');
const choices = $('choices');
const tools = $('tools'), rateBtn = $('rate'), soundBtn = $('sound');
const noteLabel = $('note'), nextLabel = $('next'), info = $('info'), saveBtn = $('save'), midiBtn = $('midi');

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
    openSong({ name: file.name.replace(/\.[^.]+$/, ''), notes, sound: isMidi ? null : file });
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

// Écoute au micro, puis transcription. Même procédé pour une musique et pour son propre piano ;
// seuls les textes changent.
const TAKES = {
  music: { hear: 'J’écoute…', finish: 'Voir les notes', name: 'Musique écoutée' },
  mine: { hear: 'Jouez, je vous écoute…', finish: 'J’ai fini de jouer', name: 'Mon piano' },
};
let take = TAKES.music;
let listening = null;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function startListening(kind) {
  stopAll();
  take = kind;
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
    setText(workText, `${kind.hear} ${clock(s)}${count ? ` · ${count} notes` : ''}`);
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
  setText(workText, `${kind.hear} 0:00`);
  $('finish').textContent = kind.finish;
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
    if (!notes.length) { stopAll(); showMessage('Aucune note entendue. Rapprochez le téléphone du piano ou de la musique, puis réessayez.'); return; }
    const when = new Date().toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    openSong({ name: `${take.name}, ${when}`, notes, sound, mic: true });
  } catch (e) {
    if (mine !== session) return;
    console.error(e); stopAll();
    showMessage('L’analyse n’a pas abouti. Vérifiez votre connexion, puis réessayez.');
  }
}
for (const [id, kind] of [['listen', TAKES.music], ['mic', TAKES.mine]]) $(id).addEventListener('click', () => {
  startListening(kind).catch((e) => {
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
  song = opened;
  const { notes, sound } = song;
  songNotes = notes;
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
  soundBtn.hidden = !sound;
  saveBtn.hidden = !!song.saved;
  midiBtn.hidden = !song.saved;
  preparePiano();
  setSoundLabel();
  setRate(1);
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
    if (n.end <= t) continue;
    const a = audioCtx.currentTime + Math.max(0, n.start - t) / rate;
    const b = Math.max(a + 0.05, audioCtx.currentTime + (n.end - t) / rate);
    const voice = playNote(audioCtx, output, n, a, b, () => scheduled.delete(voice));
    if (voice) scheduled.add(voice);
  }
}
const scheduled = new Set();
let output = null;

// Enregistrements du piano, chargés dès l'ouverture du morceau
let pianoReady = false, waiting = false;
function preparePiano() {
  const mine = session;
  pianoReady = false;
  return loadPiano(songNotes).then(() => {
    if (mine !== session) return;
    pianoReady = true;
    if (waiting) { waiting = false; play(); }
  }).catch((e) => {
    if (mine !== session) return;
    console.error(e);
    if (waiting) { waiting = false; setText(info, 'Le son du piano n’a pas pu être chargé. Vérifiez votre connexion.'); }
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
    if (!audioCtx) { audioCtx = new AudioContext(); output = createOutput(audioCtx); }
    audioCtx.resume();
    if (!pianoReady) { // la lecture démarre dès que le son est prêt
      if (!waiting) { waiting = true; setText(info, 'Chargement du piano…'); preparePiano(); }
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
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  if (original) { original.pause(); URL.revokeObjectURL(original.src); original = null; }
  scheduled.clear();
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

$('open').addEventListener('click', () => fileInput.click());
$('cancel').addEventListener('click', stopAll);

$('back').addEventListener('click', async () => {
  if (playing || waiting) pause();
  if (song?.mic && !song.saved && !(await saveCurrent(true))) return;
  stopAll();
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
        nameError.textContent = err.name === 'QuotaExceededError'
          ? 'Il n’y a plus assez de place sur l’appareil. Supprimez un morceau, puis réessayez.'
          : 'Le morceau n’a pas pu être enregistré. Réessayez.';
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
    await saveSong({ name, date: Date.now(), duration, notes: s.notes, mic: !!s.mic }, s.sound);
    s.name = name; s.saved = true;
  });
  if (answer === 'ok' && song === s) { saveBtn.hidden = true; midiBtn.hidden = false; setText(info, `« ${s.name} » est dans Mes morceaux`); }
  return answer !== '';
}
saveBtn.addEventListener('click', () => { if (playing || waiting) pause(); saveCurrent(false); });

// Fichier MIDI du morceau : menu de partage sur téléphone, téléchargement ailleurs.
async function exportMidi(s) {
  const name = s.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || 'Morceau';
  const file = new File([writeMidi(s.notes, s.name)], `${name}.mid`, { type: 'audio/midi' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; console.error(e); } // refusé : on télécharge
  }
  const link = el('a', { href: URL.createObjectURL(file), download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
midiBtn.addEventListener('click', () => { if (playing || waiting) pause(); exportMidi(song); });

const el = (tag, props, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

async function showList() {
  const songs = await listSongs();
  $('empty').hidden = songs.length > 0;
  list.replaceChildren(...songs.map((s) => {
    const day = new Date(s.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const openBtn = el('button', { className: 'song' }, el('b', { textContent: s.name }), el('span', { textContent: `${day} · ${clock(s.duration)}` }));
    openBtn.onclick = () => openSaved(s);
    const rename = el('button', { textContent: 'Renommer' });
    rename.setAttribute('aria-label', `Renommer ${s.name}`);
    rename.onclick = async () => { await askName('Renommer le morceau', s.name, false, (name) => renameSong(s.id, name)); refreshList(); };
    const midi = el('button', { textContent: 'Export MIDI' });
    midi.setAttribute('aria-label', `Exporter ${s.name} en MIDI`);
    midi.onclick = () => exportMidi(s);
    const remove = el('button', { textContent: 'Supprimer' });
    remove.setAttribute('aria-label', `Supprimer ${s.name}`);
    remove.onclick = () => {
      $('deltext').textContent = `« ${s.name} » sera effacé de cet appareil.`;
      $('delok').onclick = async () => {
        $('delbox').close();
        try { await deleteSong(s.id); } catch (e) { libraryError(e); return; }
        refreshList();
      };
      $('delbox').showModal();
    };
    return el('li', {}, openBtn, rename, midi, remove);
  }));
}
function libraryError(e) {
  console.error(e);
  $('empty').hidden = false;
  $('empty').textContent = 'Vos morceaux n’ont pas pu être lus. Fermez l’application, puis rouvrez-la.';
}
const refreshList = () => showList().catch(libraryError);

async function openSaved(s) {
  const mine = session;
  try {
    const sound = await getSound(s.id);
    if (mine !== session || !library.open) return;
    library.close();
    stopAll();
    openSong({ ...s, sound: sound || null, saved: true });
  } catch (e) { libraryError(e); }
}
$('mine').addEventListener('click', () => { library.showModal(); refreshList(); });
$('libclose').addEventListener('click', () => library.close());
$('delcancel').addEventListener('click', () => $('delbox').close());
try { localStorage.removeItem('pl-sens'); } catch (_) {} // réglage des versions 0.7 à 0.13, devenu inutile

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
  if (mode === 'play') {
    let t = songTime();
    if (playing && t > duration + 2) { pause(); t = pausedAt = LEAD_IN; } // fin : retour au début
    if (playing && !useOriginal) scheduleSound(t);
    for (const n of songNotes) if (n.start <= t && t < n.end) active.add(n.midi);
    drawNotes(ctx, songNotes, t, ceiling, top, W, PX_PER_SEC, view);
    showChord(t);
    if (active.size) setText(info, [...active].sort((x, y) => x - y).map(midiToName).join(' ')); // sinon : dernières notes ou titre
    if (!resumeAfterSeek) seek.value = Math.max(0, t);
    seek.style.setProperty('--p', `${(Math.max(0, t) / duration) * 100}%`);
  }
  drawKeyboard(ctx, top, W, kbH, active, view, safeBottom);
}

setZoom(true);
new ResizeObserver(resize).observe(stage);
resize();
frame();
