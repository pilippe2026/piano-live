// Fichier audio -> notes et accords à jouer. Tout se passe sur l'appareil.
import { loadModel, getLib, normalize } from './precise.js';
import { midiToName } from './yin.js';

const SR = 22050;          // fréquence attendue par le modèle
export const MAX_MIN = 15; // durée maximale acceptée, en minutes
// Le morceau est analysé par tranches, avec un peu de son avant et après,
// pour garder une mémoire et un temps de calcul raisonnables sur téléphone.
const CORE = 24, BEFORE = 1, AFTER = 4;
// Seuils réglés sur des morceaux de piano dont les notes sont connues.
const ONSET = 0.6, HOLD = 0.2;

// Retire les harmoniques prises pour des notes : bien plus faibles qu'une note plus
// grave jouée en même temps. Moins sévère qu'au micro, pour garder les vraies octaves.
export function dropEchoes(notes) {
  return notes.filter((n) => !notes.some((m) =>
    [12, 19, 24, 28].includes(n.pitchMidi - m.pitchMidi) &&
    Math.abs(m.startTimeSeconds - n.startTimeSeconds) < 0.1 &&
    n.amplitude < 0.4 * m.amplitude));
}

// Décode le fichier (MP3, M4A, WAV…) en mono 22 050 Hz.
export async function decodeAudio(arrayBuffer) {
  const buf = await new OfflineAudioContext(1, 1, SR).decodeAudioData(arrayBuffer);
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const x = buf.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += x[i] / buf.numberOfChannels;
  }
  return mono;
}

// samples : Float32Array mono à 22 050 Hz. onProgress reçoit une valeur de 0 à 1.
// cancelled() est consultée entre deux tranches ; renvoie null si l'analyse est annulée.
export async function transcribe(samples, onProgress = () => {}, cancelled = () => false) {
  const model = await loadModel();
  const lib = getLib(), engine = globalThis._tfengine; // moteur TensorFlow.js
  const total = samples.length / SR, notes = [];
  for (let t = 0; t < total; t += CORE) {
    if (cancelled()) return null;
    const from = Math.max(0, t - BEFORE), to = Math.min(total, t + CORE + AFTER);
    const part = normalize(samples.slice(Math.round(from * SR), Math.round(to * SR)));
    const frames = [], onsets = [];
    engine?.startScope(); // la bibliothèque ne libère pas la mémoire graphique : on le fait ici
    try {
      await model.evaluateModel(part, (f, o) => { frames.push(...f); onsets.push(...o); },
        (p) => { if (!cancelled()) onProgress(Math.min(1, (t + p * CORE) / total)); });
    } finally { engine?.endScope(); }
    if (frames.length < 3) continue;
    const found = lib.noteFramesToTime(
      lib.outputToNotesPoly(frames, onsets, ONSET, HOLD, 5, true, 4186, 27.5, false, 11));
    for (const n of dropEchoes(found)) {
      const start = from + n.startTimeSeconds;
      if (start < t || start >= t + CORE) continue; // appartient à la tranche voisine
      notes.push({ midi: n.pitchMidi, start, end: start + n.durationSeconds, velocity: Math.round(n.amplitude * 127) });
    }
  }
  return cancelled() ? null : tidy(notes);
}

// Trie les notes et empêche une note de chevaucher sa propre répétition.
export function tidy(notes) {
  const last = new Map(), out = [];
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const p = last.get(n.midi);
    if (p && n.start - p.start < 0.06) { p.end = Math.max(p.end, n.end); continue; } // doublon
    if (p && p.end > n.start) p.end = n.start;
    last.set(n.midi, n);
    out.push(n);
  }
  return out;
}

// ---------- Accords ----------
const KINDS = [['', [0, 4, 7]], [' m', [0, 3, 7]], ['7', [0, 4, 7, 10]],
  [' maj7', [0, 4, 7, 11]], [' m7', [0, 3, 7, 10]], [' dim', [0, 3, 6]]];
const CHORDS = [];
for (let root = 0; root < 12; root++) for (const [suffix, steps] of KINDS) {
  CHORDS.push({ root, name: midiToName(60 + root).replace(/-?\d+$/, '') + suffix, pcs: steps.map((s) => (root + s) % 12) });
}
const HOP = 0.25;          // un accord est évalué tous les quarts de seconde…
const REACH = 0.4;         // …avec les notes proches, pour reconnaître les arpèges
const CHANGE_COST = 0.6;   // évite de changer d'accord à chaque note de passage
const NO_CHORD = 0.66;     // en dessous : pas d'accord (une seule note, par exemple)

// Accords du morceau : [{ start, end, name }], sans les passages où rien ne ressort.
export function findChords(notes, duration) {
  const steps = Math.ceil(duration / HOP);
  if (!notes.length || !steps) return [];
  const chroma = Array.from({ length: steps }, () => new Float32Array(12));
  const bass = new Array(steps).fill(null);
  for (const n of notes) {
    const a = Math.max(0, Math.floor((n.start - REACH) / HOP));
    const b = Math.min(steps - 1, Math.floor((n.end + REACH) / HOP));
    for (let i = a; i <= b; i++) {
      const overlap = Math.min(n.end, (i + 1) * HOP + REACH) - Math.max(n.start, i * HOP - REACH);
      if (overlap <= 0) continue;
      chroma[i][n.midi % 12] += overlap * (n.velocity ?? 64);
      if (bass[i] === null || n.midi < bass[i]) bass[i] = n.midi;
    }
  }
  // Suite d'accords la plus plausible (Viterbi) ; dernier état = pas d'accord
  const S = CHORDS.length + 1;
  let best = new Float32Array(S);
  const from = [];
  for (let i = 0; i < steps; i++) {
    const norm = Math.hypot(...chroma[i]);
    let top = 0;
    for (let s = 1; s < S; s++) if (best[s] > best[top]) top = s;
    const next = new Float32Array(S), back = new Uint8Array(S);
    for (let s = 0; s < S; s++) {
      const change = best[top] - CHANGE_COST > best[s];
      back[s] = change ? top : s;
      let score = 0;
      if (norm && s === S - 1) score = NO_CHORD;
      else if (norm) {
        const c = CHORDS[s];
        for (const pc of c.pcs) score += chroma[i][pc];
        score /= norm * Math.sqrt(c.pcs.length);
        if (bass[i] % 12 === c.root) score += 0.05;
      }
      next[s] = (change ? best[top] - CHANGE_COST : best[s]) + score;
    }
    best = next; from.push(back);
  }
  let s = best.indexOf(Math.max(...best));
  const path = new Array(steps);
  for (let i = steps - 1; i >= 0; i--) { path[i] = s; s = from[i][s]; }
  const out = [];
  path.forEach((p, i) => {
    if (i && path[i - 1] === p) { if (p < S - 1) out[out.length - 1].end = (i + 1) * HOP; }
    else if (p < S - 1) out.push({ start: i * HOP, end: (i + 1) * HOP, name: CHORDS[p].name });
  });
  return out;
}
