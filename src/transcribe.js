// Musique (fichier ou micro) -> notes et accords à jouer. Tout se passe sur l'appareil.
import { SR } from './engine.js';
import { midiToName } from './names.js';

export const MAX_MIN = 15; // durée maximale acceptée, en minutes

// Décode le fichier (MP3, M4A, WAV…) en mono, à la fréquence attendue par le modèle.
export async function decodeAudio(arrayBuffer) {
  const buf = await new OfflineAudioContext(1, 1, SR).decodeAudioData(arrayBuffer);
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const x = buf.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += x[i] / buf.numberOfChannels;
  }
  return mono;
}

let worker = null, lastId = 0;

// Nouvelle analyse (elle remplace la précédente). add() accepte le son par morceaux,
// finish() renvoie les notes. onProgress reçoit { done, count } : secondes déjà
// analysées et notes trouvées.
export function startJob(onProgress = () => {}) {
  const id = ++lastId;
  let done = 0, resolve, reject;
  const result = new Promise((ok, ko) => { resolve = ok; reject = ko; });
  result.catch(() => {});  // l'erreur est rendue par finish()
  if (!worker) worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
  worker.onerror = (e) => { worker?.terminate(); worker = null; reject(new Error(e.message || 'analyse impossible')); };
  worker.onmessage = ({ data: m }) => {
    if (m.id !== id) return;
    if (m.type === 'progress') { done += m.samples / SR; onProgress({ done, count: m.count }); }
    if (m.type === 'done') { cancelJob(); resolve(tidy(m.notes)); } // la mémoire est rendue tout de suite
    if (m.type === 'error') { cancelJob(); reject(new Error(m.message)); }
  };
  const send = (type, samples) => worker?.postMessage({ type, id, samples }, samples ? [samples.buffer] : []);
  send('start');
  return { add: (samples) => send('add', samples), finish: () => { send('finish'); return result; } };
}

// Annule l'analyse en cours et libère sa mémoire.
export function cancelJob() { if (worker) { worker.terminate(); worker = null; } }

// samples : Float32Array mono. onProgress reçoit une valeur de 0 à 1.
export function transcribe(samples, onProgress = () => {}) {
  const job = startJob(({ done }) => onProgress(Math.min(1, (done * SR) / samples.length)));
  for (let i = 0; i < samples.length; i += SR * 5) job.add(samples.slice(i, i + SR * 5));
  return job.finish();
}

// Écoute le micro : le son part dans l'analyse, qui avance pendant l'écoute. Il reste aussi en
// mémoire pour être réécouté, et n'est gardé que si l'utilisateur enregistre le morceau.
// onLevel reçoit le volume et la durée. finish() renvoie { notes, sound }.
export async function listen(stream, onLevel, onProgress) {
  const ctx = new AudioContext({ sampleRate: SR });
  await ctx.resume();
  const job = startJob(onProgress);
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1);
  const sound = []; // 16 bits : deux fois moins de mémoire
  let seconds = 0;
  proc.onaudioprocess = (e) => {
    const x = e.inputBuffer.getChannelData(0).slice();
    let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    seconds += x.length / SR;
    onLevel(Math.sqrt(s / x.length), seconds);
    sound.push(Int16Array.from(x, (v) => Math.max(-1, Math.min(1, v)) * 32767));
    job.add(x);
  };
  src.connect(proc).connect(ctx.destination); // nécessaire pour que Safari appelle onaudioprocess
  const stop = () => { proc.onaudioprocess = null; proc.disconnect(); src.disconnect(); if (ctx.state !== 'closed') ctx.close(); };
  return { stop, finish: async () => { stop(); return { notes: await job.finish(), sound }; } };
}

// Fait commencer le morceau à sa première note (on joue souvent un peu après le début de l'écoute),
// et coupe le son au même endroit. Renvoie { notes, sound } avec sound en fichier WAV.
const BEFORE = 0.15; // secondes gardées avant la première attaque
const AFTER = 2;     // et après la dernière note
export function trimTake({ notes, sound }) {
  if (!notes.length) return { notes, sound: null };
  const from = Math.round(Math.max(0, notes[0].start - BEFORE) * SR), t = from / SR;
  const end = notes.reduce((m, n) => Math.max(m, n.end), 0);
  return {
    notes: notes.map((n) => ({ ...n, start: n.start - t, end: n.end - t })),
    sound: wav(sound, from, Math.round((end + AFTER) * SR)),
  };
}

// Fichier WAV mono 16 bits à partir de morceaux Int16Array, de l'échantillon from à l'échantillon to.
function wav(chunks, from, to) {
  const parts = [];
  let at = 0, length = 0, peak = 1;
  for (const c of chunks) {
    const part = c.subarray(Math.max(0, from - at), Math.max(0, to - at));
    at += c.length;
    if (!part.length) continue;
    parts.push(part); length += part.length;
    for (const v of part) peak = Math.max(peak, Math.abs(v));
  }
  const gain = Math.min(20, 29000 / peak); // le micro d'un téléphone enregistre très bas
  const h = new DataView(new ArrayBuffer(44));
  const text = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  text(0, 'RIFF'); h.setUint32(4, 36 + length * 2, true); text(8, 'WAVEfmt ');
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, SR, true); h.setUint32(28, SR * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  text(36, 'data'); h.setUint32(40, length * 2, true);
  return new Blob([h, ...parts.map((p) => p.map((v) => v * gain))], { type: 'audio/wav' });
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
